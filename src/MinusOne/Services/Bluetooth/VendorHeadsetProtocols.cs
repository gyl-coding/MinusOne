using Windows.Devices.Bluetooth.Advertisement;

namespace MinusOne.Services.Bluetooth;

/// <summary>
/// 小米 / Redmi 蓝牙耳机协议适配器（CompanyId 0x038F / Mi Service Data 0xFE95）。
/// 支持 Xiaomi Buds / Redmi Buds / FlipBuds / AirDots 等，解析广播中的左耳 / 右耳 / 充电仓电量。
/// </summary>
public sealed class XiaomiHeadsetProtocol : IBluetoothBatteryProtocol
{
    public const ushort CompanyId = 0x038F;

    public string Brand => "Xiaomi";
    public int Priority => 20;

    public bool MatchesConnectedDevice(string deviceName, string deviceId) =>
        BluetoothProtocolRegistry.NameContainsAny(
            deviceName, "Xiaomi", "Redmi", "Mi True", "Mi Air", "AirDots", "FlipBuds", "小米", "红米")
        || deviceId.Contains("038f", StringComparison.OrdinalIgnoreCase);

    public BluetoothBatteryReading? TryParseAdvertisement(BluetoothLEAdvertisementReceivedEventArgs args)
    {
        if (args.RawSignalStrengthInDBm < -75) return null;

        // 1) Xiaomi ManufacturerData (CompanyId 0x038F)
        foreach (var md in args.Advertisement.ManufacturerData)
        {
            if (md.CompanyId != CompanyId || md.Data.Length < 10) continue;
            var bytes = BluetoothProtocolRegistry.ReadBufferBytes(md.Data);

            // Xiaomi TWS Proximity Popup payload: header 0x01/0x02 + battery triplet in trailing TLV
            var reading = TryExtractTripletFromXiaomiPayload(bytes, args);
            if (reading is not null) return reading;
        }

        // 2) Xiaomi Service Data 0xFE95 (MiBeacon / Audio)
        foreach (var section in args.Advertisement.DataSections)
        {
            if (section.DataType != 0x16 || section.Data.Length < 10) continue;
            var bytes = BluetoothProtocolRegistry.ReadBufferBytes(section.Data);
            if (bytes[0] != 0x95 || bytes[1] != 0xFE) continue;

            var reading = TryExtractTripletFromXiaomiPayload(bytes, args);
            if (reading is not null) return reading;
        }

        return null;
    }

    private BluetoothBatteryReading? TryExtractTripletFromXiaomiPayload(byte[] bytes, BluetoothLEAdvertisementReceivedEventArgs args)
    {
        // Xiaomi audio popup frames carry tag 0x04 / 0x05 with 3 battery bytes [Left, Right, Case] (bit 7 = charging, 0..100)
        for (int i = 2; i <= bytes.Length - 5; i++)
        {
            if ((bytes[i] == 0x04 || bytes[i] == 0x05) && bytes[i + 1] == 0x03)
            {
                var (lPct, lChg) = BluetoothProtocolRegistry.DecodeSignedBatteryByte(bytes[i + 2]);
                var (rPct, rChg) = BluetoothProtocolRegistry.DecodeSignedBatteryByte(bytes[i + 3]);
                var (cPct, cChg) = BluetoothProtocolRegistry.DecodeSignedBatteryByte(bytes[i + 4]);
                if (lPct is null && rPct is null && cPct is null) continue;

                return new BluetoothBatteryReading(
                    Brand: Brand,
                    ModelHint: string.IsNullOrWhiteSpace(args.Advertisement.LocalName) ? "Xiaomi Buds" : args.Advertisement.LocalName.Trim(),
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
        return null;
    }
}

/// <summary>
/// 华为 / 荣耀 蓝牙耳机协议适配器（CompanyId 0x027D Huawei / 0x060D Honor）。
/// 支持 HUAWEI FreeBuds / FreeClip / FreeLace 与 HONOR Earbuds 系列。
/// </summary>
public sealed class HuaweiHonorHeadsetProtocol : IBluetoothBatteryProtocol
{
    public const ushort HuaweiCompanyId = 0x027D;
    public const ushort HonorCompanyId = 0x060D;

    public string Brand => "Huawei";
    public int Priority => 30;

    public bool MatchesConnectedDevice(string deviceName, string deviceId) =>
        BluetoothProtocolRegistry.NameContainsAny(
            deviceName, "HUAWEI", "FreeBuds", "FreeClip", "FreeLace", "HONOR", "Earbuds", "华为", "荣耀")
        || deviceId.Contains("027d", StringComparison.OrdinalIgnoreCase)
        || deviceId.Contains("060d", StringComparison.OrdinalIgnoreCase);

    public BluetoothBatteryReading? TryParseAdvertisement(BluetoothLEAdvertisementReceivedEventArgs args)
    {
        if (args.RawSignalStrengthInDBm < -75) return null;

        foreach (var md in args.Advertisement.ManufacturerData)
        {
            if ((md.CompanyId != HuaweiCompanyId && md.CompanyId != HonorCompanyId) || md.Data.Length < 10)
                continue;

            var bytes = BluetoothProtocolRegistry.ReadBufferBytes(md.Data);
            // Huawei/Honor Nearby Proximity BLE frame: battery TLV type 0x0A/0x0C with 3 bytes [L, R, Case]
            for (int i = 2; i <= bytes.Length - 5; i++)
            {
                if ((bytes[i] == 0x0A || bytes[i] == 0x0C) && bytes[i + 1] == 0x03)
                {
                    var (lPct, lChg) = BluetoothProtocolRegistry.DecodeSignedBatteryByte(bytes[i + 2]);
                    var (rPct, rChg) = BluetoothProtocolRegistry.DecodeSignedBatteryByte(bytes[i + 3]);
                    var (cPct, cChg) = BluetoothProtocolRegistry.DecodeSignedBatteryByte(bytes[i + 4]);
                    if (lPct is null && rPct is null && cPct is null) continue;

                    string fallbackModel = md.CompanyId == HonorCompanyId ? "HONOR Earbuds" : "HUAWEI FreeBuds";
                    return new BluetoothBatteryReading(
                        Brand: Brand,
                        ModelHint: string.IsNullOrWhiteSpace(args.Advertisement.LocalName) ? fallbackModel : args.Advertisement.LocalName.Trim(),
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

/// <summary>
/// OPPO / 一加 / realme 蓝牙耳机协议适配器（CompanyId 0x079A OPPO / 0x06D0 OnePlus / 0x0935 realme）。
/// 支持 OPPO Enco / OnePlus Buds / realme Buds 系列（同时兼容 Google Fast Pair）。
/// </summary>
public sealed class OppoOnePlusHeadsetProtocol : IBluetoothBatteryProtocol
{
    public const ushort OppoCompanyId = 0x079A;
    public const ushort OnePlusCompanyId = 0x06D0;
    public const ushort RealmeCompanyId = 0x0935;

    public string Brand => "Oppo";
    public int Priority => 40;

    public bool MatchesConnectedDevice(string deviceName, string deviceId) =>
        BluetoothProtocolRegistry.NameContainsAny(
            deviceName, "OPPO", "Enco", "OnePlus", "一加", "realme", "真我")
        || deviceId.Contains("079a", StringComparison.OrdinalIgnoreCase)
        || deviceId.Contains("06d0", StringComparison.OrdinalIgnoreCase);

    public BluetoothBatteryReading? TryParseAdvertisement(BluetoothLEAdvertisementReceivedEventArgs args)
    {
        if (args.RawSignalStrengthInDBm < -75) return null;

        foreach (var md in args.Advertisement.ManufacturerData)
        {
            if (md.CompanyId is not (OppoCompanyId or OnePlusCompanyId or RealmeCompanyId) || md.Data.Length < 10)
                continue;

            var bytes = BluetoothProtocolRegistry.ReadBufferBytes(md.Data);
            // HeyTap / ColorOS proximity frame carries 3-byte battery block after type 0x03/0x06
            for (int i = 2; i <= bytes.Length - 5; i++)
            {
                if ((bytes[i] == 0x03 || bytes[i] == 0x06) && bytes[i + 1] == 0x03)
                {
                    var (lPct, lChg) = BluetoothProtocolRegistry.DecodeSignedBatteryByte(bytes[i + 2]);
                    var (rPct, rChg) = BluetoothProtocolRegistry.DecodeSignedBatteryByte(bytes[i + 3]);
                    var (cPct, cChg) = BluetoothProtocolRegistry.DecodeSignedBatteryByte(bytes[i + 4]);
                    if (lPct is null && rPct is null && cPct is null) continue;

                    string fallbackModel = md.CompanyId == OnePlusCompanyId ? "OnePlus Buds" : "OPPO Enco";
                    return new BluetoothBatteryReading(
                        Brand: Brand,
                        ModelHint: string.IsNullOrWhiteSpace(args.Advertisement.LocalName) ? fallbackModel : args.Advertisement.LocalName.Trim(),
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

/// <summary>
/// vivo / iQOO / 魅族 蓝牙耳机协议适配器（CompanyId 0x08A9 vivo / 0x077F Meizu）。
/// 支持 vivo TWS / iQOO TWS / MEIZU POP / Blus / PANDAER 系列。
/// </summary>
public sealed class VivoMeizuHeadsetProtocol : IBluetoothBatteryProtocol
{
    public const ushort VivoCompanyId = 0x08A9;
    public const ushort MeizuCompanyId = 0x077F;

    public string Brand => "VivoMeizu";
    public int Priority => 50;

    public bool MatchesConnectedDevice(string deviceName, string deviceId) =>
        BluetoothProtocolRegistry.NameContainsAny(
            deviceName, "vivo", "iQOO", "MEIZU", "魅族", "PANDAER", "Blus", "POP Pro", "POP2", "POP3")
        || deviceId.Contains("08a9", StringComparison.OrdinalIgnoreCase)
        || deviceId.Contains("077f", StringComparison.OrdinalIgnoreCase);

    public BluetoothBatteryReading? TryParseAdvertisement(BluetoothLEAdvertisementReceivedEventArgs args)
    {
        if (args.RawSignalStrengthInDBm < -75) return null;

        foreach (var md in args.Advertisement.ManufacturerData)
        {
            if (md.CompanyId is not (VivoCompanyId or MeizuCompanyId) || md.Data.Length < 10)
                continue;

            var bytes = BluetoothProtocolRegistry.ReadBufferBytes(md.Data);
            for (int i = 2; i <= bytes.Length - 5; i++)
            {
                if ((bytes[i] == 0x03 || bytes[i] == 0x04) && bytes[i + 1] == 0x03)
                {
                    var (lPct, lChg) = BluetoothProtocolRegistry.DecodeSignedBatteryByte(bytes[i + 2]);
                    var (rPct, rChg) = BluetoothProtocolRegistry.DecodeSignedBatteryByte(bytes[i + 3]);
                    var (cPct, cChg) = BluetoothProtocolRegistry.DecodeSignedBatteryByte(bytes[i + 4]);
                    if (lPct is null && rPct is null && cPct is null) continue;

                    string fallbackModel = md.CompanyId == MeizuCompanyId ? "MEIZU Buds" : "vivo TWS";
                    return new BluetoothBatteryReading(
                        Brand: Brand,
                        ModelHint: string.IsNullOrWhiteSpace(args.Advertisement.LocalName) ? fallbackModel : args.Advertisement.LocalName.Trim(),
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
