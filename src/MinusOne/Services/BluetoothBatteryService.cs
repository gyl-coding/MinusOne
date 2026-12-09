using Windows.Devices.Bluetooth;
using Windows.Devices.Bluetooth.GenericAttributeProfile;
using Windows.Devices.Enumeration;
using Windows.Storage.Streams;

namespace MinusOne.Services;

public sealed record BluetoothBatteryItem(
    string Id,
    string Name,
    int BatteryPercent,
    string Kind);

/// <summary>
/// Zero-admin, zero-driver Bluetooth connected peripheral battery reader.
/// Combines:
/// 1) Windows PnP DEVPKEY_Bluetooth_Battery ({104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2) for Classic Bluetooth headsets/speakers/controllers;
/// 2) BLE GATT Battery Service (0x180F / 0x2A19) for connected BLE mice/keyboards/pens.
/// Throttled to once every 20s only while sidebar is visible.
/// </summary>
public sealed class BluetoothBatteryService
{
    private const string PropBluetoothBattery = "{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2";
    private const string PropIsConnected = "System.Devices.Aep.IsConnected";
    private const string PropDevConnected = "System.Devices.Connected";
    private const string PropContainerId = "System.Devices.ContainerId";

    private readonly SemaphoreSlim _gate = new(1, 1);
    private IReadOnlyList<BluetoothBatteryItem> _cached = Array.Empty<BluetoothBatteryItem>();
    private DateTimeOffset _lastRefreshUtc = DateTimeOffset.MinValue;

    public IReadOnlyList<BluetoothBatteryItem> Current => _cached;

    public async Task<IReadOnlyList<BluetoothBatteryItem>> GetConnectedBatteriesAsync(bool force = false)
    {
        var now = DateTimeOffset.UtcNow;
        if (!force && (now - _lastRefreshUtc).TotalSeconds < 20)
            return _cached;

        if (!await _gate.WaitAsync(0))
            return _cached;

        try
        {
            _lastRefreshUtc = now;
            var results = new Dictionary<string, BluetoothBatteryItem>(StringComparer.OrdinalIgnoreCase);

            // 1) Classic Bluetooth & Association Endpoints with DEVPKEY_Bluetooth_Battery
            await CollectPnpBluetoothBatteriesAsync(results);

            // 2) Connected BLE devices exposing standard GATT Battery Service (0x180F)
            await CollectBleGattBatteriesAsync(results);

            _cached = results.Values
                .OrderBy(x => x.BatteryPercent)
                .ThenBy(x => x.Name, StringComparer.CurrentCultureIgnoreCase)
                .Take(8)
                .ToList();
        }
        catch
        {
            // Bluetooth radio absent or disabled -> keep empty list quietly
        }
        finally
        {
            _gate.Release();
        }

        return _cached;
    }

    private static async Task CollectPnpBluetoothBatteriesAsync(Dictionary<string, BluetoothBatteryItem> results)
    {
        try
        {
            // Query connected Bluetooth Classic devices first to track active container IDs
            var connectedContainers = new HashSet<Guid>();
            string btConnectedSelector = BluetoothDevice.GetDeviceSelectorFromConnectionStatus(BluetoothConnectionStatus.Connected);
            var connectedBt = await DeviceInformation.FindAllAsync(btConnectedSelector, new[] { PropContainerId, PropBluetoothBattery });
            foreach (var dev in connectedBt)
            {
                if (dev.Properties.TryGetValue(PropContainerId, out var cidObj) && cidObj is Guid cid && cid != Guid.Empty)
                {
                    connectedContainers.Add(cid);
                }

                if (TryExtractBatteryByte(dev.Properties, out int pct) && !string.IsNullOrWhiteSpace(dev.Name))
                {
                    string key = GetContainerKey(dev);
                    results[key] = new BluetoothBatteryItem(key, CleanDeviceName(dev.Name), pct, ClassifyDeviceKind(dev.Name));
                }
            }

            if (connectedContainers.Count == 0)
                return;

            // Classic HFP hands-free battery property is often stored on a sibling Device node sharing the same ContainerId
            var devNodes = await DeviceInformation.FindAllAsync(
                string.Empty,
                new[] { PropBluetoothBattery, PropContainerId, PropDevConnected });

            foreach (var node in devNodes)
            {
                if (!node.Properties.TryGetValue(PropContainerId, out var cidObj) || cidObj is not Guid cid)
                    continue;
                if (!connectedContainers.Contains(cid))
                    continue;

                if (!TryExtractBatteryByte(node.Properties, out int pct))
                    continue;

                string key = cid.ToString("N");
                if (results.ContainsKey(key)) continue;

                string name = CleanDeviceName(node.Name);
                if (string.IsNullOrWhiteSpace(name)) continue;

                results[key] = new BluetoothBatteryItem(key, name, pct, ClassifyDeviceKind(name));
            }
        }
        catch { }
    }

    private static async Task CollectBleGattBatteriesAsync(Dictionary<string, BluetoothBatteryItem> results)
    {
        try
        {
            string bleSelector = BluetoothLEDevice.GetDeviceSelectorFromConnectionStatus(BluetoothConnectionStatus.Connected);
            var bleDevices = await DeviceInformation.FindAllAsync(bleSelector, new[] { PropContainerId, PropBluetoothBattery });

            foreach (var info in bleDevices)
            {
                string key = GetContainerKey(info);
                if (results.ContainsKey(key)) continue;

                string name = CleanDeviceName(info.Name);
                if (string.IsNullOrWhiteSpace(name)) continue;

                if (TryExtractBatteryByte(info.Properties, out int propPct))
                {
                    results[key] = new BluetoothBatteryItem(key, name, propPct, ClassifyDeviceKind(name));
                    continue;
                }

                try
                {
                    using var ble = await BluetoothLEDevice.FromIdAsync(info.Id);
                    if (ble is null || ble.ConnectionStatus != BluetoothConnectionStatus.Connected) continue;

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
                            results[key] = new BluetoothBatteryItem(key, name, level, ClassifyDeviceKind(name));
                        }
                    }
                }
                catch { }
            }
        }
        catch { }
    }

    private static bool TryExtractBatteryByte(IReadOnlyDictionary<string, object> props, out int pct)
    {
        pct = 0;
        if (!props.TryGetValue(PropBluetoothBattery, out var raw) || raw is null)
            return false;

        int val = raw switch
        {
            byte b => b,
            ushort us => us,
            int i => i,
            uint ui => (int)ui,
            _ => -1
        };

        if (val is >= 0 and <= 100)
        {
            pct = val;
            return true;
        }
        return false;
    }

    private static string GetContainerKey(DeviceInformation info)
    {
        if (info.Properties.TryGetValue(PropContainerId, out var cidObj) && cidObj is Guid cid && cid != Guid.Empty)
            return cid.ToString("N");
        return info.Id;
    }

    private static string CleanDeviceName(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return string.Empty;
        string s = raw.Trim();
        foreach (var suffix in new[] { " Hands-Free AG Audio", " Hands-Free", " Stereo", " Avrcp Transport", " LE" })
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
        if (n.Contains("airpods") || n.Contains("buds") || n.Contains("head") || n.Contains("ear") || n.Contains("wh-") || n.Contains("wf-") || n.Contains("bose") || n.Contains("耳机") || n.Contains("audio") || n.Contains("speaker") || n.Contains("音箱"))
            return "headset";
        return "device";
    }
}
