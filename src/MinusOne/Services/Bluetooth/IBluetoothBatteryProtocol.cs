using Windows.Devices.Bluetooth.Advertisement;
using Windows.Storage.Streams;

namespace MinusOne.Services.Bluetooth;

/// <summary>
/// 标准化蓝牙耳机/外设电量解析结果（支持单电量及 TWS 左耳 / 右耳 / 充电仓三路独立电量）。
/// </summary>
public sealed record BluetoothBatteryReading(
    string Brand,
    string? ModelHint,
    int? LeftPercent,
    int? RightPercent,
    int? CasePercent,
    bool LeftCharging,
    bool RightCharging,
    bool CaseCharging,
    int Rssi,
    DateTimeOffset SeenUtc)
{
    public bool HasSplitParts => LeftPercent.HasValue || RightPercent.HasValue || CasePercent.HasValue;

    public int MainPercent
    {
        get
        {
            if (LeftPercent.HasValue && RightPercent.HasValue)
                return Math.Min(LeftPercent.Value, RightPercent.Value);
            return LeftPercent ?? RightPercent ?? CasePercent ?? 0;
        }
    }

    public string BuildDetail()
    {
        var parts = new List<string>(3);
        if (LeftPercent.HasValue) parts.Add($"左 {LeftPercent.Value}%{(LeftCharging ? "⚡" : "")}");
        if (RightPercent.HasValue) parts.Add($"右 {RightPercent.Value}%{(RightCharging ? "⚡" : "")}");
        if (CasePercent.HasValue) parts.Add($"仓 {CasePercent.Value}%{(CaseCharging ? "⚡" : "")}");
        return parts.Count > 0 ? string.Join(" · ", parts) : "蓝牙已连接";
    }
}

/// <summary>
/// 蓝牙设备电量协议适配器抽象接口。
/// 后续新增任意品牌耳机（如 Samsung / Nothing / Sony / Bose 等），
/// 只需实现本接口并在 <see cref="BluetoothProtocolRegistry"/> 注册即可，无需改动调度与 UI 代码。
/// </summary>
public interface IBluetoothBatteryProtocol
{
    /// <summary>协议/品牌标识（如 Apple / Xiaomi / Huawei / Oppo / Vivo / Meizu / FastPair）。</summary>
    string Brand { get; }

    /// <summary>优先级（数值越小越优先匹配）。</summary>
    int Priority { get; }

    /// <summary>判断某个已连接的经典蓝牙设备是否归属该协议/品牌。</summary>
    bool MatchesConnectedDevice(string deviceName, string deviceId);

    /// <summary>尝试从 BLE 广播包中解析电量（无法识别时返回 null）。</summary>
    BluetoothBatteryReading? TryParseAdvertisement(BluetoothLEAdvertisementReceivedEventArgs args);
}

/// <summary>
/// 蓝牙协议解析辅助工具与注册表。
/// </summary>
public static class BluetoothProtocolRegistry
{
    public static IReadOnlyList<IBluetoothBatteryProtocol> CreateDefaultProtocols() =>
        new IBluetoothBatteryProtocol[]
        {
            new AppleContinuityProtocol(),
            new XiaomiHeadsetProtocol(),
            new HuaweiHonorHeadsetProtocol(),
            new OppoOnePlusHeadsetProtocol(),
            new VivoMeizuHeadsetProtocol(),
            new GoogleFastPairProtocol()
        }
        .OrderBy(p => p.Priority)
        .ToArray();

    internal static byte[] ReadBufferBytes(IBuffer buffer)
    {
        var bytes = new byte[buffer.Length];
        DataReader.FromBuffer(buffer).ReadBytes(bytes);
        return bytes;
    }

    internal static bool NameContainsAny(string name, params string[] keywords)
    {
        foreach (var kw in keywords)
        {
            if (name.Contains(kw, StringComparison.OrdinalIgnoreCase))
                return true;
        }
        return false;
    }

    internal static (int? Percent, bool Charging) DecodeSignedBatteryByte(byte raw)
    {
        bool charging = (raw & 0x80) != 0;
        int val = raw & 0x7F;
        if (val is < 0 or > 100) return (null, false);
        return (val, charging);
    }
}
