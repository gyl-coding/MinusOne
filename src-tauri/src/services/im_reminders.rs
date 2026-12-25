//! 消息提醒插件共用侧栏窗口接收系统外壳消息。
use crate::storage::StorageService;
use crate::plugins::WidgetPluginManager;
use std::{path::Path, time::{Duration, Instant}};
use windows::{core::w, Win32::{Foundation::HWND, UI::WindowsAndMessaging::*}};
mod wechat;
pub mod dingtalk;
pub mod qq;
pub use wechat::{activate_instance, instance_id};
pub(crate) use wechat::open_protocol as open_wechat_protocol;

pub struct Plugin {
    pub id: &'static str,
    pub name: &'static str,
    executables: &'static [&'static str],
}

pub const PLUGINS: [Plugin; 6] = [
    Plugin { id: "plugin.wechat", name: "微信", executables: &["wechat", "weixin"] },
    Plugin { id: "plugin.dingtalk", name: "钉钉", executables: &["dingtalk"] },
    Plugin { id: "plugin.telegram", name: "Telegram", executables: &["telegram"] },
    Plugin { id: "plugin.qq", name: "QQ", executables: &["qq"] },
    // 企业微信、飞书只接收系统通知，点击时沿用系统提供的应用标识。
    Plugin { id: "plugin.wecom", name: "企业微信", executables: &[] },
    Plugin { id: "plugin.feishu", name: "飞书", executables: &[] },
];

pub(crate) fn identify(id: &str, name: &str) -> Option<usize> {
    // QQ 和 Telegram 不按任意片段匹配，避免误收 QQ 音乐、浏览器站点等通知。
    if let Some(i) = PLUGINS.iter().position(|p| p.id == id) { return Some(i); }
    PLUGINS.iter().position(|p| match p.id {
        "plugin.qq" => name.eq_ignore_ascii_case("QQ") || ["QQ", "Tencent.QQ"].iter().any(|s| id.eq_ignore_ascii_case(s)),
        "plugin.telegram" => ["Telegram", "Telegram Desktop"].iter().any(|s| name.eq_ignore_ascii_case(s))
            || ["Telegram", "Telegram.TelegramDesktop"].iter().any(|s| id.eq_ignore_ascii_case(s)),
        "plugin.wecom" => name == "企业微信" || name.eq_ignore_ascii_case("WeCom")
            || ["WXWork", "WeWork", "WeCom", "Tencent.WXWork"].iter().any(|s| id.eq_ignore_ascii_case(s)),
        "plugin.feishu" => name == "飞书" || ["Feishu", "Lark"].iter()
            .any(|s| id.eq_ignore_ascii_case(s) || name.eq_ignore_ascii_case(s)),
        _ => name == p.name || p.executables.iter().any(|exe|
            name.eq_ignore_ascii_case(exe) ||
            id.split(['.', '!', '\\', '/', '_']).any(|part| part.eq_ignore_ascii_case(exe))
        ),
    })
}

pub fn notification_plugin(id: &str, name: &str) -> Option<&'static str> {
    Some(PLUGINS[identify(id, name)?].id)
}

// 闪烁提醒没有 Windows 应用 ID，使用插件 ID 传递点击目标。仅允许固定协议。
pub fn activation(id: &str, name: &str) -> Option<(&'static str, &'static str)> {
    let p = &PLUGINS[identify(id, name)?];
    match p.id {
        "plugin.wechat" => Some(("Weixin", "weixin://")),
        "plugin.dingtalk" => Some(("DingTalk", "dingtalk://")),
        _ => None,
    }
}

#[derive(Default)]
struct Client {
    enabled: bool,
    pending: std::collections::HashMap<u32, Instant>,
    last: std::collections::HashMap<u32, Instant>,
}

#[derive(Default)]
pub struct Reminders {
    clients: [Client; PLUGINS.len()],
    // 横幅转入侧栏后仍沿用原分组键。只记录来源和键，不保存消息内容。
    groups: std::collections::VecDeque<(usize, String)>,
    message: u32,
    taskbar: u32,
    registered: bool,
}

impl Reminders {
    pub fn track(&mut self, i: usize, key: &str) {
        self.groups.retain(|(_, k)| k != key);
        self.groups.push_front((i, key.to_owned()));
        self.groups.truncate(128);
    }

    pub fn watching(&self) -> bool {
        !self.groups.is_empty() || self.clients.iter().any(|c| !c.pending.is_empty())
    }

    pub fn has_pending(&self, i: usize) -> bool {
        !self.clients[i].pending.is_empty()
    }

    pub fn needs_single_check(&self, i: usize) -> bool {
        self.groups.iter().any(|(owner, k)| *owner == i && !k.starts_with("plugin.wechat:"))
    }

    pub fn opened(&mut self, i: usize, pid: u32, started: Option<u64>, single: bool) -> Vec<String> {
        let client = &mut self.clients[i];
        client.pending.remove(&pid);
        client.last.remove(&pid);
        if single { client.last.remove(&0); }
        let mut keys = Vec::new();
        self.groups.retain(|(owner, key)| {
            if *owner != i { return true; }
            let matches = if key.starts_with("plugin.wechat:") {
                wechat::parse_instance(key).is_some_and(|(p, _, time)| p == pid && Some(time) == started)
            } else {
                single
            };
            if matches { keys.push(key.clone()); }
            !matches
        });
        keys
    }

    pub fn configure(&mut self, storage: &StorageService, plugins: &WidgetPluginManager, hwnd: HWND, active: bool) {
        for (p, client) in PLUGINS.iter().zip(&mut self.clients) {
            if !active || !plugins.settings_only(p.id) || !plugins.declares_switch(p.id, "enabled") {
                *client = Client::default();
                continue;
            }
            let cfg = storage.load_scoped_config(true, p.id).unwrap_or_default();
            if cfg["enabled"] == true {
                client.enabled = true;
            } else {
                *client = Client::default();
            }
        }
        if self.active() && !self.registered {
            unsafe {
                self.message = RegisterWindowMessageW(w!("SHELLHOOK"));
                self.taskbar = RegisterWindowMessageW(w!("TaskbarCreated"));
            }
            self.register(hwnd);
        } else if !self.active() {
            self.stop(hwnd);
        }
    }

    fn register(&mut self, hwnd: HWND) {
        self.registered = self.message != 0 && unsafe { RegisterShellHookWindow(hwnd).as_bool() };
        if !self.registered {
            crate::log::warn("注册任务栏消息提醒失败，将仅使用 Windows 通知");
        }
    }

    pub fn stop(&mut self, hwnd: HWND) {
        if self.registered {
            unsafe { let _ = DeregisterShellHookWindow(hwnd); }
            self.registered = false;
        }
    }

    pub fn active(&self) -> bool {
        self.clients.iter().any(|c| c.enabled)
    }

    pub fn flash(&mut self, hwnd: HWND, msg: u32, kind: usize) -> bool {
        if !self.active() || msg == 0 { return false; }
        if msg == self.taskbar { self.register(hwnd); }
        msg == self.message && kind == 0x8006
    }

    pub fn source(&self, id: &str, name: &str) -> Option<usize> {
        let i = identify(id, name)?;
        let c = &self.clients[i];
        c.enabled.then_some(i)
    }

    // Windows 通知没有进程标识。只关联唯一等待中的实例，不能猜测双开消息来源。
    pub fn toast(&mut self, i: usize) -> Option<u32> {
        let c = &mut self.clients[i];
        let pid = match c.pending.len() {
            1 => *c.pending.keys().next()?,
            0 => 0,
            _ => return None,
        };
        c.pending.remove(&pid);
        c.last.insert(pid, Instant::now());
        (pid != 0).then_some(pid)
    }

    pub fn schedule(&mut self, path: &Path, pid: u32) -> Option<(usize, Instant)> {
        let exe = path.file_stem()?.to_str()?;
        let i = PLUGINS.iter().position(|p| p.executables.iter().any(|e| exe.eq_ignore_ascii_case(e)))?;
        let c = &mut self.clients[i];
        c.last.retain(|_, t| t.elapsed() < Duration::from_secs(4));
        if !c.enabled || c.pending.contains_key(&pid) || c.last.contains_key(&pid) { return None; }
        if c.last.remove(&0).is_some() { return None; }
        let now = Instant::now();
        c.pending.insert(pid, now);
        Some((i, now))
    }

    pub fn finish(&mut self, i: usize, pid: u32, time: Instant) -> bool {
        let c = &mut self.clients[i];
        if c.pending.get(&pid) != Some(&time) { return false; }
        c.pending.remove(&pid);
        c.last.insert(pid, Instant::now());
        true
    }
}

pub fn flash_pid(target: isize) -> Option<u32> {
    let mut pid = 0;
    unsafe { GetWindowThreadProcessId(HWND(target as _), Some(&mut pid)); }
    (pid != 0).then_some(pid)
}

pub fn foreground_source(target: isize) -> Option<(usize, u32)> {
    let hwnd = HWND(target as _);
    unsafe {
        if hwnd.0.is_null() || GetForegroundWindow() != hwnd || IsIconic(hwnd).as_bool()
            || !IsWindowVisible(hwnd).as_bool()
            || GetWindowLongW(hwnd, GWL_EXSTYLE) as u32 & (WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW).0 != 0 {
            return None;
        }
    }
    let pid = flash_pid(target)?;
    let path = crate::services::sys_notifications::query_process_exe_path(pid)?;
    let exe = path.file_stem()?.to_str()?;
    let i = PLUGINS.iter().position(|p| match p.id {
        "plugin.wecom" => exe.eq_ignore_ascii_case("WXWork") || exe.eq_ignore_ascii_case("WeCom"),
        "plugin.feishu" => exe.eq_ignore_ascii_case("Feishu") || exe.eq_ignore_ascii_case("Lark"),
        _ => p.executables.iter().any(|s| exe.eq_ignore_ascii_case(s)),
    })?;
    Some((i, pid))
}

pub fn foreground_identity(i: usize, pid: u32, check_single: bool) -> (Option<u64>, bool) {
    if PLUGINS[i].id == "plugin.wechat" {
        (wechat::started(pid), check_single && wechat::only_instance(pid))
    } else {
        (None, true)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn activation_targets() {
        assert_eq!(activation("plugin.wechat", ""), Some(("Weixin", "weixin://")));
        assert_eq!(activation("plugin.dingtalk", ""), Some(("DingTalk", "dingtalk://")));
        assert_eq!(activation("unrelated", "其他"), None);
    }

    #[test]
    fn foreground_clears_only_matching_wechat_and_cancels_delayed_flash() {
        let mut r = Reminders::default();
        let wx = identify("plugin.wechat", "").unwrap();
        let qq = identify("plugin.qq", "").unwrap();
        r.clients[wx].enabled = true;
        let (_, time) = r.schedule(Path::new("Weixin.exe"), 11).unwrap();
        let (_, other) = r.schedule(Path::new("Weixin.exe"), 22).unwrap();
        for key in ["plugin.wechat:11:101:33", "plugin.wechat:11:102:33", "plugin.wechat:22:201:44",
                    "plugin.wechat", "sysapp:tencent.weixin"] {
            r.track(wx, key);
        }
        r.track(qq, "plugin.qq");
        assert!(r.opened(wx, 99, Some(33), false).is_empty());
        assert!(r.has_pending(wx));
        assert_eq!(r.opened(wx, 11, Some(33), false), ["plugin.wechat:11:102:33", "plugin.wechat:11:101:33"]);
        assert!(!r.finish(wx, 11, time));
        assert!(r.finish(wx, 22, other));
        assert!(r.needs_single_check(wx));
        assert_eq!(r.opened(wx, 22, Some(44), false), ["plugin.wechat:22:201:44"]);
        assert_eq!(r.opened(wx, 11, Some(33), true), ["sysapp:tencent.weixin", "plugin.wechat"]);
        assert_eq!(r.opened(qq, 12, None, true), ["plugin.qq"]);
        assert!(!r.watching());
    }

    #[test]
    fn stale_process_id_does_not_clear_restarted_wechat() {
        let mut r = Reminders::default();
        let wx = identify("plugin.wechat", "").unwrap();
        r.track(wx, "plugin.wechat:11:101:33");
        assert!(r.opened(wx, 11, Some(99), true).is_empty());
        assert!(r.opened(wx, 11, None, true).is_empty());
        assert!(r.watching());
    }

    #[test]
    fn new_clients_are_independent_and_match_exact_sources() {
        let cases = [
            ("plugin.telegram", "Telegram.TelegramDesktop", "Telegram Desktop", "Telegram.exe"),
            ("plugin.qq", "QQ", "QQ", "QQ.exe"),
            ("plugin.wecom", "WXWork", "企业微信", "WXWork.exe"),
            ("plugin.feishu", "Lark", "飞书", "Feishu.exe"),
        ];
        for (id, source, name, exe) in cases {
            let mut r = Reminders::default();
            let i = identify(id, "").unwrap();
            assert!(r.source(source, name).is_none());
            r.clients[i].enabled = true;
            assert_eq!(r.source(source, ""), Some(i));
            assert_eq!(r.source("", name), Some(i));
            for (other, app, label, _) in cases {
                if other != id { assert!(r.source(app, label).is_none()); }
            }
            if matches!(id, "plugin.qq" | "plugin.telegram") {
                let (index, time) = r.schedule(Path::new(exe), 123).unwrap();
                assert_eq!(index, i);
                assert_eq!(r.toast(i), Some(123));
                assert!(!r.finish(i, 123, time));
            } else {
                assert!(r.schedule(Path::new(exe), 123).is_none());
            }
        }
        for (app, label) in [("Tencent.QQ.Music", "QQ音乐"), ("QQBrowser", "QQ浏览器"),
                              ("org.telegram.web", "Telegram Web"), ("LarkDrive", "飞书云盘")] {
            assert!(identify(app, label).is_none());
        }
    }

    #[test]
    fn register_and_release_shell_messages() {
        unsafe {
            let hwnd = CreateWindowExW(
                WS_EX_TOOLWINDOW, w!("STATIC"), w!(""), WS_POPUP,
                0, 0, 1, 1, HWND::default(), None, None, None,
            ).unwrap();
            let mut r = Reminders::default();
            r.clients[0].enabled = true;
            r.message = RegisterWindowMessageW(w!("SHELLHOOK"));
            r.register(hwnd);
            let registered = r.registered;
            assert!(r.flash(hwnd, r.message, 0x8006));
            assert!(!r.flash(hwnd, r.message, 4));
            r.stop(hwnd);
            DestroyWindow(hwnd).unwrap();
            assert!(registered && !r.registered);
        }
    }

    #[test]
    fn independent_wechat_instances() {
        let mut r = Reminders::default();
        r.clients[0].enabled = true;
        let path = Path::new("Weixin.exe");
        let (i, first) = r.schedule(path, 11).unwrap();
        let (_, second) = r.schedule(path, 22).unwrap();
        assert!(r.toast(i).is_none());
        assert!(r.finish(i, 11, first));
        assert!(r.finish(i, 22, second));
        assert!(r.schedule(path, 11).is_none());
        assert!(r.schedule(path, 33).is_some());
        assert_eq!(r.toast(i), Some(33));
    }

    #[test]
    fn separate_sources_and_cancel_duplicate_flash() {
        let mut r = Reminders::default();
        assert_eq!(r.source("WeChat", "微信"), None);
        r.clients[0].enabled = true;
        assert_eq!(r.source("Tencent.Weixin", ""), Some(0));
        assert_eq!(r.source("WeWork", "企业微信"), None);
        assert!(r.schedule(Path::new("DingTalk.exe"), 11).is_none());
        let (i, time) = r.schedule(Path::new("Weixin.exe"), 11).unwrap();
        assert!(r.schedule(Path::new("WeChat.exe"), 11).is_none());
        r.toast(i);
        assert!(!r.finish(i, 11, time));
        r.clients[1].enabled = true;
        assert_eq!(r.source("DingTalk", ""), Some(1));
        let (i, time) = r.schedule(Path::new("DingTalk.exe"), 11).unwrap();
        assert!(r.finish(i, 11, time));
        assert!(!r.finish(i, 11, time));
    }
}
