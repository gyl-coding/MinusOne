using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;
using MinusOne.Native;
using Color = System.Windows.Media.Color;
using Cursors = System.Windows.Input.Cursors;
using HorizontalAlignment = System.Windows.HorizontalAlignment;

namespace MinusOne.Windows;

/// <summary>
/// Ultra-lightweight right-edge invisible trigger strip (8px wide, zero global hooks).
/// - Covers full primary screen height so fullscreen apps (F11 browser/VSCode/video) still trigger slide-out.
/// - Periodically re-asserts HWND_TOPMOST while visible so fullscreen apps do not bury the trigger strip.
/// - Respects Game Mode: suppresses trigger & hides pill when a fullscreen game is active.
/// </summary>
public sealed class EdgeTriggerWindow : Window
{
    private readonly Border _pill;
    private readonly DispatcherTimer _hoverTimer;
    private readonly DispatcherTimer _topmostGuardTimer;
    private readonly Func<bool> _shouldSuppress;

    public event Action? Triggered;

    private bool _cursorAtEdgeActive;

    public EdgeTriggerWindow(int delayMs, Func<bool> shouldSuppress)
    {
        _shouldSuppress = shouldSuppress;

        WindowStyle = WindowStyle.None;
        AllowsTransparency = true;
        Background = new SolidColorBrush(Color.FromArgb(1, 0, 0, 0)); // 1/255 alpha so it receives hit-test
        ShowInTaskbar = false;
        Topmost = true;
        ResizeMode = ResizeMode.NoResize;
        ShowActivated = false;

        Width = 8;
        Reposition();

        var root = new Grid();
        _pill = new Border
        {
            Width = 7,
            Height = 76,
            CornerRadius = new CornerRadius(4),
            HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(0, 0, 1.5, 0),
            Background = new SolidColorBrush(Color.FromArgb(77, 255, 255, 255)),
            Cursor = Cursors.Hand
        };
        root.Children.Add(_pill);
        Content = root;

        _hoverTimer = new DispatcherTimer
        {
            Interval = TimeSpan.FromMilliseconds(Math.Clamp(delayMs, 40, 1000))
        };
        _hoverTimer.Tick += (_, _) =>
        {
            _hoverTimer.Stop();
            _cursorAtEdgeActive = false;
            if (!_shouldSuppress())
            {
                Triggered?.Invoke();
            }
        };

        // Keep trigger strip above normal fullscreen apps & also detect right-edge cursor presence
        // even if a DirectFlip fullscreen app momentarily buries the trigger HWND before re-promotion.
        _topmostGuardTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(180) };
        _topmostGuardTimer.Tick += (_, _) => RefreshSuppressionState();

        SourceInitialized += (_, _) =>
        {
            Win32Interop.HideFromAltTab(this, noActivate: true);
            RefreshSuppressionState();
        };

        IsVisibleChanged += (_, _) =>
        {
            if (IsVisible)
            {
                Reposition();
                RefreshSuppressionState();
                _topmostGuardTimer.Start();
            }
            else
            {
                _hoverTimer.Stop();
                _topmostGuardTimer.Stop();
            }
        };

        MouseEnter += (_, _) =>
        {
            if (_shouldSuppress()) return;
            _pill.Background = new SolidColorBrush(Color.FromArgb(140, 255, 255, 255));
            _pill.Height = 96;
            _hoverTimer.Start();
        };

        MouseLeave += (_, _) =>
        {
            _hoverTimer.Stop();
            _pill.Background = new SolidColorBrush(Color.FromArgb(77, 255, 255, 255));
            _pill.Height = 76;
        };

        MouseLeftButtonUp += (_, _) =>
        {
            _hoverTimer.Stop();
            if (!_shouldSuppress())
            {
                Triggered?.Invoke();
            }
        };
    }

    public void RefreshSuppressionState()
    {
        if (!IsVisible) return;
        bool suppress = _shouldSuppress();
        if (suppress)
        {
            _hoverTimer.Stop();
            _cursorAtEdgeActive = false;
            _pill.Opacity = 0;
            Win32Interop.SetClickThrough(this, true);
            return;
        }
        _pill.Opacity = 1;
        Win32Interop.SetClickThrough(this, false);
        Win32Interop.PromoteTopmost(this);

        // 兜底贴边检测（无全局钩子）：全屏 F11 应用（DirectFlip）刚切全屏的瞬间可能压住触发条或吞掉一次 WM_MOUSEMOVE，
        // 直接核对光标是否已贴在屏幕最右侧边缘（避开右上角关闭按钮与右下角任务栏显示桌面区域），确保全屏普通软件下右滑 100% 稳定弹出。
        var screen = System.Windows.Forms.Screen.PrimaryScreen?.Bounds ?? new System.Drawing.Rectangle(0, 0, 1920, 1080);
        var pos = System.Windows.Forms.Control.MousePosition;
        var dpi = VisualTreeHelper.GetDpi(this);
        var workArea = SystemParameters.WorkArea;
        int minTriggerY = (int)Math.Round((workArea.Top + 46.0) * dpi.DpiScaleY);
        int maxTriggerY = (int)Math.Round(workArea.Bottom * dpi.DpiScaleY);
        bool atRightEdge =
            pos.X >= screen.Right - 4 &&
            pos.X <= screen.Right &&
            pos.Y >= minTriggerY &&
            pos.Y <= maxTriggerY;

        if (atRightEdge)
        {
            if (!_cursorAtEdgeActive && !_hoverTimer.IsEnabled)
            {
                _cursorAtEdgeActive = true;
                _pill.Background = new SolidColorBrush(Color.FromArgb(140, 255, 255, 255));
                _pill.Height = 96;
                _hoverTimer.Start();
            }
        }
        else if (_cursorAtEdgeActive && pos.X < screen.Right - 14)
        {
            _cursorAtEdgeActive = false;
            _hoverTimer.Stop();
            _pill.Background = new SolidColorBrush(Color.FromArgb(77, 255, 255, 255));
            _pill.Height = 76;
        }
    }

    public void UpdateDelay(int delayMs)
    {
        _hoverTimer.Interval = TimeSpan.FromMilliseconds(Math.Clamp(delayMs, 40, 1000));
    }

    public void Reposition()
    {
        // Leave 46 DIP at top so fullscreen/maximized apps' (- [] X) caption buttons are never covered,
        // and cover down to WorkArea.Bottom (using PrimaryScreenWidth so right edge always aligns on fullscreen).
        const double topSafeMargin = 46.0;
        var workArea = SystemParameters.WorkArea;
        double screenRight = Math.Max(workArea.Right, SystemParameters.PrimaryScreenWidth);
        Top = workArea.Top + topSafeMargin;
        Height = Math.Max(120, workArea.Height - topSafeMargin);
        Left = screenRight - Width;
    }
}
