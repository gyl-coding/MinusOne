using System.IO;
using System.Text.Json;
using System.Text.Json.Serialization;
using MinusOne.Services;

namespace MinusOne.Plugins;

public sealed record WebPluginDescriptor(
    string Id,
    string Name,
    string Description,
    string Version,
    string Author,
    WidgetSize DefaultSize,
    bool IsProOnly,
    string SlotName,
    string EntryUrl,
    bool IsUserPlugin,
    long CreatedUnixMs);

/// <summary>
/// Discovers web widget plugins from:
/// 1) Built-in plugin directory: &lt;AppDir&gt;\Plugins\
/// 2) User plugin directory:     &lt;LocalFolder&gt;\Plugins\ (under MSIX) or unified &lt;AppDir&gt;\Plugins\ (portable)
///
/// Key guarantee:
/// - Discovery ONLY reads lightweight plugin.json metadata (zero JS execution, zero RAM/CPU).
/// - The widget library displays ALL discovered plugins even when unloaded.
/// - A plugin's widget.js ES module is dynamically imported ONLY when placed onto the sidebar,
///   and torn down (unmount()) as soon as all its instances are removed.
/// </summary>
public sealed class WidgetPluginManager : IDisposable
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true,
        Converters = { new JsonStringEnumConverter() }
    };

    private readonly Dictionary<string, WebPluginDescriptor> _discovered = new(StringComparer.OrdinalIgnoreCase);

    public string BuiltInPluginsDirectory { get; }
    public string UserPluginsDirectory { get; }

    public WidgetPluginManager(IStorageService storage)
    {
        BuiltInPluginsDirectory = Path.Combine(AppContext.BaseDirectory, "Plugins");

        var installDataDir = Path.Combine(AppContext.BaseDirectory, "Data");
        bool isPortable = string.Equals(
            Path.GetFullPath(storage.DataDirectory).TrimEnd('\\'),
            Path.GetFullPath(installDataDir).TrimEnd('\\'),
            StringComparison.OrdinalIgnoreCase);

        UserPluginsDirectory = isPortable
            ? BuiltInPluginsDirectory
            : Path.Combine(storage.DataDirectory, "Plugins");

        Directory.CreateDirectory(BuiltInPluginsDirectory);
        Directory.CreateDirectory(UserPluginsDirectory);
        DiscoverAll();
    }

    public void DiscoverAll()
    {
        _discovered.Clear();
        ScanDirectory(BuiltInPluginsDirectory, "https://plugins.minusone.local/", isUserPlugin: false);
        if (!string.Equals(
                Path.GetFullPath(UserPluginsDirectory).TrimEnd('\\'),
                Path.GetFullPath(BuiltInPluginsDirectory).TrimEnd('\\'),
                StringComparison.OrdinalIgnoreCase))
        {
            ScanDirectory(UserPluginsDirectory, "https://userplugins.minusone.local/", isUserPlugin: true);
        }

        if (_discovered.Count == 0)
        {
            Log.Warn($"未发现任何可用插件（目录：{BuiltInPluginsDirectory}）");
        }
    }

    // 现有内置随包插件按真实开发完成时间先后固化顺序（先开发的排最前），后续新增插件按文件创建时间排在其后
    private static readonly Dictionary<string, long> KnownPluginDevTimestamps = new(StringComparer.OrdinalIgnoreCase)
    {
        ["plugin.quicklinks"] = new DateTimeOffset(2026, 12, 7, 17, 20, 7, TimeSpan.FromHours(8)).ToUnixTimeMilliseconds(),
        ["plugin.photos"]     = new DateTimeOffset(2026, 12, 7, 18,  1, 34, TimeSpan.FromHours(8)).ToUnixTimeMilliseconds(),
        ["plugin.shortcuts"]  = new DateTimeOffset(2026, 12, 7, 18,  2,  5, TimeSpan.FromHours(8)).ToUnixTimeMilliseconds(),
        ["plugin.reminders"]  = new DateTimeOffset(2026, 12, 7, 18,  2, 51, TimeSpan.FromHours(8)).ToUnixTimeMilliseconds(),
        ["plugin.music"]      = new DateTimeOffset(2026, 12, 7, 18,  3, 19, TimeSpan.FromHours(8)).ToUnixTimeMilliseconds(),
    };

    private void ScanDirectory(string rootDir, string baseUrl, bool isUserPlugin)
    {
        if (!Directory.Exists(rootDir)) return;

        foreach (var manifestFile in Directory.EnumerateFiles(rootDir, "plugin.json", SearchOption.AllDirectories))
        {
            try
            {
                var json = File.ReadAllText(manifestFile);
                var manifest = JsonSerializer.Deserialize<PluginManifest>(json, JsonOptions);
                if (manifest is null || string.IsNullOrWhiteSpace(manifest.Id))
                {
                    Log.Warn($"插件清单缺少 id，已跳过：{manifestFile}");
                    continue;
                }

                var pluginDir = Path.GetDirectoryName(manifestFile)!;
                var webEntry = string.IsNullOrWhiteSpace(manifest.WebEntry) ? "widget.js" : manifest.WebEntry;
                var entryPath = Path.Combine(pluginDir, webEntry);
                if (!File.Exists(entryPath))
                {
                    Log.Warn($"插件入口缺失，已跳过：{manifest.Id} -> {entryPath}");
                    continue;
                }

                var relDir = Path.GetRelativePath(rootDir, pluginDir).Replace('\\', '/').Trim('/');
                var entryUrl = $"{baseUrl}{relDir}/{webEntry.Replace('\\', '/')}";

                long createdUnixMs;
                if (!string.IsNullOrWhiteSpace(manifest.CreatedAt) &&
                    DateTimeOffset.TryParse(manifest.CreatedAt, out var parsedDto))
                {
                    createdUnixMs = parsedDto.ToUnixTimeMilliseconds();
                }
                else if (KnownPluginDevTimestamps.TryGetValue(manifest.Id, out var knownTs))
                {
                    createdUnixMs = knownTs;
                }
                else
                {
                    createdUnixMs = new DateTimeOffset(File.GetCreationTimeUtc(manifestFile)).ToUnixTimeMilliseconds();
                }

                _discovered[manifest.Id] = new WebPluginDescriptor(
                    Id: manifest.Id,
                    Name: manifest.Name,
                    Description: manifest.Description,
                    Version: manifest.Version,
                    Author: manifest.Author,
                    DefaultSize: manifest.DefaultSize,
                    IsProOnly: manifest.IsProOnly,
                    SlotName: relDir,
                    EntryUrl: entryUrl,
                    IsUserPlugin: isUserPlugin,
                    CreatedUnixMs: createdUnixMs);
            }
            catch (Exception ex)
            {
                // 第三方清单写坏了不该拖垮启动，但必须留痕，否则"组件不见了"无从排查
                Log.Warn($"插件清单解析失败，已跳过：{manifestFile} | {ex.GetType().Name}: {ex.Message}");
            }
        }
    }

    public IReadOnlyList<WebPluginDescriptor> GetDiscoveredPlugins() =>
        _discovered.Values
            .OrderBy(p => p.CreatedUnixMs)
            .ThenBy(p => p.Id, StringComparer.OrdinalIgnoreCase)
            .ToList();

    public void Dispose() { }
}
