using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using MinusOne.Services.Bluetooth;
using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.Advertisement;
using Windows.Devices.Bluetooth.GenericAttributeProfile;
using Windows.Devices.Enumeration;
using Windows.Storage.Streams;

namespace MinusOne.Services;

public sealed record BluetoothBatteryItem(
    string Id,
    string Name,
    int BatteryPercent,
    string Kind,
    string? Detail = null,
    bool IsPending = false,
    int? LeftPercent = null,
    int? RightPercent = null,
    int? CasePercent = null,
    bool LeftCharging = false,
    bool RightCharging = false,
    bool CaseCharging = false,
    string? Brand = null);

/// <summary>
/// 免提权、零驱动的蓝牙外设电量统一协调服务（策略模式 + 协议注册表）：
/// 1) 可扩展 BLE 厂商协议层（<see cref="IBluetoothBatteryProtocol"/>）：内置 Apple Continuity、小米/Redmi、
///    华为/荣耀、OPPO/一加/realme、vivo/iQOO/魅族、Google Fast Pair，支持精准解析左耳 / 右耳 / 充电仓三路独立电量；
/// 2) Win32 CfgMgr32 PnP DevNode DEVPKEY_Bluetooth_Battery 通用经典蓝牙电量通道；
/// 3) 标准 BLE GATT Battery Service (0x180F / 0x2A19) 通道（蓝牙鼠标 / 键盘 / 触控笔等）。
/// </summary>
public sealed class BluetoothBatteryService : IDisposable
{
    private static readonly Regex BthMacRegex = new(@"(?:Dev_|&)([0-9A-Fa-f]{12})(?:_|$|\\)", RegexOptions.Compiled);

    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly object _beaconLock = new();
    private readonly IReadOnlyList<IBluetoothBatteryProtocol> _protocols;
    private readonly Dictionary<string, BluetoothBatteryReading> _latestReadings = new(StringComparer.OrdinalIgnoreCase);

    private BluetoothLEAdvertisementWatcher? _bleWatcher;
    private IReadOnlyList<BluetoothBatteryItem> _cached = Array.Empty<BluetoothBatteryItem>();
    private DateTimeOffset _lastRefreshUtc = DateTimeOffset.MinValue;
    private DateTimeOffset _lastBeaconPushUtc = DateTimeOffset.MinValue;

    public event Action<IReadOnlyList<BluetoothBatteryItem>>? BatteriesChanged;

    public IReadOnlyList<BluetoothBatteryItem> Current => _cached;

    public BluetoothBatteryService(IEnumerable<IBluetoothBatteryProtocol>? customProtocols = null)
    {
        _protocols = customProtocols?.OrderBy(p => p.Priority).ToArray()
                     ?? BluetoothProtocolRegistry.CreateDefaultProtocols();
        StartBleProtocolWatcher();
    }

    private void StartBleProtocolWatcher()
    {
        try
        {
            var watcher = new BluetoothLEAdvertisementWatcher
            {
                ScanningMode = BluetoothLEScanningMode.Passive
            };
            watcher.Received += OnBleAdvertisementReceived;
            watcher.Start();
            _bleWatcher = watcher;
        }
        catch
        {
            // BLE 硬件不可用或蓝牙关闭时静默降级
            _bleWatcher = null;
        }
    }

    private void OnBleAdvertisementReceived(BluetoothLEAdvertisementWatcher sender, BluetoothLEAdvertisementReceivedEventArgs args)
    {
        try
        {
            // 快速过滤非近场设备（桌面范围 >= -78 dBm），避免误收远处陌生人耳机
            if (args.RawSignalStrengthInDBm < -78) return;

            BluetoothBatteryReading? reading = null;
            for (int i = 0; i < _protocols.Count; i++)
            {
                reading = _protocols[i].TryParseAdvertisement(args);
                if (reading is not null) break;
            }

            if (reading is null || !reading.HasSplitParts) return;

            bool shouldPush = false;
            lock (_beaconLock)
            {
                _latestReadings.TryGetValue(reading.Brand, out var prev);
                bool changed = prev is null
                    || prev.LeftPercent != reading.LeftPercent
                    || prev.RightPercent != reading.RightPercent
                    || prev.CasePercent != reading.CasePercent
                    || prev.LeftCharging != reading.LeftCharging
                    || prev.RightCharging != reading.RightCharging
                    || prev.CaseCharging != reading.CaseCharging;

                _latestReadings[reading.Brand] = reading;

                if (changed && (DateTimeOffset.UtcNow - _lastBeaconPushUtc).TotalSeconds >= 3)
                {
                    _lastBeaconPushUtc = DateTimeOffset.UtcNow;
                    shouldPush = true;
                }
            }

            if (shouldPush)
            {
                _ = Task.Run(async () =>
                {
                    var updated = await GetConnectedBatteriesAsync(force: true);
                    BatteriesChanged?.Invoke(updated);
                });
            }
        }
        catch { }
    }

    public Task<IReadOnlyList<BluetoothBatteryItem>> GetConnectedBatteriesAsync(bool force = false)
    {
        return Task.Run(() => GetConnectedBatteriesCoreAsync(force));
    }

    private async Task<IReadOnlyList<BluetoothBatteryItem>> GetConnectedBatteriesCoreAsync(bool force)
    {
        var now = DateTimeOffset.UtcNow;
        if (!force && (now - _lastRefreshUtc).TotalSeconds < 15)
            return _cached;

        if (!await _gate.WaitAsync(0).ConfigureAwait(false))
            return _cached;

        try
        {
            _lastRefreshUtc = now;
            var results = new Dictionary<string, BluetoothBatteryItem>(StringComparer.OrdinalIgnoreCase);

            // 1) 已连接的经典蓝牙设备（PnP 电量 + 匹配厂商协议三路电量增强）
            await CollectClassicBluetoothDevicesAsync(results).ConfigureAwait(false);

            // 2) 已连接的 BLE GATT 电量设备（0x180F）
            await CollectBleGattBatteriesAsync(results).ConfigureAwait(false);

            // 3) 罗技 2.4G 无线接收器外设（Lightspeed / Unifying / Bolt，纯异步重叠 HID++ 2.0，限时 1.5s）
            using var logiCts = new CancellationTokenSource(1500);
            foreach (var logi in await LogitechHidBatteryReader.ReadConnectedDevicesAsync(logiCts.Token).ConfigureAwait(false))
            {
                if (!results.Values.Any(v => string.Equals(v.Name, logi.Name, StringComparison.OrdinalIgnoreCase)))
                {
                    results[logi.Id] = logi;
                }
            }

            // 4) 桌面刚开盖但经典音频尚未建立的近场耳机广播（如 AirPods / 厂商快连弹窗包）
            MergeRecentBeaconsIfNeeded(results);

            _cached = results.Values
                .OrderBy(x => x.IsPending ? 1 : 0)
                .ThenBy(x => x.BatteryPercent)
                .ThenBy(x => x.Name, StringComparer.CurrentCultureIgnoreCase)
                .Take(8)
                .ToList();
        }
        catch
        {
            // 保留上次缓存
        }
        finally
        {
            _gate.Release();
        }

        return _cached;
    }

    private async Task CollectClassicBluetoothDevicesAsync(Dictionary<string, BluetoothBatteryItem> results)
    {
        var pnpBatteryByMac = ReadPnpBluetoothBatteriesByMac();
        string selector = BluetoothDevice.GetDeviceSelectorFromConnectionStatus(BluetoothConnectionStatus.Connected);
        var connectedInfos = await DeviceInformation.FindAllAsync(selector);

        foreach (var info in connectedInfos)
        {
            try
            {
                using var btDev = await BluetoothDevice.FromIdAsync(info.Id);
                if (btDev is null || btDev.ConnectionStatus != BluetoothConnectionStatus.Connected)
                    continue;

                string mac = btDev.BluetoothAddress.ToString("X12");
                string name = CleanDeviceName(string.IsNullOrWhiteSpace(btDev.Name) ? info.Name : btDev.Name);
                if (string.IsNullOrWhiteSpace(name)) continue;

                string deviceId = btDev.DeviceId ?? string.Empty;
                var matchedProtocol = FindMatchingProtocol(name, deviceId);
                var bleReading = TryGetFreshReadingFor(matchedProtocol, TimeSpan.FromHours(6));
                bool hasPnp = pnpBatteryByMac.TryGetValue(mac, out int pnpPct);

                if (bleReading is not null)
                {
                    results[mac] = new BluetoothBatteryItem(
                        Id: mac,
                        Name: name,
                        BatteryPercent: bleReading.MainPercent,
                        Kind: "headset",
                        Detail: bleReading.BuildDetail(),
                        IsPending: false,
                        LeftPercent: bleReading.LeftPercent,
                        RightPercent: bleReading.RightPercent,
                        CasePercent: bleReading.CasePercent,
                        LeftCharging: bleReading.LeftCharging,
                        RightCharging: bleReading.RightCharging,
                        CaseCharging: bleReading.CaseCharging,
                        Brand: bleReading.Brand);
                    continue;
                }

                if (hasPnp)
                {
                    results[mac] = new BluetoothBatteryItem(
                        Id: mac,
                        Name: name,
                        BatteryPercent: pnpPct,
                        Kind: ClassifyDeviceKind(name),
                        Detail: "蓝牙已连接",
                        Brand: matchedProtocol?.Brand);
                    continue;
                }

                // Apple 耳机不走 Windows HFP DEVPKEY，等待下一次 BLE 广播包同步三路电量
                if (matchedProtocol is AppleContinuityProtocol)
                {
                    results[mac] = new BluetoothBatteryItem(
                        Id: mac,
                        Name: name,
                        BatteryPercent: 100,
                        Kind: "headset",
                        Detail: "已连接 · 开盖或摘戴一次同步电量",
                        IsPending: true,
                        Brand: matchedProtocol.Brand);
                }
            }
            catch { }
        }
    }

    private IBluetoothBatteryProtocol? FindMatchingProtocol(string name, string deviceId)
    {
        for (int i = 0; i < _protocols.Count; i++)
        {
            if (_protocols[i].MatchesConnectedDevice(name, deviceId))
                return _protocols[i];
        }
        return null;
    }

    private BluetoothBatteryReading? TryGetFreshReadingFor(IBluetoothBatteryProtocol? protocol, TimeSpan maxAge)
    {
        if (protocol is null) return null;

        lock (_beaconLock)
        {
            var now = DateTimeOffset.UtcNow;
            if (_latestReadings.TryGetValue(protocol.Brand, out var exact) && (now - exact.SeenUtc) <= maxAge)
                return exact;

            // 兼容支持 Google Fast Pair 的安卓耳机（OPPO / 一加 / 小米等）
            if (protocol is not AppleContinuityProtocol &&
                _latestReadings.TryGetValue("FastPair", out var fp) &&
                (now - fp.SeenUtc) <= maxAge)
            {
                return fp;
            }
        }
        return null;
    }

    private void MergeRecentBeaconsIfNeeded(Dictionary<string, BluetoothBatteryItem> results)
    {
        List<BluetoothBatteryReading> freshBeacons;
        lock (_beaconLock)
        {
            var now = DateTimeOffset.UtcNow;
            freshBeacons = _latestReadings.Values
                .Where(r => (now - r.SeenUtc).TotalSeconds <= 90 && r.HasSplitParts)
                .ToList();
        }

        foreach (var r in freshBeacons)
        {
            bool alreadyRepresented = results.Values.Any(v =>
                string.Equals(v.Brand, r.Brand, StringComparison.OrdinalIgnoreCase) ||
                (!string.IsNullOrWhiteSpace(r.ModelHint) &&
                 v.Name.Contains(r.ModelHint, StringComparison.OrdinalIgnoreCase)));
            if (alreadyRepresented) continue;

            string key = $"BLE_{r.Brand}";
            results[key] = new BluetoothBatteryItem(
                Id: key,
                Name: r.ModelHint ?? $"{r.Brand} 耳机",
                BatteryPercent: r.MainPercent,
                Kind: "headset",
                Detail: r.BuildDetail(),
                IsPending: false,
                LeftPercent: r.LeftPercent,
                RightPercent: r.RightPercent,
                CasePercent: r.CasePercent,
                LeftCharging: r.LeftCharging,
                RightCharging: r.RightCharging,
                CaseCharging: r.CaseCharging,
                Brand: r.Brand);
        }
    }

    private static Dictionary<string, int> ReadPnpBluetoothBatteriesByMac()
    {
        var map = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
        var kBatt = new DEVPROPKEY { fmtid = new Guid("104EA319-6EE2-4701-BD47-8DDBF425BBE5"), pid = 2 };

        foreach (var filter in new[] { "BTHENUM", "BTHLEDEVICE" })
        {
            try
            {
                if (CM_Get_Device_ID_List_SizeW(out uint len, filter, CM_GETIDLIST_FILTER_ENUMERATOR) != 0 || len <= 1)
                    continue;

                var buf = new char[len];
                if (CM_Get_Device_ID_ListW(filter, buf, len, CM_GETIDLIST_FILTER_ENUMERATOR) != 0)
                    continue;

                var raw = new string(buf);
                foreach (var instanceId in raw.Split('\0', StringSplitOptions.RemoveEmptyEntries))
                {
                    if (CM_Locate_DevNodeW(out uint devInst, instanceId, CM_LOCATE_DEVNODE_PHANTOM) != 0)
                        continue;

                    uint propSize = 8;
                    var propBuf = new byte[8];
                    if (CM_Get_DevNode_PropertyW(devInst, ref kBatt, out _, propBuf, ref propSize, 0) != 0 || propSize < 1)
                        continue;

                    int pct = propBuf[0];
                    if (pct is < 0 or > 100) continue;

                    var m = BthMacRegex.Match(instanceId);
                    if (m.Success)
                    {
                        map[m.Groups[1].Value.ToUpperInvariant()] = pct;
                    }
                }
            }
            catch { }
        }

        return map;
    }

    private static async Task CollectBleGattBatteriesAsync(Dictionary<string, BluetoothBatteryItem> results)
    {
        try
        {
            string bleSelector = BluetoothLEDevice.GetDeviceSelectorFromConnectionStatus(BluetoothConnectionStatus.Connected);
            var bleDevices = await DeviceInformation.FindAllAsync(bleSelector);

            foreach (var info in bleDevices)
            {
                try
                {
                    using var ble = await BluetoothLEDevice.FromIdAsync(info.Id);
                    if (ble is null || ble.ConnectionStatus != BluetoothConnectionStatus.Connected) continue;

                    string mac = ble.BluetoothAddress.ToString("X12");
                    if (results.ContainsKey(mac)) continue;

                    string name = CleanDeviceName(string.IsNullOrWhiteSpace(ble.Name) ? info.Name : ble.Name);
                    if (string.IsNullOrWhiteSpace(name)) continue;

                    var svcResult = await ble.GetGattServicesForUuidAsync(GattServiceUuids.Battery, BluetoothCacheMode.Cached);
                    if (svcResult.Status != GattCommunicationStatus.Success || svcResult.Services.Count == 0) continue;

                    using var svc = svcResult.Services[0];
                    var chResult = await svc.GetCharacteristicsForUuidAsync(GattCharacteristicUuids.BatteryLevel, BluetoothCacheMode.Cached);
                    if (chResult.Status != GattCommunicationStatus.Success || chResult.Characteristics.Count == 0) continue;

                    var readResult = await chResult.Characteristics[0].ReadValueAsync(BluetoothCacheMode.Cached);
                    if (readResult.Status == GattCommunicationStatus.Success && readResult.Value is { Length: >= 1 })
                    {
                        using var reader = DataReader.FromBuffer(readResult.Value);
                        byte level = reader.ReadByte();
                        if (level <= 100)
                        {
                            results[mac] = new BluetoothBatteryItem(mac, name, level, ClassifyDeviceKind(name), "BLE 已连接", Brand: "Standard");
                        }
                    }
                }
                catch { }
            }
        }
        catch { }
    }

    private static string CleanDeviceName(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return string.Empty;
        string s = raw.Trim();
        foreach (var suffix in new[] { " Hands-Free AG Audio", " Hands-Free AG", " Hands-Free", " Stereo", " Avrcp Transport", " LE" })
        {
            if (s.EndsWith(suffix, StringComparison.OrdinalIgnoreCase) && s.Length > suffix.Length + 1)
            {
                s = s[..^suffix.Length].Trim();
            }
        }
        return s;
    }

    private static string ClassifyDeviceKind(string name)
    {
        string n = name.ToLowerInvariant();
        if (n.Contains("mouse") || n.Contains("mx master") || n.Contains("mx anywhere") || n.Contains("鼠标") || n.Contains("basilisk") || n.Contains("deathadder") || n.Contains("g pro"))
            return "mouse";
        if (n.Contains("key") || n.Contains("kbd") || n.Contains("键盘") || n.Contains("keychron") || n.Contains("hhkb"))
            return "keyboard";
        if (n.Contains("xbox") || n.Contains("controller") || n.Contains("dualshock") || n.Contains("dualsense") || n.Contains("gamepad") || n.Contains("手柄") || n.Contains("joy-con"))
            return "gamepad";
        if (n.Contains("pen") || n.Contains("pencil") || n.Contains("stylus") || n.Contains("触控笔"))
            return "pen";
        if (n.Contains("airpods") || n.Contains("beats") || n.Contains("buds") || n.Contains("enco") || n.Contains("freebuds") || n.Contains("freeclip") || n.Contains("air4") || n.Contains("head") || n.Contains("ear") || n.Contains("tws") || n.Contains("wh-") || n.Contains("wf-") || n.Contains("bose") || n.Contains("jbl") || n.Contains("耳机") || n.Contains("audio") || n.Contains("speaker") || n.Contains("音箱"))
            return "headset";
        return "device";
    }

    public void Dispose()
    {
        if (_bleWatcher is not null)
        {
            try
            {
                _bleWatcher.Received -= OnBleAdvertisementReceived;
                _bleWatcher.Stop();
            }
            catch { }
            _bleWatcher = null;
        }
    }

    #region CfgMgr32 Win32 PnP Interop

    private const uint CM_GETIDLIST_FILTER_ENUMERATOR = 0x00000001;
    private const int CM_LOCATE_DEVNODE_PHANTOM = 0x00000001;

    [StructLayout(LayoutKind.Sequential)]
    private struct DEVPROPKEY
    {
        public Guid fmtid;
        public uint pid;
    }

    [DllImport("CfgMgr32.dll", CharSet = CharSet.Unicode)]
    private static extern int CM_Get_Device_ID_List_SizeW(out uint pulLen, string pszFilter, uint ulFlags);

    [DllImport("CfgMgr32.dll", CharSet = CharSet.Unicode)]
    private static extern int CM_Get_Device_ID_ListW(string pszFilter, [Out] char[] Buffer, uint BufferLen, uint ulFlags);

    [DllImport("CfgMgr32.dll", CharSet = CharSet.Unicode)]
    private static extern int CM_Locate_DevNodeW(out uint pdnDevInst, string pDeviceID, int ulFlags);

    [DllImport("CfgMgr32.dll", CharSet = CharSet.Unicode)]
    private static extern int CM_Get_DevNode_PropertyW(
        uint dnDevInst,
        ref DEVPROPKEY PropertyKey,
        out uint PropertyType,
        [Out] byte[] PropertyBuffer,
        ref uint PropertyBufferSize,
        uint ulFlags);

    #endregion
}
