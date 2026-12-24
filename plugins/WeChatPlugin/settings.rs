pub(super) struct WeChatSettings;

impl super::PluginSettings for WeChatSettings {
    fn settings_only(&self) -> bool { true }
    fn id(&self) -> &'static str { "plugin.wechat" }

    fn changed(&self, core: &super::AppCore) {
        core.refresh_notification_sources();
    }
}
