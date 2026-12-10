using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

namespace MinusOne.Services.Bluetooth;

/// <summary>
/// 纯用户态（免提权、零驱动）罗技 2.4G 无线接收器（Lightspeed / Unifying / Bolt / Nano）HID++ 2.0 电量采集器。
/// 通过标准 Windows SetupAPI + HidD 枚举 VID_046D 的供应商 HID++ 集合（UsagePage 0xFF00），
/// 依次查询 HID++ 2.0 特性：Unified Battery (0x1004)、Battery Voltage (0x1001)、Battery Status (0x1000)。
/// </summary>
public static class LogitechHidBatteryReader
{
    private const ushort LogitechVid = 0x046D;
    private const ushort UsagePageVendorHidpp = 0xFF00;

    // HID++ 2.0 Feature IDs
    private const ushort FeatureRoot = 0x0000;
    private const ushort FeatureDeviceName = 0x0005;
    private const ushort FeatureBatteryStatus = 0x1000;
    private const ushort FeatureBatteryVoltage = 0x1001;
    private const ushort FeatureUnifiedBattery = 0x1004;

    private const byte SwId = 0x0A; // Arbitrary 4-bit software ID to match our replies

    public static IReadOnlyList<BluetoothBatteryItem> ReadConnectedDevices()
    {
        var list = new List<BluetoothBatteryItem>();
        var seenKeys = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        try
        {
            foreach (var devPath in EnumerateLogitechHidppPaths())
            {
                using var handle = CreateFileW(
                    devPath,
                    GENERIC_READ | GENERIC_WRITE,
                    FILE_SHARE_READ | FILE_SHARE_WRITE,
                    IntPtr.Zero,
                    OPEN_EXISTING,
                    0,
                    IntPtr.Zero);

                if (handle.IsInvalid) continue;

                // Check capabilities for HID++ vendor page (0xFF00) and report length (short=7, long=20)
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

                // Receiver slots 1..6 + direct wired/dongle device index 0xFF
                byte[] indices = supportsLong ? [0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0xFF] : [0x01, 0x02, 0xFF];
                string productFallback = ReadProductString(handle) ?? "Logitech 2.4G";

                foreach (byte devIdx in indices)
                {
                    var item = QueryDeviceIndex(handle, devIdx, supportsLong, productFallback);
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
            // Never disrupt battery polling if HID access is unavailable
        }

        return list;
    }

    private static BluetoothBatteryItem? QueryDeviceIndex(SafeFileHandle handle, byte devIdx, bool useLong, string fallbackName)
    {
        // 1) Ping via Root feature (0x0000), function 1 (ping) to verify device is awake/connected
        var ping = Transact(handle, devIdx, 0x00, 0x01, [0x00, 0x00, 0x5A], useLong);
        if (ping is null) return null;

        // Verify HID++ 2.0+ (major >= 2)
        byte major = ping[4];
        if (major < 2) return null;

        // 2) Try Unified Battery (0x1004) -> Battery Status (0x1000) -> Battery Voltage (0x1001)
        int? pct = null;
        bool charging = false;

        byte featUnified = GetFeatureIndex(handle, devIdx, FeatureUnifiedBattery, useLong);
        if (featUnified > 0)
        {
            var r = Transact(handle, devIdx, featUnified, 0x01, Array.Empty<byte>(), useLong);
            if (r is not null && r[4] <= 100)
            {
                pct = r[4];
                // status byte r[6]: 1=recharging, 2=almost full, 3=full, 4=slow recharge
                charging = r[6] is 1 or 2 or 4;
            }
        }

        if (!pct.HasValue)
        {
            byte featBatt = GetFeatureIndex(handle, devIdx, FeatureBatteryStatus, useLong);
            if (featBatt > 0)
            {
                var r = Transact(handle, devIdx, featBatt, 0x00, Array.Empty<byte>(), useLong);
                if (r is not null && r[4] <= 100)
                {
                    pct = r[4];
                    charging = r[6] is 1 or 2 or 4;
                }
            }
        }

        if (!pct.HasValue)
        {
            byte featVolt = GetFeatureIndex(handle, devIdx, FeatureBatteryVoltage, useLong);
            if (featVolt > 0)
            {
                var r = Transact(handle, devIdx, featVolt, 0x00, Array.Empty<byte>(), useLong);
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

        string name = TryReadDeviceName(handle, devIdx, useLong) ?? fallbackName;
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

    private static byte GetFeatureIndex(SafeFileHandle handle, byte devIdx, ushort featureId, bool useLong)
    {
        var r = Transact(handle, devIdx, 0x00, 0x00, [(byte)(featureId >> 8), (byte)(featureId & 0xFF), 0x00], useLong);
        return r is not null ? r[4] : (byte)0;
    }

    private static string? TryReadDeviceName(SafeFileHandle handle, byte devIdx, bool useLong)
    {
        byte featName = GetFeatureIndex(handle, devIdx, FeatureDeviceName, useLong);
        if (featName == 0) return null;

        var lenResp = Transact(handle, devIdx, featName, 0x00, Array.Empty<byte>(), useLong);
        if (lenResp is null) return null;
        int totalLen = lenResp[4];
        if (totalLen <= 0 || totalLen > 48) return null;

        var sb = new StringBuilder(totalLen);
        int maxChunk = useLong ? 16 : 3;
        for (int offset = 0; offset < totalLen; offset += maxChunk)
        {
            var chunk = Transact(handle, devIdx, featName, 0x01, [(byte)offset], useLong);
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

    private static byte[]? Transact(SafeFileHandle handle, byte devIdx, byte featureIdx, byte funcIdx, byte[] args, bool useLong)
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
            using var fs = new FileStream(handle, FileAccess.ReadWrite, len, isAsync: false);
            fs.Write(outBuf, 0, len);

            // Read up to 4 packets with short timeout budget so UI never stalls
            var inBuf = new byte[len];
            var deadline = Environment.TickCount64 + 120;
            int attempts = 0;
            while (Environment.TickCount64 < deadline && attempts++ < 4)
            {
                var readTask = Task.Run(() =>
                {
                    try { return fs.Read(inBuf, 0, len); }
                    catch { return 0; }
                });
                if (!readTask.Wait(90) || readTask.Result < 7)
                    return null;

                // HID++ 1.0/2.0 error report: feature 0x8F or 0xFF
                if (inBuf[1] == devIdx && (inBuf[2] == 0x8F || inBuf[2] == 0xFF))
                    return null;

                if (inBuf[1] == devIdx && inBuf[2] == featureIdx && (inBuf[3] & 0x0F) == SwId)
                    return (byte[])inBuf.Clone();
            }
        }
        catch { }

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

    [DllImport("hid.dll")]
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

    #endregion
}
