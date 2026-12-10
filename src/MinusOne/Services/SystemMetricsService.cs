using System.IO;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace MinusOne.Services;

public sealed record DiskUsageItem(
    string Name,
    double UsedGb,
    double TotalGb,
    int Percent);

public sealed record SystemMetricsSnapshot(
    double CpuPercent,
    double MemoryPercent,
    double UsedMemoryGb,
    double TotalMemoryGb,
    double GpuPercent,
    double DownloadBytesPerSec,
    double UploadBytesPerSec,
    double DiskReadBytesPerSec,
    double DiskWriteBytesPerSec,
    int? ThermalTempC,
    int BatteryPercent,
    bool IsCharging,
    bool HasBattery,
    int BatteryLifeRemainingSeconds,
    IReadOnlyList<DiskUsageItem> Disks);

/// <summary>
/// Ultra-lightweight, zero-admin, zero-driver system metrics sampler.
/// Uses pure Win32 GetSystemTimes + GlobalMemoryStatusEx + IP Helper + PDH GPU Engine + DriveInfo.
/// Only samples when explicitly queried by visible widgets (zero idle CPU / GPU).
/// </summary>
public sealed class SystemMetricsService : IDisposable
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

    // GPU PDH query (sampled every 3s to guarantee zero overhead)
    private IntPtr _gpuQuery;
    private IntPtr _gpuCounter;
    private bool _gpuInitAttempted;
    private double _lastGpuPercent;
    private DateTime _lastGpuSampleUtc = DateTime.MinValue;

    // Disk usage cache (sampled every 30s)
    private IReadOnlyList<DiskUsageItem> _diskCache = Array.Empty<DiskUsageItem>();
    private DateTime _diskCacheUtc = DateTime.MinValue;

    // Disk Read/Write + optional user-mode ACPI Thermal Zone PDH query
    private IntPtr _ioQuery;
    private IntPtr _diskReadCounter;
    private IntPtr _diskWriteCounter;
    private IntPtr _thermalCounter;
    private bool _ioInitAttempted;
    private double _lastDiskReadBps;
    private double _lastDiskWriteBps;
    private int? _lastThermalTempC;
    private DateTime _lastIoSampleUtc = DateTime.MinValue;

    public SystemMetricsSnapshot Sample()
    {
        var cpu = SampleCpu();
        var (memPct, usedGb, totalGb) = SampleMemory();
        var (down, up) = SampleNetwork();
        var gpu = SampleGpuThrottled();
        var (diskRead, diskWrite, tempC) = SampleDiskIoAndThermalThrottled();
        var disks = SampleDisksThrottled();

        var power = SystemInformation.PowerStatus;
        var hasBattery = (power.BatteryChargeStatus & BatteryChargeStatus.NoSystemBattery) == 0;
        var batteryPct = hasBattery ? (int)Math.Round(power.BatteryLifePercent * 100) : 100;
        var charging = power.PowerLineStatus == PowerLineStatus.Online;
        var remaining = power.BatteryLifeRemaining;

        return new SystemMetricsSnapshot(
            cpu,
            memPct,
            usedGb,
            totalGb,
            gpu,
            down,
            up,
            diskRead,
            diskWrite,
            tempC,
            Math.Clamp(batteryPct, 0, 100),
            charging,
            hasBattery,
            remaining,
            disks);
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

    private static (double Percent, double UsedGb, double TotalGb) SampleMemory()
    {
        var mem = new MEMORYSTATUSEX { dwLength = (uint)Marshal.SizeOf<MEMORYSTATUSEX>() };
        if (!GlobalMemoryStatusEx(ref mem) || mem.ullTotalPhys == 0)
            return (0, 0, 0);

        double totalGb = mem.ullTotalPhys / (1024.0 * 1024.0 * 1024.0);
        double availGb = mem.ullAvailPhys / (1024.0 * 1024.0 * 1024.0);
        double usedGb = Math.Max(0, totalGb - availGb);
        return (mem.dwMemoryLoad, Math.Round(usedGb, 1), Math.Round(totalGb, 1));
    }

    private double SampleGpuThrottled()
    {
        var now = DateTime.UtcNow;
        if ((now - _lastGpuSampleUtc).TotalSeconds < 2.8)
            return _lastGpuPercent;

        _lastGpuSampleUtc = now;

        try
        {
            if (!_gpuInitAttempted)
            {
                _gpuInitAttempted = true;
                if (PdhOpenQuery(null, IntPtr.Zero, out _gpuQuery) == 0 && _gpuQuery != IntPtr.Zero)
                {
                    if (PdhAddEnglishCounterW(_gpuQuery, @"\GPU Engine(*)\Utilization Percentage", IntPtr.Zero, out _gpuCounter) == 0)
                    {
                        PdhCollectQueryData(_gpuQuery);
                    }
                    else
                    {
                        PdhCloseQuery(_gpuQuery);
                        _gpuQuery = IntPtr.Zero;
                    }
                }
            }

            if (_gpuQuery == IntPtr.Zero || _gpuCounter == IntPtr.Zero)
                return 0;

            if (PdhCollectQueryData(_gpuQuery) != 0)
                return _lastGpuPercent;

            uint bufferSize = 0;
            uint itemCount = 0;
            uint status = PdhGetFormattedCounterArrayW(_gpuCounter, PDH_FMT_DOUBLE, ref bufferSize, ref itemCount, IntPtr.Zero);
            if (status != PDH_MORE_DATA || bufferSize == 0 || itemCount == 0)
                return _lastGpuPercent;

            IntPtr buffer = Marshal.AllocHGlobal((int)bufferSize);
            try
            {
                if (PdhGetFormattedCounterArrayW(_gpuCounter, PDH_FMT_DOUBLE, ref bufferSize, ref itemCount, buffer) != 0)
                    return _lastGpuPercent;

                // Sum per engine type (3D, Copy, VideoDecode, Compute) and pick max engine utilization (matches Task Manager)
                double sum3D = 0, sumVideo = 0, sumCopy = 0, sumCompute = 0, sumOther = 0;
                int itemSize = Marshal.SizeOf<PDH_FMT_COUNTERVALUE_ITEM_DOUBLE>();

                for (int i = 0; i < itemCount; i++)
                {
                    var item = Marshal.PtrToStructure<PDH_FMT_COUNTERVALUE_ITEM_DOUBLE>(buffer + i * itemSize);
                    if (item.FmtValue.CStatus != 0) continue;
                    double val = item.FmtValue.doubleValue;
                    if (val <= 0 || double.IsNaN(val)) continue;

                    string name = Marshal.PtrToStringUni(item.szName) ?? string.Empty;
                    if (name.Contains("engtype_3D", StringComparison.OrdinalIgnoreCase)) sum3D += val;
                    else if (name.Contains("engtype_Video", StringComparison.OrdinalIgnoreCase)) sumVideo += val;
                    else if (name.Contains("engtype_Copy", StringComparison.OrdinalIgnoreCase)) sumCopy += val;
                    else if (name.Contains("engtype_Compute", StringComparison.OrdinalIgnoreCase)) sumCompute += val;
                    else sumOther += val;
                }

                double peak = Math.Max(sum3D, Math.Max(sumVideo, Math.Max(sumCopy, Math.Max(sumCompute, sumOther))));
                _lastGpuPercent = Math.Clamp(Math.Round(peak, 1), 0, 100);
            }
            finally
            {
                Marshal.FreeHGlobal(buffer);
            }
        }
        catch
        {
            // Never let optional GPU PDH counter disrupt metrics
        }

        return _lastGpuPercent;
    }

    private (double DiskReadBps, double DiskWriteBps, int? ThermalTempC) SampleDiskIoAndThermalThrottled()
    {
        var now = DateTime.UtcNow;
        if ((now - _lastIoSampleUtc).TotalSeconds < 1.8)
            return (_lastDiskReadBps, _lastDiskWriteBps, _lastThermalTempC);

        _lastIoSampleUtc = now;

        try
        {
            if (!_ioInitAttempted)
            {
                _ioInitAttempted = true;
                if (PdhOpenQuery(null, IntPtr.Zero, out _ioQuery) == 0 && _ioQuery != IntPtr.Zero)
                {
                    PdhAddEnglishCounterW(_ioQuery, @"\PhysicalDisk(_Total)\Disk Read Bytes/sec", IntPtr.Zero, out _diskReadCounter);
                    PdhAddEnglishCounterW(_ioQuery, @"\PhysicalDisk(_Total)\Disk Write Bytes/sec", IntPtr.Zero, out _diskWriteCounter);
                    // Pure user-mode ACPI Thermal Zone (no kernel driver, no UAC); may return 0 items if motherboard doesn't expose it
                    PdhAddEnglishCounterW(_ioQuery, @"\Thermal Zone Information(*)\Temperature", IntPtr.Zero, out _thermalCounter);
                    PdhCollectQueryData(_ioQuery);
                }
            }

            if (_ioQuery == IntPtr.Zero || PdhCollectQueryData(_ioQuery) != 0)
                return (_lastDiskReadBps, _lastDiskWriteBps, _lastThermalTempC);

            if (_diskReadCounter != IntPtr.Zero &&
                PdhGetFormattedCounterValue(_diskReadCounter, PDH_FMT_DOUBLE, out _, out var rVal) == 0 &&
                rVal.CStatus == 0 && !double.IsNaN(rVal.doubleValue))
            {
                _lastDiskReadBps = Math.Max(0, rVal.doubleValue);
            }

            if (_diskWriteCounter != IntPtr.Zero &&
                PdhGetFormattedCounterValue(_diskWriteCounter, PDH_FMT_DOUBLE, out _, out var wVal) == 0 &&
                wVal.CStatus == 0 && !double.IsNaN(wVal.doubleValue))
            {
                _lastDiskWriteBps = Math.Max(0, wVal.doubleValue);
            }

            if (_thermalCounter != IntPtr.Zero)
            {
                uint bufSize = 0, itemCount = 0;
                uint st = PdhGetFormattedCounterArrayW(_thermalCounter, PDH_FMT_DOUBLE, ref bufSize, ref itemCount, IntPtr.Zero);
                if (st == PDH_MORE_DATA && bufSize > 0 && itemCount > 0)
                {
                    IntPtr buf = Marshal.AllocHGlobal((int)bufSize);
                    try
                    {
                        if (PdhGetFormattedCounterArrayW(_thermalCounter, PDH_FMT_DOUBLE, ref bufSize, ref itemCount, buf) == 0)
                        {
                            int itemSize = Marshal.SizeOf<PDH_FMT_COUNTERVALUE_ITEM_DOUBLE>();
                            int? bestC = null;
                            for (int i = 0; i < itemCount; i++)
                            {
                                var item = Marshal.PtrToStructure<PDH_FMT_COUNTERVALUE_ITEM_DOUBLE>(buf + i * itemSize);
                                if (item.FmtValue.CStatus != 0) continue;
                                double k = item.FmtValue.doubleValue;
                                // PDH Thermal Zone temperature is in Kelvin (e.g. 318.15 K = 45 C)
                                double c = k > 200 ? k - 273.15 : k;
                                if (c >= 15 && c <= 115)
                                {
                                    int rounded = (int)Math.Round(c);
                                    if (!bestC.HasValue || rounded > bestC.Value) bestC = rounded;
                                }
                            }
                            _lastThermalTempC = bestC;
                        }
                    }
                    finally
                    {
                        Marshal.FreeHGlobal(buf);
                    }
                }
            }
        }
        catch
        {
            // Keep last valid sample quietly
        }

        return (_lastDiskReadBps, _lastDiskWriteBps, _lastThermalTempC);
    }

    private IReadOnlyList<DiskUsageItem> SampleDisksThrottled()
    {
        var now = DateTime.UtcNow;
        if (_diskCache.Count > 0 && (now - _diskCacheUtc).TotalSeconds < 30)
            return _diskCache;

        _diskCacheUtc = now;
        try
        {
            var list = new List<DiskUsageItem>(4);
            foreach (var d in DriveInfo.GetDrives())
            {
                if (d.DriveType != DriveType.Fixed || !d.IsReady) continue;
                long total = d.TotalSize;
                if (total <= 0) continue;
                long free = d.AvailableFreeSpace;
                long used = Math.Max(0, total - free);
                double totalGb = Math.Round(total / (1024.0 * 1024.0 * 1024.0), 0);
                double usedGb = Math.Round(used / (1024.0 * 1024.0 * 1024.0), 0);
                int pct = Math.Clamp((int)Math.Round((double)used / total * 100.0), 0, 100);
                list.Add(new DiskUsageItem(d.Name.TrimEnd('\\'), usedGb, totalGb, pct));
                if (list.Count >= 3) break;
            }
            _diskCache = list;
        }
        catch
        {
            _diskCache = Array.Empty<DiskUsageItem>();
        }

        return _diskCache;
    }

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

    public void Dispose()
    {
        if (_gpuQuery != IntPtr.Zero)
        {
            try { PdhCloseQuery(_gpuQuery); } catch { }
            _gpuQuery = IntPtr.Zero;
            _gpuCounter = IntPtr.Zero;
        }
        if (_ioQuery != IntPtr.Zero)
        {
            try { PdhCloseQuery(_ioQuery); } catch { }
            _ioQuery = IntPtr.Zero;
            _diskReadCounter = IntPtr.Zero;
            _diskWriteCounter = IntPtr.Zero;
            _thermalCounter = IntPtr.Zero;
        }
    }

    private static ulong ToUInt64(FILETIME ft) => ((ulong)ft.dwHighDateTime << 32) | ft.dwLowDateTime;

    private const uint PDH_FMT_DOUBLE = 0x00000200;
    private const uint PDH_MORE_DATA = 0x800007D2;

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

    [StructLayout(LayoutKind.Sequential)]
    private struct PDH_FMT_COUNTERVALUE_DOUBLE
    {
        public uint CStatus;
        public double doubleValue;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct PDH_FMT_COUNTERVALUE_ITEM_DOUBLE
    {
        public IntPtr szName;
        public PDH_FMT_COUNTERVALUE_DOUBLE FmtValue;
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GetSystemTimes(out FILETIME lpIdleTime, out FILETIME lpKernelTime, out FILETIME lpUserTime);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX lpBuffer);

    [DllImport("pdh.dll", CharSet = CharSet.Unicode)]
    private static extern uint PdhOpenQuery(string? szDataSource, IntPtr dwUserData, out IntPtr phQuery);

    [DllImport("pdh.dll", CharSet = CharSet.Unicode)]
    private static extern uint PdhAddEnglishCounterW(IntPtr hQuery, string szFullCounterPath, IntPtr dwUserData, out IntPtr phCounter);

    [DllImport("pdh.dll")]
    private static extern uint PdhCollectQueryData(IntPtr hQuery);

    [DllImport("pdh.dll")]
    private static extern uint PdhGetFormattedCounterValue(IntPtr hCounter, uint dwFormat, out uint lpdwType, out PDH_FMT_COUNTERVALUE_DOUBLE pValue);

    [DllImport("pdh.dll", CharSet = CharSet.Unicode)]
    private static extern uint PdhGetFormattedCounterArrayW(IntPtr hCounter, uint dwFormat, ref uint lpdwBufferSize, ref uint lpdwItemCount, IntPtr ItemBuffer);

    [DllImport("pdh.dll")]
    private static extern uint PdhCloseQuery(IntPtr hQuery);
}
