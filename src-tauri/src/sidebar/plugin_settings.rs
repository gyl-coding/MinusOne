//! 内置插件的设置行为在编译时注册。运行时只解析清单，不执行目录中的代码。
use super::AppCore;
use serde_json::{json, Value};

trait PluginSettings: Sync {
    fn id(&self) -> &'static str;
    fn legacy_scope(&self) -> Option<&'static str> { None }
    fn settings_only(&self) -> bool { false }
    fn changed(&self, _core: &AppCore) {}
    fn decorate(&self, _core: &AppCore, _field: &mut Value) {}
    fn normalize(&self, _key: &str, _value: &mut Value, _cfg: &mut Value) -> bool { true }
    fn action(&self, _key: &str, _cfg: &Value, _args: &Value) -> Option<Value> { None }
}

#[path = "../../../plugins/AppUsagePlugin/settings.rs"]
mod appusage;
#[path = "../../../plugins/FocusPlugin/settings.rs"]
mod focus;
#[path = "../../../plugins/CalendarPlugin/settings.rs"]
pub(super) mod calendar;
#[path = "../../../plugins/ExpressPlugin/settings.rs"]
mod express;
#[path = "../../../plugins/ShortcutsPlugin/settings.rs"]
mod shortcuts;
#[path = "../../../plugins/QuickLinksPlugin/settings.rs"]
mod quicklinks;
#[path = "../../../plugins/PhotosPlugin/settings.rs"]
mod photos;
#[path = "../../../plugins/FinancePlugin/settings.rs"]
mod finance;
#[path = "../../../plugins/QuickToolsPlugin/settings.rs"]
mod quicktools;
#[path = "../../../plugins/DailyFeedPlugin/settings.rs"]
mod dailyfeed;
#[path = "../../../plugins/DailyQuotePlugin/settings.rs"]
mod dailyquote;
#[path = "../../../plugins/GalleryFeedPlugin/settings.rs"]
mod galleryfeed;
#[path = "../../../plugins/HoroscopePlugin/settings.rs"]
mod horoscope;
#[path = "../../../plugins/WeatherPlugin/settings.rs"]
pub(super) mod weather;
#[path = "../../../plugins/FileDropPlugin/settings.rs"]
mod filedrop;
#[path = "../../../plugins/ClockPlugin/settings.rs"]
mod clock;
#[path = "../../../plugins/MusicPlugin/settings.rs"]
mod music;
#[cfg(feature = "im-reminders")]
#[path = "../../../plugins/WeChatPlugin/settings.rs"]
mod wechat;
#[cfg(feature = "im-reminders")]
#[path = "../../../plugins/DingTalkPlugin/settings.rs"]
mod dingtalk;
#[cfg(feature = "im-reminders")]
#[path = "../../../plugins/TelegramPlugin/settings.rs"]
mod telegram;
#[cfg(feature = "im-reminders")]
#[path = "../../../plugins/QQPlugin/settings.rs"]
mod qq;
#[cfg(feature = "im-reminders")]
#[path = "../../../plugins/WeComPlugin/settings.rs"]
mod wecom;
#[cfg(feature = "im-reminders")]
#[path = "../../../plugins/FeishuPlugin/settings.rs"]
mod feishu;

const HANDLERS: &[&dyn PluginSettings] = &[
    &appusage::AppUsageSettings,
    &focus::FocusSettings,
    &calendar::CalendarSettings,
    &express::ExpressSettings,
    &shortcuts::ShortcutsSettings,
    &quicklinks::QuickLinksSettings,
    &photos::PhotosSettings,
    &finance::FinanceSettings,
    &quicktools::QuickToolsSettings,
    &dailyfeed::DailyFeedSettings,
    &dailyquote::DailyQuoteSettings,
    &galleryfeed::GalleryFeedSettings,
    &horoscope::HoroscopeSettings,
    &weather::WeatherSettings,
    &filedrop::FileDropSettings,
    &clock::ClockSettings,
    &music::MusicSettings,
    #[cfg(feature = "im-reminders")]
    &wechat::WeChatSettings,
    #[cfg(feature = "im-reminders")]
    &dingtalk::DingTalkSettings,
    #[cfg(feature = "im-reminders")]
    &telegram::TelegramSettings,
    #[cfg(feature = "im-reminders")]
    &qq::QQSettings,
    #[cfg(feature = "im-reminders")]
    &wecom::WeComSettings,
    #[cfg(feature = "im-reminders")]
    &feishu::FeishuSettings,
];

fn handler(id: &str) -> Option<&'static dyn PluginSettings> {
    HANDLERS.iter().copied().find(|p| p.id() == id)
}

pub(crate) fn settings_only(id: &str) -> bool {
    handler(id).is_some_and(|p| p.settings_only())
}

pub(super) fn changed(core: &AppCore, id: &str) {
    if let Some(plugin) = handler(id) {
        plugin.changed(core);
    }
}

pub(super) fn legacy_scope(id: &str) -> Option<&'static str> {
    handler(id)?.legacy_scope()
}

fn config(core: &AppCore, id: &str) -> Value {
    core.storage.load_scoped_config(true, id)
        .or_else(|| core.storage.load_scoped_config(false, legacy_scope(id)?))
        .unwrap_or_default()
}

pub(super) fn groups(core: &AppCore) -> Vec<Value> {
    core.plugins.settings_groups().into_iter().map(|p| {
        let cfg = config(core, &p.id);
        let fields: Vec<_> = p.settings.iter().map(|field| {
            let mut item = json!(field);
            item["value"] = cfg.get(&field.key).unwrap_or(&field.default).clone();
            if let Some(plugin) = handler(&p.id) { plugin.decorate(core, &mut item); }
            item
        }).collect();
        json!({"id": p.id, "name": p.name, "category": p.category, "settings": fields})
    }).collect()
}

pub(super) fn action(core: &AppCore, id: &str, key: &str, args: &Value) -> Option<Value> {
    handler(id)?.action(key, &config(core,id), args)
}

// 卡片只更新允许交互的设置，过期的卡片快照无法撤销设置页的修改。
pub(super) fn merge_card(fields: &[crate::models::PluginField], saved: &mut Value, patch: &Value, base: &Value) -> bool {
    let Some(values) = patch.as_object() else { return false };
    for (key, value) in values {
        if let Some(field) = fields.iter().find(|f| &f.key == key) {
            if field.meta.get("cardEditable") != Some(&Value::Bool(true)) || !field.accepts(value) { continue; }
            if saved[key] != base[key] { continue; }
        }
        saved[key] = value.clone();
    }
    true
}

pub(super) fn save(core: &AppCore, id: &str, key: &str, mut value: Value) -> bool {
    let Some(group) = core.plugins.settings_groups().into_iter().find(|g| g.id == id) else { return false };
    let Some(field) = group.settings.iter().find(|f| f.key == key) else { return false };
    core.update_plugin(id, |cfg| {
        if field.requires.as_ref().is_some_and(|parent| !group.settings.iter().any(|f|
            &f.key == parent && cfg.get(parent).unwrap_or(&f.default) == true)) { return false; }
        if field.kind == "switch" && cfg.get(key).is_some_and(|old| !old.is_boolean()) { return false; }
        if handler(id).is_some_and(|plugin| !plugin.normalize(key, &mut value, cfg)) || !field.accepts(&value) { return false; }
        cfg[key] = value;
        true
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn stale_card_preserves_settings_and_updates_business_data() {
        let fields = serde_json::from_value::<Vec<crate::models::PluginField>>(json!([
            {"type":"switch","key":"enabled","label":"开启","default":false},
            {"type":"switch","key":"mode","label":"模式","default":false,"cardEditable":true}
        ])).unwrap();
        let mut saved = json!({"enabled":true,"mode":true,"custom":42});
        let patch = json!({"enabled":false,"mode":false,"history":[1]});
        assert!(merge_card(&fields, &mut saved, &patch, &json!({"mode":false})));
        assert_eq!(saved, json!({"enabled":true,"mode":true,"custom":42,"history":[1]}));
        assert!(merge_card(&fields, &mut saved, &patch, &json!({"mode":true})));
        assert_eq!(saved["mode"], false);
    }

    #[test]
    fn handlers_match_installed_settings() {
        let mut ids = HashSet::new();
        for plugin in HANDLERS {
            assert!(ids.insert(plugin.id()), "重复注册 {}", plugin.id());
        }
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugins");
        for dir in std::fs::read_dir(root).unwrap().flatten() {
            let path = dir.path().join("plugin.json");
            if !path.is_file() { continue; }
            let data: serde_json::Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
            if !data["settings"].is_array() { continue; }
            let id = data["id"].as_str().unwrap();
            let only = data["settingsOnly"] == true;
            if only && !cfg!(feature = "im-reminders") {
                assert!(handler(id).is_none());
                continue;
            }
            assert!(ids.remove(id), "缺少独立设置实现 {id}");
            assert_eq!(settings_only(id), only, "{id}");
        }
        assert!(ids.is_empty(), "没有匹配清单的设置实现 {ids:?}");
    }
}
