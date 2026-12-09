using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Shapes;
using System.Windows.Threading;
using MinusOne.Models;
using MinusOne.Services;
using MinusOne.UI;
using Color = System.Windows.Media.Color;
using HorizontalAlignment = System.Windows.HorizontalAlignment;
using Orientation = System.Windows.Controls.Orientation;

namespace MinusOne.Widgets;

/// <summary>
/// Real-time CPU / RAM / Network monitor. Four forms:
/// Slim 148x66  : single text line (CPU / 内存), no rings
/// Small 148x148: two rings, centred, no bars / no footer
/// Medium 312x148: rings + sparkline + net footer
/// Large 312x312: bigger rings + taller sparkline + net footer
/// </summary>
public sealed class SystemMonitorWidget : Grid, IWidgetContent
{
    private readonly SystemMetricsService _metrics;
    private readonly RingGauge _cpuRing;
    private readonly RingGauge _ramRing;
    private readonly TextBlock _cpuText;
    private readonly TextBlock _ramText;
    private readonly TextBlock _cpuCaption;
    private readonly TextBlock _ramCaption;
    private readonly Grid _cpuHost;
    private readonly Grid _ramHost;
    private readonly TextBlock _netText;
    private readonly StackPanel _barsPanel;
    private readonly Border[] _bars = new Border[8];
    private readonly Queue<double> _cpuHistory = new();
    private readonly Grid _full;
    private readonly Grid _slim;
    private readonly TextBlock _slimCpu;
    private readonly TextBlock _slimRam;
    private readonly Grid _body;
    private readonly DispatcherTimer _timer;

    private double _barMax = 44;
    private double _lastCpu, _lastRam;

    public SystemMonitorWidget(SystemMetricsService metrics)
    {
        _metrics = metrics;
        Margin = new Thickness(16, 15, 16, 15);

        // ================= full form =================
        _full = new Grid();
        _full.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        _full.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        _full.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

        var headerRow = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Margin = new Thickness(0, 0, 0, 10)
        };
        headerRow.Children.Add(Icons.Create(Icons.Cpu, 11, "TextSecondaryBrush", 2.1));
        var header = new TextBlock
        {
            Text = "系统占用",
            FontSize = 11,
            FontWeight = FontWeights.Medium,
            Margin = new Thickness(5, 0, 0, 0),
            VerticalAlignment = VerticalAlignment.Center
        };
        header.SetResourceReference(TextBlock.ForegroundProperty, "TextSecondaryBrush");
        headerRow.Children.Add(header);
        Grid.SetRow(headerRow, 0);
        _full.Children.Add(headerRow);

        _body = new Grid { VerticalAlignment = VerticalAlignment.Center };
        _body.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        _body.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        _body.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        Grid.SetRow(_body, 1);

        (_cpuRing, _cpuText, _cpuCaption, _cpuHost, var cpuBox) = BuildRingColumn("CPU", Color.FromRgb(52, 199, 89));
        (_ramRing, _ramText, _ramCaption, _ramHost, var ramBox) = BuildRingColumn("内存", Color.FromRgb(10, 132, 255));
        ramBox.Margin = new Thickness(14, 0, 14, 0);

        Grid.SetColumn(cpuBox, 0);
        Grid.SetColumn(ramBox, 1);
        _body.Children.Add(cpuBox);
        _body.Children.Add(ramBox);

        _barsPanel = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            VerticalAlignment = VerticalAlignment.Bottom,
            HorizontalAlignment = HorizontalAlignment.Right,
            Height = _barMax,
            Margin = new Thickness(0, 0, 1, 0)
        };

        var barBrush = new LinearGradientBrush(
            Color.FromRgb(100, 180, 255),
            Color.FromArgb(140, 80, 140, 255),
            90);

        for (int i = 0; i < _bars.Length; i++)
        {
            var bar = new Border
            {
                Width = 6,
                Height = 9,
                CornerRadius = new CornerRadius(3),
                Background = barBrush,
                Margin = new Thickness(4, 0, 0, 0),
                VerticalAlignment = VerticalAlignment.Bottom
            };
            _bars[i] = bar;
            _barsPanel.Children.Add(bar);
            _cpuHistory.Enqueue(26 + i * 7 + (i % 3) * 11);
        }

        Grid.SetColumn(_barsPanel, 2);
        _body.Children.Add(_barsPanel);
        _full.Children.Add(_body);

        _netText = new TextBlock
        {
            Text = "下行 0 KB/s   上行 0 KB/s",
            FontSize = 10,
            Margin = new Thickness(0, 6, 0, 0),
            TextTrimming = TextTrimming.CharacterEllipsis
        };
        _netText.SetResourceReference(TextBlock.ForegroundProperty, "TextTertiaryBrush");
        Grid.SetRow(_netText, 2);
        _full.Children.Add(_netText);

        // ================= slim form =================
        _slim = new Grid { Visibility = Visibility.Collapsed, VerticalAlignment = VerticalAlignment.Center };
        _slim.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        _slim.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

        (_slimCpu, var slimCpuHost) = BuildSlimStat("CPU", Color.FromRgb(52, 199, 89));
        (_slimRam, var slimRamHost) = BuildSlimStat("内存", Color.FromRgb(10, 132, 255));
        Grid.SetColumn(slimCpuHost, 0);
        Grid.SetColumn(slimRamHost, 1);
        _slim.Children.Add(slimCpuHost);
        _slim.Children.Add(slimRamHost);

        var root = new Grid();
        root.Children.Add(_full);
        root.Children.Add(_slim);
        Children.Add(root);

        _timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1.5) };
        _timer.Tick += (_, _) => RefreshMetrics();
    }

    private static (RingGauge Ring, TextBlock Label, TextBlock Caption, Grid Host, StackPanel Container)
        BuildRingColumn(string caption, Color accent)
    {
        var ring = new RingGauge
        {
            Width = 48,
            Height = 48,
            StrokeThickness = 4.5,
            AccentBrush = new SolidColorBrush(accent)
        };
        ring.SetResourceReference(RingGauge.TrackBrushProperty, "RingTrackBrush");

        var pct = new TextBlock
        {
            Text = "--%",
            FontSize = 11,
            FontWeight = FontWeights.SemiBold,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center
        };
        pct.SetResourceReference(TextBlock.ForegroundProperty, "TextPrimaryBrush");

        var ringHost = new Grid { Width = 48, Height = 48 };
        ringHost.Children.Add(ring);
        ringHost.Children.Add(pct);

        var cap = new TextBlock
        {
            Text = caption,
            FontSize = 10,
            HorizontalAlignment = HorizontalAlignment.Center,
            Margin = new Thickness(0, 3, 0, 0)
        };
        cap.SetResourceReference(TextBlock.ForegroundProperty, "TextTertiaryBrush");

        var stack = new StackPanel { VerticalAlignment = VerticalAlignment.Center };
        stack.Children.Add(ringHost);
        stack.Children.Add(cap);
        return (ring, pct, cap, ringHost, stack);
    }

    private static (TextBlock Value, StackPanel Host) BuildSlimStat(string caption, Color accent)
    {
        var host = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            VerticalAlignment = VerticalAlignment.Center
        };

        host.Children.Add(new Ellipse
        {
            Width = 5,
            Height = 5,
            Fill = new SolidColorBrush(accent),
            VerticalAlignment = VerticalAlignment.Center
        });

        var cap = new TextBlock
        {
            Text = caption,
            FontSize = 9.5,
            Margin = new Thickness(4, 0, 4, 0),
            VerticalAlignment = VerticalAlignment.Center
        };
        cap.SetResourceReference(TextBlock.ForegroundProperty, "TextTertiaryBrush");
        host.Children.Add(cap);

        var value = new TextBlock
        {
            Text = "--%",
            FontSize = 12,
            FontWeight = FontWeights.SemiBold,
            VerticalAlignment = VerticalAlignment.Center
        };
        value.SetResourceReference(TextBlock.ForegroundProperty, "TextPrimaryBrush");
        host.Children.Add(value);

        return (value, host);
    }

    private void RefreshMetrics()
    {
        if (_metrics is null) return;
        var s = _metrics.Sample();
        _lastCpu = s.CpuPercent;
        _lastRam = s.MemoryPercent;

        _cpuRing.Value = s.CpuPercent;
        _cpuText.Text = $"{Math.Round(s.CpuPercent)}%";
        _ramRing.Value = s.MemoryPercent;
        _ramText.Text = $"{Math.Round(s.MemoryPercent)}%";
        _slimCpu.Text = $"{Math.Round(s.CpuPercent)}%";
        _slimRam.Text = $"{Math.Round(s.MemoryPercent)}%";

        var dl = FormatSpeed(s.DownloadBytesPerSec);
        var ul = FormatSpeed(s.UploadBytesPerSec);
        _netText.Inlines.Clear();
        _netText.Inlines.Add(new System.Windows.Documents.Run("下行 "));
        var dlRun = new System.Windows.Documents.Run(dl);
        dlRun.SetResourceReference(System.Windows.Documents.TextElement.ForegroundProperty, "TextSecondaryBrush");
        _netText.Inlines.Add(dlRun);
        _netText.Inlines.Add(new System.Windows.Documents.Run("   上行 "));
        var ulRun = new System.Windows.Documents.Run(ul);
        ulRun.SetResourceReference(System.Windows.Documents.TextElement.ForegroundProperty, "TextSecondaryBrush");
        _netText.Inlines.Add(ulRun);

        _cpuHistory.Dequeue();
        _cpuHistory.Enqueue(s.CpuPercent);

        int idx = 0;
        foreach (var v in _cpuHistory)
            _bars[idx++].Height = Math.Max(6, _barMax * Math.Clamp(v, 6, 100) / 100.0);
    }

    private static string FormatSpeed(double bps)
    {
        if (bps >= 1024 * 1024) return $"{bps / (1024 * 1024):0.1} MB/s";
        if (bps >= 1024) return $"{bps / 1024:0.0} KB/s";
        return $"{bps:0} B/s";
    }

    public void ApplySize(WidgetSize size)
    {
        bool slim = size == WidgetSize.Slim;
        _full.Visibility = slim ? Visibility.Collapsed : Visibility.Visible;
        _slim.Visibility = slim ? Visibility.Visible : Visibility.Collapsed;

        if (slim)
        {
            Margin = new Thickness(13, 6, 13, 6);
            _slimCpu.FontSize = 12;
            _slimRam.FontSize = 12;
            return;
        }

        bool small = size == WidgetSize.Small;
        _barsPanel.Visibility = small ? Visibility.Collapsed : Visibility.Visible;
        _netText.Visibility = small ? Visibility.Collapsed : Visibility.Visible;
        _body.VerticalAlignment = small ? VerticalAlignment.Center : VerticalAlignment.Stretch;
        _body.Margin = small ? new Thickness(0, 6, 0, 0) : new Thickness(0);

        switch (size)
        {
            case WidgetSize.Large:
                Margin = new Thickness(20, 18, 20, 18);
                SetRing(62, 5.5, 13.5, 11);
                _barMax = 104;
                _netText.FontSize = 11;
                _netText.Margin = new Thickness(0, 10, 0, 0);
                break;

            case WidgetSize.Medium:
                Margin = new Thickness(16, 15, 16, 15);
                SetRing(48, 4.5, 11, 10);
                _barMax = 46;
                _netText.FontSize = 10;
                _netText.Margin = new Thickness(0, 6, 0, 0);
                break;

            default: // Small
                Margin = new Thickness(14, 14, 14, 14);
                SetRing(48, 4.5, 11.5, 9.5);
                _barMax = 40;
                break;
        }

        _barsPanel.Height = _barMax;

        // Re-apply bar heights immediately so switching size never leaves stale sizes.
        int idx = 0;
        foreach (var v in _cpuHistory)
            _bars[idx++].Height = Math.Max(6, _barMax * Math.Clamp(v, 6, 100) / 100.0);
    }

    private void SetRing(double dim, double stroke, double valueFont, double captionFont)
    {
        foreach (var (ring, host, text, cap) in new[]
                 {
                     (_cpuRing, _cpuHost, _cpuText, _cpuCaption),
                     (_ramRing, _ramHost, _ramText, _ramCaption)
                 })
        {
            ring.Width = dim;
            ring.Height = dim;
            ring.StrokeThickness = stroke;
            host.Width = dim;
            host.Height = dim;
            text.FontSize = valueFont;
            cap.FontSize = captionFont;
        }
    }

    public void OnActivated()
    {
        RefreshMetrics();
        _timer.Start();
    }

    public void OnDeactivated() => _timer.Stop();
}
