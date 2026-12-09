using System.IO;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace MinusOne.Services;

public sealed class StorageService : IStorageService
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Converters = { new JsonStringEnumConverter() }
    };

    public string DataDirectory { get; }

    public StorageService()
    {
        DataDirectory = ResolveDataDirectory();
        Directory.CreateDirectory(DataDirectory);
    }

    private static string ResolveDataDirectory()
    {
        // 1. If running inside an MSIX Store package (read-only WindowsApps dir), use LocalFolder.
        try
        {
            var localFolder = global::Windows.Storage.ApplicationData.Current.LocalFolder.Path;
            if (!string.IsNullOrWhiteSpace(localFolder))
                return localFolder;
        }
        catch
        {
            // Not running inside MSIX package -> standalone / portable installation.
        }

        // 2. Standalone / portable mode: store all user data inside <InstallDir>\Data\
        var portableDataDir = Path.Combine(AppContext.BaseDirectory, "Data");
        if (CanWriteDirectory(portableDataDir))
        {
            return portableDataDir;
        }

        // 3. Fallback only if installed to a read-only folder (e.g. C:\Program Files\)
        var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        return Path.Combine(localAppData, "MinusOne");
    }

    private static bool CanWriteDirectory(string dir)
    {
        try
        {
            Directory.CreateDirectory(dir);
            var probe = Path.Combine(dir, $".write_test_{Environment.ProcessId}.tmp");
            File.WriteAllText(probe, "ok");
            File.Delete(probe);
            return true;
        }
        catch
        {
            return false;
        }
    }

    private string GetFilePath(string fileName)
    {
        var full = Path.Combine(DataDirectory, fileName);
        var dir = Path.GetDirectoryName(full);
        if (!string.IsNullOrEmpty(dir))
        {
            Directory.CreateDirectory(dir);
        }
        return full;
    }

    private static string SanitizeSegment(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return "unknown";
        var invalid = Path.GetInvalidFileNameChars();
        var chars = raw.Trim()
            .Select(ch => invalid.Contains(ch) || ch is '/' or '\\' ? '_' : ch)
            .ToArray();
        var cleaned = new string(chars).Trim('.');
        return string.IsNullOrWhiteSpace(cleaned) ? "unknown" : cleaned;
    }

    public string GetPluginDirectory(string pluginId)
    {
        var dir = Path.Combine(DataDirectory, "Plugins", SanitizeSegment(pluginId));
        Directory.CreateDirectory(dir);
        return dir;
    }

    public string GetPluginCacheDirectory(string pluginId)
    {
        var dir = Path.Combine(GetPluginDirectory(pluginId), "cache");
        Directory.CreateDirectory(dir);
        return dir;
    }

    public string GetWidgetDirectory(string widgetType)
    {
        var dir = Path.Combine(DataDirectory, "Widgets", SanitizeSegment(widgetType));
        Directory.CreateDirectory(dir);
        return dir;
    }

    public string GetWidgetCacheDirectory(string widgetType)
    {
        var dir = Path.Combine(GetWidgetDirectory(widgetType), "cache");
        Directory.CreateDirectory(dir);
        return dir;
    }

    public JsonElement? LoadScopedConfig(bool isPlugin, string scopeId)
    {
        var dir = isPlugin ? GetPluginDirectory(scopeId) : GetWidgetDirectory(scopeId);
        var path = Path.Combine(dir, "config.json");
        if (!File.Exists(path)) return null;

        try
        {
            using var doc = JsonDocument.Parse(File.ReadAllText(path));
            return doc.RootElement.Clone();
        }
        catch
        {
            return null;
        }
    }

    public void SaveScopedConfig(bool isPlugin, string scopeId, JsonElement data)
    {
        var dir = isPlugin ? GetPluginDirectory(scopeId) : GetWidgetDirectory(scopeId);
        var path = Path.Combine(dir, "config.json");
        var tempPath = path + ".tmp";
        var json = JsonSerializer.Serialize(data, JsonOptions);
        File.WriteAllText(tempPath, json);
        File.Move(tempPath, path, overwrite: true);
    }

    public Dictionary<string, JsonElement> LoadAllScopedConfigs(bool isPlugin)
    {
        var result = new Dictionary<string, JsonElement>(StringComparer.OrdinalIgnoreCase);
        var root = Path.Combine(DataDirectory, isPlugin ? "Plugins" : "Widgets");
        if (!Directory.Exists(root)) return result;

        foreach (var subDir in Directory.EnumerateDirectories(root))
        {
            var cfgPath = Path.Combine(subDir, "config.json");
            if (!File.Exists(cfgPath)) continue;

            try
            {
                using var doc = JsonDocument.Parse(File.ReadAllText(cfgPath));
                result[Path.GetFileName(subDir)] = doc.RootElement.Clone();
            }
            catch
            {
                // Ignore corrupted single config file so startup stays resilient
            }
        }

        return result;
    }

    public string? LoadScopedCacheText(bool isPlugin, string scopeId, string cacheKey)
    {
        var cacheDir = isPlugin ? GetPluginCacheDirectory(scopeId) : GetWidgetCacheDirectory(scopeId);
        var path = Path.Combine(cacheDir, SanitizeSegment(cacheKey));
        if (!File.Exists(path)) return null;

        try
        {
            return File.ReadAllText(path);
        }
        catch
        {
            return null;
        }
    }

    public void SaveScopedCacheText(bool isPlugin, string scopeId, string cacheKey, string content)
    {
        var cacheDir = isPlugin ? GetPluginCacheDirectory(scopeId) : GetWidgetCacheDirectory(scopeId);
        var path = Path.Combine(cacheDir, SanitizeSegment(cacheKey));
        var tempPath = path + ".tmp";
        File.WriteAllText(tempPath, content ?? string.Empty);
        File.Move(tempPath, path, overwrite: true);
    }

    public async Task<T?> LoadAsync<T>(string fileName) where T : class
    {
        var path = GetFilePath(fileName);
        if (!File.Exists(path)) return null;

        try
        {
            await using var stream = File.OpenRead(path);
            return await JsonSerializer.DeserializeAsync<T>(stream, JsonOptions);
        }
        catch
        {
            return null;
        }
    }

    public async Task SaveAsync<T>(string fileName, T data) where T : class
    {
        var path = GetFilePath(fileName);
        var tempPath = path + ".tmp";
        await using (var stream = File.Create(tempPath))
        {
            await JsonSerializer.SerializeAsync(stream, data, JsonOptions);
        }
        File.Move(tempPath, path, overwrite: true);
    }

    public T? LoadSync<T>(string fileName) where T : class
    {
        var path = GetFilePath(fileName);
        if (!File.Exists(path)) return null;

        try
        {
            var json = File.ReadAllText(path);
            return JsonSerializer.Deserialize<T>(json, JsonOptions);
        }
        catch
        {
            return null;
        }
    }

    public void SaveSync<T>(string fileName, T data) where T : class
    {
        var path = GetFilePath(fileName);
        var tempPath = path + ".tmp";
        var json = JsonSerializer.Serialize(data, JsonOptions);
        File.WriteAllText(tempPath, json);
        File.Move(tempPath, path, overwrite: true);
    }
}
