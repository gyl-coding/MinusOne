use crate::storage::StorageService;
use chrono::{DateTime, Datelike, Local, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeSet;
use std::fs;
use std::time::Duration;
use windows::core::PCWSTR;
use windows::Win32::Graphics::Gdi::{EnumDisplayDevicesW, DISPLAY_DEVICEW};
use windows::Win32::System::Registry::{
    RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_LOCAL_MACHINE, KEY_READ,
    KEY_WOW64_64KEY, REG_VALUE_TYPE,
};
use windows::Win32::System::SystemInformation::{
    GetPhysicallyInstalledSystemMemory, GlobalMemoryStatusEx, MEMORYSTATUSEX,
};

const FILE_NAME: &str = "device-register.json";
const APP_VERSION: &str = env!("CARGO_PKG_VERSION");
const ENDPOINT: &str = "https://xindong.cloud/timetable/api/device/register";
const DISPLAY_DEVICE_MIRRORING_DRIVER: u32 = 0x00000008;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct DeviceRegisterState {
    #[serde(default)]
    first_install_time: String,
    #[serde(default)]
    device_id: String,
    #[serde(default)]
    registered: bool,
    #[serde(default)]
    registered_version: String,
    #[serde(default)]
    last_attempt_version: String,
    #[serde(default)]
    remote_id: Option<String>,
    #[serde(default)]
    last_attempt_utc_ms: i64,
    #[serde(default)]
    last_result: Option<String>,
}

impl DeviceRegisterState {
    fn needs_registration(&self) -> bool {
        !self.registered || self.registered_version != APP_VERSION
    }

    fn retry_pending(&self, now_ms: i64) -> bool {
        // 新版本首次上报不受上一版本重试间隔的影响。
        self.last_attempt_version == APP_VERSION
            && self.last_attempt_utc_ms > 0
            && (0..86_400_000).contains(&(now_ms - self.last_attempt_utc_ms))
    }

    fn accept_response(&mut self, body: &Value) -> bool {
        if !matches!(body.get("code").and_then(Value::as_i64), Some(0 | 200)) {
            return false;
        }
        let Some(data) = body.get("data").and_then(Value::as_object) else {
            return false;
        };
        self.registered = true;
        self.registered_version = APP_VERSION.to_owned();
        if let Some(id) = data.get("id").filter(|id| !id.is_null()) {
            self.remote_id = Some(match id {
                Value::String(s) => s.clone(),
                other => other.to_string(),
            });
        }
        let created = data.get("created").and_then(Value::as_bool).unwrap_or(false);
        self.last_result = Some(if created { "created" } else { "already_exists" }.to_owned());
        true
    }
}

pub fn spawn_device_register_if_needed(storage: StorageService) {
    tauri::async_runtime::spawn(async move {
        let mut st: DeviceRegisterState = storage.load_json(FILE_NAME).unwrap_or_default();
        if !st.needs_registration() {
            return;
        }

        let mut dirty = false;
        if st.first_install_time.trim().is_empty() {
            st.first_install_time = resolve_first_install_time(&storage);
            dirty = true;
        }
        if st.device_id.trim().is_empty() {
            st.device_id = compute_hardware_device_id();
            dirty = true;
        }
        if dirty {
            storage.save_json(FILE_NAME, &st);
        }

        tokio::time::sleep(Duration::from_secs(5)).await;

        let client = reqwest::Client::builder()
            .user_agent(format!("MinusOne/{APP_VERSION}"))
            .timeout(Duration::from_secs(10))
            .build()
            .unwrap_or_default();

        loop {
            let now_ms = Utc::now().timestamp_millis();
            if st.retry_pending(now_ms) {
                tokio::time::sleep(Duration::from_secs(3600)).await;
                continue;
            }

            st.last_attempt_utc_ms = now_ms;
            st.last_attempt_version = APP_VERSION.to_owned();
            let dev_id: String = st.device_id.chars().take(128).collect();
            let payload = json!({
                "deviceId": dev_id,
                "firstInstallTime": st.first_install_time,
                "activated": 1,
                "osVersion": read_os_version(),
                "appVersion": APP_VERSION
            });

            if let Ok(resp) = client.post(ENDPOINT).json(&payload).send().await {
                if resp.status().is_success()
                    && resp.json::<Value>().await.is_ok_and(|body| st.accept_response(&body))
                {
                    storage.save_json(FILE_NAME, &st);
                    return;
                }
            }

            st.last_result = Some("retry_scheduled".to_string());
            storage.save_json(FILE_NAME, &st);
            tokio::time::sleep(Duration::from_secs(24 * 3600)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn legacy_device_refreshes_once_and_preserves_identity() {
        let mut state: DeviceRegisterState = serde_json::from_value(json!({
            "registered": true, "deviceId": "test", "remoteId": "42",
            "firstInstallTime": "2025-01-01 00:00:00", "lastAttemptUtcMs": 100
        })).unwrap();
        assert!(state.needs_registration());
        assert!(!state.retry_pending(101));
        assert!(state.accept_response(&json!({"code": 200, "data": {"created": false}})));
        let saved: DeviceRegisterState =
            serde_json::from_value(serde_json::to_value(state).unwrap()).unwrap();
        assert!(!saved.needs_registration());
        assert_eq!(saved.device_id, "test");
        assert_eq!(saved.remote_id.as_deref(), Some("42"));
        assert_eq!(saved.first_install_time, "2025-01-01 00:00:00");
    }

    #[test]
    fn failed_refresh_keeps_previous_success_and_limits_retries() {
        let mut state = DeviceRegisterState {
            registered: true,
            registered_version: "old".into(),
            last_attempt_version: "old".into(),
            last_attempt_utc_ms: 100,
            ..Default::default()
        };
        assert!(state.needs_registration());
        assert!(!state.retry_pending(101));
        state.last_attempt_version = APP_VERSION.into();
        assert!(!state.accept_response(&json!({"code": 500, "data": {}})));
        assert!(!state.accept_response(&json!({"code": 200, "data": null})));
        assert_eq!(state.registered_version, "old");
        assert!(state.needs_registration());
        assert!(state.retry_pending(101));
        assert!(!state.retry_pending(86_400_100));
    }

    #[test]
    fn new_device_records_successful_version() {
        let mut state = DeviceRegisterState::default();
        assert!(state.needs_registration());
        assert!(state.accept_response(&json!({"code": 0, "data": {"created": true, "id": 42}})));
        assert_eq!(state.remote_id.as_deref(), Some("42"));
        assert!(!state.needs_registration());
    }
}

fn resolve_first_install_time(storage: &StorageService) -> String {
    // 导入的设置可能来自其他设备，首次安装时间以本机数据目录为准。
    if let Ok(meta) = fs::metadata(storage.data_directory()) {
        if let Ok(created) = meta.created() {
            let dt: DateTime<Local> = created.into();
            if dt.year() >= 2020 && dt <= Local::now() {
                return dt.format("%Y-%m-%d %H:%M:%S").to_string();
            }
        }
    }
    Local::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

fn compute_hardware_device_id() -> String {
    let cpu_sub = "HARDWARE\\DESCRIPTION\\System\\CentralProcessor\\0";
    let mut cpu_parts = Vec::new();
    for key in ["ProcessorNameString", "Identifier", "VendorIdentifier"] {
        if let Some(v) = read_hklm_str(cpu_sub, key) {
            if !v.trim().is_empty() {
                cpu_parts.push(v.trim().to_string());
            }
        }
    }
    let cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4);
    cpu_parts.push(format!("Cores:{cores}"));
    let cpu = cpu_parts.join(";");

    let mut gpu_set = BTreeSet::new();
    unsafe {
        let mut idx = 0u32;
        loop {
            let mut dd = DISPLAY_DEVICEW {
                cb: std::mem::size_of::<DISPLAY_DEVICEW>() as u32,
                ..Default::default()
            };
            if !EnumDisplayDevicesW(PCWSTR::null(), idx, &mut dd, 0).as_bool() {
                break;
            }
            idx += 1;
            if (dd.StateFlags & DISPLAY_DEVICE_MIRRORING_DRIVER) != 0 {
                continue;
            }
            let name = utf16_z(&dd.DeviceString);
            let id = utf16_z(&dd.DeviceID);
            if !name.is_empty() || !id.is_empty() {
                gpu_set.insert(format!("{name}|{id}"));
            }
        }
    }
    let gpu = if gpu_set.is_empty() {
        "UnknownGPU".to_string()
    } else {
        gpu_set.into_iter().collect::<Vec<_>>().join(";")
    };

    let mem = unsafe {
        let mut kb: u64 = 0;
        if GetPhysicallyInstalledSystemMemory(&mut kb).is_ok() && kb > 0 {
            format!("PhysKB:{kb}")
        } else {
            let mut ms = MEMORYSTATUSEX {
                dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
                ..Default::default()
            };
            if GlobalMemoryStatusEx(&mut ms).is_ok() && ms.ullTotalPhys > 0 {
                format!("TotalBytes:{}", ms.ullTotalPhys)
            } else {
                "UnknownMEM".to_string()
            }
        }
    };

    let mut hasher = Sha256::new();
    hasher.update(format!("CPU={cpu}|GPU={gpu}|MEM={mem}").as_bytes());
    let digest = hasher.finalize();
    let mut hex = String::with_capacity(64);
    for &b in &digest {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{:02x}", b);
    }
    format!("CPU-GPU-MEM-SHA256-{hex}")
}

fn read_os_version() -> String {
    let sub = "SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion";
    let mut prod = read_hklm_str(sub, "ProductName").unwrap_or_else(|| "Windows".to_string());
    let build_str = read_hklm_str(sub, "CurrentBuildNumber")
        .or_else(|| read_hklm_str(sub, "CurrentBuild"))
        .unwrap_or_else(|| "19045".to_string());
    let build_num: u32 = build_str.parse().unwrap_or(19045);
    if build_num >= 22000 && prod.contains("Windows 10") {
        prod = prod.replace("Windows 10", "Windows 11");
    }
    let disp = read_hklm_str(sub, "DisplayVersion")
        .or_else(|| read_hklm_str(sub, "ReleaseId"))
        .unwrap_or_default();
    let ubr = read_hklm_dword(sub, "UBR");

    let build_full = match ubr {
        Some(u) => format!("{build_str}.{u}"),
        None => build_str,
    };
    if disp.is_empty() {
        format!("{prod} (Build {build_full})")
    } else {
        format!("{prod} {disp} (Build {build_full})")
    }
}

fn utf16_z(buf: &[u16]) -> String {
    let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    String::from_utf16_lossy(&buf[..end]).trim().to_string()
}

fn read_hklm_str(subkey: &str, name: &str) -> Option<String> {
    unsafe {
        let mut sk: Vec<u16> = subkey.encode_utf16().collect();
        sk.push(0);
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(
            HKEY_LOCAL_MACHINE,
            PCWSTR(sk.as_ptr()),
            0,
            KEY_READ | KEY_WOW64_64KEY,
            &mut hkey,
        )
        .is_err()
        {
            return None;
        }
        let mut vn: Vec<u16> = name.encode_utf16().collect();
        vn.push(0);
        let mut buf = [0u16; 256];
        let mut bytes = (buf.len() * 2) as u32;
        let mut ty = REG_VALUE_TYPE::default();
        let ok = RegQueryValueExW(
            hkey,
            PCWSTR(vn.as_ptr()),
            None,
            Some(&mut ty),
            Some(buf.as_mut_ptr() as *mut u8),
            Some(&mut bytes),
        )
        .is_ok();
        let _ = RegCloseKey(hkey);
        if !ok || bytes < 2 {
            return None;
        }
        let len = (bytes as usize / 2).min(buf.len());
        Some(utf16_z(&buf[..len]))
    }
}

fn read_hklm_dword(subkey: &str, name: &str) -> Option<u32> {
    unsafe {
        let mut sk: Vec<u16> = subkey.encode_utf16().collect();
        sk.push(0);
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(
            HKEY_LOCAL_MACHINE,
            PCWSTR(sk.as_ptr()),
            0,
            KEY_READ | KEY_WOW64_64KEY,
            &mut hkey,
        )
        .is_err()
        {
            return None;
        }
        let mut vn: Vec<u16> = name.encode_utf16().collect();
        vn.push(0);
        let mut val: u32 = 0;
        let mut bytes = std::mem::size_of::<u32>() as u32;
        let mut ty = REG_VALUE_TYPE::default();
        let ok = RegQueryValueExW(
            hkey,
            PCWSTR(vn.as_ptr()),
            None,
            Some(&mut ty),
            Some(&mut val as *mut _ as *mut u8),
            Some(&mut bytes),
        )
        .is_ok();
        let _ = RegCloseKey(hkey);
        if ok {
            Some(val)
        } else {
            None
        }
    }
}
