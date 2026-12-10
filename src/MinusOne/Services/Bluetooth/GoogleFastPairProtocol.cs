using Windows.Devices.Bluetooth.Advertisement;

namespace MinusOne.Services.Bluetooth;

/// <summary>
/// Google Fast Pair 开放 BLE Service Data (UUID 0xFE2C) 电量协议适配器。
/// 广泛兼容支持 Fast Pair 的 OPPO Enco / 一加 Buds / 小米国际版 / 索尼 / JBL / Pixel Buds 等 TWS 耳机。
/// 帧结构：Service Data (0x16) 前 2 字节为小端 UUID 0x2C, 0xFE，后续 TLV 中 Type=0x33/0x34 (长度3) 为 [左耳, 右耳, 充电仓]。
/// </summary>
public sealed class GoogleFastPairProtocol : IBluetoothBatteryProtocol
{
    public string Brand => "FastPair";
    public int Priority => 90;

    public bool MatchesConnectedDevice(string deviceName, string deviceId) =>
        BluetoothProtocolRegistry.NameContainsAny(
            deviceName,
            "Buds", "Enco", "FreeBuds", "Earbuds", "TWS", "WF-", "WH-", "JBL", "Pixel Buds", "Nothing Ear");

    public BluetoothBatteryReading? TryParseAdvertisement(BluetoothLEAdvertisementReceivedEventArgs args)
    {
        if (args.RawSignalStrengthInDBm < -75) return null;

        foreach (var section in args.Advertisement.DataSections)
        {
            // 0x16 = Service Data - 16-bit UUID
            if (section.DataType != 0x16 || section.Data.Length < 6) continue;

            var bytes = BluetoothProtocolRegistry.ReadBufferBytes(section.Data);
            // Little-endian 0xFE2C -> [0x2C, 0xFE]
            if (bytes[0] != 0x2C || bytes[1] != 0xFE) continue;

            // Scan payload after 2-byte UUID for Fast Pair Battery Data field:
            // header byte: high nibble = length (3), low nibble = type (0x3 = show UI, 0x4 = hide UI)
            for (int i = 2; i <= bytes.Length - 4; i++)
            {
                byte hdr = bytes[i];
                int len = (hdr >> 4) & 0x0F;
                int type = hdr & 0x0F;
                if (len == 3 && (type == 0x03 || type == 0x04) && i + 3 < bytes.Length)
                {
                    var (lPct, lChg) = BluetoothProtocolRegistry.DecodeSignedBatteryByte(bytes[i + 1]);
                    var (rPct, rChg) = BluetoothProtocolRegistry.DecodeSignedBatteryByte(bytes[i + 2]);
                    var (cPct, cChg) = BluetoothProtocolRegistry.DecodeSignedBatteryByte(bytes[i + 3]);

                    if (lPct is null && rPct is null && cPct is null)
                        continue;

                    return new BluetoothBatteryReading(
                        Brand: Brand,
                        ModelHint: string.IsNullOrWhiteSpace(args.Advertisement.LocalName) ? "蓝牙耳机" : args.Advertisement.LocalName.Trim(),
                        LeftPercent: lPct,
                        RightPercent: rPct,
                        CasePercent: cPct,
                        LeftCharging: lChg,
                        RightCharging: rChg,
                        CaseCharging: cChg,
                        Rssi: args.RawSignalStrengthInDBm,
                        SeenUtc: DateTimeOffset.UtcNow);
                }
            }
        }

        return null;
    }
}
