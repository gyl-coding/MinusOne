pub(super) struct QuickLinksSettings;

impl super::PluginSettings for QuickLinksSettings {
    fn id(&self) -> &'static str { "plugin.quicklinks" }

    fn normalize(&self, _: &str, value: &mut super::Value, _: &mut super::Value) -> bool {
        let Some(items) = value.as_array_mut() else { return false };
        for (i, item) in items.iter_mut().enumerate() {
            if !item.is_object() { return false; }
            if item["id"].is_null() {
                item["id"] = super::json!(format!("u_{}_{}", chrono::Utc::now().timestamp_millis(), i));
                item["iconKey"] = super::json!("app");
                item["color"] = super::json!("#0a84ff");
            }
        }
        true
    }

    fn action(&self, key: &str, _: &super::Value, args: &super::Value) -> Option<super::Value> {
        if key != "items" { return None; }
        Some(super::json!({"type":"pickQuickLink","request":args["request"]}))
    }
}
