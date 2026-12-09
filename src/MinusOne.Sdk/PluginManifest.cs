namespace MinusOne.Sdk;

/// <summary>
/// Lightweight metadata read from plugin.json WITHOUT loading or executing the plugin code.
/// Used to display all available plugins in the picker while keeping unplaced plugins at 0 RAM / 0 CPU.
/// </summary>
public sealed class PluginManifest
{
    public string Id { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    public string Version { get; set; } = "1.0.0";
    public string Author { get; set; } = string.Empty;
    public WidgetSize DefaultSize { get; set; } = WidgetSize.Small;
    public bool IsProOnly { get; set; }
    /// <summary>Web plugin ES module entry (e.g. "widget.js") served lazily on placement.</summary>
    public string WebEntry { get; set; } = "widget.js";
    /// <summary>Optional ISO-8601 development timestamp used for chronological library ordering.</summary>
    public string CreatedAt { get; set; } = string.Empty;
    /// <summary>Optional legacy .NET assembly entry.</summary>
    public string Assembly { get; set; } = string.Empty;
    public string EntryType { get; set; } = string.Empty;
}
