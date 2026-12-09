using MinusOne.Models;

namespace MinusOne.Layout;

public sealed record WidgetPlacement(
    WidgetInstance Instance,
    int Col,
    int HalfRow,
    int ColSpan,
    int HalfRowSpan,
    double Left,
    double Top,
    double Width,
    double Height);

/// <summary>
/// Deterministic 2D occupancy-grid layout engine with half-row granularity:
/// - Unit = 148 DIP, Gap = 16 DIP, Pad = 16 DIP
/// - HalfRowUnit = (148 - 16) / 2 = 66 DIP
///   -> Slim (1x1 half-row) = 148 x 66 (two stacked Slim capsules = 66 + 16 + 66 = 148 = exact 1 Small!)
///   -> Small (1x2 half-rows) = 148 x 148
///   -> Medium (2x2 half-rows) = 312 x 148
///   -> Large (2x4 half-rows) = 312 x 312
/// - Panel width is strictly constrained to integer multiples (2..5) of Unit:
///   Width = Cols * 148 + (Cols - 1) * 16 + 2 * 16
/// </summary>
public static class WidgetGridEngine
{
    public const double Unit = 148.0;
    public const double Gap = 16.0;
    public const double HalfRowUnit = (Unit - Gap) / 2.0; // 66.0 DIP
    public const double Pad = 22.0;
    public const int MinCols = 2;
    public const int FreeMaxCols = 3;
    public const int MaxCols = 64; // 安全上界；实际最大列数由屏幕工作区宽度按组件整数倍动态计算

    public static int CalculateMaxColumnsForScreen(double availableWorkAreaWidthDip)
    {
        if (availableWorkAreaWidthDip <= 0 || double.IsNaN(availableWorkAreaWidthDip))
            return 24;

        // 两侧保留左右安全边距（各 12 DIP），按 Width = cols * Unit + (cols - 1) * Gap + 2 * Pad 反推最大整数列
        double usable = Math.Max(0, availableWorkAreaWidthDip - 24.0 - 2 * Pad + Gap);
        int fit = (int)Math.Floor(usable / (Unit + Gap));
        return Math.Clamp(fit, MinCols, MaxCols);
    }

    public static int GetMaxAllowedColumns(bool isPro, double availableWorkAreaWidthDip)
    {
        int screenMax = CalculateMaxColumnsForScreen(availableWorkAreaWidthDip);
        return isPro ? screenMax : Math.Min(FreeMaxCols, screenMax);
    }

    public static double CalculatePanelWidth(int cols)
    {
        cols = Math.Clamp(cols, MinCols, MaxCols);
        return cols * Unit + (cols - 1) * Gap + 2 * Pad;
    }

    public static int SnapWidthToColumns(double rawWidth)
    {
        int bestCols = MinCols;
        double bestDiff = double.MaxValue;
        for (int c = MinCols; c <= MaxCols; c++)
        {
            var diff = Math.Abs(CalculatePanelWidth(c) - rawWidth);
            if (diff < bestDiff)
            {
                bestDiff = diff;
                bestCols = c;
            }
        }
        return bestCols;
    }

    public static (List<WidgetPlacement> Placements, double ContentHeight) ComputeLayout(
        IEnumerable<WidgetInstance> widgets,
        int cols)
    {
        cols = Math.Clamp(cols, MinCols, MaxCols);
        var ordered = widgets.OrderBy(w => w.Order).ToList();
        var occupied = new HashSet<(int Col, int HalfRow)>();
        var placements = new List<WidgetPlacement>(ordered.Count);
        int maxHalfRowEnd = 0;

        foreach (var w in ordered)
        {
            var (colSpan, halfRowSpan) = w.Size.GetGridSpan(cols);
            var (col, halfRow) = FindFirstFit(occupied, cols, colSpan, halfRowSpan);

            for (int r = halfRow; r < halfRow + halfRowSpan; r++)
                for (int c = col; c < col + colSpan; c++)
                    occupied.Add((c, r));

            double left = col * (Unit + Gap);
            double top = halfRow * (HalfRowUnit + Gap);
            double width = colSpan * Unit + (colSpan - 1) * Gap;
            double height = halfRowSpan * HalfRowUnit + (halfRowSpan - 1) * Gap;

            placements.Add(new WidgetPlacement(w, col, halfRow, colSpan, halfRowSpan, left, top, width, height));
            maxHalfRowEnd = Math.Max(maxHalfRowEnd, halfRow + halfRowSpan);
        }

        double totalHeight = maxHalfRowEnd == 0
            ? Unit
            : maxHalfRowEnd * HalfRowUnit + (maxHalfRowEnd - 1) * Gap;
        return (placements, totalHeight);
    }

    private static (int Col, int HalfRow) FindFirstFit(HashSet<(int Col, int HalfRow)> occupied, int cols, int colSpan, int halfRowSpan)
    {
        for (int halfRow = 0; halfRow < 400; halfRow++)
        {
            for (int col = 0; col <= cols - colSpan; col++)
            {
                bool fits = true;
                for (int r = halfRow; r < halfRow + halfRowSpan && fits; r++)
                {
                    for (int c = col; c < col + colSpan; c++)
                    {
                        if (occupied.Contains((c, r)))
                        {
                            fits = false;
                            break;
                        }
                    }
                }
                if (fits) return (col, halfRow);
            }
        }
        return (0, 0);
    }
}
