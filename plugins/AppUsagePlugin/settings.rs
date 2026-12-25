pub(super) struct AppUsageSettings;

impl super::PluginSettings for AppUsageSettings {
    fn id(&self) -> &'static str { "plugin.appusage" }

    fn changed(&self, core: &super::AppCore) { core.app_usage.config_changed(); }
}
