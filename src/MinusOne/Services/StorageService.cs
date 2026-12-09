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

    private string GetFilePath(string fileName) => Path.Combine(DataDirectory, fileName);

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
