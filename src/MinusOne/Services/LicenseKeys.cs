namespace MinusOne.Services;

/// <summary>
/// 内置的授权校验材料。
///
/// 【重要】公钥只能在这里硬编码，永远不要从激活码里读取"公钥"或"算法"字段 ——
/// 那等于让攻击者自带钥匙开自己的锁。仓库开源不影响安全性：公钥公开无害，
/// 私钥只在签发机（%USERPROFILE%\.minusone\private.pem），永不入库。
/// </summary>
public static class LicenseKeys
{
    /// <summary>ECDSA P-256 公钥（SubjectPublicKeyInfo / base64）。换密钥对时替换此值并发布新版本。</summary>
    internal const string PublicKeyBase64 =
        "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEQqUS7H6ER+MLn8Ui6epUDi/MaWKggtfD0m1B+ai7kh1lqe63H5PrhYrqGfp4Y63kv2OD/xh75qcuVN2O2AXkHQ==";

    /// <summary>
    /// 已吊销的序列号。每个版本更新下发一次，用于回收泄露或退款的码。
    /// 签发时序列号形如 1A2B3C4D，这里同样写 8 位十六进制。
    /// </summary>
    internal static readonly uint[] RevokedSerials = Array.Empty<uint>();
}
