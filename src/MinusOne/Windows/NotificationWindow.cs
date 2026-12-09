using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using System.Windows.Media.Effects;
using System.Windows.Shapes;
using System.Windows.Threading;
using MinusOne.Models;
using MinusOne.Native;
using Brushes = System.Windows.Media.Brushes;
using Color = System.Windows.Media.Color;
using Cursors = System.Windows.Input.Cursors;
using FontFamily = System.Windows.Media.FontFamily;
using HorizontalAlignment = System.Windows.HorizontalAlignment;
using Point = System.Windows.Point;

namespace MinusOne.Windows;

/// <summary>
/// Non-activating macOS-style liquid glass notification banner window.
/// - WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE: never steals focus from typing or fullscreen apps.
/// - Supports TopRight / BottomRight stacking, hover pause, 0..30s auto-close or 31 (manual close),
///   and privacy detail masking.
/// </summary>
public sealed class NotificationWindow : Window
{
    private const double CardWidth = 336.0;
    private const double ShadowMargin = 14.0;

    private readonly Border _card;
    private readonly TranslateTransform _slideTransform;
    private readonly DispatcherTimer? _autoCloseTimer;
    private bool _isClosingAnimated;

    public event Action<NotificationWindow>? ClosedBanner;

    public NotificationWindow(
        string title,
        string body,
        string category,
        ThemeMode effectiveTheme,
        int durationSeconds,
        bool showDetails)
    {
        Width = CardWidth + ShadowMargin * 2;
        SizeToContent = SizeToContent.Height;
        WindowStyle = WindowStyle.None;
        AllowsTransparency = true;
        Background = Brushes.Transparent;
        ResizeMode = ResizeMode.NoResize;
        ShowInTaskbar = false;
        ShowActivated = false;
        Focusable = false;
        Topmost = true;

        bool isLight = effectiveTheme == ThemeMode.Light;
        var cardBg = isLight
            ? new SolidColorBrush(Color.FromArgb(245, 250, 251, 254))
            : new SolidColorBrush(Color.FromArgb(242, 28, 29, 36));
        var cardBorder = isLight
            ? new SolidColorBrush(Color.FromArgb(26, 15, 20, 35))
            : new SolidColorBrush(Color.FromArgb(38, 255, 255, 255));
        var titleBrush = isLight
            ? new SolidColorBrush(Color.FromRgb(20, 22, 28))
            : new SolidColorBrush(Color.FromRgb(245, 246, 250));
        var bodyBrush = isLight
            ? new SolidColorBrush(Color.FromRgb(86, 92, 106))
            : new SolidColorBrush(Color.FromArgb(205, 235, 238, 248));
        var mutedBrush = isLight
            ? new SolidColorBrush(Color.FromRgb(140, 146, 160))
            : new SolidColorBrush(Color.FromArgb(135, 235, 238, 248));

        _slideTransform = new TranslateTransform(54, 0);

        _card = new Border
        {
            Width = CardWidth,
            Margin = new Thickness(ShadowMargin, 8, ShadowMargin, 12),
            Padding = new Thickness(13, 11, 11, 11),
            CornerRadius = new CornerRadius(17),
            Background = cardBg,
            BorderBrush = cardBorder,
            BorderThickness = new Thickness(1),
            RenderTransform = _slideTransform,
            Opacity = 0,
            Cursor = Cursors.Hand,
            Effect = new DropShadowEffect
            {
                Color = Colors.Black,
                BlurRadius = isLight ? 18 : 22,
                ShadowDepth = 5,
                Direction = 270,
                Opacity = isLight ? 0.14 : 0.36
            }
        };

        var rootGrid = new Grid();
        rootGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        rootGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        rootGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        // 1) Left rounded icon badge
        var (badgeColor, iconPathData) = ResolveCategoryVisual(category);
        var badge = new Border
        {
            Width = 36,
            Height = 36,
            CornerRadius = new CornerRadius(10),
            Margin = new Thickness(0, 1, 11, 0),
            VerticalAlignment = VerticalAlignment.Top,
            Background = new LinearGradientBrush(
                badgeColor,
                Color.FromArgb(235, (byte)Math.Max(0, badgeColor.R - 26), (byte)Math.Max(0, badgeColor.G - 26), (byte)Math.Max(0, badgeColor.B - 26)),
                new Point(0, 0),
                new Point(1, 1)),
            Child = new Viewbox
            {
                Width = 18,
                Height = 18,
                Child = new Canvas
                {
                    Width = 24,
                    Height = 24,
                    Children =
                    {
                        new Path
                        {
                            Data = Geometry.Parse(iconPathData),
                            Stroke = Brushes.White,
                            StrokeThickness = 2.1,
                            StrokeStartLineCap = PenLineCap.Round,
                            StrokeEndLineCap = PenLineCap.Round,
                            StrokeLineJoin = PenLineJoin.Round
                        }
                    }
                }
            }
        };
        Grid.SetColumn(badge, 0);
        rootGrid.Children.Add(badge);

        // 2) Center title + timestamp + body
        var textStack = new StackPanel
        {
            VerticalAlignment = VerticalAlignment.Center
        };

        var headDock = new DockPanel { LastChildFill = true };
        var timeLabel = new TextBlock
        {
            Text = durationSeconds >= 31 ? "常驻" : "现在",
            FontSize = 10,
            Foreground = mutedBrush,
            Margin = new Thickness(8, 1, 4, 0),
            VerticalAlignment = VerticalAlignment.Center
        };
        DockPanel.SetDock(timeLabel, Dock.Right);
        headDock.Children.Add(timeLabel);

        var titleBlock = new TextBlock
        {
            Text = string.IsNullOrWhiteSpace(title) ? "MinusOne 提醒" : title.Trim(),
            FontSize = 12.5,
            FontWeight = FontWeights.SemiBold,
            Foreground = titleBrush,
            TextTrimming = TextTrimming.CharacterEllipsis,
            FontFamily = new FontFamily("Segoe UI Variable Text, Microsoft YaHei UI")
        };
        headDock.Children.Add(titleBlock);
        textStack.Children.Add(headDock);

        string displayBody = showDetails
            ? (string.IsNullOrWhiteSpace(body) ? "时间到了" : body.Trim())
            : "您有一条新的提醒通知";

        var bodyBlock = new TextBlock
        {
            Text = displayBody,
            FontSize = 11.5,
            Foreground = bodyBrush,
            TextWrapping = TextWrapping.Wrap,
            TextTrimming = TextTrimming.CharacterEllipsis,
            MaxHeight = 36,
            LineHeight = 16.5,
            Margin = new Thickness(0, 3, 2, 0),
            FontFamily = new FontFamily("Segoe UI Variable Text, Microsoft YaHei UI")
        };
        textStack.Children.Add(bodyBlock);

        Grid.SetColumn(textStack, 1);
        rootGrid.Children.Add(textStack);

        // 3) Right close 'x' button
        var closeBorder = new Border
        {
            Width = 22,
            Height = 22,
            CornerRadius = new CornerRadius(11),
            Background = Brushes.Transparent,
            VerticalAlignment = VerticalAlignment.Top,
            HorizontalAlignment = HorizontalAlignment.Right,
            Cursor = Cursors.Hand,
            ToolTip = "关闭通知",
            Child = new Viewbox
            {
                Width = 10,
                Height = 10,
                Child = new Canvas
                {
                    Width = 24,
                    Height = 24,
                    Children =
                    {
                        new Path
                        {
                            Data = Geometry.Parse("M6 6 L18 18 M18 6 L6 18"),
                            Stroke = mutedBrush,
                            StrokeThickness = 2.4,
                            StrokeStartLineCap = PenLineCap.Round,
                            StrokeEndLineCap = PenLineCap.Round
                        }
                    }
                }
            }
        };
        closeBorder.MouseEnter += (_, _) =>
        {
            closeBorder.Background = isLight
                ? new SolidColorBrush(Color.FromArgb(18, 0, 0, 0))
                : new SolidColorBrush(Color.FromArgb(28, 255, 255, 255));
        };
        closeBorder.MouseLeave += (_, _) => closeBorder.Background = Brushes.Transparent;
        closeBorder.MouseLeftButtonUp += (_, e) =>
        {
            e.Handled = true;
            DismissAnimated();
        };

        Grid.SetColumn(closeBorder, 2);
        rootGrid.Children.Add(closeBorder);

        _card.Child = rootGrid;
        _card.MouseLeftButtonUp += (_, _) => DismissAnimated();
        Content = _card;

        // Auto-close timer: 0..30s auto-dismiss (0s = quick 0.65s flash); 31 = manual close
        if (durationSeconds < 31)
        {
            double waitSec = durationSeconds <= 0 ? 0.65 : durationSeconds;
            _autoCloseTimer = new DispatcherTimer
            {
                Interval = TimeSpan.FromSeconds(waitSec)
            };
            _autoCloseTimer.Tick += (_, _) =>
            {
                _autoCloseTimer.Stop();
                DismissAnimated();
            };

            _card.MouseEnter += (_, _) => _autoCloseTimer?.Stop();
            _card.MouseLeave += (_, _) =>
            {
                if (!_isClosingAnimated && _autoCloseTimer is not null)
                {
                    _autoCloseTimer.Start();
                }
            };
        }

        Loaded += OnLoaded;
        Closed += (_, _) =>
        {
            _autoCloseTimer?.Stop();
            ClosedBanner?.Invoke(this);
        };
    }

    protected override void OnSourceInitialized(EventArgs e)
    {
        base.OnSourceInitialized(e);
        var hwnd = new WindowInteropHelper(this).Handle;
        if (hwnd != IntPtr.Zero)
        {
            int exStyle = GetWindowLong(hwnd, Win32Interop.GWL_EXSTYLE);
            SetWindowLong(hwnd, Win32Interop.GWL_EXSTYLE, exStyle | Win32Interop.WS_EX_TOOLWINDOW | Win32Interop.WS_EX_NOACTIVATE);
        }
    }

    private void OnLoaded(object sender, RoutedEventArgs e)
    {
        var ease = new CubicEase { EasingMode = EasingMode.EaseOut };
        _slideTransform.BeginAnimation(TranslateTransform.XProperty, new DoubleAnimation(54, 0, TimeSpan.FromMilliseconds(240)) { EasingFunction = ease });
        _card.BeginAnimation(OpacityProperty, new DoubleAnimation(0, 1, TimeSpan.FromMilliseconds(200)) { EasingFunction = ease });
        _autoCloseTimer?.Start();
    }

    public void AnimateVerticalOffset(double targetTop)
    {
        if (_isClosingAnimated) return;
        var ease = new CubicEase { EasingMode = EasingMode.EaseOut };
        BeginAnimation(TopProperty, new DoubleAnimation(targetTop, TimeSpan.FromMilliseconds(180)) { EasingFunction = ease });
    }

    public void DismissAnimated()
    {
        if (_isClosingAnimated) return;
        _isClosingAnimated = true;
        _autoCloseTimer?.Stop();

        var ease = new CubicEase { EasingMode = EasingMode.EaseIn };
        var slideOut = new DoubleAnimation(0, 48, TimeSpan.FromMilliseconds(180)) { EasingFunction = ease };
        var fadeOut = new DoubleAnimation(_card.Opacity, 0, TimeSpan.FromMilliseconds(170)) { EasingFunction = ease };
        fadeOut.Completed += (_, _) =>
        {
            try { Close(); } catch { }
        };
        _slideTransform.BeginAnimation(TranslateTransform.XProperty, slideOut);
        _card.BeginAnimation(OpacityProperty, fadeOut);
    }

    private static (Color BadgeColor, string PathData) ResolveCategoryVisual(string category)
    {
        return (category?.ToLowerInvariant()) switch
        {
            "focus" => (
                Color.FromRgb(255, 159, 10),
                "M12 6 L12 12 L16 14 M21 12 A9 9 0 1 1 3 12 A9 9 0 1 1 21 12 Z"),
            "reminder" => (
                Color.FromRgb(10, 132, 255),
                "M4 12.5 L9 17.5 L20 6.5"),
            "system" => (
                Color.FromRgb(50, 215, 75),
                "M13 3 L4 14 L12 14 L11 21 L20 10 L12 10 Z"),
            _ => (
                Color.FromRgb(10, 132, 255),
                "M18 8 A6 6 0 0 0 6 8 C6 15 3 17 3 17 L21 17 C21 17 18 15 18 8 M13.73 21 A2 2 0 0 1 10.27 21")
        };
    }

    [DllImport("user32.dll", SetLastError = true)]
    private static extern int GetWindowLong(IntPtr hWnd, int nIndex);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern int SetWindowLong(IntPtr hWnd, int nIndex, int dwNewLong);
}
