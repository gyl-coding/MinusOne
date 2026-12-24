//! 钉钉 9 的独立通知卡片。只接受已验证的窗口，不采集桌面像素。
use std::time::{Duration, Instant};
use windows::Win32::{
    Foundation::{BOOL, HWND, LPARAM, RECT},
    UI::{HiDpi::GetDpiForWindow, WindowsAndMessaging::*},
};

fn card_size(width: i32, height: i32, dpi: u32) -> bool {
    if !(96..=480).contains(&dpi) { return false; }
    let w = width * 96 / dpi as i32;
    let h = height * 96 / dpi as i32;
    (365..=395).contains(&w) && (148..=174).contains(&h)
}

fn dimensions(hwnd: HWND) -> Option<(i32, i32)> {
    unsafe {
        let flags = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        let required = (WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_TOPMOST).0;
        if flags & required != required { return None; }
        let mut rect = RECT::default();
        GetWindowRect(hwnd, &mut rect).ok()?;
        let (w, h) = (rect.right - rect.left, rect.bottom - rect.top);
        if !card_size(w, h, GetDpiForWindow(hwnd)) { return None; }
        let mut buf = [0u16; 80];
        let n = GetClassNameW(hwnd, &mut buf) as usize;
        let class = String::from_utf16_lossy(&buf[..n]);
        (class.starts_with("Qt") && class.ends_with("QWindowToolSaveBits")).then_some((w, h))
    }
}

fn belongs_to_ding(hwnd: HWND, pid: u32) -> bool {
    super::flash_pid(hwnd.0 as isize) == Some(pid)
        && crate::services::sys_notifications::query_process_exe_path(pid)
            .and_then(|path| path.file_name()?.to_str().map(|s| s.eq_ignore_ascii_case("DingTalk.exe")))
            == Some(true)
}

#[derive(Default)]
struct Search {
    found: Option<(isize, u32)>,
}

unsafe extern "system" fn match_card(hwnd: HWND, param: LPARAM) -> BOOL {
    let search = &mut *(param.0 as *mut Search);
    if dimensions(hwnd).is_none() { return BOOL(1); }
    let target = hwnd.0 as isize;
    let Some(pid) = super::flash_pid(target) else { return BOOL(1) };
    if !belongs_to_ding(hwnd, pid) {
        return BOOL(1);
    }
    if IsWindowVisible(hwnd).as_bool() {
        search.found = Some((target, pid));
        return BOOL(0);
    }
    search.found = Some((target, pid));
    BOOL(1)
}

fn find() -> Option<(isize, u32)> {
    let mut search = Search::default();
    unsafe { let _ = EnumWindows(Some(match_card), LPARAM(&mut search as *mut Search as isize)); }
    search.found
}

#[derive(Default)]
pub struct Watcher {
    cached: Option<(isize, u32)>,
    last_scan: Option<Instant>,
    visible: bool,
}

impl Watcher {
    pub fn appeared(&mut self) -> Option<(isize, u32)> {
        if self.cached.is_some_and(|(h, pid)| super::flash_pid(h) != Some(pid)) {
            *self = Self::default();
        }
        if self.cached.is_none() && self.last_scan.is_none_or(|t| t.elapsed() >= Duration::from_secs(4)) {
            self.last_scan = Some(Instant::now());
            self.cached = find();
        }
        let (target, pid) = self.cached?;
        let hwnd = HWND(target as _);
        let visible = unsafe { IsWindowVisible(hwnd).as_bool() };
        let appeared = visible && !self.visible;
        self.visible = visible;
        (appeared && dimensions(hwnd).is_some() && belongs_to_ding(hwnd, pid)).then_some((target, pid))
    }
}

/// 找到钉钉主窗口（`StandardFrame_DingTalk` 或 Qt 主框架），包含关闭到托盘后的隐藏窗口，
/// 恢复并置于前台。找不到时返回 false，调用方可回退到 `dingtalk://` 协议。
pub fn activate_main() -> bool {
    struct Search {
        best: Option<(HWND, i32)>, // 分数：0 可见且未最小化，1 最小化，2 隐藏
    }
    unsafe extern "system" fn find_main(hwnd: HWND, param: LPARAM) -> BOOL {
        let search = &mut *(param.0 as *mut Search);
        let Some(pid) = super::flash_pid(hwnd.0 as isize) else { return BOOL(1) };
        let mut buf = [0u16; 64];
        let n = GetClassNameW(hwnd, &mut buf) as usize;
        let class = String::from_utf16_lossy(&buf[..n]);
        let is_main = class == "StandardFrame_DingTalk"
            || (class.starts_with("Qt") && class.ends_with("QWindowIcon"));
        if !is_main { return BOOL(1); }
        // 排除子窗口与工具窗口（通知卡片、工具提示等）。
        let style = GetWindowLongW(hwnd, GWL_STYLE) as u32;
        let ex = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        if style & WS_CHILD.0 != 0 || ex & (WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0) != 0 {
            return BOOL(1);
        }
        let mut placement = WINDOWPLACEMENT {
            length: std::mem::size_of::<WINDOWPLACEMENT>() as u32,
            ..Default::default()
        };
        if GetWindowPlacement(hwnd, &mut placement).is_err() { return BOOL(1); }
        let r = placement.rcNormalPosition;
        if r.right - r.left < 500 || r.bottom - r.top < 300 || !belongs_to_ding(hwnd, pid) {
            return BOOL(1);
        }
        let visible = IsWindowVisible(hwnd).as_bool();
        let iconic = IsIconic(hwnd).as_bool();
        let score = if visible && !iconic { 0 } else if iconic { 1 } else { 2 };
        if search.best.is_none_or(|(_, s)| score < s) {
            search.best = Some((hwnd, score));
        }
        BOOL(1)
    }
    let mut search = Search { best: None };
    unsafe { let _ = EnumWindows(Some(find_main), LPARAM(&mut search as *mut Search as isize)); }
    let Some((hwnd, _)) = search.best else { return false };
    crate::services::sys_notifications::focus_app_window(hwnd)
}

#[cfg(test)]
mod tests {
    #[test]
    fn only_notification_dimensions() {
        assert!(super::card_size(378, 160, 96));
        assert!(super::card_size(662, 280, 168));
        assert!(!super::card_size(640, 480, 96));
        assert!(!super::card_size(238, 95, 96));
    }
}
