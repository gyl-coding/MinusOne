pub(super) struct QuickToolsSettings;

impl super::PluginSettings for QuickToolsSettings {
    fn id(&self) -> &'static str { "plugin.quicktools" }

    fn normalize(&self, key: &str, value: &mut super::Value, cfg: &mut super::Value) -> bool {
        *value != false || ["upper","lower","num","sym"].iter().any(|k| *k != key && cfg[*k] != false)
    }
}
