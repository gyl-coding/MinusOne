pub(super) struct CalendarSettings;

impl super::PluginSettings for CalendarSettings {
    fn id(&self) -> &'static str { "plugin.calendar" }

    fn legacy_scope(&self) -> Option<&'static str> { Some("calendar") }

    fn normalize(&self, key: &str, value: &mut super::Value, cfg: &mut super::Value) -> bool {
        if key == "icsUrl" && (cfg[key] != *value || *value == "") {
            cfg["icsEvents"] = super::json!([]);
            cfg["lastSyncMs"] = super::json!(0);
        }
        true
    }

    fn action(&self, key: &str, cfg: &super::Value, _: &super::Value) -> Option<super::Value> {
        match key {
            "sync" if !cfg["icsUrl"].as_str()?.is_empty() => Some(super::json!({"type":"syncCalendarIcs","url":cfg["icsUrl"],"force":true})),
            "clear" => Some(super::json!({"type":"setPluginSetting","pluginId":self.id(),"key":"icsUrl","value":""})),
            _ => None,
        }
    }
}

// 同步期间地址被修改或清除时，丢弃旧请求的结果。
pub(in crate::sidebar) fn save_events(core: &super::AppCore, url: &str, events: &impl serde::Serialize) -> bool {
    let mut stale = false;
    let saved = core.update_plugin("plugin.calendar", |cfg| {
        stale = cfg["icsUrl"] != url;
        if stale { return false; }
        cfg["icsEvents"] = super::json!(events);
        cfg["lastSyncMs"] = super::json!(chrono::Utc::now().timestamp_millis());
        true
    });
    if !saved && !stale { core.setting_failed("plugin.calendar"); }
    saved
}
