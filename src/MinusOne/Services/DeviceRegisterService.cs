using System.IO;
using System.Net.Http;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using System.Threading;
using Microsoft.Win32;
using Timer = System.Threading.Timer;

namespace MinusOne.Services;

/// <summary>
/// 持久化在 Data\device-register.json 的设备注册状态。
/// </summary>
public sealed class DeviceRegisterState
{
    /// <summary>首次安装时间（本地时间，格式 yyyy-MM-dd HH:mm:ss）。</summary>
    public string FirstInstallTime { get; set; } = string.Empty;

    /// <summary>由 CPU + GPU + 内存生成的本机唯一号。</summary>
    public string DeviceId { get; set; } = string.Empty;

    /// <summary>是否已成功上报（服务端返回已插入或已存在后置为 true，之后永不再上报）。</summary>
    public bool Registered { get; set; }

    /// <summary>服务端返回的记录主键 ID。</summary>
    public string? RemoteId { get; set; }

    /// <summary>上次尝试上报的 UTC 毫秒时间戳（用于失败后间隔 24 小时重试）。</summary>
    public long LastAttemptUtcMs { get; set; }

    /// <summary>最近一次上报结果摘要（便于排障）。</summary>
    public string? LastResult { get; set; }
}

/// <summary>
/// 设备注册钩子服务：
/// - 采集首次安装时间、是否激活、本机唯一号（CPU + GPU + 内存生成）、系统版本与 App 版本号；
/// - 调用 POST https://xindong.cloud/timetable/api/device/register（免登录）；
/// - 服务端按 deviceId 去重：返回 code == 200（无论本次新插入还是已存在）后永久标记已注册，不再上报；
/// - 若网络异常或接口返回失败，则隔 24 小时重试一次；全部流程静默执行，零提权、零驱动、不阻塞主线程。
/// </summary>
public sealed class DeviceRegisterService : IDisposable
{
    private const string EndpointUrl = "https://xindong.cloud/timetable/api/device/register";
    private const string StateFileName = "device-register.json";
    private static readonly TimeSpan InitialDelay = TimeSpan.FromSeconds(5);
    private static readonly TimeSpan RetryInterval = TimeSpan.FromHours(24);

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        PropertyNameCaseInsensitive = true
    };

    private static readonly HttpClient Http = CreateHttpClient();

    private readonly IStorageService _storage;
    private readonly ILicenseService _license;
    private readonly SemaphoreSlim _opLock = new(1, 1);

    private DeviceRegisterState _state = new();
    private Timer? _timer;
    private bool _disposed;

    public DeviceRegisterService(IStorageService storage, ILicenseService license)
    {
        _storage = storage;
        _license = license;
    }

    private static HttpClient CreateHttpClient()
    {
        var client = new HttpClient
        {
            Timeout = TimeSpan.FromSeconds(10)
        };
        client.DefaultRequestHeaders.UserAgent.ParseAdd($"MinusOne/{GetAppVersion()}");
        client.DefaultRequestHeaders.Accept.ParseAdd("application/json");
        return client;
    }

    /// <summary>
    /// 启动钩子：加载本地状态，若尚未注册则延迟几秒执行首次上报或按 24 小时周期调度重试。
    /// 若已注册则直接返回，不创建任何后台定时器。
    /// </summary>
    public void Start()
    {
        if (_disposed) return;

        try
        {
            _state = _storage.LoadSync<DeviceRegisterState>(StateFileName) ?? new DeviceRegisterState();

            bool dirty = false;
            if (string.IsNullOrWhiteSpace(_state.FirstInstallTime))
            {
                _state.FirstInstallTime = ResolveFirstInstallTime();
                dirty = true;
            }

            if (string.IsNullOrWhiteSpace(_state.DeviceId))
            {
                _state.DeviceId = ComputeHardwareDeviceId();
                dirty = true;
            }

            if (dirty)
            {
                SaveStateSafe();
            }

            if (_state.Registered)
            {
                return;
            }

            ScheduleNextRun();
        }
        catch (Exception ex)
        {
            Log.Warn($"设备注册钩子初始化失败：{ex.GetType().Name}: {ex.Message}");
        }
    }

    private void ScheduleNextRun()
    {
        if (_disposed || _state.Registered) return;

        TimeSpan dueTime = InitialDelay;
        if (_state.LastAttemptUtcMs > 0)
        {
            var lastAttempt = DateTimeOffset.FromUnixTimeMilliseconds(_state.LastAttemptUtcMs);
            var elapsed = DateTimeOffset.UtcNow - lastAttempt;
            if (elapsed < RetryInterval)
            {
                dueTime = RetryInterval - elapsed;
                if (dueTime < InitialDelay)
                {
                    dueTime = InitialDelay;
                }
            }
        }

        _timer?.Dispose();
        _timer = new Timer(_ => _ = TryRegisterAsync(), null, dueTime, Timeout.InfiniteTimeSpan);
    }

    private async Task TryRegisterAsync()
    {
        if (_disposed || _state.Registered) return;
        if (!await _opLock.WaitAsync(0)) return;

        try
        {
            if (_disposed || _state.Registered) return;

            var payload = new DeviceRegisterRequest(
                DeviceId: Truncate(_state.DeviceId, 128),
                FirstInstallTime: _state.FirstInstallTime,
                Activated: _license.Current.IsPro ? 1 : 0,
                OsVersion: Truncate(GetOsVersion(), 128),
                AppVersion: Truncate(GetAppVersion(), 32));

            var json = JsonSerializer.Serialize(payload, JsonOptions);
            using var content = new StringContent(json, Encoding.UTF8, "application/json");
            using var resp = await Http.PostAsync(EndpointUrl, content).ConfigureAwait(false);
            var body = await resp.Content.ReadAsStringAsync().ConfigureAwait(false);

            if (!resp.IsSuccessStatusCode)
            {
                var snippet = string.IsNullOrWhiteSpace(body) ? string.Empty : $" | {Truncate(body.Trim(), 120)}";
                RecordFailure($"HTTP {(int)resp.StatusCode}{snippet}");
                return;
            }

            DeviceRegisterResponse? parsed = null;
            try
            {
                parsed = JsonSerializer.Deserialize<DeviceRegisterResponse>(body, JsonOptions);
            }
            catch (Exception parseEx)
            {
                RecordFailure($"响应解析失败：{parseEx.Message}");
                return;
            }

            if (parsed is not null && parsed.Code == 200 && parsed.Data is not null)
            {
                _state.Registered = true;
                _state.RemoteId = parsed.Data.Id;
                _state.LastAttemptUtcMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                _state.LastResult = parsed.Data.Created ? "created" : "already_exists";
                SaveStateSafe();

                StopTimer();
                Log.Info($"设备注册上报成功（id={parsed.Data.Id}，created={parsed.Data.Created}），后续不再上报");
                return;
            }

            var errCode = parsed?.Code.ToString() ?? "null";
            var errMsg = parsed?.Msg ?? "未知错误";
            RecordFailure($"业务失败 code={errCode}, msg={errMsg}");
        }
        catch (Exception ex)
        {
            RecordFailure($"{ex.GetType().Name}: {ex.Message}");
        }
        finally
        {
            _opLock.Release();
        }
    }

    private void RecordFailure(string reason)
    {
        _state.LastAttemptUtcMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        _state.LastResult = $"failed: {reason}";
        SaveStateSafe();

        Log.Warn($"设备注册上报失败（{reason}），将在 24 小时后重试");

        if (!_disposed && !_state.Registered)
        {
            _timer?.Dispose();
            _timer = new Timer(_ => _ = TryRegisterAsync(), null, RetryInterval, Timeout.InfiniteTimeSpan);
        }
    }

    private void SaveStateSafe()
    {
        try
        {
            _storage.SaveSync(StateFileName, _state);
        }
        catch (Exception ex)
        {
            Log.Warn($"保存设备注册状态失败：{ex.GetType().Name}: {ex.Message}");
        }
    }

    private void StopTimer()
    {
        try
        {
            _timer?.Dispose();
            _timer = null;
        }
        catch { }
    }

    /// <summary>
    /// 推算首次安装时间：若 Data\settings.json 已存在则取其较早的创建时间，否则取当前本地时间。
    /// </summary>
    private string ResolveFirstInstallTime()
    {
        var installTime = DateTime.Now;
        try
        {
            var settingsPath = Path.Combine(_storage.DataDirectory, "settings.json");
            if (File.Exists(settingsPath))
            {
                var created = File.GetCreationTime(settingsPath);
                if (created.Year >= 2020 && created < installTime)
                {
                    installTime = created;
                }
            }
        }
        catch { }

        return installTime.ToString("yyyy-MM-dd HH:mm:ss");
    }

    /// <summary>
    /// 基于 CPU + GPU + 物理内存生成稳定的本机唯一号（最长 128 字符，免提权、零外部进程）。
    /// </summary>
    internal static string ComputeHardwareDeviceId()
    {
        var cpu = GetCpuSignature();
        var gpu = GetGpuSignature();
        var mem = GetMemorySignature();

        var raw = $"CPU={cpu}|GPU={gpu}|MEM={mem}";
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(raw));
        return "CPU-GPU-MEM-SHA256-" + Convert.ToHexString(hash).ToLowerInvariant();
    }

    private static string GetCpuSignature()
    {
        var parts = new List<string>(4);
        try
        {
            using var key = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64)
                .OpenSubKey(@"HARDWARE\DESCRIPTION\System\CentralProcessor\0");
            if (key is not null)
            {
                if (key.GetValue("ProcessorNameString") is string name && !string.IsNullOrWhiteSpace(name))
                    parts.Add(name.Trim());
                if (key.GetValue("Identifier") is string ident && !string.IsNullOrWhiteSpace(ident))
                    parts.Add(ident.Trim());
                if (key.GetValue("VendorIdentifier") is string vendor && !string.IsNullOrWhiteSpace(vendor))
                    parts.Add(vendor.Trim());
            }
        }
        catch { }

        parts.Add($"Cores:{Environment.ProcessorCount}");
        return string.Join(";", parts);
    }

    private static string GetGpuSignature()
    {
        var adapters = new SortedSet<string>(StringComparer.OrdinalIgnoreCase);

        // 优先使用 Win32 EnumDisplayDevices（免提权、毫秒级、不启动外部进程）
        try
        {
            var device = new DISPLAY_DEVICE();
            device.cb = Marshal.SizeOf<DISPLAY_DEVICE>();

            for (uint i = 0; EnumDisplayDevices(null, i, ref device, 0); i++)
            {
                // 跳过镜像/虚拟显示驱动
                if ((device.StateFlags & DisplayDeviceMirroringDriver) != 0)
                {
                    device.cb = Marshal.SizeOf<DISPLAY_DEVICE>();
                    continue;
                }

                var name = (device.DeviceString ?? string.Empty).Trim();
                var id = (device.DeviceID ?? string.Empty).Trim();
                if (!string.IsNullOrEmpty(name) || !string.IsNullOrEmpty(id))
                {
                    adapters.Add($"{name}|{id}");
                }

                device.cb = Marshal.SizeOf<DISPLAY_DEVICE>();
            }
        }
        catch { }

        // 回退：从显卡驱动注册表项读取
        if (adapters.Count == 0)
        {
            try
            {
                using var classKey = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64)
                    .OpenSubKey(@"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}");
                if (classKey is not null)
                {
                    foreach (var subName in classKey.GetSubKeyNames())
                    {
                        if (subName.Length != 4 || !int.TryParse(subName, out _)) continue;
                        using var sub = classKey.OpenSubKey(subName);
                        if (sub is null) continue;
                        var desc = (sub.GetValue("DriverDesc") as string)?.Trim() ?? string.Empty;
                        var matchId = (sub.GetValue("MatchingDeviceId") as string)?.Trim() ?? string.Empty;
                        if (!string.IsNullOrEmpty(desc) || !string.IsNullOrEmpty(matchId))
                        {
                            adapters.Add($"{desc}|{matchId}");
                        }
                    }
                }
            }
            catch { }
        }

        return adapters.Count > 0 ? string.Join(";", adapters) : "UnknownGPU";
    }

    private static string GetMemorySignature()
    {
        try
        {
            if (GetPhysicallyInstalledSystemMemory(out ulong totalKb) && totalKb > 0)
            {
                return $"PhysKB:{totalKb}";
            }
        }
        catch { }

        try
        {
            var mem = new MEMORYSTATUSEX { dwLength = (uint)Marshal.SizeOf<MEMORYSTATUSEX>() };
            if (GlobalMemoryStatusEx(ref mem) && mem.ullTotalPhys > 0)
            {
                return $"TotalBytes:{mem.ullTotalPhys}";
            }
        }
        catch { }

        return "UnknownMEM";
    }

    internal static string GetOsVersion()
    {
        try
        {
            using var key = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64)
                .OpenSubKey(@"SOFTWARE\Microsoft\Windows NT\CurrentVersion");
            if (key is not null)
            {
                var productName = (key.GetValue("ProductName") as string)?.Trim() ?? "Windows";
                var displayVer = (key.GetValue("DisplayVersion") as string)?.Trim();
                if (string.IsNullOrEmpty(displayVer))
                {
                    displayVer = (key.GetValue("ReleaseId") as string)?.Trim();
                }

                var buildStr = (key.GetValue("CurrentBuildNumber") as string)?.Trim();
                if (int.TryParse(buildStr, out int buildNum) && buildNum >= 22000 &&
                    productName.StartsWith("Windows 10", StringComparison.OrdinalIgnoreCase))
                {
                    productName = "Windows 11" + productName["Windows 10".Length..];
                }

                var ubrObj = key.GetValue("UBR");
                var buildFull = !string.IsNullOrEmpty(buildStr)
                    ? (ubrObj is int ubr ? $"{buildStr}.{ubr}" : buildStr)
                    : null;

                var sb = new StringBuilder(productName);
                if (!string.IsNullOrEmpty(displayVer))
                {
                    sb.Append(' ').Append(displayVer);
                }
                if (!string.IsNullOrEmpty(buildFull))
                {
                    sb.Append(" (Build ").Append(buildFull).Append(')');
                }
                return sb.ToString();
            }
        }
        catch { }

        return Environment.OSVersion.VersionString;
    }

    internal static string GetAppVersion()
    {
        var asmVer = Assembly.GetExecutingAssembly().GetName().Version ?? new Version(0, 2, 0);
        return $"{asmVer.Major}.{asmVer.Minor}.{Math.Max(0, asmVer.Build)}";
    }

    private static string Truncate(string value, int maxLength)
    {
        if (string.IsNullOrEmpty(value)) return string.Empty;
        return value.Length <= maxLength ? value : value[..maxLength];
    }

    private static string FormatDuration(TimeSpan ts)
    {
        if (ts.TotalHours >= 1) return $"{ts.TotalHours:F1} 小时";
        if (ts.TotalMinutes >= 1) return $"{ts.TotalMinutes:F1} 分钟";
        return $"{Math.Max(1, (int)Math.Round(ts.TotalSeconds))} 秒";
    }

    public void Dispose()
    {
        if (_disposed) return;
        _disposed = true;
        StopTimer();
        _opLock.Dispose();
    }

    private sealed record DeviceRegisterRequest(
        string DeviceId,
        string FirstInstallTime,
        int Activated,
        string OsVersion,
        string AppVersion);

    private sealed class DeviceRegisterResponse
    {
        public int Code { get; set; }
        public string? Msg { get; set; }
        public DeviceRegisterData? Data { get; set; }
    }

    private sealed class DeviceRegisterData
    {
        public string? Id { get; set; }
        public string? DeviceId { get; set; }
        public bool Created { get; set; }
    }

    private const int DisplayDeviceMirroringDriver = 0x00000008;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    private struct DISPLAY_DEVICE
    {
        public int cb;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)]
        public string DeviceName;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
        public string DeviceString;
        public int StateFlags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
        public string DeviceID;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)]
        public string DeviceKey;
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool EnumDisplayDevices(
        string? lpDevice,
        uint iDevNum,
        ref DISPLAY_DEVICE lpDisplayDevice,
        uint dwFlags);

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetPhysicallyInstalledSystemMemory(out ulong totalMemoryInKilobytes);

    [StructLayout(LayoutKind.Sequential)]
    private struct MEMORYSTATUSEX
    {
        public uint dwLength;
        public uint dwMemoryLoad;
        public ulong ullTotalPhys;
        public ulong ullAvailPhys;
        public ulong ullTotalPageFile;
        public ulong ullAvailPageFile;
        public ulong ullTotalVirtual;
        public ulong ullAvailVirtual;
        public ulong ullAvailExtendedVirtual;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX lpBuffer);
}
