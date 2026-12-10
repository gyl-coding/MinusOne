using System.Collections.Specialized;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows.Media.Imaging;

namespace MinusOne.Services;

public sealed class ClipboardRecordItem
{
    public string Id { get; set; } = string.Empty;
    public string Kind { get; set; } = "text"; // "text" | "image" | "files"
    public string Text { get; set; } = string.Empty;
    public string Preview { get; set; } = string.Empty;
    public string? ThumbDataUrl { get; set; }
    public string? CacheFile { get; set; }
    public List<string>? Files { get; set; }
    public bool Pinned { get; set; }
    public long TimeMs { get; set; }
}

public sealed class ClipboardPluginConfig
{
    public List<ClipboardRecordItem> Items { get; set; } = new();
}

/// <summary>
/// Zero-hook, zero-polling clipboard history manager backed by Win32 AddClipboardFormatListener (WM_CLIPBOARDUPDATE).
/// Stores up to 50 recent records in Data\Plugins\plugin.clipboard\config.json and image files in Data\Plugins\plugin.clipboard\cache\.
/// </summary>
public sealed class ClipboardHistoryService
{
    public const int MaxRecords = 50;
    public const int WM_CLIPBOARDUPDATE = 0x031D;
    private const string PluginId = "plugin.clipboard";
    private const int MaxSingleTextChars = 32768;

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true
    };

    private readonly IStorageService _storage;
    private readonly List<ClipboardRecordItem> _items = new();
    private DateTimeOffset _suppressUntilUtc = DateTimeOffset.MinValue;
    private uint _lastSeqNum;
    private IntPtr _registeredHwnd;

    public event Action<IReadOnlyList<ClipboardRecordItem>>? HistoryChanged;

    public IReadOnlyList<ClipboardRecordItem> Items => _items;

    public ClipboardHistoryService(IStorageService storage)
    {
        _storage = storage;
        LoadFromDisk();
    }

    public void AttachToWindow(IntPtr hwnd)
    {
        if (hwnd == IntPtr.Zero || _registeredHwnd == hwnd) return;
        _registeredHwnd = hwnd;
        try
        {
            AddClipboardFormatListener(hwnd);
        }
        catch (Exception ex)
        {
            Log.Warn($"注册剪切板监听失败：{ex.Message}");
        }
    }

    public void Detach()
    {
        if (_registeredHwnd != IntPtr.Zero)
        {
            try { RemoveClipboardFormatListener(_registeredHwnd); } catch { }
            _registeredHwnd = IntPtr.Zero;
        }
    }

    public void SuppressNextCapture(int milliseconds = 700)
    {
        _suppressUntilUtc = DateTimeOffset.UtcNow.AddMilliseconds(milliseconds);
    }

    public void OnClipboardUpdated()
    {
        if (DateTimeOffset.UtcNow < _suppressUntilUtc)
            return;

        uint seq = GetClipboardSequenceNumber();
        if (seq != 0 && seq == _lastSeqNum)
            return;
        _lastSeqNum = seq;

        try
        {
            // 1) Text
            if (System.Windows.Clipboard.ContainsText())
            {
                string raw = System.Windows.Clipboard.GetText();
                if (string.IsNullOrWhiteSpace(raw)) return;

                if (raw.Length > MaxSingleTextChars)
                {
                    raw = raw[..MaxSingleTextChars];
                }

                string preview = BuildSingleLinePreview(raw, 140);
                UpsertRecord(new ClipboardRecordItem
                {
                    Id = NewId(),
                    Kind = "text",
                    Text = raw,
                    Preview = preview,
                    TimeMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                }, matchExisting: x => x.Kind == "text" && string.Equals(x.Text, raw, StringComparison.Ordinal));
                return;
            }

            // 2) File Drop List
            if (System.Windows.Clipboard.ContainsFileDropList())
            {
                var drop = System.Windows.Clipboard.GetFileDropList();
                var files = drop.Cast<string>().Where(f => !string.IsNullOrWhiteSpace(f)).Take(20).ToList();
                if (files.Count == 0) return;

                string firstName = Path.GetFileName(files[0].TrimEnd('\\', '/'));
                if (string.IsNullOrWhiteSpace(firstName)) firstName = files[0];
                string preview = files.Count == 1 ? $"[文件] {firstName}" : $"[文件] {firstName} 等 {files.Count} 项";
                string joined = string.Join("\n", files);

                UpsertRecord(new ClipboardRecordItem
                {
                    Id = NewId(),
                    Kind = "files",
                    Text = joined,
                    Preview = preview,
                    Files = files,
                    TimeMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                }, matchExisting: x => x.Kind == "files" && string.Equals(x.Text, joined, StringComparison.OrdinalIgnoreCase));
                return;
            }

            // 3) Image / Screenshot
            if (System.Windows.Clipboard.ContainsImage())
            {
                var bmpSrc = System.Windows.Clipboard.GetImage();
                if (bmpSrc is null || bmpSrc.PixelWidth <= 0 || bmpSrc.PixelHeight <= 0)
                    return;

                string id = NewId();
                string cacheFileName = $"{id}.png";
                string cacheDir = _storage.GetPluginCacheDirectory(PluginId);
                string fullPngPath = Path.Combine(cacheDir, cacheFileName);

                using (var fs = new FileStream(fullPngPath, FileMode.Create, FileAccess.Write))
                {
                    var encoder = new PngBitmapEncoder();
                    encoder.Frames.Add(BitmapFrame.Create(bmpSrc));
                    encoder.Save(fs);
                }

                string? thumbUrl = BuildThumbnailDataUrl(fullPngPath);
                UpsertRecord(new ClipboardRecordItem
                {
                    Id = id,
                    Kind = "image",
                    Text = $"[图片 {bmpSrc.PixelWidth}×{bmpSrc.PixelHeight}]",
                    Preview = $"图片截图 ({bmpSrc.PixelWidth}×{bmpSrc.PixelHeight})",
                    CacheFile = cacheFileName,
                    ThumbDataUrl = thumbUrl,
                    TimeMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
                }, matchExisting: null);
            }
        }
        catch
        {
            // Another process temporarily holds the clipboard lock -> ignore quietly
        }
    }

    public bool CopyItemToSystemClipboard(string id)
    {
        var item = _items.FirstOrDefault(x => x.Id == id);
        if (item is null) return false;

        try
        {
            SuppressNextCapture(800);

            if (item.Kind == "text")
            {
                System.Windows.Clipboard.SetDataObject(item.Text, true);
            }
            else if (item.Kind == "files" && item.Files is { Count: > 0 })
            {
                var col = new StringCollection();
                foreach (var f in item.Files)
                {
                    if (File.Exists(f) || Directory.Exists(f)) col.Add(f);
                }
                if (col.Count == 0)
                {
                    System.Windows.Clipboard.SetDataObject(item.Text, true);
                }
                else
                {
                    System.Windows.Clipboard.SetFileDropList(col);
                }
            }
            else if (item.Kind == "image" && !string.IsNullOrWhiteSpace(item.CacheFile))
            {
                string full = Path.Combine(_storage.GetPluginCacheDirectory(PluginId), item.CacheFile);
                if (!File.Exists(full)) return false;

                var bi = new BitmapImage();
                bi.BeginInit();
                bi.CacheOption = BitmapCacheOption.OnLoad;
                bi.UriSource = new Uri(full);
                bi.EndInit();
                bi.Freeze();
                System.Windows.Clipboard.SetImage(bi);
            }
            else
            {
                return false;
            }

            _lastSeqNum = GetClipboardSequenceNumber();
            return true;
        }
        catch (Exception ex)
        {
            Log.Warn($"回填剪切板失败：{ex.Message}");
            return false;
        }
    }

    public void TogglePin(string id)
    {
        var item = _items.FirstOrDefault(x => x.Id == id);
        if (item is null) return;
        item.Pinned = !item.Pinned;
        SortItemsInPlace();
        SaveToDisk();
        HistoryChanged?.Invoke(_items);
    }

    public void DeleteItem(string id)
    {
        int idx = _items.FindIndex(x => x.Id == id);
        if (idx < 0) return;
        var removed = _items[idx];
        _items.RemoveAt(idx);
        DeleteCachedImageIfPresent(removed);
        SaveToDisk();
        HistoryChanged?.Invoke(_items);
    }

    public void ClearUnpinned()
    {
        var toRemove = _items.Where(x => !x.Pinned).ToList();
        if (toRemove.Count == 0) return;
        foreach (var r in toRemove)
        {
            _items.Remove(r);
            DeleteCachedImageIfPresent(r);
        }
        SaveToDisk();
        HistoryChanged?.Invoke(_items);
    }

    private void UpsertRecord(ClipboardRecordItem incoming, Func<ClipboardRecordItem, bool>? matchExisting)
    {
        if (matchExisting is not null)
        {
            int existIdx = _items.FindIndex(x => matchExisting(x));
            if (existIdx >= 0)
            {
                var existing = _items[existIdx];
                existing.TimeMs = incoming.TimeMs;
                _items.RemoveAt(existIdx);
                _items.Insert(0, existing);
                SortItemsInPlace();
                SaveToDisk();
                HistoryChanged?.Invoke(_items);
                return;
            }
        }

        _items.Insert(0, incoming);
        SortItemsInPlace();

        // Cap total records strictly at MaxRecords (50), evicting oldest unpinned first
        while (_items.Count > MaxRecords)
        {
            int victimIdx = _items.FindLastIndex(x => !x.Pinned);
            if (victimIdx < 0) victimIdx = _items.Count - 1;
            var victim = _items[victimIdx];
            _items.RemoveAt(victimIdx);
            DeleteCachedImageIfPresent(victim);
        }

        SaveToDisk();
        HistoryChanged?.Invoke(_items);
    }

    private void SortItemsInPlace()
    {
        var sorted = _items
            .OrderByDescending(x => x.Pinned)
            .ThenByDescending(x => x.TimeMs)
            .ToList();
        _items.Clear();
        _items.AddRange(sorted);
    }

    private void DeleteCachedImageIfPresent(ClipboardRecordItem item)
    {
        if (string.IsNullOrWhiteSpace(item.CacheFile)) return;
        try
        {
            string full = Path.Combine(_storage.GetPluginCacheDirectory(PluginId), item.CacheFile);
            if (File.Exists(full)) File.Delete(full);
        }
        catch { }
    }

    private void LoadFromDisk()
    {
        try
        {
            var cfgEl = _storage.LoadScopedConfig(isPlugin: true, PluginId);
            if (cfgEl is null || cfgEl.Value.ValueKind != JsonValueKind.Object) return;
            var parsed = JsonSerializer.Deserialize<ClipboardPluginConfig>(cfgEl.Value.GetRawText(), JsonOpts);
            if (parsed?.Items is { Count: > 0 })
            {
                _items.Clear();
                _items.AddRange(parsed.Items.Take(MaxRecords));
                SortItemsInPlace();
            }
        }
        catch { }
    }

    private void SaveToDisk()
    {
        try
        {
            var payload = new ClipboardPluginConfig { Items = _items };
            var el = JsonSerializer.SerializeToElement(payload, JsonOpts);
            _storage.SaveScopedConfig(isPlugin: true, PluginId, el);
        }
        catch { }
    }

    private static string BuildSingleLinePreview(string raw, int maxLen)
    {
        var sb = new System.Text.StringBuilder(Math.Min(raw.Length, maxLen + 8));
        bool prevWs = false;
        foreach (char ch in raw.Trim())
        {
            if (char.IsWhiteSpace(ch))
            {
                if (!prevWs)
                {
                    sb.Append(' ');
                    prevWs = true;
                }
            }
            else
            {
                sb.Append(ch);
                prevWs = false;
                if (sb.Length >= maxLen) break;
            }
        }
        return sb.ToString();
    }

    private static string? BuildThumbnailDataUrl(string pngPath)
    {
        try
        {
            using var orig = Image.FromFile(pngPath);
            int maxW = 140;
            int maxH = 64;
            double scale = Math.Min(1.0, Math.Min((double)maxW / orig.Width, (double)maxH / orig.Height));
            int w = Math.Max(1, (int)Math.Round(orig.Width * scale));
            int h = Math.Max(1, (int)Math.Round(orig.Height * scale));
            using var bmp = new Bitmap(w, h);
            using (var g = Graphics.FromImage(bmp))
            {
                g.InterpolationMode = System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
                g.DrawImage(orig, 0, 0, w, h);
            }
            using var ms = new MemoryStream();
            bmp.Save(ms, ImageFormat.Jpeg);
            return "data:image/jpeg;base64," + Convert.ToBase64String(ms.ToArray());
        }
        catch
        {
            return null;
        }
    }

    private static string NewId() => $"cb_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}_{Guid.NewGuid().ToString("N")[..4]}";

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool AddClipboardFormatListener(IntPtr hwnd);

    [DllImport("user32.dll", SetLastError = true)]
    private static extern bool RemoveClipboardFormatListener(IntPtr hwnd);

    [DllImport("user32.dll")]
    private static extern uint GetClipboardSequenceNumber();
}
