use crate::models::{PluginField, WebPluginDescriptor, WidgetSize};
use crate::storage::StorageService;
use chrono::DateTime;
use parking_lot::RwLock;
use serde::Deserialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PluginManifest {
    #[serde(default)]
    settings_only: bool,
    #[serde(default)]
    settings_category: String,
    #[serde(default)]
    settings: serde_json::Value,
    #[serde(default)]
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    description: String,
    #[serde(default)]
    version: String,
    #[serde(default)]
    author: String,
    #[serde(default, alias = "authorHomepage", alias = "authorUrl")]
    homepage: String,
    #[serde(default, alias = "authorAvatar")]
    avatar: String,
    #[serde(default)]
    contact: String,
    #[serde(default)]
    default_size: Option<WidgetSize>,
    #[serde(default)]
    is_pro_only: bool,
    #[serde(default)]
    web_entry: Option<String>,
    #[serde(default)]
    created_at: Option<String>,
}

#[derive(Clone, serde::Serialize)]
pub struct SettingsGroup {
    pub category: String,
    pub id: String,
    pub name: String,
    pub settings: Vec<PluginField>,
}

pub struct WidgetPluginManager {
    settings_only: RwLock<Vec<SettingsGroup>>,
    builtin_dir: PathBuf,
    user_dir: PathBuf,
    dev_repo_plugins_dir: Option<PathBuf>,
    discovered: RwLock<Vec<WebPluginDescriptor>>,
}

impl WidgetPluginManager {
    pub fn new(storage: &StorageService) -> Self {
        let builtin_dir = storage.exe_directory().join("Plugins");
        let user_dir = if storage.is_portable() {
            builtin_dir.clone()
        } else {
            storage.data_directory().join("Plugins")
        };

        let _ = fs::create_dir_all(&builtin_dir);
        let _ = fs::create_dir_all(&user_dir);

        // 本地 cargo run 调试回退：若 target/debug/Plugins 为空且上层仓库存在 plugins/ 源码目录则支持直接扫描
        let dev_repo_plugins_dir = find_dev_repo_plugins_dir(storage.exe_directory());

        let mgr = Self {
            settings_only: RwLock::default(),
            builtin_dir,
            user_dir,
            dev_repo_plugins_dir,
            discovered: RwLock::new(Vec::new()),
        };
        mgr.discover_all();
        mgr
    }

    pub fn builtin_plugins_directory(&self) -> &Path {
        &self.builtin_dir
    }

    pub fn user_plugins_directory(&self) -> &Path {
        &self.user_dir
    }

    pub fn active_builtin_root(&self) -> PathBuf {
        if has_any_plugin_json(&self.builtin_dir) {
            return self.builtin_dir.clone();
        }
        if let Some(dev) = &self.dev_repo_plugins_dir {
            if has_any_plugin_json(dev) {
                return dev.clone();
            }
        }
        self.builtin_dir.clone()
    }

    pub fn discover_all(&self) -> Vec<WebPluginDescriptor> {
        let mut map: HashMap<String, WebPluginDescriptor> = HashMap::new();
        let mut groups = HashMap::new();

        let builtin_root = self.active_builtin_root();
        scan_directory(
            &builtin_root,
            "http://m1asset.localhost/plugins/",
            false,
            &mut map,
            &mut groups,
        );

        if !same_path(&self.user_dir, &self.builtin_dir) {
            scan_directory(
                &self.user_dir,
                "http://m1asset.localhost/userplugins/",
                true,
                &mut map,
                &mut groups,
            );
        }

        if map.is_empty() && groups.is_empty() {
            crate::log::warn(format!(
                "未发现任何可用插件（目录：{}）",
                builtin_root.display()
            ));
        }

        map.retain(|id, _| !groups.contains_key(id));
        let mut groups: Vec<_> = groups.into_values().collect();
        groups.sort_by(|a, b| b.id.cmp(&a.id));
        *self.settings_only.write() = groups;
        let mut list: Vec<WebPluginDescriptor> = map.into_values().collect();
        list.sort_by(|a, b| {
            a.created_unix_ms
                .cmp(&b.created_unix_ms)
                .then_with(|| a.id.to_ascii_lowercase().cmp(&b.id.to_ascii_lowercase()))
        });
        *self.discovered.write() = list.clone();
        list
    }

    pub fn settings_groups(&self) -> Vec<SettingsGroup> {
        let mut groups = self.settings_only.read().clone();
        groups.extend(self.discovered.read().iter().filter(|p| !p.settings.is_empty())
            .map(|p| SettingsGroup { category: p.settings_category.clone(), id: p.id.clone(), name: p.name.clone(), settings: p.settings.clone() }));
        groups
    }

    pub fn settings_only(&self, id: &str) -> bool {
        self.settings_only.read().iter().any(|p| p.id == id)
    }

    pub fn declares_switch(&self, id: &str, key: &str) -> bool {
        self.settings_groups().iter()
            .any(|p| p.id == id && p.settings.iter().any(|field| field.kind == "switch" && field.key == key))
    }

    pub fn get_discovered_plugins(&self) -> Vec<WebPluginDescriptor> {
        self.discovered.read().clone()
    }
}

// 忽略无效条目，避免可选设置影响插件发现。仅允许顶层布尔字段。
fn parse_fields(settings: &serde_json::Value) -> Vec<PluginField> {
    let mut seen = std::collections::HashSet::new();
    let mut fields: Vec<_> = settings.as_array().into_iter().flatten()
        .filter_map(|item| serde_json::from_value::<PluginField>(item.clone()).ok())
        .filter(|item| {
            (item.kind != "searchSelect" || item.meta.get("results").is_some_and(|r| r["labels"].is_array() && r["list"].is_string() && r["event"].is_string()))
                && (item.kind != "filePicker" || item.default.is_array())
                && (item.accepts(&item.default) || matches!(item.kind.as_str(), "info" | "action" | "filePicker" | "folderPicker" | "searchSelect"))
                && !item.label.trim().is_empty()
                && item.key.starts_with(|c: char| c.is_ascii_alphabetic())
                && item.key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
                && !matches!(item.key.as_str(), "constructor" | "prototype")
                && seen.insert(item.key.clone())
        })
        .collect();
    // 仅允许依赖同组内的一级开关，避免循环或不存在的依赖。
    let roots: std::collections::HashSet<_> = fields.iter().filter(|f| f.kind == "switch" && f.requires.is_none())
        .map(|f| f.key.clone()).collect();
    fields.retain(|f| f.requires.as_ref().is_none_or(|key| roots.contains(key)));
    fields
}

fn known_plugin_dev_timestamp(id: &str) -> Option<i64> {
    // 全部 14 个官方插件按真实开发完成先后顺序固化的时间戳
    match id.to_ascii_lowercase().as_str() {
        "plugin.clock" => Some(1765097139000),
        "plugin.weather" => Some(1765097139001),
        "plugin.sysmon" => Some(1765097191000),
        "plugin.calendar" => Some(1765097191001),
        "plugin.battery" => Some(1765097191002),
        "plugin.focus" => Some(1765097191003),
        "plugin.notes" => Some(1765097191004),
        "plugin.quicklinks" => Some(1765099207000),
        "plugin.photos" => Some(1765101694000),
        "plugin.shortcuts" => Some(1765101725000),
        "plugin.reminders" => Some(1765101771000),
        "plugin.music" => Some(1765101799000),
        "plugin.clipboard" => Some(1796865300000),
        "plugin.filedrop" => Some(1796900000000),
        "plugin.capture" => Some(1797390000000),
        "plugin.calculator" => Some(1797390300000),
        "plugin.colorpicker" => Some(1797390600000),
        "plugin.finance" => Some(1797663601000),
        "plugin.countdown" => Some(1797663602000),
        "plugin.express" => Some(1797663603000),
        "plugin.dailyfeed" => Some(1797663604000),
        "plugin.appusage" => Some(1797897600000),
        "plugin.dailyquote" => Some(1797663605000),
        "plugin.quicktools" => Some(1797663606000),
        "plugin.galleryfeed" => Some(1797663607000),
        "plugin.horoscope" => Some(1797663608000),
        _ => None,
    }
}

fn scan_directory(
    root_dir: &Path,
    base_url: &str,
    is_user_plugin: bool,
    out: &mut HashMap<String, WebPluginDescriptor>,
    groups: &mut HashMap<String, SettingsGroup>,
) {
    if !root_dir.exists() {
        return;
    }
    let mut manifests = Vec::new();
    collect_manifests(root_dir, &mut manifests);

    for manifest_file in manifests {
        let Ok(json) = fs::read_to_string(&manifest_file) else {
            continue;
        };
        let manifest: PluginManifest = match serde_json::from_str(&json) {
            Ok(m) => m,
            Err(e) => {
                crate::log::warn(format!(
                    "插件清单解析失败，已跳过：{} | {}",
                    manifest_file.display(),
                    e
                ));
                continue;
            }
        };
        if manifest.id.trim().is_empty() {
            crate::log::warn(format!(
                "插件清单缺少 id，已跳过：{}",
                manifest_file.display()
            ));
            continue;
        }

        if manifest.settings_only {
            if !is_user_plugin && crate::sidebar::plugin_settings::settings_only(&manifest.id) {
                let settings = parse_fields(&manifest.settings);
                if !settings.is_empty() && !manifest.name.trim().is_empty() {
                    groups.insert(manifest.id.to_ascii_lowercase(), SettingsGroup {
                        category: manifest.settings_category, id: manifest.id, name: manifest.name, settings,
                    });
                }
            }
            continue;
        }
        let Some(plugin_dir) = manifest_file.parent() else {
            continue;
        };
        let web_entry = manifest
            .web_entry
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("widget.js");

        let entry_path = plugin_dir.join(web_entry);
        if !entry_path.exists() {
            crate::log::warn(format!(
                "插件入口缺失，已跳过：{} -> {}",
                manifest.id,
                entry_path.display()
            ));
            continue;
        }

        let rel_dir = plugin_dir
            .strip_prefix(root_dir)
            .unwrap_or(plugin_dir)
            .to_string_lossy()
            .replace('\\', "/")
            .trim_matches('/')
            .to_string();

        let entry_url = format!("{base_url}{rel_dir}/{}", web_entry.replace('\\', "/"));

        let created_unix_ms = manifest
            .created_at
            .as_deref()
            .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
            .map(|dt| dt.timestamp_millis())
            .or_else(|| known_plugin_dev_timestamp(&manifest.id))
            .unwrap_or_else(|| {
                fs::metadata(&manifest_file)
                    .ok()
                    .and_then(|m| m.created().or_else(|_| m.modified()).ok())
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as i64)
                    .unwrap_or(1765200000000)
            });

        let author = manifest.author.trim().to_string();
        let homepage_clean = sanitize_homepage_url(&manifest.homepage);
        let avatar_clean = sanitize_homepage_url(&manifest.avatar).unwrap_or_default();
        let contact_clean = manifest.contact.trim();
        if author.is_empty() || homepage_clean.is_none() || contact_clean.is_empty() {
            crate::log::warn(format!(
                "插件清单缺少必填作者信息（author / homepage / contact）：{}",
                manifest_file.display()
            ));
        }

        out.insert(
            manifest.id.to_ascii_lowercase(),
            WebPluginDescriptor {
                settings_category: manifest.settings_category,
                settings: parse_fields(&manifest.settings),
                id: manifest.id,
                name: manifest.name,
                description: manifest.description,
                version: manifest.version,
                author,
                homepage: homepage_clean.unwrap_or_default(),
                avatar: avatar_clean,
                default_size: manifest.default_size.unwrap_or(WidgetSize::Small),
                is_pro_only: manifest.is_pro_only,
                slot_name: rel_dir,
                entry_url,
                is_user_plugin,
                created_unix_ms,
            },
        );
    }
}

fn collect_manifests(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            collect_manifests(&path, out);
        } else if path
            .file_name()
            .map(|n| n.eq_ignore_ascii_case("plugin.json"))
            .unwrap_or(false)
        {
            out.push(path);
        }
    }
}

fn has_any_plugin_json(dir: &Path) -> bool {
    let mut found = Vec::new();
    collect_manifests(dir, &mut found);
    !found.is_empty()
}

fn find_dev_repo_plugins_dir(start: &Path) -> Option<PathBuf> {
    let mut cur = Some(start);
    for _ in 0..5 {
        let d = cur?;
        let candidate = d.join("plugins");
        if candidate.is_dir() && has_any_plugin_json(&candidate) {
            return Some(candidate);
        }
        cur = d.parent();
    }
    None
}

fn sanitize_homepage_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.len() <= 10 {
        return None;
    }
    let low = trimmed.to_ascii_lowercase();
    if low.starts_with("https://") || low.starts_with("http://") {
        Some(trimmed.to_string())
    } else {
        None
    }
}

fn same_path(a: &Path, b: &Path) -> bool {
    let ca = fs::canonicalize(a).unwrap_or_else(|_| a.to_path_buf());
    let cb = fs::canonicalize(b).unwrap_or_else(|_| b.to_path_buf());
    ca.to_string_lossy()
        .trim_end_matches('\\')
        .eq_ignore_ascii_case(cb.to_string_lossy().trim_end_matches('\\'))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn plugin_switches_are_optional_and_unique() {
        let old: PluginManifest = serde_json::from_str("{}").unwrap();
        assert!(parse_fields(&old.settings).is_empty());
        let switches = parse_fields(&serde_json::json!([
            {"type":"switch","key":"showSeconds","label":"显示秒数","default":true},
            {"type":"switch","key":"showSeconds","label":"重复","default":false},
            {"type":"switch","key":"__proto__","label":"无效","default":true},
            {"type":"switch","key":"invalid","label":"类型错误","default":"true"},
            {"type":"unknown","key":"other","label":"未知","default":false}
        ]));
        assert_eq!(switches.len(), 1);
        assert_eq!(switches[0].key, "showSeconds");
        assert_eq!(switches[0].default, true);
    }

    #[test]
    fn settings_only_manifests_never_become_widgets() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugins");
        let mut widgets = HashMap::new();
        let mut groups = HashMap::new();
        scan_directory(&root, "", false, &mut widgets, &mut groups);
        assert_eq!(widgets.len(), 27);
        assert_eq!(widgets.values().filter(|p| !p.settings.is_empty()).count(), 17);
        for entry in std::fs::read_dir(&root).unwrap().flatten() {
            let path = entry.path().join("plugin.json");
            if !path.is_file() { continue; }
            let data: serde_json::Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
            if let Some(fields) = data["settings"].as_array() {
                assert_eq!(parse_fields(&data["settings"]).len(), fields.len(), "{}", data["id"]);
            }
        }
        let ids = ["plugin.wechat", "plugin.dingtalk", "plugin.telegram", "plugin.qq", "plugin.wecom", "plugin.feishu"];
        assert_eq!(groups.len(), if cfg!(feature = "im-reminders") { ids.len() } else { 0 });
        for id in ids {
            assert!(!widgets.contains_key(id));
            if cfg!(feature = "im-reminders") {
                let fields = &groups[id].settings;
                assert_eq!(fields.len(), 1);
                assert_eq!(fields[0].key, "enabled");
                assert_eq!(fields[0].default, false);
            }
        }
        let music = &widgets["plugin.music"].settings;
        assert_eq!(music.len(), 6);
        assert!(music[1..4].iter().all(|f| f.requires.as_deref() == Some("notifyLyrics")));
        assert_eq!(widgets["plugin.clock"].settings[0].key, "showSeconds");
    }

    #[test]
    fn typed_fields_reject_out_of_range_values() {
        let fields = parse_fields(&serde_json::json!([
            {"type":"slider","key":"offset","label":"偏移","min":-10,"max":10,"step":0.5,"default":0},
            {"type":"select","key":"type","label":"类型","options":{"x":"甲"},"default":"x"},
            {"type":"sortableList","key":"ids","label":"顺序","options":{"a":"甲","b":"乙"},"default":["a"],"min":1}
        ]));
        assert!(fields[0].accepts(&serde_json::json!(-1.5)));
        for bad in [-10.5, 0.2, 10.5] { assert!(!fields[0].accepts(&serde_json::json!(bad))); }
        assert!(!fields[1].accepts(&serde_json::json!("y")));
        assert!(fields[2].accepts(&serde_json::json!(["b","a"])));
        assert!(!fields[2].accepts(&serde_json::json!(["a","a"])));
        assert!(!fields[2].accepts(&serde_json::json!([])));
    }

    #[test]
    fn invalid_switch_dependencies_are_ignored() {
        let fields = parse_fields(&serde_json::json!([
            {"type":"switch","key":"main","label":"总开关","default":true},
            {"type":"switch","key":"a","label":"循环甲","default":false,"requires":"b"},
            {"type":"switch","key":"b","label":"循环乙","default":false,"requires":"a"},
            {"type":"switch","key":"c","label":"缺少依赖","default":false,"requires":"missing"}
        ]));
        assert_eq!(fields.len(), 1);
        assert_eq!(fields[0].key, "main");
    }

    #[test]
    fn sanitize_homepage_url_allows_only_http_https() {
        assert_eq!(
            sanitize_homepage_url(" https://gyl-coding.github.io/gyl_coding/ "),
            Some("https://gyl-coding.github.io/gyl_coding/".to_string())
        );
        assert_eq!(sanitize_homepage_url("javascript:alert(1)"), None);
        assert_eq!(sanitize_homepage_url(""), None);
        assert_eq!(sanitize_homepage_url("https://"), None);
    }

    #[test]
    fn all_repo_plugins_include_required_author_metadata() {
        let plugins_dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .expect("repo root")
            .join("plugins");
        let mut manifests = Vec::new();
        collect_manifests(&plugins_dir, &mut manifests);
        assert_eq!(manifests.len(), 33, "预期 27 个小组件和 6 个纯设置插件");

        for mf in manifests {
            let text = fs::read_to_string(&mf).expect("read plugin.json");
            let parsed: PluginManifest = serde_json::from_str(&text)
                .unwrap_or_else(|e| panic!("invalid JSON in {}: {e}", mf.display()));
            assert!(
                !parsed.author.trim().is_empty(),
                "missing author in {}",
                mf.display()
            );
            assert!(
                sanitize_homepage_url(&parsed.homepage).is_some(),
                "missing or invalid homepage in {}",
                mf.display()
            );
            assert!(
                !parsed.contact.trim().is_empty(),
                "missing contact in {}",
                mf.display()
            );
        }
    }
}
