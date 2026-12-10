using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Net.Http;
using System.Net.NetworkInformation;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Windows.Media.Control;

namespace MinusOne.Services;

public sealed record MediaSessionItem(
    string AppId,
    string AppName,
    string Title,
    string Artist,
    bool IsPlaying,
    bool IsSelected);

public sealed record LyricLineItem(
    double TimeSec,
    string Text);

public sealed record MediaSnapshot(
    bool HasSession,
    string AppId,
    string AppName,
    string Title,
    string Artist,
    string Album,
    bool IsPlaying,
    double PositionSec,
    double DurationSec,
    double ProgressRatio,
    string PositionText,
    string DurationText,
    string? CoverDataUrl,
    IReadOnlyList<MediaSessionItem> Sessions);

public sealed record PickedAppShortcut(
    string Name,
    string Target,
    string? IconDataUrl);

public sealed record CalendarIcsEvent(
    string Date,
    string Summary,
    string Badge);

/// <summary>
/// Zero-admin native helpers for WebView2 widgets:
/// - Real Windows SMTC media sessions (multi-source + real album cover + live timeline + Play/Pause/Prev/Next)
/// - Synced LRC lyrics resolver with local plugin cache (Data\Plugins\plugin.music\cache\)
/// - HTTPS .ics calendar subscription parser with local widget cache (Data\Widgets\calendar\cache\)
/// - Native app/shortcut picker with exe/lnk icon extraction
/// - Real local photos from Pictures\MinusOne or custom folder
/// </summary>
public sealed class NativeDataService
{
    private static readonly HttpClient NetHttp = CreateHttpClient();

    private GlobalSystemMediaTransportControlsSessionManager? _smtcManager;
    private bool _smtcInitAttempted;
    private string? _preferredAppId;

    private string _cachedCoverKey = string.Empty;
    private string? _cachedCoverDataUrl;

    private string _cachedLyricsKey = string.Empty;
    private IReadOnlyList<LyricLineItem> _cachedLyrics = Array.Empty<LyricLineItem>();
    private readonly SemaphoreSlim _lyricsGate = new(1, 1);

    private readonly object _photoLock = new();
    private readonly List<string> _referencedPhotoFiles = new();
    private readonly Dictionary<string, string> _photoTokenToPath = new(StringComparer.OrdinalIgnoreCase);

    public string DefaultPhotosDirectory { get; }

    public NativeDataService()
    {
        var pics = Environment.GetFolderPath(Environment.SpecialFolder.MyPictures);
        DefaultPhotosDirectory = Path.Combine(pics, "MinusOne");
    }

    private static HttpClient CreateHttpClient()
    {
        var client = new HttpClient
        {
            Timeout = TimeSpan.FromSeconds(7)
        };
        client.DefaultRequestHeaders.UserAgent.ParseAdd("MinusOne-DesktopWidgets/0.2 (https://github.com/gyl-coding/MinusOne)");
        return client;
    }

    public void SetReferencedPhotoFiles(IEnumerable<string>? files)
    {
        lock (_photoLock)
        {
            _referencedPhotoFiles.Clear();
            if (files is not null)
            {
                foreach (var f in files)
                {
                    // 保留空字符串占位，确保按格子槽位（slot）一一对应
                    _referencedPhotoFiles.Add(string.IsNullOrWhiteSpace(f) ? string.Empty : f.Trim());
                }
            }
        }
    }

    public IReadOnlyList<string> GetReferencedPhotoFiles()
    {
        lock (_photoLock)
        {
            return _referencedPhotoFiles.ToList();
        }
    }

    public void SelectMediaSession(string? appId)
    {
        _preferredAppId = string.IsNullOrWhiteSpace(appId) ? null : appId.Trim();
    }

    public async Task<MediaSnapshot> GetMediaAsync()
    {
        try
        {
            var mgr = await EnsureSmtcAsync();
            if (mgr is null) return EmptyMedia();

            var allSessions = mgr.GetSessions();
            if (allSessions is null || allSessions.Count == 0)
                return EmptyMedia();

            GlobalSystemMediaTransportControlsSession? active = null;
            if (!string.IsNullOrWhiteSpace(_preferredAppId))
            {
                active = allSessions.FirstOrDefault(s =>
                    string.Equals(s.SourceAppUserModelId, _preferredAppId, StringComparison.OrdinalIgnoreCase));
            }
            active ??= mgr.GetCurrentSession() ?? allSessions[0];
            if (active is null)
                return EmptyMedia();

            var sessionItems = new List<MediaSessionItem>(allSessions.Count);
            foreach (var s in allSessions)
            {
                try
                {
                    var sp = await s.TryGetMediaPropertiesAsync();
                    var pb = s.GetPlaybackInfo();
                    bool sPlaying = pb?.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;
                    string sAppId = s.SourceAppUserModelId ?? string.Empty;
                    sessionItems.Add(new MediaSessionItem(
                        sAppId,
                        FriendlyPlayerName(sAppId),
                        string.IsNullOrWhiteSpace(sp?.Title) ? "未在播放" : sp.Title,
                        sp?.Artist ?? string.Empty,
                        sPlaying,
                        ReferenceEquals(s, active) || string.Equals(sAppId, active.SourceAppUserModelId, StringComparison.OrdinalIgnoreCase)));
                }
                catch { }
            }

            var props = await active.TryGetMediaPropertiesAsync();
            var playback = active.GetPlaybackInfo();
            var timeline = active.GetTimelineProperties();

            string appId = active.SourceAppUserModelId ?? string.Empty;
            string appName = FriendlyPlayerName(appId);
            string title = string.IsNullOrWhiteSpace(props?.Title) ? "未在播放" : props.Title.Trim();
            string artist = string.IsNullOrWhiteSpace(props?.Artist) ? appName : props.Artist.Trim();
            string album = props?.AlbumTitle?.Trim() ?? string.Empty;
            bool playing = playback?.PlaybackStatus == GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing;

            double durationSec = 0;
            double posSec = 0;
            if (timeline is not null)
            {
                durationSec = Math.Max(0, (timeline.EndTime - timeline.StartTime).TotalSeconds);
                posSec = Math.Max(0, (timeline.Position - timeline.StartTime).TotalSeconds);

                // Extrapolate live playback position when player updates LastUpdatedTime only on state transitions
                if (playing && timeline.LastUpdatedTime > DateTimeOffset.MinValue.AddYears(2000))
                {
                    double elapsed = (DateTimeOffset.UtcNow - timeline.LastUpdatedTime).TotalSeconds;
                    if (elapsed is > 0 and < 600)
                    {
                        posSec += elapsed;
                    }
                }
                if (durationSec > 0)
                {
                    posSec = Math.Clamp(posSec, 0, durationSec);
                }
            }

            double ratio = durationSec > 1 ? Math.Clamp(posSec / durationSec, 0, 1) : 0;

            // Decode cover thumbnail only when track changes
            string coverKey = $"{appId}|{title}|{artist}";
            if (!string.Equals(_cachedCoverKey, coverKey, StringComparison.Ordinal))
            {
                _cachedCoverKey = coverKey;
                _cachedCoverDataUrl = await TryReadThumbnailDataUrlAsync(props?.Thumbnail);
            }

            return new MediaSnapshot(
                HasSession: true,
                AppId: appId,
                AppName: appName,
                Title: title,
                Artist: artist,
                Album: album,
                IsPlaying: playing,
                PositionSec: Math.Round(posSec, 2),
                DurationSec: Math.Round(durationSec, 2),
                ProgressRatio: ratio,
                PositionText: FormatMmSs(posSec),
                DurationText: FormatMmSs(durationSec),
                CoverDataUrl: _cachedCoverDataUrl,
                Sessions: sessionItems);
        }
        catch
        {
            return EmptyMedia();
        }
    }

    public async Task ControlMediaAsync(string action, string? appId = null, double? seekSec = null)
    {
        try
        {
            if (action == "selectSession" && !string.IsNullOrWhiteSpace(appId))
            {
                SelectMediaSession(appId);
                return;
            }

            var mgr = await EnsureSmtcAsync();
            if (mgr is null) return;

            GlobalSystemMediaTransportControlsSession? session = null;
            string? targetId = !string.IsNullOrWhiteSpace(appId) ? appId : _preferredAppId;
            if (!string.IsNullOrWhiteSpace(targetId))
            {
                session = mgr.GetSessions()?.FirstOrDefault(s =>
                    string.Equals(s.SourceAppUserModelId, targetId, StringComparison.OrdinalIgnoreCase));
            }
            session ??= mgr.GetCurrentSession();
            if (session is null) return;

            switch (action)
            {
                case "playPause":
                case "toggle":
                    await session.TryTogglePlayPauseAsync();
                    break;
                case "next":
                    await session.TrySkipNextAsync();
                    break;
                case "prev":
                    await session.TrySkipPreviousAsync();
                    break;
                case "seek":
                    if (seekSec.HasValue && seekSec.Value >= 0)
                    {
                        await session.TryChangePlaybackPositionAsync(TimeSpan.FromSeconds(seekSec.Value).Ticks);
                    }
                    break;
            }
        }
        catch
        {
            // Ignore transient SMTC errors
        }
    }

    public async Task<IReadOnlyList<LyricLineItem>> GetLyricsAsync(
        IStorageService storage,
        string title,
        string artist,
        int durationSec)
    {
        if (string.IsNullOrWhiteSpace(title) || title is "未在播放" or "Midnight City Lights")
            return Array.Empty<LyricLineItem>();

        string cleanTitle = Regex.Replace(title, @"\s*[\(\[（【].*?[\)\]）】]\s*$", "").Trim();
        if (string.IsNullOrWhiteSpace(cleanTitle)) cleanTitle = title.Trim();
        string cleanArtist = (artist is "系统媒体会话" or "系统媒体") ? string.Empty : (artist ?? string.Empty).Trim();

        string memKey = $"{cleanTitle}|{cleanArtist}";
        if (string.Equals(_cachedLyricsKey, memKey, StringComparison.OrdinalIgnoreCase))
            return _cachedLyrics;

        await _lyricsGate.WaitAsync();
        try
        {
            if (string.Equals(_cachedLyricsKey, memKey, StringComparison.OrdinalIgnoreCase))
                return _cachedLyrics;

            string hash = ShortHash(memKey);
            string cacheKey = $"lyrics_{hash}.lrc";

            // 1) Read from Data\Plugins\plugin.music\cache\ (skip legacy #NONE markers so new sources can retry)
            string? cachedRaw = storage.LoadScopedCacheText(isPlugin: true, "plugin.music", cacheKey);
            if (!string.IsNullOrWhiteSpace(cachedRaw) && cachedRaw != "#NONE")
            {
                _cachedLyricsKey = memKey;
                _cachedLyrics = ParseLrc(cachedRaw);
                if (_cachedLyrics.Count > 0) return _cachedLyrics;
            }

            // 2) Check user's local Music folder for matching .lrc (strictly read-only)
            string? localLrc = TryFindLocalMusicLrc(title, cleanTitle, cleanArtist);
            if (!string.IsNullOrWhiteSpace(localLrc))
            {
                storage.SaveScopedCacheText(isPlugin: true, "plugin.music", cacheKey, localLrc);
                _cachedLyricsKey = memKey;
                _cachedLyrics = ParseLrc(localLrc);
                return _cachedLyrics;
            }

            // 3) Query public open LRC database (HTTPS lrclib.net, zero key required)
            string? remoteLrc = await FetchRemoteLrcAsync(cleanTitle, cleanArtist, durationSec);
            if (!string.IsNullOrWhiteSpace(remoteLrc))
            {
                var parsed = ParseLrc(remoteLrc);
                if (parsed.Count > 0)
                {
                    storage.SaveScopedCacheText(isPlugin: true, "plugin.music", cacheKey, remoteLrc);
                    _cachedLyricsKey = memKey;
                    _cachedLyrics = parsed;
                    return _cachedLyrics;
                }
            }

            _cachedLyricsKey = memKey;
            _cachedLyrics = Array.Empty<LyricLineItem>();
            return _cachedLyrics;
        }
        finally
        {
            _lyricsGate.Release();
        }
    }

    private static string? TryFindLocalMusicLrc(string rawTitle, string cleanTitle, string artist)
    {
        try
        {
            string musicDir = Environment.GetFolderPath(Environment.SpecialFolder.MyMusic);
            if (string.IsNullOrWhiteSpace(musicDir) || !Directory.Exists(musicDir))
                return null;

            var candidates = new List<string>
            {
                $"{rawTitle}.lrc",
                $"{cleanTitle}.lrc"
            };
            if (!string.IsNullOrWhiteSpace(artist))
            {
                candidates.Insert(0, $"{artist} - {rawTitle}.lrc");
                candidates.Insert(1, $"{artist} - {cleanTitle}.lrc");
            }

            foreach (var name in candidates)
            {
                string safeName = string.Concat(name.Split(Path.GetInvalidFileNameChars()));
                string full = Path.Combine(musicDir, safeName);
                if (File.Exists(full))
                {
                    return File.ReadAllText(full);
                }
            }
        }
        catch { }

        return null;
    }

    private static async Task<string?> FetchRemoteLrcAsync(string title, string artist, int durationSec)
    {
        // 1) 优先国内网易云公开歌词检索（中文/英文曲库全、响应快）
        string? netease = await FetchNetEaseLrcAsync(title, artist);
        if (!string.IsNullOrWhiteSpace(netease))
            return netease;

        // 2) 回退 lrclib.net 国际公开歌词库
        try
        {
            string searchQuery = string.IsNullOrWhiteSpace(artist) ? title : $"{title} {artist}";
            string url = $"https://lrclib.net/api/search?q={Uri.EscapeDataString(searchQuery)}";
            using var resp = await NetHttp.GetAsync(url);
            if (!resp.IsSuccessStatusCode) return null;

            string json = await resp.Content.ReadAsStringAsync();
            using var doc = JsonDocument.Parse(json);
            if (doc.RootElement.ValueKind != JsonValueKind.Array) return null;

            string? bestSynced = null;
            int bestDiff = int.MaxValue;

            foreach (var item in doc.RootElement.EnumerateArray())
            {
                if (!item.TryGetProperty("syncedLyrics", out var lrcProp) || lrcProp.ValueKind != JsonValueKind.String)
                    continue;

                var synced = lrcProp.GetString();
                if (string.IsNullOrWhiteSpace(synced)) continue;

                int itemDur = item.TryGetProperty("duration", out var dProp) && dProp.TryGetDouble(out double dv)
                    ? (int)Math.Round(dv)
                    : 0;

                int diff = (durationSec > 5 && itemDur > 5) ? Math.Abs(durationSec - itemDur) : 10;
                if (diff < bestDiff)
                {
                    bestDiff = diff;
                    bestSynced = synced;
                    if (diff <= 3) break;
                }
            }

            return bestSynced;
        }
        catch
        {
            return null;
        }
    }

    private static async Task<string?> FetchNetEaseLrcAsync(string title, string artist)
    {
        try
        {
            string q = string.IsNullOrWhiteSpace(artist) ? title : $"{title} {artist}";
            string searchUrl = $"https://music.163.com/api/search/get/web?s={Uri.EscapeDataString(q)}&type=1&limit=3";
            using var searchReq = new HttpRequestMessage(HttpMethod.Get, searchUrl);
            searchReq.Headers.Referrer = new Uri("https://music.163.com/");
            using var searchResp = await NetHttp.SendAsync(searchReq);
            if (!searchResp.IsSuccessStatusCode) return null;

            string searchJson = await searchResp.Content.ReadAsStringAsync();
            using var searchDoc = JsonDocument.Parse(searchJson);
            if (!searchDoc.RootElement.TryGetProperty("result", out var resEl) ||
                !resEl.TryGetProperty("songs", out var songsEl) ||
                songsEl.ValueKind != JsonValueKind.Array)
                return null;

            foreach (var song in songsEl.EnumerateArray())
            {
                if (!song.TryGetProperty("id", out var idEl) || !idEl.TryGetInt64(out long songId))
                    continue;

                string lrcUrl = $"https://music.163.com/api/song/lyric?id={songId}&lv=1&kv=1&tv=-1";
                using var lrcReq = new HttpRequestMessage(HttpMethod.Get, lrcUrl);
                lrcReq.Headers.Referrer = new Uri("https://music.163.com/");
                using var lrcResp = await NetHttp.SendAsync(lrcReq);
                if (!lrcResp.IsSuccessStatusCode) continue;

                string lrcJson = await lrcResp.Content.ReadAsStringAsync();
                using var lrcDoc = JsonDocument.Parse(lrcJson);
                if (lrcDoc.RootElement.TryGetProperty("lrc", out var lrcObj) &&
                    lrcObj.TryGetProperty("lyric", out var textEl) &&
                    textEl.ValueKind == JsonValueKind.String)
                {
                    var lyric = textEl.GetString();
                    if (!string.IsNullOrWhiteSpace(lyric) && lyric.Contains('['))
                        return lyric;
                }
            }
        }
        catch { }

        return null;
    }

    private static IReadOnlyList<LyricLineItem> ParseLrc(string rawLrc)
    {
        var list = new List<LyricLineItem>();
        var tagRegex = new Regex(@"\[(\d{1,2}):(\d{2})(?:[\.:](\d{1,3}))?\]");

        foreach (var rawLine in rawLrc.Split(new[] { "\r\n", "\n" }, StringSplitOptions.RemoveEmptyEntries))
        {
            var matches = tagRegex.Matches(rawLine);
            if (matches.Count == 0) continue;

            string text = tagRegex.Replace(rawLine, "").Trim();
            if (string.IsNullOrWhiteSpace(text)) continue;

            foreach (Match m in matches)
            {
                if (!int.TryParse(m.Groups[1].Value, out int min)) continue;
                if (!int.TryParse(m.Groups[2].Value, out int sec)) continue;
                double frac = 0;
                if (m.Groups[3].Success && double.TryParse("0." + m.Groups[3].Value, NumberStyles.Float, CultureInfo.InvariantCulture, out double fv))
                {
                    frac = fv;
                }
                list.Add(new LyricLineItem(Math.Round(min * 60 + sec + frac, 2), text));
            }
        }

        return list.OrderBy(x => x.TimeSec).ToList();
    }

    private static async Task<string?> TryReadThumbnailDataUrlAsync(global::Windows.Storage.Streams.IRandomAccessStreamReference? thumbRef)
    {
        if (thumbRef is null) return null;
        try
        {
            using var winStream = await thumbRef.OpenReadAsync();
            if (winStream is null || winStream.Size == 0 || winStream.Size > 6 * 1024 * 1024)
                return null;

            using var netStream = winStream.AsStreamForRead();
            using var origImg = Image.FromStream(netStream);
            int maxDim = 220;
            int w = origImg.Width;
            int h = origImg.Height;
            if (w <= 0 || h <= 0) return null;

            if (w > maxDim || h > maxDim)
            {
                double scale = (double)maxDim / Math.Max(w, h);
                w = Math.Max(1, (int)Math.Round(w * scale));
                h = Math.Max(1, (int)Math.Round(h * scale));
            }

            using var resized = new Bitmap(w, h);
            using (var g = Graphics.FromImage(resized))
            {
                g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                g.DrawImage(origImg, 0, 0, w, h);
            }

            using var ms = new MemoryStream();
            resized.Save(ms, ImageFormat.Jpeg);
            return "data:image/jpeg;base64," + Convert.ToBase64String(ms.ToArray());
        }
        catch
        {
            return null;
        }
    }

    private static string FriendlyPlayerName(string appId)
    {
        if (string.IsNullOrWhiteSpace(appId)) return "系统媒体";
        string lower = appId.ToLowerInvariant();
        if (lower.Contains("qqmusic")) return "QQ 音乐";
        if (lower.Contains("cloudmusic") || lower.Contains("netease")) return "网易云音乐";
        if (lower.Contains("soda") || lower.Contains("qishui")) return "汽水音乐";
        if (lower.Contains("kugou")) return "酷狗音乐";
        if (lower.Contains("kuwo")) return "酷我音乐";
        if (lower.Contains("spotify")) return "Spotify";
        if (lower.Contains("applemusic") || lower.Contains("itunes")) return "Apple Music";
        if (lower.Contains("lx-music") || lower.Contains("lxmusic")) return "洛雪音乐";
        if (lower.Contains("yesplaymusic")) return "YesPlayMusic";
        if (lower.Contains("foobar")) return "foobar2000";
        if (lower.Contains("musicbee")) return "MusicBee";
        if (lower.Contains("msedge")) return "Edge 浏览器";
        if (lower.Contains("chrome")) return "Chrome 浏览器";
        if (lower.Contains("firefox")) return "Firefox";
        if (lower.Contains("potplayer")) return "PotPlayer";
        if (lower.Contains("vlc")) return "VLC";
        string trimmed = Path.GetFileNameWithoutExtension(appId);
        return string.IsNullOrWhiteSpace(trimmed) ? "系统媒体" : trimmed;
    }

    public PickedAppShortcut? PickQuickLinkTarget()
    {
        using var dlg = new System.Windows.Forms.OpenFileDialog
        {
            Title = "选择要添加到快捷启动的应用、快捷方式或文件",
            Filter = "应用与快捷方式 (*.exe;*.lnk;*.url)|*.exe;*.lnk;*.url|所有文件 (*.*)|*.*",
            CheckFileExists = true,
            DereferenceLinks = false
        };

        if (dlg.ShowDialog() != System.Windows.Forms.DialogResult.OK || string.IsNullOrWhiteSpace(dlg.FileName))
            return null;

        string file = dlg.FileName;
        string name = Path.GetFileNameWithoutExtension(file);
        string? iconDataUrl = TryExtractIconDataUrl(file);
        return new PickedAppShortcut(name, file, iconDataUrl);
    }

    public IReadOnlyList<string>? PickPhotoFiles(bool multiselect = true)
    {
        using var dlg = new System.Windows.Forms.OpenFileDialog
        {
            Title = multiselect
                ? "选择要放入「回忆」相册的图片（可按住 Ctrl / Shift 多选）"
                : "选择要放入当前格子的本地图片",
            Filter = "图片文件 (*.jpg;*.jpeg;*.png;*.webp;*.bmp)|*.jpg;*.jpeg;*.png;*.webp;*.bmp",
            CheckFileExists = true,
            Multiselect = multiselect
        };

        if (dlg.ShowDialog() != System.Windows.Forms.DialogResult.OK || dlg.FileNames is not { Length: > 0 })
            return null;

        return dlg.FileNames.Where(f => !string.IsNullOrWhiteSpace(f) && File.Exists(f)).Take(24).ToList();
    }

    public static string? TryExtractIconDataUrl(string filePath)
    {
        try
        {
            if (!File.Exists(filePath)) return null;
            using var icon = Icon.ExtractAssociatedIcon(filePath);
            if (icon is null) return null;
            using var bmp = icon.ToBitmap();
            using var ms = new MemoryStream();
            bmp.Save(ms, ImageFormat.Png);
            return "data:image/png;base64," + Convert.ToBase64String(ms.ToArray());
        }
        catch
        {
            return null;
        }
    }

    public async Task<(bool Ok, string Message, IReadOnlyList<CalendarIcsEvent> Events)> FetchCalendarIcsAsync(
        IStorageService storage,
        string url,
        bool force = false)
    {
        if (string.IsNullOrWhiteSpace(url) || !url.StartsWith("https://", StringComparison.OrdinalIgnoreCase))
            return (false, "仅支持 https:// 开头的日历订阅链接", Array.Empty<CalendarIcsEvent>());

        string cacheKey = $"ics_{ShortHash(url)}.ics";
        string? raw = null;

        if (!force)
        {
            raw = storage.LoadScopedCacheText(isPlugin: false, "calendar", cacheKey);
        }

        if (string.IsNullOrWhiteSpace(raw) || force)
        {
            try
            {
                using var resp = await NetHttp.GetAsync(url);
                if (!resp.IsSuccessStatusCode)
                    return (false, $"订阅拉取失败 (HTTP {(int)resp.StatusCode})", Array.Empty<CalendarIcsEvent>());

                var bytes = await resp.Content.ReadAsByteArrayAsync();
                if (bytes.Length > 1536 * 1024)
                    return (false, "日历订阅文件超过 1.5MB 上限", Array.Empty<CalendarIcsEvent>());

                raw = Encoding.UTF8.GetString(bytes);
                storage.SaveScopedCacheText(isPlugin: false, "calendar", cacheKey, raw);
            }
            catch (Exception ex)
            {
                raw ??= storage.LoadScopedCacheText(isPlugin: false, "calendar", cacheKey);
                if (string.IsNullOrWhiteSpace(raw))
                    return (false, $"网络异常：{ex.Message}", Array.Empty<CalendarIcsEvent>());
            }
        }

        var events = ParseIcsEvents(raw);
        return (true, $"已同步 {events.Count} 条日程/节假日", events);
    }

    private static IReadOnlyList<CalendarIcsEvent> ParseIcsEvents(string rawIcs)
    {
        // Unfold RFC 5545 folded lines
        string unfolded = Regex.Replace(rawIcs, @"\r?\n[ \t]", "");
        var results = new List<CalendarIcsEvent>();
        bool inEvent = false;
        string? dtStart = null;
        string? dtEnd = null;
        string? summary = null;

        foreach (var line in unfolded.Split(new[] { "\r\n", "\n" }, StringSplitOptions.RemoveEmptyEntries))
        {
            if (line.Equals("BEGIN:VEVENT", StringComparison.OrdinalIgnoreCase))
            {
                inEvent = true;
                dtStart = dtEnd = summary = null;
                continue;
            }

            if (line.Equals("END:VEVENT", StringComparison.OrdinalIgnoreCase))
            {
                if (inEvent && !string.IsNullOrWhiteSpace(dtStart) && !string.IsNullOrWhiteSpace(summary))
                {
                    AppendExpandedEventDays(results, dtStart, dtEnd, summary);
                }
                inEvent = false;
                continue;
            }

            if (!inEvent) continue;
            int colon = line.IndexOf(':');
            if (colon <= 0) continue;

            string keyPart = line[..colon];
            string valPart = line[(colon + 1)..].Trim();
            string propName = keyPart.Split(';')[0].ToUpperInvariant();

            if (propName == "DTSTART") dtStart = valPart;
            else if (propName == "DTEND") dtEnd = valPart;
            else if (propName == "SUMMARY") summary = valPart.Replace(@"\,", ",").Replace(@"\;", ";").Replace(@"\n", " ");
        }

        return results;
    }

    private static void AppendExpandedEventDays(List<CalendarIcsEvent> list, string rawStart, string? rawEnd, string summary)
    {
        if (!TryParseIcsDate(rawStart, out DateTime startDt)) return;
        DateTime endDt = startDt.AddDays(1);
        if (!string.IsNullOrWhiteSpace(rawEnd) && TryParseIcsDate(rawEnd, out DateTime parsedEnd) && parsedEnd > startDt)
        {
            // All-day DTEND in RFC 5545 is exclusive; cap multi-day expansion at 14 days
            int spanDays = Math.Min(14, Math.Max(1, (int)(parsedEnd.Date - startDt.Date).TotalDays));
            endDt = startDt.Date.AddDays(spanDays);
        }

        string badge = "";
        if (summary.Contains("补班") || summary.Contains("上班") || summary.Contains("调休上班"))
            badge = "work";
        else if (summary.Contains("休") || summary.Contains("假") || summary.Contains("春节") || summary.Contains("国庆")
                 || summary.Contains("元旦") || summary.Contains("清明") || summary.Contains("劳动") || summary.Contains("端午") || summary.Contains("中秋"))
            badge = "rest";

        string cleanSummary = Regex.Replace(summary, @"[\(（]?(休|班|放假|补班|调休)[\)）]?", "").Trim();
        if (string.IsNullOrWhiteSpace(cleanSummary)) cleanSummary = summary;

        for (var d = startDt.Date; d < endDt.Date; d = d.AddDays(1))
        {
            if (d.Year < DateTime.Now.Year - 1 || d.Year > DateTime.Now.Year + 2) continue;
            list.Add(new CalendarIcsEvent(d.ToString("yyyy-MM-dd"), cleanSummary, badge));
        }
    }

    private static bool TryParseIcsDate(string val, out DateTime dt)
    {
        dt = default;
        if (val.Length < 8) return false;
        string ymd = val[..8];
        return DateTime.TryParseExact(ymd, "yyyyMMdd", CultureInfo.InvariantCulture, DateTimeStyles.None, out dt);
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

    public IReadOnlyList<string> ListLocalPhotoUrls(string? cacheDirectory = null)
    {
        lock (_photoLock)
        {
            _photoTokenToPath.Clear();
            bool hasExplicitRefs = _referencedPhotoFiles.Any(f => !string.IsNullOrWhiteSpace(f) && File.Exists(f));
            List<string> candidates;
            if (hasExplicitRefs)
            {
                candidates = _referencedPhotoFiles.Take(24).ToList();
            }
            else if (Directory.Exists(DefaultPhotosDirectory))
            {
                string[] exts = [".jpg", ".jpeg", ".png", ".webp", ".bmp"];
                try
                {
                    candidates = Directory.EnumerateFiles(DefaultPhotosDirectory)
                        .Where(f => exts.Contains(Path.GetExtension(f), StringComparer.OrdinalIgnoreCase))
                        .OrderByDescending(File.GetLastWriteTimeUtc)
                        .Take(16)
                        .ToList();
                }
                catch
                {
                    candidates = new List<string>();
                }
            }
            else
            {
                candidates = new List<string>();
            }

            if (!string.IsNullOrWhiteSpace(cacheDirectory))
            {
                Directory.CreateDirectory(cacheDirectory);
            }

            var urls = new List<string>();
            var activeCacheFiles = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            foreach (var fullPath in candidates)
            {
                if (string.IsNullOrWhiteSpace(fullPath) || !File.Exists(fullPath))
                {
                    urls.Add(string.Empty);
                    continue;
                }
                try
                {
                    long ticks = File.GetLastWriteTimeUtc(fullPath).Ticks;
                    string token = $"{ShortHash(fullPath)}_{ticks:x}";
                    _photoTokenToPath[token] = fullPath;

                    if (!string.IsNullOrWhiteSpace(cacheDirectory))
                    {
                        string cachedName = EnsureCachedPhotoThumbnail(fullPath, cacheDirectory, token);
                        if (!string.IsNullOrEmpty(cachedName))
                        {
                            activeCacheFiles.Add(cachedName);
                            urls.Add($"https://photos.minusone.local/{Uri.EscapeDataString(cachedName)}");
                            continue;
                        }
                    }

                    urls.Add($"https://photos.minusone.local/{token}.jpg");
                }
                catch
                {
                    urls.Add(string.Empty);
                }
            }

            // 清理已移除图片的旧缓存缩略图，保持 cache 目录轻量
            if (!string.IsNullOrWhiteSpace(cacheDirectory) && activeCacheFiles.Count > 0)
            {
                try
                {
                    foreach (var file in Directory.EnumerateFiles(cacheDirectory))
                    {
                        var name = Path.GetFileName(file);
                        if (!activeCacheFiles.Contains(name))
                        {
                            try { File.Delete(file); } catch { }
                        }
                    }
                }
                catch { }
            }

            return urls;
        }
    }

    private static string EnsureCachedPhotoThumbnail(string sourcePath, string cacheDirectory, string token)
    {
        string ext = Path.GetExtension(sourcePath).ToLowerInvariant();
        bool isWebp = ext == ".webp";
        string targetName = isWebp ? $"{token}.webp" : $"{token}.jpg";
        string targetPath = Path.Combine(cacheDirectory, targetName);

        if (File.Exists(targetPath) && new FileInfo(targetPath).Length > 0)
            return targetName;

        try
        {
            // WebP 直接只读复制缓存（System.Drawing 不原生解码 WebP）
            if (isWebp)
            {
                File.Copy(sourcePath, targetPath, overwrite: true);
                return targetName;
            }

            using var src = System.Drawing.Image.FromFile(sourcePath);
            const int maxSide = 720;
            int w = src.Width;
            int h = src.Height;
            if (w <= 0 || h <= 0) return string.Empty;

            if (w > maxSide || h > maxSide)
            {
                double scale = Math.Min((double)maxSide / w, (double)maxSide / h);
                w = Math.Max(1, (int)Math.Round(w * scale));
                h = Math.Max(1, (int)Math.Round(h * scale));
            }

            using var bmp = new System.Drawing.Bitmap(w, h);
            using (var g = System.Drawing.Graphics.FromImage(bmp))
            {
                g.CompositingQuality = System.Drawing.Drawing2D.CompositingQuality.HighQuality;
                g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                g.SmoothingMode = System.Drawing.Drawing2D.SmoothingMode.HighQuality;
                g.DrawImage(src, 0, 0, w, h);
            }

            var tmp = targetPath + ".tmp";
            bmp.Save(tmp, System.Drawing.Imaging.ImageFormat.Jpeg);
            File.Move(tmp, targetPath, overwrite: true);
            return targetName;
        }
        catch
        {
            // 回退：直接按原扩展名只读复制到缓存目录
            try
            {
                string fallbackName = $"{token}{(string.IsNullOrEmpty(ext) ? ".jpg" : ext)}";
                string fallbackPath = Path.Combine(cacheDirectory, fallbackName);
                File.Copy(sourcePath, fallbackPath, overwrite: true);
                return fallbackName;
            }
            catch
            {
                return string.Empty;
            }
        }
    }

    public bool TryReadRegisteredPhotoBytes(string token, out byte[] bytes, out string contentType)
    {
        bytes = Array.Empty<byte>();
        contentType = "image/jpeg";

        string? fullPath;
        lock (_photoLock)
        {
            if (!_photoTokenToPath.TryGetValue(token, out fullPath) || string.IsNullOrWhiteSpace(fullPath))
                return false;
        }

        if (!File.Exists(fullPath)) return false;

        try
        {
            var fi = new FileInfo(fullPath);
            if (fi.Length <= 0 || fi.Length > 25 * 1024 * 1024)
                return false;

            using var fs = new FileStream(fullPath, FileMode.Open, FileAccess.Read, FileShare.ReadWrite);
            bytes = new byte[fi.Length];
            int offset = 0;
            while (offset < bytes.Length)
            {
                int r = fs.Read(bytes, offset, bytes.Length - offset);
                if (r <= 0) break;
                offset += r;
            }

            contentType = Path.GetExtension(fullPath).ToLowerInvariant() switch
            {
                ".png" => "image/png",
                ".webp" => "image/webp",
                ".bmp" => "image/bmp",
                ".gif" => "image/gif",
                _ => "image/jpeg"
            };
            return true;
        }
        catch
        {
            return false;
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

    private static string ShortHash(string input)
    {
        var bytes = SHA256.HashData(Encoding.UTF8.GetBytes(input));
        return Convert.ToHexString(bytes)[..12].ToLowerInvariant();
    }

    private static MediaSnapshot EmptyMedia() =>
        new(false, "", "系统媒体", "未在播放", "打开音乐播放器即可联动", "", false, 0, 0, 0, "0:00", "0:00", null, Array.Empty<MediaSessionItem>());

    private static string FormatMmSs(double seconds)
    {
        if (seconds <= 0 || double.IsNaN(seconds)) return "0:00";
        var ts = TimeSpan.FromSeconds(seconds);
        return $"{(int)ts.TotalMinutes}:{ts.Seconds:00}";
    }
}
