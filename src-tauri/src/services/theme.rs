use crate::models::{EffectiveTheme, ThemeMode};
use parking_lot::RwLock;
use windows::core::PCWSTR;
use windows::Win32::System::Registry::{
    RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ, REG_VALUE_TYPE,
};

pub struct ThemeService {
    selected: RwLock<ThemeMode>,
    effective: RwLock<EffectiveTheme>,
}

impl ThemeService {
    pub fn new(initial: ThemeMode) -> Self {
        let eff = resolve_effective(initial);
        Self {
            selected: RwLock::new(initial),
            effective: RwLock::new(eff),
        }
    }

    pub fn selected_mode(&self) -> ThemeMode {
        *self.selected.read()
    }

    pub fn effective_theme(&self) -> EffectiveTheme {
        *self.effective.read()
    }

    /// Applies mode and returns `Some(new_effective)` if effective theme changed (or always returns current).
    pub fn apply_theme(&self, mode: ThemeMode) -> (EffectiveTheme, bool) {
        *self.selected.write() = mode;
        let next = resolve_effective(mode);
        let mut guard = self.effective.write();
        let changed = *guard != next;
        *guard = next;
        (next, changed)
    }

    /// Called on `WM_SETTINGCHANGE` (`ImmersiveColorSet`). Returns `Some(new_effective)` if changed.
    pub fn refresh_from_system(&self) -> Option<EffectiveTheme> {
        let mode = *self.selected.read();
        if mode != ThemeMode::System {
            return None;
        }
        let next = detect_system_theme();
        let mut guard = self.effective.write();
        if *guard != next {
            *guard = next;
            Some(next)
        } else {
            None
        }
    }
}

pub fn resolve_effective(mode: ThemeMode) -> EffectiveTheme {
    match mode {
        ThemeMode::Dark => EffectiveTheme::Dark,
        ThemeMode::Light => EffectiveTheme::Light,
        ThemeMode::System => detect_system_theme(),
    }
}

pub fn detect_system_theme() -> EffectiveTheme {
    if is_system_apps_light_theme() {
        EffectiveTheme::Light
    } else {
        EffectiveTheme::Dark
    }
}

pub fn is_system_apps_light_theme() -> bool {
    unsafe {
        let subkey: Vec<u16> =
            "Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize\0"
                .encode_utf16()
                .collect();
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(
            HKEY_CURRENT_USER,
            PCWSTR(subkey.as_ptr()),
            0,
            KEY_READ,
            &mut hkey,
        )
        .is_err()
        {
            return false;
        }
        let val_name: Vec<u16> = "AppsUseLightTheme\0".encode_utf16().collect();
        let mut dword: u32 = 0;
        let mut size = std::mem::size_of::<u32>() as u32;
        let mut ty = REG_VALUE_TYPE::default();
        let ok = RegQueryValueExW(
            hkey,
            PCWSTR(val_name.as_ptr()),
            None,
            Some(&mut ty),
            Some(&mut dword as *mut _ as *mut u8),
            Some(&mut size),
        )
        .is_ok();
        let _ = RegCloseKey(hkey);
        ok && dword != 0
    }
}
