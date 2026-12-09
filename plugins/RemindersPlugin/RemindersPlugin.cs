using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shapes;
using MinusOne.Sdk;
using Brushes = System.Windows.Media.Brushes;
using Color = System.Windows.Media.Color;
using HorizontalAlignment = System.Windows.HorizontalAlignment;
using Orientation = System.Windows.Controls.Orientation;

namespace MinusOne.Plugin.Reminders;

public sealed class RemindersPlugin : IWidgetPlugin
{
    public string Id => "plugin.reminders";

    public (UIElement Visual, IWidgetContent Lifecycle) CreateWidget(IWidgetHostContext context)
    {
        var widget = new RemindersWidget(context);
        return (widget, widget);
    }
}

/// <summary>
/// Three-item checklist — matches design/index.html .w-remind.
/// Toggling an item writes through to the widget config immediately.
/// </summary>
internal sealed class RemindersWidget : Grid, IWidgetContent
{
    private static readonly (string Text, string When)[] Defaults =
    [
        ("整理组件尺寸规格", "今天"),
        ("对齐面板动效曲线", "16:00"),
        ("输出本期原型", "明天")
    ];

    private readonly IWidgetHostContext _context;
    private readonly List<(Border Box, Path Check, TextBlock Label, TextBlock Time, Grid Row)> _rows = new();
    private readonly StackPanel _stack;
    private readonly StackPanel _titleRow;
    private readonly TextBlock _footer;

    public RemindersWidget(IWidgetHostContext context)
    {
        _context = context;
        Margin = new Thickness(16, 15, 16, 15);

        var stack = new StackPanel();
        _stack = stack;

        var titleRow = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 0, 0, 9) };
        titleRow.Children.Add(MakeIcon(
            "M4 6h3M4 12h3M4 18h3M11 6h9M11 12h9M11 18h9", 11, "TextSecondaryBrush"));
        var title = new TextBlock
        {
            Text = "提醒事项",
            FontSize = 11,
            FontWeight = FontWeights.SemiBold,
            Margin = new Thickness(5, 0, 0, 0),
            VerticalAlignment = VerticalAlignment.Center
        };
        title.SetResourceReference(TextBlock.ForegroundProperty, "TextSecondaryBrush");
        titleRow.Children.Add(title);
        stack.Children.Add(titleRow);
        _titleRow = titleRow;

        for (int i = 0; i < Defaults.Length; i++)
        {
            stack.Children.Add(BuildRow(i, Defaults[i].Text, Defaults[i].When));
        }

        _footer = new TextBlock
        {
            Text = "0 / 3 已完成",
            FontSize = 9.5,
            Margin = new Thickness(0, 10, 0, 0),
            Visibility = Visibility.Collapsed
        };
        _footer.SetResourceReference(TextBlock.ForegroundProperty, "TextTertiaryBrush");
        stack.Children.Add(_footer);

        Children.Add(stack);
    }

    private void UpdateFooter()
    {
        int done = 0;
        for (int i = 0; i < _rows.Count; i++)
            if (_context.Config.TryGetValue($"done.{i}", out var v) && v == "1") done++;
        _footer.Text = $"{done} / {_rows.Count} 已完成";
    }

    private UIElement BuildRow(int index, string text, string when)
    {
        var check = MakeIcon("M4 12.5l5 5L20 6.5", 8, "AccentForegroundBrush", 3.4);
        check.Opacity = 0;

        var box = new Border
        {
            Width = 13,
            Height = 13,
            CornerRadius = new CornerRadius(6.5),
            BorderThickness = new Thickness(1.4),
            Child = check,
            VerticalAlignment = VerticalAlignment.Center
        };
        box.SetResourceReference(Border.BorderBrushProperty, "TextTertiaryBrush");

        var label = new TextBlock
        {
            Text = text,
            FontSize = 11.5,
            Margin = new Thickness(8, 0, 0, 0),
            VerticalAlignment = VerticalAlignment.Center,
            TextTrimming = TextTrimming.CharacterEllipsis
        };
        label.SetResourceReference(TextBlock.ForegroundProperty, "TextPrimaryBrush");

        var time = new TextBlock
        {
            Text = when,
            FontSize = 9.5,
            HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(8, 0, 0, 0)
        };
        time.SetResourceReference(TextBlock.ForegroundProperty, "TextTertiaryBrush");

        var row = new Grid { Margin = new Thickness(0, 0, 0, 8), Background = Brushes.Transparent, Cursor = Cursors.Hand };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        Grid.SetColumn(box, 0);
        Grid.SetColumn(label, 1);
        Grid.SetColumn(time, 2);
        row.Children.Add(box);
        row.Children.Add(label);
        row.Children.Add(time);

        _rows.Add((box, check, label, time, row));

        var key = $"done.{index}";
        bool done = _context.Config.TryGetValue(key, out var v) && v == "1";
        ApplyDone(index, done);

        row.MouseLeftButtonUp += (_, e) =>
        {
            e.Handled = true;
            bool next = !(_context.Config.TryGetValue(key, out var cur) && cur == "1");
            _context.Config[key] = next ? "1" : "0";
            ApplyDone(index, next);
            UpdateFooter();
            _context.SaveConfig();
        };

        return row;
    }

    private void ApplyDone(int index, bool done)
    {
        var (box, check, label, _, _) = _rows[index];

        if (done)
        {
            box.SetResourceReference(Border.BackgroundProperty, "AccentBrush");
            box.SetResourceReference(Border.BorderBrushProperty, "AccentBrush");
            check.Opacity = 1;
            label.SetResourceReference(TextBlock.ForegroundProperty, "TextTertiaryBrush");
            label.TextDecorations = TextDecorations.Strikethrough;
        }
        else
        {
            box.Background = Brushes.Transparent;
            box.SetResourceReference(Border.BorderBrushProperty, "TextTertiaryBrush");
            check.Opacity = 0;
            label.SetResourceReference(TextBlock.ForegroundProperty, "TextPrimaryBrush");
            label.TextDecorations = null;
        }
    }

    private static Path MakeIcon(string geometry, double size, string brushKey, double thickness = 2)
    {
        var path = new Path
        {
            Data = Geometry.Parse(geometry),
            StrokeThickness = thickness,
            StrokeStartLineCap = PenLineCap.Round,
            StrokeEndLineCap = PenLineCap.Round,
            StrokeLineJoin = PenLineJoin.Round,
            Stretch = Stretch.Uniform,
            Width = size,
            Height = size
        };
        path.SetResourceReference(Shape.StrokeProperty, brushKey);
        return path;
    }

    public void ApplySize(WidgetSize size)
    {
        switch (size)
        {
            case WidgetSize.Slim:
                Margin = new Thickness(13, 7, 13, 7);
                _stack.VerticalAlignment = VerticalAlignment.Center;
                _titleRow.Visibility = Visibility.Collapsed;
                _footer.Visibility = Visibility.Collapsed;
                ApplyRows(count: 1, font: 11, whenFont: 9, boxSize: 12, gap: 0, showWhen: false);
                break;

            case WidgetSize.Large:
                Margin = new Thickness(20, 18, 20, 18);
                _stack.VerticalAlignment = VerticalAlignment.Center;
                _titleRow.Visibility = Visibility.Visible;
                _titleRow.Margin = new Thickness(0, 0, 0, 16);
                ApplyRows(count: 3, font: 13.5, whenFont: 11, boxSize: 16, gap: 18, showWhen: true);
                _footer.Visibility = Visibility.Visible;
                _footer.FontSize = 11;
                _footer.Margin = new Thickness(0, 16, 0, 0);
                break;

            case WidgetSize.Medium:
                Margin = new Thickness(16, 15, 16, 15);
                _stack.VerticalAlignment = VerticalAlignment.Center;
                _titleRow.Visibility = Visibility.Visible;
                _titleRow.Margin = new Thickness(0, 0, 0, 9);
                ApplyRows(count: 3, font: 11.5, whenFont: 9.5, boxSize: 13, gap: 8, showWhen: true);
                _footer.Visibility = Visibility.Collapsed;
                break;

            default: // Small
                Margin = new Thickness(14, 13, 14, 12);
                _stack.VerticalAlignment = VerticalAlignment.Center;
                _titleRow.Visibility = Visibility.Visible;
                _footer.Visibility = Visibility.Collapsed;
                _titleRow.Margin = new Thickness(0, 0, 0, 7);
                ApplyRows(count: 2, font: 11, whenFont: 9, boxSize: 12, gap: 6, showWhen: false);
                break;
        }
    }

    private void ApplyRows(int count, double font, double whenFont, double boxSize, double gap, bool showWhen)
    {
        for (int i = 0; i < _rows.Count; i++)
        {
            var (box, _, label, time, row) = _rows[i];
            bool visible = i < count;
            row.Visibility = visible ? Visibility.Visible : Visibility.Collapsed;
            time.Visibility = showWhen ? Visibility.Visible : Visibility.Collapsed;
            row.Margin = new Thickness(0, 0, 0, i == count - 1 ? 0 : gap);
            label.FontSize = font;
            time.FontSize = whenFont;
            box.Width = boxSize;
            box.Height = boxSize;
            box.CornerRadius = new CornerRadius(boxSize / 2);
        }
    }
    public void OnActivated() { }
    public void OnDeactivated() { }
}
