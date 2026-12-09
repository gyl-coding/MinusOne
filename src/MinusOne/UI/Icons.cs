using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Shapes;
using Brush = System.Windows.Media.Brush;
using Brushes = System.Windows.Media.Brushes;

namespace MinusOne.UI;

/// <summary>
/// Lightweight vector icon factory (24×24 stroke geometry, scaled through a Viewbox).
/// Replaces emoji glyphs so sizes, weights and colors stay consistent across themes.
/// </summary>
public static class Icons
{
    // 24×24 stroke-only geometries.
    public const string Pencil = "M4 20h4L20 8l-4-4L4 16v4z M14 6l4 4";
    public const string Pin = "M9 3h6l-.8 6.2 3.3 3.1H5.5l3.3-3.1z M12 12.8V21";
    public const string Tune = "M4 8h8 M16 8h4 M4 16h4 M12 16h8 M15 4.8A2.2 2.2 0 1 1 15 9.2A2.2 2.2 0 1 1 15 4.8 M9 12.8A2.2 2.2 0 1 1 9 17.2A2.2 2.2 0 1 1 9 12.8";
    public const string Close = "M6 6l12 12 M18 6L6 18";
    public const string Check = "M4 12.5l5 5L20 6.5";
    public const string Plus = "M12 6v12 M6 12h12";
    public const string Cpu = "M6 6h12v12H6z M12 2.6v3.4 M12 18v3.4 M2.6 12h3.4 M18 12h3.4";
    public const string Note = "M5 3.5h14v17H5z M8.5 8.5h7 M8.5 12h7 M8.5 15.5h4";
    public const string Folder = "M3 6.5h6l2 2.5h10v10.5H3z";
    public const string Sparkle = "M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z";
    public const string Grid = "M3.5 3.5h6.5v6.5H3.5z M14 3.5h6.5v6.5H14z M3.5 14h6.5v6.5H3.5z M14 14h6.5v6.5H14z";

    /// <summary>Creates a theme-tinted icon at the requested size.</summary>
    public static Viewbox Create(string geometry, double size = 15, string brushKey = "TextSecondaryBrush", double strokeThickness = 2.0)
    {
        var path = new Path
        {
            Data = Geometry.Parse(geometry),
            StrokeThickness = strokeThickness,
            StrokeStartLineCap = PenLineCap.Round,
            StrokeEndLineCap = PenLineCap.Round,
            StrokeLineJoin = PenLineJoin.Round
        };
        path.SetResourceReference(Shape.StrokeProperty, brushKey);

        var canvas = new Canvas { Width = 24, Height = 24 };
        canvas.Children.Add(path);

        return new Viewbox
        {
            Width = size,
            Height = size,
            Stretch = Stretch.Uniform,
            Child = canvas,
            Tag = path,
            SnapsToDevicePixels = true
        };
    }

    /// <summary>Creates an always-white icon (for the dark hover pills).</summary>
    public static Viewbox CreateWhite(string geometry, double size = 15, double strokeThickness = 2.0)
    {
        var icon = Create(geometry, size, "TextPrimaryBrush", strokeThickness);
        SetBrush(icon, Brushes.White);
        return icon;
    }

    /// <summary>Swaps the geometry of an icon created by <see cref="Create"/>.</summary>
    public static void SetGeometry(Viewbox icon, string geometry)
    {
        if (icon.Tag is Path path) path.Data = Geometry.Parse(geometry);
    }

    /// <summary>Retints an icon created by <see cref="Create"/> using a theme resource key.</summary>
    public static void SetBrushKey(Viewbox icon, string brushKey)
    {
        if (icon.Tag is Path path) path.SetResourceReference(Shape.StrokeProperty, brushKey);
    }

    /// <summary>Retints an icon with a fixed brush (used on always-dark tool pills).</summary>
    public static void SetBrush(Viewbox icon, Brush brush)
    {
        if (icon.Tag is Path path) path.Stroke = brush;
    }
}
