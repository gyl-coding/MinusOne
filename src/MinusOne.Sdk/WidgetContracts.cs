using System.Windows;

namespace MinusOne.Sdk;

/// <summary>
/// Visibility-driven widget lifecycle.
/// Widgets MUST pause all timers/polling in OnDeactivated() and release resources in Dispose()
/// so unplaced or hidden widgets consume zero background CPU/memory.
/// </summary>
public interface IWidgetContent : IDisposable
{
    void ApplySize(WidgetSize size);
    void OnActivated();
    void OnDeactivated();

    void IDisposable.Dispose() => OnDeactivated();
}

/// <summary>
/// Host context passed to a plugin only when the user actually places it onto the sidebar.
/// </summary>
public interface IWidgetHostContext
{
    string InstanceId { get; }
    IDictionary<string, string> Config { get; }
    void SaveConfig();
}

/// <summary>
/// Entry point implemented by every external widget plugin DLL.
/// </summary>
public interface IWidgetPlugin
{
    string Id { get; }
    bool UsesCustomCardBackground => false;
    (UIElement Visual, IWidgetContent Lifecycle) CreateWidget(IWidgetHostContext context);
}
