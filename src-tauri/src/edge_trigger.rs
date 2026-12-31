use crate::win32::{
    get_cursor_pos_px, is_mouse_button_down, primary_screen_metrics, promote_topmost,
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
use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, GetForegroundWindow, GetWindowLongPtrW, KillTimer,
    RegisterClassExW, SetTimer, SetWindowLongPtrW, SetWindowPos, ShowWindow, UpdateLayeredWindow,
    CS_HREDRAW, CS_VREDRAW, GWLP_USERDATA, SWP_NOACTIVATE, SWP_NOZORDER, SW_HIDE,
    SW_SHOWNOACTIVATE, ULW_ALPHA, WM_DISPLAYCHANGE, WM_TIMER, WNDCLASSEXW, WS_EX_LAYERED,
    WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT, WS_POPUP,
};

const TIMER_HOVER: usize = 1;
const SAMPLE_MS: u32 = 32;
const EDGE_WIDTH_PX: i32 = 2;

#[derive(Default)]
enum Hover {
    #[default]
    Outside,
    Pending(Instant),
    BlockedUntilLeave,
}

impl Hover {
    fn sample(&mut self, inside: bool, pressed: bool, now: Instant, delay: Duration) -> bool {
        if !inside {
            *self = Self::Outside;
        } else if pressed {
            // 拖动滚动条后即使松手仍停在边缘，也必须移出再进入。
            *self = Self::BlockedUntilLeave;
        } else {
            match self {
                Self::Outside => *self = Self::Pending(now),
                Self::Pending(start) if now.duration_since(*start) >= delay => {
                    *self = Self::BlockedUntilLeave;
                    return true;
                }
                _ => {}
            }
        }
        false
    }
}

fn in_edge(x: i32, y: i32, right: i32, top: i32, bottom: i32) -> bool {
    (right - EDGE_WIDTH_PX..right).contains(&x) && (top..bottom).contains(&y)
}

struct EdgeState {
    hwnd: isize,
    delay: Duration,
    visible: bool,
    hide_indicator: bool,
    hover: Hover,
    suppressed: bool,
    last_fg_hwnd: isize,
    fg_changed_at: Option<Instant>,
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
        let state = Arc::new(Mutex::new(EdgeState {
            hwnd: 0,
            delay: Duration::from_millis(delay_ms.clamp(40, 1000) as u64),
            visible: false,
            hide_indicator: false,
            hover: Hover::Outside,
            suppressed: true,
            last_fg_hwnd: 0,
            fg_changed_at: None,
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
            let wc = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                style: CS_HREDRAW | CS_VREDRAW,
                lpfnWndProc: Some(edge_wnd_proc),
                hInstance: hinst.into(),
                lpszClassName: PCWSTR(class_name.as_ptr()),
                ..Default::default()
            };
            let _ = RegisterClassExW(&wc);

            let hwnd = CreateWindowExW(
                WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE
                    | WS_EX_TRANSPARENT,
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
        Self::reposition(&et.inner);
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
        Self::reposition(&self.inner);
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
            st.hover = Hover::Outside;
            st.suppressed = true;
            HWND(st.hwnd as *mut c_void)
        };
        unsafe {
            let _ = KillTimer(hwnd, TIMER_HOVER);
            let _ = ShowWindow(hwnd, SW_HIDE);
        }
    }

    fn reposition(state: &Mutex<EdgeState>) {
        let m = primary_screen_metrics();
        let top_safe_px = (42.0 * m.scale_y).round() as i32;
        // 这是提示条的绘制宽度，悬停判断只用最右侧两个物理像素。
        let w_px = ((12.0 * m.scale_x).round() as i32).max(12);
        let x_px = m.screen_right_px - w_px;
        let y_px = m.work_top_px + top_safe_px;
        let bottom_px = m.work_bottom_px.max(m.screen_bottom_px);
        let h_px = (bottom_px - y_px).max(120);

        let hwnd = {
            let mut st = state.lock();
            if st.win_x + st.win_w != m.screen_right_px || st.win_y != y_px {
                st.hover = Hover::Outside;
            }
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
            paint_pill_layered(state, m.scale_x);
        }
    }

    pub fn refresh_suppression_state(&self) {
        let (hwnd, sup_fn) = {
            let st = self.inner.lock();
            if st.hwnd == 0 || !st.visible {
                return;
            }
            (HWND(st.hwnd as *mut c_void), st.should_suppress.clone())
        };
        // 遮挡检测可能回调侧栏，不能持有窗口锁。
        let suppress = sup_fn();
        let cur_fg = unsafe { GetForegroundWindow().0 as isize };
        let (changed, fg_changed) = {
            let mut st = self.inner.lock();
            let fg_changed = cur_fg != 0 && cur_fg != st.last_fg_hwnd;
            if fg_changed {
                st.last_fg_hwnd = cur_fg;
                st.fg_changed_at = Some(Instant::now());
            }
            let changed = st.suppressed != suppress;
            st.suppressed = suppress;
            if suppress || (fg_changed && matches!(st.hover, Hover::Pending(_))) {
                st.hover = Hover::Outside;
            }
            (changed, fg_changed)
        };
        if changed {
            unsafe {
                if suppress {
                    let _ = KillTimer(hwnd, TIMER_HOVER);
                } else {
                    let _ = SetTimer(hwnd, TIMER_HOVER, SAMPLE_MS, None);
                }
            }
        }
        if changed || fg_changed {
            paint_pill_layered(&self.inner, primary_screen_metrics().scale_x);
            if !suppress {
                promote_topmost(hwnd);
            }
        }
    }
}

// 分层窗口始终穿透鼠标，点击和拖动直接交给下方程序。只在边缘复核遮挡状态。
fn sample_hover(state: &Mutex<EdgeState>) {
    let (x, y) = get_cursor_pos_px();
    // 高位表示仍在按下，低位辅助识别两次采样间已经松开的短按。
    let pressed = unsafe {
        let left = GetAsyncKeyState(VK_LBUTTON.0 as i32) as u16;
        let right = GetAsyncKeyState(VK_RBUTTON.0 as i32) as u16;
        (left | right) & 0x8001 != 0
    };
    let (repaint, callbacks) = {
        let mut st = state.lock();
        if !st.visible || st.suppressed {
            return;
        }
        let inside = in_edge(x, y, st.win_x + st.win_w, st.win_y, st.win_y + st.win_h);
        let cooling = st
            .fg_changed_at
            .is_some_and(|t| t.elapsed() < Duration::from_millis(200));
        let was_pending = matches!(st.hover, Hover::Pending(_));
        let delay = st.delay;
        let trigger = if cooling && !pressed && inside {
            false
        } else {
            st.hover.sample(inside, pressed, Instant::now(), delay)
        };
        let repaint = !st.hide_indicator && was_pending != matches!(st.hover, Hover::Pending(_));
        let callbacks = trigger.then(|| (st.should_suppress.clone(), st.on_triggered.clone()));
        (repaint, callbacks)
    };
    if repaint {
        paint_pill_layered(state, primary_screen_metrics().scale_x);
    }
    if let Some((suppress, trigger)) = callbacks {
        if suppress() || is_mouse_button_down() {
            return;
        }
        let (x, y) = get_cursor_pos_px();
        let still_inside = {
            let st = state.lock();
            st.visible
                && !st.suppressed
                && in_edge(x, y, st.win_x + st.win_w, st.win_y, st.win_y + st.win_h)
        };
        if still_inside {
            trigger();
        }
    }
}

unsafe extern "system" fn edge_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if msg == WM_DISPLAYCHANGE || (msg == WM_TIMER && wparam.0 == TIMER_HOVER) {
        let ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *const Mutex<EdgeState>;
        if !ptr.is_null() {
            if msg == WM_DISPLAYCHANGE {
                EdgeTriggerWindow::reposition(&*ptr);
            } else {
                sample_hover(&*ptr);
            }
        }
        return LRESULT(0);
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
    pixels.fill(0);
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
            st.suppressed, st.hide_indicator, matches!(st.hover, Hover::Pending(_)),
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
    fn only_two_physical_columns_can_start_hover() {
        for right in [1920, 2560, 3840] {
            assert!(!in_edge(right - 3, 476, right, 74, 1600));
            assert!(in_edge(right - 2, 74, right, 74, 1600));
            assert!(in_edge(right - 1, 1599, right, 74, 1600));
            assert!(!in_edge(right, 476, right, 74, 1600));
            assert!(!in_edge(right - 1, 73, right, 74, 1600));
            assert!(!in_edge(right - 1, 1600, right, 74, 1600));
        }
    }

    #[test]
    fn click_or_drag_requires_leaving_and_hovering_again() {
        for already_dragging in [false, true] {
            let start = Instant::now();
            let mut hover = Hover::Outside;
            let mut tick = |ms, inside, pressed| {
                hover.sample(
                    inside, pressed, start + Duration::from_millis(ms), Duration::from_millis(120),
                )
            };
            assert!(!tick(0, true, already_dragging));
            assert!(!tick(90, true, true));
            assert!(!tick(250, true, false));
            assert!(!tick(600, true, false));
            assert!(!tick(610, false, false));
            assert!(!tick(620, true, false));
            assert!(!tick(739, true, false));
            assert!(tick(740, true, false));
            assert!(!tick(900, true, false));
        }
    }

    #[test]
    fn leaving_before_deadline_cancels_hover() {
        let mut hover = Hover::Outside;
        let now = Instant::now();
        let delay = Duration::from_millis(120);
        assert!(!hover.sample(true, false, now, delay));
        assert!(!hover.sample(false, false, now + delay, delay));
        assert!(!hover.sample(true, false, now + delay, delay));
        assert!(hover.sample(true, false, now + delay * 2, delay));
    }

    #[test]
    fn indicator_is_visual_only() {
        let mut pixels = [0; 12 * 160];
        for hovered in [false, true] {
            draw_edge_pixels(&mut pixels, 12, 160, 1.0, false, false, hovered);
            assert!(pixels.iter().any(|&p| p != 0));
            for (suppressed, hidden) in [(false, true), (true, false), (true, true)] {
                draw_edge_pixels(&mut pixels, 12, 160, 1.0, suppressed, hidden, hovered);
                assert!(pixels.iter().all(|&p| p == 0));
            }
        }
    }

    #[test]
    #[ignore = "需要交互式 Windows 桌面，短暂创建右侧提示窗口"]
    fn edge_window_passes_clicks_through() {
        use std::sync::atomic::{AtomicBool, Ordering};
        use windows::Win32::UI::WindowsAndMessaging::{
            DestroyWindow, SendMessageW, WindowFromPoint, GWL_EXSTYLE, SBS_VERT, WINDOW_STYLE,
            WM_LBUTTONDOWN, WM_LBUTTONUP,
        };

        let triggered = Arc::new(AtomicBool::new(false));
        let flag = triggered.clone();
        let edge = EdgeTriggerWindow::create(120, || false, move || {
            flag.store(true, Ordering::SeqCst);
        });
        let (hwnd, right, y, width) = {
            let st = edge.inner.lock();
            (
                HWND(st.hwnd as *mut c_void), st.win_x + st.win_w,
                st.win_y + st.win_h / 2, st.win_w,
            )
        };
        assert!(!hwnd.0.is_null());
        unsafe {
            // 用独立滚动条验证实际命中窗口，不移动鼠标或点击用户正在浏览的页面。
            let scroll = CreateWindowExW(
                WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                windows::core::w!("SCROLLBAR"), PCWSTR::null(),
                WS_POPUP | WINDOW_STYLE(SBS_VERT as u32),
                right - width, y - 80, width, 160,
                HWND::default(), None, GetModuleHandleW(None).unwrap(), None,
            ).unwrap();
            let _ = ShowWindow(scroll, SW_SHOWNOACTIVATE);
            for hidden in [false, true] {
                edge.show(hidden);
                assert_ne!(GetWindowLongPtrW(hwnd, GWL_EXSTYLE) & WS_EX_TRANSPARENT.0 as isize, 0);
                for x in right - width..right {
                    assert_eq!(WindowFromPoint(POINT { x, y }), scroll);
                }
                SendMessageW(hwnd, WM_LBUTTONDOWN, WPARAM(0), LPARAM(0));
                SendMessageW(hwnd, WM_LBUTTONUP, WPARAM(0), LPARAM(0));
                assert!(!triggered.load(Ordering::SeqCst));
                edge.hide();
            }
            DestroyWindow(scroll).unwrap();
        }
    }

    #[test]
    #[ignore = "需要交互式 Windows 桌面，测试隐藏提示条的原生定时器"]
    fn hidden_edge_timer_triggers_on_hover() {
        use std::sync::atomic::{AtomicBool, Ordering};
        use windows::Win32::UI::WindowsAndMessaging::{
            DispatchMessageW, PeekMessageW, MSG, PM_REMOVE,
        };

        let triggered = Arc::new(AtomicBool::new(false));
        let flag = triggered.clone();
        let edge = EdgeTriggerWindow::create(120, || false, move || {
            flag.store(true, Ordering::SeqCst);
        });
        edge.show(true);
        let hwnd = HWND(edge.inner.lock().hwnd as *mut c_void);
        let mut msg = MSG::default();
        let start = Instant::now();
        while !triggered.load(Ordering::SeqCst) && start.elapsed() < Duration::from_secs(2) {
            if unsafe { PeekMessageW(&mut msg, hwnd, WM_TIMER, WM_TIMER, PM_REMOVE).as_bool() } {
                // 把测试边界放到当前光标处，避免挪动用户鼠标或唤出已安装的侧栏。
                let (x, y) = get_cursor_pos_px();
                {
                    let mut st = edge.inner.lock();
                    st.win_x = x + 1 - st.win_w;
                    st.win_y = y - st.win_h / 2;
                }
                unsafe { DispatchMessageW(&msg) };
            }
            std::thread::sleep(Duration::from_millis(5));
        }
        edge.hide();
        assert!(triggered.load(Ordering::SeqCst));
        assert!(start.elapsed() >= Duration::from_millis(120));
    }
}
