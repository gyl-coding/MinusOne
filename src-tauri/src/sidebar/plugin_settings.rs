//! 内置插件的设置行为在编译时注册。运行时只解析清单，不执行目录中的代码。
use super::AppCore;

trait PluginSettings: Sync {
    fn id(&self) -> &'static str;
    fn settings_only(&self) -> bool { false }
    fn changed(&self, _core: &AppCore) {}
    fn preserve_switches(&self) -> bool { false }
}

#[path = "../../../plugins/ClockPlugin/settings.rs"]
mod clock;
#[path = "../../../plugins/MusicPlugin/settings.rs"]
mod music;
#[cfg(feature = "im-reminders")]
#[path = "../../../plugins/WeChatPlugin/settings.rs"]
mod wechat;
#[cfg(feature = "im-reminders")]
#[path = "../../../plugins/DingTalkPlugin/settings.rs"]
mod dingtalk;
#[cfg(feature = "im-reminders")]
#[path = "../../../plugins/TelegramPlugin/settings.rs"]
mod telegram;
#[cfg(feature = "im-reminders")]
#[path = "../../../plugins/QQPlugin/settings.rs"]
mod qq;
#[cfg(feature = "im-reminders")]
#[path = "../../../plugins/WeComPlugin/settings.rs"]
mod wecom;
#[cfg(feature = "im-reminders")]
#[path = "../../../plugins/FeishuPlugin/settings.rs"]
mod feishu;

const HANDLERS: &[&dyn PluginSettings] = &[
    &clock::ClockSettings,
    &music::MusicSettings,
    #[cfg(feature = "im-reminders")]
    &wechat::WeChatSettings,
    #[cfg(feature = "im-reminders")]
    &dingtalk::DingTalkSettings,
    #[cfg(feature = "im-reminders")]
    &telegram::TelegramSettings,
    #[cfg(feature = "im-reminders")]
    &qq::QQSettings,
    #[cfg(feature = "im-reminders")]
    &wecom::WeComSettings,
    #[cfg(feature = "im-reminders")]
    &feishu::FeishuSettings,
];

fn handler(id: &str) -> Option<&'static dyn PluginSettings> {
    HANDLERS.iter().copied().find(|p| p.id() == id)
}

pub(crate) fn settings_only(id: &str) -> bool {
    handler(id).is_some_and(|p| p.settings_only())
}

pub(super) fn changed(core: &AppCore, id: &str) {
    if let Some(plugin) = handler(id) {
        plugin.changed(core);
    }
}

pub(super) fn preserve_switches(id: &str) -> bool {
    handler(id).is_some_and(|p| p.preserve_switches())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn handlers_match_installed_settings() {
        let mut ids = HashSet::new();
        for plugin in HANDLERS {
            assert!(ids.insert(plugin.id()), "重复注册 {}", plugin.id());
        }
        let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../plugins");
        for dir in std::fs::read_dir(root).unwrap().flatten() {
            let path = dir.path().join("plugin.json");
            if !path.is_file() { continue; }
            let data: serde_json::Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
            if !data["settings"].is_array() { continue; }
            let id = data["id"].as_str().unwrap();
            let only = data["settingsOnly"] == true;
            if only && !cfg!(feature = "im-reminders") {
                assert!(handler(id).is_none());
                continue;
            }
            assert!(ids.remove(id), "缺少独立设置实现 {id}");
            assert_eq!(settings_only(id), only, "{id}");
        }
        assert!(ids.is_empty(), "没有匹配清单的设置实现 {ids:?}");
    }
}
