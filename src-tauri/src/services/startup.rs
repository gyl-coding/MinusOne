use crate::storage::detect_is_msix_packaged;
use windows::core::{HSTRING, PCWSTR};
use windows::ApplicationModel::{StartupTask, StartupTaskState};
use windows::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW,
    RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ, KEY_WRITE, REG_OPTION_NON_VOLATILE, REG_SZ,
    REG_VALUE_TYPE,
};

const RUN_SUBKEY: &str = "Software\\Microsoft\\Windows\\CurrentVersion\\Run";
const VALUE_NAME: &str = "MinusOne";
const MSIX_TASK_ID: &str = "MinusOneStartupTask";

#[derive(Clone, Default)]
pub struct StartupService;

impl StartupService {
    pub fn new() -> Self {
        Self
    }

    pub fn is_enabled(&self) -> bool {
        if detect_is_msix_packaged() {
            if let Ok(op) = StartupTask::GetAsync(&HSTRING::from(MSIX_TASK_ID)) {
                if let Ok(task) = op.get() {
                    if let Ok(state) = task.State() {
                        return state == StartupTaskState::Enabled
                            || state == StartupTaskState::EnabledByPolicy;
                    }
                }
            }
            return false;
        }
        registry_is_enabled()
    }

    pub fn set_enabled(&self, enabled: bool) -> (bool, String) {
        if detect_is_msix_packaged() {
            if let Ok(op) = StartupTask::GetAsync(&HSTRING::from(MSIX_TASK_ID)) {
                if let Ok(task) = op.get() {
                    if enabled {
                        match task.RequestEnableAsync().and_then(|r| r.get()) {
                            Ok(StartupTaskState::Enabled)
                            | Ok(StartupTaskState::EnabledByPolicy) => {
                                return (true, "已开启开机自启".to_string());
                            }
                            Ok(StartupTaskState::DisabledByUser) => {
                                return (
                                    false,
                                    "已在系统设置中禁用，请前往 Windows「启动应用」手动开启"
                                        .to_string(),
                                );
                            }
                            Ok(StartupTaskState::DisabledByPolicy) => {
                                return (false, "开机自启受系统组策略限制".to_string());
                            }
                            _ => return (false, "开启开机自启未生效".to_string()),
                        }
                    } else {
                        let _ = task.Disable();
                        return (true, "已关闭开机自启".to_string());
                    }
                }
            }
            return (false, "无法访问商店启动任务".to_string());
        }

        if enabled {
            let Ok(exe) = std::env::current_exe() else {
                return (false, "无法定位当前程序路径".to_string());
            };
            let cmd = format!("\"{}\" --minimized", exe.display());
            if registry_set_value(&cmd) {
                (true, "已开启开机自启".to_string())
            } else {
                (false, "写入开机自启注册表项失败".to_string())
            }
        } else {
            registry_delete_value();
            (true, "已关闭开机自启".to_string())
        }
    }
}

fn registry_is_enabled() -> bool {
    unsafe {
        let mut sk: Vec<u16> = RUN_SUBKEY.encode_utf16().collect();
        sk.push(0);
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, PCWSTR(sk.as_ptr()), 0, KEY_READ, &mut hkey).is_err() {
            return false;
        }
        let mut vn: Vec<u16> = VALUE_NAME.encode_utf16().collect();
        vn.push(0);
        let mut buf = [0u16; 512];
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
        if !ok || bytes <= 2 {
            return false;
        }
        let len = (bytes as usize / 2).min(buf.len());
        let end = buf[..len].iter().position(|&c| c == 0).unwrap_or(len);
        !String::from_utf16_lossy(&buf[..end]).trim().is_empty()
    }
}

fn registry_set_value(cmd: &str) -> bool {
    unsafe {
        let mut sk: Vec<u16> = RUN_SUBKEY.encode_utf16().collect();
        sk.push(0);
        let mut hkey = HKEY::default();
        if RegCreateKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(sk.as_ptr()),
            0,
            PCWSTR::null(),
            REG_OPTION_NON_VOLATILE,
            KEY_WRITE,
            None,
            &mut hkey,
            None,
        )
        .is_err()
        {
            return false;
        }
        let mut vn: Vec<u16> = VALUE_NAME.encode_utf16().collect();
        vn.push(0);
        let mut val: Vec<u16> = cmd.encode_utf16().collect();
        val.push(0);
        let byte_slice =
            std::slice::from_raw_parts(val.as_ptr() as *const u8, val.len() * 2);
        let ok = RegSetValueExW(hkey, PCWSTR(vn.as_ptr()), 0, REG_SZ, Some(byte_slice)).is_ok();
        let _ = RegCloseKey(hkey);
        ok
    }
}

fn registry_delete_value() {
    unsafe {
        let mut sk: Vec<u16> = RUN_SUBKEY.encode_utf16().collect();
        sk.push(0);
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, PCWSTR(sk.as_ptr()), 0, KEY_WRITE, &mut hkey).is_ok() {
            let mut vn: Vec<u16> = VALUE_NAME.encode_utf16().collect();
            vn.push(0);
            let _ = RegDeleteValueW(hkey, PCWSTR(vn.as_ptr()));
            let _ = RegCloseKey(hkey);
        }
    }
}
