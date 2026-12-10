use crate::models::LicenseStatus;
use crate::storage::StorageService;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chrono::{Local, TimeZone, Utc};
use p256::ecdsa::{
    signature::{Signer, Verifier},
    Signature, SigningKey, VerifyingKey,
};
use p256::pkcs8::DecodePublicKey;
use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::ptr::null_mut;
use windows::core::PCWSTR;
use windows::Win32::Foundation::{HLOCAL, LocalFree};
use windows::Win32::Security::Cryptography::{
    CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
};
use windows::Win32::System::Registry::{
    RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_LOCAL_MACHINE, KEY_READ,
    KEY_WOW64_64KEY, REG_VALUE_TYPE,
};

pub const ALPHABET: &[u8; 32] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

pub const CURRENT_VERSION: u8 = 1;
pub const FLAG_PRO: u8 = 0x01;
pub const FLAG_THEMES: u8 = 0x02;
pub const FLAG_ALL_COLUMNS: u8 = 0x04;
pub const FLAG_ALL_PLUGINS: u8 = 0x08;

pub const PUBLIC_KEY_BASE64: &str = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEQqUS7H6ER+MLn8Ui6epUDi/MaWKggtfD0m1B+ai7kh1lqe63H5PrhYrqGfp4Y63kv2OD/xh75qcuVN2O2AXkHQ==";
pub const REVOKED_SERIALS: &[u32] = &[];
const CLOCK_ROLLBACK_TOLERANCE_SECONDS: i64 = 300;

pub fn normalize_code(raw: &str) -> String {
    raw.chars()
        .filter(|c| !matches!(c, '-' | ' ' | '\t' | '\r' | '\n' | '_'))
        .map(|c| c.to_ascii_uppercase())
        .collect()
}

pub fn format_for_display(normalized: &str) -> String {
    normalized
        .as_bytes()
        .chunks(8)
        .map(|chunk| std::str::from_utf8(chunk).unwrap_or(""))
        .collect::<Vec<_>>()
        .join("-")
}

pub fn base32_encode(data: &[u8]) -> String {
    if data.is_empty() {
        return String::new();
    }
    let mut out = String::with_capacity((data.len() * 8 + 4) / 5);
    let mut buffer: u32 = 0;
    let mut bits_left: u32 = 0;
    for &b in data {
        buffer = (buffer << 8) | (b as u32);
        bits_left += 8;
        while bits_left >= 5 {
            bits_left -= 5;
            let idx = ((buffer >> bits_left) & 0x1F) as usize;
            out.push(ALPHABET[idx] as char);
        }
    }
    if bits_left > 0 {
        let idx = ((buffer << (5 - bits_left)) & 0x1F) as usize;
        out.push(ALPHABET[idx] as char);
    }
    out
}

pub fn base32_decode(raw: &str) -> Option<Vec<u8>> {
    let norm = normalize_code(raw);
    if norm.is_empty() {
        return Some(Vec::new());
    }
    let mut out = Vec::with_capacity(norm.len() * 5 / 8);
    let mut buffer: u32 = 0;
    let mut bits_left: u32 = 0;

    for ch in norm.bytes() {
        if ch >= 128 {
            return None;
        }
        let val = ALPHABET.iter().position(|&a| a == ch)? as u32;
        buffer = (buffer << 5) | val;
        bits_left += 5;
        if bits_left >= 8 {
            bits_left -= 8;
            out.push(((buffer >> bits_left) & 0xFF) as u8);
            buffer &= (1u32 << bits_left) - 1;
        }
    }

    if bits_left > 0 && buffer != 0 {
        return None;
    }
    if out.len() != norm.len() * 5 / 8 {
        return None;
    }
    Some(out)
}

#[derive(Debug, Clone, Copy)]
pub struct LicensePayload {
    pub version: u8,
    pub flags: u8,
    pub not_before: u32,
    pub expires: u32,
    pub serial: u32,
    pub term_days: u16,
}

impl LicensePayload {
    pub fn to_bytes(&self) -> [u8; 16] {
        let mut buf = [0u8; 16];
        buf[0] = self.version;
        buf[1] = self.flags;
        buf[2..6].copy_from_slice(&self.not_before.to_be_bytes());
        buf[6..10].copy_from_slice(&self.expires.to_be_bytes());
        buf[10..14].copy_from_slice(&self.serial.to_be_bytes());
        buf[14..16].copy_from_slice(&self.term_days.to_be_bytes());
        buf
    }

    pub fn from_bytes(buf: &[u8]) -> Option<Self> {
        if buf.len() < 16 {
            return None;
        }
        Some(Self {
            version: buf[0],
            flags: buf[1],
            not_before: u32::from_be_bytes(buf[2..6].try_into().ok()?),
            expires: u32::from_be_bytes(buf[6..10].try_into().ok()?),
            serial: u32::from_be_bytes(buf[10..14].try_into().ok()?),
            term_days: u16::from_be_bytes(buf[14..16].try_into().ok()?),
        })
    }

    pub fn is_pro(&self) -> bool {
        (self.flags & FLAG_PRO) != 0
    }
    pub fn has_themes(&self) -> bool {
        (self.flags & FLAG_THEMES) != 0
    }
    pub fn has_all_columns(&self) -> bool {
        (self.flags & FLAG_ALL_COLUMNS) != 0
    }
    pub fn has_all_plugins(&self) -> bool {
        (self.flags & FLAG_ALL_PLUGINS) != 0
    }
    pub fn serial_text(&self) -> String {
        format!(
            "{:04X}-{:04X}",
            (self.serial >> 16) & 0xFFFF,
            self.serial & 0xFFFF
        )
    }
}

pub struct ValidationResult {
    pub success: bool,
    pub message: String,
    pub payload: Option<LicensePayload>,
    pub normalized_code: String,
}

pub fn sign_token(payload: &LicensePayload, signing_key: &SigningKey) -> String {
    let payload_bytes = payload.to_bytes();
    let sig: Signature = signing_key.sign(&payload_bytes);
    let sig_bytes = sig.to_bytes(); // IEEE P1363 64-byte fixed r || s
    let mut full = [0u8; 80];
    full[..16].copy_from_slice(&payload_bytes);
    full[16..80].copy_from_slice(&sig_bytes);
    base32_encode(&full)
}

pub fn try_decode_payload(raw_code: &str) -> Result<LicensePayload, String> {
    let norm = normalize_code(raw_code);
    if norm.len() != 128 {
        return Err(format!(
            "激活码长度不正确（应为 128 个字符，实际 {} 个）",
            norm.len()
        ));
    }
    let Some(bytes) = base32_decode(&norm) else {
        return Err("激活码包含非法字符或已损坏".to_string());
    };
    if bytes.len() != 80 {
        return Err("激活码包含非法字符或已损坏".to_string());
    }
    LicensePayload::from_bytes(&bytes[..16]).ok_or_else(|| "激活码载荷损坏".to_string())
}

pub fn validate_token_with_key(
    raw_code: &str,
    verifying_key: &VerifyingKey,
    effective_now_unix_sec: i64,
) -> ValidationResult {
    let norm = normalize_code(raw_code);
    if norm.len() != 128 {
        return ValidationResult {
            success: false,
            message: format!(
                "激活码长度不正确（应为 128 个字符，实际 {} 个）",
                norm.len()
            ),
            payload: None,
            normalized_code: norm,
        };
    }

    let Some(bytes) = base32_decode(&norm) else {
        return ValidationResult {
            success: false,
            message: "激活码包含非法字符或已损坏".to_string(),
            payload: None,
            normalized_code: norm,
        };
    };
    if bytes.len() != 80 {
        return ValidationResult {
            success: false,
            message: "激活码包含非法字符或已损坏".to_string(),
            payload: None,
            normalized_code: norm,
        };
    }

    let Some(payload) = LicensePayload::from_bytes(&bytes[..16]) else {
        return ValidationResult {
            success: false,
            message: "激活码载荷损坏".to_string(),
            payload: None,
            normalized_code: norm,
        };
    };

    if payload.version != CURRENT_VERSION {
        return ValidationResult {
            success: false,
            message: format!(
                "激活码版本不受支持（v{}），请更新到最新版本",
                payload.version
            ),
            payload: Some(payload),
            normalized_code: norm,
        };
    }

    let Ok(sig) = Signature::from_slice(&bytes[16..80]) else {
        return ValidationResult {
            success: false,
            message: "签名校验失败，这不是官方签发的激活码".to_string(),
            payload: Some(payload),
            normalized_code: norm,
        };
    };

    if verifying_key.verify(&bytes[..16], &sig).is_err() {
        return ValidationResult {
            success: false,
            message: "签名校验失败，这不是官方签发的激活码".to_string(),
            payload: Some(payload),
            normalized_code: norm,
        };
    }

    if REVOKED_SERIALS.contains(&payload.serial) {
        return ValidationResult {
            success: false,
            message: format!("激活码 {} 已被吊销", payload.serial_text()),
            payload: Some(payload),
            normalized_code: norm,
        };
    }

    if payload.not_before != 0 && effective_now_unix_sec < (payload.not_before as i64) {
        let dt_str = format_unix_local(payload.not_before as i64);
        return ValidationResult {
            success: false,
            message: format!("激活码尚未生效，{dt_str} 起可用"),
            payload: Some(payload),
            normalized_code: norm,
        };
    }

    if payload.expires != 0 && effective_now_unix_sec > (payload.expires as i64) {
        let dt_str = format_unix_local(payload.expires as i64);
        return ValidationResult {
            success: false,
            message: format!("激活码已过期（兑换截止 {dt_str}）"),
            payload: Some(payload),
            normalized_code: norm,
        };
    }

    ValidationResult {
        success: true,
        message: "激活成功，已解锁 Pro 专业版".to_string(),
        payload: Some(payload),
        normalized_code: norm,
    }
}

pub fn builtin_verifying_key() -> Option<VerifyingKey> {
    let der = BASE64.decode(PUBLIC_KEY_BASE64).ok()?;
    VerifyingKey::from_public_key_der(&der).ok()
}

fn format_unix_local(unix_sec: i64) -> String {
    if let Some(utc) = Utc.timestamp_opt(unix_sec, 0).single() {
        utc.with_timezone(&Local)
            .format("%Y-%m-%d %H:%M")
            .to_string()
    } else {
        unix_sec.to_string()
    }
}

pub fn machine_identity_current() -> String {
    let material = read_machine_guid().unwrap_or_else(|| {
        std::env::var("COMPUTERNAME").unwrap_or_else(|_| "MinusOnePC".to_string())
    });
    let mut hasher = Sha256::new();
    hasher.update(format!("MinusOne|{material}").as_bytes());
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(32);
    for &b in &digest[..16] {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{:02X}", b);
    }
    hex
}

pub fn machine_identity_entropy() -> [u8; 32] {
    let current = machine_identity_current();
    let mut hasher = Sha256::new();
    hasher.update(format!("MinusOne.License.v1|{current}").as_bytes());
    hasher.finalize().into()
}

fn read_machine_guid() -> Option<String> {
    unsafe {
        let subkey: Vec<u16> = "SOFTWARE\\Microsoft\\Cryptography\0".encode_utf16().collect();
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(
            HKEY_LOCAL_MACHINE,
            PCWSTR(subkey.as_ptr()),
            0,
            KEY_READ | KEY_WOW64_64KEY,
            &mut hkey,
        )
        .is_err()
        {
            return None;
        }

        let val_name: Vec<u16> = "MachineGuid\0".encode_utf16().collect();
        let mut buf = [0u16; 128];
        let mut byte_len = (buf.len() * 2) as u32;
        let mut reg_type = REG_VALUE_TYPE::default();
        let ok = RegQueryValueExW(
            hkey,
            PCWSTR(val_name.as_ptr()),
            None,
            Some(&mut reg_type),
            Some(buf.as_mut_ptr() as *mut u8),
            Some(&mut byte_len),
        )
        .is_ok();
        let _ = RegCloseKey(hkey);
        if !ok || byte_len < 2 {
            return None;
        }
        let u16_len = (byte_len as usize / 2).min(buf.len());
        let slice = &buf[..u16_len];
        let end = slice.iter().position(|&c| c == 0).unwrap_or(slice.len());
        let s = String::from_utf16_lossy(&slice[..end]).trim().to_string();
        if s.is_empty() {
            None
        } else {
            Some(s)
        }
    }
}

pub fn dpapi_protect(plain: &[u8], entropy: &[u8]) -> Option<Vec<u8>> {
    unsafe {
        let in_blob = CRYPT_INTEGER_BLOB {
            cbData: plain.len() as u32,
            pbData: plain.as_ptr() as *mut u8,
        };
        let ent_blob = CRYPT_INTEGER_BLOB {
            cbData: entropy.len() as u32,
            pbData: entropy.as_ptr() as *mut u8,
        };
        let mut out_blob = CRYPT_INTEGER_BLOB::default();
        if CryptProtectData(
            &in_blob,
            PCWSTR::null(),
            Some(&ent_blob),
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .is_err()
        {
            return None;
        }
        let bytes =
            std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize).to_vec();
        let _ = LocalFree(HLOCAL(out_blob.pbData as *mut _));
        Some(bytes)
    }
}

pub fn dpapi_unprotect(cipher: &[u8], entropy: &[u8]) -> Option<Vec<u8>> {
    unsafe {
        let in_blob = CRYPT_INTEGER_BLOB {
            cbData: cipher.len() as u32,
            pbData: cipher.as_ptr() as *mut u8,
        };
        let ent_blob = CRYPT_INTEGER_BLOB {
            cbData: entropy.len() as u32,
            pbData: entropy.as_ptr() as *mut u8,
        };
        let mut out_blob = CRYPT_INTEGER_BLOB::default();
        if CryptUnprotectData(
            &in_blob,
            Some(null_mut()),
            Some(&ent_blob),
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .is_err()
        {
            return None;
        }
        let bytes =
            std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize).to_vec();
        let _ = LocalFree(HLOCAL(out_blob.pbData as *mut _));
        Some(bytes)
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LicenseEnvelope {
    blob: Option<String>,
}

// 100% 兼容旧版 C# PascalCase JSON 密文结构（同时支持 camelCase 反序列化别名）
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "PascalCase")]
struct LicenseRecord {
    #[serde(alias = "token")]
    token: String,
    #[serde(alias = "machineId")]
    machine_id: String,
    #[serde(alias = "activatedAtUtc", default)]
    activated_at_utc: i64,
    #[serde(alias = "lastSeenUtc", default)]
    last_seen_utc: i64,
}

pub struct LicenseService {
    storage: StorageService,
    current: RwLock<LicenseStatus>,
}

impl LicenseService {
    pub fn new(storage: StorageService) -> Self {
        let svc = Self {
            storage,
            current: RwLock::new(LicenseStatus::free(None)),
        };
        svc.load();
        svc
    }

    pub fn current(&self) -> LicenseStatus {
        self.current.read().clone()
    }

    pub fn load(&self) {
        let Some(env): Option<LicenseEnvelope> = self.storage.load_json("license.json") else {
            *self.current.write() = LicenseStatus::free(None);
            return;
        };
        let Some(blob_b64) = env.blob.as_deref().filter(|s| !s.trim().is_empty()) else {
            *self.current.write() = LicenseStatus::free(None);
            return;
        };

        let entropy = machine_identity_entropy();
        let Some(cipher) = BASE64.decode(blob_b64.trim()).ok() else {
            *self.current.write() =
                LicenseStatus::free(Some("授权文件已损坏或来自其它设备，请重新激活".to_string()));
            return;
        };
        let Some(plain) = dpapi_unprotect(&cipher, &entropy) else {
            *self.current.write() =
                LicenseStatus::free(Some("授权文件已损坏或来自其它设备，请重新激活".to_string()));
            return;
        };
        let Ok(mut record) = serde_json::from_slice::<LicenseRecord>(&plain) else {
            *self.current.write() =
                LicenseStatus::free(Some("授权文件已损坏或来自其它设备，请重新激活".to_string()));
            return;
        };

        let machine_now = machine_identity_current();
        if record.machine_id != machine_now {
            *self.current.write() = LicenseStatus::free(Some(
                "此授权已绑定其它设备，请在本机重新激活".to_string(),
            ));
            return;
        }

        let Some(vk) = builtin_verifying_key() else {
            *self.current.write() =
                LicenseStatus::free(Some("内置公钥加载失败".to_string()));
            return;
        };

        let now_sec = Utc::now().timestamp();
        let effective_now = if record.last_seen_utc > 0
            && now_sec < record.last_seen_utc - CLOCK_ROLLBACK_TOLERANCE_SECONDS
        {
            record.last_seen_utc
        } else {
            now_sec
        };

        // 注意：已激活许可若 TermDays == 0 为永久有效，启动重验不因兑换截止时间过期而吊销已激活机器；
        // 但若 TermDays > 0 则检查激活后有效期，同时保持与 C# LicenseToken.Validate 行为一致。
        let res = validate_loaded_record(&record, &vk, effective_now);
        if !res.success {
            crate::log::warn(format!("授权加载失败：{}", res.message));
            *self.current.write() = LicenseStatus::free(Some(res.message));
            return;
        }

        let Some(payload) = res.payload else {
            *self.current.write() = LicenseStatus::free(None);
            return;
        };

        if now_sec > record.last_seen_utc {
            record.last_seen_utc = now_sec;
            let _ = self.persist_record(&record);
        }

        let status = build_status(&payload, &res.normalized_code, record.activated_at_utc, None);
        crate::log::info(format!(
            "授权加载成功：{}（SN: {}）",
            status.plan_name,
            status.serial.as_deref().unwrap_or("-")
        ));
        *self.current.write() = status;
    }

    pub fn activate(&self, raw_code: &str) -> (bool, String, LicenseStatus) {
        if raw_code.trim().is_empty() {
            let msg = "开发不易，请通过赞赏，联系作者获取激活码".to_string();
            return (false, msg, self.current());
        }

        let Some(vk) = builtin_verifying_key() else {
            let msg = "客户端公钥异常".to_string();
            return (false, msg, self.current());
        };

        let now_sec = Utc::now().timestamp();
        let res = validate_token_with_key(raw_code, &vk, now_sec);
        if !res.success {
            crate::log::warn(format!("激活失败：{}", res.message));
            return (false, res.message, self.current());
        }

        let payload = res.payload.unwrap();
        let record = LicenseRecord {
            token: res.normalized_code.clone(),
            machine_id: machine_identity_current(),
            activated_at_utc: now_sec,
            last_seen_utc: now_sec,
        };

        if !self.persist_record(&record) {
            let msg = "保存授权文件失败，请检查数据目录写入权限".to_string();
            crate::log::error(&msg);
            return (false, msg, self.current());
        }

        let status = build_status(
            &payload,
            &res.normalized_code,
            now_sec,
            Some(res.message.clone()),
        );
        crate::log::info(format!(
            "激活成功：SN={} Pro={}",
            payload.serial_text(),
            payload.is_pro()
        ));
        *self.current.write() = status.clone();
        (true, res.message, status)
    }

    fn persist_record(&self, record: &LicenseRecord) -> bool {
        let Ok(plain) = serde_json::to_vec(record) else {
            return false;
        };
        let entropy = machine_identity_entropy();
        let Some(cipher) = dpapi_protect(&plain, &entropy) else {
            return false;
        };
        let env = LicenseEnvelope {
            blob: Some(BASE64.encode(cipher)),
        };
        self.storage.save_json("license.json", &env)
    }
}

fn validate_loaded_record(
    record: &LicenseRecord,
    vk: &VerifyingKey,
    effective_now: i64,
) -> ValidationResult {
    // 激活时已通过兑换截止期校验；若 TermDays == 0（永久激活），用激活时刻校验兑换截止，同时保留回拨/未生效/吊销/签名校验
    let check_time = match try_decode_payload(&record.token) {
        Ok(p) if p.term_days == 0 && record.activated_at_utc > 0 => {
            if p.not_before != 0 && effective_now < (p.not_before as i64) {
                effective_now
            } else {
                record.activated_at_utc
            }
        }
        Ok(p) if p.term_days > 0 && record.activated_at_utc > 0 => {
            let expire_at = record.activated_at_utc + (p.term_days as i64) * 86400;
            if effective_now > expire_at {
                return ValidationResult {
                    success: false,
                    message: "订阅有效期已到期，请续期重新激活".to_string(),
                    payload: Some(p),
                    normalized_code: normalize_code(&record.token),
                };
            }
            record.activated_at_utc
        }
        _ => effective_now,
    };
    validate_token_with_key(&record.token, vk, check_time)
}

fn mask_token(norm: &str) -> String {
    if norm.len() > 8 {
        format!("…{}", &norm[norm.len() - 8..])
    } else {
        norm.to_string()
    }
}

fn build_status(
    payload: &LicensePayload,
    norm_code: &str,
    activated_at_utc: i64,
    message: Option<String>,
) -> LicenseStatus {
    let is_pro = payload.is_pro();
    LicenseStatus {
        is_pro,
        activation_code: Some(mask_token(norm_code)),
        plan_name: if is_pro {
            "Pro 专业版".to_string()
        } else {
            "免费版".to_string()
        },
        activated_at: if activated_at_utc > 0 {
            Some(format_unix_local(activated_at_utc))
        } else {
            None
        },
        serial: Some(payload.serial_text()),
        redeem_deadline: if payload.expires != 0 {
            Some(format_unix_local(payload.expires as i64))
        } else {
            None
        },
        effective_from: if payload.not_before != 0 {
            Some(format_unix_local(payload.not_before as i64))
        } else {
            None
        },
        term_days: payload.term_days,
        has_themes: payload.has_themes(),
        has_all_columns: payload.has_all_columns(),
        has_all_plugins: payload.has_all_plugins(),
        message,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rand_core::OsRng;

    #[test]
    fn test_builtin_public_key_parses() {
        assert!(builtin_verifying_key().is_some(), "hardcoded SPKI public key must parse");
    }

    #[test]
    fn test_ecdsa_p256_p1363_sign_verify_and_base32() {
        let sk = SigningKey::random(&mut OsRng);
        let vk = sk.verifying_key();
        let payload = LicensePayload {
            version: CURRENT_VERSION,
            flags: FLAG_PRO | FLAG_THEMES | FLAG_ALL_COLUMNS | FLAG_ALL_PLUGINS,
            not_before: 1_700_000_000,
            expires: 1_900_000_000,
            serial: 0x1A2B3C4D,
            term_days: 0,
        };
        let code = sign_token(&payload, &sk);
        assert_eq!(code.len(), 128);
        assert!(!code.chars().any(|c| matches!(c, 'I' | 'O' | '0' | '1')));

        let formatted = format_for_display(&code);
        let valid = validate_token_with_key(&formatted, vk, 1_800_000_000);
        assert!(valid.success, "expected valid token: {}", valid.message);
        assert_eq!(valid.payload.unwrap().serial_text(), "1A2B-3C4D");

        // Expired check
        let expired = validate_token_with_key(&formatted, vk, 1_900_000_001);
        assert!(!expired.success);

        // Wrong key check
        let sk2 = SigningKey::random(&mut OsRng);
        let wrong = validate_token_with_key(&formatted, sk2.verifying_key(), 1_800_000_000);
        assert!(!wrong.success);
    }

    #[test]
    fn test_dpapi_and_pascal_case_record_compat() {
        let mid = machine_identity_current();
        assert_eq!(mid.len(), 32);
        let entropy = machine_identity_entropy();

        // Simulate legacy C# PascalCase JSON decrypted payload
        let legacy_json = format!(
            r#"{{"Token":"{}","MachineId":"{}","ActivatedAtUtc":1765000000,"LastSeenUtc":1765100000}}"#,
            "A".repeat(128),
            mid
        );
        let cipher = dpapi_protect(legacy_json.as_bytes(), &entropy).expect("DPAPI protect");
        let plain = dpapi_unprotect(&cipher, &entropy).expect("DPAPI unprotect");
        let rec: LicenseRecord = serde_json::from_slice(&plain).expect("deserialize legacy record");
        assert_eq!(rec.machine_id, mid);
        assert_eq!(rec.activated_at_utc, 1765000000);
    }
}
