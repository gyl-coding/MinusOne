pub(super) struct MusicSettings;

impl super::PluginSettings for MusicSettings {
    fn id(&self) -> &'static str { "plugin.music" }

    fn changed(&self, core: &super::AppCore) {
        core.reload_lyrics();
    }
}
