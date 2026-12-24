//! QQ NT 从开始菜单再次启动会弹出登录窗口。仅向已注册的 QQ 托盘图标投递单击。
use std::time::Duration;
use windows::Win32::{
    Foundation::{BOOL, HWND, LPARAM, WPARAM},
    UI::{
        Shell::{Shell_NotifyIconGetRect, NOTIFYICONIDENTIFIER},
        WindowsAndMessaging::*,
    },
};

fn qq_pid(hwnd: HWND) -> Option<u32> {
    let pid = super::flash_pid(hwnd.0 as isize)?;
    let path = crate::services::sys_notifications::query_process_exe_path(pid)?;
    path.file_name()?.to_str()?.eq_ignore_ascii_case("QQ.exe").then_some(pid)
}

struct Tray {
    hwnd: HWND,
    pid: u32,
    icon: usize,
}

unsafe extern "system" fn find_tray(hwnd: HWND, param: LPARAM) -> BOOL {
    let mut buf = [0u16; 64];
    let n = GetClassNameW(hwnd, &mut buf) as usize;
    if !buf[..n].iter().copied().eq("Electron_NotifyIconHostWindow".encode_utf16()) {
        return BOOL(1);
    }
    let Some(pid) = qq_pid(hwnd) else { return BOOL(1) };
    let trays = &mut *(param.0 as *mut Vec<Tray>);
    // Electron 的图标编号从 2 开始，图标重建后可能递增，仅接受系统确认存在的图标。
    for icon in 2..=32 {
        let id = NOTIFYICONIDENTIFIER {
            cbSize: std::mem::size_of::<NOTIFYICONIDENTIFIER>() as u32,
            hWnd: hwnd,
            uID: icon,
            ..Default::default()
        };
        if Shell_NotifyIconGetRect(&id).is_ok() {
            trays.push(Tray { hwnd, pid, icon: icon as usize });
        }
    }
    BOOL(1)
}

pub fn activate() -> bool {
    let mut trays = Vec::<Tray>::new();
    unsafe {
        if EnumWindows(Some(find_tray), LPARAM(&mut trays as *mut _ as isize)).is_err() {
            return false;
        }
        // 多个账号时不猜测图标归属，避免误开其他账号。
        let [tray] = trays.as_slice() else { return false };
        if qq_pid(tray.hwnd) != Some(tray.pid) { return false; }
        let _ = AllowSetForegroundWindow(tray.pid);
        // Electron NotifyIconHost 使用 WM_APP + 1，左键按下触发单击。
        if PostMessageW(tray.hwnd, WM_APP + 1, WPARAM(tray.icon), LPARAM(WM_LBUTTONDOWN as isize)).is_err() {
            return false;
        }
        for _ in 0..30 {
            std::thread::sleep(Duration::from_millis(50));
            let current = GetForegroundWindow();
            if super::flash_pid(current.0 as isize) == Some(tray.pid)
                && IsWindowVisible(current).as_bool() && !IsIconic(current).as_bool() {
                return true;
            }
        }
    }
    false
}

#[test]
#[ignore = "需要本机单开 QQ NT，测试会触发托盘单击"]
fn activate_running_qq() {
    assert!(activate());
}
