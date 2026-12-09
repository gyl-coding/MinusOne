using System.Security.Cryptography;

namespace MinusOne.Licensing;

public enum LicenseFailure
{
    None = 0,
    Malformed,
    UnsupportedVersion,
    SignatureInvalid,
    Revoked,
    NotYetValid,
    Expired
}

public sealed record LicenseCheck(LicenseFailure Failure, LicensePayload Payload, string Message)
{
    public bool Success => Failure == LicenseFailure.None;
}

/// <summary>
/// 离线激活令牌：16 字节载荷 + 64 字节 ECDSA P-256 签名，整体 Base32 编码为 128 字符。
///
/// 安全模型：
///   · 只有持有私钥的一方能生成合法令牌，私钥不入仓库、不入客户端；
///   · 客户端只内置公钥，验签通过后才相信载荷里的任何字段；
///   · 载荷明文可读（这是设计选择，避免引入"假加密"），但一个字节都改不了。
/// </summary>
public static class LicenseToken
{
    public const int SignatureSize = 64;
    public const int RawSize = LicensePayload.Size + SignatureSize;
    public const int CodeLength = 128;

    /// <summary>用私钥签发。私钥只应存在于签发机，绝不进入客户端与仓库。</summary>
    public static string Sign(LicensePayload payload, ECDsa privateKey)
    {
        ArgumentNullException.ThrowIfNull(privateKey);

        var raw = new byte[RawSize];
        payload.Write(raw);

        var signature = privateKey.SignData(
            raw.AsSpan(0, LicensePayload.Size),
            HashAlgorithmName.SHA256,
            DSASignatureFormat.IeeeP1363FixedFieldConcatenation);

        if (signature.Length != SignatureSize)
        {
            throw new InvalidOperationException($"签名长度异常：期望 {SignatureSize}，实际 {signature.Length}");
        }

        signature.CopyTo(raw, LicensePayload.Size);
        return Base32Codec.Encode(raw);
    }

    public static bool TryDecode(string? rawCode, out LicensePayload payload, out string error)
    {
        payload = default;

        var normalized = Base32Codec.Normalize(rawCode);
        if (normalized.Length != CodeLength)
        {
            error = $"激活码长度不正确（应为 {CodeLength} 个字符，实际 {normalized.Length} 个）";
            return false;
        }

        if (!Base32Codec.TryDecode(normalized, out var raw) || raw.Length != RawSize)
        {
            error = "激活码包含非法字符或已损坏";
            return false;
        }

        payload = LicensePayload.Read(raw);
        error = string.Empty;
        return true;
    }

    /// <summary>
    /// 完整校验：结构 → 版本 → 签名 → 吊销 → 生效时间 → 兑换截止。
    /// <paramref name="effectiveNow"/> 由调用方传入单调保证过的时间，用于抵消改系统时钟。
    /// </summary>
    public static LicenseCheck Validate(
        string? rawCode,
        ECDsa publicKey,
        DateTimeOffset effectiveNow,
        IReadOnlyCollection<uint>? revokedSerials = null)
    {
        if (!TryDecode(rawCode, out var payload, out var error))
        {
            return new LicenseCheck(LicenseFailure.Malformed, default, error);
        }

        if (payload.Version != LicensePayload.CurrentVersion)
        {
            return new LicenseCheck(LicenseFailure.UnsupportedVersion, payload,
                $"激活码版本不受支持（v{payload.Version}），请更新到最新版本");
        }

        var normalized = Base32Codec.Normalize(rawCode);
        Base32Codec.TryDecode(normalized, out var raw);

        var signatureValid = publicKey.VerifyData(
            raw.AsSpan(0, LicensePayload.Size),
            raw.AsSpan(LicensePayload.Size, SignatureSize),
            HashAlgorithmName.SHA256,
            DSASignatureFormat.IeeeP1363FixedFieldConcatenation);

        if (!signatureValid)
        {
            return new LicenseCheck(LicenseFailure.SignatureInvalid, payload,
                "签名校验失败，这不是官方签发的激活码");
        }

        if (revokedSerials is not null && revokedSerials.Contains(payload.Serial))
        {
            return new LicenseCheck(LicenseFailure.Revoked, payload,
                $"激活码 {payload.SerialText} 已被吊销");
        }

        if (payload.NotBeforeUtc is { } notBefore && effectiveNow < notBefore)
        {
            return new LicenseCheck(LicenseFailure.NotYetValid, payload,
                $"激活码尚未生效，{notBefore.ToLocalTime():yyyy-MM-dd HH:mm} 起可用");
        }

        if (payload.ExpiresUtc is { } expires && effectiveNow > expires)
        {
            return new LicenseCheck(LicenseFailure.Expired, payload,
                $"激活码已过期（兑换截止 {expires.ToLocalTime():yyyy-MM-dd HH:mm}）");
        }

        return new LicenseCheck(LicenseFailure.None, payload, "校验通过");
    }

    public static string Normalize(string? rawCode) => Base32Codec.Normalize(rawCode);

    public static string FormatForDisplay(string? rawCode) => Base32Codec.Format(Base32Codec.Normalize(rawCode), 8);
}
