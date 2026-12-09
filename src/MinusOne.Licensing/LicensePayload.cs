using System.Buffers.Binary;

namespace MinusOne.Licensing;

/// <summary>
/// 令牌载荷，固定 16 字节，全部字段参与签名。
///
/// 布局（大端）：
///   [0]      version   格式版本，当前 1
///   [1]      flags     bit0 Pro / bit1 主题 / bit2 5 列 / bit3 全部插件
///   [2..5]   nbf       生效时间，unix 秒，0 = 立即生效
///   [6..9]   exp       兑换截止时间，unix 秒，0 = 不限
///   [10..13] serial    序列号，用于吊销与对账
///   [14..15] term      激活后有效天数，0 = 永久（当前一律为 0，预留给将来的订阅制）
/// </summary>
public readonly record struct LicensePayload(
    byte Version,
    byte Flags,
    uint NotBefore,
    uint Expires,
    uint Serial,
    ushort TermDays)
{
    public const int Size = 16;
    public const byte CurrentVersion = 1;

    public const byte FlagPro = 1 << 0;
    public const byte FlagThemes = 1 << 1;
    public const byte FlagAllColumns = 1 << 2;
    public const byte FlagAllPlugins = 1 << 3;

    public bool IsPro => (Flags & FlagPro) != 0;
    public bool HasThemes => (Flags & FlagThemes) != 0;
    public bool HasAllColumns => (Flags & FlagAllColumns) != 0;
    public bool HasAllPlugins => (Flags & FlagAllPlugins) != 0;

    public DateTimeOffset? NotBeforeUtc =>
        NotBefore == 0 ? null : DateTimeOffset.FromUnixTimeSeconds(NotBefore);

    public DateTimeOffset? ExpiresUtc =>
        Expires == 0 ? null : DateTimeOffset.FromUnixTimeSeconds(Expires);

    /// <summary>形如 A7K2-9F3D，仅用于展示与人工对账。</summary>
    public string SerialText =>
        $"{((Serial >> 16) & 0xFFFF):X4}-{(Serial & 0xFFFF):X4}";

    public void Write(Span<byte> destination)
    {
        if (destination.Length < Size) throw new ArgumentException($"目标缓冲区至少需要 {Size} 字节", nameof(destination));

        destination[0] = Version;
        destination[1] = Flags;
        BinaryPrimitives.WriteUInt32BigEndian(destination[2..6], NotBefore);
        BinaryPrimitives.WriteUInt32BigEndian(destination[6..10], Expires);
        BinaryPrimitives.WriteUInt32BigEndian(destination[10..14], Serial);
        BinaryPrimitives.WriteUInt16BigEndian(destination[14..16], TermDays);
    }

    public byte[] ToBytes()
    {
        var buffer = new byte[Size];
        Write(buffer);
        return buffer;
    }

    public static LicensePayload Read(ReadOnlySpan<byte> source)
    {
        if (source.Length < Size) throw new ArgumentException($"载荷需要 {Size} 字节", nameof(source));

        return new LicensePayload(
            source[0],
            source[1],
            BinaryPrimitives.ReadUInt32BigEndian(source[2..6]),
            BinaryPrimitives.ReadUInt32BigEndian(source[6..10]),
            BinaryPrimitives.ReadUInt32BigEndian(source[10..14]),
            BinaryPrimitives.ReadUInt16BigEndian(source[14..16]));
    }
}
