using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Threading;
using MinusOne.Models;
using MinusOne.Services;
using Color = System.Windows.Media.Color;
using HorizontalAlignment = System.Windows.HorizontalAlignment;
using Orientation = System.Windows.Controls.Orientation;

namespace MinusOne.Widgets;

/// <summary>
/// Battery gauge. Four forms:
/// Slim 148x66  : small ring + status inline
/// Small 148x148: 74px ring + status
/// Medium 312x148: 74px ring centred + status
/// Large 312x312: 132px ring + status + health row
/// </summary>
public sealed class BatteryWidget : Grid, IWidgetContent
{
    private readonly SystemMetricsService _metrics;
    private readonly RingGauge _ring;
    private readonly TextBlock _pctText;
    private readonly TextBlock _statusText;
    private readonly TextBlock _detailText;
    private readonly Grid _ringHost;
    private readonly StackPanel _stack;
    private readonly DispatcherTimer _timer;

    public BatteryWidget(SystemMetricsService metrics)
    {
        _metrics = metrics;
        Margin = new Thickness(16, 15, 16, 15);

        _stack = new StackPanel
        {
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center
        };

        _ring = new RingGauge
        {
            Width = 74,
            Height = 74,
            StrokeThickness = 6,
            AccentBrush = new SolidColorBrush(Color.FromRgb(48, 209, 88))
        };
        _ring.SetResourceReference(RingGauge.TrackBrushProperty, "RingTrackBrush");

        _pctText = new TextBlock
        {
            Text = "100",
            FontSize = 21,
            FontWeight = FontWeights.SemiBold,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center
        };
        _pctText.SetResourceReference(TextBlock.ForegroundProperty, "TextPrimaryBrush");

        _ringHost = new Grid { Width = 74, Height = 74 };
        _ringHost.Children.Add(_ring);
        _ringHost.Children.Add(_pctText);

        _statusText = new TextBlock
        {
            Text = "交流电源",
            FontSize = 10.5,
            HorizontalAlignment = HorizontalAlignment.Center,
            Margin = new Thickness(0, 6, 0, 0),
            TextTrimming = TextTrimming.CharacterEllipsis
        };
        _statusText.SetResourceReference(TextBlock.ForegroundProperty, "TextSecondaryBrush");

        _detailText = new TextBlock
        {
            Text = "健康度 98% · 循环 132 次",
            FontSize = 10,
            HorizontalAlignment = HorizontalAlignment.Center,
            Margin = new Thickness(0, 6, 0, 0),
            Visibility = Visibility.Collapsed
        };
        _detailText.SetResourceReference(TextBlock.ForegroundProperty, "TextTertiaryBrush");

        _stack.Children.Add(_ringHost);
        _stack.Children.Add(_statusText);
        _stack.Children.Add(_detailText);
        Children.Add(_stack);

        _timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(15) };
        _timer.Tick += (_, _) => Refresh();
        Refresh();
    }

    private void Refresh()
    {
        var s = _metrics.Sample();
        _ring.Value = s.BatteryPercent;
        _pctText.Text = s.HasBattery ? s.BatteryPercent.ToString() : "AC";

        if (!s.HasBattery)
        {
            _statusText.Text = "台式机电源";
            _ring.AccentBrush = new SolidColorBrush(Color.FromRgb(48, 209, 88));
        }
        else if (s.IsCharging)
        {
            _statusText.Text = s.BatteryPercent >= 100 ? "已充满" : "正在充电";
            _ring.AccentBrush = new SolidColorBrush(Color.FromRgb(48, 209, 88));
        }
        else
        {
            _ring.AccentBrush = s.BatteryPercent <= 20
                ? new SolidColorBrush(Color.FromRgb(255, 69, 58))
                : new SolidColorBrush(Color.FromRgb(48, 209, 88));

            if (s.BatteryLifeRemainingSeconds > 0)
            {
                var ts = TimeSpan.FromSeconds(s.BatteryLifeRemainingSeconds);
                _statusText.Text = $"约{ts.Hours}小时{ts.Minutes}分";
            }
            else
            {
                _statusText.Text = "使用电池中";
            }
        }
    }

    public void ApplySize(WidgetSize size)
    {
        switch (size)
        {
            case WidgetSize.Slim:
                Margin = new Thickness(12, 8, 12, 8);
                _stack.Orientation = Orientation.Horizontal;
                SetRing(40, 4, 11);
                _statusText.FontSize = 9.5;
                _statusText.Margin = new Thickness(7, 0, 0, 0);
                _statusText.VerticalAlignment = VerticalAlignment.Center;
                _statusText.Visibility = Visibility.Visible;
                _detailText.Visibility = Visibility.Collapsed;
                break;

            case WidgetSize.Large:
                Margin = new Thickness(20, 18, 20, 18);
                _stack.Orientation = Orientation.Vertical;
                SetRing(116, 9, 30);
                _statusText.FontSize = 12.5;
                _statusText.Margin = new Thickness(0, 14, 0, 0);
                _statusText.Visibility = Visibility.Visible;
                _detailText.Visibility = Visibility.Visible;
                break;

            case WidgetSize.Medium:
                Margin = new Thickness(16, 15, 16, 15);
                _stack.Orientation = Orientation.Vertical;
                SetRing(82, 6.5, 23);
                _statusText.FontSize = 11;
                _statusText.Margin = new Thickness(0, 8, 0, 0);
                _statusText.Visibility = Visibility.Visible;
                _detailText.Visibility = Visibility.Collapsed;
                break;

            default: // Small
                Margin = new Thickness(14, 14, 14, 14);
                _stack.Orientation = Orientation.Vertical;
                SetRing(74, 6, 21);
                _statusText.FontSize = 10.5;
                _statusText.Margin = new Thickness(0, 6, 0, 0);
                _statusText.Visibility = Visibility.Visible;
                _detailText.Visibility = Visibility.Collapsed;
                break;
        }
    }

    private void SetRing(double dim, double stroke, double pctFont)
    {
        _ring.Width = dim;
        _ring.Height = dim;
        _ring.StrokeThickness = stroke;
        _ringHost.Width = dim;
        _ringHost.Height = dim;
        _pctText.FontSize = pctFont;
    }

    public void OnActivated()
    {
        Refresh();
        _timer.Start();
    }

    public void OnDeactivated() => _timer.Stop();
}
