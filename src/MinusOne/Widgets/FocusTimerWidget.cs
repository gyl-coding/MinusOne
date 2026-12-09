using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Threading;
using MinusOne.Models;
using Color = System.Windows.Media.Color;
using Cursors = System.Windows.Input.Cursors;
using HorizontalAlignment = System.Windows.HorizontalAlignment;

namespace MinusOne.Widgets;

/// <summary>
/// Interactive Pomodoro Focus Timer matching design/preview.png.
/// Left-click: Start / Pause. Right-click: Reset to 25:00.
/// </summary>
public sealed class FocusTimerWidget : Grid, IWidgetContent
{
    private const int DefaultSeconds = 25 * 60;
    private int _remainingSeconds = DefaultSeconds;
    private bool _running;

    private readonly RingGauge _ring;
    private readonly TextBlock _timeText;
    private readonly TextBlock _stateText;
    private readonly Grid _host;
    private readonly DispatcherTimer _timer;

    public FocusTimerWidget()
    {
        Margin = new Thickness(16, 15, 16, 15);
        Cursor = Cursors.Hand;
        ToolTip = "左键点击开始/暂停，右键重置为 25:00";

        _ring = new RingGauge
        {
            Width = 82,
            Height = 82,
            StrokeThickness = 3,
            Maximum = DefaultSeconds,
            Value = _remainingSeconds,
            AccentBrush = new SolidColorBrush(Color.FromRgb(255, 159, 10))
        };
        _ring.SetResourceReference(RingGauge.TrackBrushProperty, "RingTrackBrush");

        var inner = new StackPanel
        {
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center
        };

        _timeText = new TextBlock
        {
            FontSize = 20,
            FontWeight = FontWeights.SemiBold,
            HorizontalAlignment = HorizontalAlignment.Center
        };
        _timeText.SetResourceReference(TextBlock.ForegroundProperty, "TextPrimaryBrush");

        _stateText = new TextBlock
        {
            FontSize = 9,
            HorizontalAlignment = HorizontalAlignment.Center,
            Margin = new Thickness(0, 2, 0, 0)
        };
        _stateText.SetResourceReference(TextBlock.ForegroundProperty, "TextTertiaryBrush");

        inner.Children.Add(_timeText);
        inner.Children.Add(_stateText);

        _host = new Grid
        {
            Width = 82,
            Height = 82,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center
        };
        _host.Children.Add(_ring);
        _host.Children.Add(inner);
        Children.Add(_host);

        _timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        _timer.Tick += (_, _) =>
        {
            if (_remainingSeconds > 0)
            {
                _remainingSeconds--;
            }
            else
            {
                _running = false;
                _timer.Stop();
            }
            UpdateDisplay();
        };

        MouseLeftButtonUp += (_, _) => Toggle();
        MouseRightButtonUp += (_, e) =>
        {
            e.Handled = true;
            Reset();
        };

        UpdateDisplay();
    }

    private void Toggle()
    {
        if (_remainingSeconds <= 0) _remainingSeconds = DefaultSeconds;
        _running = !_running;
        if (_running) _timer.Start(); else _timer.Stop();
        UpdateDisplay();
    }

    private void Reset()
    {
        _running = false;
        _timer.Stop();
        _remainingSeconds = DefaultSeconds;
        UpdateDisplay();
    }

    private void UpdateDisplay()
    {
        var ts = TimeSpan.FromSeconds(_remainingSeconds);
        _timeText.Text = $"{(int)ts.TotalMinutes:00}:{ts.Seconds:00}";
        _stateText.Text = _running ? "专注中" : (_remainingSeconds == 0 ? "已完成" : "点击开始");
        _ring.Value = _remainingSeconds;
    }

    public void ApplySize(WidgetSize size)
    {
        switch (size)
        {
            case WidgetSize.Slim:
                Margin = new Thickness(10, 4, 10, 4);
                SetRing(44, 3.5, 11.5);
                _stateText.Visibility = Visibility.Collapsed;
                break;

            case WidgetSize.Large:
                Margin = new Thickness(20, 18, 20, 18);
                SetRing(176, 6, 34);
                _stateText.FontSize = 12;
                _stateText.Visibility = Visibility.Visible;
                break;

            case WidgetSize.Medium:
                Margin = new Thickness(16, 15, 16, 15);
                SetRing(104, 5, 24);
                _stateText.FontSize = 10;
                _stateText.Visibility = Visibility.Visible;
                break;

            default: // Small
                Margin = new Thickness(14, 14, 14, 14);
                SetRing(84, 4.5, 19);
                _stateText.FontSize = 8.5;
                _stateText.Margin = new Thickness(0, 3, 0, 0);
                _stateText.Visibility = Visibility.Visible;
                break;
        }
    }

    private void SetRing(double dim, double stroke, double timeFont)
    {
        _ring.Width = dim;
        _ring.Height = dim;
        _ring.StrokeThickness = stroke;
        _host.Width = dim;
        _host.Height = dim;
        _timeText.FontSize = timeFont;
    }

    public void OnActivated()
    {
        if (_running) _timer.Start();
    }

    public void OnDeactivated()
    {
        // Keep focus timer running only if actively counting down; otherwise stay idle.
        if (!_running) _timer.Stop();
    }
}
