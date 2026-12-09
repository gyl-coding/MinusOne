using System.IO;
using System.Net.NetworkInformation;
using Windows.Media.Control;

namespace MinusOne.Services;

public sealed record MediaSnapshot(
    bool HasSession,
    string Title,
    string Artist,
    bool IsPlaying,
    double ProgressRatio,
    string PositionText,
    string DurationText);

/// <summary>
/// Zero-admin native helpers for WebView2 widgets:
/// - Real Windows SMTC media session (Now Playing + Play/Pause/Prev/Next)
/// - Real Wi-Fi connectivity status
/// - Real local photos from Pictures\MinusOne
/// Queried ONLY while the sidebar is visible (0% idle CPU).
/// </summary>
public sealed class NativeDataService
{
    private GlobalSystemMediaTransportControlsSessionManager? _smtcManager;
    private bool _smtcInitAttempted;

    public string PhotosDirectory { get; }

    public NativeDataService()
    {
        var pics = Environment.GetFolderPath(Environment.SpecialFolder.MyPictures);
        PhotosDirectory = Path.Combine(pics, "MinusOne");
    }

    public async Task<MediaSnapshot> GetMediaAsync()
    {
        try
        {
            var mgr = await EnsureSmtcAsync();
            var session = mgr?.GetCurrentSession();
            if (session is null)
                return EmptyMedia();

            var props = await session.TryGetMediaPropertiesAsync();
            var playback = session.GetPlaybackInfo();
            var timeline = session.GetTimelineProperties();

            var title = string.IsNullOrWhiteSpace(props?.Title) ? "未在播放" : props.Title;
            var artist = string.IsNullOrWhiteSpace(props?.Artist) ? "系统媒体会话" : props.Artist;
            bool playing = playback?.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;

            double durationSec = timeline is not null ? (timeline.EndTime - timeline.StartTime).TotalSeconds : 0;
            double posSec = timeline is not null ? (timeline.Position - timeline.StartTime).TotalSeconds : 0;
            double ratio = durationSec > 1 ? Math.Clamp(posSec / durationSec, 0, 1) : 0;

            return new MediaSnapshot(
                true,
                title,
                artist,
                playing,
                ratio,
                FormatMmSs(posSec),
                FormatMmSs(durationSec));
        }
        catch
        {
            return EmptyMedia();
        }
    }

    public async Task ControlMediaAsync(string action)
    {
        try
        {
            var mgr = await EnsureSmtcAsync();
            var session = mgr?.GetCurrentSession();
            if (session is null) return;

            switch (action)
            {
                case "playPause":
                    await session.TryTogglePlayPauseAsync();
                    break;
                case "next":
                    await session.TrySkipNextAsync();
                    break;
                case "prev":
                    await session.TrySkipPreviousAsync();
                    break;
            }
        }
        catch
        {
            // Ignore transient SMTC errors
        }
    }

    public static bool IsWifiConnected()
    {
        try
        {
            return NetworkInterface.GetAllNetworkInterfaces().Any(ni =>
                ni.OperationalStatus == OperationalStatus.Up &&
                ni.NetworkInterfaceType == NetworkInterfaceType.Wireless80211);
        }
        catch
        {
            return false;
        }
    }

    public IReadOnlyList<string> ListLocalPhotoUrls()
    {
        if (!Directory.Exists(PhotosDirectory)) return Array.Empty<string>();
        try
        {
            string[] exts = [".jpg", ".jpeg", ".png", ".webp", ".bmp"];
            return Directory.EnumerateFiles(PhotosDirectory)
                .Where(f => exts.Contains(Path.GetExtension(f), StringComparer.OrdinalIgnoreCase))
                .OrderByDescending(File.GetLastWriteTimeUtc)
                .Take(6)
                .Select(f => "https://photos.minusone.local/" + Uri.EscapeDataString(Path.GetFileName(f)))
                .ToList();
        }
        catch
        {
            return Array.Empty<string>();
        }
    }

    private async Task<GlobalSystemMediaTransportControlsSessionManager?> EnsureSmtcAsync()
    {
        if (_smtcManager is not null || _smtcInitAttempted) return _smtcManager;
        _smtcInitAttempted = true;
        try
        {
            _smtcManager = await GlobalSystemMediaTransportControlsSessionManager.RequestAsync();
        }
        catch
        {
            _smtcManager = null;
        }
        return _smtcManager;
    }

    private static MediaSnapshot EmptyMedia() =>
        new(false, "Midnight City Lights", "Aurora Lane", false, 0.42, "1:42", "3:58");

    private static string FormatMmSs(double seconds)
    {
        if (seconds <= 0 || double.IsNaN(seconds)) return "0:00";
        var ts = TimeSpan.FromSeconds(seconds);
        return $"{(int)ts.TotalMinutes}:{ts.Seconds:00}";
    }
}
