use crate::win32::{
    get_cursor_pos_px, is_mouse_button_down, primary_screen_metrics, promote_topmost,
    set_click_through,
};
use parking_lot::Mutex;
use std::ffi::c_void;
use std::ptr::null_mut;
use std::sync::Arc;
use std::time::{Duration, Instant};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, SIZE, WPARAM};
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, DeleteDC, DeleteObject, SelectObject, AC_SRC_ALPHA,
    AC_SRC_OVER, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, BLENDFUNCTION, DIB_RGB_COLORS, HDC,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Controls::WM_MOUSELEAVE;
use windows::Win32::UI::Input::KeyboardAndMouse::{TrackMouseEvent, TME_LEAVE, TRACKMOUSEEVENT};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, GetForegroundWindow, GetWindowLongPtrW, KillTimer, LoadCursorW,
    RegisterClassExW, SetTimer, SetWindowLongPtrW, SetWindowPos, ShowWindow, UpdateLayeredWindow,
    CS_HREDRAW, CS_VREDRAW, GWLP_USERDATA, IDC_HAND, SWP_NOACTIVATE, SWP_NOZORDER, SW_HIDE,
    SW_SHOWNOACTIVATE, ULW_ALPHA, WM_LBUTTONUP, WM_MOUSEMOVE, WM_SETCURSOR, WM_TIMER, WNDCLASSEXW,
    WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
};

const TIMER_HOVER: usize = 1;

struct EdgeState {
    hwnd: isize,
    delay_ms: u32,
    visible: bool,
    hide_indicator: bool,
    hovered: bool,
    tracking_leave: bool,
    cursor_at_edge_active: bool,
    hover_timer_active: bool,
    suppressed: bool,
    last_fg_hwnd: isize,
    fg_changed_at: Option<Instant>,
    prev_cx: i32,
    win_x: i32,
    win_y: i32,
    win_w: i32,
    win_h: i32,
    should_suppress: Arc<dyn Fn() -> bool + Send + Sync>,
    on_triggered: Arc<dyn Fn() + Send + Sync>,
}

#[derive(Clone)]
pub struct EdgeTriggerWindow {
    inner: Arc<Mutex<EdgeState>>,
}

impl EdgeTriggerWindow {
    pub fn create(
        delay_ms: i32,
        should_suppress: impl Fn() -> bool + Send + Sync + 'static,
        on_triggered: impl Fn() + Send + Sync + 'static,
    ) -> Self {
        let clamped_delay = delay_ms.clamp(40, 1000) as u32;
        let state = Arc::new(Mutex::new(EdgeState {
            hwnd: 0,
            delay_ms: clamped_delay,
            visible: false,
            hide_indicator: false,
            hovered: false,
            tracking_leave: false,
            cursor_at_edge_active: false,
            hover_timer_active: false,
            suppressed: false,
            last_fg_hwnd: 0,
            fg_changed_at: None,
            prev_cx: 0,
            win_x: 0,
            win_y: 0,
            win_w: 8,
            win_h: 400,
            should_suppress: Arc::new(should_suppress),
            on_triggered: Arc::new(on_triggered),
        }));

        unsafe {
            let hinst = GetModuleHandleW(PCWSTR::null()).unwrap_or_default();
            let class_name: Vec<u16> = "MinusOneEdgeTriggerWnd\0".encode_utf16().collect();
            let hand_cursor = LoadCursorW(None, IDC_HAND).unwrap_or_default();
            let wc = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                style: CS_HREDRAW | CS_VREDRAW,
                lpfnWndProc: Some(edge_wnd_proc),
                hInstance: hinst.into(),
                hCursor: hand_cursor,
                lpszClassName: PCWSTR(class_name.as_ptr()),
                ..Default::default()
            };
            let _ = RegisterClassExW(&wc);

            let hwnd = CreateWindowExW(
                WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                PCWSTR(class_name.as_ptr()),
                PCWSTR::null(),
                WS_POPUP,
                0,
                0,
                8,
                400,
                HWND::default(),
                None,
                hinst,
                None,
            )
            .unwrap_or_default();

            if !hwnd.0.is_null() {
                let raw_arc = Arc::into_raw(state.clone());
                let _ = SetWindowLongPtrW(hwnd, GWLP_USERDATA, raw_arc as isize);
                state.lock().hwnd = hwnd.0 as isize;
            }
        }

        let et = Self { inner: state };
        et.reposition();
        et
    }

    pub fn show(&self, hide_indicator: bool) {
        let hwnd = {
            let mut st = self.inner.lock();
            if st.hwnd == 0 {
                return;
            }
            st.visible = true;
            st.hide_indicator = hide_indicator;
            HWND(st.hwnd as *mut c_void)
        };
        self.reposition();
        self.refresh_suppression_state();
        unsafe {
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            promote_topmost(hwnd);
        }
    }

    pub fn hide(&self) {
        let hwnd = {
            let mut st = self.inner.lock();
            if st.hwnd == 0 {
                return;
            }
            st.visible = false;
            st.tracking_leave = false;
            st.hovered = false;
            st.cursor_at_edge_active = false;
            st.hover_timer_active = false;
            HWND(st.hwnd as *mut c_void)
        };
        unsafe {
            let _ = KillTimer(hwnd, TIMER_HOVER);
            let _ = ShowWindow(hwnd, SW_HIDE);
        }
    }

    pub fn reposition(&self) {
        let m = primary_screen_metrics();
        let top_safe_px = (42.0 * m.scale_y).round() as i32;
        let w_px = ((12.0 * m.scale_x).round() as i32).max(12);
        let x_px = m.screen_right_px - w_px;
        let y_px = m.work_top_px + top_safe_px;
        let bottom_px = m.work_bottom_px.max(m.screen_bottom_px);
        let h_px = (bottom_px - y_px).max(120);

        let hwnd = {
            let mut st = self.inner.lock();
            st.win_x = x_px;
            st.win_y = y_px;
            st.win_w = w_px;
            st.win_h = h_px;
            HWND(st.hwnd as *mut c_void)
        };

        if !hwnd.0.is_null() {
            unsafe {
                let _ = SetWindowPos(
                    hwnd,
                    HWND::default(),
                    x_px,
                    y_px,
                    w_px,
                    h_px,
                    SWP_NOZORDER | SWP_NOACTIVATE,
                );
            }
            paint_pill_layered(&self.inner, m.scale_x);
        }
    }

    pub fn refresh_suppression_state(&self) {
        let (hwnd, visible, delay_ms, sup_fn) = {
            let st = self.inner.lock();
            if st.hwnd == 0 || !st.visible {
                return;
            }
            (
                HWND(st.hwnd as *mut c_void),
                st.visible,
                st.delay_ms,
                st.should_suppress.clone(),
            )
        };
        if !visible {
            return;
        }
        // Evaluate outside self.inner.lock() to prevent lock-order inversion or reentrancy deadlocks
        let suppress = sup_fn();
        let cur_fg = unsafe { GetForegroundWindow().0 as isize };

        let m = primary_screen_metrics();
        if suppress {
            let changed = {
                let mut st = self.inner.lock();
                if cur_fg != 0 {
                    st.last_fg_hwnd = cur_fg;
                }
                if st.hover_timer_active {
                    unsafe {
                        let _ = KillTimer(hwnd, TIMER_HOVER);
                    }
                    st.hover_timer_active = false;
                }
                st.cursor_at_edge_active = false;
                st.hovered = false;
                let ch = !st.suppressed;
                st.suppressed = true;
                ch
            };
            set_click_through(hwnd, true);
            if changed {
                paint_pill_layered(&self.inner, m.scale_x);
            }
            return;
        }

        let need_promote = {
            let mut st = self.inner.lock();
            let fg_changed = cur_fg != 0 && cur_fg != st.last_fg_hwnd;
            if cur_fg != 0 {
                st.last_fg_hwnd = cur_fg;
            }
            if fg_changed {
                st.fg_changed_at = Some(Instant::now());
            }
            let was_sup = st.suppressed;
            was_sup || fg_changed
        };
        set_click_through(hwnd, false);
        if need_promote {
            promote_topmost(hwnd);
        }

        let (cx, cy) = get_cursor_pos_px();
        let min_y = m.work_top_px + (42.0 * m.scale_y).round() as i32;
        let max_y = m.work_bottom_px.max(m.screen_bottom_px);
        let edge_tol_px = ((12.0 * m.scale_x).round() as i32).max(12);
        let leave_tol_px = ((36.0 * m.scale_x).round() as i32).max(36);
        let swipe_delta_px = ((10.0 * m.scale_x).round() as i32).max(10);
        let mouse_down = is_mouse_button_down();
        let at_right_edge = !mouse_down
            && cx >= m.screen_right_px - edge_tol_px
            && cx <= m.screen_right_px + 4
            && cy >= min_y
            && cy <= max_y;

        let mut repaint = false;
        {
            let mut st = self.inner.lock();
            let in_fg_cooldown = st
                .fg_changed_at
                .map(|t| t.elapsed() < Duration::from_millis(200))
                .unwrap_or(false);
            let dx = if in_fg_cooldown { 0 } else { cx - st.prev_cx };
            st.prev_cx = cx;
            if st.suppressed {
                st.suppressed = false;
                repaint = true;
            }
            if at_right_edge && !in_fg_cooldown {
                if !st.cursor_at_edge_active && !st.hover_timer_active {
                    st.cursor_at_edge_active = true;
                    st.hovered = true;
                    st.hover_timer_active = true;
                    // Fast trigger on intentional rightward swipe, normal delay on slow hover
                    let fast_delay = if dx >= swipe_delta_px {
                        40
                    } else {
                        delay_ms.min(85)
                    };
                    unsafe {
                        let _ = SetTimer(hwnd, TIMER_HOVER, fast_delay, None);
                    }
                    repaint |= !st.hide_indicator;
                }
            } else if st.cursor_at_edge_active && (mouse_down || cx < m.screen_right_px - leave_tol_px) {
                st.cursor_at_edge_active = false;
                st.hovered = false;
                if st.hover_timer_active {
                    unsafe {
                        let _ = KillTimer(hwnd, TIMER_HOVER);
                    }
                    st.hover_timer_active = false;
                }
                repaint |= !st.hide_indicator;
            }
        }

        if repaint {
            paint_pill_layered(&self.inner, m.scale_x);
        }
    }
}

unsafe extern "system" fn edge_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    let ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *const Mutex<EdgeState>;
    if ptr.is_null() {
        return DefWindowProcW(hwnd, msg, wparam, lparam);
    }
    let state_mutex = &*ptr;

    match msg {
        WM_SETCURSOR => {
            if let Ok(cur) = LoadCursorW(None, IDC_HAND) {
                windows::Win32::UI::WindowsAndMessaging::SetCursor(cur);
                return LRESULT(1);
            }
        }
        WM_MOUSEMOVE => {
            // 进入触发区域时复核一次，避免每个像素移动都重新枚举窗口。
            let sup_fn = {
                let st = state_mutex.lock();
                if !st.visible || (st.tracking_leave && st.hover_timer_active) {
                    return LRESULT(0);
                }
                st.should_suppress.clone()
            };
            if !sup_fn() && !is_mouse_button_down() {
                let mut repaint = false;
                {
                    let mut st = state_mutex.lock();
                    if !st.tracking_leave {
                        let mut tme = TRACKMOUSEEVENT {
                            cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32,
                            dwFlags: TME_LEAVE,
                            hwndTrack: hwnd,
                            dwHoverTime: 0,
                        };
                        let _ = TrackMouseEvent(&mut tme);
                        st.tracking_leave = true;
                    }
                    if !st.hovered || !st.hover_timer_active {
                        st.hovered = true;
                        st.hover_timer_active = true;
                        let (cx, _) = get_cursor_pos_px();
                        let fast = cx - st.prev_cx >= 10 && st.fg_changed_at
                            .map_or(true, |t| t.elapsed() >= Duration::from_millis(200));
                        st.prev_cx = cx;
                        let delay = if fast { 40 } else { st.delay_ms };
                        let _ = SetTimer(hwnd, TIMER_HOVER, delay, None);
                        repaint = !st.hide_indicator;
                    }
                }
                if repaint {
                    let m = primary_screen_metrics();
                    paint_pill_layered(state_mutex, m.scale_x);
                }
            }
            return LRESULT(0);
        }
        WM_MOUSELEAVE => {
            let m = primary_screen_metrics();
            let (cx, _) = get_cursor_pos_px();
            let leave_tol_px = ((36.0 * m.scale_x).round() as i32).max(36);
            let really_left = cx < m.screen_right_px - leave_tol_px;
            let mut repaint = false;
            {
                let mut st = state_mutex.lock();
                st.tracking_leave = false;
                if really_left {
                    st.cursor_at_edge_active = false;
                    if st.hover_timer_active {
                        let _ = KillTimer(hwnd, TIMER_HOVER);
                        st.hover_timer_active = false;
                    }
                    if st.hovered {
                        st.hovered = false;
                        repaint = !st.hide_indicator;
                    }
                }
            }
            if repaint {
                paint_pill_layered(state_mutex, m.scale_x);
            }
            return LRESULT(0);
        }
        WM_LBUTTONUP => {
            let (sup_fn, trig_fn) = {
                let mut st = state_mutex.lock();
                if st.hover_timer_active {
                    let _ = KillTimer(hwnd, TIMER_HOVER);
                    st.hover_timer_active = false;
                }
                (st.should_suppress.clone(), st.on_triggered.clone())
            };
            // IMPORTANT: invoke callbacks AFTER releasing state_mutex to avoid reentrant UI-thread deadlock!
            if !sup_fn() {
                trig_fn();
            }
            return LRESULT(0);
        }
        WM_TIMER => {
            let id = wparam.0;
            if id == TIMER_HOVER {
                let (sup_fn, trig_fn) = {
                    let mut st = state_mutex.lock();
                    let _ = KillTimer(hwnd, TIMER_HOVER);
                    st.hover_timer_active = false;
                    st.cursor_at_edge_active = false;
                    (st.should_suppress.clone(), st.on_triggered.clone())
                };
                // IMPORTANT: invoke callbacks AFTER releasing state_mutex to avoid reentrant UI-thread deadlock!
                let (cx, cy) = get_cursor_pos_px();
                let inside = {
                    let st = state_mutex.lock();
                    st.visible && cx >= st.win_x - 2 * st.win_w && cx <= st.win_x + st.win_w + 4
                        && cy >= st.win_y && cy < st.win_y + st.win_h
                };
                if inside && !is_mouse_button_down() && !sup_fn() {
                    trig_fn();
                }
            }
            return LRESULT(0);
        }
        _ => {}
    }

    DefWindowProcW(hwnd, msg, wparam, lparam)
}

fn draw_edge_pixels(
    pixels: &mut [u32],
    w: i32,
    h: i32,
    scale: f64,
    suppressed: bool,
    hide_indicator: bool,
    hovered: bool,
) {
    // 隐藏提示条时保留 1/255 的透明度，让整个感应区仍能接收鼠标事件。
    pixels.fill(if suppressed { 0 } else { 0x01000000 });
    if !suppressed && !hide_indicator {
        let pill_w = (7.0 * scale).max(3.0);
        let pill_h = (if hovered { 96.0 } else { 76.0 }) * scale;
        let margin_r = 1.5 * scale;
        let radius = (4.0 * scale).min(pill_w * 0.5);
        let alpha_max: f64 = if hovered { 140.0 } else { 77.0 };

        let cx = (w as f64) - margin_r - pill_w * 0.5;
        let cy = (h as f64) * 0.5;
        let half_w = pill_w * 0.5;
        let half_h = pill_h * 0.5;

        let y0 = ((cy - half_h - 2.0).floor() as i32).max(0);
        let y1 = ((cy + half_h + 2.0).ceil() as i32).min(h);
        for py in y0..y1 {
            for px in 0..w {
                let dx = ((px as f64 + 0.5) - cx).abs() - (half_w - radius).max(0.0);
                let dy = ((py as f64 + 0.5) - cy).abs() - (half_h - radius).max(0.0);
                let dist = (dx.max(0.0).hypot(dy.max(0.0)) + dx.min(0.0).max(dy.min(0.0)))
                    - radius;
                let cov = (0.5 - dist).clamp(0.0, 1.0);
                if cov > 0.0 {
                    let a = (alpha_max * cov).round().clamp(1.0, 255.0) as u32;
                    // 白色预乘透明度后，三个颜色通道均等于透明度。
                    pixels[(py * w + px) as usize] = (a << 24) | (a << 16) | (a << 8) | a;
                }
            }
        }
    }
}

fn paint_pill_layered(state: &Mutex<EdgeState>, scale: f64) {
    let (hwnd, win_x, win_y, w, h, suppressed, hide_indicator, hovered) = {
        let st = state.lock();
        (
            HWND(st.hwnd as *mut c_void), st.win_x, st.win_y, st.win_w, st.win_h,
            st.suppressed, st.hide_indicator, st.hovered,
        )
    };
    if hwnd.0.is_null() || w <= 0 || h <= 0 {
        return;
    }

    unsafe {
        let mem_dc = CreateCompatibleDC(HDC::default());
        if mem_dc.is_invalid() {
            return;
        }

        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: w,
                biHeight: -h, // top-down
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };

        let mut bits_ptr: *mut c_void = null_mut();
        let Ok(hbmp) = CreateDIBSection(mem_dc, &bmi, DIB_RGB_COLORS, &mut bits_ptr, None, 0)
        else {
            let _ = DeleteDC(mem_dc);
            return;
        };
        if hbmp.is_invalid() || bits_ptr.is_null() {
            let _ = DeleteDC(mem_dc);
            return;
        }

        let old = SelectObject(mem_dc, hbmp);
        let pixels = std::slice::from_raw_parts_mut(bits_ptr as *mut u32, (w * h) as usize);

        draw_edge_pixels(pixels, w, h, scale, suppressed, hide_indicator, hovered);

        let dst_pt = POINT { x: win_x, y: win_y };
        let sz = SIZE { cx: w, cy: h };
        let src_pt = POINT { x: 0, y: 0 };
        let blend = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8,
            BlendFlags: 0,
            SourceConstantAlpha: 255,
            AlphaFormat: AC_SRC_ALPHA as u8,
        };

        let _ = UpdateLayeredWindow(
            hwnd,
            HDC::default(),
            Some(&dst_pt),
            Some(&sz),
            mem_dc,
            Some(&src_pt),
            COLORREF(0),
            Some(&blend),
            ULW_ALPHA,
        );

        let _ = SelectObject(mem_dc, old);
        let _ = DeleteObject(hbmp);
        let _ = DeleteDC(mem_dc);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hidden_indicator_preserves_hit_testing_even_on_hover() {
        let mut pixels = [0; 12 * 160];
        for hovered in [false, true] {
            draw_edge_pixels(&mut pixels, 12, 160, 1.0, false, false, hovered);
            assert!(pixels.iter().any(|&p| p > 0x01000000));
            draw_edge_pixels(&mut pixels, 12, 160, 1.0, false, true, hovered);
            assert!(pixels.iter().all(|&p| p == 0x01000000));
            for hidden in [false, true] {
                draw_edge_pixels(&mut pixels, 12, 160, 1.0, true, hidden, hovered);
                assert!(pixels.iter().all(|&p| p == 0));
            }
        }
    }

    #[test]
    #[ignore = "需要交互式 Windows 桌面，短暂创建右侧感应窗口"]
    fn hidden_edge_window_receives_mouse_events() {
        use std::sync::atomic::{AtomicBool, Ordering};
        use windows::Win32::UI::WindowsAndMessaging::{SendMessageW, WindowFromPoint};

        let triggered = Arc::new(AtomicBool::new(false));
        let flag = triggered.clone();
        let edge = EdgeTriggerWindow::create(120, || false, move || {
            flag.store(true, Ordering::SeqCst);
        });
        edge.show(true);
        let (hwnd, point) = {
            let st = edge.inner.lock();
            assert!(st.hide_indicator && !st.suppressed);
            let point = POINT { x: st.win_x + st.win_w - 1, y: st.win_y + st.win_h / 2 };
            (HWND(st.hwnd as *mut c_void), point)
        };
        assert!(!hwnd.0.is_null());
        unsafe {
            assert_eq!(WindowFromPoint(point), hwnd);
            SendMessageW(hwnd, WM_MOUSEMOVE, WPARAM(0), LPARAM(0));
            assert!(edge.inner.lock().hover_timer_active);
            SendMessageW(hwnd, WM_LBUTTONUP, WPARAM(0), LPARAM(0));
            assert!(triggered.load(Ordering::SeqCst));
            edge.hide();
            assert_ne!(WindowFromPoint(point), hwnd);
        }
    }
}
