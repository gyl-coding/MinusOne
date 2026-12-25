pub(super) struct DailyQuoteSettings;

impl super::PluginSettings for DailyQuoteSettings {
    fn id(&self) -> &'static str { "plugin.dailyquote" }
}
