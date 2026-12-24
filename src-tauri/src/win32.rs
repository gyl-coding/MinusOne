use crate::models::EffectiveTheme;
use parking_lot::Mutex;
use std::ffi::c_void;
use std::path::Path;
use std::sync::OnceLock;
use windows::core::{PCSTR, PCWSTR};
use windows::Win32::Foundation::{BOOL, HWND, LPARAM, POINT, RECT};
use windows::Win32::Graphics::Dwm::{
    DwmEnableBlurBehindWindow, DwmExtendFrameIntoClientArea, DwmGetWindowAttribute,
    DwmSetWindowAttribute, DWMWA_BORDER_COLOR, DWMWA_CLOAKED, DWMWA_SYSTEMBACKDROP_TYPE,
    DWMWA_TRANSITIONS_FORCEDISABLED, DWMWA_USE_IMMERSIVE_DARK_MODE,
    DWMWA_WINDOW_CORNER_PREFERENCE, DWM_BB_BLURREGION, DWM_BB_ENABLE, DWM_BLURBEHIND,
};
use windows::Win32::Graphics::Gdi::{
    CreateRectRgn, DeleteObject, EnumDisplayMonitors, GetMonitorInfoW, MonitorFromPoint,
    MonitorFromWindow, HDC, HMONITOR, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    MONITOR_DEFAULTTOPRIMARY,
};
use windows::Win32::System::LibraryLoader::{GetModuleHandleW, GetProcAddress};
use windows::Win32::System::ProcessStatus::K32GetModuleFileNameExW;
use windows::Win32::System::Registry::{
    RegCloseKey, RegOpenKeyExW, RegQueryValueExW, HKEY, HKEY_CURRENT_USER, KEY_READ, REG_VALUE_TYPE,
};
use windows::Win32::System::Threading::{
    AttachThreadInput, GetCurrentThreadId, OpenProcess, PROCESS_QUERY_INFORMATION,
    PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_VM_READ,
};
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    keybd_event, GetAsyncKeyState, SetFocus, KEYEVENTF_KEYUP, VK_LBUTTON, VK_RBUTTON,
};
use windows::Win32::UI::Controls::MARGINS;
use windows::Win32::UI::Shell::{SHQueryUserNotificationState, QUNS_RUNNING_D3D_FULL_SCREEN};
use windows::Win32::UI::WindowsAndMessaging::{
    BringWindowToTop, EnumWindows, FindWindowExW, FindWindowW, GetClassNameW, GetCursorInfo,
    GetCursorPos, GetForegroundWindow, GetWindowLongPtrW, GetWindowRect, GetWindowTextW,
    GetWindowThreadProcessId, IsChild, IsIconic, IsWindowVisible, IsZoomed, SetForegroundWindow,
    SetWindowLongPtrW, SetWindowPos, ShowWindow, SystemParametersInfoW, CURSORINFO, CURSOR_SHOWING,
    GWL_EXSTYLE, GWL_STYLE, GWLP_HWNDPARENT, HWND_BOTTOM, HWND_NOTOPMOST, HWND_TOPMOST,
    SPI_GETDESKWALLPAPER, SPI_GETWORKAREA, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE,
    SWP_NOSIZE, SWP_NOZORDER, SWP_SHOWWINDOW, SW_SHOW, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS,
    WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
    WS_THICKFRAME,
};

#[repr(C)]
struct AccentPolicy {
    accent_state: i32,
    accent_flags: i32,
    gradient_color: u32,
    animation_id: i32,
}

#[repr(C)]
struct WindowCompositionAttributeData {
    attribute: i32,
    data: *mut c_void,
    size_of_data: usize,
}

type SetWindowCompositionAttributeFn =
    unsafe extern "system" fn(HWND, *mut WindowCompositionAttributeData) -> BOOL;

unsafe fn call_set_window_composition_attribute(
    hwnd: HWND,
    data: &mut WindowCompositionAttributeData,
) {
    static FN_PTR: OnceLock<Option<SetWindowCompositionAttributeFn>> = OnceLock::new();
    let func_opt = FN_PTR.get_or_init(|| {
        let u32_mod: Vec<u16> = "user32.dll\0".encode_utf16().collect();
        let hmod = GetModuleHandleW(PCWSTR(u32_mod.as_ptr())).ok()?;
        let proc = GetProcAddress(hmod, PCSTR(b"SetWindowCompositionAttribute\0".as_ptr()))?;
        Some(std::mem::transmute::<_, SetWindowCompositionAttributeFn>(proc))
    });
    if let Some(f) = func_opt {
        let _ = f(hwnd, data as *mut _);
    }
}

const WCA_ACCENT_POLICY: i32 = 19;
const ACCENT_DISABLED: i32 = 0;
const DWMWCP_DONOTROUND_VAL: i32 = 1;
const DWMSBT_NONE_VAL: i32 = 1;
const DWMWA_COLOR_NONE_VAL: u32 = 0xFFFFFFFE;

#[derive(Debug, Clone, Copy)]
pub struct ScreenMetricsDip {
    pub scale_x: f64,
    pub scale_y: f64,
    pub screen_w_dip: f64,
    pub screen_h_dip: f64,
    pub work_left_dip: f64,
    pub work_top_dip: f64,
    pub work_right_dip: f64,
    pub work_bottom_dip: f64,
    pub screen_right_px: i32,
    pub screen_bottom_px: i32,
    pub work_top_px: i32,
    pub work_bottom_px: i32,
}

impl ScreenMetricsDip {
    pub fn work_width_dip(&self) -> f64 {
        (self.work_right_dip - self.work_left_dip).max(640.0)
    }
    pub fn work_height_dip(&self) -> f64 {
        (self.work_bottom_dip - self.work_top_dip).max(480.0)
    }
    /// Effective vertical band `(top_dip, bottom_dip)` for the sidebar panel, accounting for
    /// auto-hidden horizontal Windows taskbars (`Shell_TrayWnd`) where `rcWork` equals `rcMonitor`.
    pub fn panel_vertical_band_dip(&self) -> (f64, f64) {
        let mut top_band = self.work_top_dip;
        let mut bottom_band = self.work_bottom_dip;
        let bottom_reserved = self.screen_h_dip - bottom_band;
        let top_reserved = top_band;

        if bottom_reserved < 20.0 && top_reserved < 20.0 {
            unsafe {
                let cls: Vec<u16> = "Shell_TrayWnd\0".encode_utf16().collect();
                if let Ok(tray) = FindWindowW(PCWSTR(cls.as_ptr()), PCWSTR::null()) {
                    if !tray.0.is_null() {
                        let mut tr = RECT::default();
                        if GetWindowRect(tray, &mut tr).is_ok() {
                            let tw = tr.right - tr.left;
                            let th = tr.bottom - tr.top;
                            if tw > th * 2 && th > 0 {
                                let tray_h_dip = ((th as f64) / self.scale_y).clamp(36.0, 60.0);
                                let near_top_px = (120.0 * self.scale_y).round() as i32;
                                if tr.bottom <= near_top_px && tr.top <= 8 {
                                    top_band = top_band.max(tray_h_dip);
                                } else {
                                    bottom_band = bottom_band.min(self.screen_h_dip - tray_h_dip);
                                }
                            } else {
                                bottom_band = bottom_band.min(self.screen_h_dip - 48.0);
                            }
                        }
                    }
                }
            }
        }
        (top_band, bottom_band)
    }
}

pub fn primary_screen_metrics() -> ScreenMetricsDip {
    unsafe {
        let mon = MonitorFromPoint(POINT { x: 0, y: 0 }, MONITOR_DEFAULTTOPRIMARY);
        let mut dpi_x: u32 = 96;
        let mut dpi_y: u32 = 96;
        if !mon.is_invalid() {
            let _ = GetDpiForMonitor(mon, MDT_EFFECTIVE_DPI, &mut dpi_x, &mut dpi_y);
        }
        if dpi_x == 0 {
            dpi_x = 96;
        }
        if dpi_y == 0 {
            dpi_y = 96;
        }
        let scale_x = (dpi_x as f64) / 96.0;
        let scale_y = (dpi_y as f64) / 96.0;

        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !mon.is_invalid() && GetMonitorInfoW(mon, &mut mi).as_bool() {
            let sw = (mi.rcMonitor.right - mi.rcMonitor.left).max(800);
            let sh = (mi.rcMonitor.bottom - mi.rcMonitor.top).max(600);
            ScreenMetricsDip {
                scale_x,
                scale_y,
                screen_w_dip: (sw as f64) / scale_x,
                screen_h_dip: (sh as f64) / scale_y,
                work_left_dip: (mi.rcWork.left as f64) / scale_x,
                work_top_dip: (mi.rcWork.top as f64) / scale_y,
                work_right_dip: (mi.rcWork.right as f64) / scale_x,
                work_bottom_dip: (mi.rcWork.bottom as f64) / scale_y,
                screen_right_px: mi.rcMonitor.right,
                screen_bottom_px: mi.rcMonitor.bottom,
                work_top_px: mi.rcWork.top,
                work_bottom_px: mi.rcWork.bottom,
            }
        } else {
            let mut work = RECT::default();
            let _ = SystemParametersInfoW(
                SPI_GETWORKAREA,
                0,
                Some(&mut work as *mut _ as *mut c_void),
                SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
            );
            let wr = if work.right > work.left {
                work.right
            } else {
                1920
            };
            let wb = if work.bottom > work.top {
                work.bottom
            } else {
                1040
            };
            ScreenMetricsDip {
                scale_x,
                scale_y,
                screen_w_dip: (wr as f64) / scale_x,
                screen_h_dip: ((wb + 40) as f64) / scale_y,
                work_left_dip: (work.left as f64) / scale_x,
                work_top_dip: (work.top as f64) / scale_y,
                work_right_dip: (wr as f64) / scale_x,
                work_bottom_dip: (wb as f64) / scale_y,
                screen_right_px: wr,
                screen_bottom_px: wb + 40,
                work_top_px: work.top,
                work_bottom_px: wb,
            }
        }
    }
}

pub fn hide_from_alt_tab(hwnd: HWND, no_activate: bool) {
    if hwnd.0.is_null() {
        return;
    }
    unsafe {
        let mut ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        ex &= !(WS_EX_APPWINDOW.0 as isize);
        ex |= WS_EX_TOOLWINDOW.0 as isize;
        if no_activate {
            ex |= WS_EX_NOACTIVATE.0 as isize;
        }
        let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex);
        let _ = SetWindowPos(
            hwnd,
            HWND::default(),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
    }
}

pub fn set_click_through(hwnd: HWND, click_through: bool) {
    if hwnd.0.is_null() {
        return;
    }
    unsafe {
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        let desired = if click_through {
            ex | (WS_EX_TRANSPARENT.0 as isize)
        } else {
            ex & !(WS_EX_TRANSPARENT.0 as isize)
        };
        if desired != ex {
            let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, desired);
        }
    }
}

pub fn apply_window_dark_titlebar(hwnd: HWND, theme: EffectiveTheme) {
    if hwnd.0.is_null() {
        return;
    }
    unsafe {
        let dark_mode: i32 = if theme == EffectiveTheme::Dark { 1 } else { 0 };
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_USE_IMMERSIVE_DARK_MODE,
            &dark_mode as *const _ as *const c_void,
            std::mem::size_of::<i32>() as u32,
        );
    }
}

pub fn apply_win11_backdrop(hwnd: HWND, theme: EffectiveTheme) {
    if hwnd.0.is_null() {
        return;
    }
    unsafe {
        let dark_mode: i32 = if theme == EffectiveTheme::Dark { 1 } else { 0 };
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_USE_IMMERSIVE_DARK_MODE,
            &dark_mode as *const _ as *const c_void,
            std::mem::size_of::<i32>() as u32,
        );

        let disable_transitions: i32 = 1;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_TRANSITIONS_FORCEDISABLED,
            &disable_transitions as *const _ as *const c_void,
            std::mem::size_of::<i32>() as u32,
        );

        let corner_pref: i32 = DWMWCP_DONOTROUND_VAL;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_WINDOW_CORNER_PREFERENCE,
            &corner_pref as *const _ as *const c_void,
            std::mem::size_of::<i32>() as u32,
        );

        let border_color: u32 = DWMWA_COLOR_NONE_VAL;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_BORDER_COLOR,
            &border_color as *const _ as *const c_void,
            std::mem::size_of::<u32>() as u32,
        );

        let mut accent = AccentPolicy {
            accent_state: ACCENT_DISABLED,
            accent_flags: 0,
            gradient_color: 0,
            animation_id: 0,
        };
        let mut wca = WindowCompositionAttributeData {
            attribute: WCA_ACCENT_POLICY,
            data: &mut accent as *mut _ as *mut c_void,
            size_of_data: std::mem::size_of::<AccentPolicy>(),
        };
        call_set_window_composition_attribute(hwnd, &mut wca);

        let backdrop_none: i32 = DWMSBT_NONE_VAL;
        let _ = DwmSetWindowAttribute(
            hwnd,
            DWMWA_SYSTEMBACKDROP_TYPE,
            &backdrop_none as *const _ as *const c_void,
            std::mem::size_of::<i32>() as u32,
        );

        let margins = MARGINS {
            cxLeftWidth: 0,
            cxRightWidth: 0,
            cyTopHeight: 0,
            cyBottomHeight: 0,
        };
        let _ = DwmExtendFrameIntoClientArea(hwnd, &margins);

        let hrgn = CreateRectRgn(0, 0, -1, -1);
        if !hrgn.is_invalid() {
            let bb = DWM_BLURBEHIND {
                dwFlags: DWM_BB_ENABLE | DWM_BB_BLURREGION,
                fEnable: BOOL(1),
                hRgnBlur: hrgn,
                fTransitionOnMaximized: BOOL(0),
            };
            let _ = DwmEnableBlurBehindWindow(hwnd, &bb);
            let _ = DeleteObject(hrgn);
        }
    }
}

pub fn set_topmost(hwnd: HWND, topmost: bool) {
    if hwnd.0.is_null() {
        return;
    }
    unsafe {
        let mut flags = SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED;
        if topmost {
            flags |= SWP_SHOWWINDOW;
        }
        let insert = if topmost { HWND_TOPMOST } else { HWND_NOTOPMOST };
        let _ = SetWindowPos(hwnd, insert, 0, 0, 0, 0, flags);
    }
}

pub fn promote_topmost(hwnd: HWND) {
    if hwnd.0.is_null() {
        return;
    }
    unsafe {
        let _ = SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW,
        );
    }
}

pub fn send_to_desktop_bottom(hwnd: HWND) {
    if hwnd.0.is_null() {
        return;
    }
    unsafe {
        let _ = SetWindowPos(
            hwnd,
            HWND_BOTTOM,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }
}

pub fn set_desktop_owner(hwnd: HWND, attach_to_desktop: bool) {
    if hwnd.0.is_null() {
        return;
    }
    unsafe {
        if attach_to_desktop {
            let progman_cls: Vec<u16> = "Progman\0".encode_utf16().collect();
            if let Ok(progman) = FindWindowW(PCWSTR(progman_cls.as_ptr()), PCWSTR::null()) {
                if !progman.0.is_null() {
                    let _ = SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, progman.0 as isize);
                }
            }
            send_to_desktop_bottom(hwnd);
        } else {
            let _ = SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0);
        }
    }
}

pub fn is_window_foreground(hwnd: HWND) -> bool {
    if hwnd.0.is_null() {
        return false;
    }
    unsafe {
        let fg = GetForegroundWindow();
        if fg.0.is_null() {
            return false;
        }
        if fg == hwnd || IsChild(hwnd, fg).as_bool() {
            return true;
        }
        // WebView2 popup menus / <input type="time"> flyouts may create an owned or same-tree window
        let owner = HWND(GetWindowLongPtrW(fg, GWLP_HWNDPARENT) as *mut c_void);
        if owner == hwnd {
            return true;
        }
        let mut fg_pid: u32 = 0;
        GetWindowThreadProcessId(fg, Some(&mut fg_pid));
        if fg_pid == std::process::id() {
            let cls = get_class_name(fg);
            if cls != "MinusOneEdgeTriggerWnd" && cls != "MinusOneNotifyBannerWnd" {
                let mut title_buf = [0u16; 64];
                let tlen = GetWindowTextW(fg, &mut title_buf);
                let title = if tlen > 0 {
                    String::from_utf16_lossy(&title_buf[..tlen as usize])
                } else {
                    String::new()
                };
                if title != "MinusOneNotify" {
                    return true;
                }
            }
        }
        false
    }
}

pub fn activate_window(hwnd: HWND) {
    if hwnd.0.is_null() {
        return;
    }
    unsafe {
        let fg = GetForegroundWindow();
        if fg == hwnd {
            return;
        }
        let cur_tid = GetCurrentThreadId();
        let fg_tid = if !fg.0.is_null() {
            GetWindowThreadProcessId(fg, None)
        } else {
            0
        };
        let attached = if fg_tid != 0 && fg_tid != cur_tid {
            AttachThreadInput(cur_tid, fg_tid, true).as_bool()
        } else {
            false
        };
        let _ = ShowWindow(hwnd, SW_SHOW);
        let _ = SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW,
        );
        let _ = BringWindowToTop(hwnd);
        let _ = SetForegroundWindow(hwnd);
        let _ = SetFocus(hwnd);
        if attached {
            let _ = AttachThreadInput(cur_tid, fg_tid, false);
        }

        // Fallback if Windows Foreground Lock still kept an F11 fullscreen window in foreground
        // (while a fullscreen window holds foreground, DWM renders it above all HWND_TOPMOST windows):
        // emit an unassigned virtual key (0xFF) key-up to release foreground lock cleanly with zero side effects.
        if GetForegroundWindow() != hwnd {
            keybd_event(0xFF, 0, KEYEVENTF_KEYUP, 0);
            let _ = SetForegroundWindow(hwnd);
            let _ = BringWindowToTop(hwnd);
        }
    }
}

pub fn get_cursor_pos_px() -> (i32, i32) {
    unsafe {
        let mut pt = POINT::default();
        if GetCursorPos(&mut pt).is_ok() {
            (pt.x, pt.y)
        } else {
            (0, 0)
        }
    }
}

pub fn is_mouse_button_down() -> bool {
    unsafe {
        let l = (GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16) & 0x8000 != 0;
        let r = (GetAsyncKeyState(VK_RBUTTON.0 as i32) as u16) & 0x8000 != 0;
        l || r
    }
}

pub fn compute_invisible_wakeup_position_px(_win_w_px: i32, win_h_px: i32) -> (i32, i32) {
    const WAKEUP_OVERLAP_PX: i32 = 6;

    unsafe extern "system" fn enum_mon_proc(
        hmon: HMONITOR,
        _hdc: HDC,
        _rc: *mut RECT,
        lparam: LPARAM,
    ) -> BOOL {
        let list = &mut *(lparam.0 as *mut Vec<MONITORINFO>);
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if GetMonitorInfoW(hmon, &mut mi).as_bool() {
            list.push(mi);
        }
        BOOL(1)
    }

    let mut monitors: Vec<MONITORINFO> = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(
            HDC::default(),
            None,
            Some(enum_mon_proc),
            LPARAM(&mut monitors as *mut _ as isize),
        );
    }

    if monitors.is_empty() {
        return (
            1920 - WAKEUP_OVERLAP_PX,
            -win_h_px.max(420) + WAKEUP_OVERLAP_PX,
        );
    }

    let max_right = monitors
        .iter()
        .map(|m| m.rcMonitor.right)
        .max()
        .unwrap_or(1920);

    let mut top_at_max: Option<MONITORINFO> = None;
    let mut bottom_at_max: Option<MONITORINFO> = None;
    for m in monitors {
        if m.rcMonitor.right != max_right {
            continue;
        }
        top_at_max = Some(match top_at_max {
            None => m,
            Some(prev) if m.rcMonitor.top < prev.rcMonitor.top => m,
            Some(prev) => prev,
        });
        bottom_at_max = Some(match bottom_at_max {
            None => m,
            Some(prev) if m.rcMonitor.bottom > prev.rcMonitor.bottom => m,
            Some(prev) => prev,
        });
    }

    let top_m = top_at_max.unwrap();
    let bot_m = bottom_at_max.unwrap();
    if top_m.rcWork.top <= top_m.rcMonitor.top {
        (
            max_right - WAKEUP_OVERLAP_PX,
            top_m.rcMonitor.top - win_h_px + WAKEUP_OVERLAP_PX,
        )
    } else {
        (
            max_right - WAKEUP_OVERLAP_PX,
            bot_m.rcMonitor.bottom - WAKEUP_OVERLAP_PX,
        )
    }
}

pub fn move_to_invisible_wakeup_corner_and_promote(hwnd: HWND, fallback_w_px: i32, fallback_h_px: i32) {
    if hwnd.0.is_null() {
        return;
    }
    unsafe {
        let w_px = fallback_w_px.max(64);
        let h_px = fallback_h_px.max(64);

        let (x_px, y_px) = compute_invisible_wakeup_position_px(w_px, h_px);
        let _ = SetWindowPos(
            hwnd,
            HWND_BOTTOM,
            x_px,
            y_px,
            w_px,
            h_px,
            SWP_NOACTIVATE,
        );
        let _ = SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0);
        let _ = SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            x_px,
            y_px,
            w_px,
            h_px,
            SWP_NOACTIVATE | SWP_SHOWWINDOW,
        );
    }
}

pub fn move_to_docked_topmost(hwnd: HWND, left_dip: f64, top_dip: f64, width_dip: f64, height_dip: f64) {
    if hwnd.0.is_null() {
        return;
    }
    let m = primary_screen_metrics();
    let x_px = (left_dip * m.scale_x).round() as i32;
    let y_px = (top_dip * m.scale_y).round() as i32;
    let w_px = ((width_dip * m.scale_x).round() as i32).max(64);
    let h_px = ((height_dip * m.scale_y).round() as i32).max(64);
    unsafe {
        let _ = SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0);
        let _ = SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            x_px,
            y_px,
            w_px,
            h_px,
            SWP_NOACTIVATE | SWP_SHOWWINDOW,
        );
    }
}

pub fn show_notify_overlay_topmost(
    hwnd: HWND,
    left_dip: f64,
    top_dip: f64,
    width_dip: f64,
    height_dip: f64,
) {
    if hwnd.0.is_null() {
        return;
    }
    let m = primary_screen_metrics();
    let x_px = (left_dip * m.scale_x).round() as i32;
    let y_px = (top_dip * m.scale_y).round() as i32;
    let w_px = ((width_dip * m.scale_x).round() as i32).max(64);
    let h_px = ((height_dip * m.scale_y).round() as i32).max(64);
    unsafe {
        let _ = SetWindowPos(
            hwnd,
            HWND_TOPMOST,
            x_px,
            y_px,
            w_px,
            h_px,
            SWP_NOACTIVATE | SWP_SHOWWINDOW,
        );
    }
}

pub fn move_to_docked_desktop_bottom(
    hwnd: HWND,
    left_dip: f64,
    top_dip: f64,
    width_dip: f64,
    height_dip: f64,
) {
    if hwnd.0.is_null() {
        return;
    }
    let m = primary_screen_metrics();
    let x_px = (left_dip * m.scale_x).round() as i32;
    let y_px = (top_dip * m.scale_y).round() as i32;
    let w_px = ((width_dip * m.scale_x).round() as i32).max(64);
    let h_px = ((height_dip * m.scale_y).round() as i32).max(64);
    unsafe {
        // 先解除旧 owner，再以 HWND_NOTOPMOST 清除 WS_EX_TOPMOST 位，随后挂接 Progman 并压入 HWND_BOTTOM，
        // 避免已被置顶或被 SetForegroundWindow 激活过的窗口残留于普通/全屏应用窗口上方。
        let _ = SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0);
        let _ = SetWindowPos(
            hwnd,
            HWND_NOTOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
        set_desktop_owner(hwnd, true);
        // Win+D 可能先将侧滑窗最小化，恢复桌面尺寸时不要激活窗口。
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindow(hwnd, windows::Win32::UI::WindowsAndMessaging::SW_SHOWNOACTIVATE);
        }
        let _ = SetWindowPos(
            hwnd,
            HWND_BOTTOM,
            x_px,
            y_px,
            w_px,
            h_px,
            SWP_NOACTIVATE | SWP_SHOWWINDOW,
        );
    }
}

pub fn reassert_desktop_bottom(hwnd: HWND) {
    if hwnd.0.is_null() {
        return;
    }
    unsafe {
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        let is_topmost = (ex & WS_EX_TOPMOST.0) != 0;
        let cur_owner = GetWindowLongPtrW(hwnd, GWLP_HWNDPARENT);
        let progman_cls: Vec<u16> = "Progman\0".encode_utf16().collect();
        let progman = FindWindowW(PCWSTR(progman_cls.as_ptr()), PCWSTR::null()).unwrap_or_default();
        let owner_ok = !progman.0.is_null() && cur_owner == progman.0 as isize;

        if !is_topmost && owner_ok {
            send_to_desktop_bottom(hwnd);
            return;
        }

        let _ = SetWindowLongPtrW(hwnd, GWLP_HWNDPARENT, 0);
        if is_topmost {
            let _ = SetWindowPos(
                hwnd,
                HWND_NOTOPMOST,
                0,
                0,
                0,
                0,
                SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }
        set_desktop_owner(hwnd, true);
        send_to_desktop_bottom(hwnd);
    }
}

pub(crate) fn get_class_name(hwnd: HWND) -> String {
    unsafe {
        let mut buf = [0u16; 128];
        let len = GetClassNameW(hwnd, &mut buf);
        if len > 0 {
            String::from_utf16_lossy(&buf[..len as usize])
        } else {
            String::new()
        }
    }
}

fn is_desktop_icons_host(hwnd: HWND, cls: &str) -> bool {
    if cls == "Progman" || cls == "WorkerW" {
        unsafe {
            let defview: Vec<u16> = "SHELLDLL_DefView\0".encode_utf16().collect();
            if let Ok(child) = FindWindowExW(hwnd, HWND::default(), PCWSTR(defview.as_ptr()), PCWSTR::null()) {
                return !child.0.is_null();
            }
        }
    }
    false
}

pub(crate) fn is_non_app_shell_class(cls: &str) -> bool {
    matches!(
        cls,
        "Progman"
            | "WorkerW"
            | "Shell_TrayWnd"
            | "Shell_SecondaryTrayWnd"
            | "Windows.UI.Core.CoreWindow"
            | "XamlExplorerHostIslandWindow"
            | "TopLevelWindowForOverflowXamlIsland"
            | "NotifyIconOverflowWindow"
            | "MultitaskingViewFrame"
            | "#32768"
    )
}

pub(crate) fn query_process_exe_path(pid: u32) -> Result<Option<String>, bool> {
    if pid == 0 {
        return Ok(None);
    }
    unsafe {
        let handle = match OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
            .or_else(|_| OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, false, pid))
        {
            Ok(h) => h,
            Err(_) => return Err(true), // access denied -> possible anti-cheat protected game
        };
        let mut buf = [0u16; 1024];
        let len = K32GetModuleFileNameExW(handle, None, &mut buf);
        let _ = windows::Win32::Foundation::CloseHandle(handle);
        if len > 0 {
            Ok(Some(String::from_utf16_lossy(&buf[..len as usize])))
        } else {
            Ok(None)
        }
    }
}

fn is_live_wallpaper_process(pid: u32) -> bool {
    let Ok(Some(path)) = query_process_exe_path(pid) else {
        return false;
    };
    let stem = Path::new(&path)
        .file_stem()
        .map(|s| s.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    matches!(
        stem.as_str(),
        "maxdesktop"
            | "wallpaper32"
            | "wallpaper64"
            | "lively"
            | "livelywpf"
            | "rainmeter"
            | "translucenttb"
    )
}

const NON_GAME_PROCESSES: &[&str] = &[
    "explorer", "chrome", "msedge", "firefox", "brave", "opera", "vivaldi", "arc",
    "antigravity", "workbuddy-app", "code", "cursor", "windsurf", "devenv", "rider64", "idea64",
    "pycharm64", "webstorm64", "clion64", "goland64", "rustrover64", "studio64",
    "windowsterminal", "powershell", "pwsh", "cmd", "termius",
    "vlc", "potplayermini64", "potplayer", "mpv", "capcut", "obs64",
    "sodamusic", "cloudmusic", "qqmusic", "kugou", "kuwo", "spotify", "lx-music-desktop", "musicbee", "foobar2000",
    "bilibili", "douyin", "baidunetdisk", "quark", "thunder",
    "wps", "wpp", "et", "winword", "excel", "powerpnt", "onenote", "acrobat", "sumatrapdf", "foxitreader",
    "typora", "obsidian", "notion", "xmind",
    "photoshop", "illustrator", "afterfx", "premiere", "honeyview", "bandiview", "snipaste", "pixpin",
    "hbuilderx", "apifox", "postman", "navicat", "datagrip64",
    "mstsc", "todesk", "sunloginclient",
    "wechat", "weixin", "wechatappex", "qq", "tim", "dingtalk", "feishu", "lark", "wemeetapp", "zoom", "teams",
    "telegram", "slack", "discord",
    "minusone",
];

const DESKTOP_UI_CLASS_PREFIXES: &[&str] = &[
    "Chrome_WidgetWin_",
    "MozillaWindowClass",
    "CabinetWClass",
    "ExploreWClass",
    "ApplicationFrameWindow",
    "Windows.UI.Core.CoreWindow",
    "CASCADIA_HOSTING_WINDOW_CLASS",
    "ConsoleWindowClass",
    "SunAwtFrame",
    "HwndWrapper[",
    "WinUIDesktopWin32WindowClass",
    "Qt5",
    "Qt6",
    "WRY",
    "Tauri",
    "XLMAIN",
    "OpusApp",
    "PPTFrameClass",
    "screenClass",
];

const KNOWN_GAME_WINDOW_CLASSES: &[&str] = &[
    "UnrealWindow",
    "UnityWndClass",
    "SDL_app",
    "GLFW30",
    "LWJGL",
    "CryENGINE",
    "Valve001",
    "grcWindow",
    "RiotWindowClass",
    "Respawn001",
    "TankWindowClass",
    "W2ViewportClass",
];

const KNOWN_GAME_PATH_MARKERS: &[&str] = &[
    "\\steamapps\\",
    "\\wegameapps\\",
    "\\rail_apps\\",
    "\\epic games\\",
    "\\xboxgames\\",
    "\\ubisoft game launcher\\",
    "\\origin games\\",
    "\\ea games\\",
    "\\battle.net\\",
    "\\gog galaxy\\games\\",
    "\\hoyoplay\\",
    "\\genshin impact\\",
    "\\star rail\\",
    "\\wuthering waves\\",
];

const KNOWN_GAME_ENGINE_FILES: &[&str] = &[
    "UnityPlayer.dll",
    "steam_api64.dll",
    "steam_api.dll",
    "EOSSDK-Win64-Shipping.dll",
    "nvngx_dlss.dll",
    "amd_fidelityfx_dx12.dll",
    "sl.interposer.dll",
];

#[derive(Clone, Copy, PartialEq, Eq)]
enum ProcessGameEval {
    Unknown,
    DefinitelyNotGame,
    DefinitelyGame,
}

static GAME_CACHE: OnceLock<Mutex<(isize, ProcessGameEval)>> = OnceLock::new();

pub fn is_fullscreen_game_running() -> bool {
    unsafe {
        let fg = GetForegroundWindow();
        if fg.0.is_null() || IsZoomed(fg).as_bool() {
            return false;
        }
        let mut rect = RECT::default();
        if GetWindowRect(fg, &mut rect).is_err() {
            return false;
        }
        let mon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(mon, &mut mi).as_bool() {
            return false;
        }
        let covers_full = rect.left <= mi.rcMonitor.left
            && rect.top <= mi.rcMonitor.top
            && rect.right >= mi.rcMonitor.right
            && rect.bottom >= mi.rcMonitor.bottom;
        if !covers_full {
            return false;
        }

        let cls = get_class_name(fg);
        if !cls.is_empty() {
            let cls_low = cls.to_ascii_lowercase();
            for pfx in DESKTOP_UI_CLASS_PREFIXES {
                if cls_low.starts_with(&pfx.to_ascii_lowercase()) {
                    return false;
                }
            }
            for gcls in KNOWN_GAME_WINDOW_CLASSES {
                if cls.eq_ignore_ascii_case(gcls) {
                    return true;
                }
            }
        }

        let cache = GAME_CACHE.get_or_init(|| Mutex::new((0, ProcessGameEval::Unknown)));
        let eval = {
            let mut guard = cache.lock();
            if guard.0 == fg.0 as isize {
                guard.1
            } else {
                let e = inspect_process_for_game(fg);
                *guard = (fg.0 as isize, e);
                e
            }
        };

        match eval {
            ProcessGameEval::DefinitelyNotGame => return false,
            ProcessGameEval::DefinitelyGame => return true,
            ProcessGameEval::Unknown => {}
        }

        let mut ci = CURSORINFO {
            cbSize: std::mem::size_of::<CURSORINFO>() as u32,
            ..Default::default()
        };
        let cursor_hidden =
            GetCursorInfo(&mut ci).is_ok() && (ci.flags.0 & CURSOR_SHOWING.0) == 0;
        if cursor_hidden {
            return true;
        }

        if let Ok(state) = SHQueryUserNotificationState() {
            if state == QUNS_RUNNING_D3D_FULL_SCREEN {
                let style = GetWindowLongPtrW(fg, GWL_STYLE) as u32;
                if (style & WS_THICKFRAME.0) == 0 {
                    return true;
                }
            }
        }

        false
    }
}

fn inspect_process_for_game(fg: HWND) -> ProcessGameEval {
    unsafe {
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(fg, Some(&mut pid));
        if pid == 0 {
            return ProcessGameEval::Unknown;
        }

        let exe_path = match query_process_exe_path(pid) {
            Ok(Some(p)) => p,
            Ok(None) => return ProcessGameEval::Unknown,
            Err(_) => return ProcessGameEval::DefinitelyGame,
        };

        let stem = Path::new(&exe_path)
            .file_stem()
            .map(|s| s.to_string_lossy().to_ascii_lowercase())
            .unwrap_or_default();
        if NON_GAME_PROCESSES.iter().any(|&p| p == stem) {
            return ProcessGameEval::DefinitelyNotGame;
        }

        if let Ok(windir) = std::env::var("WINDIR") {
            if !windir.is_empty()
                && exe_path
                    .to_ascii_lowercase()
                    .starts_with(&windir.to_ascii_lowercase())
            {
                return ProcessGameEval::DefinitelyNotGame;
            }
        }

        let lower_path = exe_path.to_ascii_lowercase();
        for marker in KNOWN_GAME_PATH_MARKERS {
            if lower_path.contains(marker) {
                return ProcessGameEval::DefinitelyGame;
            }
        }

        if let Some(dir) = Path::new(&exe_path).parent() {
            for dll in KNOWN_GAME_ENGINE_FILES {
                if dir.join(dll).exists() {
                    return ProcessGameEval::DefinitelyGame;
                }
            }
            if lower_path.contains("\\binaries\\win64\\") {
                return ProcessGameEval::DefinitelyGame;
            }
        }

        ProcessGameEval::Unknown
    }
}

pub fn is_foreground_in_fullscreen_mode() -> bool {
    unsafe {
        let fg = GetForegroundWindow();
        if fg.0.is_null() || !IsWindowVisible(fg).as_bool() || IsIconic(fg).as_bool() {
            return false;
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(fg, Some(&mut pid));
        if pid == std::process::id() {
            return false;
        }

        let mut cloaked: i32 = 0;
        if DwmGetWindowAttribute(
            fg,
            DWMWA_CLOAKED,
            &mut cloaked as *mut _ as *mut c_void,
            std::mem::size_of::<i32>() as u32,
        )
        .is_ok()
            && cloaked != 0
        {
            return false;
        }

        let ex = GetWindowLongPtrW(fg, GWL_EXSTYLE) as u32;
        if (ex & (WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0 | WS_EX_TRANSPARENT.0)) != 0 {
            return false;
        }

        let cls = get_class_name(fg);
        if !cls.is_empty() && (is_non_app_shell_class(&cls) || is_desktop_icons_host(fg, &cls)) {
            return false;
        }

        if is_live_wallpaper_process(pid) {
            return false;
        }

        struct ZCheck {
            fg: HWND,
            desktop_above_fg: bool,
        }
        unsafe extern "system" fn z_enum(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let ctx = &mut *(lparam.0 as *mut ZCheck);
            if hwnd == ctx.fg {
                return BOOL(0);
            }
            if !IsWindowVisible(hwnd).as_bool() {
                return BOOL(1);
            }
            let cls = get_class_name(hwnd);
            if !cls.is_empty() && is_desktop_icons_host(hwnd, &cls) {
                ctx.desktop_above_fg = true;
                return BOOL(0);
            }
            BOOL(1)
        }
        let mut z = ZCheck {
            fg,
            desktop_above_fg: false,
        };
        let _ = EnumWindows(Some(z_enum), LPARAM(&mut z as *mut _ as isize));
        if z.desktop_above_fg {
            return false;
        }

        if IsZoomed(fg).as_bool() {
            return true;
        }

        let mut rect = RECT::default();
        if GetWindowRect(fg, &mut rect).is_err() {
            return false;
        }
        let mon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if !GetMonitorInfoW(mon, &mut mi).as_bool() {
            return false;
        }

        let covers_mon = rect.left <= mi.rcMonitor.left + 2
            && rect.top <= mi.rcMonitor.top + 2
            && rect.right >= mi.rcMonitor.right - 2
            && rect.bottom >= mi.rcMonitor.bottom - 2;

        let covers_work = rect.left <= mi.rcWork.left + 2
            && rect.top <= mi.rcWork.top + 2
            && rect.right >= mi.rcWork.right - 2
            && rect.bottom >= mi.rcWork.bottom - 2;

        covers_mon || covers_work
    }
}

pub fn is_area_covered_by_visible_app_window(
    left_dip: f64,
    top_dip: f64,
    width_dip: f64,
    height_dip: f64,
    min_overlap_ratio: f64,
) -> bool {
    let m = primary_screen_metrics();
    let target_l = (left_dip * m.scale_x).round() as i32;
    let target_t = (top_dip * m.scale_y).round() as i32;
    let target_r = ((left_dip + width_dip) * m.scale_x).round() as i32;
    let target_b = ((top_dip + height_dip) * m.scale_y).round() as i32;

    let target_area = ((target_r - target_l) as i64 * (target_b - target_t) as i64).max(1);
    let min_inter_area =
        ((target_area as f64) * min_overlap_ratio.clamp(0.005, 1.0)).round() as i64;
    let min_inter_area = min_inter_area.max(1);

    struct CoverCtx {
        target_l: i32,
        target_t: i32,
        target_r: i32,
        target_b: i32,
        min_inter_area: i64,
        self_pid: u32,
        covered: bool,
    }

    unsafe extern "system" fn cover_enum(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut CoverCtx);
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return BOOL(1);
        }
        let cls = get_class_name(hwnd);
        if !cls.is_empty() && is_desktop_icons_host(hwnd, &cls) {
            return BOOL(0); // stop at desktop layer
        }
        if !cls.is_empty() && is_non_app_shell_class(&cls) {
            return BOOL(1);
        }

        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == ctx.self_pid {
            return BOOL(1);
        }

        let mut cloaked: i32 = 0;
        if DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut _ as *mut c_void,
            std::mem::size_of::<i32>() as u32,
        )
        .is_ok()
            && cloaked != 0
        {
            return BOOL(1);
        }

        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        if (ex & (WS_EX_TRANSPARENT.0 | WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0)) != 0 {
            return BOOL(1);
        }

        if is_live_wallpaper_process(pid) {
            return BOOL(1);
        }

        let mut r = RECT::default();
        if GetWindowRect(hwnd, &mut r).is_err() {
            return BOOL(1);
        }

        let ix_l = ctx.target_l.max(r.left);
        let ix_t = ctx.target_t.max(r.top);
        let ix_r = ctx.target_r.min(r.right);
        let ix_b = ctx.target_b.min(r.bottom);
        if ix_r > ix_l && ix_b > ix_t {
            let inter = (ix_r - ix_l) as i64 * (ix_b - ix_t) as i64;
            if inter >= ctx.min_inter_area {
                ctx.covered = true;
                return BOOL(0);
            }
        }
        BOOL(1)
    }

    let mut ctx = CoverCtx {
        target_l,
        target_t,
        target_r,
        target_b,
        min_inter_area,
        self_pid: std::process::id(),
        covered: false,
    };
    unsafe {
        let _ = EnumWindows(Some(cover_enum), LPARAM(&mut ctx as *mut _ as isize));
    }
    ctx.covered
}

pub fn is_sidebar_occluded_or_fullscreen_present(
    sidebar_hwnd: HWND,
    left_dip: f64,
    top_dip: f64,
    width_dip: f64,
    height_dip: f64,
    min_overlap_ratio: f64,
) -> bool {
    let m = primary_screen_metrics();
    let target_l = (left_dip * m.scale_x).round() as i32;
    let target_t = (top_dip * m.scale_y).round() as i32;
    let target_r = ((left_dip + width_dip) * m.scale_x).round() as i32;
    let target_b = ((top_dip + height_dip) * m.scale_y).round() as i32;

    let target_area = ((target_r - target_l) as i64 * (target_b - target_t) as i64).max(1);
    let min_inter_area =
        ((target_area as f64) * min_overlap_ratio.clamp(0.001, 1.0)).round() as i64;
    let min_inter_area = min_inter_area.max(1);

    let sidebar_stop_hwnd = unsafe {
        if !sidebar_hwnd.0.is_null() && IsWindowVisible(sidebar_hwnd).as_bool() {
            sidebar_hwnd
        } else {
            HWND::default()
        }
    };

    struct TriggerCoverCtx {
        sidebar_hwnd: HWND,
        target_l: i32,
        target_t: i32,
        target_r: i32,
        target_b: i32,
        min_inter_area: i64,
        self_pid: u32,
        occluded: bool,
    }

    unsafe extern "system" fn trigger_cover_enum(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut TriggerCoverCtx);
        if !ctx.sidebar_hwnd.0.is_null() && hwnd == ctx.sidebar_hwnd {
            return BOOL(0);
        }
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return BOOL(1);
        }
        let cls = get_class_name(hwnd);
        if !cls.is_empty() && is_desktop_icons_host(hwnd, &cls) {
            return BOOL(0);
        }
        if !cls.is_empty() && is_non_app_shell_class(&cls) {
            return BOOL(1);
        }

        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == ctx.self_pid {
            return BOOL(1);
        }

        let mut cloaked: i32 = 0;
        if DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut _ as *mut c_void,
            std::mem::size_of::<i32>() as u32,
        )
        .is_ok()
            && cloaked != 0
        {
            return BOOL(1);
        }

        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        if (ex & WS_EX_TRANSPARENT.0) != 0 {
            return BOOL(1);
        }
        let is_tool_or_noact = (ex & (WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0)) != 0;

        if is_live_wallpaper_process(pid) {
            return BOOL(1);
        }

        let mut r = RECT::default();
        if GetWindowRect(hwnd, &mut r).is_err() {
            return BOOL(1);
        }
        let rw = (r.right - r.left).max(0) as i64;
        let rh = (r.bottom - r.top).max(0) as i64;
        if rw <= 0 || rh <= 0 {
            return BOOL(1);
        }

        let mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        let mut mi = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        let has_mon = GetMonitorInfoW(mon, &mut mi).as_bool();
        if is_tool_or_noact {
            if !has_mon {
                return BOOL(1);
            }
            let mon_area = ((mi.rcMonitor.right - mi.rcMonitor.left).max(1) as i64)
                * ((mi.rcMonitor.bottom - mi.rcMonitor.top).max(1) as i64);
            let ix_l = r.left.max(mi.rcMonitor.left);
            let ix_t = r.top.max(mi.rcMonitor.top);
            let ix_r = r.right.min(mi.rcMonitor.right);
            let ix_b = r.bottom.min(mi.rcMonitor.bottom);
            let cov = if ix_r > ix_l && ix_b > ix_t {
                (ix_r - ix_l) as i64 * (ix_b - ix_t) as i64
            } else {
                0
            };
            if cov * 100 < mon_area * 85 {
                return BOOL(1);
            }
        }

        if IsZoomed(hwnd).as_bool() {
            ctx.occluded = true;
            return BOOL(0);
        }

        if has_mon {
            let covers_mon = r.left <= mi.rcMonitor.left + 2
                && r.top <= mi.rcMonitor.top + 2
                && r.right >= mi.rcMonitor.right - 2
                && r.bottom >= mi.rcMonitor.bottom - 2;
            let covers_work = r.left <= mi.rcWork.left + 2
                && r.top <= mi.rcWork.top + 2
                && r.right >= mi.rcWork.right - 2
                && r.bottom >= mi.rcWork.bottom - 2;
            if covers_mon || covers_work {
                ctx.occluded = true;
                return BOOL(0);
            }
        }

        let ix_l = ctx.target_l.max(r.left);
        let ix_t = ctx.target_t.max(r.top);
        let ix_r = ctx.target_r.min(r.right);
        let ix_b = ctx.target_b.min(r.bottom);
        if ix_r > ix_l && ix_b > ix_t {
            let inter = (ix_r - ix_l) as i64 * (ix_b - ix_t) as i64;
            if inter >= ctx.min_inter_area {
                ctx.occluded = true;
                return BOOL(0);
            }
        }
        BOOL(1)
    }

    let mut ctx = TriggerCoverCtx {
        sidebar_hwnd: sidebar_stop_hwnd,
        target_l,
        target_t,
        target_r,
        target_b,
        min_inter_area,
        self_pid: std::process::id(),
        occluded: false,
    };
    unsafe {
        let _ = EnumWindows(Some(trigger_cover_enum), LPARAM(&mut ctx as *mut _ as isize));
    }
    ctx.occluded
}

pub fn is_window_covered_in_z_order(
    target_hwnd: HWND,
    left_dip: f64,
    top_dip: f64,
    width_dip: f64,
    height_dip: f64,
) -> bool {
    if target_hwnd.0.is_null() {
        return false;
    }
    let m = primary_screen_metrics();
    let target_l = (left_dip * m.scale_x).round() as i32;
    let target_t = (top_dip * m.scale_y).round() as i32;
    let target_r = ((left_dip + width_dip) * m.scale_x).round() as i32;
    let target_b = ((top_dip + height_dip) * m.scale_y).round() as i32;
    let target_area = ((target_r - target_l) as i64 * (target_b - target_t) as i64).max(1);
    let min_inter_area = ((target_area as f64) * 0.05).round().max(1.0) as i64;

    struct ZCovCtx {
        target_hwnd: HWND,
        target_l: i32,
        target_t: i32,
        target_r: i32,
        target_b: i32,
        min_inter_area: i64,
        self_pid: u32,
        covered: bool,
    }

    unsafe extern "system" fn zcov_enum(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let ctx = &mut *(lparam.0 as *mut ZCovCtx);
        if hwnd == ctx.target_hwnd {
            return BOOL(0);
        }
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return BOOL(1);
        }
        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == ctx.self_pid {
            return BOOL(1);
        }
        let cls = get_class_name(hwnd);
        if !cls.is_empty() && (is_non_app_shell_class(&cls) || is_desktop_icons_host(hwnd, &cls)) {
            return BOOL(1);
        }
        let mut cloaked: i32 = 0;
        if DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut _ as *mut c_void,
            std::mem::size_of::<i32>() as u32,
        )
        .is_ok()
            && cloaked != 0
        {
            return BOOL(1);
        }
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        if (ex & (WS_EX_TRANSPARENT.0 | WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0)) != 0 {
            return BOOL(1);
        }
        let mut r = RECT::default();
        if GetWindowRect(hwnd, &mut r).is_err() {
            return BOOL(1);
        }
        let ix_l = ctx.target_l.max(r.left);
        let ix_t = ctx.target_t.max(r.top);
        let ix_r = ctx.target_r.min(r.right);
        let ix_b = ctx.target_b.min(r.bottom);
        if ix_r > ix_l && ix_b > ix_t {
            let inter = (ix_r - ix_l) as i64 * (ix_b - ix_t) as i64;
            if inter >= ctx.min_inter_area {
                ctx.covered = true;
                return BOOL(0);
            }
        }
        BOOL(1)
    }

    let mut ctx = ZCovCtx {
        target_hwnd,
        target_l,
        target_t,
        target_r,
        target_b,
        min_inter_area,
        self_pid: std::process::id(),
        covered: false,
    };
    unsafe {
        let _ = EnumWindows(Some(zcov_enum), LPARAM(&mut ctx as *mut _ as isize));
    }
    ctx.covered
}

pub fn get_wallpaper_path() -> Option<String> {
    unsafe {
        let mut buf = [0u16; 1024];
        if SystemParametersInfoW(
            SPI_GETDESKWALLPAPER,
            buf.len() as u32,
            Some(buf.as_mut_ptr() as *mut c_void),
            SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        )
        .is_err()
        {
            return None;
        }
        let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        let path = String::from_utf16_lossy(&buf[..end]).trim().to_string();
        if path.is_empty() || !Path::new(&path).exists() {
            None
        } else {
            Some(path)
        }
    }
}

pub fn get_wallpaper_style_and_tile() -> (i32, bool) {
    let style_str = read_hkcu_string("Control Panel\\Desktop", "WallpaperStyle")
        .unwrap_or_else(|| "10".to_string());
    let tile_str = read_hkcu_string("Control Panel\\Desktop", "TileWallpaper")
        .unwrap_or_else(|| "0".to_string());
    let style = style_str.trim().parse::<i32>().unwrap_or(10);
    let tile = tile_str.trim() == "1";
    (style, tile)
}

fn read_hkcu_string(subkey: &str, name: &str) -> Option<String> {
    unsafe {
        let mut sk: Vec<u16> = subkey.encode_utf16().collect();
        sk.push(0);
        let mut hkey = HKEY::default();
        if RegOpenKeyExW(HKEY_CURRENT_USER, PCWSTR(sk.as_ptr()), 0, KEY_READ, &mut hkey).is_err() {
            return None;
        }
        let mut vn: Vec<u16> = name.encode_utf16().collect();
        vn.push(0);
        let mut buf = [0u16; 128];
        let mut bytes = (buf.len() * 2) as u32;
        let mut ty = REG_VALUE_TYPE::default();
        let ok = RegQueryValueExW(
            hkey,
            PCWSTR(vn.as_ptr()),
            None,
            Some(&mut ty),
            Some(buf.as_mut_ptr() as *mut u8),
            Some(&mut bytes),
        )
        .is_ok();
        let _ = RegCloseKey(hkey);
        if !ok || bytes < 2 {
            return None;
        }
        let len = (bytes as usize / 2).min(buf.len());
        let end = buf[..len].iter().position(|&c| c == 0).unwrap_or(len);
        Some(String::from_utf16_lossy(&buf[..end]))
    }
}
