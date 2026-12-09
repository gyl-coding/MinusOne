using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;
using MinusOne.Sdk;
using Windows.Media.Control;
using Windows.Storage.Streams;
using Brushes = System.Windows.Media.Brushes;
using Color = System.Windows.Media.Color;
using HorizontalAlignment = System.Windows.HorizontalAlignment;
using Orientation = System.Windows.Controls.Orientation;
using Point = System.Windows.Point;
using Path = System.Windows.Shapes.Path;

namespace MinusOne.Plugin.Music;

public sealed class MusicPlugin : IWidgetPlugin
{
    public string Id => "plugin.music";

    public bool UsesCustomCardBackground => true;

    public (UIElement Visual, IWidgetContent Lifecycle) CreateWidget(IWidgetHostContext context)
    {
        var widget = new MusicWidget();
        return (widget, widget);
    }
}

/// <summary>
/// Now-playing card — matches design/index.html .w-music.
/// Reads the system media session (SMTC); falls back to an idle state when nothing is playing.
/// Polls every 2s only while the sidebar is visible.
/// </summary>
internal sealed class MusicWidget : Border, IWidgetContent
{
    private readonly TextBlock _title;
    private readonly TextBlock _artist;
    private readonly TextBlock _time;
    private readonly Border _art;
    private readonly Rectangle _progress;
    private readonly Path _playIcon;
    private readonly Border[] _wave = new Border[4];
    private readonly Grid _layout;
    private readonly StackPanel _meta;
    private readonly StackPanel _wavePanel;
    private readonly Grid _ctrl;
    private readonly DispatcherTimer _poll;
    private readonly DispatcherTimer _waveTimer;

    private GlobalSystemMediaTransportControlsSessionManager? _manager;
    private GlobalSystemMediaTransportControlsSession? _session;
    private bool _isPlaying;

    private const string PlayGeometry = "M8 5l11 7-11 7z";
    private const string PauseGeometry = "M8 5h3.2v14H8zM12.8 5H16v14h-3.2z";
    private const string PrevGeometry = "M6 5h2.2v14H6zM20 5v14L9.6 12z";
    private const string NextGeometry = "M18 5h2.2v14H18zM4 5v14L14.4 12z";

    public MusicWidget()
    {
        CornerRadius = new CornerRadius(21);
        SetResourceReference(BackgroundProperty, "MusicBackgroundBrush");

        _layout = new Grid { Margin = new Thickness(16, 15, 16, 14) };
        var layout = _layout;
        layout.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        layout.RowDefinitions.Add(new RowDefinition { Height = new GridLength(1, GridUnitType.Star) });
        layout.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        layout.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });

        // Row 1: artwork + metadata + waveform
        var head = new Grid();
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        head.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });

        _art = new Border
        {
            Width = 50,
            Height = 50,
            CornerRadius = new CornerRadius(11),
            Background = ArtFallback(),
            Child = new Path
            {
                Data = Geometry.Parse("M9 18V6.5l9-2v11"),
                Stroke = new SolidColorBrush(Color.FromArgb(235, 255, 255, 255)),
                StrokeThickness = 1.8,
                StrokeStartLineCap = PenLineCap.Round,
                StrokeEndLineCap = PenLineCap.Round,
                Stretch = Stretch.Uniform,
                Width = 20,
                Height = 20,
                HorizontalAlignment = HorizontalAlignment.Center,
                VerticalAlignment = VerticalAlignment.Center
            }
        };
        Grid.SetColumn(_art, 0);
        head.Children.Add(_art);

        var meta = new StackPanel { Margin = new Thickness(10, 0, 0, 0), VerticalAlignment = VerticalAlignment.Center };
        _meta = meta;
        _title = new TextBlock
        {
            Text = "未在播放",
            FontSize = 13,
            FontWeight = FontWeights.SemiBold,
            TextTrimming = TextTrimming.CharacterEllipsis
        };
        _title.Foreground = Brushes.White;
        _artist = new TextBlock
        {
            Text = "打开任意播放器试试",
            FontSize = 11,
            Margin = new Thickness(0, 2, 0, 0),
            TextTrimming = TextTrimming.CharacterEllipsis
        };
        _artist.Foreground = new SolidColorBrush(Color.FromArgb(165, 255, 255, 255));
        meta.Children.Add(_title);
        meta.Children.Add(_artist);
        Grid.SetColumn(meta, 1);
        head.Children.Add(meta);

        var wave = new StackPanel
        {
            Orientation = Orientation.Horizontal,
            VerticalAlignment = VerticalAlignment.Center,
            Margin = new Thickness(8, 0, 0, 0)
        };
        for (int i = 0; i < _wave.Length; i++)
        {
            var bar = new Border
            {
                Width = 2.5,
                Height = 16,
                CornerRadius = new CornerRadius(1.5),
                Margin = new Thickness(1.5, 0, 0, 0),
                VerticalAlignment = VerticalAlignment.Center,
                RenderTransformOrigin = new Point(0.5, 1),
                Opacity = 0.55
            };
            bar.Background = new SolidColorBrush(Color.FromArgb(160, 255, 255, 255));
            bar.RenderTransform = new ScaleTransform(1, new[] { 0.45, 0.85, 0.6, 0.35 }[i]);
            _wave[i] = bar;
            wave.Children.Add(bar);
        }
        Grid.SetColumn(wave, 2);
        head.Children.Add(wave);
        _wavePanel = wave;

        layout.Children.Add(head);

        // Row 2: progress
        var trackHost = new Border
        {
            Height = 3,
            CornerRadius = new CornerRadius(2),
            Margin = new Thickness(0, 12, 0, 0)
        };
        trackHost.SetResourceReference(Border.BackgroundProperty, "RingTrackBrush");
        _progress = new Rectangle
        {
            Width = 0,
            HorizontalAlignment = HorizontalAlignment.Left,
            RadiusX = 2,
            RadiusY = 2
        };
        _progress.Fill = new SolidColorBrush(Color.FromArgb(240, 255, 255, 255));
        trackHost.Child = new Grid { Children = { _progress } };
        Grid.SetRow(trackHost, 2);
        layout.Children.Add(trackHost);
        _track = trackHost;

        // Row 3: transport controls
        var ctrl = new Grid { Margin = new Thickness(0, 11, 0, 0) };
        ctrl.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        ctrl.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        ctrl.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        ctrl.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

        var prev = MakeButton(PrevGeometry, 15, 20);
        prev.MouseLeftButtonUp += async (_, e) => { e.Handled = true; await InvokeAsync(async s => await s.TrySkipPreviousAsync()); };
        Grid.SetColumn(prev, 0);
        ctrl.Children.Add(prev);

        var playHost = new Border
        {
            Width = 26,
            Height = 26,
            CornerRadius = new CornerRadius(13),
            Margin = new Thickness(12, 0, 12, 0),
            Cursor = Cursors.Hand
        };
        playHost.Background = Brushes.White;
        _playIcon = new Path
        {
            Data = Geometry.Parse(PlayGeometry),
            Stretch = Stretch.Uniform,
            Width = 11,
            Height = 11,
            HorizontalAlignment = HorizontalAlignment.Center,
            VerticalAlignment = VerticalAlignment.Center
        };
        _playIcon.Fill = new SolidColorBrush(Color.FromRgb(0x1B, 0x1B, 0x1F));
        playHost.Child = _playIcon;
        playHost.MouseLeftButtonUp += async (_, e) => { e.Handled = true; await InvokeAsync(async s => await s.TryTogglePlayPauseAsync()); };
        Grid.SetColumn(playHost, 1);
        ctrl.Children.Add(playHost);

        var next = MakeButton(NextGeometry, 15, 20);
        next.MouseLeftButtonUp += async (_, e) => { e.Handled = true; await InvokeAsync(async s => await s.TrySkipNextAsync()); };
        Grid.SetColumn(next, 2);
        ctrl.Children.Add(next);

        _time = new TextBlock
        {
            Text = "0:00 / 0:00",
            FontSize = 10,
            HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Center
        };
        _time.Foreground = new SolidColorBrush(Color.FromArgb(120, 255, 255, 255));
        Grid.SetColumn(_time, 3);
        ctrl.Children.Add(_time);

        Grid.SetRow(ctrl, 3);
        layout.Children.Add(ctrl);
        _ctrl = ctrl;

        Child = layout;
        SizeChanged += (_, e) =>
        {
            if (e.NewSize.Width > 0 && e.NewSize.Height > 0)
                Clip = new RectangleGeometry(new Rect(0, 0, e.NewSize.Width, e.NewSize.Height), 21, 21);
        };

        _poll = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
        _poll.Tick += async (_, _) => await RefreshAsync();

        _waveTimer = new DispatcherTimer { Interval = TimeSpan.FromMilliseconds(320) };
        _waveTimer.Tick += (_, _) => AnimateWave();
    }

    private Border _track = null!;

    private static Brush ArtFallback()
    {
        var g = new LinearGradientBrush { StartPoint = new Point(0, 0), EndPoint = new Point(1, 1) };
        g.GradientStops.Add(new GradientStop(Color.FromRgb(0xFF, 0x9D, 0x5C), 0));
        g.GradientStops.Add(new GradientStop(Color.FromRgb(0xFF, 0x3D, 0x77), 0.52));
        g.GradientStops.Add(new GradientStop(Color.FromRgb(0x8B, 0x5C, 0xFF), 1));
        return g;
    }

    private static Path MakeButton(string geometry, double size, double box)
    {
        var p = new Path
        {
            Data = Geometry.Parse(geometry),
            Stretch = Stretch.Uniform,
            Width = size,
            Height = size,
            Cursor = Cursors.Hand
        };
        p.Fill = new SolidColorBrush(Color.FromArgb(180, 255, 255, 255));
        p.MouseEnter += (_, _) => p.Fill = Brushes.White;
        p.MouseLeave += (_, _) => p.Fill = new SolidColorBrush(Color.FromArgb(180, 255, 255, 255));
        return p;
    }

    private async Task InvokeAsync(Func<GlobalSystemMediaTransportControlsSession, Task> action)
    {
        try
        {
            if (_session is not null) await action(_session);
        }
        catch
        {
            // Transport control unavailable for this session
        }
        await RefreshAsync();
    }

    private void AnimateWave()
    {
        var rnd = new Random();
        foreach (var bar in _wave)
        {
            var scale = 0.25 + rnd.NextDouble() * 0.75;
            if (bar.RenderTransform is ScaleTransform st)
            {
                st.BeginAnimation(ScaleTransform.ScaleYProperty, new System.Windows.Media.Animation.DoubleAnimation
                {
                    To = _isPlaying ? scale : 0.35,
                    Duration = TimeSpan.FromMilliseconds(300),
                    EasingFunction = new System.Windows.Media.Animation.CubicEase { EasingMode = System.Windows.Media.Animation.EasingMode.EaseOut }
                });
            }
        }
    }

    private async Task RefreshAsync()
    {
        try
        {
            _manager ??= await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
            var session = _manager?.GetCurrentSession();
            if (session is null)
            {
                ShowIdle();
                return;
            }

            _session = session;
            var props = await session.TryGetMediaPropertiesAsync();
            if (props is not null)
            {
                _title.Text = string.IsNullOrWhiteSpace(props.Title) ? "未在播放" : props.Title;
                _artist.Text = string.IsNullOrWhiteSpace(props.Artist) ? "未知艺术家" : props.Artist;
                TrySetArtwork(props);
            }

            var info = session.GetPlaybackInfo();
            _isPlaying = info?.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
            _playIcon.Data = Geometry.Parse(_isPlaying ? PauseGeometry : PlayGeometry);

            var timeline = session.GetTimelineProperties();
            if (timeline is not null)
            {
                var pos = timeline.Position;
                var end = timeline.EndTime - timeline.StartTime;
                _time.Text = $"{Format(pos)} / {Format(end)}";
                UpdateProgress(end.TotalSeconds <= 0 ? 0 : pos.TotalSeconds / end.TotalSeconds);
            }
        }
        catch
        {
            ShowIdle();
        }
    }

    private static string Format(TimeSpan ts) => $"{(int)ts.TotalMinutes}:{ts.Seconds:00}";

    private void UpdateProgress(double ratio)
    {
        ratio = Math.Clamp(ratio, 0, 1);
        _progress.Width = Math.Max(0, _track.ActualWidth * ratio);
    }

    private void TrySetArtwork(GlobalSystemMediaTransportControlsSessionMediaProperties props)
    {
        if (props.Thumbnail is null) return;

        _ = Task.Run(async () =>
        {
            try
            {
                using var stream = await props.Thumbnail.OpenReadAsync();
                var buffer = new byte[(int)stream.Size];
                using var reader = new DataReader(stream);
                await reader.LoadAsync((uint)stream.Size);
                reader.ReadBytes(buffer);

                var bmp = new BitmapImage();
                bmp.BeginInit();
                bmp.CacheOption = BitmapCacheOption.OnLoad;
                bmp.DecodePixelWidth = 160;
                bmp.StreamSource = new MemoryStream(buffer);
                bmp.EndInit();
                bmp.Freeze();

                Dispatcher.Invoke(() =>
                {
                    _art.Background = new ImageBrush(bmp) { Stretch = Stretch.UniformToFill };
                    _art.Child = null;
                });
            }
            catch
            {
                // Keep the gradient artwork
            }
        });
    }

    private void ShowIdle()
    {
        _session = null;
        _isPlaying = false;
        _title.Text = "未在播放";
        _artist.Text = "打开任意播放器试试";
        _playIcon.Data = Geometry.Parse(PlayGeometry);
        _time.Text = "0:00 / 0:00";
        _progress.Width = 0;
        _art.Background = ArtFallback();
    }

    public void ApplySize(WidgetSize size)
    {
        switch (size)
        {
            case WidgetSize.Slim:
                _layout.Margin = new Thickness(12, 7, 12, 7);
                SetArt(36);
                _title.FontSize = 11.5;
                _artist.FontSize = 9.5;
                _meta.Margin = new Thickness(9, 0, 0, 0);
                _wavePanel.Visibility = Visibility.Collapsed;
                _track.Visibility = Visibility.Collapsed;
                _ctrl.Visibility = Visibility.Collapsed;
                _time.Visibility = Visibility.Visible;
                break;

            case WidgetSize.Large:
                _layout.Margin = new Thickness(20, 18, 20, 18);
                SetArt(104);
                _title.FontSize = 16;
                _artist.FontSize = 12.5;
                _meta.Margin = new Thickness(14, 0, 0, 0);
                _wavePanel.Visibility = Visibility.Visible;
                _track.Visibility = Visibility.Visible;
                _ctrl.Visibility = Visibility.Visible;
                _track.Margin = new Thickness(0, 16, 0, 0);
                _ctrl.Margin = new Thickness(0, 16, 0, 0);
                _time.FontSize = 11;
                _time.Visibility = Visibility.Visible;
                break;

            case WidgetSize.Medium:
                _layout.Margin = new Thickness(16, 15, 16, 14);
                SetArt(50);
                _title.FontSize = 13;
                _artist.FontSize = 11;
                _meta.Margin = new Thickness(10, 0, 0, 0);
                _wavePanel.Visibility = Visibility.Visible;
                _track.Visibility = Visibility.Visible;
                _ctrl.Visibility = Visibility.Visible;
                _track.Margin = new Thickness(0, 12, 0, 0);
                _ctrl.Margin = new Thickness(0, 11, 0, 0);
                _time.FontSize = 10;
                _time.Visibility = Visibility.Visible;
                break;

            default: // Small
                _layout.Margin = new Thickness(14, 12, 14, 12);
                SetArt(46);
                _title.FontSize = 12;
                _artist.FontSize = 10;
                _meta.Margin = new Thickness(9, 0, 0, 0);
                _wavePanel.Visibility = Visibility.Collapsed;
                _track.Visibility = Visibility.Collapsed;
                _ctrl.Visibility = Visibility.Visible;
                _ctrl.Margin = new Thickness(0, 12, 0, 0);
                _time.Visibility = Visibility.Collapsed;
                break;
        }
    }

    private void SetArt(double dim)
    {
        _art.Width = dim;
        _art.Height = dim;
        _art.CornerRadius = new CornerRadius(dim * 0.22);
        if (_art.Child is Path glyph)
        {
            glyph.Width = dim * 0.4;
            glyph.Height = dim * 0.4;
        }
    }

    public void OnActivated()
    {
        _ = RefreshAsync();
        _poll.Start();
        if (_isPlaying) _waveTimer.Start();
    }

    public void OnDeactivated()
    {
        _poll.Stop();
        _waveTimer.Stop();
    }
}
