pub(super) struct WeComSettings;

impl super::PluginSettings for WeComSettings {
    fn settings_only(&self) -> bool { true }
    fn id(&self) -> &'static str { "plugin.wecom" }

    fn changed(&self, core: &super::AppCore) {
        core.refresh_notification_sources();
    }
}
