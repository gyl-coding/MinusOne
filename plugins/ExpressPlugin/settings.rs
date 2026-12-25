pub(super) struct ExpressSettings;

impl super::PluginSettings for ExpressSettings {
    fn id(&self) -> &'static str { "plugin.express" }

    fn normalize(&self, _: &str, value: &mut super::Value, _: &mut super::Value) -> bool {
        value.as_str().is_some_and(|s| s.is_empty() || (s.to_ascii_lowercase().starts_with("https://") && s.to_ascii_lowercase().contains("{num}")))
    }
}
