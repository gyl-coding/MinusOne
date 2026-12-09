using System.Security.Cryptography;
using System.Text.Json;
using MinusOne.Licensing;
using MinusOne.Models;

namespace MinusOne.Services;

/// <summary>
/// 离线授权服务：ECDSA P-256 验签 + DPAPI 加密存储 + 设备指纹 + 时间回拨检测。
///
/// 私钥永不出现在客户端；这里只有公钥（<see cref="LicenseKeys.PublicKeyBase64"/>）。
/// 因此即使源码完全开源，第三方也无法凭空签发一个能通过校验的激活码。
/// </summary>
public sealed class LicenseService : ILicenseService
{
    private const string LicenseFileName = "license.json";
    private const int ClockRollbackToleranceSeconds = 300;

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true
    };

    private readonly IStorageService _storage;
    private readonly ECDsa _publicKey;
    private LicenseRecord? _record;

    public LicenseStatus Current { get; private set; } = new();

    public event EventHandler<LicenseStatus>? StatusChanged;

    public LicenseService(IStorageService storage)
    {
        _storage = storage;
        _publicKey = ECDsa.Create();
        _publicKey.ImportSubjectPublicKeyInfo(Convert.FromBase64String(LicenseKeys.PublicKeyBase64), out _);
    }

    public async Task<LicenseStatus> LoadAsync()
    {
        var record = ReadRecord(await _storage.LoadAsync<LicenseEnvelope>(LicenseFileName), out var corrupted);
        if (record is null)
        {
            SetStatus(corrupted
                ? FreeStatus("授权文件已损坏或来自其它设备，请重新激活")
                : FreeStatus());
            return Current;
        }

        if (!string.Equals(record.MachineId, MachineIdentity.Current, StringComparison.Ordinal))
        {
            Log.Warn("授权校验失败：绑定的设备指纹与本机不一致");
            SetStatus(FreeStatus("此授权已绑定其它设备，请在本机重新激活"));
            return Current;
        }

        var now = DateTimeOffset.UtcNow;
        var check = LicenseToken.Validate(record.Token, _publicKey, EffectiveNow(record, now), LicenseKeys.RevokedSerials);
        if (!check.Success)
        {
            Log.Warn($"授权校验失败：{check.Message}");
            SetStatus(FreeStatus(check.Message));
            return Current;
        }

        _record = record;
        ApplyPayload(check.Payload, record.ActivatedAtUtc);

        // 记录"最后一次可信时间"，改表回拨会在这里露馅
        record.LastSeenUtc = Math.Max(record.LastSeenUtc, now.ToUnixTimeSeconds());
        await PersistAsync(record);

        StatusChanged?.Invoke(this, Current);
        return Current;
    }

    public async Task<(bool Success, string Message)> ActivateAsync(string rawCode)
    {
        var normalized = LicenseToken.Normalize(rawCode);
        if (normalized.Length == 0)
        {
            return (false, "开发不易，请通过赞赏，联系作者获取激活码");
        }

        var now = DateTimeOffset.UtcNow;
        var check = LicenseToken.Validate(normalized, _publicKey, now, LicenseKeys.RevokedSerials);
        if (!check.Success)
        {
            Log.Warn($"激活失败：{check.Message}（输入长度 {normalized.Length}）");
            return (false, check.Message);
        }

        var record = new LicenseRecord
        {
            Token = normalized,
            MachineId = MachineIdentity.Current,
            ActivatedAtUtc = now.ToUnixTimeSeconds(),
            LastSeenUtc = now.ToUnixTimeSeconds()
        };

        _record = record;
        ApplyPayload(check.Payload, record.ActivatedAtUtc);

        try
        {
            await PersistAsync(record);
        }
        catch (Exception ex)
        {
            _record = null;
            SetStatus(FreeStatus($"激活信息保存失败：{ex.Message}"));
            return (false, "激活信息无法写入本地存储，请检查磁盘权限");
        }

        StatusChanged?.Invoke(this, Current);
        Log.Info($"激活成功：序列号 {check.Payload.SerialText}，" +
                 $"兑换截止 {(check.Payload.ExpiresUtc is { } deadline ? deadline.ToLocalTime().ToString("yyyy-MM-dd") : "不限")}");
        return (true, BuildSuccessMessage(check.Payload));
    }

    public async Task DeactivateAsync()
    {
        _record = null;
        await _storage.SaveAsync(LicenseFileName, new LicenseEnvelope { Blob = null });
        SetStatus(FreeStatus());
    }

    /// <summary>
    /// 有效"现在"：若系统时间早于上次记录的时间，说明时钟被回拨，
    /// 直接以记录时间为准，避免用改表的方式绕过兑换截止时间。
    /// </summary>
    private static DateTimeOffset EffectiveNow(LicenseRecord record, DateTimeOffset now)
    {
        if (record.LastSeenUtc <= 0) return now;

        var lastSeen = DateTimeOffset.FromUnixTimeSeconds(record.LastSeenUtc);
        return now < lastSeen.AddSeconds(-ClockRollbackToleranceSeconds) ? lastSeen : now;
    }

    private void ApplyPayload(LicensePayload payload, long activatedAtUtc)
    {
        Current = new LicenseStatus
        {
            IsPro = payload.IsPro,
            PlanName = payload.IsPro ? "Pro 专业版" : "免费版",
            Serial = payload.SerialText,
            ActivationCode = MaskToken(_record?.Token),
            ActivatedAt = activatedAtUtc > 0 ? DateTimeOffset.FromUnixTimeSeconds(activatedAtUtc) : null,
            RedeemDeadline = payload.ExpiresUtc,
            EffectiveFrom = payload.NotBeforeUtc,
            TermDays = payload.TermDays,
            HasThemes = payload.HasThemes,
            HasAllColumns = payload.HasAllColumns,
            HasAllPlugins = payload.HasAllPlugins
        };
    }

    private static string BuildSuccessMessage(LicensePayload payload)
    {
        var validity = payload.TermDays == 0 ? "永久有效" : $"激活后 {payload.TermDays} 天有效";

        return payload.ExpiresUtc is { } deadline
            ? $"激活成功（{validity}，兑换截止 {deadline.ToLocalTime():yyyy-MM-dd}）"
            : $"激活成功（{validity}）";
    }

    private static LicenseStatus FreeStatus(string? reason = null) => new()
    {
        IsPro = false,
        PlanName = "免费版",
        Message = reason
    };

    private void SetStatus(LicenseStatus status)
    {
        Current = status;
        StatusChanged?.Invoke(this, Current);
    }

    private async Task PersistAsync(LicenseRecord record)
    {
        var json = JsonSerializer.SerializeToUtf8Bytes(record, JsonOptions);
        var cipher = DpapiProtector.Protect(json, MachineIdentity.Entropy);

        await _storage.SaveAsync(LicenseFileName, new LicenseEnvelope
        {
            Blob = Convert.ToBase64String(cipher)
        });
    }

    private LicenseRecord? ReadRecord(LicenseEnvelope? envelope, out bool corrupted)
    {
        corrupted = false;

        if (envelope?.Blob is not { Length: > 0 } blob) return null;

        byte[] cipher;
        try
        {
            cipher = Convert.FromBase64String(blob);
        }
        catch (FormatException)
        {
            corrupted = true;
            return null;
        }

        var plain = DpapiProtector.TryUnprotect(cipher, MachineIdentity.Entropy);
        if (plain is null)
        {
            corrupted = true;
            return null;
        }

        try
        {
            return JsonSerializer.Deserialize<LicenseRecord>(plain, JsonOptions);
        }
        catch (JsonException)
        {
            corrupted = true;
            return null;
        }
    }

    /// <summary>只保留尾段用于展示，避免整串 128 字符铺满界面。</summary>
    private static string? MaskToken(string? token) =>
        token is { Length: > 8 } ? "…" + token[^8..] : token;

    private sealed class LicenseEnvelope
    {
        public string? Blob { get; set; }
    }

    private sealed class LicenseRecord
    {
        public string Token { get; set; } = string.Empty;
        public string MachineId { get; set; } = string.Empty;
        public long ActivatedAtUtc { get; set; }
        public long LastSeenUtc { get; set; }
    }
}
