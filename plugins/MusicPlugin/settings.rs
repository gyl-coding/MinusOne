pub(super) struct MusicSettings;

impl super::PluginSettings for MusicSettings {
    fn id(&self) -> &'static str { "plugin.music" }

    fn changed(&self, core: &super::AppCore) {
        core.reload_lyrics();
    }

    // 播放历史会异步回写，避免旧快照覆盖刚切换的歌词设置。
    fn preserve_switches(&self) -> bool { true }
}
