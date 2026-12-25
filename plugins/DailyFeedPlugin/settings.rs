pub(super) struct DailyFeedSettings;

impl super::PluginSettings for DailyFeedSettings {
    fn id(&self) -> &'static str { "plugin.dailyfeed" }
}
