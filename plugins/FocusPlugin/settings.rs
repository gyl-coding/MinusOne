pub(super) struct FocusSettings;

impl super::PluginSettings for FocusSettings {
    fn id(&self) -> &'static str { "plugin.focus" }
    fn legacy_scope(&self) -> Option<&'static str> { Some("focus") }
}
