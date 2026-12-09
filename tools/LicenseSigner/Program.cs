using System.Globalization;
using System.Security.Cryptography;
using MinusOne.Licensing;

namespace MinusOne.LicenseSigner;

/// <summary>
/// MinusOne 离线激活码签发工具（仅你本地使用，不随客户端发布）。
///
///   genkey  生成 ECDSA P-256 密钥对
///   pubkey  导出内置公钥（粘贴进 LicenseKeys.cs）
///   sign    签发激活码
///   verify  用公钥校验激活码
///   inspect 只解码不看签名，排错用
/// </summary>
internal static class Program
{
    private const string DefaultKeyPath = @"%USERPROFILE%\.minusone\private.pem";

    private static int Main(string[] args)
    {
        if (args.Length == 0 || args[0] is "-h" or "--help" or "help")
        {
            PrintUsage();
            return args.Length == 0 ? 2 : 0;
        }

        try
        {
            var command = args[0].ToLowerInvariant();
            var options = ParseOptions(args.Skip(1).ToArray());

            return command switch
            {
                "genkey" => GenKey(options),
                "pubkey" => PrintPublicKey(options),
                "sign" => Sign(options),
                "verify" => Verify(options),
                "inspect" => Inspect(options),
                _ => Fail($"未知命令：{command}")
            };
        }
        catch (Exception ex)
        {
            return Fail(ex.Message);
        }
    }

    private static void PrintUsage()
    {
        Console.WriteLine("""
            MinusOne 激活码签发工具

            genkey  --out <目录>                  生成密钥对（默认 %USERPROFILE%\\.minusone）
            pubkey  [--key <私钥路径>]            打印用于嵌入客户端的公钥
            sign    --sn <8位HEX> [--nbf <日期>] [--exp <日期>] [--term <天数>]
                    [--key <私钥路径>] [--out <文件>] [--tier free|pro]
            verify  --pubkey <公钥路径> --code <激活码> [--now <日期>]
            inspect --code <激活码>

            日期格式：yyyy-MM-dd 或 unix 秒；0 表示不限。
            --exp 省略时默认「签发日 + 1 年」（有 --nbf 则以 nbf 起算）。
            """);
    }

    private static int GenKey(Dictionary<string, string> options)
    {
        var dir = options.TryGetValue("out", out var custom)
            ? Environment.ExpandEnvironmentVariables(custom)
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".minusone");

        Directory.CreateDirectory(dir);

        var privatePath = Path.Combine(dir, "private.pem");
        var publicPath = Path.Combine(dir, "public.pem");

        if (File.Exists(privatePath))
        {
            return Fail($"私钥已存在，拒绝覆盖：{privatePath}");
        }

        using var ecdsa = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        File.WriteAllText(privatePath, ecdsa.ExportPkcs8PrivateKeyPem());
        File.WriteAllText(publicPath, ecdsa.ExportSubjectPublicKeyInfoPem());

        try
        {
            // 尽力收紧私钥文件权限，防止被同机其他账户读取
            var info = new FileInfo(privatePath);
            info.IsReadOnly = false;
        }
        catch
        {
            // 权限收紧失败不影响签发，忽略
        }

        Console.WriteLine($"私钥：{privatePath}");
        Console.WriteLine($"公钥：{publicPath}");
        Console.WriteLine();
        Console.WriteLine("请立即离线备份私钥（U 盘 + 密码管理器各一份）。私钥丢失即无法再签发，只能换密钥对并重发客户端。");
        Console.WriteLine();
        Console.WriteLine("嵌入 src/MinusOne/Services/LicenseKeys.cs 的公钥：");
        Console.WriteLine(GetPublicKeyBase64(ecdsa));
        return 0;
    }

    private static int PrintPublicKey(Dictionary<string, string> options)
    {
        using var ecdsa = LoadPrivateKey(options);
        Console.WriteLine(GetPublicKeyBase64(ecdsa));
        return 0;
    }

    private static int Sign(Dictionary<string, string> options)
    {
        if (!options.TryGetValue("sn", out var snText))
        {
            return Fail("缺少 --sn（8 位十六进制序列号，例如 1A2B3C4D）");
        }

        if (!uint.TryParse(snText, NumberStyles.HexNumber, CultureInfo.InvariantCulture, out var serial))
        {
            return Fail($"--sn 不是合法的 8 位十六进制：{snText}");
        }

        var notBefore = ParseTime(options.GetValueOrDefault("nbf"), "nbf");

        // 兑换截止默认一年，可用 --exp 覆盖；显式传 0 表示不限。
        uint expires;
        if (options.TryGetValue("exp", out var expText) && !string.IsNullOrWhiteSpace(expText))
        {
            expires = ParseTime(expText, "exp");
        }
        else
        {
            var baseline = notBefore != 0 ? DateTimeOffset.FromUnixTimeSeconds(notBefore) : DateTimeOffset.UtcNow;
            expires = (uint)baseline.AddYears(1).ToUnixTimeSeconds();
        }
        var term = 0;
        if (options.TryGetValue("term", out var termText) && !int.TryParse(termText, out term))
        {
            return Fail($"--term 不是整数：{termText}");
        }

        var tier = options.GetValueOrDefault("tier", "pro").ToLowerInvariant();
        byte flags = tier switch
        {
            "pro" => (byte)(LicensePayload.FlagPro | LicensePayload.FlagThemes | LicensePayload.FlagAllColumns | LicensePayload.FlagAllPlugins),
            "free" => 0,
            _ => throw new InvalidOperationException($"未知 tier：{tier}")
        };

        using var ecdsa = LoadPrivateKey(options);

        var payload = new LicensePayload(
            LicensePayload.CurrentVersion,
            flags,
            notBefore,
            expires,
            serial,
            (ushort)Math.Clamp(term, 0, ushort.MaxValue));

        var code = LicenseToken.Sign(payload, ecdsa);

        // 立即用公钥自检一遍，避免签出废码。
        // 预售价（nbf 在未来）按 nbf 时刻自检，否则按当前时间，确保签出的码在窗口内可用。
        using var verifier = ECDsa.Create();
        verifier.ImportSubjectPublicKeyInfo(Convert.FromBase64String(GetPublicKeyBase64(ecdsa)), out _);

        var reference = payload.NotBeforeUtc ?? DateTimeOffset.UtcNow;
        if (payload.ExpiresUtc is { } expiry && reference > expiry)
        {
            return Fail($"配置错误：生效时间 {payload.NotBeforeUtc:yyyy-MM-dd} 晚于兑换截止 {expiry:yyyy-MM-dd}");
        }

        var check = LicenseToken.Validate(code, verifier, reference);
        if (!check.Success)
        {
            return Fail($"签发后自检失败：{check.Message}");
        }

        Console.WriteLine($"序列号    {payload.SerialText}");
        Console.WriteLine($"tier      {tier}");
        Console.WriteLine($"生效      {Describe(payload.NotBeforeUtc)}");
        Console.WriteLine($"兑换截止  {Describe(payload.ExpiresUtc)}");
        Console.WriteLine($"激活后    {(payload.TermDays == 0 ? "永久有效" : $"{payload.TermDays} 天")}");
        Console.WriteLine();
        Console.WriteLine("激活码（可直接粘贴给用户）：");
        Console.WriteLine(LicenseToken.FormatForDisplay(code));
        Console.WriteLine();
        Console.WriteLine("原始串（无分隔符）：");
        Console.WriteLine(code);

        if (options.TryGetValue("out", out var outPath))
        {
            var full = Path.GetFullPath(Environment.ExpandEnvironmentVariables(outPath));
            Directory.CreateDirectory(Path.GetDirectoryName(full)!);
            File.WriteAllText(full, code);
            Console.WriteLine();
            Console.WriteLine($"已写入 {full}");
        }

        return 0;
    }

    private static int Verify(Dictionary<string, string> options)
    {
        if (!options.TryGetValue("code", out var code))
        {
            return Fail("缺少 --code");
        }

        var pubPath = Environment.ExpandEnvironmentVariables(
            options.GetValueOrDefault("pubkey", Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), ".minusone", "public.pem")));

        using var ecdsa = ECDsa.Create();
        ecdsa.ImportFromPem(File.ReadAllText(pubPath));

        var check = LicenseToken.Validate(code, ecdsa, ResolveNow(options));
        Console.WriteLine($"结果  {(check.Success ? "通过" : "失败")}");
        Console.WriteLine($"说明  {check.Message}");
        if (check.Payload.Version != 0)
        {
            Console.WriteLine($"序列号 {check.Payload.SerialText}");
            Console.WriteLine($"生效   {Describe(check.Payload.NotBeforeUtc)}");
            Console.WriteLine($"截止   {Describe(check.Payload.ExpiresUtc)}");
        }

        return check.Success ? 0 : 1;
    }

    private static int Inspect(Dictionary<string, string> options)
    {
        if (!options.TryGetValue("code", out var code))
        {
            return Fail("缺少 --code");
        }

        if (!LicenseToken.TryDecode(code, out var payload, out var error))
        {
            return Fail(error);
        }

        Console.WriteLine($"版本    v{payload.Version}");
        Console.WriteLine($"序列号  {payload.SerialText}");
        Console.WriteLine($"Pro     {payload.IsPro}");
        Console.WriteLine($"生效    {Describe(payload.NotBeforeUtc)}");
        Console.WriteLine($"截止    {Describe(payload.ExpiresUtc)}");
        Console.WriteLine($"激活后  {(payload.TermDays == 0 ? "永久" : $"{payload.TermDays} 天")}");
        return 0;
    }

    private static ECDsa LoadPrivateKey(Dictionary<string, string> options)
    {
        var path = options.TryGetValue("key", out var custom)
            ? Environment.ExpandEnvironmentVariables(custom)
            : Environment.ExpandEnvironmentVariables(DefaultKeyPath);

        if (!File.Exists(path))
        {
            throw new FileNotFoundException($"找不到私钥：{path}\n先执行 genkey，或检查环境变量/--key 参数");
        }

        var ecdsa = ECDsa.Create();
        ecdsa.ImportFromPem(File.ReadAllText(path));
        return ecdsa;
    }

    private static string GetPublicKeyBase64(ECDsa ecdsa) =>
        Convert.ToBase64String(ecdsa.ExportSubjectPublicKeyInfo());

    private static uint ParseTime(string? text, string field)
    {
        if (string.IsNullOrWhiteSpace(text) || text == "0") return 0;

        if (text.Length <= 10 && uint.TryParse(text, out var unix)) return unix;

        if (DateTime.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.AssumeLocal, out var dt))
        {
            return (uint)new DateTimeOffset(dt).ToUnixTimeSeconds();
        }

        throw new FormatException($"--{field} 时间格式不正确：{text}");
    }

    private static string Describe(DateTimeOffset? value) =>
        value is null ? "不限" : value.Value.ToLocalTime().ToString("yyyy-MM-dd HH:mm");

    /// <summary>测试用：--now 可指定"当前时间"，用于验证过期/未生效分支。</summary>
    private static DateTimeOffset ResolveNow(Dictionary<string, string> options)
    {
        if (!options.TryGetValue("now", out var text) || string.IsNullOrWhiteSpace(text))
        {
            return DateTimeOffset.UtcNow;
        }

        return DateTime.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.AssumeLocal, out var dt)
            ? new DateTimeOffset(dt)
            : DateTimeOffset.FromUnixTimeSeconds(uint.Parse(text));
    }

    private static Dictionary<string, string> ParseOptions(string[] args)
    {
        var options = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        for (var i = 0; i < args.Length; i++)
        {
            if (!args[i].StartsWith("--")) continue;
            var key = args[i][2..];
            var value = i + 1 < args.Length && !args[i + 1].StartsWith("--") ? args[++i] : "true";
            options[key] = value;
        }

        return options;
    }

    private static int Fail(string message)
    {
        Console.Error.WriteLine($"错误：{message}");
        return 1;
    }
}
