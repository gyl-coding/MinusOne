using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Windows;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Threading;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;
using MinusOne.Layout;
using MinusOne.Models;
using MinusOne.Native;
using MinusOne.Plugins;
using MinusOne.Services;
using Brushes = System.Windows.Media.Brushes;

namespace MinusOne.Windows;

/// <summary>
/// Single-instance transparent WebView2 host window for MinusOne.
/// - Renders authentic iOS Liquid Glass HTML/CSS UI (1:1 with design/index.html)
/// - Keeps 100% of Windows native capabilities: Win11 DWM Acrylic / Transparent Gaps,
///   Fullscreen Topmost, Game Mode, Desktop Layer Pin (immune to Win+D),
///   Top 46 DIP &amp; Bottom WorkArea safe bounds, Right-edge keep-open, Auto-hide.
/// - Pushes real system metrics &amp; SMTC media ONLY while visible (0% idle CPU).
/// </summary>
public sealed class SidebarWindow : Window
{
    private const double EdgeMarginRight = 12.0;
    private const double EdgeMarginTop = 20.0;    // 贴近顶部（设计稿 14；再小会压住最大化窗口右上角按钮）
    private const double EdgeMarginBottom = 12.0; // Above Windows taskbar (WorkArea.Bottom)

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Converters = { new JsonStringEnumConverter() }
    };

    private readonly AppSettings _settings;
    private readonly IStorageService _storage;
    private readonly IStartupService _startup;
    private readonly ILicenseService _license;
    private readonly IThemeService _theme;
    private readonly SystemMetricsService _metrics;
    private readonly NativeDataService _nativeData;
    private readonly WeatherService _weatherService;
    private readonly UpdateService _updateService;
    private readonly NotificationService _notificationService;
    private readonly BluetoothBatteryService _btBatteryService;
    private readonly SystemControlService _systemControl;
    private readonly ClipboardHistoryService _clipboardService;
    private readonly FileDropService _fileDropService;
    private readonly WidgetPluginManager _pluginManager;
    private readonly EdgeTriggerWindow _edgeTrigger;

    private readonly WebView2 _webView;
    private readonly DispatcherTimer _autoHideTimer;
    private readonly DispatcherTimer _telemetryTimer;
    private readonly DispatcherTimer _firstPaintFallbackTimer;
    private readonly DispatcherTimer _hideFallbackTimer;
    private readonly DispatcherTimer _slideInCompleteTimer;
    private readonly DispatcherTimer _elevateFallbackTimer;
    private readonly DispatcherTimer _settingsFocusWatchTimer;
    private readonly DispatcherTimer _updateScheduleTimer;
    private readonly DispatcherTimer _backgroundAlarmTimer;

    private bool _webReady;
    private bool _firstPaintDone;
    private bool _pendingSlideIn;
    private bool _pendingDesktopShow;
    private bool _isOpen;
    private bool _isFloatingOverlay;
    private bool _isElevating;
    private int _elevateSeq;
    private string? _pendingPostElevateMessageType;
    private bool _isEditingInWeb;
    private bool _isSettingsOpenInWeb;
    private bool _isModalDialogOpen;
    private bool _hadForegroundDuringSettings;
    private DateTimeOffset _settingsOpenedAtUtc;
    private int _telemetryTickCount;
    private string? _wallpaperUrl;
    private bool _lastOverApp;

    private long _focusDeadlineUnixMs;
    private string _focusDeadlineTitle = string.Empty;
    private string _focusDeadlineBody = string.Empty;
    private int _reminderCheckTick;

    public SidebarWindow(
        AppSettings settings,
        IStorageService storage,
        IStartupService startup,
        ILicenseService license,
        IThemeService theme,
        SystemMetricsService metrics,
        NativeDataService nativeData,
        WidgetPluginManager pluginManager,
        EdgeTriggerWindow edgeTrigger)
    {
        _settings = settings;
        _storage = storage;
        _startup = startup;
        _license = license;
        _theme = theme;
        _metrics = metrics;
        _nativeData = nativeData;
        _weatherService = new WeatherService(storage);
        _updateService = new UpdateService(storage);
        _notificationService = new NotificationService(settings, theme);
        _btBatteryService = new BluetoothBatteryService();
        _systemControl = new SystemControlService();
        _clipboardService = new ClipboardHistoryService(storage);
        _fileDropService = new FileDropService();
        _pluginManager = pluginManager;
        _edgeTrigger = edgeTrigger;

        // 恢复局域网快传的自定义接收目录配置
        var fdCfg = _storage.LoadScopedConfig(true, "plugin.filedrop");
        if (fdCfg is { ValueKind: JsonValueKind.Object } fdObj &&
            fdObj.TryGetProperty("receiveDir", out var rdirProp) &&
            rdirProp.GetString() is { Length: > 0 } savedReceiveDir)
        {
            _fileDropService.SetReceiveDirectory(savedReceiveDir);
        }

        _fileDropService.StateChanged += snap =>
        {
            _ = Dispatcher.BeginInvoke(() => PostToWeb(new { type = "fileDropUpdated", fileDrop = snap }));
        };
        _fileDropService.FileReceived += item =>
        {
            _ = Dispatcher.BeginInvoke(() =>
                _notificationService.Show("局域网快传收到文件", $"{item.FileName}（来自 {item.SenderName}）", "filedrop"));
        };

        _btBatteryService.BatteriesChanged += devices =>
        {
            _ = Dispatcher.BeginInvoke(() => PostToWeb(new { type = "bluetoothBatteriesUpdated", devices }));
        };

        _clipboardService.HistoryChanged += items =>
        {
            _ = Dispatcher.BeginInvoke(() => PostToWeb(new { type = "clipboardUpdated", items }));
        };

        // Restore referenced photo files from PhotosPlugin independent config (only file path references are stored)
        SyncReferencedPhotosFromConfig(_storage.LoadScopedConfig(true, "plugin.photos"));

        _settings.UpdateCheckIntervalHours = UpdateService.NormalizeIntervalHours(_settings.UpdateCheckIntervalHours);

        var workArea = SystemParameters.WorkArea;
        int initMaxCols = WidgetGridEngine.GetMaxAllowedColumns(_license.Current.IsPro, workArea.Width);
        _settings.Columns = Math.Clamp(_settings.Columns, WidgetGridEngine.MinCols, initMaxCols);

        Title = "MinusOne";
        WindowStyle = WindowStyle.None;
        ResizeMode = ResizeMode.NoResize;
        ShowInTaskbar = false;
        ShowActivated = false;
        Background = Brushes.Transparent;

        // 不再挂载 WindowChrome：WindowChrome 在 GlassFrameThickness=0 且 CornerRadius>0 时会秘密调用
        // GDI SetWindowRgn 并覆写 DwmExtendFrameIntoClientArea，破坏 DWM 每像素 Alpha 合成（造成黑底/锯齿角）。
        // 无边框 + NoResize 本身零非客户区，再配合 Win32Interop.ApplyWin11Backdrop 的 DwmEnableBlurBehindWindow
        // 与 WebView2 透明合成层，可实现零黑底、零直角外框的 28px 抗锯齿圆角窗口。

        Width = WidgetGridEngine.CalculatePanelWidth(_settings.Columns);
        Height = Math.Max(420, workArea.Height - EdgeMarginTop - EdgeMarginBottom);
        Top = workArea.Top + EdgeMarginTop;
        Left = GetOffscreenLeft();

        _webView = new WebView2
        {
            DefaultBackgroundColor = System.Drawing.Color.Transparent
        };
        Content = _webView;

        _autoHideTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(380) };
        _autoHideTimer.Tick += (_, _) =>
        {
            _autoHideTimer.Stop();
            if (CanAutoHideNow() && !IsCursorInsideSidebarOrRightEdge())
            {
                SlideOut();
            }
        };

        _telemetryTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(2200) };
        _telemetryTimer.Tick += async (_, _) => await PushLiveTelemetryAsync();

        // 极轻量后台到点提醒调度器（每秒仅做一次整数比较，无告警时 0 分配 / 0% CPU；确保面板隐藏时专注计时与提醒事项也能准时弹窗）
        _backgroundAlarmTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        _backgroundAlarmTimer.Tick += (_, _) => CheckBackgroundAlarms();
        _backgroundAlarmTimer.Start();

        _firstPaintFallbackTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(2500) };
        _firstPaintFallbackTimer.Tick += (_, _) =>
        {
            _firstPaintFallbackTimer.Stop();
            if (!_firstPaintDone)
            {
                _firstPaintDone = true;
                CompletePendingOpenAfterFirstPaint();
            }
        };

        _hideFallbackTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(280) };
        _hideFallbackTimer.Tick += (_, _) => FinishSlideOutHide();

        _slideInCompleteTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(360) };
        _slideInCompleteTimer.Tick += (_, _) =>
        {
            _slideInCompleteTimer.Stop();
            if (CanAutoHideNow() && !IsCursorInsideSidebarOrRightEdge())
            {
                _autoHideTimer.Stop();
                _autoHideTimer.Start();
            }
        };

        _elevateFallbackTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(600) };
        _elevateFallbackTimer.Tick += (_, _) => FinishElevateToFloatingOverlay(_elevateSeq, fromFallback: true);

        // 仅在设置弹层打开期间开启的零钩子失焦/窗外点击监听（设置关闭时完全停止，0% 空闲 CPU）
        _settingsFocusWatchTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(100) };
        _settingsFocusWatchTimer.Tick += (_, _) => CheckSettingsExternalClickOrBlur();

        // 自动更新状态实时同步至 WebUI（角标、进度条与「立即更新」按钮）
        _updateService.StateChanged += snap =>
        {
            _ = Dispatcher.BeginInvoke(() => PostToWeb(new { type = "updateState", update = snap }));
        };

        // 后台定时检查更新调度器（每 5 分钟核对一次是否到达用户设定的 1h / 12h / 24h 周期）
        _updateScheduleTimer = new DispatcherTimer { Interval = TimeSpan.FromMinutes(5) };
        _updateScheduleTimer.Tick += (_, _) =>
        {
            if (_updateService.ShouldRunScheduledCheck(_settings.UpdateCheckIntervalHours))
            {
                _ = _updateService.CheckAndAutoDownloadAsync(force: false);
            }
        };
        _updateScheduleTimer.Start();

        // 启动 6 秒后执行首次无感后台检查（避开首屏渲染期）
        var startupUpdateProbe = new DispatcherTimer { Interval = TimeSpan.FromSeconds(6) };
        startupUpdateProbe.Tick += (_, _) =>
        {
            startupUpdateProbe.Stop();
            _ = _updateService.CheckAndAutoDownloadAsync(force: false);
        };
        startupUpdateProbe.Start();

        _theme.EffectiveThemeChanged += (_, effective) =>
        {
            Dispatcher.Invoke(() =>
            {
                ApplyBackdrop();
                PostToWeb(new { type = "themeChanged", effectiveTheme = effective.ToString().ToLowerInvariant(), selectedMode = _settings.Theme.ToString() });
            });
        };

        SourceInitialized += OnSourceInitialized;
        Loaded += async (_, _) => await InitializeWebViewAsync();
        Deactivated += (_, _) =>
        {
            _ = Dispatcher.BeginInvoke(() =>
            {
                if (_isModalDialogOpen || _isElevating || Win32Interop.IsWindowForeground(this))
                    return;

                if (_isSettingsOpenInWeb)
                {
                    if (DateTimeOffset.UtcNow - _settingsOpenedAtUtc >= TimeSpan.FromMilliseconds(160))
                    {
                        DismissSettingsOnExternalBlur();
                    }
                    return;
                }

                if (_isOpen && _isFloatingOverlay && !_isEditingInWeb)
                {
                    SlideOut();
                }
            });
        };
    }

    private void OnSourceInitialized(object? sender, EventArgs e)
    {
        Win32Interop.HideFromAltTab(this);

        var hwnd = new WindowInteropHelper(this).Handle;
        var source = HwndSource.FromHwnd(hwnd);
        if (source?.CompositionTarget is not null)
        {
            // 非分层窗口默认把 alpha=0 的区域合成成黑色。置为 Transparent 之后，
            // 即使把玻璃框收回 0（= 没有 DWM 投影），窗口也能真正透出桌面。
            source.CompositionTarget.BackgroundColor = Colors.Transparent;
        }

        ApplyBackdrop();
        ApplyWindowLayerState();

        source?.AddHook(WndProcHook);
        _clipboardService.AttachToWindow(hwnd);
    }

    private bool IsRestingOnDesktopLayer => _settings.DesktopAlwaysVisible && !_isFloatingOverlay;

    private IntPtr WndProcHook(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        if (msg == Win32Interop.WM_WINDOWPOSCHANGING && IsRestingOnDesktopLayer)
        {
            var pos = Marshal.PtrToStructure<Win32Interop.WINDOWPOS>(lParam);
            pos.hwndInsertAfter = Win32Interop.HWND_BOTTOM;
            Marshal.StructureToPtr(pos, lParam, true);
        }
        else if (msg == Win32Interop.WM_DWMCOMPOSITIONCHANGED || msg == Win32Interop.WM_DISPLAYCHANGE)
        {
            ApplyBackdrop();
            if (msg == Win32Interop.WM_DISPLAYCHANGE)
            {
                int screenMax = WidgetGridEngine.CalculateMaxColumnsForScreen(SystemParameters.WorkArea.Width);
                PostToWeb(new { type = "screenMetrics", maxScreenColumns = screenMax });
            }
        }
        else if (msg == ClipboardHistoryService.WM_CLIPBOARDUPDATE)
        {
            _ = Dispatcher.BeginInvoke(() => _clipboardService.OnClipboardUpdated());
        }
        return IntPtr.Zero;
    }

    private async Task InitializeWebViewAsync()
    {
        if (_webReady) return;
        try
        {
            // Keep WebView2 user data strictly inside <InstallDir>\Data\WebView2 (or MSIX LocalFolder)
            var userDataFolder = Path.Combine(_storage.DataDirectory, "WebView2");
            Directory.CreateDirectory(userDataFolder);

            var env = await CoreWebView2Environment.CreateAsync(null, userDataFolder);
            await _webView.EnsureCoreWebView2Async(env);
            _webView.DefaultBackgroundColor = System.Drawing.Color.Transparent;

            var core = _webView.CoreWebView2;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsZoomControlEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
#if !DEBUG
            core.Settings.AreDevToolsEnabled = false;
#endif

            var webUiDir = Path.Combine(AppContext.BaseDirectory, "WebUI");
            Directory.CreateDirectory(webUiDir);
            core.SetVirtualHostNameToFolderMapping("app.minusone.local", webUiDir, CoreWebView2HostResourceAccessKind.Allow);
            core.SetVirtualHostNameToFolderMapping("plugins.minusone.local", _pluginManager.BuiltInPluginsDirectory, CoreWebView2HostResourceAccessKind.Allow);

            if (!string.Equals(
                    Path.GetFullPath(_pluginManager.UserPluginsDirectory).TrimEnd('\\'),
                    Path.GetFullPath(_pluginManager.BuiltInPluginsDirectory).TrimEnd('\\'),
                    StringComparison.OrdinalIgnoreCase))
            {
                core.SetVirtualHostNameToFolderMapping("userplugins.minusone.local", _pluginManager.UserPluginsDirectory, CoreWebView2HostResourceAccessKind.Allow);
            }

            // Serve lightweight cached thumbnails for referenced user photos natively via virtual host mapping
            var photosCacheDir = _storage.GetPluginCacheDirectory("plugin.photos");
            core.SetVirtualHostNameToFolderMapping("photos.minusone.local", photosCacheDir, CoreWebView2HostResourceAccessKind.Allow);

            // 伪液态玻璃：把壁纸所在的目录挂到虚拟主机，页面里用同一张图复刻桌面，
            // 卡片才能用 backdrop-filter 模糊到"真实的壁纸"（DWM 层取不到）。
            var wallpaperPath = Win32Interop.GetWallpaperPath();
            if (wallpaperPath is not null)
            {
                var wallpaperDir = Path.GetDirectoryName(wallpaperPath);
                if (!string.IsNullOrEmpty(wallpaperDir))
                {
                    try
                    {
                        core.SetVirtualHostNameToFolderMapping("wallpaper.minusone.local", wallpaperDir, CoreWebView2HostResourceAccessKind.Allow);
                        _wallpaperUrl = $"https://wallpaper.minusone.local/{Uri.EscapeDataString(Path.GetFileName(wallpaperPath))}";
                    }
                    catch (Exception ex)
                    {
                        Log.Warn($"壁纸目录挂载失败，伪液态玻璃不可用：{ex.Message}");
                        _wallpaperUrl = null;
                    }
                }
            }

            core.WebMessageReceived += OnWebMessageReceived;
            core.Navigate("https://app.minusone.local/index.html");
            _webReady = true;
        }
        catch (Exception ex)
        {
            Log.Error("WebView2 初始化失败（大概率是缺少 Edge WebView2 Runtime）", ex);
            System.Windows.MessageBox.Show(
                $"WebView2 初始化失败，请确认系统已安装 Microsoft Edge WebView2 Runtime。\n\n{ex.Message}",
                "MinusOne",
                MessageBoxButton.OK,
                MessageBoxImage.Error);
        }
    }

    /// <summary>WebUI 侧未捕获异常（window.onerror / unhandledrejection / 插件 import 失败）统一落日志。</summary>
    private static void LogClientError(JsonElement root)
    {
        var message = root.TryGetProperty("message", out var m) ? m.GetString() : null;
        var stack = root.TryGetProperty("stack", out var s) ? s.GetString() : null;
        var source = root.TryGetProperty("source", out var src) ? src.GetString() : null;

        if (string.IsNullOrWhiteSpace(message) && string.IsNullOrWhiteSpace(stack))
        {
            message = "(无消息内容)";
        }

        var text = string.IsNullOrWhiteSpace(source) ? message : $"[{source}] {message}";

        if (!string.IsNullOrWhiteSpace(stack))
        {
            text = $"{text}{Environment.NewLine}{stack}";
        }

        Log.Error($"WebUI 异常：{text}");
    }

    private async void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs e)
    {
        try
        {
            using var doc = JsonDocument.Parse(e.WebMessageAsJson);
            var root = doc.RootElement;
            if (!root.TryGetProperty("type", out var typeProp)) return;
            var msgType = typeProp.GetString();

            switch (msgType)
            {
                case "clientError":
                    LogClientError(root);
                    break;

                case "ready":
                    await PushInitialStateAsync();
                    if (_isOpen || _pendingSlideIn || _pendingDesktopShow) await PushLiveTelemetryAsync(forceAll: true);
                    break;

                case "firstPaint":
                    _firstPaintDone = true;
                    _firstPaintFallbackTimer.Stop();
                    CompletePendingOpenAfterFirstPaint();
                    break;

                case "slideOutDone":
                    FinishSlideOutHide();
                    break;

                case "readyToElevate":
                    int? readySeq = root.TryGetProperty("seq", out var seqProp) && seqProp.TryGetInt32(out var sv) ? sv : null;
                    FinishElevateToFloatingOverlay(readySeq, fromFallback: false);
                    break;

                case "mouseEnter":
                    _autoHideTimer.Stop();
                    break;

                case "mouseLeave":
                    if (CanAutoHideNow() && !IsCursorInsideSidebarOrRightEdge())
                    {
                        _autoHideTimer.Stop();
                        _autoHideTimer.Start();
                    }
                    break;

                case "uiState":
                    bool wasSettingsOpen = _isSettingsOpenInWeb;
                    if (root.TryGetProperty("editing", out var ed)) _isEditingInWeb = ed.GetBoolean();
                    if (root.TryGetProperty("settingsOpen", out var so)) _isSettingsOpenInWeb = so.GetBoolean();
                    if (_isEditingInWeb || _isSettingsOpenInWeb) _autoHideTimer.Stop();

                    if (_isSettingsOpenInWeb && !wasSettingsOpen)
                    {
                        _settingsOpenedAtUtc = DateTimeOffset.UtcNow;
                        _hadForegroundDuringSettings = Win32Interop.IsWindowForeground(this);
                        Activate();
                        if (Win32Interop.IsWindowForeground(this)) _hadForegroundDuringSettings = true;
                        _settingsFocusWatchTimer.Start();
                    }
                    else if (!_isSettingsOpenInWeb)
                    {
                        _settingsFocusWatchTimer.Stop();
                        _hadForegroundDuringSettings = false;
                        if (wasSettingsOpen) SaveSettings();
                    }

                    // 编辑 / 设置时窗口自动切回非透明模式（浮出底板 + 投影）
                    ApplyBackdrop();
                    // 若刚刚在设置里打开了「桌面始终显示」且当前底下没有遮挡窗口，关闭设置后直接沉回桌面常驻层
                    if (!_isElevating && !_isEditingInWeb && !_isSettingsOpenInWeb && _isFloatingOverlay && _settings.DesktopAlwaysVisible && !IsSidebarAreaOccluded())
                    {
                        SinkToDesktopInPlace();
                    }
                    break;

                case "setColumns":
                    if (root.TryGetProperty("cols", out var colsProp))
                        SetColumns(colsProp.GetInt32());
                    break;

                case "saveWidgets":
                    if (root.TryGetProperty("widgets", out var widgetsEl))
                    {
                        var parsed = JsonSerializer.Deserialize<List<WidgetInstance>>(widgetsEl.GetRawText(), JsonOptions);
                        if (parsed is not null)
                        {
                            _settings.Widgets = parsed;
                            SaveSettings();
                        }
                    }
                    break;

                case "setTheme":
                    if (root.TryGetProperty("mode", out var modeProp) &&
                        Enum.TryParse<ThemeMode>(modeProp.GetString(), ignoreCase: true, out var tm))
                    {
                        _settings.Theme = tm;
                        _theme.ApplyTheme(tm);
                        ApplyBackdrop();
                        SaveSettings();
                    }
                    break;

                case "setBool":
                    if (root.TryGetProperty("key", out var kProp) && root.TryGetProperty("value", out var vProp))
                    {
                        bool val = vProp.GetBoolean();
                        switch (kProp.GetString())
                        {
                            case "desktopAlwaysVisible":
                                _settings.DesktopAlwaysVisible = val;
                                HandleDesktopAlwaysVisibleChanged(val);
                                break;
                            case "rightEdgeFloatEnabled":
                                _settings.RightEdgeFloatEnabled = val;
                                SyncEdgeTriggerVisibility();
                                break;
                            case "transparentBackground":
                                _settings.TransparentBackground = val;
                                ApplyBackdrop();
                                break;
                            case "autoHideOnMouseLeave":
                                _settings.AutoHideOnMouseLeave = val;
                                if (!val) _autoHideTimer.Stop();
                                break;
                            case "gameModeEnabled":
                                _settings.GameModeEnabled = val;
                                _edgeTrigger.RefreshSuppressionState();
                                break;
                            case "widgetTransparent":
                                _settings.WidgetTransparent = val;
                                _settings.WidgetTransparency = val ? Math.Max(1, _settings.WidgetTransparency == 0 ? 50 : _settings.WidgetTransparency) : 0;
                                break;
                            case "notificationsEnabled":
                                _settings.NotificationsEnabled = val;
                                break;
                            case "notificationShowDetails":
                                _settings.NotificationShowDetails = val;
                                break;
                        }
                        SaveSettings();
                    }
                    break;

                case "setNotificationPosition":
                    if (root.TryGetProperty("position", out var npProp))
                    {
                        var pos = npProp.GetString();
                        _settings.NotificationPosition = string.Equals(pos, "BottomRight", StringComparison.OrdinalIgnoreCase)
                            ? "BottomRight"
                            : "TopRight";
                        SaveSettings();
                    }
                    break;

                case "setNotificationDuration":
                    if (root.TryGetProperty("seconds", out var ndProp) && ndProp.TryGetInt32(out int ndSec))
                    {
                        _settings.NotificationDurationSeconds = Math.Clamp(ndSec, 0, 31);
                        SaveSettings();
                    }
                    break;

                case "notify":
                    {
                        string nTitle = root.TryGetProperty("title", out var nt) ? (nt.GetString() ?? "MinusOne 提醒") : "MinusOne 提醒";
                        string nBody = root.TryGetProperty("body", out var nb) ? (nb.GetString() ?? string.Empty) : string.Empty;
                        string nCat = root.TryGetProperty("category", out var nc) ? (nc.GetString() ?? "default") : "default";
                        bool isPreview = root.TryGetProperty("preview", out var npv) && npv.ValueKind == JsonValueKind.True;
                        _notificationService.Show(nTitle, nBody, nCat, bypassEnableCheck: isPreview);
                    }
                    break;

                case "scheduleFocusDeadline":
                    {
                        long endMs = root.TryGetProperty("endUnixMs", out var em) && em.TryGetInt64(out long v) ? v : 0;
                        _focusDeadlineUnixMs = endMs;
                        _focusDeadlineTitle = root.TryGetProperty("title", out var ft) ? (ft.GetString() ?? "专注计时") : "专注计时";
                        _focusDeadlineBody = root.TryGetProperty("body", out var fb) ? (fb.GetString() ?? "计时已完成") : "计时已完成";
                    }
                    break;

                case "savePluginConfig":
                    if (root.TryGetProperty("pluginId", out var pidProp) && root.TryGetProperty("config", out var pcfgProp))
                    {
                        var pid = pidProp.GetString();
                        if (!string.IsNullOrWhiteSpace(pid))
                        {
                            _storage.SaveScopedConfig(isPlugin: true, pid, pcfgProp);
                            if (string.Equals(pid, "plugin.photos", StringComparison.OrdinalIgnoreCase))
                            {
                                SyncReferencedPhotosFromConfig(pcfgProp);
                            }
                        }
                    }
                    break;

                case "saveWidgetConfig":
                    if (root.TryGetProperty("widgetType", out var widProp) && root.TryGetProperty("config", out var wcfgProp))
                    {
                        var wid = widProp.GetString();
                        if (!string.IsNullOrWhiteSpace(wid))
                        {
                            _storage.SaveScopedConfig(isPlugin: false, wid, wcfgProp);
                        }
                    }
                    break;

                case "readScopedCache":
                    if (root.TryGetProperty("reqId", out var rcReq) &&
                        root.TryGetProperty("scopeId", out var rcScope) &&
                        root.TryGetProperty("key", out var rcKey))
                    {
                        bool isPlug = !root.TryGetProperty("isPlugin", out var ip) || ip.GetBoolean();
                        string? content = _storage.LoadScopedCacheText(isPlug, rcScope.GetString() ?? "", rcKey.GetString() ?? "");
                        PostToWeb(new { type = "scopedCacheResult", reqId = rcReq.GetString(), content });
                    }
                    break;

                case "writeScopedCache":
                    if (root.TryGetProperty("scopeId", out var wcScope) &&
                        root.TryGetProperty("key", out var wcKey))
                    {
                        bool isPlug = !root.TryGetProperty("isPlugin", out var ip) || ip.GetBoolean();
                        string content = root.TryGetProperty("content", out var wcVal) ? (wcVal.GetString() ?? "") : "";
                        _storage.SaveScopedCacheText(isPlug, wcScope.GetString() ?? "", wcKey.GetString() ?? "", content);
                    }
                    break;

                case "execSystemSwitch":
                    if (root.TryGetProperty("action", out var swActProp))
                    {
                        string swAct = swActProp.GetString() ?? string.Empty;
                        if (string.Equals(swAct, "dnd", StringComparison.OrdinalIgnoreCase))
                        {
                            _settings.NotificationsEnabled = !_settings.NotificationsEnabled;
                            SaveSettings();
                            var swSnap = await _systemControl.GetStateAsync();
                            PostToWeb(new
                            {
                                type = "systemSwitchesUpdated",
                                switches = swSnap,
                                ok = true,
                                message = string.Empty,
                                action = swAct,
                                notificationsEnabled = _settings.NotificationsEnabled
                            });
                            break;
                        }
                        var (ok, msg, swState) = await _systemControl.ExecuteAsync(swAct);
                        PostToWeb(new { type = "systemSwitchesUpdated", switches = swState, ok, message = msg, action = swAct });
                        if (swAct == "cleanMemory" && !string.IsNullOrWhiteSpace(msg))
                        {
                            _notificationService.Show("内存清理完成", msg, "system");
                        }
                    }
                    break;

                case "requestLyrics":
                    if (root.TryGetProperty("title", out var ltProp))
                    {
                        string lTitle = ltProp.GetString() ?? string.Empty;
                        string lArtist = root.TryGetProperty("artist", out var laProp) ? (laProp.GetString() ?? string.Empty) : string.Empty;
                        int lDur = root.TryGetProperty("durationSec", out var ldProp) && ldProp.TryGetDouble(out double d) ? (int)Math.Round(d) : 0;
                        var lines = await _nativeData.GetLyricsAsync(_storage, lTitle, lArtist, lDur);
                        PostToWeb(new { type = "lyricsResult", title = lTitle, artist = lArtist, lines });
                    }
                    break;

                case "pickQuickLink":
                    {
                        PickedAppShortcut? picked = null;
                        _isModalDialogOpen = true;
                        try
                        {
                            picked = _nativeData.PickQuickLinkTarget();
                        }
                        finally
                        {
                            _isModalDialogOpen = false;
                            if (_isOpen && _isFloatingOverlay) Activate();
                        }
                        if (picked is not null)
                        {
                            PostToWeb(new { type = "quickLinkPicked", item = picked });
                        }
                    }
                    break;

                case "pickPhotoFiles":
                    {
                        bool append = root.TryGetProperty("append", out var apProp) && apProp.ValueKind == JsonValueKind.True;
                        int slot = root.TryGetProperty("slot", out var slotProp) && slotProp.TryGetInt32(out var sIdx) ? sIdx : -1;
                        IReadOnlyList<string>? pickedFiles = null;
                        _isModalDialogOpen = true;
                        try
                        {
                            pickedFiles = _nativeData.PickPhotoFiles(multiselect: slot < 0);
                        }
                        finally
                        {
                            _isModalDialogOpen = false;
                            if (_isOpen && _isFloatingOverlay) Activate();
                        }
                        if (pickedFiles is { Count: > 0 })
                        {
                            List<string> merged;
                            if (slot >= 0 && slot < 24)
                            {
                                merged = _nativeData.GetReferencedPhotoFiles().ToList();
                                while (merged.Count <= slot) merged.Add(string.Empty);
                                merged[slot] = pickedFiles[0];
                            }
                            else
                            {
                                merged = append
                                    ? _nativeData.GetReferencedPhotoFiles().Concat(pickedFiles).Distinct(StringComparer.OrdinalIgnoreCase).Take(24).ToList()
                                    : pickedFiles.Take(24).ToList();
                            }
                            _nativeData.SetReferencedPhotoFiles(merged);
                            PostToWeb(new
                            {
                                type = "photoFilesPicked",
                                files = merged,
                                photos = _nativeData.ListLocalPhotoUrls(_storage.GetPluginCacheDirectory("plugin.photos")),
                                slot
                            });
                        }
                    }
                    break;

                case "copyClipboardItem":
                    if (root.TryGetProperty("id", out var cbIdProp))
                    {
                        string cbId = cbIdProp.GetString() ?? string.Empty;
                        bool ok = _clipboardService.CopyItemToSystemClipboard(cbId);
                        PostToWeb(new { type = "clipboardCopied", id = cbId, ok });
                    }
                    break;

                case "pinClipboardItem":
                    if (root.TryGetProperty("id", out var pinIdProp))
                    {
                        _clipboardService.TogglePin(pinIdProp.GetString() ?? string.Empty);
                    }
                    break;

                case "deleteClipboardItem":
                    if (root.TryGetProperty("id", out var delIdProp))
                    {
                        _clipboardService.DeleteItem(delIdProp.GetString() ?? string.Empty);
                    }
                    break;

                case "clearClipboardHistory":
                    _clipboardService.ClearUnpinned();
                    break;

                case "fileDropToggle":
                    {
                        bool enable = root.TryGetProperty("enable", out var fdEnableProp) && fdEnableProp.ValueKind == JsonValueKind.True;
                        if (enable) _fileDropService.Start();
                        else _fileDropService.Stop();
                    }
                    break;

                case "fileDropRefresh":
                    _fileDropService.AnnounceNow();
                    PostToWeb(new { type = "fileDropUpdated", fileDrop = _fileDropService.GetSnapshot() });
                    break;

                case "fileDropPickDir":
                    {
                        string? pickedDir = null;
                        _isModalDialogOpen = true;
                        try
                        {
                            pickedDir = _fileDropService.PickReceiveDirectory();
                        }
                        finally
                        {
                            _isModalDialogOpen = false;
                            if (_isOpen && _isFloatingOverlay) Activate();
                        }
                        if (!string.IsNullOrWhiteSpace(pickedDir))
                        {
                            var cfgEl = JsonSerializer.SerializeToElement(new { receiveDir = pickedDir });
                            _storage.SaveScopedConfig(true, "plugin.filedrop", cfgEl);
                            PostToWeb(new { type = "fileDropUpdated", fileDrop = _fileDropService.GetSnapshot() });
                        }
                    }
                    break;

                case "fileDropOpenDir":
                    try
                    {
                        string dir = _fileDropService.ReceiveDirectory;
                        Directory.CreateDirectory(dir);
                        Process.Start(new ProcessStartInfo("explorer.exe", $"\"{dir}\"") { UseShellExecute = true });
                    }
                    catch (Exception ex)
                    {
                        Log.Warn($"打开快传接收目录失败：{ex.Message}");
                    }
                    break;

                case "fileDropSendToPeer":
                    if (root.TryGetProperty("fingerprint", out var fpProp))
                    {
                        string peerFp = fpProp.GetString() ?? string.Empty;
                        IReadOnlyList<string>? filesToSend = null;
                        _isModalDialogOpen = true;
                        try
                        {
                            filesToSend = _fileDropService.PickFilesToSend();
                        }
                        finally
                        {
                            _isModalDialogOpen = false;
                            if (_isOpen && _isFloatingOverlay) Activate();
                        }
                        if (filesToSend is { Count: > 0 } && !string.IsNullOrWhiteSpace(peerFp))
                        {
                            _ = Task.Run(() => _fileDropService.SendFilesToPeerAsync(peerFp, filesToSend));
                        }
                    }
                    break;

                case "syncCalendarIcs":
                    if (root.TryGetProperty("url", out var icsUrlProp))
                    {
                        string icsUrl = icsUrlProp.GetString() ?? string.Empty;
                        bool force = root.TryGetProperty("force", out var fProp) && fProp.ValueKind == JsonValueKind.True;
                        var (ok, msg, events) = await _nativeData.FetchCalendarIcsAsync(_storage, icsUrl, force);
                        PostToWeb(new { type = "calendarIcsResult", url = icsUrl, ok, message = msg, events });
                    }
                    break;

                case "setWidgetTransparency":
                    if (root.TryGetProperty("value", out var wtProp) && wtProp.TryGetInt32(out int wtVal))
                    {
                        _settings.WidgetTransparency = Math.Clamp(wtVal, 0, 100);
                        _settings.WidgetTransparent = _settings.WidgetTransparency > 0;
                        SaveSettings();
                    }
                    break;

                case "setStartup":
                    if (root.TryGetProperty("enabled", out var enProp))
                    {
                        var desired = enProp.GetBoolean();
                        var (ok, msg) = await _startup.SetEnabledAsync(desired);
                        var actual = await _startup.IsEnabledAsync();
                        PostToWeb(new { type = "startupState", enabled = actual, ok, message = msg });
                    }
                    break;

                case "activateLicense":
                    if (root.TryGetProperty("code", out var codeProp))
                    {
                        var (ok, msg) = await _license.ActivateAsync(codeProp.GetString() ?? string.Empty);
                        PostToWeb(new { type = "licenseResult", ok, message = msg, status = _license.Current });
                    }
                    break;

                case "refreshPlugins":
                    _pluginManager.DiscoverAll();
                    PostToWeb(new { type = "pluginsUpdated", plugins = _pluginManager.GetDiscoveredPlugins() });
                    break;

                case "openPluginsFolder":
                    Process.Start(new ProcessStartInfo("explorer.exe", _pluginManager.UserPluginsDirectory) { UseShellExecute = true });
                    break;

                case "launch":
                    if (root.TryGetProperty("target", out var targetProp))
                    {
                        var target = targetProp.GetString();
                        if (!string.IsNullOrWhiteSpace(target))
                        {
                            try
                            {
                                Process.Start(new ProcessStartInfo(target) { UseShellExecute = true });
                            }
                            catch (Exception ex)
                            {
                                Log.Warn($"启动目标失败（{target}）：{ex.Message}");
                            }
                        }
                    }
                    break;

                case "mediaControl":
                    if (root.TryGetProperty("action", out var actProp))
                    {
                        string actStr = actProp.GetString() ?? string.Empty;
                        if (string.Equals(actStr, "setVolume", StringComparison.OrdinalIgnoreCase) &&
                            root.TryGetProperty("volume", out var volProp) &&
                            volProp.TryGetInt32(out int volPct))
                        {
                            _systemControl.SetMasterVolumePercent(volPct);
                            var swVol = await _systemControl.GetStateAsync();
                            PostToWeb(new { type = "systemSwitchesUpdated", switches = swVol, ok = true, message = string.Empty, action = "setVolume" });
                            break;
                        }

                        string? appId = root.TryGetProperty("appId", out var aidProp) ? aidProp.GetString() : null;
                        double? seekSec = root.TryGetProperty("seekSec", out var skProp) && skProp.TryGetDouble(out double sVal) ? sVal : null;
                        await _nativeData.ControlMediaAsync(actStr, appId, seekSec);
                        await Task.Delay(180);
                        await PushLiveTelemetryAsync(forceAll: true);
                    }
                    break;

                case "searchWeatherCity":
                    if (root.TryGetProperty("query", out var qProp))
                    {
                        var q = qProp.GetString() ?? string.Empty;
                        var cities = await _weatherService.SearchCitiesAsync(q);
                        PostToWeb(new { type = "weatherCities", query = q, cities });
                    }
                    break;

                case "selectWeatherCity":
                    if (root.TryGetProperty("id", out var idProp))
                    {
                        var newId = idProp.GetString() ?? string.Empty;
                        var newName = root.TryGetProperty("name", out var nProp) ? (nProp.GetString() ?? string.Empty) : string.Empty;
                        var newAdm2 = root.TryGetProperty("adm2", out var aProp) ? (aProp.GetString() ?? string.Empty) : string.Empty;
                        if (!string.IsNullOrWhiteSpace(newId))
                        {
                            _settings.WeatherLocationId = newId.Trim();
                            if (!string.IsNullOrWhiteSpace(newName)) _settings.WeatherCityName = newName.Trim();
                            _settings.WeatherParentCity = newAdm2.Trim();
                            SaveSettings();
                            _ = RefreshWeatherInBackgroundAsync(force: true);
                        }
                    }
                    break;

                case "refreshWeather":
                    _ = RefreshWeatherInBackgroundAsync(force: true);
                    break;

                case "setUpdateInterval":
                    if (root.TryGetProperty("hours", out var hrsProp) && hrsProp.TryGetInt32(out int rawHours))
                    {
                        _settings.UpdateCheckIntervalHours = UpdateService.NormalizeIntervalHours(rawHours);
                        SaveSettings();
                        if (_updateService.ShouldRunScheduledCheck(_settings.UpdateCheckIntervalHours))
                        {
                            _ = _updateService.CheckAndAutoDownloadAsync(force: false);
                        }
                    }
                    break;

                case "checkUpdateNow":
                    _ = _updateService.CheckAndAutoDownloadAsync(force: true);
                    break;

                case "installUpdate":
                    if (_updateService.TryLaunchPendingUpdate(out var installErr))
                    {
                        System.Windows.Application.Current.Shutdown();
                    }
                    else if (!string.IsNullOrWhiteSpace(installErr))
                    {
                        PostToWeb(new
                        {
                            type = "updateState",
                            update = _updateService.Current with { Status = "error", Message = installErr }
                        });
                    }
                    break;

                case "openFeedback":
                    OpenFeedbackIssues();
                    break;

                case "close":
                    SlideOut();
                    break;
            }
        }
        catch (Exception ex)
        {
            // 宿主不能被畸形消息拖垮，但消息处理失败通常是"某个功能点了没反应"的根因，必须留痕
            Log.Error($"WebUI 消息处理失败（{ex.GetType().Name}）", ex);
        }
    }

    private async Task PushInitialStateAsync()
    {
        _pluginManager.DiscoverAll();
        bool startupEnabled = await _startup.IsEnabledAsync();
        var switches = await _systemControl.GetStateAsync(forceRadios: true);
        _lastOverApp = ComputeIsOverAppWindow();
        PostToWeb(new
        {
            type = "init",
            settings = _settings,
            effectiveTheme = _theme.EffectiveTheme.ToString().ToLowerInvariant(),
            license = _license.Current,
            startupEnabled,
            plugins = _pluginManager.GetDiscoveredPlugins(),
            pluginConfigs = _storage.LoadAllScopedConfigs(isPlugin: true),
            widgetConfigs = _storage.LoadAllScopedConfigs(isPlugin: false),
            switches,
            bluetoothBatteries = _btBatteryService.Current,
            clipboardItems = _clipboardService.Items,
            fileDrop = _fileDropService.GetSnapshot(),
            photos = _nativeData.ListLocalPhotoUrls(_storage.GetPluginCacheDirectory("plugin.photos")),
            photoFiles = _nativeData.GetReferencedPhotoFiles(),
            pluginsDirectory = _pluginManager.UserPluginsDirectory,
            maxScreenColumns = WidgetGridEngine.CalculateMaxColumnsForScreen(SystemParameters.WorkArea.Width),
            wallpaper = BuildWallpaperInfo(),
            weather = _weatherService.GetCachedSnapshot(_settings.WeatherLocationId),
            update = _updateService.Current,
            overApp = _lastOverApp,
            desktopResting = IsRestingOnDesktopLayer,
            startHidden = !_isOpen
        });

        _ = RefreshWeatherInBackgroundAsync(force: false);
        _ = RefreshBluetoothBatteriesInBackgroundAsync(force: true);
    }

    /// <summary>
    /// 伪液态玻璃所需的壁纸复刻信息：图片地址 + 屏幕尺寸 + 窗口在屏幕上的偏移（均为 DIP）
    /// + 壁纸填充方式（WallpaperStyle：10 填充 / 6 适应 / 2 拉伸 / 0 居中 / 平铺）。
    /// 页面按这些参数把壁纸画在窗口底下，卡片再对它做 backdrop-filter。
    /// 偏移取「停靠后」的位置，避免滑入动画期间与 init 时序打架。
    /// </summary>
    private object? BuildWallpaperInfo()
    {
        if (_wallpaperUrl is null) return null;
        var workArea = SystemParameters.WorkArea;

        int style = 10;
        bool tile = false;
        try
        {
            using var key = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(@"Control Panel\Desktop");
            if (key is not null)
            {
                if (int.TryParse(key.GetValue("WallpaperStyle")?.ToString(), out var s)) style = s;
                tile = key.GetValue("TileWallpaper")?.ToString() == "1";
            }
        }
        catch
        {
            // 读不到就用「填充」兜底，这是 Win10/11 的默认值
        }

        return new
        {
            url = _wallpaperUrl,
            screenW = SystemParameters.PrimaryScreenWidth,
            screenH = SystemParameters.PrimaryScreenHeight,
            x = workArea.Right - Width - EdgeMarginRight,
            y = workArea.Top + EdgeMarginTop,
            style,
            tile
        };
    }

    private void PushWallpaperInfo()
    {
        if (_wallpaperUrl is null) return;
        PostToWeb(new { type = "wallpaper", wallpaper = BuildWallpaperInfo() });
    }

    private bool ComputeIsOverAppWindow()
    {
        if (IsRestingOnDesktopLayer)
            return false;

        var workArea = SystemParameters.WorkArea;
        double targetLeft = workArea.Right - Width - EdgeMarginRight;
        double targetTop = workArea.Top + EdgeMarginTop;
        double targetHeight = Math.Max(420, workArea.Height - EdgeMarginTop - EdgeMarginBottom);
        return Win32Interop.IsAreaCoveredByVisibleAppWindow(this, targetLeft, targetTop, Width, targetHeight, minOverlapRatio: 0.15);
    }

    /// <summary>
    /// 检测桌面上的小组件窗口区域当前是否被任何普通可见应用窗口遮挡（>= 3% 面积被盖住即视为遮挡）。
    /// </summary>
    public bool IsSidebarAreaOccluded()
    {
        var workArea = SystemParameters.WorkArea;
        double targetLeft = workArea.Right - Width - EdgeMarginRight;
        double targetTop = workArea.Top + EdgeMarginTop;
        double targetHeight = Math.Max(420, workArea.Height - EdgeMarginTop - EdgeMarginBottom);
        return Win32Interop.IsAreaCoveredByVisibleAppWindow(this, targetLeft, targetTop, Width, targetHeight, minOverlapRatio: 0.03);
    }

    /// <summary>
    /// 右边缘滑出触发条件：
    /// 1. 必须开启了「全屏右侧滑动」；
    /// 2. 当前尚未以顶层浮动态弹出（始终保证全局只有一个小组件窗口，绝不重复弹出）；
    /// 3. 仅当处于「全屏模式」下才允许右滑弹出；在桌面或非全屏窗口下始终保持桌面固定，不触发右滑。
    /// </summary>
    public bool ShouldAllowRightEdgeTrigger()
    {
        if (!_settings.RightEdgeFloatEnabled) return false;
        if (_isFloatingOverlay) return false;
        if (!_settings.DesktopAlwaysVisible) return true;
        return IsSidebarAreaOccluded() || Win32Interop.IsForegroundInFullscreenMode();
    }

    private void SyncOverAppState(bool force = false)
    {
        bool overApp = ComputeIsOverAppWindow();
        if (force || overApp != _lastOverApp)
        {
            _lastOverApp = overApp;
            PostToWeb(new { type = "overApp", overApp });
        }
    }

    private async Task PushLiveTelemetryAsync(bool forceAll = false)
    {
        if (!_webReady || (!_isOpen && !forceAll)) return;

        SyncOverAppState();

        var m = _metrics.Sample();
        var media = await _nativeData.GetMediaAsync();
        bool wifi = (_telemetryTickCount % 4 == 0 || forceAll) ? NativeDataService.IsWifiConnected() : true;
        var switches = (_telemetryTickCount % 3 == 0 || forceAll) ? await _systemControl.GetStateAsync() : null;

        if (_telemetryTickCount % 9 == 0 || forceAll)
        {
            _ = RefreshBluetoothBatteriesInBackgroundAsync(force: false);
        }

        if ((_telemetryTickCount % 40 == 0 || forceAll) && _weatherService.NeedsRefresh(_settings.WeatherLocationId))
        {
            _ = RefreshWeatherInBackgroundAsync(force: false);
        }
        _telemetryTickCount++;

        PostToWeb(new
        {
            type = "telemetry",
            metrics = new
            {
                cpu = Math.Round(m.CpuPercent, 1),
                ram = Math.Round(m.MemoryPercent, 1),
                ramUsedGb = m.UsedMemoryGb,
                ramTotalGb = m.TotalMemoryGb,
                gpu = Math.Round(m.GpuPercent, 1),
                disks = m.Disks,
                downBps = m.DownloadBytesPerSec,
                upBps = m.UploadBytesPerSec,
                diskReadBps = m.DiskReadBytesPerSec,
                diskWriteBps = m.DiskWriteBytesPerSec,
                thermalTempC = m.ThermalTempC,
                battery = m.BatteryPercent,
                isCharging = m.IsCharging,
                hasBattery = m.HasBattery,
                batteryRemainingSec = m.BatteryLifeRemainingSeconds
            },
            media,
            switches,
            bluetoothBatteries = _btBatteryService.Current,
            wifiConnected = wifi
        });
    }

    private async Task RefreshWeatherInBackgroundAsync(bool force)
    {
        var snap = await _weatherService.GetWeatherAsync(
            _settings.WeatherLocationId,
            _settings.WeatherCityName,
            _settings.WeatherParentCity,
            force);

        if (snap is not null)
        {
            _ = Dispatcher.BeginInvoke(() => PostToWeb(new { type = "weatherUpdated", weather = snap }));
        }
    }

    private void PostToWeb(object payload)
    {
        if (!_webReady || _webView.CoreWebView2 is null) return;
        try
        {
            var json = JsonSerializer.Serialize(payload, JsonOptions);
            _webView.CoreWebView2.PostWebMessageAsJson(json);
        }
        catch { }
    }

    private void ApplyBackdrop()
    {
        bool transparent = _settings.TransparentBackground && !_isEditingInWeb && !_isSettingsOpenInWeb;
        Win32Interop.ApplyWin11Backdrop(this, _theme.EffectiveTheme, transparent);
    }

    public void InitializeDisplayOnStartup(bool startMinimized)
    {
        if (_settings.DesktopAlwaysVisible)
        {
            // 用户手动双击启动时，若桌面右侧已被资源管理器或其他窗口遮挡，先在顶层滑出让用户立即看到，失焦后再沉回桌面层
            if (!startMinimized && IsSidebarAreaOccluded())
            {
                SlideInFloating();
                return;
            }
            ShowOnDesktopLayer();
            return;
        }

        if (!startMinimized)
        {
            SlideInFloating();
        }
        else
        {
            SyncEdgeTriggerVisibility();
        }
    }

    public void ShowFromExternalLaunch()
    {
        if (_isFloatingOverlay && _isOpen)
        {
            Activate();
            Win32Interop.PromoteTopmost(this);
            return;
        }

        if (_settings.DesktopAlwaysVisible && !IsSidebarAreaOccluded())
        {
            ShowOnDesktopLayer();
            return;
        }

        SlideInFloating();
    }

    public void OnRightEdgeTriggered()
    {
        if (!ShouldAllowRightEdgeTrigger()) return;
        SlideInFloating();
    }

    public void ToggleOpen()
    {
        if (_isFloatingOverlay)
        {
            SlideOut();
            return;
        }

        if (_settings.DesktopAlwaysVisible)
        {
            // 桌面常驻模式下：若被其他应用遮挡，点击托盘直接将同一个窗口浮到最上层；若未被遮挡则已在桌面显示
            if (IsSidebarAreaOccluded())
            {
                SlideInFloating();
            }
            return;
        }

        if (_isOpen) SlideOut(); else SlideInFloating();
    }

    public void ToggleEditMode()
    {
        if (!_isOpen || (_settings.DesktopAlwaysVisible && !_isFloatingOverlay && IsSidebarAreaOccluded()))
        {
            SlideInFloating();
        }
        if (_isElevating)
        {
            _pendingPostElevateMessageType = "toggleEdit";
            return;
        }
        PostToWeb(new { type = "toggleEdit" });
    }

    public void OpenActivationModal()
    {
        if (!_isOpen || (_settings.DesktopAlwaysVisible && !_isFloatingOverlay && IsSidebarAreaOccluded()))
        {
            SlideInFloating();
        }
        if (_isElevating)
        {
            _pendingPostElevateMessageType = "openSettings";
            return;
        }
        PostToWeb(new { type = "openSettings" });
    }

    private static double GetOffscreenLeft() =>
        SystemParameters.VirtualScreenLeft + SystemParameters.VirtualScreenWidth + 128.0;

    private void CompletePendingOpenAfterFirstPaint()
    {
        if (_pendingSlideIn)
        {
            _pendingSlideIn = false;
            _pendingDesktopShow = false;
            PerformSlideInFloating();
        }
        else if (_pendingDesktopShow)
        {
            _pendingDesktopShow = false;
            PerformShowOnDesktopLayer();
        }
        else if (!_isOpen && IsVisible)
        {
            Hide();
            SyncEdgeTriggerVisibility();
        }
    }

    private void EnsurePrewarmedOffscreen()
    {
        var workArea = SystemParameters.WorkArea;
        Height = Math.Max(420, workArea.Height - EdgeMarginTop - EdgeMarginBottom);
        if (!IsVisible)
        {
            var corner = Win32Interop.GetInvisibleWakeupCornerDip(this, Width, Height);
            Left = corner.X;
            Top = corner.Y;
            Show();
        }
        _firstPaintFallbackTimer.Stop();
        _firstPaintFallbackTimer.Start();
    }

    public void ShowOnDesktopLayer()
    {
        _hideFallbackTimer.Stop();
        if (!_firstPaintDone)
        {
            _pendingDesktopShow = true;
            EnsurePrewarmedOffscreen();
            return;
        }

        PerformShowOnDesktopLayer();
    }

    private void PerformShowOnDesktopLayer()
    {
        _elevateFallbackTimer.Stop();
        _isElevating = false;
        _pendingPostElevateMessageType = null;
        ++_elevateSeq;

        var workArea = SystemParameters.WorkArea;
        Height = Math.Max(420, workArea.Height - EdgeMarginTop - EdgeMarginBottom);
        Top = workArea.Top + EdgeMarginTop;
        Left = workArea.Right - Width - EdgeMarginRight;

        _isFloatingOverlay = false;
        _isOpen = true;

        if (!IsVisible)
        {
            Show();
        }

        ApplyBackdrop();
        ApplyWindowLayerState();

        _telemetryTimer.Start();
        PushWallpaperInfo();
        SyncOverAppState(force: true);
        PostToWeb(new { type = "restoreDesktop" });
        _ = PushLiveTelemetryAsync(forceAll: true);

        SyncEdgeTriggerVisibility();
    }

    public void SlideInFloating()
    {
        _hideFallbackTimer.Stop();

        if (!_firstPaintDone)
        {
            _pendingSlideIn = true;
            EnsurePrewarmedOffscreen();
            return;
        }

        PerformSlideInFloating();
    }

    private void PerformSlideInFloating()
    {
        if (_isFloatingOverlay && _isOpen)
        {
            if (_isElevating) return;
            Activate();
            Win32Interop.PromoteTopmost(this);
            return;
        }

        _autoHideTimer.Stop();
        _slideInCompleteTimer.Stop();
        _hideFallbackTimer.Stop();
        _elevateFallbackTimer.Stop();

        var workArea = SystemParameters.WorkArea;
        double targetHeight = Math.Max(420, workArea.Height - EdgeMarginTop - EdgeMarginBottom);
        if (Math.Abs(Height - targetHeight) > 0.5)
        {
            Height = targetHeight;
        }

        _isFloatingOverlay = true;
        _isElevating = true;
        _isOpen = true;
        int seq = ++_elevateSeq;
        _edgeTrigger.Hide();

        // 防闪核心：
        // 1. 窗口位于桌面底层（HWND_BOTTOM）被全屏/最大化窗口遮挡时，Chromium 的 NativeWindowOcclusionTrackerWin 会将页面置为
        //    OCCLUDED 并冻结 DirectComposition 表面（表面内残留着旧桌面常驻画面）。
        // 2. 若像旧逻辑那样移到 VirtualScreen 之外（交集 0 像素），Chromium 依然判定为 OCCLUDED，rAF 完全不跑，
        //    兜底定时器超时后把窗口拉回屏幕顶层就会重现「桌面组件先置顶闪一下 -> 消失 -> 再弹出」。
        // 3. 这里先在 HWND_BOTTOM 下移至屏幕右上角外侧、仅露出左下角 6×6 物理像素（28 DIP 圆角外的 alpha=0 纯透明空白区），
        //    再提至 HWND_TOPMOST 唤醒 Chromium 解除遮挡；待 WebView2 真正退出遮挡并连续提交 3 帧空白透明表面（readyToElevate）后，
        //    再单次原子移回停靠位播放 GPU 滑入动画，物理层面杜绝任何旧帧闪现与二次重入。
        if (!IsVisible)
        {
            var corner = Win32Interop.GetInvisibleWakeupCornerDip(this, Width, targetHeight);
            Left = corner.X;
            Top = corner.Y;
            Show();
        }

        Win32Interop.MoveToInvisibleWakeupCornerAndPromote(this);
        ApplyBackdrop();
        PushWallpaperInfo();
        bool overApp = ComputeIsOverAppWindow();
        _lastOverApp = overApp;
        PostToWeb(new { type = "prepareElevateSlideIn", overApp, seq });

        _elevateFallbackTimer.Start();
    }

    private void FinishElevateToFloatingOverlay(int? seq, bool fromFallback)
    {
        if (!_isElevating || !_isFloatingOverlay) return;
        if (seq.HasValue && seq.Value != _elevateSeq) return;

        _isElevating = false;
        _elevateFallbackTimer.Stop();
        _autoHideTimer.Stop();

        if (fromFallback)
        {
            Log.Warn("全屏浮层预唤醒超时（600ms），已触发兜底滑出");
        }

        var workArea = SystemParameters.WorkArea;
        double targetHeight = Math.Max(420, workArea.Height - EdgeMarginTop - EdgeMarginBottom);
        double targetTop = workArea.Top + EdgeMarginTop;
        double targetLeft = workArea.Right - Width - EdgeMarginRight;

        if (!IsVisible)
        {
            Show();
        }

        Win32Interop.MoveToDockedTopmost(this, targetLeft, targetTop, Width, targetHeight);

        _telemetryTimer.Start();
        SyncOverAppState(force: true);
        PostToWeb(new { type = "slideIn", seq = _elevateSeq });
        if (_pendingPostElevateMessageType is { Length: > 0 } pendingMsg)
        {
            _pendingPostElevateMessageType = null;
            PostToWeb(new { type = pendingMsg });
        }
        _ = PushLiveTelemetryAsync(forceAll: true);

        _slideInCompleteTimer.Stop();
        _slideInCompleteTimer.Start();

        Activate();
        Win32Interop.PromoteTopmost(this);
    }

    private void SinkToDesktopInPlace()
    {
        _autoHideTimer.Stop();
        _slideInCompleteTimer.Stop();
        _hideFallbackTimer.Stop();
        _elevateFallbackTimer.Stop();
        _isElevating = false;
        _pendingPostElevateMessageType = null;
        ++_elevateSeq;

        var workArea = SystemParameters.WorkArea;
        Height = Math.Max(420, workArea.Height - EdgeMarginTop - EdgeMarginBottom);
        Top = workArea.Top + EdgeMarginTop;
        Left = workArea.Right - Width - EdgeMarginRight;

        _isFloatingOverlay = false;
        _isOpen = true;
        _isEditingInWeb = false;
        _isSettingsOpenInWeb = false;

        ApplyBackdrop();
        ApplyWindowLayerState();
        SyncOverAppState(force: true);
        PostToWeb(new { type = "restoreDesktop" });
        SyncEdgeTriggerVisibility();
    }

    private void HandleDesktopAlwaysVisibleChanged(bool enabled)
    {
        if (enabled)
        {
            // 若当前并未打开编辑/设置且底下无遮挡，立即沉入桌面层；否则保持当前设置界面可见，关设置后再沉入
            if (!_isEditingInWeb && !_isSettingsOpenInWeb && !IsSidebarAreaOccluded())
            {
                SinkToDesktopInPlace();
            }
            else
            {
                SyncEdgeTriggerVisibility();
            }
        }
        else
        {
            // 关闭「桌面始终显示」时，如果用户正在桌面层操作设置弹层，先保持当前窗口为浮动顶层以免设置界面突然消失
            if (_isOpen && !_isFloatingOverlay)
            {
                if (_isEditingInWeb || _isSettingsOpenInWeb)
                {
                    _isFloatingOverlay = true;
                    ApplyWindowLayerState();
                    PostToWeb(new { type = "desktopResting", resting = false });
                    SyncOverAppState(force: true);
                }
                else
                {
                    _isFloatingOverlay = true;
                    SlideOut();
                    return;
                }
            }
            SyncEdgeTriggerVisibility();
        }
    }

    public void SlideOut()
    {
        _pendingSlideIn = false;
        _firstPaintFallbackTimer.Stop();
        _elevateFallbackTimer.Stop();
        _isElevating = false;
        _pendingPostElevateMessageType = null;
        ++_elevateSeq;
        if (!_isOpen) return;

        // 桌面常驻态（非临时浮动弹出）不执行收起隐藏
        if (!_isFloatingOverlay && _settings.DesktopAlwaysVisible)
            return;

        _autoHideTimer.Stop();
        _slideInCompleteTimer.Stop();

        // 若开启了「桌面始终显示」且此刻底下已无遮挡窗口，直接原位沉回桌面层即可，无需滑出再闪回
        if (_settings.DesktopAlwaysVisible && !IsSidebarAreaOccluded())
        {
            SinkToDesktopInPlace();
            return;
        }

        _isFloatingOverlay = false;
        _isEditingInWeb = false;
        _isSettingsOpenInWeb = false;

        if (!_settings.DesktopAlwaysVisible)
        {
            _isOpen = false;
            _telemetryTimer.Stop();
        }

        ApplyBackdrop();
        PostToWeb(new { type = "slideOut" });

        _hideFallbackTimer.Stop();
        _hideFallbackTimer.Start();
    }

    private void FinishSlideOutHide()
    {
        _hideFallbackTimer.Stop();
        if (_isFloatingOverlay) return;

        if (_settings.DesktopAlwaysVisible)
        {
            // 同一个窗口在遮挡应用上方滑出动画完成后，静默放回桌面底层（Progman + HWND_BOTTOM），
            // 这样按 Win+D 或最小化应用时桌面上的小组件始终都在，且全局永远只有一个窗口实例。
            var workArea = SystemParameters.WorkArea;
            Height = Math.Max(420, workArea.Height - EdgeMarginTop - EdgeMarginBottom);
            Top = workArea.Top + EdgeMarginTop;
            Left = workArea.Right - Width - EdgeMarginRight;

            _isOpen = true;
            ApplyWindowLayerState();
            SyncOverAppState(force: true);
            PostToWeb(new { type = "restoreDesktop" });
            SyncEdgeTriggerVisibility();
            return;
        }

        if (_isOpen) return;

        if (IsVisible)
        {
            Hide();
        }
        SyncEdgeTriggerVisibility();
    }

    private void SyncEdgeTriggerVisibility()
    {
        if (!_settings.RightEdgeFloatEnabled || _isFloatingOverlay)
        {
            if (_edgeTrigger.IsVisible) _edgeTrigger.Hide();
            return;
        }

        _edgeTrigger.Reposition();
        if (!_edgeTrigger.IsVisible) _edgeTrigger.Show();
        _edgeTrigger.RefreshSuppressionState();
    }

    private void SetColumns(int cols)
    {
        var workArea = SystemParameters.WorkArea;
        int maxCols = WidgetGridEngine.GetMaxAllowedColumns(_license.Current.IsPro, workArea.Width);
        cols = Math.Clamp(cols, WidgetGridEngine.MinCols, maxCols);
        if (_settings.Columns == cols) return;

        _settings.Columns = cols;
        double newWidth = WidgetGridEngine.CalculatePanelWidth(cols);

        Width = newWidth;
        if (_isOpen && !_isElevating)
        {
            Left = workArea.Right - newWidth - EdgeMarginRight;
            PushWallpaperInfo();
            SyncOverAppState();
        }
        SaveSettings();
    }

    private void ApplyWindowLayerState()
    {
        if (IsRestingOnDesktopLayer)
        {
            Topmost = false;
            Win32Interop.SetTopmost(this, false);
            Win32Interop.SetDesktopOwner(this, true);
        }
        else
        {
            Win32Interop.SetDesktopOwner(this, false);
            Topmost = true;
            Win32Interop.SetTopmost(this, true);
        }
    }

    private void CheckSettingsExternalClickOrBlur()
    {
        if (!_isSettingsOpenInWeb)
        {
            _settingsFocusWatchTimer.Stop();
            return;
        }

        bool isFg = Win32Interop.IsWindowForeground(this);
        if (isFg)
        {
            _hadForegroundDuringSettings = true;
        }

        if (DateTimeOffset.UtcNow - _settingsOpenedAtUtc < TimeSpan.FromMilliseconds(200))
            return;

        var buttons = System.Windows.Forms.Control.MouseButtons;
        bool mousePressedOutside =
            (buttons & (System.Windows.Forms.MouseButtons.Left | System.Windows.Forms.MouseButtons.Right)) != 0
            && !IsCursorInsidePanelBounds();

        bool lostForeground = _hadForegroundDuringSettings && !isFg;

        if (mousePressedOutside || lostForeground)
        {
            DismissSettingsOnExternalBlur();
        }
    }

    private void DismissSettingsOnExternalBlur()
    {
        if (!_isSettingsOpenInWeb) return;
        _settingsFocusWatchTimer.Stop();
        _isSettingsOpenInWeb = false;
        _hadForegroundDuringSettings = false;

        SaveSettings();
        PostToWeb(new { type = "closeSettings" });
        ApplyBackdrop();

        // 全屏/浮动弹出态：点击窗口外部失焦时同步平滑滑出收起面板；
        // 非全屏/桌面常驻态：仅保存并关闭设置页，保留桌面组件固定显示。
        if (_isOpen && _isFloatingOverlay && !_isEditingInWeb)
        {
            SlideOut();
        }
    }

    private bool IsCursorInsidePanelBounds()
    {
        var cursorPx = System.Windows.Forms.Control.MousePosition;
        var dpi = VisualTreeHelper.GetDpi(this);
        double cx = cursorPx.X / dpi.DpiScaleX;
        double cy = cursorPx.Y / dpi.DpiScaleY;
        var workArea = SystemParameters.WorkArea;
        double targetLeft = workArea.Right - Width - EdgeMarginRight;
        double targetTop = workArea.Top + EdgeMarginTop;
        double targetHeight = Math.Max(420, workArea.Height - EdgeMarginTop - EdgeMarginBottom);
        return cx >= targetLeft && cx <= targetLeft + Width && cy >= targetTop && cy <= targetTop + targetHeight;
    }

    private bool IsCursorInsideSidebarOrRightEdge()
    {
        var cursorPx = System.Windows.Forms.Control.MousePosition;
        var dpi = VisualTreeHelper.GetDpi(this);
        double cx = cursorPx.X / dpi.DpiScaleX;
        double cy = cursorPx.Y / dpi.DpiScaleY;
        var workArea = SystemParameters.WorkArea;
        double targetLeft = workArea.Right - Width - EdgeMarginRight;
        double targetTop = workArea.Top + EdgeMarginTop;
        double targetHeight = Math.Max(420, workArea.Height - EdgeMarginTop - EdgeMarginBottom);

        // Extend active right boundary all the way to the rightmost edge of the screen
        return cx >= targetLeft && cy >= targetTop && cy <= targetTop + targetHeight;
    }

    private bool CanAutoHideNow() =>
        _isOpen
        && _isFloatingOverlay
        && !_isElevating
        && _settings.AutoHideOnMouseLeave
        && !_isEditingInWeb
        && !_isSettingsOpenInWeb;

    private void OpenFeedbackIssues()
    {
        var workArea = SystemParameters.WorkArea;
        double dpiScale = 1.0;
        try
        {
            dpiScale = VisualTreeHelper.GetDpi(this).DpiScaleX;
        }
        catch { }

        string ver = _updateService.Current.CurrentVersion;
        var lic = _license.Current;
        string licText = lic.IsPro
            ? (string.IsNullOrWhiteSpace(lic.Serial) ? "已激活（Pro 专业版）" : $"已激活（Pro 专业版 · SN: {lic.Serial}）")
            : "未激活（免费版）";
        string os = RuntimeInformation.OSDescription.Trim();
        string arch = RuntimeInformation.OSArchitecture.ToString();

        string rawLogPath = Log.FilePath ?? Path.Combine(AppContext.BaseDirectory, Log.FileName);
        string logFileSummary;
        string[] recentLogLines = Array.Empty<string>();
        try
        {
            var fi = new FileInfo(rawLogPath);
            if (fi.Exists)
            {
                string sizeText = fi.Length >= 1024 * 1024
                    ? $"{fi.Length / (1024.0 * 1024.0):0.00} MB"
                    : $"{Math.Max(0.1, fi.Length / 1024.0):0.0} KB";
                logFileSummary = $"{SanitizePathForPublicIssue(rawLogPath)}（{sizeText}）";
                recentLogLines = ReadRecentSanitizedLogLines(rawLogPath, maxBytes: 32 * 1024, maxLines: 80);
            }
            else
            {
                logFileSummary = $"{SanitizePathForPublicIssue(rawLogPath)}（尚未生成）";
            }
        }
        catch (Exception ex)
        {
            logFileSummary = $"{SanitizePathForPublicIssue(rawLogPath)}（读取失败：{ex.GetType().Name}）";
        }

        string headerBlock = string.Join(Environment.NewLine, new[]
        {
            "### 问题描述 / 功能建议",
            "（请在此描述遇到的问题或功能建议，可附截图）",
            "",
            "### 运行环境",
            $"- MinusOne 版本：v{ver}",
            $"- 是否激活：{licText}",
            $"- 操作系统：{os} ({arch})",
            $"- 屏幕工作区：{workArea.Width:0}×{workArea.Height:0} DIP ({dpiScale * 100:0}% 缩放)",
            $"- 面板配置：{_settings.Columns} 列 · 主题 {_settings.Theme} · 底板透明 {(_settings.TransparentBackground ? "开" : "关")} · 组件透明 {_settings.WidgetTransparency}%",
            $"- 日志文件：{logFileSummary}"
        });

        string BuildTemplateWithLogs(ReadOnlySpan<string> lines, bool truncatedForUrl)
        {
            if (lines.Length == 0) return headerBlock;
            var body = string.Join(Environment.NewLine, lines.ToArray());
            if (truncatedForUrl)
            {
                body = $"# 为避免浏览器 URL 超长，此处仅预填最近 {lines.Length} 行；完整最近 {recentLogLines.Length} 行已复制到剪贴板，可按 Ctrl+V 粘贴{Environment.NewLine}" + body;
            }
            return string.Join(Environment.NewLine, new[]
            {
                headerBlock,
                "",
                "### 运行日志（MinusOne.log）",
                "<details>",
                "<summary>点击展开最近运行日志</summary>",
                "",
                "```text",
                body,
                "```",
                "</details>"
            });
        }

        string clipboardTemplate = BuildTemplateWithLogs(recentLogLines, truncatedForUrl: false);
        try
        {
            _clipboardService.SuppressNextCapture(600);
            System.Windows.Clipboard.SetDataObject(clipboardTemplate, true);
        }
        catch (Exception ex)
        {
            Log.Warn($"复制反馈环境信息到剪贴板失败：{ex.Message}");
        }

        // 控制 GET URL 编码后长度不超过 ~3200 字节，避免 Gitee Nginx 返回 414 Request-URI Too Large
        const int MaxEncodedDescLength = 3200;
        int urlLineCount = Math.Min(recentLogLines.Length, 25);
        string urlTemplate = BuildTemplateWithLogs(
            recentLogLines.AsSpan(recentLogLines.Length - urlLineCount, urlLineCount),
            truncatedForUrl: urlLineCount < recentLogLines.Length);
        string encodedDesc = Uri.EscapeDataString(urlTemplate);

        while (encodedDesc.Length > MaxEncodedDescLength && urlLineCount > 0)
        {
            urlLineCount = Math.Max(0, urlLineCount - 3);
            urlTemplate = BuildTemplateWithLogs(
                recentLogLines.AsSpan(recentLogLines.Length - urlLineCount, urlLineCount),
                truncatedForUrl: urlLineCount > 0 && urlLineCount < recentLogLines.Length);
            encodedDesc = Uri.EscapeDataString(urlTemplate);
        }

        string issueUrl = $"https://gitee.com/gyl_coding/minus-one/issues/new?issue%5Bdescription%5D={encodedDesc}";
        try
        {
            Process.Start(new ProcessStartInfo(issueUrl) { UseShellExecute = true });
        }
        catch (Exception ex)
        {
            Log.Warn($"打开 Gitee Issues 页面失败：{ex.Message}");
        }
    }

    private static string[] ReadRecentSanitizedLogLines(string logPath, int maxBytes, int maxLines)
    {
        using var fs = new FileStream(logPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
        long len = fs.Length;
        if (len <= 0) return Array.Empty<string>();

        int toRead = (int)Math.Min(len, maxBytes);
        if (len > toRead)
        {
            fs.Seek(len - toRead, SeekOrigin.Begin);
        }

        var buf = new byte[toRead];
        int read = 0;
        while (read < toRead)
        {
            int n = fs.Read(buf, read, toRead - read);
            if (n <= 0) break;
            read += n;
        }

        int start = 0;
        if (len > toRead)
        {
            // 对齐到完整行首，避免截断半行或半个 UTF-8 字符
            while (start < read && buf[start] != (byte)'\n') start++;
            if (start < read) start++;
        }

        string text = System.Text.Encoding.UTF8.GetString(buf, start, Math.Max(0, read - start));
        var lines = text
            .Split(new[] { "\r\n", "\n" }, StringSplitOptions.RemoveEmptyEntries)
            .Select(SanitizePathForPublicIssue)
            .ToArray();

        return lines.Length <= maxLines ? lines : lines[^maxLines..];
    }

    private static string SanitizePathForPublicIssue(string input)
    {
        if (string.IsNullOrEmpty(input)) return input;
        string userProfile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        if (!string.IsNullOrWhiteSpace(userProfile))
        {
            input = input.Replace(userProfile, "%USERPROFILE%", StringComparison.OrdinalIgnoreCase);
        }
        string userName = Environment.UserName;
        if (!string.IsNullOrWhiteSpace(userName))
        {
            input = input.Replace($@"\Users\{userName}\", @"\Users\***\", StringComparison.OrdinalIgnoreCase);
        }
        return input;
    }

    private void SyncReferencedPhotosFromConfig(JsonElement? phCfg)
    {
        if (phCfg is { ValueKind: JsonValueKind.Object } obj &&
            obj.TryGetProperty("files", out var filesEl) &&
            filesEl.ValueKind == JsonValueKind.Array)
        {
            var list = new List<string>();
            foreach (var item in filesEl.EnumerateArray())
            {
                if (item.ValueKind == JsonValueKind.String)
                {
                    list.Add(item.GetString() ?? string.Empty);
                }
            }
            _nativeData.SetReferencedPhotoFiles(list);
        }
        else
        {
            _nativeData.SetReferencedPhotoFiles(null);
        }
    }

    private void OnWebViewResourceRequested(object? sender, CoreWebView2WebResourceRequestedEventArgs e)
    {
        try
        {
            const string prefix = "https://app.minusone.local/photos-ref/";
            string uri = e.Request.Uri ?? string.Empty;
            if (!uri.StartsWith(prefix, StringComparison.OrdinalIgnoreCase) || _webView.CoreWebView2 is null)
                return;

            string token = uri[prefix.Length..].Split('?', '#')[0].Trim('/');
            if (_nativeData.TryReadRegisteredPhotoBytes(token, out var bytes, out var mime))
            {
                var ms = new MemoryStream(bytes, writable: false);
                e.Response = _webView.CoreWebView2.Environment.CreateWebResourceResponse(
                    ms,
                    200,
                    "OK",
                    $"Content-Type: {mime}\r\nCache-Control: public, max-age=3600\r\nAccess-Control-Allow-Origin: *");
            }
            else
            {
                e.Response = _webView.CoreWebView2.Environment.CreateWebResourceResponse(
                    Stream.Null,
                    404,
                    "Not Found",
                    "Content-Type: text/plain");
            }
        }
        catch (Exception ex)
        {
            Log.Warn($"读取相册引用图片失败：{ex.Message}");
        }
    }

    private async Task RefreshBluetoothBatteriesInBackgroundAsync(bool force)
    {
        var list = await _btBatteryService.GetConnectedBatteriesAsync(force);
        _ = Dispatcher.BeginInvoke(() => PostToWeb(new { type = "bluetoothBatteriesUpdated", devices = list }));
    }

    private void CheckBackgroundAlarms()
    {
        long nowMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();

        if (_focusDeadlineUnixMs > 0 && nowMs >= _focusDeadlineUnixMs)
        {
            _focusDeadlineUnixMs = 0;
            _notificationService.Show(_focusDeadlineTitle, _focusDeadlineBody, "focus");
            PostToWeb(new { type = "focusDeadlineFired" });
        }

        if (++_reminderCheckTick % 8 != 0)
            return;

        try
        {
            var cfg = _storage.LoadScopedConfig(isPlugin: true, "plugin.reminders");
            if (cfg is null || cfg.Value.ValueKind != JsonValueKind.Object) return;
            if (!cfg.Value.TryGetProperty("items", out var itemsEl) || itemsEl.ValueKind != JsonValueKind.Array) return;

            var nowLocal = DateTime.Now;
            bool changed = false;
            var updatedItems = new List<Dictionary<string, object?>>();

            foreach (var item in itemsEl.EnumerateArray())
            {
                if (item.ValueKind != JsonValueKind.Object) continue;
                var dict = new Dictionary<string, object?>(StringComparer.Ordinal);
                foreach (var prop in item.EnumerateObject())
                {
                    dict[prop.Name] = prop.Value.ValueKind switch
                    {
                        JsonValueKind.String => prop.Value.GetString(),
                        JsonValueKind.True => true,
                        JsonValueKind.False => false,
                        JsonValueKind.Number => prop.Value.TryGetInt64(out long lv) ? lv : prop.Value.GetDouble(),
                        _ => null
                    };
                }

                bool done = dict.TryGetValue("done", out var dv) && dv is true;
                bool notified = dict.TryGetValue("notified", out var nv) && nv is true;
                string text = dict.TryGetValue("text", out var tv) && tv is string ts ? ts : "";
                string dueStr = dict.TryGetValue("due", out var dueV) && dueV is string ds ? ds.Trim()
                    : (dict.TryGetValue("time", out var timeV) && timeV is string tms ? tms.Trim() : "");

                if (!done && !notified && !string.IsNullOrWhiteSpace(dueStr) && TryParseReminderDueLocal(dueStr, nowLocal, out var dueDt))
                {
                    if (nowLocal >= dueDt && (nowLocal - dueDt).TotalHours <= 12)
                    {
                        dict["notified"] = true;
                        dict["notifiedDate"] = nowLocal.ToString("yyyy-MM-dd");
                        changed = true;
                        _notificationService.Show("提醒事项", string.IsNullOrWhiteSpace(text) ? "待办时间已到" : text, "reminder");
                    }
                }

                updatedItems.Add(dict);
            }

            if (changed)
            {
                var newCfg = JsonSerializer.SerializeToElement(new { items = updatedItems }, JsonOptions);
                _storage.SaveScopedConfig(isPlugin: true, "plugin.reminders", newCfg);
                PostToWeb(new { type = "pluginConfigUpdated", pluginId = "plugin.reminders", config = newCfg });
            }
        }
        catch { }
    }

    private static bool TryParseReminderDueLocal(string raw, DateTime nowLocal, out DateTime dueLocal)
    {
        dueLocal = default;
        if (string.IsNullOrWhiteSpace(raw)) return false;

        // 1) "HH:mm" -> today's HH:mm
        if (TimeSpan.TryParseExact(raw, new[] { @"hh\:mm", @"h\:mm" }, System.Globalization.CultureInfo.InvariantCulture, out var hm)
            && hm.TotalHours < 24)
        {
            dueLocal = nowLocal.Date.Add(hm);
            return true;
        }

        // 2) Full date-time "yyyy-MM-ddTHH:mm" or "yyyy-MM-dd HH:mm"
        if (DateTime.TryParse(raw, out var parsed))
        {
            dueLocal = parsed;
            return true;
        }

        return false;
    }

    public void DisposeServices()
    {
        _backgroundAlarmTimer.Stop();
        _updateScheduleTimer.Stop();
        _telemetryTimer.Stop();
        _clipboardService.Detach();
        _fileDropService.Dispose();
        _btBatteryService.Dispose();
        _systemControl.Dispose();
    }

    private void SaveSettings() => _storage.SaveSync("settings.json", _settings);
}
