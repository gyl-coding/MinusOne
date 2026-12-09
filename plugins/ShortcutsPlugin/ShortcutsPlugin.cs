using System.Diagnostics;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shapes;
using MinusOne.Sdk;
using Brushes = System.Windows.Media.Brushes;
using Color = System.Windows.Media.Color;
using HorizontalAlignment = System.Windows.HorizontalAlignment;

namespace MinusOne.Plugin.Shortcuts;

public sealed class ShortcutsPlugin : IWidgetPlugin
{
    public string Id => "plugin.shortcuts";

    public (UIElement Visual, IWidgetContent Lifecycle) CreateWidget(IWidgetHostContext context)
    {
        var widget = new ShortcutsWidget();
        return (widget, widget);
    }
}

/// <summary>
/// Four quick toggles — matches design/index.html .w-short.
/// Each tile deep-links to the matching Windows settings page;
/// the Wi-Fi tile lights up with the accent color when the machine is online.
/// </summary>
internal sealed class ShortcutsWidget : Grid, IWidgetContent
{
    private readonly Border _wifiTile;
    private readonly Path _wifiIcon;
    private readonly Border[] _hosts = new Border[4];
    private readonly Border[] _tiles = new Border[4];
    private readonly Path[] _icons = new Path[4];

    private const string WifiGeometry =
        "M3 9c5-4.6 13-4.6 18 0M6 12.6c3.4-3 8.6-3 12 0M9.2 16.2c1.7-1.4 3.9-1.4 5.6 0";

    private const string BluetoothGeometry = "M12 3v18M12 3l5 4-10 8M12 21l5-4-10-8";
    private const string SunGeometry =
        "M12 12m-4.2 0a4.2 4.2 0 1 0 8.4 0a4.2 4.2 0 1 0-8.4 0M12 2.6v2.6M12 18.8v2.6M21.4 12h-2.6M5.2 12H2.6M18.6 5.4l-1.9 1.9M7.3 16.7l-1.9 1.9M18.6 18.6l-1.9-1.9M7.3 7.3 5.4 5.4";
    private const string MoonGeometry = "M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z";

    public ShortcutsWidget()
    {
        Margin = new Thickness(16, 15, 16, 15);

        RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

        (_wifiTile, _wifiIcon, _hosts[0]) = BuildTile(WifiGeometry, "无线网络", "ms-settings:network-wifi", 0);
        (_, _, _hosts[1]) = BuildTile(BluetoothGeometry, "蓝牙", "ms-settings:bluetooth", 1);
        (_, _, _hosts[2]) = BuildTile(SunGeometry, "深色模式", "ms-settings:colors", 2);
        (_, _, _hosts[3]) = BuildTile(MoonGeometry, "专注与勿扰", "ms-settings:quiethours", 3);

        for (int i = 0; i < 4; i++)
        {
            _tiles[i] = (Border)_hosts[i].Child;
            _icons[i] = (Path)_tiles[i].Child;
            Children.Add(_hosts[i]);
        }

        Relayout(slim: false);
        ApplyWifiState();
    }

    private (Border Tile, Path Icon, Border Host) BuildTile(string geometry, string tooltip, string uri, int index)
    {
        var icon = new Path
        {
            Data = Geometry.Parse(geometry),
            StrokeThickness = 2,
            StrokeStartLineCap = PenLineCap.Round,
            StrokeEndLineCap = PenLineCap.Round,
            StrokeLineJoin = PenLineJoin.Round,
            Stretch = Stretch.Uniform,
            Width = 17,
            Height = 17,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center
        };
        icon.SetResourceReference(Shape.StrokeProperty, "TextSecondaryBrush");

        var tile = new Border
        {
            CornerRadius = new CornerRadius(11),
            Child = icon,
            Cursor = Cursors.Hand,
            ToolTip = tooltip,
            Background = Brushes.Transparent
        };

        // uniform 7px gutters
        tile.Margin = index switch
        {
            0 => new Thickness(0, 0, 3.5, 3.5),
            1 => new Thickness(3.5, 0, 0, 3.5),
            2 => new Thickness(0, 3.5, 3.5, 0),
            _ => new Thickness(3.5, 3.5, 0, 0)
        };

        tile.SetResourceReference(Border.BackgroundProperty, "SubtleTileBrush");

        var host = new Border { Background = Brushes.Transparent, Child = tile, Cursor = Cursors.Hand };
        host.MouseLeftButtonUp += (_, _) => Open(uri);
        host.MouseEnter += (_, _) => tile.Opacity = 0.85;
        host.MouseLeave += (_, _) => tile.Opacity = 1.0;

        return (tile, icon, host);
    }

    private static void Open(string uri)
    {
        try
        {
            Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true });
        }
        catch
        {
            // Settings URI unavailable on this build
        }
    }

    /// <summary>Lights the Wi-Fi tile when the machine currently has an internet connection.</summary>
    private void ApplyWifiState()
    {
        bool online;
        try
        {
            online = System.Net.NetworkInformation.NetworkInterface.GetIsNetworkAvailable();
        }
        catch
        {
            online = false;
        }

        if (online)
        {
            _wifiTile.SetResourceReference(Border.BackgroundProperty, "AccentBrush");
            _wifiIcon.Stroke = Brushes.White;
            _wifiIcon.StrokeThickness = 2.2;
        }
    }

    public void ApplySize(WidgetSize size)
    {
        switch (size)
        {
            case WidgetSize.Slim:
                Margin = new Thickness(11, 8, 11, 8);
                Relayout(slim: true, icon: 15, radius: 8, gutter: 3);
                break;

            case WidgetSize.Large:
                Margin = new Thickness(18, 18, 18, 18);
                Relayout(slim: false, icon: 28, radius: 16, gutter: 6);
                break;

            case WidgetSize.Medium:
                Margin = new Thickness(16, 15, 16, 15);
                Relayout(slim: false, icon: 20, radius: 13, gutter: 4.5);
                break;

            default: // Small
                Margin = new Thickness(14, 14, 14, 14);
                Relayout(slim: false, icon: 16, radius: 10, gutter: 3.5);
                break;
        }
    }

    /// <summary>Slim packs the four tiles into a single row; every other form uses 2x2.</summary>
    private void Relayout(bool slim, double icon = 17, double radius = 11, double gutter = 3.5)
    {
        RowDefinitions.Clear();
        ColumnDefinitions.Clear();

        if (slim)
        {
            RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            for (int i = 0; i < 4; i++)
            {
                ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
                Grid.SetRow(_hosts[i], 0);
                Grid.SetColumn(_hosts[i], i);
                _hosts[i].Margin = new Thickness(i == 0 ? 0 : gutter, 0, 0, 0);
            }
        }
        else
        {
            RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            Grid.SetRow(_hosts[0], 0); Grid.SetColumn(_hosts[0], 0);
            Grid.SetRow(_hosts[1], 0); Grid.SetColumn(_hosts[1], 1);
            Grid.SetRow(_hosts[2], 1); Grid.SetColumn(_hosts[2], 0);
            Grid.SetRow(_hosts[3], 1); Grid.SetColumn(_hosts[3], 1);
            _hosts[0].Margin = new Thickness(0, 0, gutter, gutter);
            _hosts[1].Margin = new Thickness(gutter, 0, 0, gutter);
            _hosts[2].Margin = new Thickness(0, gutter, gutter, 0);
            _hosts[3].Margin = new Thickness(gutter, gutter, 0, 0);
        }

        for (int i = 0; i < 4; i++)
        {
            _tiles[i].CornerRadius = new CornerRadius(radius);
            _icons[i].Width = icon;
            _icons[i].Height = icon;
        }
    }
    public void OnActivated() => ApplyWifiState();
    public void OnDeactivated() { }
}
