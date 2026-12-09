namespace MinusOne.Services;

/// <summary>
/// Store-compliant storage abstraction.
/// Never writes to the installation directory (which is read-only under MSIX).
/// Always writes to LocalAppData / ApplicationData.Current.LocalFolder.
/// </summary>
public interface IStorageService
{
    string DataDirectory { get; }
    Task<T?> LoadAsync<T>(string fileName) where T : class;
    Task SaveAsync<T>(string fileName, T data) where T : class;
    T? LoadSync<T>(string fileName) where T : class;
    void SaveSync<T>(string fileName, T data) where T : class;
}
