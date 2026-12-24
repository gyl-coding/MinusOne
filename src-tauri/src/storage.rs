use crate::models::{AppSettings, PinMode};
use serde::{de::DeserializeOwned, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use windows::Win32::Foundation::ERROR_INSUFFICIENT_BUFFER;
use windows::Win32::Storage::Packaging::Appx::GetCurrentPackageFullName;

#[derive(Clone)]
pub struct StorageService {
    exe_dir: PathBuf,
    data_dir: PathBuf,
    is_msix: bool,
    is_portable: bool,
}

impl StorageService {
    pub fn new() -> Self {
        let exe_dir = std::env::current_exe()
            .ok()
            .and_then(|p| p.parent().map(|d| d.to_path_buf()))
            .unwrap_or_else(|| PathBuf::from("."));

        let is_msix = detect_is_msix_packaged();
        let install_data_dir = exe_dir.join("Data");

        let (data_dir, is_portable) = if is_msix {
            let fallback = local_appdata_minusone().unwrap_or_else(|| install_data_dir.clone());
            let _ = fs::create_dir_all(&fallback);
            (fallback, false)
        } else if can_write_directory(&install_data_dir) {
            (install_data_dir, true)
        } else {
            let fallback = local_appdata_minusone().unwrap_or_else(|| install_data_dir.clone());
            let _ = fs::create_dir_all(&fallback);
            (fallback, false)
        };

        Self {
            exe_dir,
            data_dir,
            is_msix,
            is_portable,
        }
    }

    pub fn exe_directory(&self) -> &Path {
        &self.exe_dir
    }

    pub fn data_directory(&self) -> &Path {
        &self.data_dir
    }

    pub fn is_msix(&self) -> bool {
        self.is_msix
    }

    pub fn is_portable(&self) -> bool {
        self.is_portable
    }

    pub fn load_json<T: DeserializeOwned>(&self, file_name: &str) -> Option<T> {
        let path = self.data_dir.join(file_name);
        let text = fs::read_to_string(path).ok()?;
        serde_json::from_str(&text).ok()
    }

    pub fn save_json<T: Serialize>(&self, file_name: &str, value: &T) -> bool {
        let path = self.data_dir.join(file_name);
        atomic_write_json(&path, value)
    }

    pub fn scoped_dir(&self, is_plugin: bool, scope_id: &str) -> PathBuf {
        let cat = if is_plugin { "Plugins" } else { "Widgets" };
        let dir = self
            .data_dir
            .join(cat)
            .join(sanitize_segment(scope_id));
        let _ = fs::create_dir_all(&dir);
        dir
    }

    pub fn scoped_cache_dir(&self, is_plugin: bool, scope_id: &str) -> PathBuf {
        let dir = self.scoped_dir(is_plugin, scope_id).join("cache");
        let _ = fs::create_dir_all(&dir);
        dir
    }

    pub fn get_plugin_cache_directory(&self, plugin_id: &str) -> PathBuf {
        self.scoped_cache_dir(true, plugin_id)
    }

    pub fn load_scoped_config(&self, is_plugin: bool, scope_id: &str) -> Option<Value> {
        let path = self.scoped_dir(is_plugin, scope_id).join("config.json");
        let text = fs::read_to_string(path).ok()?;
        serde_json::from_str(&text).ok()
    }

    pub fn save_scoped_config(&self, is_plugin: bool, scope_id: &str, value: &Value) -> bool {
        let path = self.scoped_dir(is_plugin, scope_id).join("config.json");
        atomic_write_json(&path, value)
    }

    // 只更新声明的布尔字段。文件损坏或原字段类型不符时保留原文件。
    pub fn save_plugin_switch(&self, id: &str, key: &str, value: bool) -> bool {
        let path = self.scoped_dir(true, id).join("config.json");
        let mut cfg = match fs::read_to_string(&path) {
            Ok(text) => match serde_json::from_str::<Value>(&text) {
                Ok(data) if data.is_object() => data,
                _ => return false,
            },
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => serde_json::json!({}),
            Err(_) => return false,
        };
        if cfg.get(key).is_some_and(|old| !old.is_boolean()) {
            return false;
        }
        cfg[key] = Value::Bool(value);
        atomic_write_json(&path, &cfg)
    }

    pub fn load_all_scoped_configs(&self, is_plugin: bool) -> HashMap<String, Value> {
        let mut map = HashMap::new();
        let root = self
            .data_dir
            .join(if is_plugin { "Plugins" } else { "Widgets" });
        let Ok(entries) = fs::read_dir(root) else {
            return map;
        };
        for entry in entries.flatten() {
            if entry.file_type().map(|t| t.is_dir()).unwrap_or(false) {
                let name = entry.file_name().to_string_lossy().to_string();
                let cfg_path = entry.path().join("config.json");
                if let Ok(text) = fs::read_to_string(cfg_path) {
                    if let Ok(val) = serde_json::from_str::<Value>(&text) {
                        map.insert(name, val);
                    }
                }
            }
        }
        map
    }

    pub fn read_scoped_cache(&self, is_plugin: bool, scope_id: &str, key: &str) -> Option<String> {
        let path = self
            .scoped_cache_dir(is_plugin, scope_id)
            .join(sanitize_segment(key));
        fs::read_to_string(path).ok()
    }

    pub fn write_scoped_cache(
        &self,
        is_plugin: bool,
        scope_id: &str,
        key: &str,
        content: &str,
    ) -> bool {
        let path = self
            .scoped_cache_dir(is_plugin, scope_id)
            .join(sanitize_segment(key));
        atomic_write_bytes(&path, content.as_bytes())
    }

    pub fn load_and_migrate_settings(&self, is_pro: bool) -> AppSettings {
        let mut s: AppSettings = self
            .load_json("settings.json")
            .unwrap_or_else(|| AppSettings::defaults_for_edition(is_pro));

        if s.config_version < 8 && s.widgets.is_empty() {
            s.widgets = AppSettings::default_widgets();
        }

        let mut dirty = false;

        if s.config_version < 8 {
            // 旧布局保留为桌面布局，侧滑由反序列化默认值初始化。
            dirty = true;
        }
        if s.config_version < 1 {
            s.transparent_background = true;
            s.config_version = 1;
            dirty = true;
        }
        if s.config_version < 2 {
            s.desktop_always_visible = s.pin_mode != PinMode::Floating;
            s.right_edge_float_enabled = true;
            s.config_version = 2;
            dirty = true;
        }
        if s.config_version < 3 {
            s.update_check_interval_hours = 1;
            s.config_version = 3;
            dirty = true;
        }
        if s.config_version < 4 {
            if s.widget_transparency == 0 && s.widget_transparent {
                s.widget_transparency = 50;
            }
            s.widget_transparency = s.widget_transparency.clamp(0, 100);
            s.widget_transparent = s.widget_transparency > 0;
            s.config_version = 4;
            dirty = true;
        }
        if s.config_version < 5 {
            s.notifications_enabled = true;
            if s.notification_position.trim().is_empty() {
                s.notification_position = "TopRight".to_string();
            }
            if s.notification_duration_seconds < 0 || s.notification_duration_seconds > 31 {
                s.notification_duration_seconds = 5;
            }
            s.notification_show_details = true;

            for w in &s.widgets {
                if w.type_id == "notes" || w.type_id == "plugin.notes" {
                    if let Some(note_text) = w.config.get("text") {
                        if !note_text.trim().is_empty()
                            && self.load_scoped_config(true, "plugin.notes").is_none()
                        {
                            let _ = self.save_scoped_config(
                                true,
                                "plugin.notes",
                                &serde_json::json!({ "text": note_text }),
                            );
                        }
                    }
                } else if w.type_id == "plugin.reminders" {
                    if let Some(rem_json) = w.config.get("items") {
                        if !rem_json.trim().is_empty()
                            && self
                                .load_scoped_config(true, "plugin.reminders")
                                .is_none()
                        {
                            if let Ok(parsed) = serde_json::from_str::<Value>(rem_json) {
                                let _ = self.save_scoped_config(
                                    true,
                                    "plugin.reminders",
                                    &serde_json::json!({ "items": parsed }),
                                );
                            }
                        }
                    }
                }
            }
            s.config_version = 5;
            dirty = true;
        }
        if s.config_version < 6 {
            if s.widget_transparency == 0 && !s.widget_transparent {
                s.widget_transparency = 10;
                s.widget_transparent = true;
            }
            s.config_version = 6;
            dirty = true;
        }
        if s.config_version < 7 {
            // 统一以 v1.0.1 内置 17 款作为基线，此后新增插件会在首次打开时一次性通知
            if s.known_plugin_ids.is_none() {
                s.known_plugin_ids = Some(
                    crate::models::LEGACY_BUILTIN_PLUGIN_IDS
                        .iter()
                        .map(|x| x.to_string())
                        .collect(),
                );
            }
            s.config_version = 7;
            dirty = true;
        }

        if !(2..=5).contains(&s.notification_max_stack_groups) {
            s.notification_max_stack_groups = 2;
            dirty = true;
        }
        if !(0..=31).contains(&s.notification_duration_seconds) {
            s.notification_duration_seconds = 5;
            dirty = true;
        }
        if !s.notification_expand_mode.eq_ignore_ascii_case("multi")
            && !s.notification_expand_mode.eq_ignore_ascii_case("single")
        {
            s.notification_expand_mode = "single".to_string();
            dirty = true;
        }
        if s.edit_trigger_mode.eq_ignore_ascii_case("button") {
            if s.edit_trigger_mode != "button" {
                s.edit_trigger_mode = "button".to_string();
                dirty = true;
            }
        } else if s.edit_trigger_mode != "longPress" {
            s.edit_trigger_mode = "longPress".to_string();
            dirty = true;
        }
        if s.widget_resize_mode.eq_ignore_ascii_case("toggle") {
            if s.widget_resize_mode != "toggle" {
                s.widget_resize_mode = "toggle".to_string();
                dirty = true;
            }
        } else if s.widget_resize_mode != "drag" {
            s.widget_resize_mode = "drag".to_string();
            dirty = true;
        }
        let norm_lang = crate::i18n::normalize_language(&s.language);
        if s.language != norm_lang {
            s.language = norm_lang.to_string();
            dirty = true;
        }
        if s.settings_open_mode.eq_ignore_ascii_case("panel") {
            if s.settings_open_mode != "panel" {
                s.settings_open_mode = "panel".to_string();
                dirty = true;
            }
        } else if s.settings_open_mode != "window" {
            s.settings_open_mode = "window".to_string();
            dirty = true;
        }

        s.config_version = s.config_version.max(8);

        // 将旧版内置组件 typeId 与独立配置文件自动迁移为统一插件格式，保障老用户零数据丢失
        for w in &mut s.widgets {
            if let Some(new_id) = normalize_legacy_widget_type_id(&w.type_id) {
                w.type_id = new_id.to_string();
                dirty = true;
            }
        }
        for (legacy_key, plugin_id) in [
            ("clock", "plugin.clock"),
            ("weather", "plugin.weather"),
            ("sysmon", "plugin.sysmon"),
            ("calendar", "plugin.calendar"),
            ("battery", "plugin.battery"),
            ("focus", "plugin.focus"),
            ("notes", "plugin.notes"),
        ] {
            if self.load_scoped_config(true, plugin_id).is_none() {
                if let Some(old_cfg) = self.load_scoped_config(false, legacy_key) {
                    let _ = self.save_scoped_config(true, plugin_id, &old_cfg);
                }
            }
        }

        if dirty {
            self.save_json("settings.json", &s);
        }

        s
    }
}

fn normalize_legacy_widget_type_id(type_id: &str) -> Option<&'static str> {
    match type_id {
        "clock" => Some("plugin.clock"),
        "weather" => Some("plugin.weather"),
        "sysmon" => Some("plugin.sysmon"),
        "calendar" => Some("plugin.calendar"),
        "battery" => Some("plugin.battery"),
        "focus" => Some("plugin.focus"),
        "notes" => Some("plugin.notes"),
        _ => None,
    }
}

pub fn sanitize_segment(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return "unknown".to_string();
    }
    let invalid = ['<', '>', ':', '"', '/', '\\', '|', '?', '*'];
    let mapped: String = trimmed
        .chars()
        .map(|c| {
            if c.is_control() || invalid.contains(&c) {
                '_'
            } else {
                c
            }
        })
        .collect();
    let stripped = mapped.trim_matches('.');
    if stripped.trim().is_empty() {
        "unknown".to_string()
    } else {
        stripped.to_string()
    }
}

pub fn atomic_write_json<T: Serialize>(path: &Path, value: &T) -> bool {
    let Ok(bytes) = serde_json::to_vec_pretty(value) else {
        return false;
    };
    atomic_write_bytes(path, &bytes)
}

// 同目录创建可保证最终重命名不跨卷。独占创建也可避开上次异常退出的残留文件。
pub(crate) fn create_temp_file(path: &Path) -> std::io::Result<(PathBuf, fs::File)> {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(0);
    loop {
        let seq = NEXT.fetch_add(1, Ordering::Relaxed);
        let tmp = path.with_file_name(format!(".minusone-{}-{seq}.tmp", std::process::id()));
        if tmp == path {
            continue;
        }
        match fs::OpenOptions::new().write(true).create_new(true).open(&tmp) {
            Ok(file) => return Ok((tmp, file)),
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(err) => return Err(err),
        }
    }
}

pub fn atomic_write_bytes(path: &Path, bytes: &[u8]) -> bool {
    if let Some(parent) = path.parent() {
        if let Err(e) = fs::create_dir_all(parent) {
            crate::log::error(format!("创建存储目录失败：{} | {e}", parent.display()));
            return false;
        }
    }
    use std::io::Write;
    // 每次写入独占一个同目录临时文件，失败时绝不删除原文件。
    let result = create_temp_file(path).and_then(|(tmp, mut file)| {
        let written = file.write_all(bytes).and_then(|_| file.flush());
        drop(file);
        let result = written.and_then(|_| fs::rename(&tmp, path));
        if result.is_err() {
            let _ = fs::remove_file(&tmp);
        }
        result
    });
    if let Err(e) = result {
        crate::log::error(format!("保存配置失败：{} | {e}", path.display()));
        return false;
    }
    true
}

pub fn detect_is_msix_packaged() -> bool {
    unsafe {
        let mut len: u32 = 0;
        let err = GetCurrentPackageFullName(&mut len, windows::core::PWSTR::null());
        err == ERROR_INSUFFICIENT_BUFFER && len > 0
    }
}

fn can_write_directory(dir: &Path) -> bool {
    if fs::create_dir_all(dir).is_err() {
        return false;
    }
    let test_file = dir.join(format!(".write_test_{}.tmp", std::process::id()));
    if fs::write(&test_file, b"ok").is_err() {
        return false;
    }
    let _ = fs::remove_file(&test_file);
    true
}

fn local_appdata_minusone() -> Option<PathBuf> {
    std::env::var("LOCALAPPDATA")
        .ok()
        .map(|p| PathBuf::from(p).join("MinusOne"))
}

#[cfg(test)]
mod write_tests {
    use super::*;

    #[test]
    fn concurrent_writes_leave_one_complete_file() {
        let dir = std::env::temp_dir().join(format!("m1-storage-{}-{}", std::process::id(), chrono::Utc::now().timestamp_micros()));
        fs::create_dir(&dir).unwrap();
        let path = dir.join("sample.json");
        std::thread::scope(|scope| {
            for i in 1..=8 {
                let dest = &path;
                scope.spawn(move || assert!(atomic_write_bytes(dest, &[i; 8192])));
            }
        });
        let data = fs::read(&path).unwrap();
        assert_eq!(data, vec![data[0]; 8192]);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
        fs::remove_file(path).unwrap();
        fs::remove_dir(dir).unwrap();
    }
}
#[cfg(test)]
mod plugin_switch_tests {
    use super::*;

    #[test]
    fn switch_preserves_other_fields_and_rejects_invalid_config() {
        let root = std::env::temp_dir().join(format!("minus-one-switch-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let store = StorageService {
            exe_dir: root.clone(),
            data_dir: root.clone(),
            is_msix: false,
            is_portable: true,
        };
        let id = "plugin.clock";
        assert!(store.save_plugin_switch(id, "showSeconds", true));
        let data = serde_json::json!({"cities":["Asia/Tokyo"],"showSeconds":true});
        assert!(store.save_scoped_config(true, id, &data));
        assert!(store.save_plugin_switch(id, "showSeconds", false));
        assert!(!store.save_plugin_switch(id, "cities", false));
        let saved = store.load_scoped_config(true, id).unwrap();
        assert_eq!(saved["cities"], data["cities"]);
        assert_eq!(saved["showSeconds"], false);
        let file = store.scoped_dir(true, id).join("config.json");
        fs::write(&file, "{").unwrap();
        assert!(!store.save_plugin_switch(id, "showSeconds", true));
        assert_eq!(fs::read_to_string(file).unwrap(), "{");
        fs::remove_dir_all(root).unwrap();
    }
}
