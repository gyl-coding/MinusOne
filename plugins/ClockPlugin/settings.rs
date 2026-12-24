pub(super) struct ClockSettings;

impl super::PluginSettings for ClockSettings {
    fn id(&self) -> &'static str { "plugin.clock" }
}
