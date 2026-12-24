pub(super) struct FeishuSettings;

impl super::PluginSettings for FeishuSettings {
    fn settings_only(&self) -> bool { true }
    fn id(&self) -> &'static str { "plugin.feishu" }

    fn changed(&self, core: &super::AppCore) {
        core.refresh_notification_sources();
    }
}
