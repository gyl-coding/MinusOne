//! 根据微信通知来源定位并恢复同一实例的主窗口。
use windows::{core::w, Win32::{
    Foundation::{CloseHandle, BOOL, FILETIME, HWND, LPARAM},
    System::Threading::{GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION},
    UI::{
        Shell::{ShellExecuteExW, SEE_MASK_FLAG_NO_UI, SHELLEXECUTEINFOW},
        WindowsAndMessaging::{AllowSetForegroundWindow, EnumWindows, GetWindowPlacement, GetWindowTextW,
            IsIconic, IsWindowVisible, SW_SHOWNORMAL, WINDOWPLACEMENT},
    },
}};

struct MainWindow {
    pid: u32,
    target: isize,
    best: Option<((bool, bool, i64), HWND)>,
}

unsafe extern "system" fn find_main(hwnd: HWND, param: LPARAM) -> BOOL {
    let search = &mut *(param.0 as *mut MainWindow);
    if super::flash_pid(hwnd.0 as isize) != Some(search.pid) { return BOOL(1); }
    if let Some(area) = main_area(hwnd) {
        let rank = (IsWindowVisible(hwnd).as_bool(), hwnd.0 as isize == search.target, area);
        if search.best.is_none_or(|(old, _)| rank > old) { search.best = Some((rank, hwnd)); }
    }
    BOOL(1)
}

unsafe fn main_area(hwnd: HWND) -> Option<i64> {
    let mut title = [0u16; 16];
    let n = GetWindowTextW(hwnd, &mut title) as usize;
    if !matches!(String::from_utf16_lossy(&title[..n]).as_str(), "微信" | "WeChat" | "Weixin") {
        return None;
    }
    let mut placement = WINDOWPLACEMENT {
        length: std::mem::size_of::<WINDOWPLACEMENT>() as u32,
        ..Default::default()
    };
    GetWindowPlacement(hwnd, &mut placement).ok()?;
    let r = placement.rcNormalPosition;
    let (w, h) = (r.right - r.left, r.bottom - r.top);
    (w >= 500 && h >= 300).then_some(w as i64 * h as i64)
}

fn main_window(target: isize, pid: u32) -> Option<HWND> {
    // 闪烁通知可能来自托盘窗口。只选择同一进程的微信主窗口，避免串到其他登录实例。
    let mut search = MainWindow { pid, target, best: None };
    unsafe { EnumWindows(Some(find_main), LPARAM(&mut search as *mut MainWindow as isize)).ok()?; }
    search.best.map(|(_, hwnd)| hwnd)
}

pub(super) fn started(pid: u32) -> Option<u64> {
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut time = FILETIME::default();
        let result = GetProcessTimes(handle, &mut time, &mut FILETIME::default(),
            &mut FILETIME::default(), &mut FILETIME::default());
        let _ = CloseHandle(handle);
        result.ok()?;
        Some((time.dwHighDateTime as u64) << 32 | time.dwLowDateTime as u64)
    }
}

pub fn instance_id(target: isize, pid: u32) -> String {
    let hwnd = main_window(target, pid).map_or(target, |h| h.0 as isize);
    format!("plugin.wechat:{pid}:{hwnd}:{}", started(pid).unwrap_or_default())
}

pub(super) fn parse_instance(id: &str) -> Option<(u32, isize, u64)> {
    let (pid, rest) = id.strip_prefix("plugin.wechat:")?.split_once(':')?;
    let (hwnd, time) = rest.split_once(':')?;
    let pid = pid.parse::<u32>().ok()?;
    let hwnd = hwnd.parse::<isize>().ok()?;
    let time = time.parse::<u64>().ok()?;
    (pid != 0 && time != 0).then_some((pid, hwnd, time))
}

// 无进程标识的系统通知只有在单开时才能安全归属，托盘隐藏的主窗口也要计入。
pub(super) fn only_instance(pid: u32) -> bool {
    struct Search { pid: u32, found: bool, other: bool, owners: std::collections::HashMap<u32, bool> }
    unsafe extern "system" fn visit(hwnd: HWND, param: LPARAM) -> BOOL {
        let search = &mut *(param.0 as *mut Search);
        let Some(owner) = super::flash_pid(hwnd.0 as isize) else { return BOOL(1) };
        let wechat = *search.owners.entry(owner).or_insert_with(|| owner == search.pid ||
            crate::services::sys_notifications::query_process_exe_path(owner)
                .is_some_and(|p| p.file_stem().and_then(|s| s.to_str())
                    .is_some_and(|s| s.eq_ignore_ascii_case("wechat") || s.eq_ignore_ascii_case("weixin"))));
        if !wechat || main_area(hwnd).is_none() { return BOOL(1); }
        if owner == search.pid { search.found = true; } else { search.other = true; }
        BOOL(1)
    }
    let mut search = Search { pid, found: false, other: false, owners: Default::default() };
    (unsafe { EnumWindows(Some(visit), LPARAM(&mut search as *mut Search as isize)).is_ok() })
        && search.found && !search.other
}

fn resolve_instance(id: &str) -> Option<HWND> {
    let (pid, hwnd, time) = parse_instance(id)?;
    if started(pid)? != time { return None; }
    let path = crate::services::sys_notifications::query_process_exe_path(pid)?;
    let exe = path.file_stem()?.to_str()?;
    if !["WeChat", "Weixin"].iter().any(|s| exe.eq_ignore_ascii_case(s)) { return None; }
    // 微信可在托盘恢复时重建窗口。句柄仅用于排序，枚举时始终校验所属进程。
    let preferred = if super::flash_pid(hwnd) == Some(pid) { hwnd } else { 0 };
    main_window(preferred, pid)
}

pub(crate) fn open_protocol() -> bool {
    let mut request = SHELLEXECUTEINFOW {
        cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_FLAG_NO_UI,
        lpVerb: w!("open"),
        lpFile: w!("weixin://"),
        nShow: SW_SHOWNORMAL.0,
        ..Default::default()
    };
    unsafe { ShellExecuteExW(&mut request).is_ok() }
}

pub fn activate_instance(id: &str) -> bool {
    use crate::services::sys_notifications::focus_visible_window;
    let Some((pid, _, _)) = parse_instance(id) else { return false };
    let Some(hwnd) = resolve_instance(id) else {
        crate::log::warn("微信通知对应的进程或主窗口已失效");
        return false;
    };
    unsafe { let _ = AllowSetForegroundWindow(pid); }
    if unsafe { IsWindowVisible(hwnd).as_bool() } {
        return focus_visible_window(hwnd);
    }
    // 隐藏的 Qt 窗口由微信自行恢复。协议不带实例参数，必须复核原进程。
    if !open_protocol() {
        crate::log::warn("微信协议调用失败");
        return false;
    }
    for _ in 0..30 {
        std::thread::sleep(std::time::Duration::from_millis(50));
        if let Some(current) = resolve_instance(id) {
            if unsafe { IsWindowVisible(current).as_bool() && !IsIconic(current).as_bool() } {
                return focus_visible_window(current);
            }
        }
    }
    crate::log::warn("微信协议未恢复通知对应的实例");
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn notification_identity_requires_process_start_time() {
        assert_eq!(parse_instance("plugin.wechat:1:2:3"), Some((1,2,3)));
        assert_eq!(parse_instance("plugin.wechat:1:0:3"), Some((1,0,3)));
        for id in ["plugin.wechat:1:2", "plugin.wechat:0:2:3", "plugin.wechat:1:2:0",
                   "plugin.wechat:1:2:3:4", "plugin.dingtalk:1:2:3"] {
            assert_eq!(parse_instance(id), None);
        }
    }

    #[test]
    #[ignore = "需授权通过微信协议唤起本机正在运行的实例"]
    fn restore_running_tray_instance() {
        let pid = std::env::var("M1_WECHAT_PID").unwrap().parse::<u32>().unwrap();
        let expected = std::env::var("M1_WECHAT_HWND").unwrap().parse::<isize>().unwrap();
        let id = instance_id(expected, pid);
        let hwnd = resolve_instance(&id).unwrap();
        assert_eq!(hwnd.0 as isize, expected);
        assert!(!unsafe { IsWindowVisible(hwnd).as_bool() });
        assert!(activate_instance(&id));
        let restored = resolve_instance(&id).unwrap();
        unsafe {
            assert!(IsWindowVisible(restored).as_bool());
            assert_eq!(super::super::flash_pid(restored.0 as isize), Some(pid));
        }
    }

    #[test]
    #[ignore = "需要两个已运行的微信实例，只验证进程和窗口归属"]
    fn distinguish_running_instances() {
        let ids = std::env::var("M1_WECHAT_PIDS").unwrap();
        let pids: Vec<u32> = ids.split(',').map(|p| p.parse().unwrap()).collect();
        assert!(pids.len() >= 2);
        for pid in pids {
            let id = instance_id(0, pid);
            assert!(resolve_instance(&id).is_some());
            assert!(!only_instance(pid));
        }
    }

    #[test]
    #[ignore = "需要本机已运行微信，仅读取主窗口句柄和进程标识"]
    fn locate_running_main_window() {
        let pid = std::env::var("M1_WECHAT_PID").unwrap().parse::<u32>().unwrap();
        let expected = std::env::var("M1_WECHAT_HWND").unwrap().parse::<isize>().unwrap();
        assert_eq!(main_window(0, pid).map(|h| h.0 as isize), Some(expected));
        let id = instance_id(expected, pid);
        assert_eq!(resolve_instance(&id).map(|h| h.0 as isize), Some(expected));
        let time = started(pid).unwrap();
        assert_eq!(resolve_instance(&format!("plugin.wechat:{pid}:-1:{time}")).map(|h| h.0 as isize), Some(expected));
        assert!(resolve_instance(&format!("plugin.wechat:{pid}:{expected}:{}", time+1)).is_none());
        assert!(main_window(expected, std::process::id()).is_none());
    }

}
