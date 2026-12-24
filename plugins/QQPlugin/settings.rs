pub(super) struct QQSettings;

impl super::PluginSettings for QQSettings {
    fn settings_only(&self) -> bool { true }
    fn id(&self) -> &'static str { "plugin.qq" }

    fn changed(&self, core: &super::AppCore) {
        core.refresh_notification_sources();
    }
}
