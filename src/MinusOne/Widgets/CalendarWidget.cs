using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Shapes;
using MinusOne.Models;
using Brushes = System.Windows.Media.Brushes;
using Color = System.Windows.Media.Color;
using HorizontalAlignment = System.Windows.HorizontalAlignment;
using Orientation = System.Windows.Controls.Orientation;

namespace MinusOne.Widgets;

/// <summary>
/// Compact monthly calendar. Four forms:
/// Slim 148x66  : "12月8日 · 周二" single line
/// Small 148x148: 13.5px date rows
/// Medium 312x148: 16px date rows (wide)
/// Large 312x312: 40px date rows, 13px numerals, bigger today pill
/// </summary>
public sealed class CalendarWidget : Grid, IWidgetContent
{
    private readonly TextBlock _monthText;
    private readonly TextBlock _yearText;
    private readonly TextBlock _weekdayText;
    private readonly Grid _daysGrid;
    private readonly Grid _full;
    private readonly Grid _slim;
    private readonly TextBlock _slimDate;
    private readonly TextBlock _slimWeek;
    private readonly List<RowDefinition> _dateRows = new();
    private DateOnly _renderedDate;

    private static readonly string[] WeekHeaders = ["一", "二", "三", "四", "五", "六", "日"];
    private static readonly string[] WeekNames = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

    public CalendarWidget()
    {
        Margin = new Thickness(12, 13, 12, 13);

        // ---------------- full form ----------------
        _full = new Grid();
        _full.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        _full.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });

        var headerGrid = new Grid { Margin = new Thickness(2, 0, 2, 5) };
        var monthRow = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Bottom };

        _monthText = new TextBlock { FontSize = 12.5, FontWeight = FontWeights.SemiBold };
        _monthText.SetResourceReference(TextBlock.ForegroundProperty, "TextPrimaryBrush");

        _yearText = new TextBlock
        {
            FontSize = 10.5,
            Margin = new Thickness(4, 0, 0, 1),
            VerticalAlignment = VerticalAlignment.Bottom
        };
        _yearText.SetResourceReference(TextBlock.ForegroundProperty, "TextSecondaryBrush");

        monthRow.Children.Add(_monthText);
        monthRow.Children.Add(_yearText);

        _weekdayText = new TextBlock
        {
            FontSize = 10,
            HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Bottom
        };
        _weekdayText.SetResourceReference(TextBlock.ForegroundProperty, "TextTertiaryBrush");

        headerGrid.Children.Add(monthRow);
        headerGrid.Children.Add(_weekdayText);
        Grid.SetRow(headerGrid, 0);
        _full.Children.Add(headerGrid);

        _daysGrid = new Grid();
        for (int c = 0; c < 7; c++)
            _daysGrid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

        _daysGrid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        for (int r = 1; r < 7; r++)
        {
            var row = new RowDefinition { Height = new GridLength(13.5) };
            _dateRows.Add(row);
            _daysGrid.RowDefinitions.Add(row);
        }
        _daysGrid.VerticalAlignment = VerticalAlignment.Top;

        Grid.SetRow(_daysGrid, 1);
        _full.Children.Add(_daysGrid);

        // ---------------- slim form ----------------
        _slim = new Grid
        {
            Visibility = Visibility.Collapsed,
            VerticalAlignment = VerticalAlignment.Center
        };
        _slim.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        _slim.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        _slimDate = new TextBlock
        {
            FontSize = 13,
            FontWeight = FontWeights.SemiBold,
            VerticalAlignment = VerticalAlignment.Center,
            TextTrimming = TextTrimming.CharacterEllipsis
        };
        _slimDate.SetResourceReference(TextBlock.ForegroundProperty, "TextPrimaryBrush");

        _slimWeek = new TextBlock
        {
            FontSize = 10,
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(6, 0, 0, 0)
        };
        _slimWeek.SetResourceReference(TextBlock.ForegroundProperty, "TextTertiaryBrush");

        Grid.SetColumn(_slimDate, 0);
        Grid.SetColumn(_slimWeek, 1);
        _slim.Children.Add(_slimDate);
        _slim.Children.Add(_slimWeek);

        var root = new Grid();
        root.Children.Add(_full);
        root.Children.Add(_slim);
        Children.Add(root);

        RenderCalendar(DateOnly.FromDateTime(DateTime.Today));
    }

    private double _cellHeight = 13.5;
    private double _cellFont = 9.5;
    private double _pill = 13.5;
    private double _headerFont = 8.5;

    private void RenderCalendar(DateOnly today)
    {
        _renderedDate = today;
        _monthText.Text = $"{today.Month}月";
        _yearText.Text = today.Year.ToString();
        _weekdayText.Text = WeekNames[(int)today.DayOfWeek];
        _slimDate.Text = $"{today.Month}月{today.Day}日";
        _slimWeek.Text = WeekNames[(int)today.DayOfWeek];
        _daysGrid.Children.Clear();

        for (int c = 0; c < 7; c++)
        {
            var hdr = new TextBlock
            {
                Text = WeekHeaders[c],
                FontSize = _headerFont,
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center,
                Margin = new Thickness(0, 0, 0, 3)
            };
            hdr.SetResourceReference(TextBlock.ForegroundProperty, "TextTertiaryBrush");
            Grid.SetRow(hdr, 0);
            Grid.SetColumn(hdr, c);
            _daysGrid.Children.Add(hdr);
        }

        var firstOfMonth = new DateOnly(today.Year, today.Month, 1);
        int offset = ((int)firstOfMonth.DayOfWeek + 6) % 7; // Monday = 0
        var startDate = firstOfMonth.AddDays(-offset);

        for (int cell = 0; cell < 42; cell++)
        {
            var d = startDate.AddDays(cell);
            int row = 1 + cell / 7;
            int col = cell % 7;
            bool isToday = d == today;
            bool isCurrentMonth = d.Month == today.Month;
            bool hasEvent = isCurrentMonth && Array.IndexOf(EventDays, d.Day) >= 0;

            var cellHost = new Grid();

            if (isToday)
            {
                cellHost.Children.Add(new Border
                {
                    Width = _pill,
                    Height = _pill,
                    CornerRadius = new CornerRadius(_pill / 2),
                    Background = new SolidColorBrush(Color.FromRgb(255, 69, 58)),
                    HorizontalAlignment = HorizontalAlignment.Center,
                    VerticalAlignment = VerticalAlignment.Center,
                    Child = new TextBlock
                    {
                        Text = d.Day.ToString(),
                        FontSize = _cellFont,
                        FontWeight = FontWeights.SemiBold,
                        Foreground = Brushes.White,
                        HorizontalAlignment = HorizontalAlignment.Center,
                        VerticalAlignment = VerticalAlignment.Center
                    }
                });
            }
            else
            {
                var tb = new TextBlock
                {
                    Text = d.Day.ToString(),
                    FontSize = _cellFont,
                    HorizontalAlignment = HorizontalAlignment.Center,
                    VerticalAlignment = VerticalAlignment.Center
                };
                tb.SetResourceReference(TextBlock.ForegroundProperty,
                    isCurrentMonth ? "TextSecondaryBrush" : "TextTertiaryBrush");
                cellHost.Children.Add(tb);
            }

            if (hasEvent && !isToday && _cellHeight >= 12)
            {
                var dot = new Border
                {
                    Width = 3,
                    Height = 3,
                    CornerRadius = new CornerRadius(1.5),
                    VerticalAlignment = VerticalAlignment.Bottom,
                    HorizontalAlignment = HorizontalAlignment.Center,
                    Margin = new Thickness(0, 0, 0, _cellHeight >= 22 ? 6 : 1.5)
                };
                dot.SetResourceReference(Border.BackgroundProperty, "AccentBrush");
                cellHost.Children.Add(dot);
            }

            Grid.SetRow(cellHost, row);
            Grid.SetColumn(cellHost, col);
            _daysGrid.Children.Add(cellHost);
        }
    }

    /// <summary>Days that show the small schedule dot (visual parity with the design mock).</summary>
    private static readonly int[] EventDays = [3, 9, 15, 22, 28];

    public void ApplySize(WidgetSize size)
    {
        bool slim = size == WidgetSize.Slim;
        _full.Visibility = slim ? Visibility.Collapsed : Visibility.Visible;
        _slim.Visibility = slim ? Visibility.Visible : Visibility.Collapsed;

        if (slim)
        {
            Margin = new Thickness(14, 6, 14, 6);
            _slimDate.FontSize = 13;
            _slimWeek.FontSize = 10;
            return;
        }

        switch (size)
        {
            case WidgetSize.Large:
                Margin = new Thickness(18, 16, 18, 16);
                _cellHeight = 38;
                _cellFont = 13;
                _pill = 26;
                _headerFont = 11;
                _monthText.FontSize = 16;
                _yearText.FontSize = 12;
                _weekdayText.FontSize = 12;
                break;

            case WidgetSize.Medium:
                Margin = new Thickness(14, 12, 14, 10);
                _cellHeight = 14;
                _cellFont = 9.6;
                _pill = 15;
                _headerFont = 9;
                _monthText.FontSize = 13;
                _yearText.FontSize = 11;
                _weekdayText.FontSize = 10.5;
                break;

            default: // Small
                Margin = new Thickness(12, 13, 12, 13);
                _cellHeight = 13.5;
                _cellFont = 9.5;
                _pill = 13.5;
                _headerFont = 8.5;
                _monthText.FontSize = 12.5;
                _yearText.FontSize = 10.5;
                _weekdayText.FontSize = 10;
                break;
        }

        foreach (var row in _dateRows) row.Height = new GridLength(_cellHeight);
        RenderCalendar(DateOnly.FromDateTime(DateTime.Today));
    }

    public void OnActivated()
    {
        var today = DateOnly.FromDateTime(DateTime.Today);
        if (today != _renderedDate) RenderCalendar(today);
    }

    public void OnDeactivated() { }
}
