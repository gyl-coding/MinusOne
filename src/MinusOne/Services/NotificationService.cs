using System.Windows;
using MinusOne.Models;
using MinusOne.Native;
using MinusOne.Windows;
using Application = System.Windows.Application;

namespace MinusOne.Services;

/// <summary>
/// Project-wide macOS-style notification dispatcher.
/// Used by Focus Timer, RemindersPlugin, Quick Shortcuts, and any third-party Web plugin via ctx.notify().
/// </summary>
public sealed class NotificationService
{
    private const int MaxVisibleBanners = 4;
    private const double EdgeGapRight = 4.0;
    private const double EdgeGapVertical = 10.0;
    private const double StackSpacing = 2.0;

    private readonly AppSettings _settings;
    private readonly IThemeService _theme;
    private readonly List<NotificationWindow> _active = new();

    public NotificationService(AppSettings settings, IThemeService theme)
    {
        _settings = settings;
        _theme = theme;
    }

    public void Show(string title, string body, string category = "default", bool bypassEnableCheck = false)
    {
        if (Application.Current?.Dispatcher is null) return;
        if (!Application.Current.Dispatcher.CheckAccess())
        {
            Application.Current.Dispatcher.BeginInvoke(() => Show(title, body, category, bypassEnableCheck));
            return;
        }

        if (!bypassEnableCheck)
        {
            if (!_settings.NotificationsEnabled)
                return;

            if (_settings.GameModeEnabled && Win32Interop.IsFullscreenGameRunning())
                return;
        }

        while (_active.Count >= MaxVisibleBanners)
        {
            var oldest = _active[0];
            _active.RemoveAt(0);
            oldest.DismissAnimated();
        }

        int dur = Math.Clamp(_settings.NotificationDurationSeconds, 0, 31);
        var win = new NotificationWindow(
            title,
            body,
            category,
            _theme.EffectiveTheme,
            dur,
            _settings.NotificationShowDetails);

        win.ClosedBanner += OnBannerClosed;

        var workArea = SystemParameters.WorkArea;
        bool bottomRight = string.Equals(_settings.NotificationPosition, "BottomRight", StringComparison.OrdinalIgnoreCase);

        // Measure initial height before showing so BottomRight positioning is exact on frame 1
        win.Left = workArea.Right - win.Width - EdgeGapRight;
        win.Top = bottomRight ? (workArea.Bottom - 98 - EdgeGapVertical) : (workArea.Top + EdgeGapVertical);

        _active.Add(win);
        win.Show();
        win.UpdateLayout();
        ReflowActiveBanners(immediateLast: true);
    }

    private void OnBannerClosed(NotificationWindow win)
    {
        if (_active.Remove(win))
        {
            ReflowActiveBanners(immediateLast: false);
        }
    }

    private void ReflowActiveBanners(bool immediateLast)
    {
        if (_active.Count == 0) return;

        var workArea = SystemParameters.WorkArea;
        bool bottomRight = string.Equals(_settings.NotificationPosition, "BottomRight", StringComparison.OrdinalIgnoreCase);

        if (!bottomRight)
        {
            double cursorTop = workArea.Top + EdgeGapVertical;
            for (int i = 0; i < _active.Count; i++)
            {
                var w = _active[i];
                w.Left = workArea.Right - w.Width - EdgeGapRight;
                double h = w.ActualHeight > 20 ? w.ActualHeight : 88;
                if (immediateLast && i == _active.Count - 1)
                {
                    w.Top = cursorTop;
                }
                else
                {
                    w.AnimateVerticalOffset(cursorTop);
                }
                cursorTop += h + StackSpacing;
            }
        }
        else
        {
            double cursorBottom = workArea.Bottom - EdgeGapVertical;
            for (int i = 0; i < _active.Count; i++)
            {
                var w = _active[i];
                w.Left = workArea.Right - w.Width - EdgeGapRight;
                double h = w.ActualHeight > 20 ? w.ActualHeight : 88;
                double targetTop = cursorBottom - h;
                if (immediateLast && i == _active.Count - 1)
                {
                    w.Top = targetTop;
                }
                else
                {
                    w.AnimateVerticalOffset(targetTop);
                }
                cursorBottom = targetTop - StackSpacing;
            }
        }
    }
}
