using MinusOne.Models;

namespace MinusOne.Services;

/// <summary>
/// Licensing abstraction supporting WeChat QR payment -> activation key flow.
/// Decoupled from UI so you can later plug in Ed25519 offline signature verification
/// or your own backend activation API without touching widget code.
/// </summary>
public interface ILicenseService
{
    LicenseStatus Current { get; }
    event EventHandler<LicenseStatus>? StatusChanged;

    Task<LicenseStatus> LoadAsync();
    Task<(bool Success, string Message)> ActivateAsync(string rawCode);
    Task DeactivateAsync();
}
