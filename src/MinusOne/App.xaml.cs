using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Windows;
using System.Windows.Forms;
using MinusOne.Layout;
using MinusOne.Models;
using MinusOne.Plugins;
using MinusOne.Services;
using MinusOne.Windows;
using Application = System.Windows.Application;

namespace MinusOne;

public partial class App : Application
{
    private const string SingleInstanceMutexName = "MinusOne.DesktopWidgets.SingleInstance";
    private const string ActivateEventName = "MinusOne.DesktopWidgets.ActivateInstance";

    private Mutex? _singleInstanceMutex;
    private EventWaitHandle? _activateEvent;
    private RegisteredWaitHandle? _activateWaitRegistration;
    private NotifyIcon? _trayIcon;
    private SidebarWindow? _sidebar;
    private EdgeTriggerWindow? _edgeTrigger;

    private IStorageService _storage = null!;
    private IStartupService _startup = null!;
    private ILicenseService _license = null!;
    private IThemeService _theme = null!;
    private SystemMetricsService _metrics = null!;
    private NativeDataService _nativeData = null!;
    private WidgetPluginManager _pluginManager = null!;
    private DeviceRegisterService? _deviceRegister;
    private AppSettings _settings = null!;

    protected override async void OnStartup(StartupEventArgs e)
    {
        base.OnStartup(e);

        // 存储服务还没就绪，先把日志落到安装目录 —— 单实例拦截等早期问题才能留痕
        Log.Initialize();

        DispatcherUnhandledException += (_, args) => Log.Error("UI 线程未处理异常", args.Exception);
        AppDomain.CurrentDomain.UnhandledException += (_, args) => Log.Error("应用域未处理异常", args.ExceptionObject as Exception);
        TaskScheduler.UnobservedTaskException += (_, args) =>
        {
            Log.Error("未观察的任务异常", args.Exception);
            args.SetObserved();
        };

        _singleInstanceMutex = new Mutex(true, SingleInstanceMutexName, out bool createdNew);
        if (!createdNew)
        {
            Log.Info($"检测到已有实例，唤醒后退出（本进程 {Environment.ProcessId}）");
            try
            {
                using var existingEvent = EventWaitHandle.OpenExisting(ActivateEventName);
                existingEvent.Set();
            }
            catch (Exception ex)
            {
                // 已有实例存在但唤醒句柄打不开：用户看到的就是"点了没反应"，必须留痕
                Log.Warn($"唤醒已有实例失败：{ex.GetType().Name}: {ex.Message}");
            }
            Shutdown();
            return;
        }

        _activateEvent = new EventWaitHandle(false, EventResetMode.AutoReset, ActivateEventName);
        _activateWaitRegistration = ThreadPool.RegisterWaitForSingleObject(
            _activateEvent,
            (_, _) => Dispatcher.BeginInvoke(() => _sidebar?.ShowFromExternalLaunch()),
            null,
            Timeout.Infinite,
            executeOnlyOnce: false);

        _storage = new StorageService();
        Log.Initialize(_storage);
        Log.Info($"命令行参数 {string.Join(' ', e.Args)}");
        Log.Info($"数据目录 {_storage.DataDirectory}");

        _startup = new StartupService();
        _license = new LicenseService(_storage);
        _theme = new ThemeService();
        _metrics = new SystemMetricsService();
        _nativeData = new NativeDataService();
        _pluginManager = new WidgetPluginManager(_storage);

        _settings = await _storage.LoadAsync<AppSettings>("settings.json") ?? AppSettings.CreateDefault();
        if (_settings.Widgets.Count == 0)
        {
            _settings.Widgets = AppSettings.CreateDefault().Widgets;
        }

        // v1 迁移：面板默认改为「无底板」，卡片直接浮在桌面（与 design/index.html 一致）。
        // 老配置里 transparentBackground=false 会把新默认值压掉，所以这里一次性改写，之后尊重用户手动选择。
        if (_settings.ConfigVersion < 1)
        {
            _settings.TransparentBackground = true;
            _settings.ConfigVersion = 1;
            _storage.SaveSync("settings.json", _settings);
        }

        // v2 迁移：面板固定方式拆分为「桌面始终显示」+「右侧浮动显示」两个独立开关
        if (_settings.ConfigVersion < 2)
        {
            _settings.DesktopAlwaysVisible = _settings.PinMode != PinMode.Floating;
            _settings.RightEdgeFloatEnabled = true;
            _settings.ConfigVersion = 2;
            _storage.SaveSync("settings.json", _settings);
        }

        // v3 迁移：自动更新检查频率默认值调整为 1 小时
        if (_settings.ConfigVersion < 3)
        {
            _settings.UpdateCheckIntervalHours = 1;
            _settings.ConfigVersion = 3;
            _storage.SaveSync("settings.json", _settings);
        }

        // v4 迁移：旧版「小组件背景透明」开关迁移为 0~100「小组件透明背景」连续滑块（0 为关闭）
        if (_settings.ConfigVersion < 4)
        {
            if (_settings.WidgetTransparency == 0 && _settings.WidgetTransparent)
            {
                _settings.WidgetTransparency = 50;
            }
            _settings.WidgetTransparency = Math.Clamp(_settings.WidgetTransparency, 0, 100);
            _settings.WidgetTransparent = _settings.WidgetTransparency > 0;
            _settings.ConfigVersion = 4;
            _storage.SaveSync("settings.json", _settings);
        }

        // v5 迁移：初始化全局通知默认项，并将旧 settings.json 中内嵌的备忘录/提醒事项配置迁移到独立目录
        if (_settings.ConfigVersion < 5)
        {
            _settings.NotificationsEnabled = true;
            if (string.IsNullOrWhiteSpace(_settings.NotificationPosition))
                _settings.NotificationPosition = "TopRight";
            if (_settings.NotificationDurationSeconds is < 0 or > 31)
                _settings.NotificationDurationSeconds = 5;
            _settings.NotificationShowDetails = true;

            foreach (var w in _settings.Widgets)
            {
                if (w.TypeId == "notes" && w.Config.TryGetValue("text", out var noteText) && !string.IsNullOrWhiteSpace(noteText))
                {
                    if (_storage.LoadScopedConfig(false, "notes") is null)
                    {
                        var el = System.Text.Json.JsonSerializer.SerializeToElement(new { text = noteText });
                        _storage.SaveScopedConfig(false, "notes", el);
                    }
                }
                else if (w.TypeId == "plugin.reminders" && w.Config.TryGetValue("items", out var remJson) && !string.IsNullOrWhiteSpace(remJson))
                {
                    if (_storage.LoadScopedConfig(true, "plugin.reminders") is null)
                    {
                        try
                        {
                            using var doc = System.Text.Json.JsonDocument.Parse(remJson);
                            var el = System.Text.Json.JsonSerializer.SerializeToElement(new { items = doc.RootElement });
                            _storage.SaveScopedConfig(true, "plugin.reminders", el);
                        }
                        catch { }
                    }
                }
            }

            _settings.ConfigVersion = 5;
            _storage.SaveSync("settings.json", _settings);
        }

        await _license.LoadAsync();
        int maxAllowedCols = WidgetGridEngine.GetMaxAllowedColumns(_license.Current.IsPro, SystemParameters.WorkArea.Width);
        _settings.Columns = Math.Clamp(_settings.Columns, WidgetGridEngine.MinCols, maxAllowedCols);
        Log.Info($"授权状态 {_license.Current.PlanName}" +
                 (_license.Current.IsPro
                     ? $" 序列号 {_license.Current.Serial}"
                     : _license.Current.Message is { Length: > 0 } reason ? $" 原因 {reason}" : string.Empty));

        bool isOffscreenRender = e.Args.Any(a => a.StartsWith("--render=", StringComparison.OrdinalIgnoreCase));
        if (!isOffscreenRender)
        {
            _deviceRegister = new DeviceRegisterService(_storage, _license);
            _deviceRegister.Start();
        }

        _theme.ApplyTheme(_settings.Theme);

        _edgeTrigger = new EdgeTriggerWindow(
            _settings.HoverTriggerDelayMs,
            () => !_settings.RightEdgeFloatEnabled
                  || (_settings.GameModeEnabled && Native.Win32Interop.IsFullscreenGameRunning())
                  || (_sidebar is not null && !_sidebar.ShouldAllowRightEdgeTrigger()));
        _sidebar = new SidebarWindow(_settings, _storage, _startup, _license, _theme, _metrics, _nativeData, _pluginManager, _edgeTrigger);

        _edgeTrigger.Triggered += () => _sidebar.OnRightEdgeTriggered();

        SetupTrayIcon();

        bool startMinimized = e.Args.Any(a => a.Equals("--minimized", StringComparison.OrdinalIgnoreCase));
        _sidebar.InitializeDisplayOnStartup(startMinimized);
    }

    /// <summary>托盘图标直接取自身 exe 内嵌的 ApplicationIcon（含 16~256 多尺寸帧），按当前 DPI 缩到托盘尺寸。</summary>
    private static Icon LoadTrayIcon()
    {
        try
        {
            if (Environment.ProcessPath is { Length: > 0 } exe)
            {
                var associated = Icon.ExtractAssociatedIcon(exe);
                if (associated is not null)
                {
                    return new Icon(associated, SystemInformation.SmallIconSize);
                }
            }
        }
        catch
        {
            // 图标缺失不应影响启动
        }

        return SystemIcons.Application;
    }

    private void SetupTrayIcon()
    {        _trayIcon = new NotifyIcon
        {
            Text = "MinusOne 灵动负一屏",
            Icon = LoadTrayIcon(),
            Visible = true
        };

        var menu = new ContextMenuStrip();
        menu.Items.Add("打开 / 收起侧边栏", null, (_, _) => Dispatcher.Invoke(() => _sidebar?.ToggleOpen()));
        menu.Items.Add("进入 / 退出编辑模式", null, (_, _) => Dispatcher.Invoke(() => _sidebar?.ToggleEditMode()));
        menu.Items.Add("设置与 Pro 激活", null, (_, _) => Dispatcher.Invoke(() => _sidebar?.OpenActivationModal()));
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("打开日志文件", null, (_, _) => OpenLogFile());
        menu.Items.Add("退出 MinusOne", null, (_, _) => Dispatcher.Invoke(Shutdown));

        _trayIcon.ContextMenuStrip = menu;
        _trayIcon.MouseClick += (_, args) =>
        {
            if (args.Button == MouseButtons.Left)
            {
                Dispatcher.Invoke(() => _sidebar?.ToggleOpen());
            }
        };
    }

    private static void OpenLogFile()
    {
        var path = Log.FilePath;
        if (path is null || !File.Exists(path))
        {
            Log.Warn("日志文件尚未生成");
            return;
        }

        try
        {
            Process.Start(new ProcessStartInfo("explorer.exe", $"/select,\"{path}\"") { UseShellExecute = true });
        }
        catch (Exception ex)
        {
            Log.Error("打开日志文件失败", ex);
        }
    }

    protected override void OnExit(ExitEventArgs e)
    {
        Log.Info("==== 退出 ====");
        _deviceRegister?.Dispose();
        _sidebar?.DisposeServices();
        _metrics?.Dispose();
        (_theme as IDisposable)?.Dispose();
        _pluginManager?.Dispose();
        _trayIcon?.Dispose();
        _activateWaitRegistration?.Unregister(null);
        _activateEvent?.Dispose();
        if (_singleInstanceMutex is not null)
        {
            try { _singleInstanceMutex.ReleaseMutex(); } catch { }
            _singleInstanceMutex.Dispose();
        }
        base.OnExit(e);
    }
}
