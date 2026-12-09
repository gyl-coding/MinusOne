using System.Globalization;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Threading;
using MinusOne.Models;

namespace MinusOne.Widgets;

/// <summary>
/// Clock widget — four forms:
/// Slim 148x66  : compact stack (26px time + 10.5px date)
/// Small 148x148: 40px time + date + weekday/year
/// Medium 312x148 / Large 312x312: larger time, vertically centred
/// </summary>
public sealed class ClockWidget : Grid, IWidgetContent
{
    private readonly TextBlock _timeText;
    private readonly TextBlock _dateText;
    private readonly TextBlock _subText;
    private readonly StackPanel _stack;
    private readonly DispatcherTimer _timer;
    private static readonly CultureInfo ZhCulture = new("zh-CN");

    public ClockWidget()
    {
        Margin = new Thickness(17, 16, 17, 16);

        _stack = new StackPanel { VerticalAlignment = VerticalAlignment.Center };

        _timeText = new TextBlock
        {
            FontSize = 40,
            FontWeight = FontWeights.SemiBold,
            LineHeight = 42,
            LineStackingStrategy = LineStackingStrategy.BlockLineHeight
        };
        _timeText.SetResourceReference(TextBlock.ForegroundProperty, "TextPrimaryBrush");

        _dateText = new TextBlock
        {
            FontSize = 12.5,
            Margin = new Thickness(0, 9, 0, 0),
            TextTrimming = TextTrimming.CharacterEllipsis
        };
        _dateText.SetResourceReference(TextBlock.ForegroundProperty, "TextSecondaryBrush");

        _subText = new TextBlock
        {
            FontSize = 11,
            Margin = new Thickness(0, 3, 0, 0),
            TextTrimming = TextTrimming.CharacterEllipsis
        };
        _subText.SetResourceReference(TextBlock.ForegroundProperty, "TextTertiaryBrush");

        _stack.Children.Add(_timeText);
        _stack.Children.Add(_dateText);
        _stack.Children.Add(_subText);
        Children.Add(_stack);

        _timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
        _timer.Tick += (_, _) => UpdateClock();
        UpdateClock();
    }

    private void UpdateClock()
    {
        var now = DateTime.Now;
        _timeText.Text = now.ToString("HH:mm");
        _dateText.Text = now.ToString("M月d日", ZhCulture);
        _subText.Text = $"{now.ToString("dddd", ZhCulture)} · {now.Year}";
    }

    public void ApplySize(WidgetSize size)
    {
        switch (size)
        {
            case WidgetSize.Slim:
                Margin = new Thickness(14, 6, 14, 6);
                _timeText.FontSize = 26;
                _timeText.LineHeight = 28;
                _dateText.FontSize = 10.5;
                _dateText.Margin = new Thickness(0, 2, 0, 0);
                _subText.Visibility = Visibility.Collapsed;
                _stack.VerticalAlignment = VerticalAlignment.Center;
                break;

            case WidgetSize.Large:
                Margin = new Thickness(24);
                _timeText.FontSize = 70;
                _timeText.LineHeight = 74;
                _dateText.FontSize = 15;
                _dateText.Margin = new Thickness(0, 14, 0, 0);
                _subText.FontSize = 12;
                _subText.Visibility = Visibility.Visible;
                _stack.VerticalAlignment = VerticalAlignment.Center;
                break;

            case WidgetSize.Medium:
                Margin = new Thickness(20, 16, 20, 16);
                _timeText.FontSize = 46;
                _timeText.LineHeight = 48;
                _dateText.FontSize = 13;
                _dateText.Margin = new Thickness(0, 8, 0, 0);
                _subText.FontSize = 11;
                _subText.Visibility = Visibility.Visible;
                _stack.VerticalAlignment = VerticalAlignment.Center;
                break;

            default: // Small
                Margin = new Thickness(17, 16, 17, 16);
                _timeText.FontSize = 40;
                _timeText.LineHeight = 42;
                _dateText.FontSize = 12.5;
                _dateText.Margin = new Thickness(0, 9, 0, 0);
                _subText.FontSize = 11;
                _subText.Visibility = Visibility.Visible;
                _stack.VerticalAlignment = VerticalAlignment.Center;
                break;
        }
    }

    public void OnActivated()
    {
        UpdateClock();
        _timer.Start();
    }

    public void OnDeactivated() => _timer.Stop();
}
