pub(super) struct CalendarSettings;

impl super::PluginSettings for CalendarSettings {
    fn id(&self) -> &'static str { "plugin.calendar" }

    fn legacy_scope(&self) -> Option<&'static str> { Some("calendar") }

    fn decorate(&self, core: &super::AppCore, field: &mut super::Value) {
        if field["key"] != "agenda" { return; }
        let cfg = core.storage.load_scoped_config(true, "plugin.reminders").unwrap_or_default();
        let items = cfg["items"].as_array().into_iter().flatten().filter(|item| {
            item["deleted"] != true && ["due", "time"].iter().any(|&k| item[k].as_str().is_some_and(|s| !s.is_empty()))
        }).collect::<Vec<_>>();
        field["value"] = super::json!(items);
    }

    fn normalize(&self, key: &str, value: &mut super::Value, cfg: &mut super::Value) -> bool {
        if key == "icsUrl" && (cfg[key] != *value || *value == "") {
            cfg["icsEvents"] = super::json!([]);
            cfg["lastSyncMs"] = super::json!(0);
        }
        true
    }

    fn action(&self, key: &str, cfg: &super::Value, args: &super::Value) -> Option<super::Value> {
        match key {
            "agenda" => Some(super::json!({"type":"editReminder","change":args})),
            "sync" if !cfg["icsUrl"].as_str()?.is_empty() => Some(super::json!({"type":"syncCalendarIcs","url":cfg["icsUrl"],"force":true})),
            "clear" => Some(super::json!({"type":"setPluginSetting","pluginId":self.id(),"key":"icsUrl","value":""})),
            _ => None,
        }
    }
}

// 两个窗口可能同时编辑。只替换仍与编辑前一致的单条记录，保留其余提醒和通知状态。
pub(in crate::sidebar) fn apply_change(cfg: &mut super::Value, change: &super::Value) -> bool {
    let after = &change["after"];
    if !after.is_object() || after["text"].as_str().is_none_or(|s| s.trim().is_empty()) { return false; }
    if cfg.get("items").is_none() { cfg["items"] = super::json!([]); }
    let Some(items) = cfg["items"].as_array_mut() else { return false };
    let before = &change["before"];
    if before.is_null() {
        if after["id"].as_str().is_none_or(str::is_empty) || items.iter().any(|i| i["id"] == after["id"]) {
            return false;
        }
        items.insert(0, after.clone());
    } else {
        if before["deleted"] == true || before["id"] != after["id"] { return false; }
        let Some(item) = items.iter_mut().find(|i| **i == *before) else { return false };
        *item = after.clone();
    }
    true
}

#[cfg(test)]
mod tests {
    use super::apply_change;
    use serde_json::json;

    #[test]
    fn agenda_preserves_three_entries_across_dates() {
        let mut cfg = json!({});
        for (id, due) in [("a", "2027-01-01T09:00"), ("b", "2027-01-02T09:00"), ("c", "2027-01-01T09:00")] {
            let change = json!({"after":{"id":id,"text":"日程","due":due,"note":id}});
            assert!(apply_change(&mut cfg, &change));
        }
        let items = cfg["items"].as_array().unwrap();
        assert_eq!(items.len(), 3);
        assert_eq!(items.iter().map(|i| i["note"].as_str().unwrap()).collect::<Vec<_>>(), ["c", "b", "a"]);
    }

    #[test]
    fn agenda_preserves_other_reminders_and_rejects_stale_edits() {
        let before = json!({"id":"a","text":"周会","due":"2026-12-30T10:00"});
        let mut cfg = json!({"items":[{"id":"b","text":"其他待办"}],"keep":1});
        let add = json!({"before":null,"after":before});
        assert!(apply_change(&mut cfg, &add));
        assert!(!apply_change(&mut cfg, &add));
        let edit = json!({"before":before,"after":{"id":"a","text":"复盘","due":"2026-12-30T10:00"}});
        assert!(apply_change(&mut cfg, &edit));
        assert!(!apply_change(&mut cfg, &edit));
        assert_eq!(cfg["items"][1]["id"], "b");
        assert_eq!(cfg["keep"], 1);
        let delete = json!({"before":cfg["items"][0],"after":{"id":"a","text":"复盘","deleted":true}});
        cfg["items"][0]["notified"] = json!(true);
        assert!(!apply_change(&mut cfg, &delete));
        assert_eq!(cfg["items"][0]["notified"], true);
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
