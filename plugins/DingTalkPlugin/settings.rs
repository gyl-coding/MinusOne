pub(super) struct DingTalkSettings;

impl super::PluginSettings for DingTalkSettings {
    fn settings_only(&self) -> bool { true }
    fn id(&self) -> &'static str { "plugin.dingtalk" }

    fn changed(&self, core: &super::AppCore) {
        core.refresh_notification_sources();
    }
}
