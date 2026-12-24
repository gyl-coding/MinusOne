//! 仅提供设置的通知插件，两个客户端共用侧栏窗口接收系统外壳消息。
use crate::storage::StorageService;
use crate::plugins::WidgetPluginManager;
use std::{path::Path, time::{Duration, Instant}};
use windows::{core::w, Win32::{Foundation::HWND, UI::WindowsAndMessaging::*}};
mod wechat;
pub mod dingtalk;
pub use wechat::{activate_instance, instance_id};
pub(crate) use wechat::open_protocol as open_wechat_protocol;

pub struct Plugin {
    pub id: &'static str,
    pub name: &'static str,
    executables: &'static [&'static str],
}

pub const PLUGINS: [Plugin; 2] = [
    Plugin { id: "plugin.wechat", name: "微信", executables: &["wechat", "weixin"] },
    Plugin { id: "plugin.dingtalk", name: "钉钉", executables: &["dingtalk"] },
];

fn identify(id: &str, name: &str) -> Option<usize> {
    PLUGINS.iter().position(|p| name == p.name || p.executables.iter().any(|exe|
        name.eq_ignore_ascii_case(exe) ||
        id.split(['.', '!', '\\', '/', '_']).any(|part| part.eq_ignore_ascii_case(exe))
    ))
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
    message: u32,
    taskbar: u32,
    registered: bool,
}

impl Reminders {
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
