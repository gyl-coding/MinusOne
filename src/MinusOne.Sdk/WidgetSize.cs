namespace MinusOne.Sdk;

/// <summary>
/// Standard widget sizes aligned with the 148 DIP unit grid.
/// Two Slim (148 x 66) horizontal capsules occupy the exact height of one Small (148 x 148) widget.
/// </summary>
public enum WidgetSize
{
    /// <summary>1 col x 1 half-row (148 x 66 horizontal capsule)</summary>
    Slim,
    /// <summary>1 col x 2 half-rows (148 x 148)</summary>
    Small,
    /// <summary>2 cols x 2 half-rows (312 x 148)</summary>
    Medium,
    /// <summary>2 cols x 4 half-rows (312 x 312)</summary>
    Large
}

public static class WidgetSizeExtensions
{
    /// <summary>
    /// Returns (ColSpan, HalfRowSpan) where 2 half-rows = 1 standard Small unit height.
    /// </summary>
    public static (int ColSpan, int HalfRowSpan) GetGridSpan(this WidgetSize size, int maxCols) => size switch
    {
        WidgetSize.Slim => (1, 1),
        WidgetSize.Small => (1, 2),
        WidgetSize.Medium => (Math.Min(2, maxCols), 2),
        WidgetSize.Large => (Math.Min(2, maxCols), 4),
        _ => (1, 2)
    };

    public static WidgetSize Next(this WidgetSize size) => size switch
    {
        WidgetSize.Slim => WidgetSize.Small,
        WidgetSize.Small => WidgetSize.Medium,
        WidgetSize.Medium => WidgetSize.Large,
        WidgetSize.Large => WidgetSize.Slim,
        _ => WidgetSize.Small
    };

    public static string ToDisplayLabel(this WidgetSize size) => size switch
    {
        WidgetSize.Slim => "细 (胶囊)",
        WidgetSize.Small => "小 (1×1)",
        WidgetSize.Medium => "中 (2×1)",
        WidgetSize.Large => "大 (2×2)",
        _ => "小"
    };
}
