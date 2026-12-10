use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chrono::{Local, NaiveDate, NaiveDateTime, TimeZone, Utc};
use minus_one_lib::licensing::{
    format_for_display, sign_token, try_decode_payload, validate_token_with_key, LicensePayload,
    CURRENT_VERSION, FLAG_ALL_COLUMNS, FLAG_ALL_PLUGINS, FLAG_PRO, FLAG_THEMES,
};
use p256::ecdsa::{SigningKey, VerifyingKey};
use p256::pkcs8::{DecodePrivateKey, DecodePublicKey, EncodePrivateKey, EncodePublicKey, LineEnding};
use rand_core::OsRng;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.is_empty() || matches!(args[0].as_str(), "-h" | "--help" | "help") {
        print_usage();
        std::process::exit(if args.is_empty() { 2 } else { 0 });
    }

    let cmd = args[0].to_ascii_lowercase();
    let opts = parse_options(&args[1..]);

    let res = match cmd.as_str() {
        "genkey" => gen_key(&opts),
        "pubkey" => print_pubkey(&opts),
        "sign" => sign_cmd(&opts),
        "verify" => verify_cmd(&opts),
        "inspect" => inspect_cmd(&opts),
        _ => Err(format!("未知命令：{cmd}")),
    };

    if let Err(err) = res {
        eprintln!("错误：{err}");
        std::process::exit(1);
    }
}

fn print_usage() {
    println!(
        "MinusOne 激活码签发工具 (Rust)

genkey  [--out <目录>]                生成密钥对（默认 %USERPROFILE%\\.minusone）
pubkey  [--key <私钥路径>]            打印用于嵌入客户端的公钥
sign    --sn <8位HEX> [--nbf <日期>] [--exp <日期>] [--term <天数>]
        [--key <私钥路径>] [--out <文件>] [--tier free|pro]
verify  [--pubkey <公钥路径>] --code <激活码> [--now <日期>]
inspect --code <激活码>

日期格式：yyyy-MM-dd 或 unix 秒；0 表示不限。
--exp 省略时默认「签发日 + 1 年」（有 --nbf 则以 nbf 起算）。"
    );
}

fn parse_options(args: &[String]) -> HashMap<String, String> {
    let mut map = HashMap::new();
    let mut i = 0;
    while i < args.len() {
        if let Some(key) = args[i].strip_prefix("--") {
            let k = key.to_ascii_lowercase();
            if i + 1 < args.len() && !args[i + 1].starts_with("--") {
                map.insert(k, args[i + 1].clone());
                i += 2;
                continue;
            } else {
                map.insert(k, "true".to_string());
            }
        }
        i += 1;
    }
    map
}

fn default_minusone_dir() -> PathBuf {
    let profile = std::env::var("USERPROFILE").unwrap_or_else(|_| ".".to_string());
    PathBuf::from(profile).join(".minusone")
}

fn expand_env_vars(raw: &str) -> PathBuf {
    let mut out = raw.to_string();
    if let Ok(up) = std::env::var("USERPROFILE") {
        out = out.replace("%USERPROFILE%", &up);
    }
    PathBuf::from(out)
}

fn load_private_key(opts: &HashMap<String, String>) -> Result<SigningKey, String> {
    let path = opts
        .get("key")
        .map(|s| expand_env_vars(s))
        .unwrap_or_else(|| default_minusone_dir().join("private.pem"));
    if !path.exists() {
        return Err(format!(
            "找不到私钥：{}\n先执行 genkey，或检查环境变量/--key 参数",
            path.display()
        ));
    }
    let pem = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    SigningKey::from_pkcs8_pem(&pem).map_err(|e| format!("解析 PKCS#8 私钥失败：{e}"))
}

fn pubkey_base64(sk: &SigningKey) -> Result<String, String> {
    let vk = sk.verifying_key();
    let doc = vk
        .to_public_key_der()
        .map_err(|e| format!("导出公钥失败：{e}"))?;
    Ok(BASE64.encode(doc.as_bytes()))
}

fn gen_key(opts: &HashMap<String, String>) -> Result<(), String> {
    let dir = opts
        .get("out")
        .map(|s| expand_env_vars(s))
        .unwrap_or_else(default_minusone_dir);
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let priv_path = dir.join("private.pem");
    let pub_path = dir.join("public.pem");
    if priv_path.exists() {
        return Err(format!("私钥已存在，拒绝覆盖：{}", priv_path.display()));
    }

    let sk = SigningKey::random(&mut OsRng);
    let vk = sk.verifying_key();

    let priv_pem = sk
        .to_pkcs8_pem(LineEnding::LF)
        .map_err(|e| format!("导出私钥 PEM 失败：{e}"))?;
    let pub_pem = vk
        .to_public_key_pem(LineEnding::LF)
        .map_err(|e| format!("导出公钥 PEM 失败：{e}"))?;

    fs::write(&priv_path, priv_pem.as_bytes()).map_err(|e| e.to_string())?;
    fs::write(&pub_path, pub_pem.as_bytes()).map_err(|e| e.to_string())?;

    println!("私钥：{}", priv_path.display());
    println!("公钥：{}", pub_path.display());
    println!();
    println!("请立即离线备份私钥（U 盘 + 密码管理器各一份）。私钥丢失即无法再签发，只能换密钥对并重发客户端。");
    println!();
    println!("嵌入 src-tauri/src/licensing.rs PUBLIC_KEY_BASE64 的公钥：");
    println!("{}", pubkey_base64(&sk)?);
    Ok(())
}

fn print_pubkey(opts: &HashMap<String, String>) -> Result<(), String> {
    let sk = load_private_key(opts)?;
    println!("{}", pubkey_base64(&sk)?);
    Ok(())
}

fn sign_cmd(opts: &HashMap<String, String>) -> Result<(), String> {
    let sn_text = opts
        .get("sn")
        .ok_or_else(|| "缺少 --sn（8 位十六进制序列号，例如 1A2B3C4D）".to_string())?;
    let serial = u32::from_str_radix(sn_text.trim(), 16)
        .map_err(|_| format!("--sn 不是合法的 8 位十六进制：{sn_text}"))?;

    let not_before = parse_time(opts.get("nbf").map(String::as_str), "nbf")?;
    let expires = if let Some(exp_str) = opts.get("exp").filter(|s| !s.trim().is_empty()) {
        parse_time(Some(exp_str.as_str()), "exp")?
    } else {
        let base_sec = if not_before != 0 {
            not_before as i64
        } else {
            Utc::now().timestamp()
        };
        (base_sec + 365 * 86400) as u32
    };

    let term: u16 = if let Some(t) = opts.get("term") {
        t.parse::<u32>()
            .map_err(|_| format!("--term 不是整数：{t}"))?
            .min(u16::MAX as u32) as u16
    } else {
        0
    };

    let tier = opts
        .get("tier")
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_else(|| "pro".to_string());
    let flags = match tier.as_str() {
        "pro" => FLAG_PRO | FLAG_THEMES | FLAG_ALL_COLUMNS | FLAG_ALL_PLUGINS,
        "free" => 0,
        _ => return Err(format!("未知 tier：{tier}")),
    };

    if not_before != 0 && expires != 0 && not_before > expires {
        return Err(format!(
            "配置错误：生效时间 {} 晚于兑换截止 {}",
            describe_ts(not_before),
            describe_ts(expires)
        ));
    }

    let sk = load_private_key(opts)?;
    let payload = LicensePayload {
        version: CURRENT_VERSION,
        flags,
        not_before,
        expires,
        serial,
        term_days: term,
    };

    let code = sign_token(&payload, &sk);
    let ref_now = if not_before != 0 {
        not_before as i64
    } else {
        Utc::now().timestamp()
    };
    let check = validate_token_with_key(&code, sk.verifying_key(), ref_now);
    if !check.success {
        return Err(format!("签发后自检失败：{}", check.message));
    }

    println!("序列号    {}", payload.serial_text());
    println!("tier      {tier}");
    println!("生效      {}", describe_ts(payload.not_before));
    println!("兑换截止  {}", describe_ts(payload.expires));
    println!(
        "激活后    {}",
        if payload.term_days == 0 {
            "永久有效".to_string()
        } else {
            format!("{} 天", payload.term_days)
        }
    );
    println!();
    println!("激活码（可直接粘贴给用户）：");
    println!("{}", format_for_display(&code));
    println!();
    println!("原始串（无分隔符）：");
    println!("{code}");

    if let Some(out) = opts.get("out") {
        let full = expand_env_vars(out);
        if let Some(p) = full.parent() {
            let _ = fs::create_dir_all(p);
        }
        fs::write(&full, &code).map_err(|e| e.to_string())?;
        println!();
        println!("已写入 {}", full.display());
    }
    Ok(())
}

fn verify_cmd(opts: &HashMap<String, String>) -> Result<(), String> {
    let code = opts
        .get("code")
        .ok_or_else(|| "缺少 --code".to_string())?;
    let pub_path = opts
        .get("pubkey")
        .map(|s| expand_env_vars(s))
        .unwrap_or_else(|| default_minusone_dir().join("public.pem"));
    let pem = fs::read_to_string(&pub_path).map_err(|e| e.to_string())?;
    let vk =
        VerifyingKey::from_public_key_pem(&pem).map_err(|e| format!("解析公钥 PEM 失败：{e}"))?;

    let now_sec = if let Some(n) = opts.get("now").filter(|s| !s.trim().is_empty()) {
        parse_time(Some(n.as_str()), "now")? as i64
    } else {
        Utc::now().timestamp()
    };

    let check = validate_token_with_key(code, &vk, now_sec);
    println!("结果  {}", if check.success { "通过" } else { "失败" });
    println!("说明  {}", check.message);
    if let Some(p) = check.payload {
        println!("序列号 {}", p.serial_text());
        println!("生效   {}", describe_ts(p.not_before));
        println!("截止   {}", describe_ts(p.expires));
    }
    if check.success {
        Ok(())
    } else {
        std::process::exit(1);
    }
}

fn inspect_cmd(opts: &HashMap<String, String>) -> Result<(), String> {
    let code = opts
        .get("code")
        .ok_or_else(|| "缺少 --code".to_string())?;
    let payload = try_decode_payload(code)?;
    println!("版本    v{}", payload.version);
    println!("序列号  {}", payload.serial_text());
    println!("Pro     {}", payload.is_pro());
    println!("生效    {}", describe_ts(payload.not_before));
    println!("截止    {}", describe_ts(payload.expires));
    println!(
        "激活后  {}",
        if payload.term_days == 0 {
            "永久".to_string()
        } else {
            format!("{} 天", payload.term_days)
        }
    );
    Ok(())
}

fn parse_time(raw: Option<&str>, field: &str) -> Result<u32, String> {
    let Some(s) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(0);
    };
    if s == "0" {
        return Ok(0);
    }
    if s.len() <= 10 {
        if let Ok(u) = s.parse::<u32>() {
            return Ok(u);
        }
    }
    if let Ok(nd) = NaiveDate::parse_from_str(s, "%Y-%m-%d") {
        let ndt = nd.and_hms_opt(0, 0, 0).unwrap();
        if let Some(dt) = Local.from_local_datetime(&ndt).single() {
            return Ok(dt.timestamp().max(0) as u32);
        }
    }
    for fmt in ["%Y-%m-%d %H:%M:%S", "%Y-%m-%d %H:%M", "%Y-%m-%dT%H:%M:%S", "%Y-%m-%dT%H:%M"] {
        if let Ok(ndt) = NaiveDateTime::parse_from_str(s, fmt) {
            if let Some(dt) = Local.from_local_datetime(&ndt).single() {
                return Ok(dt.timestamp().max(0) as u32);
            }
        }
    }
    Err(format!("--{field} 时间格式不正确：{s}"))
}

fn describe_ts(ts: u32) -> String {
    if ts == 0 {
        return "不限".to_string();
    }
    if let Some(utc) = Utc.timestamp_opt(ts as i64, 0).single() {
        utc.with_timezone(&Local)
            .format("%Y-%m-%d %H:%M")
            .to_string()
    } else {
        ts.to_string()
    }
}
