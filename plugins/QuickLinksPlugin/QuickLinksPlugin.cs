using System.Diagnostics;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shapes;
using MinusOne.Sdk;

namespace MinusOne.Plugin.QuickLinks;

public sealed class QuickLinksPlugin : IWidgetPlugin
{
    public string Id => "plugin.quicklinks";

    public (UIElement Visual, IWidgetContent Lifecycle) CreateWidget(IWidgetHostContext context)
    {
        var widget = new QuickLinksWidget();
        return (widget, widget);
    }
}

/// <summary>
/// Quick launcher. Four forms:
/// Slim 148x66  : 4 icons in one row, labels hidden
/// Small 148x148: 2x2 tiles with labels
/// Medium / Large: 2x2 tiles, larger icons and labels
/// </summary>
internal sealed class QuickLinksWidget : Grid, IWidgetContent
{
    private readonly Grid _grid = new();
    private readonly Button[] _tiles = new Button[4];
    private readonly Path[] _icons = new Path[4];
    private readonly TextBlock[] _labels = new TextBlock[4];

    private const string TerminalGeometry = "M4 6.5 9.5 12 4 17.5M11.5 17.5H20";
    private const string FolderGeometry = "M3 7.5A2.5 2.5 0 0 1 5.5 5h3.2l2 2.4h7.8A2.5 2.5 0 0 1 21 9.9v7.6A2.5 2.5 0 0 1 18.5 20h-13A2.5 2.5 0 0 1 3 17.5z";
    private const string CalcGeometry = "M6 3.5h12v17H6zM9 8h6M9 12h2M13 12h2M9 16h2M13 16h2";
    private const string NoteGeometry = "M6 3.5h9.5L19 7v13.5H6zM15 3.5V7h4M9 11.5h7M9 15h5";

    public QuickLinksWidget()
    {
        Margin = new Thickness(10);
        Children.Add(_grid);

        _tiles[0] = AddTile(0, "终端", "wt.exe", Color.FromRgb(10, 132, 255), TerminalGeometry);
        _tiles[1] = AddTile(1, "文件", "explorer.exe", Color.FromRgb(48, 209, 88), FolderGeometry);
        _tiles[2] = AddTile(2, "计算器", "calc.exe", Color.FromRgb(255, 159, 10), CalcGeometry);
        _tiles[3] = AddTile(3, "记事本", "notepad.exe", Color.FromRgb(191, 90, 242), NoteGeometry);

        Relayout(slim: false, icon: 18, label: 10.5, radius: 14);
    }

    private Button AddTile(int index, string label, string exe, Color accent, string geometry)
    {

        var icon = new Path
        {
            Data = Geometry.Parse(geometry),
            StrokeThickness = 1.9,
            StrokeStartLineCap = PenLineCap.Round,
            StrokeEndLineCap = PenLineCap.Round,
            StrokeLineJoin = PenLineJoin.Round,
            Stretch = Stretch.Uniform,
            Width = 18,
            Height = 18,
            HorizontalAlignment = HorizontalAlignment.Center,
            Stroke = new SolidColorBrush(accent),
            Fill = Brushes.Transparent
        };
        _icons[index] = icon;

        var caption = new TextBlock
        {
            Text = label,
            FontSize = 10.5,
            Margin = new Thickness(0, 3, 0, 0),
            HorizontalAlignment = HorizontalAlignment.Center,
            TextTrimming = TextTrimming.CharacterEllipsis
        };
        _labels[index] = caption;

        var content = new StackPanel
        {
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center,
            Children = { icon, caption }
        };

        var btn = new Button
        {
            Margin = new Thickness(4),
            Cursor = Cursors.Hand,
            BorderThickness = new Thickness(0),
            Background = new SolidColorBrush(Color.FromArgb(38, accent.R, accent.G, accent.B)),
            ToolTip = $"打开 {label}",
            Content = content
        };
        btn.SetResourceReference(Control.ForegroundProperty, "TextPrimaryBrush");

        var template = new ControlTemplate(typeof(Button));
        var borderFactory = new FrameworkElementFactory(typeof(Border));
        borderFactory.SetValue(Border.CornerRadiusProperty, new CornerRadius(14));
        borderFactory.SetBinding(Border.BackgroundProperty,
            new System.Windows.Data.Binding("Background") { RelativeSource = System.Windows.Data.RelativeSource.TemplatedParent });
        var presenter = new FrameworkElementFactory(typeof(ContentPresenter));
        presenter.SetValue(HorizontalAlignmentProperty, HorizontalAlignment.Center);
        presenter.SetValue(VerticalAlignmentProperty, VerticalAlignment.Center);
        borderFactory.AppendChild(presenter);
        template.VisualTree = borderFactory;
        btn.Template = template;

        btn.Click += (_, _) =>
        {
            try
            {
                Process.Start(new ProcessStartInfo(exe) { UseShellExecute = true });
            }
            catch
            {
                // Ignore if executable is unavailable
            }
        };

        return btn;
    }

    public void ApplySize(WidgetSize size)
    {
        switch (size)
        {
            case WidgetSize.Slim:
                Margin = new Thickness(8);
                Relayout(slim: true, icon: 18, label: 10, radius: 10);
                break;

            case WidgetSize.Large:
                Margin = new Thickness(14);
                Relayout(slim: false, icon: 28, label: 12, radius: 18);
                break;

            case WidgetSize.Medium:
                Margin = new Thickness(12);
                Relayout(slim: false, icon: 21, label: 11, radius: 15);
                break;

            default: // Small
                Margin = new Thickness(10);
                Relayout(slim: false, icon: 18, label: 10.5, radius: 14);
                break;
        }
    }

    private void Relayout(bool slim, double icon, double label, double radius)
    {
        _grid.Children.Clear();
        _grid.RowDefinitions.Clear();
        _grid.ColumnDefinitions.Clear();

        if (slim)
        {
            _grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            for (int i = 0; i < 4; i++)
                _grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            for (int i = 0; i < 4; i++)
            {
                Grid.SetRow(_tiles[i], 0);
                Grid.SetColumn(_tiles[i], i);
                _tiles[i].Margin = new Thickness(2);
                _labels[i].Visibility = Visibility.Collapsed;
                _grid.Children.Add(_tiles[i]);
            }
        }
        else
        {
            _grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            _grid.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
            _grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            _grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            for (int i = 0; i < 4; i++)
            {
                Grid.SetRow(_tiles[i], i / 2);
                Grid.SetColumn(_tiles[i], i % 2);
                _tiles[i].Margin = new Thickness(4);
                _labels[i].Visibility = Visibility.Visible;
                _grid.Children.Add(_tiles[i]);
            }
        }

        for (int i = 0; i < 4; i++)
        {
            _icons[i].Width = icon;
            _icons[i].Height = icon;
            _labels[i].FontSize = label;
            // Corner radius lives in the template; recreate it on size change.
            var t = new ControlTemplate(typeof(Button));
            var border = new FrameworkElementFactory(typeof(Border));
            border.SetValue(Border.CornerRadiusProperty, new CornerRadius(radius));
            border.SetBinding(Border.BackgroundProperty,
                new System.Windows.Data.Binding("Background") { RelativeSource = System.Windows.Data.RelativeSource.TemplatedParent });
            var presenter = new FrameworkElementFactory(typeof(ContentPresenter));
            presenter.SetValue(HorizontalAlignmentProperty, HorizontalAlignment.Center);
            presenter.SetValue(VerticalAlignmentProperty, VerticalAlignment.Center);
            border.AppendChild(presenter);
            t.VisualTree = border;
            _tiles[i].Template = t;
        }
    }

    public void OnActivated() { }
    public void OnDeactivated() { }
}
