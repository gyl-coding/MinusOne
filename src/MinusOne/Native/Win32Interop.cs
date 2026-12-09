using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows;
using System.Windows.Interop;
using MinusOne.Models;

namespace MinusOne.Native;

/// <summary>
/// Pure Win32 / DWM interop helpers:
/// - Win11 native Acrylic Liquid Glass backdrop + Transparent Gaps mode
/// - ToolWindow style (hides from Alt+Tab and Taskbar)
/// - Fullscreen app overlay promotion (re-asserts HWND_TOPMOST cleanly)
/// - Game Mode detection via SHQueryUserNotificationState (zero drivers, zero hooks)
/// - Desktop pinning (stays above wallpaper, below normal windows, immune to Win+D)
/// </summary>
public static class Win32Interop
{
    public const int GWL_EXSTYLE = -20;
    public const int WS_EX_TRANSPARENT = 0x00000020;
    public const int WS_EX_TOOLWINDOW = 0x00000080;
    public const int WS_EX_NOACTIVATE = 0x08000000;

    public const int WM_WINDOWPOSCHANGING = 0x0046;
    public const int WM_DISPLAYCHANGE = 0x007E;
    public const int WM_DWMCOMPOSITIONCHANGED = 0x031E;
    public const uint SWP_NOSIZE = 0x0001;
    public const uint SWP_NOMOVE = 0x0002;
    public const uint SWP_NOACTIVATE = 0x0010;
    public const uint SWP_FRAMECHANGED = 0x0020;
    public const uint SWP_SHOWWINDOW = 0x0040;

    public static readonly IntPtr HWND_BOTTOM = new(1);
    public static readonly IntPtr HWND_TOPMOST = new(-1);
    public static readonly IntPtr HWND_NOTOPMOST = new(-2);

    private const int DWMWA_CLOAKED = 14;
    private const int DWMWA_USE_IMMERSIVE_DARK_MODE = 20;
    private const int DWMWA_WINDOW_CORNER_PREFERENCE = 33;
    private const int DWMWA_BORDER_COLOR = 34;
    private const int DWMWA_SYSTEMBACKDROP_TYPE = 38;

    private const int DWMWCP_ROUND = 2;
    private const int DWMWCP_DONOTROUND = 1;
    private const int DWMSBT_NONE = 1;
    private const int DWMSBT_TRANSIENTWINDOW = 3; // Win11 Acrylic
    private const uint DWMWA_COLOR_NONE = 0xFFFFFFFE;
    private const uint DWMWA_COLOR_DEFAULT = 0xFFFFFFFF;

    private const int QUNS_RUNNING_D3D_FULL_SCREEN = 3;
    private const int CURSOR_SHOWING = 0x00000001;

    private static IntPtr _cachedFgHwnd;
    private static ProcessGameEval _cachedGameEval;

    private static readonly HashSet<string> NonGameFullscreenProcesses = new(StringComparer.OrdinalIgnoreCase)
    {
        "explorer", "chrome", "msedge", "firefox", "brave", "opera", "vivaldi", "arc",
        "antigravity", "workbuddy-app", "code", "cursor", "windsurf", "devenv", "rider64", "idea64",
        "pycharm64", "webstorm64", "clion64", "goland64", "rustrover64", "studio64",
        "windowsterminal", "powershell", "pwsh", "cmd", "termius",
        "vlc", "potplayermini64", "mpv", "capcut", "obs64",
        "wps", "winword", "excel", "powerpnt", "typora", "obsidian", "notion", "xmind",
        "photoshop", "illustrator", "afterfx", "premiere",
        "hbuilderx", "apifox", "postman", "navicat", "datagrip64",
        "mstsc", "todesk", "sunloginclient",
        "wechat", "weixin", "qq", "tim", "dingtalk", "feishu", "lark", "telegram", "slack", "discord",
        "minusone"
    };

    private static readonly string[] DesktopUiWindowClassPrefixes =
    {
        "Chrome_WidgetWin_",               // Antigravity / VS Code / Cursor / WorkBuddy / Electron / Chrome / Edge
        "MozillaWindowClass",              // Firefox / Thunderbird
        "CabinetWClass",                   // Windows 资源管理器（文件夹）
        "ExploreWClass",
        "ApplicationFrameWindow",          // UWP / 系统设置 / 商店应用
        "Windows.UI.Core.CoreWindow",
        "CASCADIA_HOSTING_WINDOW_CLASS",   // Windows Terminal
        "ConsoleWindowClass",
        "SunAwtFrame",                     // IntelliJ IDEA / JetBrains 全家桶
        "HwndWrapper[",                    // WPF 桌面应用
        "WinUIDesktopWin32WindowClass",    // WinUI 3 桌面应用
        "XLMAIN", "OpusApp", "PPTFrameClass"
    };

    private static readonly HashSet<string> KnownGameEngineWindowClasses = new(StringComparer.OrdinalIgnoreCase)
    {
        "UnrealWindow",                    // Unreal Engine 4/5 (PUBG / 黑神话 / 影之刃零 / 无畏契约等)
        "UnityWndClass",                   // Unity 引擎游戏
        "SDL_app",                         // Source 2 (CS2 / Dota2) / SDL 游戏
        "GLFW30",                          // Minecraft / OpenGL / Vulkan 游戏
        "LWJGL",
        "CryENGINE",
        "Valve001",
        "grcWindow",                       // Rockstar (GTA / RDR2)
        "RiotWindowClass",                 // 英雄联盟 / Riot 游戏
        "Respawn001",                      // Apex Legends
        "TankWindowClass",                 // 守望先锋
        "W2ViewportClass"                  // CDPR REDengine
    };

    private static readonly string[] KnownGamePathMarkers =
    {
        "\\steamapps\\",
        "\\WeGameApps\\",
        "\\rail_apps\\",
        "\\Epic Games\\",
        "\\XboxGames\\",
        "\\Ubisoft Game Launcher\\",
        "\\Origin Games\\",
        "\\EA Games\\",
        "\\Battle.net\\",
        "\\GOG Galaxy\\Games\\",
        "\\HoYoPlay\\",
        "\\Genshin Impact\\",
        "\\Star Rail\\",
        "\\Wuthering Waves\\"
    };

    private static readonly string[] KnownGameEngineFiles =
    {
        "UnityPlayer.dll",
        "steam_api64.dll",
        "steam_api.dll",
        "EOSSDK-Win64-Shipping.dll",
        "nvngx_dlss.dll",
        "amd_fidelityfx_dx12.dll",
        "sl.interposer.dll"
    };

    [StructLayout(LayoutKind.Sequential)]
    public struct WINDOWPOS
    {
        public IntPtr hwnd;
        public IntPtr hwndInsertAfter;
        public int x;
        public int y;
        public int cx;
        public int cy;
        public uint flags;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT
    {
        public int Left, Top, Right, Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MARGINS
    {
        public int Left, Top, Right, Bottom;
    }

    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    private struct DWM_BLURBEHIND
    {
        public uint dwFlags;
        [MarshalAs(UnmanagedType.Bool)] public bool fEnable;
        public IntPtr hRgnBlur;
        [MarshalAs(UnmanagedType.Bool)] public bool fTransitionOnMaximized;
    }

    private const uint DWM_BB_ENABLE = 0x00000001;
    private const uint DWM_BB_BLURREGION = 0x00000002;

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT
    {
        public int X, Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct CURSORINFO
    {
        public int cbSize;
        public int flags;
        public IntPtr hCursor;
        public POINT ptScreenPos;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MONITORINFO
    {
        public int cbSize;
        public RECT rcMonitor;
        public RECT rcWork;
        public uint dwFlags;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct AccentPolicy
    {
        public int AccentState;
        public int AccentFlags;
        public uint GradientColor;
        public int AnimationId;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct WindowCompositionAttributeData
    {
        public int Attribute;
        public IntPtr Data;
        public int SizeOfData;
    }

    private const int WCA_ACCENT_POLICY = 19;
    private const int ACCENT_DISABLED = 0;
    private const int ACCENT_ENABLE_ACRYLICBLURBEHIND = 4;

    public static void HideFromAltTab(Window window, bool noActivate = false)
    {
        var hwnd = new WindowInteropHelper(window).Handle;
        if (hwnd == IntPtr.Zero) return;

        var exStyle = GetWindowLong(hwnd, GWL_EXSTYLE);
        exStyle |= WS_EX_TOOLWINDOW;
        if (noActivate) exStyle |= WS_EX_NOACTIVATE;
        SetWindowLong(hwnd, GWL_EXSTYLE, exStyle);
    }

    public static void SetClickThrough(Window window, bool clickThrough)
    {
        var hwnd = new WindowInteropHelper(window).Handle;
        if (hwnd == IntPtr.Zero) return;

        var exStyle = GetWindowLong(hwnd, GWL_EXSTYLE);
        var desired = clickThrough ? (exStyle | WS_EX_TRANSPARENT) : (exStyle & ~WS_EX_TRANSPARENT);
        if (desired != exStyle)
        {
            SetWindowLong(hwnd, GWL_EXSTYLE, desired);
        }
    }

    /// <summary>
    /// Keeps the native Win11 HWND completely frameless, shadowless, and per-pixel alpha transparent:
    /// - Disables DWM border / 8px rounding / glass shadow / rectangular system acrylic so only
    ///   WebView2's 28 DIP anti-aliased panel border and background exist (zero double-frame).
    /// - Calls DwmEnableBlurBehindWindow with an off-client 1×1 region CreateRectRgn(0, 0, -1, -1)
    ///   (the standard winit / Tauri tao / Avalonia Win11 pattern) so DWM honors the HWND's
    ///   per-pixel alpha channel instead of compositing alpha=0 as solid black #000000.
    /// </summary>
    public static void ApplyWin11Backdrop(Window window, ThemeMode theme, bool transparentBackground)
    {
        var hwnd = new WindowInteropHelper(window).Handle;
        if (hwnd == IntPtr.Zero) return;

        int darkMode = theme == ThemeMode.Dark ? 1 : 0;
        DwmSetWindowAttribute(hwnd, DWMWA_USE_IMMERSIVE_DARK_MODE, ref darkMode, sizeof(int));

        // 1. 禁用 DWM 原生圆角/边框/系统 Acrylic/玻璃框，彻底消除 28px 圆角背景外侧的直角外框与阴影
        int cornerPref = DWMWCP_DONOTROUND;
        DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, ref cornerPref, sizeof(int));

        uint borderColor = DWMWA_COLOR_NONE;
        DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, ref borderColor, sizeof(uint));

        ApplyAccentPolicy(hwnd, ACCENT_DISABLED, 0);

        int none = DWMSBT_NONE;
        DwmSetWindowAttribute(hwnd, DWMWA_SYSTEMBACKDROP_TYPE, ref none, sizeof(int));

        var margins = new MARGINS { Left = 0, Top = 0, Right = 0, Bottom = 0 };
        DwmExtendFrameIntoClientArea(hwnd, ref margins);

        // 2. 开启 DWM 每像素 Alpha 合成：margins=0 会让非分层窗口把 alpha=0 合成成纯黑 #000000；
        //    使用客户区外的 1×1 区域 (-1,-1,0,0) 调用 DwmEnableBlurBehindWindow，可在零投影、
        //    零玻璃框、零模糊着色的前提下强制 DWM 正确合成透明通道，彻底消除黑底/黑闪。
        IntPtr hrgn = CreateRectRgn(0, 0, -1, -1);
        if (hrgn != IntPtr.Zero)
        {
            try
            {
                var bb = new DWM_BLURBEHIND
                {
                    dwFlags = DWM_BB_ENABLE | DWM_BB_BLURREGION,
                    fEnable = true,
                    hRgnBlur = hrgn,
                    fTransitionOnMaximized = false
                };
                DwmEnableBlurBehindWindow(hwnd, ref bb);
            }
            finally
            {
                DeleteObject(hrgn);
            }
        }
    }

    private static void ApplyAccentPolicy(IntPtr hwnd, int state, uint gradientColor)
    {
        var accent = new AccentPolicy
        {
            AccentState = state,
            AccentFlags = state == ACCENT_DISABLED ? 0 : 2,
            GradientColor = gradientColor
        };

        var size = Marshal.SizeOf(accent);
        var ptr = Marshal.AllocHGlobal(size);
        try
        {
            Marshal.StructureToPtr(accent, ptr, false);
            var data = new WindowCompositionAttributeData
            {
                Attribute = WCA_ACCENT_POLICY,
                SizeOfData = size,
                Data = ptr
            };
            SetWindowCompositionAttribute(hwnd, ref data);
        }
        finally
        {
            Marshal.FreeHGlobal(ptr);
        }
    }

    public static void SetTopmost(Window window, bool topmost)
    {
        var hwnd = new WindowInteropHelper(window).Handle;
        if (hwnd == IntPtr.Zero) return;
        uint flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED;
        if (topmost) flags |= SWP_SHOWWINDOW;
        SetWindowPos(hwnd, topmost ? HWND_TOPMOST : HWND_NOTOPMOST, 0, 0, 0, 0, flags);
    }

    /// <summary>
    /// Re-asserts HWND_TOPMOST so the edge trigger &amp; floating sidebar stay accessible above
    /// normal fullscreen apps (e.g. F11 browser / VS Code / video player).
    /// </summary>
    public static void PromoteTopmost(Window window)
    {
        var hwnd = new WindowInteropHelper(window).Handle;
        if (hwnd == IntPtr.Zero) return;
        SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW);
    }

    /// <summary>
    /// 计算一个「仅将面板 6×6 物理像素圆角透明空白区露在物理显示器内、其余部分全部在所有显示器外」的预唤醒坐标。
    /// 原因：Chromium 的 NativeWindowOcclusionTrackerWin 只把所有物理显示器矩形（HMONITOR）并集作为未遮挡桌面区；
    /// 若像旧实现那样把窗口完全移出 VirtualScreen（交集 0 像素），Chromium 仍会判定窗口为 OCCLUDED，暂停 rAF 与
    /// DirectComposition 提交，导致兜底定时器超时后把冻结的旧桌面画面直接拉回屏幕顶层造成闪现。
    /// 露出 6×6 物理像素（严格落在 28 DIP 圆角裁切外的 alpha=0 纯透明区）既能让 Chromium 立即解除遮挡并刷新透明帧，
    /// 又在物理像素层面保证旧画面 0 像素可见。
    /// </summary>
    private static (int X, int Y) ComputeInvisibleWakeupPositionPx(int windowWidthPx, int windowHeightPx)
    {
        const int WakeupOverlapPx = 6;
        var monitors = new List<MONITORINFO>();
        EnumDisplayMonitors(IntPtr.Zero, IntPtr.Zero, (IntPtr hMon, IntPtr _, ref RECT _, IntPtr _) =>
        {
            var mi = new MONITORINFO { cbSize = Marshal.SizeOf<MONITORINFO>() };
            if (GetMonitorInfo(hMon, ref mi))
            {
                monitors.Add(mi);
            }
            return true;
        }, IntPtr.Zero);

        if (monitors.Count == 0)
        {
            return (1920 - WakeupOverlapPx, -Math.Max(420, windowHeightPx) + WakeupOverlapPx);
        }

        int maxRight = int.MinValue;
        foreach (var m in monitors)
        {
            if (m.rcMonitor.Right > maxRight) maxRight = m.rcMonitor.Right;
        }

        MONITORINFO topAtMaxRight = default;
        MONITORINFO bottomAtMaxRight = default;
        bool found = false;
        foreach (var m in monitors)
        {
            if (m.rcMonitor.Right != maxRight) continue;
            if (!found)
            {
                topAtMaxRight = m;
                bottomAtMaxRight = m;
                found = true;
            }
            else
            {
                if (m.rcMonitor.Top < topAtMaxRight.rcMonitor.Top) topAtMaxRight = m;
                if (m.rcMonitor.Bottom > bottomAtMaxRight.rcMonitor.Bottom) bottomAtMaxRight = m;
            }
        }

        // 默认取最右侧显示器的右上角上方（仅窗口左下角 6×6 透明圆角区落在屏幕右上角 0..6px 内，避开底部任务栏且不跨屏溢出）；
        // 若存在顶部停靠任务栏（rcWork.Top > rcMonitor.Top），则改取右下角下方（仅窗口左上角 6×6 透明圆角区落在屏幕内）。
        if (topAtMaxRight.rcWork.Top <= topAtMaxRight.rcMonitor.Top)
        {
            return (maxRight - WakeupOverlapPx, topAtMaxRight.rcMonitor.Top - windowHeightPx + WakeupOverlapPx);
        }

        return (maxRight - WakeupOverlapPx, bottomAtMaxRight.rcMonitor.Bottom - WakeupOverlapPx);
    }

    public static System.Windows.Point GetInvisibleWakeupCornerDip(Window window, double widthDip, double heightDip)
    {
        var dpi = System.Windows.Media.VisualTreeHelper.GetDpi(window);
        int wPx = Math.Max(64, (int)Math.Round(widthDip * dpi.DpiScaleX));
        int hPx = Math.Max(64, (int)Math.Round(heightDip * dpi.DpiScaleY));
        var (xPx, yPx) = ComputeInvisibleWakeupPositionPx(wPx, hPx);
        return new System.Windows.Point(xPx / dpi.DpiScaleX, yPx / dpi.DpiScaleY);
    }

    /// <summary>
    /// 先在 HWND_BOTTOM（仍压在全屏应用底下）原子移至 6×6 透明圆角唤醒位，再解除 Progman 归属并提至 HWND_TOPMOST。
    /// 保证在任何时刻都不会在屏幕停靠位以旧 DirectComposition 桌面帧暴露于顶层。
    /// </summary>
    public static void MoveToInvisibleWakeupCornerAndPromote(Window window)
    {
        var hwnd = new WindowInteropHelper(window).Handle;
        if (hwnd == IntPtr.Zero) return;

        var dpi = System.Windows.Media.VisualTreeHelper.GetDpi(window);
        int wPx = Math.Max(64, (int)Math.Round(window.Width * dpi.DpiScaleX));
        int hPx = Math.Max(64, (int)Math.Round(window.Height * dpi.DpiScaleY));
        if (GetWindowRect(hwnd, out var curRect) && curRect.Right > curRect.Left && curRect.Bottom > curRect.Top)
        {
            wPx = curRect.Right - curRect.Left;
            hPx = curRect.Bottom - curRect.Top;
        }

        var (xPx, yPx) = ComputeInvisibleWakeupPositionPx(wPx, hPx);

        // 1. 仍在桌面底层时先移走坐标，杜绝置顶瞬间原位闪现旧帧
        SetWindowPos(hwnd, HWND_BOTTOM, xPx, yPx, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE);

        // 2. 已在安全唤醒位后解除 Progman 父句柄并提至最顶层，唤醒 Chromium 渲染管线
        SetWindowLongPtr(hwnd, -8 /* GWLP_HWNDPARENT */, IntPtr.Zero);
        window.Topmost = true;
        SetWindowPos(hwnd, HWND_TOPMOST, xPx, yPx, 0, 0, SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW);
    }

    /// <summary>
    /// 当 WebView2 已提交纯透明 slide-hidden 帧后，单次原子移动 HWND 回到右侧停靠位并置顶（避免 Top/Left 分两次移动产生中间态）。
    /// </summary>
    public static void MoveToDockedTopmost(Window window, double leftDip, double topDip, double widthDip, double heightDip)
    {
        var hwnd = new WindowInteropHelper(window).Handle;
        if (hwnd != IntPtr.Zero)
        {
            var primaryMon = MonitorFromPoint(new POINT { X = 0, Y = 0 }, 1 /* MONITOR_DEFAULTTOPRIMARY */);
            uint dpiX = 96, dpiY = 96;
            try
            {
                if (primaryMon != IntPtr.Zero && GetDpiForMonitor(primaryMon, 0 /* MDT_EFFECTIVE_DPI */, out uint mx, out uint my) == 0 && mx > 0 && my > 0)
                {
                    dpiX = mx;
                    dpiY = my;
                }
                else
                {
                    var wpfDpi = System.Windows.Media.VisualTreeHelper.GetDpi(window);
                    dpiX = (uint)Math.Round(96.0 * wpfDpi.DpiScaleX);
                    dpiY = (uint)Math.Round(96.0 * wpfDpi.DpiScaleY);
                }
            }
            catch
            {
                var wpfDpi = System.Windows.Media.VisualTreeHelper.GetDpi(window);
                dpiX = (uint)Math.Round(96.0 * wpfDpi.DpiScaleX);
                dpiY = (uint)Math.Round(96.0 * wpfDpi.DpiScaleY);
            }

            double scaleX = dpiX / 96.0;
            double scaleY = dpiY / 96.0;
            int xPx = (int)Math.Round(leftDip * scaleX);
            int yPx = (int)Math.Round(topDip * scaleY);
            int wPx = Math.Max(64, (int)Math.Round(widthDip * scaleX));
            int hPx = Math.Max(64, (int)Math.Round(heightDip * scaleY));

            SetWindowLongPtr(hwnd, -8 /* GWLP_HWNDPARENT */, IntPtr.Zero);
            SetWindowPos(hwnd, HWND_TOPMOST, xPx, yPx, wPx, hPx, SWP_NOACTIVATE | SWP_SHOWWINDOW);
        }

        window.Topmost = true;
        if (Math.Abs(window.Width - widthDip) > 0.5) window.Width = widthDip;
        if (Math.Abs(window.Height - heightDip) > 0.5) window.Height = heightDip;
        if (Math.Abs(window.Top - topDip) > 0.5) window.Top = topDip;
        if (Math.Abs(window.Left - leftDip) > 0.5) window.Left = leftDip;
    }

    public static bool IsWindowForeground(Window window)
    {
        var hwnd = new WindowInteropHelper(window).Handle;
        if (hwnd == IntPtr.Zero) return false;
        return GetForegroundWindow() == hwnd;
    }

    public static void SendToDesktopBottom(Window window)
    {
        var hwnd = new WindowInteropHelper(window).Handle;
        if (hwnd == IntPtr.Zero) return;
        SetWindowPos(hwnd, HWND_BOTTOM, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
    }

    public static void SetDesktopOwner(Window window, bool attachToDesktop)
    {
        var hwnd = new WindowInteropHelper(window).Handle;
        if (hwnd == IntPtr.Zero) return;

        if (attachToDesktop)
        {
            var progman = FindWindow("Progman", null);
            if (progman != IntPtr.Zero)
            {
                SetWindowLongPtr(hwnd, -8 /* GWLP_HWNDPARENT */, progman);
            }
            SendToDesktopBottom(window);
        }
        else
        {
            SetWindowLongPtr(hwnd, -8 /* GWLP_HWNDPARENT */, IntPtr.Zero);
        }
    }

    /// <summary>
    /// Detects whether an actual fullscreen game (Direct3D exclusive fullscreen OR borderless fullscreen game)
    /// is currently active, without false-positives on Electron / IDE / browser / productivity apps
    /// (such as Antigravity, VS Code, IntelliJ IDEA, Chrome, File Explorer).
    /// </summary>
    public static bool IsFullscreenGameRunning()
    {
        try
        {
            var fg = GetForegroundWindow();
            if (fg == IntPtr.Zero) return false;

            // 1. 普通最大化窗口（哪怕开启了自动隐藏任务栏导致铺满屏幕）绝不是全屏游戏
            if (IsZoomed(fg)) return false;

            if (!GetWindowRect(fg, out var rect)) return false;
            var monitor = MonitorFromWindow(fg, 2 /* MONITOR_DEFAULTTONEAREST */);
            var mi = new MONITORINFO { cbSize = Marshal.SizeOf<MONITORINFO>() };
            if (!GetMonitorInfo(monitor, ref mi)) return false;

            bool coversFullMonitor =
                rect.Left <= mi.rcMonitor.Left &&
                rect.Top <= mi.rcMonitor.Top &&
                rect.Right >= mi.rcMonitor.Right &&
                rect.Bottom >= mi.rcMonitor.Bottom;

            if (!coversFullMonitor) return false;

            // 2. 必须先排除桌面应用框架与常见软件：
            //    Win10/11 下任何使用 ANGLE/D3D11 SwapChain 的全屏软件（Chrome / Edge / Antigravity / Electron / 播放器）
            //    进入全屏 DirectFlip 时都会让 SHQueryUserNotificationState 返回 QUNS_RUNNING_D3D_FULL_SCREEN (3)，
            //    若不先排除桌面应用类名与进程白名单，所有全屏浏览器/IDE 都会被误判成 D3D 游戏！
            var clsBuf = new StringBuilder(128);
            if (GetClassName(fg, clsBuf, clsBuf.Capacity) > 0)
            {
                var cls = clsBuf.ToString();
                foreach (var prefix in DesktopUiWindowClassPrefixes)
                {
                    if (cls.StartsWith(prefix, StringComparison.OrdinalIgnoreCase))
                        return false;
                }
                if (KnownGameEngineWindowClasses.Contains(cls))
                    return true;
            }

            // 3. 同一前台 HWND 缓存进程级游戏特征判定（内部也会优先排除 NonGameFullscreenProcesses 与 Windows 系统进程）
            ProcessGameEval eval;
            if (fg == _cachedFgHwnd)
            {
                eval = _cachedGameEval;
            }
            else
            {
                eval = InspectProcessForGameSignatures(fg);
                _cachedFgHwnd = fg;
                _cachedGameEval = eval;
            }

            if (eval == ProcessGameEval.DefinitelyNotGame) return false;
            if (eval == ProcessGameEval.DefinitelyGame) return true;

            // 4. 已排除桌面 UI 框架与白名单软件后，再结合 D3D 全屏状态与隐藏硬件鼠标指针识别真实游戏
            if (SHQueryUserNotificationState(out int state) == 0 && state == QUNS_RUNNING_D3D_FULL_SCREEN)
            {
                return true;
            }

            var ci = new CURSORINFO { cbSize = Marshal.SizeOf<CURSORINFO>() };
            if (GetCursorInfo(ref ci) && (ci.flags & CURSOR_SHOWING) == 0)
            {
                return true;
            }

            return false;
        }
        catch
        {
            return false;
        }
    }

    private enum ProcessGameEval : byte
    {
        Unknown = 0,
        DefinitelyNotGame = 1,
        DefinitelyGame = 2
    }

    private static ProcessGameEval InspectProcessForGameSignatures(IntPtr fg)
    {
        GetWindowThreadProcessId(fg, out uint pid);
        if (pid == 0) return ProcessGameEval.Unknown;

        using var proc = Process.GetProcessById((int)pid);
        var name = proc.ProcessName;
        if (NonGameFullscreenProcesses.Contains(name))
            return ProcessGameEval.DefinitelyNotGame;

        string? exePath;
        try
        {
            exePath = proc.MainModule?.FileName;
        }
        catch (System.ComponentModel.Win32Exception)
        {
            // 非桌面 UI 框架的全屏进程拒绝普通权限读取 MainModule，基本都是带反作弊保护（EAC/BattlEye/ACE）的全屏游戏
            return ProcessGameEval.DefinitelyGame;
        }
        catch
        {
            return ProcessGameEval.Unknown;
        }

        if (string.IsNullOrWhiteSpace(exePath)) return ProcessGameEval.Unknown;

        // 系统目录进程绝不当作游戏
        var winDir = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        if (!string.IsNullOrEmpty(winDir) && exePath.StartsWith(winDir, StringComparison.OrdinalIgnoreCase))
            return ProcessGameEval.DefinitelyNotGame;

        // 常见游戏平台目录（Steam / WeGame / Epic / Xbox / Battle.net / 米哈游等）
        foreach (var marker in KnownGamePathMarkers)
        {
            if (exePath.Contains(marker, StringComparison.OrdinalIgnoreCase))
                return ProcessGameEval.DefinitelyGame;
        }

        // 游戏引擎特征 DLL 或 Unreal Engine 目录结构
        var dir = Path.GetDirectoryName(exePath);
        if (!string.IsNullOrEmpty(dir))
        {
            foreach (var dll in KnownGameEngineFiles)
            {
                if (File.Exists(Path.Combine(dir, dll)))
                    return ProcessGameEval.DefinitelyGame;
            }
            if (exePath.Contains("\\Binaries\\Win64\\", StringComparison.OrdinalIgnoreCase))
                return ProcessGameEval.DefinitelyGame;
        }

        return ProcessGameEval.Unknown;
    }

    private static readonly HashSet<string> LiveWallpaperAndDesktopShellProcesses = new(StringComparer.OrdinalIgnoreCase)
    {
        "maxdesktop", "wallpaper32", "wallpaper64", "lively", "livelywpf", "rainmeter", "translucenttb"
    };

    private static bool IsDesktopIconsHost(IntPtr hwnd, string cls)
    {
        if (cls.Equals("Progman", StringComparison.Ordinal))
            return true;
        if (cls.Equals("WorkerW", StringComparison.Ordinal) &&
            FindWindowEx(hwnd, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero)
            return true;
        return false;
    }

    private static bool IsNonAppShellClass(string cls) =>
        cls is "Progman"
            or "WorkerW"
            or "Shell_TrayWnd"
            or "Shell_SecondaryTrayWnd"
            or "Windows.UI.Core.CoreWindow"
            or "XamlExplorerHostIslandWindow"
            or "TopLevelWindowForOverflowXamlIsland"
            or "NotifyIconOverflowWindow"
            or "MultitaskingViewFrame"
            or "#32768";

    private static bool IsLiveWallpaperOrDesktopProcess(uint pid)
    {
        try
        {
            using var proc = Process.GetProcessById((int)pid);
            return LiveWallpaperAndDesktopShellProcesses.Contains(proc.ProcessName);
        }
        catch
        {
            return false;
        }
    }

    /// <summary>
    /// 检测当前前台活动窗口是否处于「全屏模式」（包括 F11 无边框全屏应用，以及铺满整个工作区的最大化全屏应用）。
    /// 在桌面（含 Win+D 显示桌面、动态壁纸如 MaxDesktop）、任务栏或任何非全屏普通窗口下均严格返回 false。
    /// </summary>
    public static bool IsForegroundInFullscreenMode()
    {
        try
        {
            var fg = GetForegroundWindow();
            if (fg == IntPtr.Zero || !IsWindowVisible(fg) || IsIconic(fg))
                return false;

            GetWindowThreadProcessId(fg, out uint pid);
            if (pid == (uint)Environment.ProcessId)
                return false;

            if (DwmGetWindowAttribute(fg, DWMWA_CLOAKED, out int cloaked, sizeof(int)) == 0 && cloaked != 0)
                return false;

            int exStyle = GetWindowLong(fg, GWL_EXSTYLE);
            if ((exStyle & (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE | WS_EX_TRANSPARENT)) != 0)
                return false;

            var clsBuf = new StringBuilder(128);
            if (GetClassName(fg, clsBuf, clsBuf.Capacity) > 0)
            {
                var cls = clsBuf.ToString();
                if (IsNonAppShellClass(cls) || IsDesktopIconsHost(fg, cls))
                    return false;
            }

            if (IsLiveWallpaperOrDesktopProcess(pid))
                return false;

            // 检查 Win+D 显示桌面状态：若桌面图标宿主（Progman / 含 SHELLDLL_DefView 的 WorkerW）在 Z 序中位于 fg 之上，说明当前展示的是桌面
            bool desktopAboveFg = false;
            var zCls = new StringBuilder(64);
            EnumWindows((hwnd, _) =>
            {
                if (hwnd == fg)
                    return false; // fg 先出现，未被 Win+D 桌面盖住
                if (!IsWindowVisible(hwnd))
                    return true;
                zCls.Clear();
                if (GetClassName(hwnd, zCls, zCls.Capacity) > 0 && IsDesktopIconsHost(hwnd, zCls.ToString()))
                {
                    desktopAboveFg = true;
                    return false;
                }
                return true;
            }, IntPtr.Zero);

            if (desktopAboveFg)
                return false;

            if (IsZoomed(fg))
                return true;

            if (!GetWindowRect(fg, out var rect))
                return false;

            var monitor = MonitorFromWindow(fg, 2 /* MONITOR_DEFAULTTONEAREST */);
            var mi = new MONITORINFO { cbSize = Marshal.SizeOf<MONITORINFO>() };
            if (!GetMonitorInfo(monitor, ref mi))
                return false;

            bool coversMonitor =
                rect.Left <= mi.rcMonitor.Left + 2 &&
                rect.Top <= mi.rcMonitor.Top + 2 &&
                rect.Right >= mi.rcMonitor.Right - 2 &&
                rect.Bottom >= mi.rcMonitor.Bottom - 2;

            bool coversWorkArea =
                rect.Left <= mi.rcWork.Left + 2 &&
                rect.Top <= mi.rcWork.Top + 2 &&
                rect.Right >= mi.rcWork.Right - 2 &&
                rect.Bottom >= mi.rcWork.Bottom - 2;

            return coversMonitor || coversWorkArea;
        }
        catch
        {
            return false;
        }
    }

    /// <summary>
    /// Checks whether any visible, uncloaked normal application window above the desktop (excluding Progman/WorkerW,
    /// Win+D buried windows, live wallpapers, taskbar, and MinusOne itself) covers at least <paramref name="minOverlapRatio"/>
    /// of the sidebar area.
    /// </summary>
    public static bool IsAreaCoveredByVisibleAppWindow(
        Window sidebar,
        double leftDip,
        double topDip,
        double widthDip,
        double heightDip,
        double minOverlapRatio = 0.15)
    {
        try
        {
            var dpi = System.Windows.Media.VisualTreeHelper.GetDpi(sidebar);
            int targetL = (int)Math.Round(leftDip * dpi.DpiScaleX);
            int targetT = (int)Math.Round(topDip * dpi.DpiScaleY);
            int targetR = (int)Math.Round((leftDip + widthDip) * dpi.DpiScaleX);
            int targetB = (int)Math.Round((topDip + heightDip) * dpi.DpiScaleY);

            long targetArea = Math.Max(1L, (long)(targetR - targetL) * (targetB - targetT));
            long minInterArea = Math.Max(1L, (long)Math.Round(targetArea * Math.Clamp(minOverlapRatio, 0.005, 1.0)));
            uint selfPid = (uint)Environment.ProcessId;
            bool covered = false;
            var clsBuf = new StringBuilder(64);

            EnumWindows((hwnd, _) =>
            {
                if (!IsWindowVisible(hwnd) || IsIconic(hwnd))
                    return true;

                clsBuf.Clear();
                string cls = GetClassName(hwnd, clsBuf, clsBuf.Capacity) > 0 ? clsBuf.ToString() : string.Empty;

                // Z 序从顶向下遍历：一旦遇到桌面图标层（Progman 或承载 SHELLDLL_DefView 的 WorkerW），
                // 其下方所有窗口（如 Win+D 压在桌面底下的窗口、动态壁纸层）均不可见，立即停止遍历！
                if (cls.Length > 0 && IsDesktopIconsHost(hwnd, cls))
                    return false;

                if (cls.Length > 0 && IsNonAppShellClass(cls))
                    return true;

                GetWindowThreadProcessId(hwnd, out uint pid);
                if (pid == selfPid)
                    return true;

                if (DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, out int cloaked, sizeof(int)) == 0 && cloaked != 0)
                    return true;

                int exStyle = GetWindowLong(hwnd, GWL_EXSTYLE);
                if ((exStyle & (WS_EX_TRANSPARENT | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE)) != 0)
                    return true;

                if (IsLiveWallpaperOrDesktopProcess(pid))
                    return true;

                if (!GetWindowRect(hwnd, out var r))
                    return true;

                int ixL = Math.Max(targetL, r.Left);
                int ixT = Math.Max(targetT, r.Top);
                int ixR = Math.Min(targetR, r.Right);
                int ixB = Math.Min(targetB, r.Bottom);
                if (ixR > ixL && ixB > ixT)
                {
                    long interArea = (long)(ixR - ixL) * (ixB - ixT);
                    if (interArea >= minInterArea)
                    {
                        covered = true;
                        return false;
                    }
                }

                return true;
            }, IntPtr.Zero);

            return covered;
        }
        catch
        {
            return false;
        }
    }

    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
    private delegate bool MonitorEnumProc(IntPtr hMonitor, IntPtr hdcMonitor, ref RECT lprcMonitor, IntPtr dwData);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool EnumDisplayMonitors(IntPtr hdc, IntPtr lprcClip, MonitorEnumProc lpfnEnum, IntPtr dwData);

    [DllImport("user32.dll")]
    private static extern IntPtr MonitorFromPoint(POINT pt, uint dwFlags);

    [DllImport("shcore.dll")]
    private static extern int GetDpiForMonitor(IntPtr hmonitor, int dpiType, out uint dpiX, out uint dpiY);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsIconic(IntPtr hWnd);

    [DllImport("dwmapi.dll")]
    private static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern int GetWindowLong(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);

    [DllImport("user32.dll", EntryPoint = "SetWindowLongPtr", SetLastError = true)]
    private static extern IntPtr SetWindowLongPtr(IntPtr hWnd, int nIndex, IntPtr dwNewLong);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindow(string? lpClassName, string? lpWindowName);

    [DllImport("user32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindowEx(IntPtr hWndParent, IntPtr hWndChildAfter, string? lpszClass, string? lpszWindow);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool IsZoomed(IntPtr hWnd);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetCursorInfo(ref CURSORINFO pci);

    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("user32.dll")]
    private static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint dwFlags);

    [DllImport("user32.dll")]
    private static extern bool GetMonitorInfo(IntPtr hMonitor, ref MONITORINFO lpmi);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("shell32.dll")]
    private static extern int SHQueryUserNotificationState(out int pquns);

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref int attrValue, int attrSize);

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attr, ref uint attrValue, int attrSize);

    [DllImport("dwmapi.dll")]
    private static extern int DwmExtendFrameIntoClientArea(IntPtr hwnd, ref MARGINS margins);

    [DllImport("dwmapi.dll")]
    private static extern int DwmEnableBlurBehindWindow(IntPtr hwnd, ref DWM_BLURBEHIND blurBehind);

    [DllImport("gdi32.dll")]
    private static extern IntPtr CreateRectRgn(int nLeftRect, int nTopRect, int nRightRect, int nBottomRect);

    [DllImport("gdi32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool DeleteObject(IntPtr hObject);

    [DllImport("user32.dll")]
    private static extern int SetWindowCompositionAttribute(IntPtr hwnd, ref WindowCompositionAttributeData data);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern bool SystemParametersInfo(uint uiAction, uint uiParam, StringBuilder pvParam, uint fWinIni);

    private const uint SPI_GETDESKWALLPAPER = 0x0073;

    /// <summary>
    /// 当前桌面壁纸的绝对路径（不含则返回 null，例如纯色壁纸 / 幻灯片主题）。
    /// 伪液态玻璃需要在页面内复刻一份壁纸，才能让 backdrop-filter 有东西可模糊。
    /// </summary>
    public static string? GetWallpaperPath()
    {
        try
        {
            var sb = new StringBuilder(1024);
            if (!SystemParametersInfo(SPI_GETDESKWALLPAPER, (uint)sb.Capacity, sb, 0)) return null;
            var path = sb.ToString();
            return string.IsNullOrWhiteSpace(path) || !File.Exists(path) ? null : path;
        }
        catch
        {
            return null;
        }
    }
}
