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

        let store = Self {
            exe_dir,
            data_dir,
            is_msix,
            is_portable,
        };
        store.migrate_configs();
        store
    }

    // 可写安装目录与开发目录都使用程序旁的 Config，商店版使用当前用户数据目录。
    fn config_dir(&self) -> PathBuf {
        let root = if self.is_portable { &self.exe_dir } else { &self.data_dir };
        root.join("Config")
    }

    // 可携带的配置与本机统计分开。迁移失败时原文件仍是唯一的读写位置。
    fn json_target(&self, name: &str) -> PathBuf {
        match name {
            "settings.json" | "license.json" => self.config_dir().join(name),
            "weather-cache.json" => self.get_plugin_cache_directory("plugin.weather").join(name),
            crate::services::app_usage::FILE => self.scoped_dir(true, crate::services::app_usage::ID).join(name),
            _ => self.data_dir.join(name),
        }
    }

    pub(crate) fn json_path(&self, name: &str) -> PathBuf {
        let target = self.json_target(name);
        let old = self.data_dir.join(name);
        if target != old && matches!(target.try_exists(), Ok(false)) && old.is_file() {
            return old;
        }
        target
    }

    // 不允许插件读写宿主设置和授权，也不把剪贴板历史下发给插件。
    fn local_scope(id: &str) -> bool {
        matches!(sanitize_segment(id).to_ascii_lowercase().as_str(), "settings" | "license")
            || id.eq_ignore_ascii_case(crate::services::clipboard::SCOPE_ID)
    }

    fn move_if_absent(old: &Path, target: &Path) {
        if !old.is_file() || !matches!(target.try_exists(), Ok(false)) { return; }
        if let Some(parent) = target.parent() {
            if fs::create_dir_all(parent).and_then(|_| fs::rename(old, target)).is_err() {
                crate::log::warn("数据暂未迁移，继续使用原位置");
            }
        }
    }

    fn legacy_config_path(&self, plugin: bool, id: &str) -> PathBuf {
        self.data_dir.join(if plugin { "Plugins" } else { "Widgets" })
            .join(sanitize_segment(id)).join("config.json")
    }

    pub(crate) fn clipboard_history_path(&self) -> PathBuf {
        let old = self.legacy_config_path(true, crate::services::clipboard::SCOPE_ID);
        let history = old.with_file_name("history.json");
        if matches!(history.try_exists(), Ok(false)) && old.is_file() { return old; }
        history
    }

    fn config_path(&self, plugin: bool, id: &str) -> PathBuf {
        let old = self.legacy_config_path(plugin, id);
        if !plugin || Self::local_scope(id) {
            return old;
        }
        let target = self.config_dir().join(format!("{}.json", sanitize_segment(id)));
        if matches!(target.try_exists(), Ok(false)) && old.is_file() {
            return old;
        }
        target
    }

    fn migrate_configs(&self) {
        let root = self.config_dir();
        for name in ["settings.json", "license.json", crate::services::app_usage::FILE] {
            Self::move_if_absent(&self.data_dir.join(name), &self.json_target(name));
        }
        let history = self.legacy_config_path(true, crate::services::clipboard::SCOPE_ID);
        Self::move_if_absent(&history, &history.with_file_name("history.json"));

        let Ok(entries) = fs::read_dir(self.data_dir.join("Plugins")) else { return };
        for entry in entries.flatten() {
            if !entry.file_type().is_ok_and(|t| t.is_dir()) { continue; }
            let id = entry.file_name().to_string_lossy().into_owned();
            if sanitize_segment(&id) != id { continue; }
            let dir = entry.path();
            if !Self::local_scope(&id) {
                Self::move_if_absent(&dir.join("config.json"), &root.join(format!("{id}.json")));
            }
            // 只移除已知插件的空目录，不递归，不触碰任何缓存文件。
            if id.starts_with("plugin.") {
                let _ = fs::remove_dir(dir.join("cache"));
                let _ = fs::remove_dir(dir);
            }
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
        let path = self.json_path(file_name);
        let text = fs::read_to_string(path).ok()?;
        serde_json::from_str(&text).ok()
    }

    pub fn save_json<T: Serialize>(&self, file_name: &str, value: &T) -> bool {
        let path = self.json_path(file_name);
        atomic_write_json(&path, value)
    }

    pub fn scoped_dir(&self, is_plugin: bool, scope_id: &str) -> PathBuf {
        self.data_dir.join(if is_plugin { "Plugins" } else { "Widgets" }).join(sanitize_segment(scope_id))
    }

    fn scoped_cache_dir(&self, is_plugin: bool, scope_id: &str) -> PathBuf {
        let id = if is_plugin || scope_id.starts_with("plugin.") {
            scope_id.to_owned()
        } else {
            format!("plugin.{}", sanitize_segment(scope_id))
        };
        self.scoped_dir(true, &id).join("cache")
    }

    pub(crate) fn legacy_cache_file(&self, widget: &str, key: &str) -> PathBuf {
        self.scoped_dir(false, widget).join("cache").join(sanitize_segment(key))
    }

    pub fn get_plugin_cache_directory(&self, plugin_id: &str) -> PathBuf {
        self.scoped_cache_dir(true, plugin_id)
    }

    pub fn load_scoped_config(&self, is_plugin: bool, scope_id: &str) -> Option<Value> {
        if is_plugin && Self::local_scope(scope_id) { return None; }
        let path = self.config_path(is_plugin, scope_id);
        let text = fs::read_to_string(path).ok()?;
        serde_json::from_str(&text).ok()
    }

    pub fn save_scoped_config(&self, is_plugin: bool, scope_id: &str, value: &Value) -> bool {
        let id = if is_plugin { scope_id } else {
            let Some(id) = normalize_legacy_widget_type_id(scope_id) else { return false };
            id
        };
        if Self::local_scope(id) { return false; }
        atomic_write_json(&self.config_path(true, id), value)
    }

    // 调用者持有插件写锁。只在完整读取并验证成功后替换原文件。
    pub fn update_plugin_config(&self, id: &str, legacy: Option<&str>, update: impl FnOnce(&mut Value) -> bool) -> Option<Value> {
        if Self::local_scope(id) { return None; }
        let path = self.config_path(true, id);
        let mut cfg = match fs::read_to_string(&path) {
            Ok(text) => serde_json::from_str::<Value>(&text).ok()?,
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                // 仅首次写入时继承旧组件的全部数据，旧文件保留不变。
                if let Some(scope) = legacy {
                    let old = self.legacy_config_path(false, scope);
                    if old.try_exists().ok()? {
                        serde_json::from_str(&fs::read_to_string(old).ok()?).ok()?
                    } else { serde_json::json!({}) }
                } else { serde_json::json!({}) }
            },
            Err(_) => return None,
        };
        if !cfg.is_object() || !update(&mut cfg) || !atomic_write_json(&path, &cfg) { return None; }
        Some(cfg)
    }

    pub fn load_all_scoped_configs(&self, is_plugin: bool) -> HashMap<String, Value> {
        let mut map = HashMap::new();
        let old = self.data_dir.join(if is_plugin { "Plugins" } else { "Widgets" });
        if let Ok(entries) = fs::read_dir(old) {
            for entry in entries.flatten() {
                if !entry.file_type().is_ok_and(|t| t.is_dir()) { continue; }
                let id = entry.file_name().to_string_lossy().into_owned();
                if is_plugin && Self::local_scope(&id) { continue; }
                if entry.path().join("config.json").is_file() {
                    if let Some(value) = self.load_scoped_config(is_plugin, &id) {
                        map.insert(id, value);
                    }
                }
            }
        }
        if is_plugin {
            if let Ok(entries) = fs::read_dir(self.config_dir()) {
                for entry in entries.flatten() {
                    let path = entry.path();
                    if !entry.file_type().is_ok_and(|t| t.is_file()) || path.extension().is_none_or(|s| s != "json") { continue; }
                    let Some(id) = path.file_stem().and_then(|s| s.to_str()) else { continue };
                    if Self::local_scope(id) || sanitize_segment(id) != id { continue; }
                    if let Some(value) = self.load_scoped_config(true, id) {
                        map.insert(id.to_string(), value);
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
        fs::read_to_string(path).ok().or_else(|| {
            let widget = scope_id.strip_prefix("plugin.").unwrap_or(scope_id);
            normalize_legacy_widget_type_id(widget)?;
            fs::read_to_string(self.legacy_cache_file(widget, key)).ok()
        })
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

    // 仅迁移已知旧组件。陌生目录、链接及未核实的数据留在原处。
    fn migrate_legacy_widgets(&self) {
        let widgets = self.data_dir.join("Widgets");
        let plugins = self.data_dir.join("Plugins");
        if !plain_directory_or_missing(&plugins) { return; }
        if plain_directory_or_missing(&widgets) {
            for &(widget, id) in LEGACY_WIDGETS {
                let dir = widgets.join(widget);
                if !dir.is_dir() || !plain_directory_or_missing(&dir) { continue; }
                let old = dir.join("config.json");
                let target = self.config_dir().join(format!("{id}.json"));
                if plain_directory_or_missing(&self.config_dir()) && self.config_path(true, id) == target {
                    migrate_verified(&old, &target, true);
                }
                let cache = dir.join("cache");
                let dest = self.get_plugin_cache_directory(id);
                if plain_directory_or_missing(&cache) && plain_directory_or_missing(&plugins.join(id))
                    && plain_directory_or_missing(&dest)
                {
                    if let Ok(entries) = fs::read_dir(&cache) {
                        for entry in entries.flatten() {
                            migrate_verified(&entry.path(), &dest.join(entry.file_name()), false);
                        }
                    }
                    let _ = fs::remove_dir(cache);
                }
                let _ = fs::remove_dir(dir);
            }
            let _ = fs::remove_dir(&widgets);
        }

        // 根目录天气缓存更早，不能覆盖新缓存；有差异的副本仍可用作读取回退。
        let weather = plugins.join("plugin.weather");
        let old = self.data_dir.join("weather-cache.json");
        if !old.is_file() || !plain_directory_or_missing(&weather)
            || !plain_directory_or_missing(&weather.join("cache")) { return; }
        let primary = self.json_target("weather-cache.json");
        if !migrate_verified(&old, &primary, false) && primary.is_file()
            && plain_directory_or_missing(&weather.join("legacy"))
        {
            migrate_verified(&old, &weather.join("legacy/weather-cache.json"), false);
        }
    }

    pub fn load_and_migrate_settings(&self, is_pro: bool) -> AppSettings {
        let mut s: AppSettings = self
            .load_json("settings.json")
            .unwrap_or_else(|| AppSettings::defaults_for_edition(is_pro));

        if s.config_version < 8 && s.widgets.is_empty() {
            s.widgets = AppSettings::default_widgets();
        }

        // 首次启动也写入默认布局，复制目录时无需先修改设置。
        let mut dirty = matches!(self.json_path("settings.json").try_exists(), Ok(false));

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
        self.migrate_legacy_widgets();

        if dirty {
            self.save_json("settings.json", &s);
        }

        s
    }
}

// 迁移期间不跟随 Windows 目录联接或符号链接。
fn plain_directory_or_missing(path: &Path) -> bool {
    use std::os::windows::fs::MetadataExt;
    use windows::Win32::Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT;
    match fs::symlink_metadata(path) {
        Ok(meta) => meta.is_dir() && meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT.0 == 0,
        Err(e) => e.kind() == std::io::ErrorKind::NotFound,
    }
}

// 先同步临时文件，再用不覆盖目标的重命名发布。源和目标重新读取一致后才删除源文件。
fn migrate_verified(source: &Path, target: &Path, config: bool) -> bool {
    use std::io::Write;
    use std::os::windows::ffi::OsStrExt;
    use windows::{core::PCWSTR, Win32::Storage::FileSystem::MoveFileW};

    let regular = |p: &Path| fs::symlink_metadata(p).is_ok_and(|m| m.is_file());
    if !regular(source) { return false; }
    let Ok(bytes) = fs::read(source) else { return false };
    if config && !serde_json::from_slice::<Value>(&bytes).is_ok_and(|v| v.is_object()) {
        return false;
    }
    if matches!(target.try_exists(), Ok(false)) {
        let Some(parent) = target.parent() else { return false };
        if fs::create_dir_all(parent).is_err() { return false; }
        let Ok((tmp, mut file)) = create_temp_file(target) else { return false };
        let written = file.write_all(&bytes).and_then(|_| file.sync_all());
        drop(file);
        let wide = |p: &Path| p.as_os_str().encode_wide().chain(Some(0)).collect::<Vec<u16>>();
        let from = wide(&tmp);
        let to = wide(target);
        if written.is_err() || unsafe { MoveFileW(PCWSTR(from.as_ptr()), PCWSTR(to.as_ptr())) }.is_err() {
            let _ = fs::remove_file(tmp);
            return false;
        }
    }
    regular(target) && fs::read(target).is_ok_and(|v| v == bytes)
        && fs::read(source).is_ok_and(|v| v == bytes) && fs::remove_file(source).is_ok()
}

const LEGACY_WIDGETS: &[(&str, &str)] = &[
    ("clock", "plugin.clock"),
    ("weather", "plugin.weather"),
    ("sysmon", "plugin.sysmon"),
    ("calendar", "plugin.calendar"),
    ("battery", "plugin.battery"),
    ("focus", "plugin.focus"),
    ("notes", "plugin.notes"),
];

fn normalize_legacy_widget_type_id(type_id: &str) -> Option<&'static str> {
    LEGACY_WIDGETS.iter().find_map(|&(widget, plugin)| (type_id == widget).then_some(plugin))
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
    fn upgrade_widgets_preserves_cache_and_routes_legacy_writes() {
        let root = std::env::temp_dir().join(format!("m1-cache-{}", chrono::Utc::now().timestamp_micros()));
        let store = StorageService { exe_dir: root.clone(), data_dir: root.join("Data"), is_msix: false, is_portable: true };
        let calendar = store.legacy_cache_file("calendar", "ics_a.ics");
        let weather = store.legacy_cache_file("weather", "weather-cache.json");
        let older = store.data_dir.join("weather-cache.json");
        let widgets = store.data_dir.join("Widgets");
        fs::create_dir_all(widgets.join("sysmon/cache")).unwrap();
        fs::create_dir_all(widgets.join("battery")).unwrap();
        assert!(atomic_write_bytes(&calendar, b"BEGIN:VCALENDAR\r\nEND:VCALENDAR"));
        assert!(atomic_write_bytes(&weather, b"current"));
        assert!(atomic_write_bytes(&older, b"older"));
        assert!(atomic_write_bytes(&store.legacy_config_path(false, "notes"), br#"{"notes":["a","b"]}"#));
        store.load_and_migrate_settings(true);
        store.load_and_migrate_settings(true);
        assert!(!widgets.exists() && !older.exists());
        assert_eq!(store.load_scoped_config(true, "plugin.notes").unwrap()["notes"][1], "b");
        assert_eq!(store.read_scoped_cache(true, "plugin.calendar", "ics_a.ics").unwrap(), "BEGIN:VCALENDAR\r\nEND:VCALENDAR");
        assert_eq!(store.read_scoped_cache(false, "weather", "weather-cache.json").unwrap(), "current");
        assert_eq!(fs::read(store.data_dir.join("Plugins/plugin.weather/legacy/weather-cache.json")).unwrap(), b"older");
        assert!(store.write_scoped_cache(false, "calendar", "ics_b.ics", "new"));
        assert_eq!(store.read_scoped_cache(true, "plugin.calendar", "ics_b.ics").unwrap(), "new");
        assert!(store.save_scoped_config(false, "focus", &serde_json::json!({"minutes":15})));
        assert_eq!(store.load_scoped_config(true, "plugin.focus").unwrap()["minutes"], 15);
        assert!(!widgets.exists());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn upgrade_retains_unverified_files_and_retries_blocked_cache() {
        let root = std::env::temp_dir().join(format!("m1-blocked-{}", chrono::Utc::now().timestamp_micros()));
        let store = StorageService { exe_dir: root.clone(), data_dir: root.join("Data"), is_msix: false, is_portable: true };
        let old = store.legacy_cache_file("calendar", "a.ics");
        let blocked = store.get_plugin_cache_directory("plugin.calendar");
        let unknown = store.scoped_dir(false, "calendar").join("unknown.dat");
        assert!(atomic_write_bytes(&old, b"old"));
        assert!(atomic_write_bytes(&blocked, b"block"));
        assert!(atomic_write_bytes(&unknown, b"other"));
        store.load_and_migrate_settings(false);
        assert_eq!(store.read_scoped_cache(true, "plugin.calendar", "a.ics").unwrap(), "old");
        assert_eq!(fs::read(&blocked).unwrap(), b"block");
        fs::remove_file(&blocked).unwrap();
        assert!(store.write_scoped_cache(true, "plugin.calendar", "a.ics", "new"));
        store.load_and_migrate_settings(false);
        assert_eq!(fs::read(&old).unwrap(), b"old");
        assert_eq!(fs::read(blocked.join("a.ics")).unwrap(), b"new");
        assert!(store.write_scoped_cache(true, "plugin.calendar", "a.ics", "old"));
        store.load_and_migrate_settings(false);
        assert!(!old.exists());
        assert_eq!(fs::read(unknown).unwrap(), b"other");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn only_verified_legacy_widgets_are_removed() {
        let root = std::env::temp_dir().join(format!("m1-legacy-{}", chrono::Utc::now().timestamp_micros()));
        let store = StorageService { exe_dir: root.clone(), data_dir: root.join("Data"), is_msix: false, is_portable: true };
        let original = serde_json::json!({"list":[1,2],"custom":{"keep":true}});
        for id in ["notes", "focus", "clock"] {
            assert!(atomic_write_json(&store.legacy_config_path(false, id), &original));
        }
        assert!(store.save_scoped_config(true, "plugin.notes", &serde_json::json!({"list":[1]})));
        fs::write(store.config_dir().join("plugin.clock.json"), b"{").unwrap();
        store.load_and_migrate_settings(true);
        assert!(!store.legacy_config_path(false, "focus").exists());
        assert_eq!(store.load_scoped_config(true, "plugin.focus"), Some(original.clone()));
        for id in ["notes", "clock"] {
            assert_eq!(store.load_scoped_config(false, id), Some(original.clone()));
        }
        assert_eq!(fs::read(store.config_dir().join("plugin.clock.json")).unwrap(), b"{");
        assert_eq!(store.load_scoped_config(true, "plugin.notes").unwrap()["list"], serde_json::json!([1]));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn local_history_and_usage_survive_repeat_migration() {
        use crate::services::clipboard::{ClipboardHistoryService, SCOPE_ID};
        let root = std::env::temp_dir().join(format!("m1-local-{}", chrono::Utc::now().timestamp_micros()));
        let store = StorageService { exe_dir: root.clone(), data_dir: root.join("Data"), is_msix: false, is_portable: true };
        assert!(store.read_scoped_cache(true, "plugin.empty", "missing").is_none());
        assert!(!store.scoped_dir(true, "plugin.empty").exists());
        fs::create_dir_all(store.scoped_cache_dir(true, "plugin.empty")).unwrap();
        assert!(store.write_scoped_cache(true, SCOPE_ID, "sample.png", "image"));
        let old = store.legacy_config_path(true, SCOPE_ID);
        let history = serde_json::json!({"items":[{"id":"one","kind":"image","text":"sample","preview":"sample",
            "cacheFile":"sample.png","pinned":true,"timeMs":123}]});
        assert!(atomic_write_json(&old, &history));
        assert!(atomic_write_json(&store.data_dir.join("app-usage.json"), &123));
        assert!(atomic_write_json(&store.data_dir.join("license.json"), &456));
        store.migrate_configs();
        store.migrate_configs();
        assert!(!store.scoped_dir(true, "plugin.empty").exists());
        assert!(!old.exists());
        assert!(!store.data_dir.join("app-usage.json").exists());
        assert!(store.data_dir.join("Plugins/plugin.appusage/app-usage.json").is_file());
        assert_eq!(store.load_json::<i32>("app-usage.json"), Some(123));
        assert_eq!(store.load_json::<i32>("license.json"), Some(456));
        assert!(!store.save_scoped_config(true, "License", &Value::Null));
        assert!(store.load_all_scoped_configs(true).is_empty());
        let service = ClipboardHistoryService::new(store.clone());
        assert!(service.get_items()[0].pinned);
        assert_eq!(service.clear_unpinned().len(), 1);
        service.toggle_pin("one");
        assert!(!ClipboardHistoryService::new(store.clone()).get_items()[0].pinned);
        assert!(atomic_write_json(&old, &history));
        store.migrate_configs();
        service.delete_item("one");
        assert!(old.is_file());
        assert_eq!(store.read_scoped_cache(true, SCOPE_ID, "sample.png").as_deref(), Some("image"));
        let path = store.clipboard_history_path();
        fs::write(&path, b"{").unwrap();
        ClipboardHistoryService::new(store.clone()).clear_unpinned();
        assert_eq!(fs::read(path).unwrap(), b"{");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn copying_config_restores_settings_and_opaque_license_without_local_data() {
        let root = std::env::temp_dir().join(format!("m1-copy-{}", chrono::Utc::now().timestamp_micros()));
        let build = |name: &str| {
            let exe_dir = root.join(name);
            StorageService { data_dir: exe_dir.join("Data"), exe_dir, is_msix: false, is_portable: true }
        };
        let dev = build("dev");
        let installed = build("installed");
        let mut settings = AppSettings::defaults_for_edition(true);
        settings.hover_trigger_delay_ms = 450;
        settings.widgets.reverse();
        settings.sidebar_widgets.reverse();
        assert!(dev.save_json("settings.json", &settings));
        assert!(dev.save_json("license.json", &123));
        assert!(dev.save_scoped_config(true, "plugin.clock", &serde_json::json!({"showSeconds":true})));
        assert!(installed.save_json("weather-cache.json", &99));
        assert!(installed.save_json("settings.json", &AppSettings::defaults_for_edition(false)));
        for file in fs::read_dir(dev.config_dir()).unwrap().flatten() {
            fs::copy(file.path(), installed.config_dir().join(file.file_name())).unwrap();
        }
        installed.migrate_configs();
        let restored = installed.load_and_migrate_settings(true);
        assert_eq!(restored.hover_trigger_delay_ms, settings.hover_trigger_delay_ms);
        assert_eq!(serde_json::to_value(restored.widgets).unwrap(), serde_json::to_value(settings.widgets).unwrap());
        assert_eq!(serde_json::to_value(restored.sidebar_widgets).unwrap(), serde_json::to_value(settings.sidebar_widgets).unwrap());
        assert_eq!(installed.load_json::<i32>("license.json"), Some(123));
        assert_eq!(installed.load_json::<i32>("weather-cache.json"), Some(99));
        let plugins = installed.load_all_scoped_configs(true);
        assert_eq!(plugins.len(), 1);
        assert_eq!(plugins["plugin.clock"]["showSeconds"], true);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn settings_travel_with_both_layouts_but_local_data_stays() {
        let root = std::env::temp_dir().join(format!("m1-layout-{}", chrono::Utc::now().timestamp_micros()));
        let build = |name: &str| {
            let exe_dir = root.join(name);
            StorageService { data_dir: exe_dir.join("Data"), exe_dir, is_msix: false, is_portable: true }
        };
        let dev = build("dev");
        let installed = build("installed");
        let mut original = AppSettings::defaults_for_edition(true);
        original.independent_sidebar = true;
        original.columns = 3;
        original.sidebar_columns = 4;
        original.widgets.reverse();
        original.sidebar_widgets.reverse();
        let old = dev.data_dir.join("settings.json");
        assert!(atomic_write_json(&old, &original));
        dev.migrate_configs();
        assert!(!old.exists());
        let mut settings = dev.load_and_migrate_settings(true);
        settings.language = "en".into();
        assert!(dev.save_json("settings.json", &settings));
        assert!(!old.exists());
        assert!(dev.save_scoped_config(true, "plugin.clock", &serde_json::json!({"showSeconds":true})));
        assert!(atomic_write_json(&installed.data_dir.join("license.json"), &42));
        assert!(atomic_write_json(&installed.data_dir.join("weather-cache.json"), &17));
        assert!(atomic_write_json(&installed.data_dir.join("settings.json"), &AppSettings::defaults_for_edition(false)));
        fs::rename(dev.config_dir(), installed.config_dir()).unwrap();
        installed.migrate_configs();
        let imported = installed.load_and_migrate_settings(true);
        assert!(!installed.data_dir.join("weather-cache.json").exists());
        assert!(installed.get_plugin_cache_directory("plugin.weather").join("weather-cache.json").is_file());
        assert_eq!(imported.language, settings.language);
        assert!(imported.independent_sidebar);
        assert_eq!((imported.columns, imported.sidebar_columns), (3, 4));
        assert_eq!(serde_json::to_value(imported.widgets).unwrap(), serde_json::to_value(original.widgets).unwrap());
        assert_eq!(serde_json::to_value(imported.sidebar_widgets).unwrap(), serde_json::to_value(original.sidebar_widgets).unwrap());
        assert_eq!(installed.load_all_scoped_configs(true).len(), 1);
        assert!(!installed.save_scoped_config(true, "Settings", &Value::Null));
        assert!(installed.load_json::<AppSettings>("settings.json").is_some());
        for (name, expected) in [("license.json", 42), ("weather-cache.json", 17)] {
            assert_eq!(installed.config_dir().join(name).exists(), name == "license.json");
            assert_eq!(installed.load_json(name), Some(expected));
        }
        let fresh = build("fresh");
        fresh.load_and_migrate_settings(false);
        assert!(fresh.config_dir().join("settings.json").is_file());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn migrate_configs_without_moving_cache_or_overwriting_imports() {
        let root = std::env::temp_dir().join(format!("m1-config-{}", chrono::Utc::now().timestamp_micros()));
        let store = StorageService { exe_dir: root.clone(), data_dir: root.join("Data"), is_msix: false, is_portable: true };
        let old = store.scoped_dir(true, "plugin.clock").join("config.json");
        let cache = store.scoped_cache_dir(true, "plugin.clock").join("cache.txt");
        fs::create_dir_all(cache.parent().unwrap()).unwrap();
        fs::write(&old, r#"{"showSeconds":true}"#).unwrap();
        fs::write(&cache, "cache").unwrap();
        let history = store.scoped_dir(true, "plugin.clipboard").join("config.json");
        fs::create_dir_all(history.parent().unwrap()).unwrap();
        fs::write(&history, "{}").unwrap();
        store.migrate_configs();
        let file = root.join("Config/plugin.clock.json");
        assert!(file.is_file() && !old.exists() && cache.is_file() && history.with_file_name("history.json").is_file());
        assert_eq!(store.load_all_scoped_configs(true)["plugin.clock"]["showSeconds"], true);
        fs::write(&old, r#"{"showSeconds":false}"#).unwrap();
        store.migrate_configs();
        assert_eq!(store.load_scoped_config(true, "plugin.clock").unwrap()["showSeconds"], true);
        assert_eq!(store.load_all_scoped_configs(true).len(), 1);
        let other = StorageService { is_portable: false, ..store.clone() };
        assert_eq!(other.config_dir(), root.join("Data/Config"));
        fs::remove_dir_all(root).unwrap();
    }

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
        let original = serde_json::json!({"todayFocusMin":45,"extra":{"saved":true}});
        assert!(atomic_write_json(&store.legacy_config_path(false, "focus"), &original));
        let focus = "plugin.focus";
        let focus_saved = store.update_plugin_config(focus, Some("focus"), |cfg| {
            cfg["focusMin"] = serde_json::json!(31);
            true
        }).unwrap();
        assert_eq!(focus_saved["todayFocusMin"],45);
        assert_eq!(store.load_scoped_config(true,focus).unwrap(),focus_saved);
        assert_eq!(store.load_scoped_config(false,"focus").unwrap(),original);
        assert!(store.update_plugin_config(focus,None,|cfg| { cfg["extra"] = Value::Null; false }).is_none());
        assert_eq!(store.load_scoped_config(true,focus).unwrap(),focus_saved);
        let id = "plugin.clock";
        let save_switch = |key: &str, value: bool| {
            store.update_plugin_config(id, None, |cfg| {
                if cfg.get(key).is_some_and(|v| !v.is_boolean()) { return false; }
                cfg[key] = Value::Bool(value);
                true
            }).is_some()
        };
        assert!(save_switch("showSeconds", true));
        let data = serde_json::json!({"cities":["Asia/Tokyo"],"showSeconds":true});
        assert!(store.save_scoped_config(true, id, &data));
        assert!(save_switch("showSeconds", false));
        assert!(!save_switch("cities", false));
        let saved = store.load_scoped_config(true, id).unwrap();
        assert_eq!(saved["cities"], data["cities"]);
        assert_eq!(saved["showSeconds"], false);
        assert_eq!(store.load_scoped_config(true,focus).unwrap(),focus_saved);
        let file = store.config_path(true, id);
        fs::write(&file, "{").unwrap();
        assert!(!save_switch("showSeconds", true));
        assert_eq!(fs::read_to_string(file).unwrap(), "{");
        fs::remove_dir_all(root).unwrap();
    }
}
