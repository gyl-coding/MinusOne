use crate::models::SystemSwitchesState;
use crate::services::metrics::is_wifi_interface_up;
use crate::services::theme::is_system_apps_light_theme;
use parking_lot::Mutex;
use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::Command;
use std::time::Instant;
use windows::core::{GUID, PCWSTR};
use windows::Devices::Radios::{Radio, RadioAccessStatus, RadioKind, RadioState};
use windows::Win32::Foundation::{CloseHandle, LPARAM, WPARAM};
use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
use windows::Win32::Media::Audio::{eMultimedia, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
};
use windows::Win32::System::Power::{
    SetSuspendState, SetThreadExecutionState, ES_CONTINUOUS, ES_DISPLAY_REQUIRED,
    ES_SYSTEM_REQUIRED,
};
use windows::Win32::System::ProcessStatus::{EmptyWorkingSet, EnumProcesses};
use windows::Win32::System::Registry::{
    RegCloseKey, RegCreateKeyExW, RegSetValueExW, HKEY, HKEY_CURRENT_USER, KEY_WRITE,
    REG_DWORD, REG_OPTION_NON_VOLATILE,
};
use windows::Win32::System::Shutdown::LockWorkStation;
use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
use windows::Win32::System::Threading::{
    OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SET_QUOTA,
};
use windows::Win32::UI::WindowsAndMessaging::{
    SendMessageTimeoutW, HWND_BROADCAST, SMTO_ABORTIFHUNG, WM_SETTINGCHANGE,
};

const CREATE_NO_WINDOW: u32 = 0x08000000;

struct ControlInner {
    keep_awake: bool,
    last_radio_probe: Option<Instant>,
    bt_on: bool,
    bt_avail: bool,
    wifi_on: bool,
    wifi_avail: bool,
    last_message: Option<String>,
}

pub struct SystemControlService {
    inner: Mutex<ControlInner>,
}

impl SystemControlService {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(ControlInner {
                keep_awake: false,
                last_radio_probe: None,
                bt_on: true,
                bt_avail: true,
                wifi_on: true,
                wifi_avail: true,
                last_message: None,
            }),
        }
    }

    pub fn set_keep_awake_flag(&self, enable: bool) {
        self.inner.lock().keep_awake = enable;
    }

    pub fn set_keep_awake_on_calling_thread(&self, enable: bool) {
        self.inner.lock().keep_awake = enable;
        unsafe {
            let flags = if enable {
                ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED
            } else {
                ES_CONTINUOUS
            };
            let _ = SetThreadExecutionState(flags);
        }
    }

    pub fn keep_awake_enabled(&self) -> bool {
        self.inner.lock().keep_awake
    }

    pub fn get_state(&self, force_radios: bool) -> SystemSwitchesState {
        let (muted, vol) = get_audio_mute_and_volume().unwrap_or((false, 60));
        let (need_radios, prev_radios) = {
            let st = self.inner.lock();
            let need = force_radios
                || st
                    .last_radio_probe
                    .map(|t| t.elapsed().as_secs() >= 12)
                    .unwrap_or(true);
            (need, (st.bt_avail, st.bt_on, st.wifi_avail, st.wifi_on))
        };

        if need_radios {
            let (bt_avail, bt_on, wifi_avail, wifi_on) = probe_radios(prev_radios);
            let mut st = self.inner.lock();
            st.bt_avail = bt_avail;
            st.bt_on = bt_on;
            st.wifi_avail = wifi_avail;
            st.wifi_on = wifi_on;
            st.last_radio_probe = Some(Instant::now());
        }

        let st = self.inner.lock();
        SystemSwitchesState {
            is_muted: muted,
            volume_percent: vol,
            keep_awake: st.keep_awake,
            bluetooth_on: st.bt_on,
            bluetooth_available: st.bt_avail,
            wifi_on: st.wifi_on,
            wifi_available: st.wifi_avail,
            system_dark_mode: !is_system_apps_light_theme(),
            hibernate_available: is_hibernate_available(),
            last_action_message: st.last_message.clone(),
        }
    }

    pub fn set_master_volume(&self, volume_pct: i32) -> (bool, String, SystemSwitchesState) {
        let clamped = volume_pct.clamp(0, 100);
        let ok = set_audio_volume(clamped);
        let msg = if ok {
            format!("音量 {clamped}%")
        } else {
            "未检测到可用音频输出设备".to_string()
        };
        self.inner.lock().last_message = Some(msg.clone());
        (ok, msg, self.get_state(false))
    }

    pub fn execute_switch(&self, action: &str) -> (bool, String, SystemSwitchesState) {
        let (ok, msg, force_radios) = match action {
            "mute" => match toggle_audio_mute() {
                Some(now_muted) => (
                    true,
                    if now_muted {
                        "已静音".to_string()
                    } else {
                        "已取消静音".to_string()
                    },
                    false,
                ),
                None => (false, "未找到音频输出设备".to_string(), false),
            },
            "bluetooth" => {
                let (ok, new_on, m) = toggle_radio(RadioKind::Bluetooth, "蓝牙");
                if ok {
                    let mut st = self.inner.lock();
                    st.bt_avail = true;
                    st.bt_on = new_on;
                    st.last_radio_probe = Some(Instant::now());
                }
                (ok, m, !ok)
            }
            "wifi" => {
                let (ok, new_on, m) = toggle_radio(RadioKind::WiFi, "Wi-Fi");
                if ok {
                    let mut st = self.inner.lock();
                    st.wifi_avail = true;
                    st.wifi_on = new_on;
                    st.last_radio_probe = Some(Instant::now());
                }
                (ok, m, !ok)
            }
            "systemDark" => {
                let target_dark = is_system_apps_light_theme();
                if set_system_dark_mode(target_dark) {
                    (
                        true,
                        if target_dark {
                            "已切换至系统深色模式".to_string()
                        } else {
                            "已切换至系统浅色模式".to_string()
                        },
                        false,
                    )
                } else {
                    (false, "切换系统深浅色失败".to_string(), false)
                }
            }
            "cleanMemory" => {
                let freed_mb = clean_working_sets_mb();
                (true, format!("释放 {freed_mb} MB 内存"), false)
            }
            "lockScreen" => {
                unsafe {
                    let _ = LockWorkStation();
                }
                (true, "已锁定屏幕".to_string(), false)
            }
            "sleep" => {
                std::thread::spawn(|| {
                    std::thread::sleep(std::time::Duration::from_millis(150));
                    unsafe {
                        let _ = SetSuspendState(false, false, false);
                    }
                });
                (true, "正在进入睡眠...".to_string(), false)
            }
            "hibernate" => {
                if !is_hibernate_available() {
                    (
                        false,
                        "本机尚未开启 Windows 休眠功能".to_string(),
                        false,
                    )
                } else {
                    std::thread::spawn(|| {
                        std::thread::sleep(std::time::Duration::from_millis(150));
                        unsafe {
                            let _ = SetSuspendState(true, false, false);
                        }
                    });
                    (true, "正在进入休眠...".to_string(), false)
                }
            }
            "shutdown" => {
                let res = Command::new("shutdown.exe")
                    .args(["/s", "/t", "0"])
                    .creation_flags(CREATE_NO_WINDOW)
                    .spawn();
                if res.is_ok() {
                    (true, "正在关机...".to_string(), false)
                } else {
                    (false, "调用关机指令失败".to_string(), false)
                }
            }
            _ => (false, format!("未知快捷操作：{action}"), false),
        };

        self.inner.lock().last_message = Some(msg.clone());
        (ok, msg, self.get_state(force_radios))
    }
}

impl Drop for SystemControlService {
    fn drop(&mut self) {
        if self.inner.lock().keep_awake {
            unsafe {
                let _ = SetThreadExecutionState(ES_CONTINUOUS);
            }
        }
    }
}

fn with_endpoint_volume<R>(f: impl FnOnce(&IAudioEndpointVolume) -> Option<R>) -> Option<R> {
    unsafe {
        let hr = CoInitializeEx(None, COINIT_MULTITHREADED);
        let should_uninit = hr.is_ok();
        let res = (|| {
            let enumerator: IMMDeviceEnumerator =
                CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
            let device = enumerator
                .GetDefaultAudioEndpoint(eRender, eMultimedia)
                .ok()?;
            let vol: IAudioEndpointVolume = device.Activate(CLSCTX_ALL, None).ok()?;
            f(&vol)
        })();
        if should_uninit {
            CoUninitialize();
        }
        res
    }
}

fn get_audio_mute_and_volume() -> Option<(bool, i32)> {
    with_endpoint_volume(|vol| unsafe {
        let muted = vol.GetMute().ok()?.as_bool();
        let scalar = vol.GetMasterVolumeLevelScalar().ok()?;
        let pct = (scalar * 100.0).round().clamp(0.0, 100.0) as i32;
        Some((muted, pct))
    })
}

fn toggle_audio_mute() -> Option<bool> {
    with_endpoint_volume(|vol| unsafe {
        let cur = vol.GetMute().ok()?.as_bool();
        let next = !cur;
        vol.SetMute(next, &GUID::zeroed()).ok()?;
        Some(next)
    })
}

fn set_audio_volume(pct: i32) -> bool {
    with_endpoint_volume(|vol| unsafe {
        let scalar = (pct as f32 / 100.0).clamp(0.0, 1.0);
        vol.SetMasterVolumeLevelScalar(scalar, &GUID::zeroed())
            .ok()?;
        if pct > 0 {
            let _ = vol.SetMute(false, &GUID::zeroed());
        }
        Some(())
    })
    .is_some()
}

fn probe_radios(prev: (bool, bool, bool, bool)) -> (bool, bool, bool, bool) {
    let fallback_wifi = is_wifi_interface_up();
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let _ = std::thread::Builder::new()
        .name("m1-radio-probe".to_string())
        .spawn(move || {
            unsafe {
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            }
            let mut bt_avail = false;
            let mut bt_on = false;
            let mut wifi_avail = false;
            let mut wifi_on = fallback_wifi;
            let mut enumerated_ok = false;

            if let Ok(op) = Radio::GetRadiosAsync() {
                if let Ok(radios) = op.get() {
                    enumerated_ok = true;
                    let count = radios.Size().unwrap_or(0);
                    for i in 0..count {
                        if let Ok(r) = radios.GetAt(i) {
                            let kind = r.Kind().unwrap_or(RadioKind::Other);
                            let state = r.State().unwrap_or(RadioState::Unknown);
                            if kind == RadioKind::Bluetooth {
                                bt_avail = true;
                                if state == RadioState::On {
                                    bt_on = true;
                                }
                            } else if kind == RadioKind::WiFi {
                                wifi_avail = true;
                                if state == RadioState::On {
                                    wifi_on = true;
                                } else if !wifi_avail {
                                    wifi_on = fallback_wifi;
                                } else {
                                    wifi_on = false;
                                }
                            }
                        }
                    }
                }
            }
            if enumerated_ok {
                let _ = tx.send((bt_avail, bt_on, wifi_avail || fallback_wifi, wifi_on));
            } else {
                let _ = tx.send((prev.0, prev.1, prev.2, fallback_wifi));
            }
        });

    rx.recv_timeout(std::time::Duration::from_millis(1500))
        .unwrap_or(prev)
}

fn toggle_radio(kind: RadioKind, label: &str) -> (bool, bool, String) {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
    }
    let Ok(access_op) = Radio::RequestAccessAsync() else {
        return (false, false, format!("请求{label}控制权限失败"));
    };
    if access_op.get().unwrap_or(RadioAccessStatus::Unspecified) != RadioAccessStatus::Allowed {
        return (false, false, format!("系统拒绝了{label}开关访问权限"));
    }

    let Ok(list_op) = Radio::GetRadiosAsync() else {
        return (false, false, format!("获取{label}适配器失败"));
    };
    let Ok(radios) = list_op.get() else {
        return (false, false, format!("读取{label}适配器失败"));
    };

    let count = radios.Size().unwrap_or(0);
    let mut matched = Vec::new();
    let mut any_on = false;
    for i in 0..count {
        if let Ok(r) = radios.GetAt(i) {
            if r.Kind().unwrap_or(RadioKind::Other) == kind {
                if r.State().unwrap_or(RadioState::Unknown) == RadioState::On {
                    any_on = true;
                }
                matched.push(r);
            }
        }
    }
    if matched.is_empty() {
        return (false, false, format!("本机未检测到{label}硬件"));
    }

    let desired = if any_on {
        RadioState::Off
    } else {
        RadioState::On
    };
    let mut changed = false;
    for r in matched {
        if let Ok(op) = r.SetStateAsync(desired) {
            if op.get().unwrap_or(RadioAccessStatus::Unspecified) == RadioAccessStatus::Allowed {
                changed = true;
            }
        }
    }

    let now_on = desired == RadioState::On;
    if changed {
        (
            true,
            now_on,
            format!("{label}已{}", if now_on { "开启" } else { "关闭" }),
        )
    } else {
        (false, any_on, format!("切换{label}状态未生效"))
    }
}

fn set_system_dark_mode(dark: bool) -> bool {
    unsafe {
        let subkey: Vec<u16> =
            "Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize\0"
                .encode_utf16()
                .collect();
        let mut hkey = HKEY::default();
        if RegCreateKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey.as_ptr()),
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
        let val: u32 = if dark { 0 } else { 1 };
        let bytes = val.to_le_bytes();
        for name in ["AppsUseLightTheme\0", "SystemUsesLightTheme\0"] {
            let vn: Vec<u16> = name.encode_utf16().collect();
            if RegSetValueExW(hkey, PCWSTR(vn.as_ptr()), 0, REG_DWORD, Some(&bytes)).is_err() {
                let _ = RegCloseKey(hkey);
                return false;
            }
        }
        let _ = RegCloseKey(hkey);

        let topic: Vec<u16> = "ImmersiveColorSet\0".encode_utf16().collect();
        // 消息携带字符串指针，须同步广播，并限制无响应窗口的等待时间。
        let notified = SendMessageTimeoutW(
            HWND_BROADCAST,
            WM_SETTINGCHANGE,
            WPARAM(0),
            LPARAM(topic.as_ptr() as isize),
            SMTO_ABORTIFHUNG,
            1000,
            None,
        )
        .0 != 0;
        super::explorer_theme::after_switch(dark);
        notified
    }
}

fn is_hibernate_available() -> bool {
    let sys_drive = std::env::var("SystemDrive").unwrap_or_else(|_| "C:".to_string());
    Path::new(&format!("{sys_drive}\\hiberfil.sys")).exists()
}

fn clean_working_sets_mb() -> u64 {
    let before = avail_phys_bytes();
    let self_pid = std::process::id();
    unsafe {
        let mut pids = vec![0u32; 2048];
        let mut needed: u32 = 0;
        if EnumProcesses(
            pids.as_mut_ptr(),
            (pids.len() * std::mem::size_of::<u32>()) as u32,
            &mut needed,
        )
        .is_ok()
        {
            let count = (needed as usize / std::mem::size_of::<u32>()).min(pids.len());
            for &pid in &pids[..count] {
                if pid <= 4 || pid == self_pid {
                    continue;
                }
                if let Ok(h) = OpenProcess(
                    PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SET_QUOTA,
                    false,
                    pid,
                ) {
                    let _ = EmptyWorkingSet(h);
                    let _ = CloseHandle(h);
                }
            }
        }
    }
    let after = avail_phys_bytes();
    after.saturating_sub(before) / (1024 * 1024)
}

fn avail_phys_bytes() -> u64 {
    unsafe {
        let mut mem = MEMORYSTATUSEX {
            dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32,
            ..Default::default()
        };
        if GlobalMemoryStatusEx(&mut mem).is_ok() {
            mem.ullAvailPhys
        } else {
            0
        }
    }
}
