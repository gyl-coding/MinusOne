use crate::models::{AppSettings, EffectiveTheme};
use crate::win32::{is_fullscreen_game_running, primary_screen_metrics, promote_topmost};
use parking_lot::Mutex;
use std::ffi::c_void;
use std::ptr::null_mut;
use std::sync::Arc;
use std::time::Instant;
use windows::core::PCWSTR;
use windows::Win32::Foundation::{COLORREF, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM};
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, CreateDIBSection, CreateFontW, DeleteDC, DeleteObject, DrawTextW,
    SelectObject, SetBkMode, SetTextColor, AC_SRC_ALPHA, AC_SRC_OVER, BITMAPINFO, BITMAPINFOHEADER,
    BI_RGB, BLENDFUNCTION, CLEARTYPE_QUALITY, CLIP_DEFAULT_PRECIS, DEFAULT_CHARSET, DEFAULT_PITCH,
    DIB_RGB_COLORS, DT_CALCRECT, DT_END_ELLIPSIS, DT_NOPREFIX, DT_RIGHT, DT_SINGLELINE,
    DT_WORDBREAK, FF_DONTCARE, FW_NORMAL, FW_SEMIBOLD, HDC, OUT_DEFAULT_PRECIS, TRANSPARENT,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::UI::Controls::WM_MOUSELEAVE;
use windows::Win32::UI::Input::KeyboardAndMouse::{TrackMouseEvent, TME_LEAVE, TRACKMOUSEEVENT};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateWindowExW, DefWindowProcW, DestroyWindow, GetWindowLongPtrW, KillTimer, LoadCursorW,
    PostMessageW, RegisterClassExW, SetTimer, SetWindowLongPtrW, ShowWindow, UpdateLayeredWindow,
    CS_HREDRAW, CS_VREDRAW, GWLP_USERDATA, IDC_HAND, SW_SHOWNOACTIVATE, ULW_ALPHA, WM_APP,
    WM_DESTROY, WM_LBUTTONUP, WM_MOUSEMOVE, WM_SETCURSOR, WM_TIMER, WNDCLASSEXW, WS_EX_LAYERED,
    WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_POPUP,
};

const MAX_VISIBLE_BANNERS: usize = 4;
const CARD_WIDTH_DIP: f64 = 336.0;
const SHADOW_MARGIN_DIP: f64 = 14.0;
const EDGE_GAP_RIGHT_DIP: f64 = 4.0;
const EDGE_GAP_VERTICAL_DIP: f64 = 10.0;
const STACK_SPACING_DIP: f64 = 2.0;

const TIMER_ANIM: usize = 10;
const WM_SPAWN_BANNER: u32 = WM_APP + 41;

struct SpawnReq {
    title: String,
    body: String,
    category: String,
    theme: EffectiveTheme,
    duration_seconds: i32,
    show_details: bool,
    bottom_right: bool,
}

struct BannerInstance {
    hwnd: isize,
    win_x: i32,
    win_y: f64,
    start_y: f64,
    target_y: f64,
    y_anim_start: Option<Instant>,
    win_w: i32,
    win_h: i32,
    close_rect: RECT,
    close_hovered: bool,
    hovered: bool,
    tracking_leave: bool,
    created_at: Instant,
    active_elapsed_ms: u64,
    last_tick: Instant,
    auto_close_ms: Option<u64>,
    closing_at: Option<Instant>,
    // Pre-rendered card ARGB pixels (unshifted)
    base_pixels: Vec<u32>,
    base_pixels_close_hover: Vec<u32>,
}

#[derive(Clone)]
pub struct NotificationService {
    dispatcher_hwnd: Arc<Mutex<isize>>,
    banners: Arc<Mutex<Vec<Arc<Mutex<BannerInstance>>>>>,
}

impl NotificationService {
    pub fn new() -> Self {
        let svc = Self {
            dispatcher_hwnd: Arc::new(Mutex::new(0)),
            banners: Arc::new(Mutex::new(Vec::new())),
        };
        svc.init_dispatcher_window();
        svc
    }

    fn init_dispatcher_window(&self) {
        unsafe {
            let hinst = GetModuleHandleW(PCWSTR::null()).unwrap_or_default();
            let disp_cls: Vec<u16> = "MinusOneNotifyDispWnd\0".encode_utf16().collect();
            let banner_cls: Vec<u16> = "MinusOneNotifyBannerWnd\0".encode_utf16().collect();
            let hand_cursor = LoadCursorW(None, IDC_HAND).unwrap_or_default();

            let wc_disp = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                lpfnWndProc: Some(disp_wnd_proc),
                hInstance: hinst.into(),
                lpszClassName: PCWSTR(disp_cls.as_ptr()),
                ..Default::default()
            };
            let _ = RegisterClassExW(&wc_disp);

            let wc_banner = WNDCLASSEXW {
                cbSize: std::mem::size_of::<WNDCLASSEXW>() as u32,
                style: CS_HREDRAW | CS_VREDRAW,
                lpfnWndProc: Some(banner_wnd_proc),
                hInstance: hinst.into(),
                hCursor: hand_cursor,
                lpszClassName: PCWSTR(banner_cls.as_ptr()),
                ..Default::default()
            };
            let _ = RegisterClassExW(&wc_banner);

            let hwnd = CreateWindowExW(
                WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                PCWSTR(disp_cls.as_ptr()),
                PCWSTR::null(),
                WS_POPUP,
                0,
                0,
                0,
                0,
                HWND::default(),
                None,
                hinst,
                None,
            )
            .unwrap_or_default();

            if !hwnd.0.is_null() {
                let boxed = Box::new(self.clone());
                let _ = SetWindowLongPtrW(hwnd, GWLP_USERDATA, Box::into_raw(boxed) as isize);
                *self.dispatcher_hwnd.lock() = hwnd.0 as isize;
            }
        }
    }

    pub fn show(
        &self,
        settings: &AppSettings,
        theme: EffectiveTheme,
        title: &str,
        body: &str,
        category: &str,
        bypass_enable_check: bool,
    ) {
        if !bypass_enable_check {
            if !settings.notifications_enabled {
                return;
            }
            if settings.game_mode_enabled && is_fullscreen_game_running() {
                return;
            }
        }

        let dhwnd = *self.dispatcher_hwnd.lock();
        if dhwnd == 0 {
            return;
        }

        let req = Box::new(SpawnReq {
            title: if title.trim().is_empty() {
                "MinusOne 提醒".to_string()
            } else {
                title.trim().to_string()
            },
            body: if body.trim().is_empty() {
                "时间到了".to_string()
            } else {
                body.trim().to_string()
            },
            category: category.trim().to_ascii_lowercase(),
            theme,
            duration_seconds: settings.notification_duration_seconds.clamp(0, 31),
            show_details: settings.notification_show_details,
            bottom_right: settings
                .notification_position
                .eq_ignore_ascii_case("BottomRight"),
        });

        unsafe {
            let _ = PostMessageW(
                HWND(dhwnd as *mut c_void),
                WM_SPAWN_BANNER,
                WPARAM(Box::into_raw(req) as usize),
                LPARAM(0),
            );
        }
    }

    fn spawn_on_ui_thread(&self, req: SpawnReq) {
        // Evict oldest active banner if >= MAX_VISIBLE_BANNERS
        {
            let list = self.banners.lock();
            let active_non_closing: Vec<_> = list
                .iter()
                .filter(|b| b.lock().closing_at.is_none())
                .cloned()
                .collect();
            if active_non_closing.len() >= MAX_VISIBLE_BANNERS {
                if let Some(oldest) = active_non_closing.first() {
                    let mut ob = oldest.lock();
                    if ob.closing_at.is_none() {
                        ob.closing_at = Some(Instant::now());
                    }
                }
            }
        }

        let m = primary_screen_metrics();
        let scale = m.scale_x;
        let display_body = if req.show_details {
            req.body.clone()
        } else {
            "您有一条新的提醒通知".to_string()
        };
        let time_label = if req.duration_seconds >= 31 {
            "常驻"
        } else {
            "现在"
        };

        let (win_w, win_h, close_rect, base_normal, base_hover) = render_banner_bitmaps(
            &req.title,
            &display_body,
            time_label,
            &req.category,
            req.theme,
            scale,
        );

        let win_x =
            ((m.work_right_dip - (CARD_WIDTH_DIP + SHADOW_MARGIN_DIP * 2.0) - EDGE_GAP_RIGHT_DIP)
                * scale)
                .round() as i32;

        let auto_close_ms = if req.duration_seconds >= 31 {
            None
        } else if req.duration_seconds <= 0 {
            Some(650)
        } else {
            Some((req.duration_seconds as u64) * 1000)
        };

        unsafe {
            let hinst = GetModuleHandleW(PCWSTR::null()).unwrap_or_default();
            let banner_cls: Vec<u16> = "MinusOneNotifyBannerWnd\0".encode_utf16().collect();
            let hwnd = CreateWindowExW(
                WS_EX_LAYERED | WS_EX_TOPMOST | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                PCWSTR(banner_cls.as_ptr()),
                PCWSTR::null(),
                WS_POPUP,
                win_x,
                0,
                win_w,
                win_h,
                HWND::default(),
                None,
                hinst,
                None,
            )
            .unwrap_or_default();

            if hwnd.0.is_null() {
                return;
            }

            let now = Instant::now();
            let inst = Arc::new(Mutex::new(BannerInstance {
                hwnd: hwnd.0 as isize,
                win_x,
                win_y: 0.0,
                start_y: 0.0,
                target_y: 0.0,
                y_anim_start: None,
                win_w,
                win_h,
                close_rect,
                close_hovered: false,
                hovered: false,
                tracking_leave: false,
                created_at: now,
                active_elapsed_ms: 0,
                last_tick: now,
                auto_close_ms,
                closing_at: None,
                base_pixels: base_normal,
                base_pixels_close_hover: base_hover,
            }));

            self.banners.lock().push(inst.clone());
            self.reflow_stack(req.bottom_right, Some(hwnd.0 as isize));

            let ctx = Box::new(BannerWndCtx {
                svc: self.clone(),
                inst: inst.clone(),
                bottom_right: req.bottom_right,
            });
            let _ = SetWindowLongPtrW(hwnd, GWLP_USERDATA, Box::into_raw(ctx) as isize);

            present_banner_frame(&inst.lock(), scale);
            let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
            promote_topmost(hwnd);
            let _ = SetTimer(hwnd, TIMER_ANIM, 16, None);
        }
    }

    fn reflow_stack(&self, bottom_right: bool, newly_added_hwnd: Option<isize>) {
        let m = primary_screen_metrics();
        let scale = m.scale_y;
        let gap_v = EDGE_GAP_VERTICAL_DIP * scale;
        let spacing = STACK_SPACING_DIP * scale;

        let list = self.banners.lock();
        let mut cursor_y = if bottom_right {
            m.work_bottom_px as f64 - gap_v
        } else {
            m.work_top_px as f64 + gap_v
        };

        for b in list.iter() {
            let mut guard = b.lock();
            if guard.closing_at.is_some() {
                continue;
            }
            let h = guard.win_h as f64;
            let target = if bottom_right {
                cursor_y - h
            } else {
                cursor_y
            };
            if Some(guard.hwnd) == newly_added_hwnd {
                guard.win_y = target;
                guard.start_y = target;
                guard.target_y = target;
                guard.y_anim_start = None;
            } else if (guard.target_y - target).abs() > 0.5 {
                guard.start_y = guard.win_y;
                guard.target_y = target;
                guard.y_anim_start = Some(Instant::now());
            }
            cursor_y = if bottom_right {
                target - spacing
            } else {
                target + h + spacing
            };
        }
    }
}

struct BannerWndCtx {
    svc: NotificationService,
    inst: Arc<Mutex<BannerInstance>>,
    bottom_right: bool,
}

unsafe extern "system" fn disp_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    if msg == WM_SPAWN_BANNER && wparam.0 != 0 {
        let ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *const NotificationService;
        let req = Box::from_raw(wparam.0 as *mut SpawnReq);
        if !ptr.is_null() {
            (*ptr).spawn_on_ui_thread(*req);
        }
        return LRESULT(0);
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

unsafe extern "system" fn banner_wnd_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    let ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA) as *mut BannerWndCtx;
    if ptr.is_null() {
        return DefWindowProcW(hwnd, msg, wparam, lparam);
    }
    let ctx = &*ptr;

    match msg {
        WM_SETCURSOR => {
            if let Ok(cur) = LoadCursorW(None, IDC_HAND) {
                windows::Win32::UI::WindowsAndMessaging::SetCursor(cur);
                return LRESULT(1);
            }
        }
        WM_MOUSEMOVE => {
            let x = (lparam.0 & 0xFFFF) as i16 as i32;
            let y = ((lparam.0 >> 16) & 0xFFFF) as i16 as i32;
            let mut need_paint = false;
            {
                let mut b = ctx.inst.lock();
                if !b.tracking_leave {
                    let mut tme = TRACKMOUSEEVENT {
                        cbSize: std::mem::size_of::<TRACKMOUSEEVENT>() as u32,
                        dwFlags: TME_LEAVE,
                        hwndTrack: hwnd,
                        dwHoverTime: 0,
                    };
                    let _ = TrackMouseEvent(&mut tme);
                    b.tracking_leave = true;
                }
                b.hovered = true;
                let in_close = x >= b.close_rect.left
                    && x <= b.close_rect.right
                    && y >= b.close_rect.top
                    && y <= b.close_rect.bottom;
                if in_close != b.close_hovered {
                    b.close_hovered = in_close;
                    need_paint = true;
                }
            }
            if need_paint {
                let scale = primary_screen_metrics().scale_x;
                present_banner_frame(&ctx.inst.lock(), scale);
            }
            return LRESULT(0);
        }
        WM_MOUSELEAVE => {
            let mut need_paint = false;
            {
                let mut b = ctx.inst.lock();
                b.tracking_leave = false;
                b.hovered = false;
                b.last_tick = Instant::now();
                if b.close_hovered {
                    b.close_hovered = false;
                    need_paint = true;
                }
            }
            if need_paint {
                let scale = primary_screen_metrics().scale_x;
                present_banner_frame(&ctx.inst.lock(), scale);
            }
            return LRESULT(0);
        }
        WM_LBUTTONUP => {
            let mut started_close = false;
            {
                let mut b = ctx.inst.lock();
                if b.closing_at.is_none() {
                    b.closing_at = Some(Instant::now());
                    started_close = true;
                }
            }
            if started_close {
                ctx.svc.reflow_stack(ctx.bottom_right, None);
            }
            return LRESULT(0);
        }
        WM_TIMER if wparam.0 == TIMER_ANIM => {
            let mut should_destroy = false;
            let mut started_close = false;
            let scale = primary_screen_metrics().scale_x;
            {
                let mut b = ctx.inst.lock();
                let now = Instant::now();
                let dt_ms = now.duration_since(b.last_tick).as_millis() as u64;
                b.last_tick = now;

                if !b.hovered && b.closing_at.is_none() {
                    b.active_elapsed_ms += dt_ms;
                    if let Some(limit) = b.auto_close_ms {
                        if b.active_elapsed_ms >= limit {
                            b.closing_at = Some(now);
                            started_close = true;
                        }
                    }
                }

                if let Some(y_start) = b.y_anim_start {
                    let t = (now.duration_since(y_start).as_secs_f64() / 0.18).clamp(0.0, 1.0);
                    let ease = 1.0 - (1.0 - t).powi(3);
                    b.win_y = b.start_y + (b.target_y - b.start_y) * ease;
                    if t >= 1.0 {
                        b.win_y = b.target_y;
                        b.y_anim_start = None;
                    }
                }

                let intro_done = now.duration_since(b.created_at).as_millis() >= 260;
                let close_done = b
                    .closing_at
                    .map(|c| now.duration_since(c).as_millis() >= 190)
                    .unwrap_or(false);

                if close_done {
                    should_destroy = true;
                } else if !intro_done || b.closing_at.is_some() || b.y_anim_start.is_some() {
                    present_banner_frame(&b, scale);
                }
            }

            if started_close {
                ctx.svc.reflow_stack(ctx.bottom_right, None);
            }
            if should_destroy {
                let _ = KillTimer(hwnd, TIMER_ANIM);
                ctx.svc
                    .banners
                    .lock()
                    .retain(|item| item.lock().hwnd != hwnd.0 as isize);
                ctx.svc.reflow_stack(ctx.bottom_right, None);
                let _ = DestroyWindow(hwnd);
            }
            return LRESULT(0);
        }
        WM_DESTROY => {
            let _ = SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
            drop(Box::from_raw(ptr));
            return LRESULT(0);
        }
        _ => {}
    }

    DefWindowProcW(hwnd, msg, wparam, lparam)
}

fn present_banner_frame(b: &BannerInstance, scale: f64) {
    let hwnd = HWND(b.hwnd as *mut c_void);
    if hwnd.0.is_null() || b.win_w <= 0 || b.win_h <= 0 {
        return;
    }

    let now = Instant::now();
    let (slide_x_dip, opacity) = if let Some(c_at) = b.closing_at {
        let t = (now.duration_since(c_at).as_secs_f64() / 0.18).clamp(0.0, 1.0);
        let ease = t * t * t; // CubicEase In
        (48.0 * ease, (1.0 - ease).clamp(0.0, 1.0))
    } else {
        let t_slide = (now.duration_since(b.created_at).as_secs_f64() / 0.24).clamp(0.0, 1.0);
        let t_fade = (now.duration_since(b.created_at).as_secs_f64() / 0.20).clamp(0.0, 1.0);
        let ease_s = 1.0 - (1.0 - t_slide).powi(3);
        let ease_f = 1.0 - (1.0 - t_fade).powi(3);
        (54.0 * (1.0 - ease_s), ease_f.clamp(0.0, 1.0))
    };

    let shift_px = (slide_x_dip * scale).round() as i32;
    let alpha_byte = (opacity * 255.0).round().clamp(0.0, 255.0) as u8;
    let src_buf = if b.close_hovered {
        &b.base_pixels_close_hover
    } else {
        &b.base_pixels
    };

    unsafe {
        let mem_dc = CreateCompatibleDC(HDC::default());
        if mem_dc.is_invalid() {
            return;
        }
        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: b.win_w,
                biHeight: -b.win_h,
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
        let dst =
            std::slice::from_raw_parts_mut(bits_ptr as *mut u32, (b.win_w * b.win_h) as usize);
        if shift_px == 0 {
            dst.copy_from_slice(src_buf);
        } else {
            dst.fill(0);
            let w = b.win_w;
            for y in 0..b.win_h {
                for x in 0..w {
                    let sx = x - shift_px;
                    if sx >= 0 && sx < w {
                        dst[(y * w + x) as usize] = src_buf[(y * w + sx) as usize];
                    }
                }
            }
        }

        let dst_pt = POINT {
            x: b.win_x,
            y: b.win_y.round() as i32,
        };
        let sz = SIZE {
            cx: b.win_w,
            cy: b.win_h,
        };
        let src_pt = POINT { x: 0, y: 0 };
        let blend = BLENDFUNCTION {
            BlendOp: AC_SRC_OVER as u8,
            BlendFlags: 0,
            SourceConstantAlpha: alpha_byte,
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

fn render_banner_bitmaps(
    title: &str,
    body: &str,
    time_label: &str,
    category: &str,
    theme: EffectiveTheme,
    scale: f64,
) -> (i32, i32, RECT, Vec<u32>, Vec<u32>) {
    let is_light = theme == EffectiveTheme::Light;
    let pad_x = (SHADOW_MARGIN_DIP * scale).round() as i32;
    let pad_top = (8.0 * scale).round() as i32;
    let pad_bot = (12.0 * scale).round() as i32;
    let card_w = (CARD_WIDTH_DIP * scale).round() as i32;
    let win_w = card_w + pad_x * 2;

    // Measure body height (1 or 2 lines)
    let text_w = card_w - ((13.0 + 36.0 + 11.0 + 22.0 + 11.0) * scale).round() as i32;
    let body_lines = estimate_body_lines(body, text_w, scale);
    let card_h = ((if body_lines > 1 { 74.0 } else { 60.0 }) * scale).round() as i32;
    let win_h = card_h + pad_top + pad_bot;

    let close_size = (22.0 * scale).round() as i32;
    let close_x = pad_x + card_w - (11.0 * scale).round() as i32 - close_size;
    let close_y = pad_top + (11.0 * scale).round() as i32;
    let close_rect = RECT {
        left: close_x,
        top: close_y,
        right: close_x + close_size,
        bottom: close_y + close_size,
    };

    let normal = draw_single_banner_variant(
        win_w,
        win_h,
        pad_x,
        pad_top,
        card_w,
        card_h,
        close_rect,
        false,
        is_light,
        title,
        body,
        time_label,
        category,
        scale,
    );
    let hover = draw_single_banner_variant(
        win_w,
        win_h,
        pad_x,
        pad_top,
        card_w,
        card_h,
        close_rect,
        true,
        is_light,
        title,
        body,
        time_label,
        category,
        scale,
    );

    (win_w, win_h, close_rect, normal, hover)
}

fn estimate_body_lines(body: &str, text_w_px: i32, scale: f64) -> usize {
    let approx_char_px = (11.5 * scale).max(10.0);
    let visual_units: f64 = body
        .chars()
        .map(|c| if c.is_ascii() { 0.56 } else { 1.0 })
        .sum();
    if visual_units * approx_char_px > (text_w_px as f64) * 0.96 || body.contains('\n') {
        2
    } else {
        1
    }
}

#[allow(clippy::too_many_arguments)]
fn draw_single_banner_variant(
    win_w: i32,
    win_h: i32,
    card_x: i32,
    card_y: i32,
    card_w: i32,
    card_h: i32,
    close_rect: RECT,
    close_hover: bool,
    is_light: bool,
    title: &str,
    body: &str,
    time_label: &str,
    category: &str,
    scale: f64,
) -> Vec<u32> {
    let mut pixels = vec![0u32; (win_w * win_h) as usize];
    let radius = 17.0 * scale;

    // 1. Soft drop shadow + anti-aliased rounded card + 1px border
    let (bg_a, bg_r, bg_g, bg_b) = if is_light {
        (245.0, 250.0, 251.0, 254.0)
    } else {
        (242.0, 28.0, 29.0, 36.0)
    };
    let (bd_a, bd_r, bd_g, bd_b) = if is_light {
        (26.0, 15.0, 20.0, 35.0)
    } else {
        (38.0, 255.0, 255.0, 255.0)
    };
    let shadow_max_a = if is_light { 36.0 } else { 88.0 };
    let shadow_blur = (if is_light { 11.0 } else { 13.0 }) * scale;
    let shadow_dy = 3.5 * scale;

    let cx = card_x as f64 + card_w as f64 * 0.5;
    let cy = card_y as f64 + card_h as f64 * 0.5;
    let hw = card_w as f64 * 0.5;
    let hh = card_h as f64 * 0.5;

    for py in 0..win_h {
        for px in 0..win_w {
            let fx = px as f64 + 0.5;
            let fy = py as f64 + 0.5;

            // Shadow SDF
            let sdist = sdf_round_rect(fx - cx, fy - (cy + shadow_dy), hw, hh, radius);
            if sdist < shadow_blur {
                let t = (1.0 - (sdist.max(0.0) / shadow_blur)).clamp(0.0, 1.0);
                let sa = (shadow_max_a * t * t).round() as u8;
                if sa > 0 {
                    blend_pixel(&mut pixels[(py * win_w + px) as usize], 0, 0, 0, sa);
                }
            }

            // Card fill SDF
            let dist = sdf_round_rect(fx - cx, fy - cy, hw, hh, radius);
            let cov = (0.5 - dist).clamp(0.0, 1.0);
            if cov > 0.0 {
                let fa = (bg_a * cov).round() as u8;
                blend_pixel(
                    &mut pixels[(py * win_w + px) as usize],
                    bg_r as u8,
                    bg_g as u8,
                    bg_b as u8,
                    fa,
                );

                // 1px border ring
                let bcov = (1.0 - (dist + 0.5).abs()).clamp(0.0, 1.0);
                if bcov > 0.0 {
                    let ba = (bd_a * bcov * cov).round() as u8;
                    blend_pixel(
                        &mut pixels[(py * win_w + px) as usize],
                        bd_r as u8,
                        bd_g as u8,
                        bd_b as u8,
                        ba,
                    );
                }
            }
        }
    }

    // 2. Left 36x36 rounded gradient category badge + crisp vector icon
    let badge_sz = 36.0 * scale;
    let badge_r = 10.0 * scale;
    let bx0 = card_x as f64 + 13.0 * scale;
    let by0 = card_y as f64 + 12.0 * scale;
    let bcx = bx0 + badge_sz * 0.5;
    let bcy = by0 + badge_sz * 0.5;
    let (cr, cg, cb) = match category {
        "focus" => (255.0, 159.0, 10.0),
        "system" => (50.0, 215.0, 75.0),
        _ => (10.0, 132.0, 255.0),
    };

    for py in (by0 as i32 - 2).max(0)..((by0 + badge_sz) as i32 + 2).min(win_h) {
        for px in (bx0 as i32 - 2).max(0)..((bx0 + badge_sz) as i32 + 2).min(win_w) {
            let fx = px as f64 + 0.5;
            let fy = py as f64 + 0.5;
            let d = sdf_round_rect(fx - bcx, fy - bcy, badge_sz * 0.5, badge_sz * 0.5, badge_r);
            let cov = (0.5 - d).clamp(0.0, 1.0);
            if cov > 0.0 {
                let g_t = (((fx - bx0) + (fy - by0)) / (badge_sz * 2.0)).clamp(0.0, 1.0);
                let rr = (cr - 26.0 * g_t).max(0.0) as u8;
                let gg = (cg - 26.0 * g_t).max(0.0) as u8;
                let bb = (cb - 26.0 * g_t).max(0.0) as u8;
                blend_pixel(
                    &mut pixels[(py * win_w + px) as usize],
                    rr,
                    gg,
                    bb,
                    (248.0 * cov) as u8,
                );
            }
        }
    }

    draw_category_glyph(&mut pixels, win_w, win_h, bcx, bcy, scale, category);

    // 3. Right close '×' hover circle + cross strokes
    let ccx = (close_rect.left + close_rect.right) as f64 * 0.5;
    let ccy = (close_rect.top + close_rect.bottom) as f64 * 0.5;
    let cr_rad = (close_rect.right - close_rect.left) as f64 * 0.5;
    if close_hover {
        for py in (close_rect.top - 1).max(0)..(close_rect.bottom + 2).min(win_h) {
            for px in (close_rect.left - 1).max(0)..(close_rect.right + 2).min(win_w) {
                let d = ((px as f64 + 0.5) - ccx).hypot((py as f64 + 0.5) - ccy) - cr_rad;
                let cov = (0.5 - d).clamp(0.0, 1.0);
                if cov > 0.0 {
                    let (hr, hg, hb, ha) = if is_light {
                        (0, 0, 0, (18.0 * cov) as u8)
                    } else {
                        (255, 255, 255, (28.0 * cov) as u8)
                    };
                    blend_pixel(&mut pixels[(py * win_w + px) as usize], hr, hg, hb, ha);
                }
            }
        }
    }
    let x_half = 4.2 * scale;
    let (xr, xg, xb, xa) = if is_light {
        (130, 136, 150, 220)
    } else {
        (235, 238, 248, 165)
    };
    draw_line_sdf(
        &mut pixels,
        win_w,
        win_h,
        ccx - x_half,
        ccy - x_half,
        ccx + x_half,
        ccy + x_half,
        1.7 * scale,
        (xr, xg, xb, xa),
    );
    draw_line_sdf(
        &mut pixels,
        win_w,
        win_h,
        ccx + x_half,
        ccy - x_half,
        ccx - x_half,
        ccy + x_half,
        1.7 * scale,
        (xr, xg, xb, xa),
    );

    // 4. Crisp Win32 GDI font alpha rasterization (preserves backdrop alpha 100%)
    let text_left = (bx0 + badge_sz + 11.0 * scale).round() as i32;
    let text_right = close_rect.left - (6.0 * scale).round() as i32;

    let title_color = if is_light {
        (20, 22, 28, 255)
    } else {
        (245, 246, 250, 255)
    };
    let muted_color = if is_light {
        (140, 146, 160, 255)
    } else {
        (235, 238, 248, 145)
    };
    let body_color = if is_light {
        (86, 92, 106, 255)
    } else {
        (235, 238, 248, 210)
    };

    let time_w = (36.0 * scale).round() as i32;
    rasterize_gdi_text(
        &mut pixels,
        win_w,
        win_h,
        RECT {
            left: text_right - time_w,
            top: card_y + (12.0 * scale).round() as i32,
            right: text_right,
            bottom: card_y + (30.0 * scale).round() as i32,
        },
        time_label,
        (10.5 * scale).round() as i32,
        FW_NORMAL.0 as i32,
        DT_RIGHT | DT_SINGLELINE | DT_NOPREFIX,
        muted_color,
    );

    rasterize_gdi_text(
        &mut pixels,
        win_w,
        win_h,
        RECT {
            left: text_left,
            top: card_y + (10.5 * scale).round() as i32,
            right: (text_right - time_w - (4.0 * scale) as i32).max(text_left + 40),
            bottom: card_y + (31.0 * scale).round() as i32,
        },
        title,
        (13.0 * scale).round() as i32,
        FW_SEMIBOLD.0 as i32,
        DT_SINGLELINE | DT_END_ELLIPSIS | DT_NOPREFIX,
        title_color,
    );

    rasterize_gdi_text(
        &mut pixels,
        win_w,
        win_h,
        RECT {
            left: text_left,
            top: card_y + (31.0 * scale).round() as i32,
            right: close_rect.right - (2.0 * scale).round() as i32,
            bottom: card_y + card_h - (8.0 * scale).round() as i32,
        },
        body,
        (12.0 * scale).round() as i32,
        FW_NORMAL.0 as i32,
        DT_WORDBREAK | DT_END_ELLIPSIS | DT_NOPREFIX,
        body_color,
    );

    pixels
}

fn draw_category_glyph(
    pixels: &mut [u32],
    w: i32,
    h: i32,
    cx: f64,
    cy: f64,
    scale: f64,
    category: &str,
) {
    let white = (255, 255, 255, 250);
    let sw = 1.85 * scale;
    match category {
        "focus" => {
            // Clock circle + hands
            draw_circle_ring_sdf(pixels, w, h, cx, cy, 7.2 * scale, sw, white);
            draw_line_sdf(pixels, w, h, cx, cy - 4.3 * scale, cx, cy, sw, white);
            draw_line_sdf(
                pixels,
                w,
                h,
                cx,
                cy,
                cx + 3.2 * scale,
                cy + 1.8 * scale,
                sw,
                white,
            );
        }
        "reminder" => {
            // Checkmark
            draw_line_sdf(
                pixels,
                w,
                h,
                cx - 6.0 * scale,
                cy + 0.4 * scale,
                cx - 1.8 * scale,
                cy + 4.6 * scale,
                2.0 * scale,
                white,
            );
            draw_line_sdf(
                pixels,
                w,
                h,
                cx - 1.8 * scale,
                cy + 4.6 * scale,
                cx + 6.4 * scale,
                cy - 4.4 * scale,
                2.0 * scale,
                white,
            );
        }
        "system" => {
            // Lightning bolt
            draw_line_sdf(
                pixels,
                w,
                h,
                cx + 1.0 * scale,
                cy - 6.8 * scale,
                cx - 5.2 * scale,
                cy + 1.0 * scale,
                sw,
                white,
            );
            draw_line_sdf(
                pixels,
                w,
                h,
                cx - 5.2 * scale,
                cy + 1.0 * scale,
                cx + 0.6 * scale,
                cy + 1.0 * scale,
                sw,
                white,
            );
            draw_line_sdf(
                pixels,
                w,
                h,
                cx + 0.6 * scale,
                cy + 1.0 * scale,
                cx - 1.0 * scale,
                cy + 6.8 * scale,
                sw,
                white,
            );
            draw_line_sdf(
                pixels,
                w,
                h,
                cx - 1.0 * scale,
                cy + 6.8 * scale,
                cx + 5.2 * scale,
                cy - 1.0 * scale,
                sw,
                white,
            );
            draw_line_sdf(
                pixels,
                w,
                h,
                cx + 5.2 * scale,
                cy - 1.0 * scale,
                cx - 0.6 * scale,
                cy - 1.0 * scale,
                sw,
                white,
            );
        }
        _ => {
            // Bell icon
            draw_circle_arc_top_sdf(pixels, w, h, cx, cy - 1.5 * scale, 4.6 * scale, sw, white);
            draw_line_sdf(
                pixels,
                w,
                h,
                cx - 4.6 * scale,
                cy - 1.5 * scale,
                cx - 6.2 * scale,
                cy + 3.8 * scale,
                sw,
                white,
            );
            draw_line_sdf(
                pixels,
                w,
                h,
                cx + 4.6 * scale,
                cy - 1.5 * scale,
                cx + 6.2 * scale,
                cy + 3.8 * scale,
                sw,
                white,
            );
            draw_line_sdf(
                pixels,
                w,
                h,
                cx - 6.5 * scale,
                cy + 3.8 * scale,
                cx + 6.5 * scale,
                cy + 3.8 * scale,
                sw,
                white,
            );
            draw_line_sdf(
                pixels,
                w,
                h,
                cx - 1.6 * scale,
                cy + 6.3 * scale,
                cx + 1.6 * scale,
                cy + 6.3 * scale,
                sw,
                white,
            );
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn rasterize_gdi_text(
    pixels: &mut [u32],
    win_w: i32,
    win_h: i32,
    rect: RECT,
    text: &str,
    font_px: i32,
    weight: i32,
    flags: windows::Win32::Graphics::Gdi::DRAW_TEXT_FORMAT,
    rgba: (u8, u8, u8, u8),
) {
    let bw = (rect.right - rect.left).max(1);
    let bh = (rect.bottom - rect.top).max(1);
    if text.is_empty() || bw <= 2 || bh <= 2 {
        return;
    }

    unsafe {
        let dc = CreateCompatibleDC(HDC::default());
        if dc.is_invalid() {
            return;
        }
        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: bw,
                biHeight: -bh,
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut c_void = null_mut();
        let Ok(hbmp) = CreateDIBSection(dc, &bmi, DIB_RGB_COLORS, &mut bits, None, 0) else {
            let _ = DeleteDC(dc);
            return;
        };
        if hbmp.is_invalid() || bits.is_null() {
            let _ = DeleteDC(dc);
            return;
        }

        let old_bmp = SelectObject(dc, hbmp);
        let face: Vec<u16> = "Microsoft YaHei UI\0".encode_utf16().collect();
        let hfont = CreateFontW(
            -font_px.max(10),
            0,
            0,
            0,
            weight,
            0,
            0,
            0,
            DEFAULT_CHARSET.0 as u32,
            OUT_DEFAULT_PRECIS.0 as u32,
            CLIP_DEFAULT_PRECIS.0 as u32,
            CLEARTYPE_QUALITY.0 as u32,
            (DEFAULT_PITCH.0 | FF_DONTCARE.0) as u32,
            PCWSTR(face.as_ptr()),
        );
        let old_font = SelectObject(dc, hfont);

        let sub = std::slice::from_raw_parts_mut(bits as *mut u32, (bw * bh) as usize);
        sub.fill(0);

        let _ = SetBkMode(dc, TRANSPARENT);
        let _ = SetTextColor(dc, COLORREF(0x00FFFFFF));

        let mut wide: Vec<u16> = text.encode_utf16().collect();
        let mut local_rc = RECT {
            left: 0,
            top: 0,
            right: bw,
            bottom: bh,
        };
        let _ = DrawTextW(dc, &mut wide, &mut local_rc, flags & !DT_CALCRECT);

        for ty in 0..bh {
            let py = rect.top + ty;
            if py < 0 || py >= win_h {
                continue;
            }
            for tx in 0..bw {
                let px = rect.left + tx;
                if px < 0 || px >= win_w {
                    continue;
                }
                let p = sub[(ty * bw + tx) as usize];
                let r = ((p >> 16) & 0xFF) as u32;
                let g = ((p >> 8) & 0xFF) as u32;
                let b = (p & 0xFF) as u32;
                let lum = (r * 77 + g * 150 + b * 29) >> 8;
                if lum > 0 {
                    let a = ((lum * (rgba.3 as u32)) / 255) as u8;
                    blend_pixel(
                        &mut pixels[(py * win_w + px) as usize],
                        rgba.0,
                        rgba.1,
                        rgba.2,
                        a,
                    );
                }
            }
        }

        let _ = SelectObject(dc, old_font);
        let _ = DeleteObject(hfont);
        let _ = SelectObject(dc, old_bmp);
        let _ = DeleteObject(hbmp);
        let _ = DeleteDC(dc);
    }
}

fn sdf_round_rect(px: f64, py: f64, hw: f64, hh: f64, r: f64) -> f64 {
    let qx = px.abs() - (hw - r).max(0.0);
    let qy = py.abs() - (hh - r).max(0.0);
    qx.max(0.0).hypot(qy.max(0.0)) + qx.min(0.0).max(qy.min(0.0)) - r
}

#[allow(clippy::too_many_arguments)]
fn draw_line_sdf(
    pixels: &mut [u32],
    w: i32,
    h: i32,
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
    thickness: f64,
    rgba: (u8, u8, u8, u8),
) {
    let r = thickness * 0.5;
    let min_x = ((x0.min(x1) - r - 2.0).floor() as i32).max(0);
    let max_x = ((x0.max(x1) + r + 2.0).ceil() as i32).min(w);
    let min_y = ((y0.min(y1) - r - 2.0).floor() as i32).max(0);
    let max_y = ((y0.max(y1) + r + 2.0).ceil() as i32).min(h);

    let vx = x1 - x0;
    let vy = y1 - y0;
    let len2 = (vx * vx + vy * vy).max(1e-6);

    for py in min_y..max_y {
        for px in min_x..max_x {
            let fx = px as f64 + 0.5;
            let fy = py as f64 + 0.5;
            let t = (((fx - x0) * vx + (fy - y0) * vy) / len2).clamp(0.0, 1.0);
            let proj_x = x0 + t * vx;
            let proj_y = y0 + t * vy;
            let d = (fx - proj_x).hypot(fy - proj_y) - r;
            let cov = (0.5 - d).clamp(0.0, 1.0);
            if cov > 0.0 {
                let a = ((rgba.3 as f64) * cov).round() as u8;
                blend_pixel(&mut pixels[(py * w + px) as usize], rgba.0, rgba.1, rgba.2, a);
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn draw_circle_ring_sdf(
    pixels: &mut [u32],
    w: i32,
    h: i32,
    cx: f64,
    cy: f64,
    radius: f64,
    thickness: f64,
    rgba: (u8, u8, u8, u8),
) {
    let half_t = thickness * 0.5;
    let min_x = ((cx - radius - half_t - 2.0).floor() as i32).max(0);
    let max_x = ((cx + radius + half_t + 2.0).ceil() as i32).min(w);
    let min_y = ((cy - radius - half_t - 2.0).floor() as i32).max(0);
    let max_y = ((cy + radius + half_t + 2.0).ceil() as i32).min(h);

    for py in min_y..max_y {
        for px in min_x..max_x {
            let d = (((px as f64 + 0.5) - cx).hypot((py as f64 + 0.5) - cy) - radius).abs() - half_t;
            let cov = (0.5 - d).clamp(0.0, 1.0);
            if cov > 0.0 {
                let a = ((rgba.3 as f64) * cov).round() as u8;
                blend_pixel(&mut pixels[(py * w + px) as usize], rgba.0, rgba.1, rgba.2, a);
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn draw_circle_arc_top_sdf(
    pixels: &mut [u32],
    w: i32,
    h: i32,
    cx: f64,
    cy: f64,
    radius: f64,
    thickness: f64,
    rgba: (u8, u8, u8, u8),
) {
    let half_t = thickness * 0.5;
    let min_x = ((cx - radius - half_t - 2.0).floor() as i32).max(0);
    let max_x = ((cx + radius + half_t + 2.0).ceil() as i32).min(w);
    let min_y = ((cy - radius - half_t - 2.0).floor() as i32).max(0);
    let max_y = ((cy + half_t + 1.0).ceil() as i32).min(h);

    for py in min_y..max_y {
        for px in min_x..max_x {
            let fy = py as f64 + 0.5;
            if fy > cy + 0.5 {
                continue;
            }
            let d = (((px as f64 + 0.5) - cx).hypot(fy - cy) - radius).abs() - half_t;
            let cov = (0.5 - d).clamp(0.0, 1.0);
            if cov > 0.0 {
                let a = ((rgba.3 as f64) * cov).round() as u8;
                blend_pixel(&mut pixels[(py * w + px) as usize], rgba.0, rgba.1, rgba.2, a);
            }
        }
    }
}

#[inline]
fn blend_pixel(dst: &mut u32, r: u8, g: u8, b: u8, a: u8) {
    if a == 0 {
        return;
    }
    let sa = a as u32;
    let sr = ((r as u32) * sa + 127) / 255;
    let sg = ((g as u32) * sa + 127) / 255;
    let sb = ((b as u32) * sa + 127) / 255;

    let old = *dst;
    let da = (old >> 24) & 0xFF;
    let dr = (old >> 16) & 0xFF;
    let dg = (old >> 8) & 0xFF;
    let db = old & 0xFF;

    let inv = 255 - sa;
    let oa = sa + (da * inv + 127) / 255;
    let or = sr + (dr * inv + 127) / 255;
    let og = sg + (dg * inv + 127) / 255;
    let ob = sb + (db * inv + 127) / 255;

    *dst = (oa << 24) | (or << 16) | (og << 8) | ob;
}
