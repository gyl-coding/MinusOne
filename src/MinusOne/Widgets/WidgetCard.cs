using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Animation;
using MinusOne.Models;
using Brushes = System.Windows.Media.Brushes;
using Button = System.Windows.Controls.Button;
using Color = System.Windows.Media.Color;
using Cursors = System.Windows.Input.Cursors;
using HorizontalAlignment = System.Windows.HorizontalAlignment;
using MouseEventArgs = System.Windows.Input.MouseEventArgs;
using Orientation = System.Windows.Controls.Orientation;
using Panel = System.Windows.Controls.Panel;
using Point = System.Windows.Point;

namespace MinusOne.Widgets;

/// <summary>
/// Liquid Glass widget card shell (22px radius; 26px capsule radius in Slim mode; 1.1px specular rim).
/// - Normal mode: completely clean (zero hover chrome).
/// - Edit mode: hover slides down [细][小][中][大] + [×] pill, and pressing + dragging anywhere
///   on the card reorders with live squeeze-away reflow.
/// </summary>
public sealed class WidgetCard : Border
{
    public WidgetInstance Instance { get; }
    public IWidgetContent WidgetContent { get; }

    private readonly UIElement _contentElement;
    private readonly Border _editToolsPill;
    private readonly TranslateTransform _editPillTranslate;
    private readonly Dictionary<WidgetSize, (Button Btn, Border Glyph)> _sizeButtons = new();
    private readonly ScaleTransform _dragScale = new(1.0, 1.0);

    private bool _isEditMode;
    private bool _isPointerDown;
    private bool _isDragging;
    private Point _dragStartOnParent;
    private double _cardStartLeft;
    private double _cardStartTop;

    public event Action<WidgetInstance, WidgetSize>? SizeSelected;
    public event Action<WidgetInstance>? RemoveRequested;
    public event Action<WidgetCard>? DragStarted;
    public event Action<WidgetCard, double, double>? DragMoved;
    public event Action<WidgetCard>? DragEnded;

    public WidgetCard(WidgetInstance instance, UIElement contentElement, IWidgetContent widgetContent, bool useCustomBackground = false)
    {
        Instance = instance;
        _contentElement = contentElement;
        WidgetContent = widgetContent;

        BorderThickness = new Thickness(1.1);
        ClipToBounds = true;
        RenderTransformOrigin = new Point(0.5, 0.5);
        RenderTransform = _dragScale;

        if (!useCustomBackground)
        {
            SetResourceReference(BackgroundProperty, "WidgetBackgroundBrush");
            SetResourceReference(BorderBrushProperty, "WidgetBorderBrush");
        }
        else
        {
            BorderBrush = new LinearGradientBrush(
                Color.FromArgb(145, 255, 255, 255),
                Color.FromArgb(45, 255, 255, 255),
                45);
        }

        var rootGrid = new Grid();
        rootGrid.Children.Add(contentElement);

        // Edit-mode top-right size selector pill ([细][小][中][大] + [×], slides down on hover)
        _editPillTranslate = new TranslateTransform(0, -4);
        _editToolsPill = new Border
        {
            HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Top,
            Margin = new Thickness(0, 6, 6, 0),
            Padding = new Thickness(3, 2, 3, 2),
            CornerRadius = new CornerRadius(9),
            Background = new SolidColorBrush(Color.FromArgb(185, 20, 20, 28)),
            BorderBrush = new SolidColorBrush(Color.FromArgb(58, 255, 255, 255)),
            BorderThickness = new Thickness(0.8),
            Opacity = 0,
            IsHitTestVisible = false,
            RenderTransform = _editPillTranslate
        };

        var toolsRow = new StackPanel { Orientation = Orientation.Horizontal, VerticalAlignment = VerticalAlignment.Center };
        toolsRow.Children.Add(CreateSizeButton(WidgetSize.Slim, 11, 4, 2.0, "细 (横向胶囊)"));
        toolsRow.Children.Add(CreateSizeButton(WidgetSize.Small, 6, 6, 1.5, "小 (1×1)"));
        toolsRow.Children.Add(CreateSizeButton(WidgetSize.Medium, 10, 6, 1.5, "中 (2×1)"));
        toolsRow.Children.Add(CreateSizeButton(WidgetSize.Large, 10, 10, 1.5, "大 (2×2)"));

        toolsRow.Children.Add(new Border
        {
            Width = 1,
            Height = 12,
            Margin = new Thickness(3, 0, 3, 0),
            Background = new SolidColorBrush(Color.FromArgb(65, 255, 255, 255))
        });

        toolsRow.Children.Add(CreateIconButton("×", "移除组件", 20, 18, 12, () => RemoveRequested?.Invoke(Instance)));

        _editToolsPill.Child = toolsRow;
        rootGrid.Children.Add(_editToolsPill);

        Child = rootGrid;

        MouseEnter += (_, _) =>
        {
            if (_isEditMode) AnimatePill(_editToolsPill, _editPillTranslate, true);
        };
        MouseLeave += (_, _) =>
        {
            if (!_isDragging) AnimatePill(_editToolsPill, _editPillTranslate, false);
        };

        PreviewMouseLeftButtonDown += OnCardMouseDown;
        PreviewMouseMove += OnCardMouseMove;
        PreviewMouseLeftButtonUp += OnCardMouseUp;
        LostMouseCapture += (_, _) => EndDragIfActive();

        UpdateActiveSizeHighlight();
    }

    public void SetEditMode(bool isEditMode)
    {
        _isEditMode = isEditMode;
        Cursor = isEditMode ? Cursors.SizeAll : Cursors.Arrow;
        _contentElement.IsHitTestVisible = !isEditMode;

        AnimatePill(_editToolsPill, _editPillTranslate, isEditMode && IsMouseOver);
    }

    public void UpdateActiveSizeHighlight()
    {
        // Capsule corner radius for Slim mode, rounded card radius for Small/Medium/Large
        CornerRadius = Instance.Size == WidgetSize.Slim ? new CornerRadius(26) : new CornerRadius(22);

        foreach (var (size, (btn, glyph)) in _sizeButtons)
        {
            bool active = Instance.Size == size;
            btn.Background = active
                ? new SolidColorBrush(Color.FromArgb(235, 255, 255, 255))
                : Brushes.Transparent;
            glyph.BorderBrush = active
                ? new SolidColorBrush(Color.FromRgb(27, 27, 31))
                : new SolidColorBrush(Color.FromArgb(220, 255, 255, 255));
        }
    }

    private static void AnimatePill(Border pill, TranslateTransform translate, bool show)
    {
        pill.IsHitTestVisible = show;
        var dur = TimeSpan.FromMilliseconds(160);
        var ease = new CubicEase { EasingMode = EasingMode.EaseOut };

        pill.BeginAnimation(OpacityProperty, new DoubleAnimation(show ? 1.0 : 0.0, dur) { EasingFunction = ease });
        translate.BeginAnimation(TranslateTransform.YProperty, new DoubleAnimation(show ? 0.0 : -4.0, dur) { EasingFunction = ease });
    }

    private Button CreateSizeButton(WidgetSize size, double glyphW, double glyphH, double glyphRadius, string tooltip)
    {
        var glyph = new Border
        {
            Width = glyphW,
            Height = glyphH,
            CornerRadius = new CornerRadius(glyphRadius),
            BorderThickness = new Thickness(1.4),
            BorderBrush = Brushes.White
        };

        var btn = new Button
        {
            Width = 20,
            Height = 18,
            Margin = new Thickness(1, 0, 1, 0),
            ToolTip = tooltip,
            Cursor = Cursors.Hand,
            Background = Brushes.Transparent,
            BorderThickness = new Thickness(0),
            Content = glyph
        };
        ApplyRoundedButtonTemplate(btn, 6);

        btn.Click += (_, e) =>
        {
            e.Handled = true;
            if (Instance.Size != size)
            {
                SizeSelected?.Invoke(Instance, size);
                UpdateActiveSizeHighlight();
            }
        };

        _sizeButtons[size] = (btn, glyph);
        return btn;
    }

    private static Button CreateIconButton(string text, string tooltip, double w, double h, double fontSize, Action onClick)
    {
        var btn = new Button
        {
            Content = text,
            ToolTip = tooltip,
            Width = w,
            Height = h,
            FontSize = fontSize,
            Foreground = Brushes.White,
            Background = Brushes.Transparent,
            BorderThickness = new Thickness(0),
            Cursor = Cursors.Hand,
            Padding = new Thickness(0)
        };
        ApplyRoundedButtonTemplate(btn, 6);
        btn.Click += (_, e) =>
        {
            e.Handled = true;
            onClick();
        };
        return btn;
    }

    private static void ApplyRoundedButtonTemplate(Button btn, double cornerRadius)
    {
        var template = new ControlTemplate(typeof(Button));
        var borderFactory = new FrameworkElementFactory(typeof(Border));
        borderFactory.SetValue(CornerRadiusProperty, new CornerRadius(cornerRadius));
        borderFactory.SetBinding(BackgroundProperty, new System.Windows.Data.Binding("Background")
        {
            RelativeSource = System.Windows.Data.RelativeSource.TemplatedParent
        });
        var presenter = new FrameworkElementFactory(typeof(ContentPresenter));
        presenter.SetValue(HorizontalAlignmentProperty, HorizontalAlignment.Center);
        presenter.SetValue(VerticalAlignmentProperty, VerticalAlignment.Center);
        borderFactory.AppendChild(presenter);
        template.VisualTree = borderFactory;
        btn.Template = template;
    }

    private static bool IsClickInsideElement(DependencyObject? source, DependencyObject container)
    {
        while (source is not null)
        {
            if (ReferenceEquals(source, container)) return true;
            source = VisualTreeHelper.GetParent(source);
        }
        return false;
    }

    private void OnCardMouseDown(object sender, MouseButtonEventArgs e)
    {
        if (!_isEditMode) return;
        if (IsClickInsideElement(e.OriginalSource as DependencyObject, _editToolsPill)) return;
        if (Parent is not Canvas canvas) return;

        _isPointerDown = true;
        _isDragging = false;
        _dragStartOnParent = e.GetPosition(canvas);
        _cardStartLeft = Canvas.GetLeft(this);
        _cardStartTop = Canvas.GetTop(this);
        if (double.IsNaN(_cardStartLeft)) _cardStartLeft = 0;
        if (double.IsNaN(_cardStartTop)) _cardStartTop = 0;

        CaptureMouse();
        e.Handled = true;
    }

    private void OnCardMouseMove(object sender, MouseEventArgs e)
    {
        if (!_isPointerDown || Parent is not Canvas canvas) return;

        var pos = e.GetPosition(canvas);
        double dx = pos.X - _dragStartOnParent.X;
        double dy = pos.Y - _dragStartOnParent.Y;

        if (!_isDragging)
        {
            if (Math.Abs(dx) < 5 && Math.Abs(dy) < 5) return;
            _isDragging = true;
            Panel.SetZIndex(this, 99);
            Opacity = 0.92;
            _dragScale.ScaleX = 1.03;
            _dragScale.ScaleY = 1.03;
            AnimatePill(_editToolsPill, _editPillTranslate, false);
            DragStarted?.Invoke(this);
        }

        double newLeft = _cardStartLeft + dx;
        double newTop = _cardStartTop + dy;
        BeginAnimation(Canvas.LeftProperty, null);
        BeginAnimation(Canvas.TopProperty, null);
        Canvas.SetLeft(this, newLeft);
        Canvas.SetTop(this, newTop);

        DragMoved?.Invoke(this, newLeft + ActualWidth / 2.0, newTop + ActualHeight / 2.0);
        e.Handled = true;
    }

    private void OnCardMouseUp(object sender, MouseButtonEventArgs e)
    {
        if (!_isPointerDown) return;
        EndDragIfActive();
        e.Handled = true;
    }

    private void EndDragIfActive()
    {
        bool wasDragging = _isDragging;
        _isPointerDown = false;
        _isDragging = false;
        if (IsMouseCaptured) ReleaseMouseCapture();

        if (wasDragging)
        {
            Panel.SetZIndex(this, 0);
            Opacity = 1.0;
            _dragScale.ScaleX = 1.0;
            _dragScale.ScaleY = 1.0;
            DragEnded?.Invoke(this);
        }
    }
}
