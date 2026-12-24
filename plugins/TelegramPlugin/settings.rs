pub(super) struct TelegramSettings;

impl super::PluginSettings for TelegramSettings {
    fn settings_only(&self) -> bool { true }
    fn id(&self) -> &'static str { "plugin.telegram" }

    fn changed(&self, core: &super::AppCore) {
        core.refresh_notification_sources();
    }
}
