using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace MinusOne.Services;

public sealed record SystemMetricsSnapshot(
    double CpuPercent,
    double MemoryPercent,
    double DownloadBytesPerSec,
    double UploadBytesPerSec,
    int BatteryPercent,
    bool IsCharging,
    bool HasBattery,
    int BatteryLifeRemainingSeconds);

/// <summary>
/// Ultra-lightweight, zero-admin, zero-driver system metrics sampler.
/// Uses pure Win32 GetSystemTimes + GlobalMemoryStatusEx + IP Helper.
/// Only samples when explicitly queried by visible widgets (zero idle CPU).
/// </summary>
public sealed class SystemMetricsService
{
    private ulong _prevIdle;
    private ulong _prevKernel;
    private ulong _prevUser;
    private bool _hasCpuBaseline;

    private NetworkInterface[]? _nicCache;
    private DateTime _nicCacheAtUtc;

    private long _prevRxBytes;
    private long _prevTxBytes;
    private DateTime _prevNetTime;
    private bool _hasNetBaseline;

    public SystemMetricsSnapshot Sample()
    {
        var cpu = SampleCpu();
        var mem = SampleMemory();
        var (down, up) = SampleNetwork();

        var power = SystemInformation.PowerStatus;
        var hasBattery = (power.BatteryChargeStatus & BatteryChargeStatus.NoSystemBattery) == 0;
        var batteryPct = hasBattery ? (int)Math.Round(power.BatteryLifePercent * 100) : 100;
        var charging = power.PowerLineStatus == PowerLineStatus.Online;
        var remaining = power.BatteryLifeRemaining;

        return new SystemMetricsSnapshot(
            cpu, mem, down, up,
            Math.Clamp(batteryPct, 0, 100),
            charging, hasBattery, remaining);
    }

    private double SampleCpu()
    {
        if (!GetSystemTimes(out var idleFt, out var kernelFt, out var userFt))
            return 0;

        var idle = ToUInt64(idleFt);
        var kernel = ToUInt64(kernelFt);
        var user = ToUInt64(userFt);

        if (!_hasCpuBaseline)
        {
            _prevIdle = idle;
            _prevKernel = kernel;
            _prevUser = user;
            _hasCpuBaseline = true;
            return 0;
        }

        var idleDiff = idle - _prevIdle;
        var kernelDiff = kernel - _prevKernel;
        var userDiff = user - _prevUser;

        _prevIdle = idle;
        _prevKernel = kernel;
        _prevUser = user;

        var total = kernelDiff + userDiff;
        if (total == 0) return 0;

        var busy = total > idleDiff ? total - idleDiff : 0;
        return Math.Clamp((double)busy / total * 100.0, 0, 100);
    }

    private static double SampleMemory()
    {
        var mem = new MEMORYSTATUSEX { dwLength = (uint)Marshal.SizeOf<MEMORYSTATUSEX>() };
        return GlobalMemoryStatusEx(ref mem) ? mem.dwMemoryLoad : 0;
    }

    /// <summary>
    /// Adapter enumeration costs tens of milliseconds; cache it for 30s so activating
    /// several widgets at once cannot stall the UI thread.
    /// </summary>
    private NetworkInterface[] GetActiveNics()
    {
        if (_nicCache is not null && (DateTime.UtcNow - _nicCacheAtUtc).TotalSeconds < 30)
            return _nicCache;

        try
        {
            _nicCache = NetworkInterface.GetAllNetworkInterfaces()
                .Where(ni => ni.OperationalStatus == OperationalStatus.Up
                             && ni.NetworkInterfaceType is not (NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel))
                .ToArray();
        }
        catch
        {
            _nicCache = Array.Empty<NetworkInterface>();
        }

        _nicCacheAtUtc = DateTime.UtcNow;
        return _nicCache;
    }

    private (double DownBps, double UpBps) SampleNetwork()
    {
        long rx = 0;
        long tx = 0;
        try
        {
            foreach (var ni in GetActiveNics())
            {
                var stats = ni.GetIPv4Statistics();
                rx += stats.BytesReceived;
                tx += stats.BytesSent;
            }
        }
        catch
        {
            return (0, 0);
        }

        var now = DateTime.UtcNow;
        if (!_hasNetBaseline)
        {
            _prevRxBytes = rx;
            _prevTxBytes = tx;
            _prevNetTime = now;
            _hasNetBaseline = true;
            return (0, 0);
        }

        var dt = (now - _prevNetTime).TotalSeconds;
        if (dt <= 0.1) return (0, 0);

        var down = Math.Max(0, (rx - _prevRxBytes) / dt);
        var up = Math.Max(0, (tx - _prevTxBytes) / dt);

        _prevRxBytes = rx;
        _prevTxBytes = tx;
        _prevNetTime = now;

        return (down, up);
    }

    private static ulong ToUInt64(FILETIME ft) => ((ulong)ft.dwHighDateTime << 32) | ft.dwLowDateTime;

    [StructLayout(LayoutKind.Sequential)]
    private struct FILETIME
    {
        public uint dwLowDateTime;
        public uint dwHighDateTime;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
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
    private static extern bool GetSystemTimes(out FILETIME lpIdleTime, out FILETIME lpKernelTime, out FILETIME lpUserTime);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX lpBuffer);
}
