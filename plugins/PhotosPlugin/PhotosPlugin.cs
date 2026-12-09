using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using MinusOne.Sdk;
using Brushes = System.Windows.Media.Brushes;
using Color = System.Windows.Media.Color;
using HorizontalAlignment = System.Windows.HorizontalAlignment;
using Point = System.Windows.Point;

namespace MinusOne.Plugin.Photos;

public sealed class PhotosPlugin : IWidgetPlugin
{
    public string Id => "plugin.photos";

    public bool UsesCustomCardBackground => true;

    public (UIElement Visual, IWidgetContent Lifecycle) CreateWidget(IWidgetHostContext context)
    {
        var widget = new PhotosWidget();
        return (widget, widget);
    }
}

/// <summary>
/// "回忆" collage — matches design/index.html .w-photos.
/// Reads up to three images from %USERPROFILE%\Pictures\MinusOne;
/// falls back to the design's gradient placeholders when the folder is empty.
/// </summary>
internal sealed class PhotosWidget : Border, IWidgetContent
{
    private readonly Grid _tiles = new();
    private readonly Grid _layout;
    private readonly Grid _head;
    private Border _tileBig = null!;
    private Border _tile2 = null!;
    private Border _tile3 = null!;
    private bool _loaded;

    public PhotosWidget()
    {
        CornerRadius = new CornerRadius(21);
        Background = new LinearGradientBrush(
            new GradientStopCollection
            {
                new(Color.FromArgb(255, 0x2C, 0x2A, 0x32), 0),
                new(Color.FromArgb(255, 0x1E, 0x1C, 0x24), 1)
            },
            new Point(0, 0), new Point(1, 1));

        var layout = new Grid { Margin = new Thickness(14) };
        _layout = layout;
        layout.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        layout.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var head = new Grid { Margin = new Thickness(0, 0, 0, 10) };
        _head = head;
        var title = new TextBlock { Text = "回忆", FontSize = 13, FontWeight = FontWeights.SemiBold, Foreground = Brushes.White };
        var sub = new TextBlock
        {
            Text = "这一年",
            FontSize = 10,
            Foreground = new SolidColorBrush(Color.FromArgb(150, 255, 255, 255)),
            HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Bottom
        };
        head.Children.Add(title);
        head.Children.Add(sub);
        Grid.SetRow(head, 0);
        layout.Children.Add(head);

        _tiles.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1.35, GridUnitType.Star) });
        _tiles.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        _tiles.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        _tiles.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        Grid.SetRow(_tiles, 1);
        layout.Children.Add(_tiles);

        Child = layout;
        BuildTiles(null);
    }

    private void BuildTiles(IReadOnlyList<Brush?>? artwork)
    {
        _tiles.Children.Clear();

        _tileBig = MakeTile(artwork, 0, 0,
            new[] { Color.FromRgb(0xFF, 0xC4, 0x6B), Color.FromRgb(0xFF, 0x7A, 0x5E), Color.FromRgb(0xC9, 0x45, 0x7D) },
            "黄昏", showCaption: true);
        _tile2 = MakeTile(artwork, 1, 1,
            new[] { Color.FromRgb(0x7F, 0xD8, 0xFF), Color.FromRgb(0x3F, 0x7B, 0xFF), Color.FromRgb(0x5B, 0x3B, 0xD6) },
            "海边", showCaption: false);
        _tile3 = MakeTile(artwork, 2, 2,
            new[] { Color.FromRgb(0xC8, 0xF5, 0xD3), Color.FromRgb(0x46, 0xC0, 0x8A), Color.FromRgb(0x1F, 0x8A, 0x6B) },
            "山间", showCaption: false);

        _tiles.Children.Add(_tileBig);
        _tiles.Children.Add(_tile2);
        _tiles.Children.Add(_tile3);
        ApplyTileGeometry();
    }

    private bool _slim;

    /// <summary>Re-flow the three tiles: 1x3 row for Slim, hero + 2 stacked otherwise.</summary>
    private void ApplyTileGeometry()
    {
        _tiles.ColumnDefinitions.Clear();
        _tiles.RowDefinitions.Clear();

        if (_slim)
        {
            for (int i = 0; i < 3; i++)
                _tiles.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            _tiles.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

            var tiles = new[] { _tileBig, _tile2, _tile3 };
            for (int i = 0; i < 3; i++)
            {
                Grid.SetRow(tiles[i], 0);
                Grid.SetRowSpan(tiles[i], 1);
                Grid.SetColumn(tiles[i], i);
                tiles[i].Margin = new Thickness(i == 0 ? 0 : 5, 0, 0, 0);
                tiles[i].CornerRadius = new CornerRadius(9);
            }
            return;
        }

        _tiles.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1.35, GridUnitType.Star) });
        _tiles.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        _tiles.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        _tiles.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        Grid.SetRow(_tileBig, 0);
        Grid.SetRowSpan(_tileBig, 2);
        Grid.SetColumn(_tileBig, 0);
        _tileBig.Margin = new Thickness(0);
        _tileBig.CornerRadius = new CornerRadius(11);

        Grid.SetRow(_tile2, 0);
        Grid.SetRowSpan(_tile2, 1);
        Grid.SetColumn(_tile2, 1);
        _tile2.Margin = new Thickness(5, 0, 0, 0);

        Grid.SetRow(_tile3, 1);
        Grid.SetRowSpan(_tile3, 1);
        Grid.SetColumn(_tile3, 1);
        _tile3.Margin = new Thickness(5, 5, 0, 0);
    }

    private static Border MakeTile(IReadOnlyList<Brush?>? artwork, int index, int slot, Color[] fallback, string caption, bool showCaption)
    {
        var tile = new Border
        {
            CornerRadius = new CornerRadius(11),
            Margin = new Thickness(slot == 0 ? 0 : 5, slot == 1 ? 0 : 5, 0, 0),
            ClipToBounds = true
        };

        Brush? brush = artwork is not null && index < artwork.Count ? artwork[index] : null;
        if (brush is not null)
        {
            tile.Background = brush;
        }
        else
        {
            var g = new LinearGradientBrush { StartPoint = new Point(0, 0), EndPoint = new Point(1, 1) };
            g.GradientStops.Add(new GradientStop(fallback[0], 0));
            g.GradientStops.Add(new GradientStop(fallback[1], 0.55));
            g.GradientStops.Add(new GradientStop(fallback[2], 1));
            tile.Background = g;
        }

        if (!showCaption) return tile;

        var cap = new TextBlock
        {
            Text = caption,
            FontSize = 9.5,
            Foreground = Brushes.White,
            Margin = new Thickness(9, 0, 0, 8),
            VerticalAlignment = VerticalAlignment.Bottom,
            HorizontalAlignment = HorizontalAlignment.Left,
            Effect = new System.Windows.Media.Effects.DropShadowEffect { BlurRadius = 6, ShadowDepth = 0, Opacity = 0.55, Color = Colors.Black }
        };
        tile.Child = cap;
        return tile;
    }

    private static Brush? TryLoadBrush(IReadOnlyList<string>? files, int index)
    {
        if (files is null || index >= files.Count) return null;
        try
        {
            var bmp = new BitmapImage();
            bmp.BeginInit();
            bmp.UriSource = new Uri(files[index], UriKind.Absolute);
            bmp.CacheOption = BitmapCacheOption.OnLoad;
            bmp.DecodePixelWidth = 480;
            bmp.EndInit();
            bmp.Freeze();
            return new ImageBrush(bmp) { Stretch = Stretch.UniformToFill };
        }
        catch
        {
            return null;
        }
    }

    private static List<string> FindPhotos()
    {
        var dir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.MyPictures), "MinusOne");
        if (!Directory.Exists(dir)) return new List<string>();

        var exts = new[] { ".jpg", ".jpeg", ".png", ".webp", ".bmp" };
        try
        {
            return Directory.EnumerateFiles(dir)
                .Where(f => exts.Contains(Path.GetExtension(f).ToLowerInvariant()))
                .OrderByDescending(File.GetLastWriteTime)
                .Take(3)
                .ToList();
        }
        catch
        {
            return new List<string>();
        }
    }

    public void ApplySize(WidgetSize size)
    {
        _slim = size == WidgetSize.Slim;
        _head.Visibility = _slim ? Visibility.Collapsed : Visibility.Visible;
        _layout.Margin = size switch
        {
            WidgetSize.Slim => new Thickness(8),
            WidgetSize.Large => new Thickness(16, 16, 16, 16),
            _ => new Thickness(12)
        };
        ApplyTileGeometry();
    }

    public void OnActivated()
    {
        if (_loaded) return;
        _loaded = true;
        _ = LoadArtworkAsync();
    }

    /// <summary>Folder scan + image decode happen off the UI thread; gradients stay visible meanwhile.</summary>
    private async Task LoadArtworkAsync()
    {
        var artwork = await Task.Run(() =>
        {
            var files = FindPhotos();
            var list = new List<Brush?>(3);
            for (int i = 0; i < 3; i++) list.Add(TryLoadBrush(files, i));
            return list;
        });

        if (artwork.Any(b => b is not null))
            BuildTiles(artwork);
    }

    public void OnDeactivated() { }
}
