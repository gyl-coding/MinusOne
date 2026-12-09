using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using MinusOne.Services;
using Brushes = System.Windows.Media.Brushes;
using Button = System.Windows.Controls.Button;
using Color = System.Windows.Media.Color;
using Cursors = System.Windows.Input.Cursors;
using HorizontalAlignment = System.Windows.HorizontalAlignment;
using Orientation = System.Windows.Controls.Orientation;
using TextBox = System.Windows.Controls.TextBox;

namespace MinusOne.Windows;

/// <summary>
/// 微信扫码购买 + 离线激活码窗口。
/// 激活码为 128 字符的 ECDSA 签名令牌，粘贴时会自动剔除分隔符与空白。
/// </summary>
public sealed class ActivationDialog : Window
{
    private readonly ILicenseService _licenseService;
    private readonly TextBox _codeInput;
    private readonly TextBlock _statusLabel;

    public ActivationDialog(ILicenseService licenseService)
    {
        _licenseService = licenseService;
        Title = "激活 MinusOne Pro";
        Width = 460;
        Height = 520;
        WindowStartupLocation = WindowStartupLocation.CenterScreen;
        ResizeMode = ResizeMode.NoResize;
        Background = new SolidColorBrush(Color.FromRgb(26, 26, 32));
        Foreground = Brushes.White;

        var root = new StackPanel { Margin = new Thickness(24) };

        root.Children.Add(new TextBlock
        {
            Text = "解锁 MinusOne Pro",
            FontSize = 20,
            FontWeight = FontWeights.SemiBold,
            Foreground = Brushes.White,
            Margin = new Thickness(0, 0, 0, 6)
        });

        root.Children.Add(new TextBlock
        {
            Text = "微信扫码购买后，把收到的激活码整串粘贴到下面即可。激活码与本机绑定，请勿转发。",
            TextWrapping = TextWrapping.Wrap,
            FontSize = 12.5,
            Foreground = new SolidColorBrush(Color.FromArgb(180, 255, 255, 255)),
            Margin = new Thickness(0, 0, 0, 16)
        });

        // WeChat QR Placeholder Box
        var qrBox = new Border
        {
            Width = 148,
            Height = 148,
            CornerRadius = new CornerRadius(14),
            Background = Brushes.White,
            HorizontalAlignment = HorizontalAlignment.Center,
            Margin = new Thickness(0, 0, 0, 16),
            Child = new StackPanel
            {
                VerticalAlignment = VerticalAlignment.Center,
                HorizontalAlignment = HorizontalAlignment.Center,
                Children =
                {
                    new TextBlock
                    {
                        Text = "微信收款二维码",
                        Foreground = new SolidColorBrush(Color.FromRgb(7, 193, 96)),
                        FontWeight = FontWeights.Bold,
                        FontSize = 13,
                        HorizontalAlignment = HorizontalAlignment.Center
                    },
                    new TextBlock
                    {
                        Text = "替换为你的收款码图片",
                        Foreground = new SolidColorBrush(Color.FromRgb(120, 120, 128)),
                        FontSize = 11,
                        Margin = new Thickness(0, 6, 0, 0),
                        HorizontalAlignment = HorizontalAlignment.Center
                    }
                }
            }
        };
        root.Children.Add(qrBox);

        var labelRow = new DockPanel { Margin = new Thickness(0, 0, 0, 6) };

        var importBtn = new Button
        {
            Content = "从文件导入",
            Height = 24,
            Padding = new Thickness(10, 0, 10, 0),
            FontSize = 11.5,
            Background = new SolidColorBrush(Color.FromArgb(28, 255, 255, 255)),
            Foreground = new SolidColorBrush(Color.FromArgb(200, 255, 255, 255)),
            BorderThickness = new Thickness(0),
            Cursor = Cursors.Hand,
            HorizontalAlignment = HorizontalAlignment.Right
        };
        importBtn.Click += (_, _) => ImportFromFile();
        DockPanel.SetDock(importBtn, Dock.Right);
        labelRow.Children.Add(importBtn);

        labelRow.Children.Add(new TextBlock
        {
            Text = "激活码（128 位，可整串粘贴）",
            FontSize = 11.5,
            VerticalAlignment = VerticalAlignment.Center,
            Foreground = new SolidColorBrush(Color.FromArgb(165, 255, 255, 255))
        });

        root.Children.Add(labelRow);

        _codeInput = new TextBox
        {
            Height = 72,
            Padding = new Thickness(10, 8, 10, 8),
            FontSize = 12,
            FontFamily = new System.Windows.Media.FontFamily("Consolas, Cascadia Mono, Segoe UI"),
            TextWrapping = TextWrapping.Wrap,
            AcceptsReturn = true,
            AcceptsTab = false,
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
            Background = new SolidColorBrush(Color.FromArgb(30, 255, 255, 255)),
            Foreground = Brushes.White,
            BorderBrush = new SolidColorBrush(Color.FromArgb(60, 255, 255, 255)),
            CaretBrush = Brushes.White,
            Text = string.Empty
        };
        root.Children.Add(_codeInput);

        _statusLabel = new TextBlock
        {
            Text = BuildStatusText(),
            FontSize = 12,
            Foreground = new SolidColorBrush(Color.FromRgb(100, 210, 255)),
            Margin = new Thickness(0, 10, 0, 14),
            TextWrapping = TextWrapping.Wrap
        };
        root.Children.Add(_statusLabel);

        var btnRow = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            HorizontalAlignment = HorizontalAlignment.Right
        };

        var closeBtn = new Button
        {
            Content = "关闭",
            Width = 76,
            Height = 34,
            Margin = new Thickness(0, 0, 10, 0),
            Background = new SolidColorBrush(Color.FromArgb(30, 255, 255, 255)),
            Foreground = Brushes.White,
            BorderThickness = new Thickness(0),
            Cursor = Cursors.Hand
        };
        closeBtn.Click += (_, _) => Close();

        var activateBtn = new Button
        {
            Content = "立即激活",
            Width = 104,
            Height = 34,
            Background = new SolidColorBrush(Color.FromRgb(10, 132, 255)),
            Foreground = Brushes.White,
            FontWeight = FontWeights.SemiBold,
            BorderThickness = new Thickness(0),
            Cursor = Cursors.Hand
        };
        activateBtn.Click += async (_, _) =>
        {
            var (ok, msg) = await _licenseService.ActivateAsync(_codeInput.Text);
            _statusLabel.Text = ok ? BuildStatusText(msg) : msg;
            _statusLabel.Foreground = new SolidColorBrush(ok
                ? Color.FromRgb(48, 209, 88)
                : Color.FromRgb(255, 69, 58));

            if (ok)
            {
                _codeInput.Clear();
            }
        };

        btnRow.Children.Add(closeBtn);
        btnRow.Children.Add(activateBtn);
        root.Children.Add(btnRow);

        Content = root;
    }

    private string BuildStatusText(string? message = null)
    {
        var current = _licenseService.Current;

        if (!current.IsPro)
        {
            return message ?? current.Message ?? "当前状态：免费版";
        }

        var parts = new List<string> { $"当前状态：{current.PlanName}（已激活）" };

        if (!string.IsNullOrWhiteSpace(current.Serial))
        {
            parts.Add($"序列号 {current.Serial}");
        }

        parts.Add(current.TermDays == 0 ? "有效期：永久" : $"有效期：激活后 {current.TermDays} 天");

        if (current.ActivatedAt is { } activated)
        {
            parts.Add($"激活于 {activated.ToLocalTime():yyyy-MM-dd}");
        }

        if (!string.IsNullOrWhiteSpace(message))
        {
            parts.Insert(0, message);
        }

        return string.Join("・", parts);
    }

    private void ImportFromFile()
    {
        var dialog = new Microsoft.Win32.OpenFileDialog
        {
            Title = "选择激活码文件",
            Filter = "MinusOne 激活码 (*.lic;*.txt)|*.lic;*.txt|所有文件 (*.*)|*.*"
        };

        if (dialog.ShowDialog(this) != true) return;

        try
        {
            _codeInput.Text = System.IO.File.ReadAllText(dialog.FileName).Trim();
        }
        catch (Exception ex)
        {
            _statusLabel.Text = $"读取失败：{ex.Message}";
            _statusLabel.Foreground = new SolidColorBrush(Color.FromRgb(255, 69, 58));
        }
    }
}
