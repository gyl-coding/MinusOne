using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

namespace MinusOne.Services.Bluetooth;

/// <summary>
/// 纯用户态（免提权、零驱动）罗技 2.4G 无线接收器（Lightspeed / Unifying / Bolt / Nano）HID++ 2.0 电量采集器。
/// 使用 FILE_FLAG_OVERLAPPED 异步重叠 I/O + 超时 CancelIoEx，绝不阻塞或死锁内核句柄。
/// </summary>
public static class LogitechHidBatteryReader
{
    private const ushort LogitechVid = 0x046D;
    private const ushort UsagePageVendorHidpp = 0xFF00;

    private const ushort FeatureDeviceName = 0x0005;
    private const ushort FeatureBatteryStatus = 0x1000;
    private const ushort FeatureBatteryVoltage = 0x1001;
    private const ushort FeatureUnifiedBattery = 0x1004;

    private const byte SwId = 0x0A;

    public static async Task<IReadOnlyList<BluetoothBatteryItem>> ReadConnectedDevicesAsync(CancellationToken ct = default)
    {
        var list = new List<BluetoothBatteryItem>();
        var seenKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        try
        {
            foreach (var devPath in EnumerateLogitechHidppPaths())
            {
                if (ct.IsCancellationRequested) break;

                using var handle = CreateFileW(
                    devPath,
                    GENERIC_READ | GENERIC_WRITE,
                    FILE_SHARE_READ | FILE_SHARE_WRITE,
                    IntPtr.Zero,
                    OPEN_EXISTING,
                    FILE_FLAG_OVERLAPPED,
                    IntPtr.Zero);

                if (handle.IsInvalid) continue;

                if (!HidD_GetPreparsedData(handle, out IntPtr preparsed) || preparsed == IntPtr.Zero)
                    continue;

                HIDP_CAPS caps;
                try
                {
                    if (HidP_GetCaps(preparsed, out caps) != HIDP_STATUS_SUCCESS)
                        continue;
                }
                finally
                {
                    HidD_FreePreparsedData(preparsed);
                }

                if (caps.UsagePage != UsagePageVendorHidpp)
                    continue;

                bool supportsLong = caps.OutputReportByteLength >= 20 && caps.InputReportByteLength >= 20;
                bool supportsShort = caps.OutputReportByteLength >= 7 && caps.InputReportByteLength >= 7;
                if (!supportsLong && !supportsShort) continue;

                int reportLen = supportsLong ? 20 : 7;
                string productFallback = ReadProductString(handle) ?? "Logitech 2.4G";

                // 整个设备句柄生命周期只创建一次异步 FileStream，绝不在循环内重复 Dispose 句柄
                await using var fs = new FileStream(handle, FileAccess.ReadWrite, reportLen, isAsync: true);

                // 2.4G 接收器常见槽位 1..6 + 直连设备 0xFF
                byte[] indices = supportsLong ? [0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0xFF] : [0x01, 0x02, 0xFF];
                foreach (byte devIdx in indices)
                {
                    if (ct.IsCancellationRequested) break;

                    var item = await QueryDeviceIndexAsync(fs, handle, devIdx, supportsLong, productFallback, ct).ConfigureAwait(false);
                    if (item is null) continue;

                    string dedup = $"{item.Name}|{item.BatteryPercent}";
                    if (seenKeys.Add(dedup))
                    {
                        list.Add(item);
                    }
                }
            }
        }
        catch
        {
            // HID 不可用或设备热拔插时静默降级
        }

        return list;
    }

    private static async Task<BluetoothBatteryItem?> QueryDeviceIndexAsync(
        FileStream fs,
        SafeFileHandle handle,
        byte devIdx,
        bool useLong,
        string fallbackName,
        CancellationToken ct)
    {
        var ping = await TransactAsync(fs, handle, devIdx, 0x00, 0x01, [0x00, 0x00, 0x5A], useLong, ct).ConfigureAwait(false);
        if (ping is null) return null;

        byte major = ping[4];
        if (major < 2) return null;

        int? pct = null;
        bool charging = false;

        byte featUnified = await GetFeatureIndexAsync(fs, handle, devIdx, FeatureUnifiedBattery, useLong, ct).ConfigureAwait(false);
        if (featUnified > 0)
        {
            var r = await TransactAsync(fs, handle, devIdx, featUnified, 0x01, Array.Empty<byte>(), useLong, ct).ConfigureAwait(false);
            if (r is not null && r[4] <= 100)
            {
                pct = r[4];
                charging = r[6] is 1 or 2 or 4;
            }
        }

        if (!pct.HasValue)
        {
            byte featBatt = await GetFeatureIndexAsync(fs, handle, devIdx, FeatureBatteryStatus, useLong, ct).ConfigureAwait(false);
            if (featBatt > 0)
            {
                var r = await TransactAsync(fs, handle, devIdx, featBatt, 0x00, Array.Empty<byte>(), useLong, ct).ConfigureAwait(false);
                if (r is not null && r[4] <= 100)
                {
                    pct = r[4];
                    charging = r[6] is 1 or 2 or 4;
                }
            }
        }

        if (!pct.HasValue)
        {
            byte featVolt = await GetFeatureIndexAsync(fs, handle, devIdx, FeatureBatteryVoltage, useLong, ct).ConfigureAwait(false);
            if (featVolt > 0)
            {
                var r = await TransactAsync(fs, handle, devIdx, featVolt, 0x00, Array.Empty<byte>(), useLong, ct).ConfigureAwait(false);
                if (r is not null)
                {
                    int mv = (r[4] << 8) | r[5];
                    if (mv is >= 3000 and <= 4400)
                    {
                        pct = EstimateLiIonPercent(mv);
                        charging = (r[6] & 0x80) != 0;
                    }
                }
            }
        }

        if (!pct.HasValue) return null;

        string name = await TryReadDeviceNameAsync(fs, handle, devIdx, useLong, ct).ConfigureAwait(false) ?? fallbackName;
        string kind = ClassifyLogitechKind(name);
        string detail = charging ? "2.4G 接收器 · 充电中" : "2.4G 接收器";

        return new BluetoothBatteryItem(
            Id: $"LOGI_24G_{devIdx:X2}_{name.GetHashCode():X8}",
            Name: name,
            BatteryPercent: Math.Clamp(pct.Value, 0, 100),
            Kind: kind,
            Detail: detail,
            IsPending: false,
            Brand: "Logitech");
    }

    private static async Task<byte> GetFeatureIndexAsync(
        FileStream fs,
        SafeFileHandle handle,
        byte devIdx,
        ushort featureId,
        bool useLong,
        CancellationToken ct)
    {
        var r = await TransactAsync(fs, handle, devIdx, 0x00, 0x00, [(byte)(featureId >> 8), (byte)(featureId & 0xFF), 0x00], useLong, ct).ConfigureAwait(false);
        return r is not null ? r[4] : (byte)0;
    }

    private static async Task<string?> TryReadDeviceNameAsync(
        FileStream fs,
        SafeFileHandle handle,
        byte devIdx,
        bool useLong,
        CancellationToken ct)
    {
        byte featName = await GetFeatureIndexAsync(fs, handle, devIdx, FeatureDeviceName, useLong, ct).ConfigureAwait(false);
        if (featName == 0) return null;

        var lenResp = await TransactAsync(fs, handle, devIdx, featName, 0x00, Array.Empty<byte>(), useLong, ct).ConfigureAwait(false);
        if (lenResp is null) return null;
        int totalLen = lenResp[4];
        if (totalLen <= 0 || totalLen > 48) return null;

        var sb = new StringBuilder(totalLen);
        int maxChunk = useLong ? 16 : 3;
        for (int offset = 0; offset < totalLen; offset += maxChunk)
        {
            var chunk = await TransactAsync(fs, handle, devIdx, featName, 0x01, [(byte)offset], useLong, ct).ConfigureAwait(false);
            if (chunk is null) break;
            int take = Math.Min(totalLen - offset, chunk.Length - 4);
            for (int i = 0; i < take; i++)
            {
                byte b = chunk[4 + i];
                if (b == 0) break;
                sb.Append((char)b);
            }
        }

        var result = sb.ToString().Trim();
        return string.IsNullOrWhiteSpace(result) ? null : result;
    }

    private static async Task<byte[]?> TransactAsync(
        FileStream fs,
        SafeFileHandle handle,
        byte devIdx,
        byte featureIdx,
        byte funcIdx,
        byte[] args,
        bool useLong,
        CancellationToken outerCt)
    {
        int len = useLong ? 20 : 7;
        var outBuf = new byte[len];
        outBuf[0] = (byte)(useLong ? 0x11 : 0x10);
        outBuf[1] = devIdx;
        outBuf[2] = featureIdx;
        outBuf[3] = (byte)((funcIdx << 4) | (SwId & 0x0F));
        for (int i = 0; i < args.Length && 4 + i < len; i++)
            outBuf[4 + i] = args[i];

        try
        {
            using var writeCts = CancellationTokenSource.CreateLinkedTokenSource(outerCt);
            writeCts.CancelAfter(60);
            await fs.WriteAsync(outBuf.AsMemory(0, len), writeCts.Token).ConfigureAwait(false);

            var inBuf = new byte[len];
            var deadline = Environment.TickCount64 + 100;
            int attempts = 0;
            while (Environment.TickCount64 < deadline && attempts++ < 4)
            {
                int remMs = (int)Math.Max(15, deadline - Environment.TickCount64);
                using var readCts = CancellationTokenSource.CreateLinkedTokenSource(outerCt);
                readCts.CancelAfter(remMs);

                int n;
                try
                {
                    n = await fs.ReadAsync(inBuf.AsMemory(0, len), readCts.Token).ConfigureAwait(false);
                }
                catch (OperationCanceledException)
                {
                    CancelIoEx(handle, IntPtr.Zero);
                    return null;
                }

                if (n < 7) return null;

                if (inBuf[1] == devIdx && (inBuf[2] == 0x8F || inBuf[2] == 0xFF))
                    return null;

                if (inBuf[1] == devIdx && inBuf[2] == featureIdx && (inBuf[3] & 0x0F) == SwId)
                    return (byte[])inBuf.Clone();
            }
        }
        catch
        {
            try { CancelIoEx(handle, IntPtr.Zero); } catch { }
        }

        return null;
    }

    private static int EstimateLiIonPercent(int mv) => mv switch
    {
        >= 4150 => 100,
        >= 4050 => 90,
        >= 3950 => 78,
        >= 3850 => 62,
        >= 3780 => 46,
        >= 3720 => 30,
        >= 3650 => 18,
        >= 3550 => 8,
        _ => 3
    };

    private static string ClassifyLogitechKind(string name)
    {
        var n = name.ToLowerInvariant();
        if (n.Contains("key") || n.Contains("kbd") || n.Contains("g915") || n.Contains("mx keys") || n.Contains("k380") || n.Contains("k780") || n.Contains("pop keys"))
            return "keyboard";
        if (n.Contains("head") || n.Contains("g pro x") || n.Contains("g733") || n.Contains("g435") || n.Contains("zone"))
            return "headset";
        return "mouse";
    }

    private static string? ReadProductString(SafeFileHandle handle)
    {
        try
        {
            var buf = new byte[256];
            if (HidD_GetProductString(handle, buf, (uint)buf.Length))
            {
                var s = Encoding.Unicode.GetString(buf).TrimEnd('\0').Trim();
                if (!string.IsNullOrWhiteSpace(s) && !s.Contains("Receiver", StringComparison.OrdinalIgnoreCase))
                    return s;
            }
        }
        catch { }
        return null;
    }

    private static List<string> EnumerateLogitechHidppPaths()
    {
        var paths = new List<string>();
        HidD_GetHidGuid(out Guid hidGuid);

        IntPtr devInfo = SetupDiGetClassDevs(ref hidGuid, null, IntPtr.Zero, DIGCF_PRESENT | DIGCF_DEVICEINTERFACE);
        if (devInfo == IntPtr.Zero || devInfo == new IntPtr(-1))
            return paths;

        try
        {
            var iface = new SP_DEVICE_INTERFACE_DATA { cbSize = Marshal.SizeOf<SP_DEVICE_INTERFACE_DATA>() };
            for (uint i = 0; SetupDiEnumDeviceInterfaces(devInfo, IntPtr.Zero, ref hidGuid, i, ref iface); i++)
            {
                SetupDiGetDeviceInterfaceDetailW(devInfo, ref iface, IntPtr.Zero, 0, out uint reqSize, IntPtr.Zero);
                if (reqSize <= 4) continue;

                IntPtr detailBuf = Marshal.AllocHGlobal((int)reqSize);
                try
                {
                    Marshal.WriteInt32(detailBuf, IntPtr.Size == 8 ? 8 : 6);
                    if (SetupDiGetDeviceInterfaceDetailW(devInfo, ref iface, detailBuf, reqSize, out _, IntPtr.Zero))
                    {
                        string path = Marshal.PtrToStringUni(detailBuf + 4) ?? string.Empty;
                        if (path.Contains($"vid_{LogitechVid:x4}", StringComparison.OrdinalIgnoreCase))
                        {
                            paths.Add(path);
                        }
                    }
                }
                finally
                {
                    Marshal.FreeHGlobal(detailBuf);
                }
            }
        }
        finally
        {
            SetupDiDestroyDeviceInfoList(devInfo);
        }

        return paths;
    }

    #region Win32 HID / SetupAPI Interop

    private const uint GENERIC_READ = 0x80000000;
    private const uint GENERIC_WRITE = 0x40000000;
    private const uint FILE_SHARE_READ = 0x00000001;
    private const uint FILE_SHARE_WRITE = 0x00000002;
    private const uint OPEN_EXISTING = 3;
    private const uint FILE_FLAG_OVERLAPPED = 0x40000000;
    private const uint DIGCF_PRESENT = 0x00000002;
    private const uint DIGCF_DEVICEINTERFACE = 0x00000010;
    private const int HIDP_STATUS_SUCCESS = 0x00110000;

    [StructLayout(LayoutKind.Sequential)]
    private struct SP_DEVICE_INTERFACE_DATA
    {
        public int cbSize;
        public Guid InterfaceClassGuid;
        public int Flags;
        public IntPtr Reserved;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct HIDP_CAPS
    {
        public ushort Usage;
        public ushort UsagePage;
        public ushort InputReportByteLength;
        public ushort OutputReportByteLength;
        public ushort FeatureReportByteLength;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 17)]
        public ushort[] Reserved;
        public ushort NumberLinkCollectionNodes;
        public ushort NumberInputButtonCaps;
        public ushort NumberInputValueCaps;
        public ushort NumberInputDataIndices;
        public ushort NumberOutputButtonCaps;
        public ushort NumberOutputValueCaps;
        public ushort NumberOutputDataIndices;
        public ushort NumberFeatureButtonCaps;
        public ushort NumberFeatureValueCaps;
        public ushort NumberFeatureDataIndices;
    }

    [DllImport("hid.dll")]
    private static extern void HidD_GetHidGuid(out Guid hidGuid);

    [DllImport("hid.dll", SetLastError = true)]
    private static extern bool HidD_GetPreparsedData(SafeFileHandle hidDeviceObject, out IntPtr preparsedData);

    [DllImport("hid.dll", SetLastError = true)]
    private static extern bool HidD_FreePreparsedData(IntPtr preparsedData);

    [DllImport("hid.dll", SetLastError = true)]
    private static extern int HidP_GetCaps(IntPtr preparsedData, out HIDP_CAPS capabilities);

    [DllImport("hid.dll", SetLastError = true)]
    private static extern bool HidD_GetProductString(SafeFileHandle hidDeviceObject, [Out] byte[] buffer, uint bufferLength);

    [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr SetupDiGetClassDevs(ref Guid classGuid, string? enumerator, IntPtr hwndParent, uint flags);

    [DllImport("setupapi.dll", SetLastError = true)]
    private static extern bool SetupDiEnumDeviceInterfaces(IntPtr deviceInfoSet, IntPtr deviceInfoData, ref Guid interfaceClassGuid, uint memberIndex, ref SP_DEVICE_INTERFACE_DATA deviceInterfaceData);

    [DllImport("setupapi.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool SetupDiGetDeviceInterfaceDetailW(IntPtr deviceInfoSet, ref SP_DEVICE_INTERFACE_DATA deviceInterfaceData, IntPtr deviceInterfaceDetailData, uint deviceInterfaceDetailDataSize, out uint requiredSize, IntPtr deviceInfoData);

    [DllImport("setupapi.dll", SetLastError = true)]
    private static extern bool SetupDiDestroyDeviceInfoList(IntPtr deviceInfoSet);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern SafeFileHandle CreateFileW(string lpFileName, uint dwDesiredAccess, uint dwShareMode, IntPtr lpSecurityAttributes, uint dwCreationDisposition, uint dwFlagsAndAttributes, IntPtr hTemplateFile);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CancelIoEx(SafeFileHandle hFile, IntPtr lpOverlapped);

    #endregion
}
