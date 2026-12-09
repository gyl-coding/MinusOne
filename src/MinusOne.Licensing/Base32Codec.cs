namespace MinusOne.Licensing;

/// <summary>
/// Base32 编解码，字母表刻意剔除 I / O / 0 / 1，避免手抄与 OCR 混淆。
/// 采用 MSB-first、5 bit 一字符的常规排布，无填充字符。
/// 80 字节（640 bit）恰好编码为 128 字符，无需补位。
/// </summary>
public static class Base32Codec
{
    public const string Alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

    private static readonly sbyte[] ReverseMap = BuildReverseMap();

    private static sbyte[] BuildReverseMap()
    {
        var map = new sbyte[128];
        Array.Fill(map, (sbyte)-1);
        for (var i = 0; i < Alphabet.Length; i++)
        {
            map[Alphabet[i]] = (sbyte)i;
        }

        return map;
    }

    /// <summary>剔除分隔符与空白，统一大写。</summary>
    public static string Normalize(string? raw)
    {
        if (string.IsNullOrEmpty(raw)) return string.Empty;

        var chars = new char[raw.Length];
        var n = 0;
        foreach (var ch in raw)
        {
            if (ch is '-' or ' ' or '\t' or '\r' or '\n' or '_') continue;
            chars[n++] = char.ToUpperInvariant(ch);
        }

        return new string(chars, 0, n);
    }

    public static string Encode(ReadOnlySpan<byte> data)
    {
        var sb = new System.Text.StringBuilder((data.Length * 8 + 4) / 5);
        int buffer = 0, bits = 0;

        foreach (var b in data)
        {
            buffer = (buffer << 8) | b;
            bits += 8;
            while (bits >= 5)
            {
                bits -= 5;
                sb.Append(Alphabet[(buffer >> bits) & 0x1F]);
            }

            buffer &= (1 << bits) - 1;
        }

        if (bits > 0)
        {
            sb.Append(Alphabet[(buffer << (5 - bits)) & 0x1F]);
        }

        return sb.ToString();
    }

    /// <summary>
    /// 解码。要求输入已 Normalize，且长度必须能被还原成整字节，
    /// 末尾多出的补位必须为零，否则视为非规范编码直接拒绝。
    /// </summary>
    public static bool TryDecode(string normalized, out byte[] data)
    {
        data = Array.Empty<byte>();
        if (string.IsNullOrEmpty(normalized)) return false;

        var output = new byte[normalized.Length * 5 / 8];
        int buffer = 0, bits = 0, index = 0;

        foreach (var ch in normalized)
        {
            if (ch >= 128) return false;
            var value = ReverseMap[ch];
            if (value < 0) return false;

            buffer = (buffer << 5) | (byte)value;
            bits += 5;

            if (bits >= 8)
            {
                bits -= 8;
                output[index++] = (byte)((buffer >> bits) & 0xFF);
            }

            buffer &= (1 << bits) - 1;
        }

        // 剩余不足一字节的补位必须全 0，否则属于被篡改或非规范编码
        if (buffer != 0) return false;
        if (index != output.Length) return false;

        data = output;
        return true;
    }

    /// <summary>把长串按固定长度分组，仅用于展示，不影响解析。</summary>
    public static string Format(string normalized, int groupSize = 8)
    {
        if (string.IsNullOrEmpty(normalized)) return string.Empty;
        if (groupSize <= 0 || normalized.Length <= groupSize) return normalized;

        var groups = (normalized.Length + groupSize - 1) / groupSize;
        var sb = new System.Text.StringBuilder(normalized.Length + groups);
        for (var i = 0; i < normalized.Length; i++)
        {
            if (i > 0 && i % groupSize == 0) sb.Append('-');
            sb.Append(normalized[i]);
        }

        return sb.ToString();
    }
}
