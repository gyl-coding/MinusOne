using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Shapes;
using MinusOne.Models;
using Brushes = System.Windows.Media.Brushes;
using Color = System.Windows.Media.Color;
using HorizontalAlignment = System.Windows.HorizontalAlignment;
using Point = System.Windows.Point;

namespace MinusOne.Widgets;

/// <summary>
/// Frosted blue gradient weather card. Four forms:
/// Slim 148x66  : one row — temp + city/sky + sun
/// Small 148x148: city / temp / detail
/// Medium 312x148: city / temp / detail (wide)
/// Large 312x312: city / big temp / detail + 4-column hourly strip
/// </summary>
public sealed class WeatherWidget : Border, IWidgetContent
{
    private readonly TextBlock _cityText;
    private readonly TextBlock _tempText;
    private readonly TextBlock _detailText;
    private readonly Grid _full;
    private readonly Grid _slim;
    private readonly TextBlock _slimTemp;
    private readonly TextBlock _slimCity;
    private readonly TextBlock _slimSky;
    private readonly Grid _sunHost;
    private readonly Grid _slimSunHost;
    private readonly Grid _hourly;

    public WeatherWidget()
    {
        CornerRadius = new CornerRadius(21);
        Background = new LinearGradientBrush(
            new GradientStopCollection
            {
                new(Color.FromRgb(0x4A, 0x9B, 0xF8), 0.0),
                new(Color.FromRgb(0x2F, 0x6F, 0xE0), 0.52),
                new(Color.FromRgb(0x1F, 0x4F, 0xBE), 1.0)
            },
            new Point(0, 0),
            new Point(1, 1));
        ClipToBounds = true;

        SizeChanged += (_, e) =>
        {
            if (e.NewSize.Width <= 0 || e.NewSize.Height <= 0) return;
            var r = CornerRadius.TopLeft;
            Clip = new RectangleGeometry(new Rect(0, 0, e.NewSize.Width, e.NewSize.Height), r, r);
        };

        // ---------- full form (Small / Medium / Large) ----------
        _full = new Grid { Margin = new Thickness(16, 15, 16, 15) };
        _full.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        _full.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        _full.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        _full.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

        var bloom = new Ellipse
        {
            Width = 176,
            Height = 176,
            HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Top,
            Margin = new Thickness(0, -72, -54, 0),
            Fill = new RadialGradientBrush(
                Color.FromArgb(78, 255, 255, 255),
                Color.FromArgb(0, 255, 255, 255)),
            IsHitTestVisible = false
        };
        Grid.SetRowSpan(bloom, 4);
        _full.Children.Add(bloom);

        _cityText = new TextBlock
        {
            Text = "上海",
            FontSize = 13,
            FontWeight = FontWeights.SemiBold,
            Foreground = Brushes.White,
            TextTrimming = TextTrimming.CharacterEllipsis
        };
        Grid.SetRow(_cityText, 0);

        _tempText = new TextBlock
        {
            Text = "24°",
            FontSize = 46,
            FontWeight = FontWeights.Light,
            Foreground = Brushes.White,
            VerticalAlignment = VerticalAlignment.Center
        };
        Grid.SetRow(_tempText, 1);

        _sunHost = BuildSun();
        _sunHost.HorizontalAlignment = HorizontalAlignment.Right;
        _sunHost.VerticalAlignment = VerticalAlignment.Top;
        _sunHost.Margin = new Thickness(0, 2, 2, 0);
        Grid.SetRow(_sunHost, 0);
        Grid.SetRowSpan(_sunHost, 2);

        _detailText = new TextBlock
        {
            Text = "晴 · 最高 27° 最低 19°",
            FontSize = 12,
            Foreground = new SolidColorBrush(Color.FromArgb(232, 255, 255, 255)),
            TextTrimming = TextTrimming.CharacterEllipsis
        };
        Grid.SetRow(_detailText, 2);

        _hourly = BuildHourly();
        Grid.SetRow(_hourly, 3);

        _full.Children.Add(_cityText);
        _full.Children.Add(_tempText);
        _full.Children.Add(_sunHost);
        _full.Children.Add(_detailText);
        _full.Children.Add(_hourly);

        // ---------- slim form (148x66 capsule) ----------
        _slim = new Grid { Margin = new Thickness(14, 9, 14, 9), Visibility = Visibility.Collapsed };
        _slim.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        _slim.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        _slim.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        _slimTemp = new TextBlock
        {
            Text = "24°",
            FontSize = 27,
            FontWeight = FontWeights.Light,
            Foreground = Brushes.White,
            VerticalAlignment = VerticalAlignment.Center
        };
        Grid.SetColumn(_slimTemp, 0);

        var slimMeta = new StackPanel
        {
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(9, 0, 6, 0)
        };
        _slimCity = new TextBlock
        {
            Text = "上海",
            FontSize = 10.5,
            FontWeight = FontWeights.SemiBold,
            Foreground = Brushes.White,
            TextTrimming = TextTrimming.CharacterEllipsis
        };
        _slimSky = new TextBlock
        {
            Text = "晴 27°",
            FontSize = 9.5,
            Margin = new Thickness(0, 1, 0, 0),
            Foreground = new SolidColorBrush(Color.FromArgb(200, 255, 255, 255)),
            TextTrimming = TextTrimming.CharacterEllipsis
        };
        slimMeta.Children.Add(_slimCity);
        slimMeta.Children.Add(_slimSky);
        Grid.SetColumn(slimMeta, 1);

        _slimSunHost = BuildSun();
        _slimSunHost.VerticalAlignment = VerticalAlignment.Center;
        _slimSunHost.LayoutTransform = new ScaleTransform(0.42, 0.42);
        Grid.SetColumn(_slimSunHost, 2);

        _slim.Children.Add(_slimTemp);
        _slim.Children.Add(slimMeta);
        _slim.Children.Add(_slimSunHost);

        var root = new Grid();
        root.Children.Add(_full);
        root.Children.Add(_slim);
        Child = root;
    }

    /// <summary>Sun with 8 tapered rays, a soft halo and a lit core.</summary>
    private static Grid BuildSun()
    {
        var sun = new Grid { Width = 62, Height = 62 };

        sun.Children.Add(new Ellipse
        {
            Width = 62,
            Height = 62,
            Fill = new RadialGradientBrush(
                Color.FromArgb(64, 255, 248, 196),
                Color.FromArgb(0, 255, 248, 196))
        });

        var rays = new Canvas { Width = 62, Height = 62 };
        for (int i = 0; i < 8; i++)
        {
            rays.Children.Add(new Line
            {
                X1 = 31,
                Y1 = 3.5,
                X2 = 31,
                Y2 = 10.5,
                Stroke = new SolidColorBrush(Color.FromArgb(238, 255, 223, 120)),
                StrokeThickness = 3,
                StrokeStartLineCap = PenLineCap.Round,
                StrokeEndLineCap = PenLineCap.Round,
                RenderTransform = new RotateTransform(i * 45, 31, 31)
            });
        }
        sun.Children.Add(rays);

        var core = new Ellipse { Width = 30, Height = 30 };
        var coreBrush = new RadialGradientBrush
        {
            GradientOrigin = new Point(0.34, 0.28),
            Center = new Point(0.4, 0.34),
            RadiusX = 0.78,
            RadiusY = 0.78
        };
        coreBrush.GradientStops.Add(new GradientStop(Color.FromRgb(0xFF, 0xFB, 0xD6), 0));
        coreBrush.GradientStops.Add(new GradientStop(Color.FromRgb(0xFF, 0xCE, 0x3D), 1));
        core.Fill = coreBrush;
        sun.Children.Add(core);

        return sun;
    }

    /// <summary>4-hour forecast strip used only by the Large form.</summary>
    private static Grid BuildHourly()
    {
        var grid = new Grid { Margin = new Thickness(0, 14, 0, 0), Visibility = Visibility.Collapsed };
        var items = new (string Hour, string Temp)[] { ("现在", "24°"), ("15时", "25°"), ("16时", "26°"), ("17时", "25°") };

        for (int i = 0; i < items.Length; i++)
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

        for (int i = 0; i < items.Length; i++)
        {
            var cell = new StackPanel { HorizontalAlignment = HorizontalAlignment.Center };
            cell.Children.Add(new TextBlock
            {
                Text = items[i].Hour,
                FontSize = 10,
                Foreground = new SolidColorBrush(Color.FromArgb(190, 255, 255, 255)),
                HorizontalAlignment = HorizontalAlignment.Center
            });
            cell.Children.Add(new TextBlock
            {
                Text = items[i].Temp,
                FontSize = 13,
                FontWeight = FontWeights.SemiBold,
                Foreground = Brushes.White,
                Margin = new Thickness(0, 4, 0, 0),
                HorizontalAlignment = HorizontalAlignment.Center
            });
            Grid.SetColumn(cell, i);
            grid.Children.Add(cell);
        }

        return grid;
    }

    public void ApplySize(WidgetSize size)
    {
        bool slim = size == WidgetSize.Slim;
        CornerRadius = slim ? new CornerRadius(26) : new CornerRadius(21);

        _full.Visibility = slim ? Visibility.Collapsed : Visibility.Visible;
        _slim.Visibility = slim ? Visibility.Visible : Visibility.Collapsed;

        if (slim)
        {
            _slimTemp.FontSize = 27;
            _slimCity.FontSize = 10.5;
            _slimSky.FontSize = 9.5;
            return;
        }

        _hourly.Visibility = size == WidgetSize.Large ? Visibility.Visible : Visibility.Collapsed;

        switch (size)
        {
            case WidgetSize.Large:
                _full.Margin = new Thickness(22, 20, 22, 20);
                _cityText.FontSize = 15;
                _tempText.FontSize = 68;
                _detailText.FontSize = 13;
                _detailText.Text = "晴 · 最高 27° 最低 19°";
                _sunHost.LayoutTransform = new ScaleTransform(1.15, 1.15);
                break;

            case WidgetSize.Medium:
                _full.Margin = new Thickness(18, 15, 18, 15);
                _cityText.FontSize = 13.5;
                _tempText.FontSize = 48;
                _detailText.FontSize = 12;
                _detailText.Text = "晴 · 最高 27° 最低 19°";
                _sunHost.LayoutTransform = Transform.Identity;
                break;

            default: // Small
                _full.Margin = new Thickness(14, 13, 14, 13);
                _cityText.FontSize = 12;
                _tempText.FontSize = 32;
                _detailText.FontSize = 10.5;
                _detailText.Text = "晴 · 27°/19°";
                _sunHost.LayoutTransform = new ScaleTransform(0.72, 0.72);
                break;
        }
    }

    public void OnActivated() { }
    public void OnDeactivated() { }
}
