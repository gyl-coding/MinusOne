using Windows.Devices.Bluetooth.Advertisement;

namespace MinusOne.Services.Bluetooth;

/// <summary>
/// Apple Continuity BLE Proximity Pairing 协议适配器（CompanyId 0x004C, Type 0x07）。
/// 支持 AirPods 1/2/3/4、AirPods Pro 1/2、AirPods Max 及 Beats 系列，精准拆分左耳 / 右耳 / 充电仓与充电状态。
/// </summary>
public sealed class AppleContinuityProtocol : IBluetoothBatteryProtocol
{
    public const ushort CompanyId = 0x004C;

    public string Brand => "Apple";
    public int Priority => 10;

    public bool MatchesConnectedDevice(string deviceName, string deviceId)
    {
        if (BluetoothProtocolRegistry.NameContainsAny(deviceName, "AirPods", "Beats", "Powerbeats", "Solo Buds", "Studio Buds"))
            return true;

        return deviceId.Contains("004c", StringComparison.OrdinalIgnoreCase);
    }

    public BluetoothBatteryReading? TryParseAdvertisement(BluetoothLEAdvertisementReceivedEventArgs args)
    {
        if (args.RawSignalStrengthInDBm < -78) return null;

        foreach (var md in args.Advertisement.ManufacturerData)
        {
            if (md.CompanyId != CompanyId || md.Data.Length < 8) continue;

            var bytes = BluetoothProtocolRegistry.ReadBufferBytes(md.Data);
            if (bytes[0] != 0x07) continue;

            ushort modelCode = (ushort)((bytes[3] << 8) | bytes[4]);
            bool flipped = (bytes[5] & 0x20) == 0;
            int upper = (bytes[6] >> 4) & 0x0F;
            int lower = bytes[6] & 0x0F;
            int leftRaw = flipped ? lower : upper;
            int rightRaw = flipped ? upper : lower;
            int caseRaw = bytes[7] & 0x0F;

            int chargeFlags = (bytes[7] >> 4) & 0x0F;
            bool leftChg = (chargeFlags & (flipped ? 0x01 : 0x02)) != 0;
            bool rightChg = (chargeFlags & (flipped ? 0x02 : 0x01)) != 0;
            bool caseChg = (chargeFlags & 0x04) != 0;

            int? leftPct = leftRaw <= 10 ? Math.Min(100, leftRaw * 10) : null;
            int? rightPct = rightRaw <= 10 ? Math.Min(100, rightRaw * 10) : null;
            int? casePct = caseRaw <= 10 ? Math.Min(100, caseRaw * 10) : null;

            if (leftPct is null && rightPct is null && casePct is null)
                continue;

            return new BluetoothBatteryReading(
                Brand: Brand,
                ModelHint: MapModelName(modelCode),
                LeftPercent: leftPct,
                RightPercent: rightPct,
                CasePercent: casePct,
                LeftCharging: leftChg,
                RightCharging: rightChg,
                CaseCharging: caseChg,
                Rssi: args.RawSignalStrengthInDBm,
                SeenUtc: DateTimeOffset.UtcNow);
        }

        return null;
    }

    private static string MapModelName(ushort modelCode) => modelCode switch
    {
        0x0220 => "AirPods",
        0x0F20 => "AirPods 2",
        0x1320 => "AirPods 3",
        0x1920 or 0x1B20 => "AirPods 4",
        0x0E20 => "AirPods Pro",
        0x1420 or 0x2420 => "AirPods Pro 2",
        0x0A20 => "AirPods Max",
        _ => "AirPods"
    };
}
