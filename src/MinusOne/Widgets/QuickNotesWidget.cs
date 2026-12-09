using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using MinusOne.Models;
using MinusOne.UI;
using Brushes = System.Windows.Media.Brushes;
using HorizontalAlignment = System.Windows.HorizontalAlignment;
using Orientation = System.Windows.Controls.Orientation;
using TextBox = System.Windows.Controls.TextBox;

namespace MinusOne.Widgets;

/// <summary>
/// Sticky-note widget. Four forms:
/// Slim 148x66  : title + one trimmed preview line
/// Small 148x148: title + trimmed multi-line preview (read-only)
/// Medium 312x148 / Large 312x312: editable editor + footer
/// </summary>
public sealed class QuickNotesWidget : Border, IWidgetContent
{
    private readonly TextBox _editor;
    private readonly TextBlock _preview;
    private readonly TextBlock _foot;
    private readonly Grid _layout;
    private static readonly CultureInfo ZhCulture = new("zh-CN");

    public QuickNotesWidget(WidgetInstance instance, Action onChanged)
    {
        CornerRadius = new CornerRadius(21);
        SetResourceReference(BackgroundProperty, "NoteBackgroundBrush");

        _layout = new Grid { Margin = new Thickness(16, 15, 16, 14) };
        _layout.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        _layout.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        _layout.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

        var titleRow = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            Margin = new Thickness(0, 0, 0, 8)
        };
        titleRow.Children.Add(Icons.Create(Icons.Note, 11, "NoteAccentBrush", 2.1));
        var title = new TextBlock
        {
            Text = "备忘录",
            FontSize = 11,
            FontWeight = FontWeights.SemiBold,
            Margin = new Thickness(5, 0, 0, 0),
            VerticalAlignment = VerticalAlignment.Center
        };
        title.SetResourceReference(TextBlock.ForegroundProperty, "NoteAccentBrush");
        titleRow.Children.Add(title);
        Grid.SetRow(titleRow, 0);
        _layout.Children.Add(titleRow);

        instance.Config.TryGetValue("text", out var initialText);
        var text = string.IsNullOrEmpty(initialText)
            ? "把鼠标移到屏幕最右侧滑出\n拖动左边缘可按列吸附"
            : initialText;

        _editor = new TextBox
        {
            Text = text,
            AcceptsReturn = true,
            TextWrapping = TextWrapping.Wrap,
            Background = Brushes.Transparent,
            BorderThickness = new Thickness(0),
            FontSize = 11.5,
            Padding = new Thickness(0),
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto
        };
        _editor.SetResourceReference(TextBox.ForegroundProperty, "TextSecondaryBrush");
        _editor.SetResourceReference(TextBox.CaretBrushProperty, "AccentBrush");
        Grid.SetRow(_editor, 1);
        _layout.Children.Add(_editor);

        // Read-only preview for Slim / Small: a TextBox cannot ellipsize safely, it just clips.
        _preview = new TextBlock
        {
            Text = text,
            TextWrapping = TextWrapping.Wrap,
            TextTrimming = TextTrimming.CharacterEllipsis,
            FontSize = 11.5,
            Visibility = Visibility.Collapsed
        };
        _preview.SetResourceReference(TextBlock.ForegroundProperty, "TextSecondaryBrush");
        Grid.SetRow(_preview, 1);
        _layout.Children.Add(_preview);

        _foot = new TextBlock
        {
            Text = "今天 " + DateTime.Now.ToString("HH:mm", ZhCulture),
            FontSize = 9.5,
            Margin = new Thickness(0, 4, 0, 0)
        };
        _foot.SetResourceReference(TextBlock.ForegroundProperty, "TextTertiaryBrush");
        Grid.SetRow(_foot, 2);
        _layout.Children.Add(_foot);

        _editor.TextChanged += (_, _) => _preview.Text = _editor.Text;

        _editor.LostFocus += (_, _) =>
        {
            instance.Config["text"] = _editor.Text;
            _foot.Text = "今天 " + DateTime.Now.ToString("HH:mm", ZhCulture);
            onChanged();
        };

        Child = _layout;
    }

    public void ApplySize(WidgetSize size)
    {
        bool readOnlyPreview = size is WidgetSize.Slim or WidgetSize.Small;

        _editor.Visibility = readOnlyPreview ? Visibility.Collapsed : Visibility.Visible;
        _preview.Visibility = readOnlyPreview ? Visibility.Visible : Visibility.Collapsed;

        switch (size)
        {
            case WidgetSize.Slim:
                _layout.Margin = new Thickness(14, 8, 14, 8);
                _preview.FontSize = 11;
                _preview.MaxHeight = 34;
                _foot.Visibility = Visibility.Collapsed;
                break;

            case WidgetSize.Small:
                _layout.Margin = new Thickness(14, 13, 14, 12);
                _preview.FontSize = 11;
                _preview.MaxHeight = 74;
                _foot.Visibility = Visibility.Collapsed;
                break;

            case WidgetSize.Large:
                _layout.Margin = new Thickness(20, 18, 20, 16);
                _editor.FontSize = 13;
                _preview.FontSize = 13;
                _foot.FontSize = 10.5;
                _foot.Visibility = Visibility.Visible;
                break;

            default: // Medium
                _layout.Margin = new Thickness(16, 15, 16, 14);
                _editor.FontSize = 11.5;
                _preview.FontSize = 11.5;
                _foot.FontSize = 9.5;
                _foot.Visibility = Visibility.Visible;
                break;
        }
    }

    public void OnActivated() { }
    public void OnDeactivated() { }
}
