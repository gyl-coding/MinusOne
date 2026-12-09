using System.Text.Json;

namespace MinusOne.Services;

/// <summary>
/// Store-compliant storage abstraction.
/// Standalone / portable installations store everything under &lt;InstallDir&gt;\Data\
/// (MSIX / read-only folders automatically fall back to LocalFolder):
/// - Global settings:        Data\settings.json
/// - Per-plugin directory:   Data\Plugins\&lt;pluginId&gt;\config.json &amp; cache\
/// - Per-widget directory:   Data\Widgets\&lt;widgetId&gt;\config.json &amp; cache\
/// </summary>
public interface IStorageService
{
    string DataDirectory { get; }
    Task<T?> LoadAsync<T>(string fileName) where T : class;
    Task SaveAsync<T>(string fileName, T data) where T : class;
    T? LoadSync<T>(string fileName) where T : class;
    void SaveSync<T>(string fileName, T data) where T : class;

    string GetPluginDirectory(string pluginId);
    string GetPluginCacheDirectory(string pluginId);
    string GetWidgetDirectory(string widgetType);
    string GetWidgetCacheDirectory(string widgetType);

    JsonElement? LoadScopedConfig(bool isPlugin, string scopeId);
    void SaveScopedConfig(bool isPlugin, string scopeId, JsonElement data);
    Dictionary<string, JsonElement> LoadAllScopedConfigs(bool isPlugin);

    string? LoadScopedCacheText(bool isPlugin, string scopeId, string cacheKey);
    void SaveScopedCacheText(bool isPlugin, string scopeId, string cacheKey, string content);
}
