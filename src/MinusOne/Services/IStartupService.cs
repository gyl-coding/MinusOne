namespace MinusOne.Services;

/// <summary>
/// Store-compliant startup registration abstraction.
/// Uses Windows.ApplicationModel.StartupTask under MSIX, and HKCU\...\Run when unpackaged.
/// Never auto-enables on first run without explicit user opt-in.
/// </summary>
public interface IStartupService
{
    bool IsPackaged { get; }
    Task<bool> IsEnabledAsync();
    Task<(bool Success, string Message)> SetEnabledAsync(bool enabled);
}
