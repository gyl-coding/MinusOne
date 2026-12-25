//! 截图 / 取色 / 固定到桌面 原生服务（用户态 Win32 GDI，零驱动 / 零 UAC / 零全局钩子）。
//!
//! 所有产物统一写入插件专属缓存目录 `<Data>\Plugins\plugin.capture\cache\`，
//! 并通过 `m1asset://` 的 `capture/` 前缀回传给 Web 层预览，绝不散落用户目录。

use crate::storage::StorageService;
use image::{GenericImageView, ImageFormat, Rgba, RgbaImage};
use serde_json::{json, Value};
use std::ffi::OsString;
use std::os::windows::ffi::OsStrExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use parking_lot::{Mutex, RwLock};
use tauri::{AppHandle, Manager, WebviewWindowBuilder, WebviewUrl};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{
    COLORREF, HINSTANCE, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM,
};
use windows::Win32::Graphics::Gdi::{
    BitBlt, ClientToScreen, CreateCompatibleBitmap, CreateCompatibleDC, CreateDIBSection, CreateFontW,
    DeleteDC, DeleteObject, DrawTextW, GetDIBits, GetDC, ReleaseDC, SelectObject, SetBkMode,
    SetTextColor, UpdateWindow, BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS,
    DT_BOTTOM, DT_CENTER, DT_LEFT, DT_NOCLIP, DT_RIGHT, DT_SINGLELINE, DT_VCENTER, FW_BOLD, HDC,
    HBITMAP, HFONT, HGDIOBJ, SRCCOPY, TRANSPARENT, AC_SRC_ALPHA, AC_SRC_OVER, BLENDFUNCTION, CAPTUREBLT,
};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, RegisterHotKey, ReleaseCapture, SendInput, SetCapture, UnregisterHotKey,
    HOT_KEY_MODIFIERS, INPUT, INPUT_0, INPUT_MOUSE, MOUSEEVENTF_WHEEL, MOUSEINPUT, VK_ESCAPE,
    VK_RETURN, VK_SPACE,
};
use windows::Win32::UI::WindowsAndMessaging::{
    BringWindowToTop, CreateWindowExW, DefWindowProcW, DestroyWindow, DispatchMessageW, GetAncestor, GetClientRect, GetCursorPos,
    GetForegroundWindow, GetMessageW, GetSystemMetrics, GetWindowLongPtrW, GetWindowRect, GetWindowThreadProcessId,
    IsIconic, KillTimer,
    PostQuitMessage, PostThreadMessageW, RegisterClassW, SetCursorPos, SetTimer, SetWindowLongPtrW, SetWindowPos, SetForegroundWindow, ShowWindow,
    TranslateMessage, WindowFromPoint, WNDCLASSW, GA_ROOT, WM_DESTROY, WM_HOTKEY, WM_KEYDOWN, WM_LBUTTONDOWN,
    WM_LBUTTONUP, WM_MOUSEMOVE, WM_QUIT, WM_RBUTTONDOWN, WM_TIMER, WS_EX_LAYERED, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    WS_EX_TRANSPARENT,
    WS_POPUP, WS_VISIBLE, GWLP_USERDATA, HWND_MESSAGE, HWND_TOPMOST, SM_CXVIRTUALSCREEN,
    SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SWP_NOACTIVATE, SWP_NOMOVE,
    SWP_NOSIZE, SW_HIDE, SW_RESTORE, SW_SHOW, SW_SHOWNOACTIVATE, ULW_ALPHA, UpdateLayeredWindow, WHEEL_DELTA,
};

/// 强制把目标窗口切到前台。选区浮层关闭后本进程可能已失去前台资格，
/// 直接 SetForegroundWindow 会被系统拒绝，导致随后 SendInput 的滚轮送不到目标窗口。
unsafe fn force_foreground(hwnd: HWND) {
    if hwnd.0.is_null() || GetForegroundWindow() == hwnd {
        return;
    }
    if IsIconic(hwnd).as_bool() {
        let _ = ShowWindow(hwnd, SW_RESTORE);
    }
    let cur = GetCurrentThreadId();
    let fg = GetForegroundWindow();
    let fg_thread = if fg.0.is_null() { 0 } else { GetWindowThreadProcessId(fg, None) };
    let attached = fg_thread != 0 && fg_thread != cur && AttachThreadInput(cur, fg_thread, true).as_bool();
    let _ = BringWindowToTop(hwnd);
    let _ = SetForegroundWindow(hwnd);
    if attached {
        let _ = AttachThreadInput(cur, fg_thread, false);
    }
}

const OVERLAY_CLASS: &str = "M1CaptureOverlay";
const HOTKEY_CLASS: &str = "M1CaptureHotkey";
const TIMER_ESC: usize = 2;
const TIMER_COLOR_CONFIRM: usize = 3;
const SESSION_CLASS: &str = "M1CaptureSession";
const SESSION_TIMER_CAPTURE: usize = 11;
const SESSION_TIMER_KEYS: usize = 12;
const SESSION_TIMER_AUTO: usize = 13;

const PIN_BAR_H_DIP: f64 = 32.0;

#[derive(Clone, Copy, Debug)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Rect {
    fn width(self) -> i32 {
        (self.right - self.left).max(1)
    }
    fn height(self) -> i32 {
        (self.bottom - self.top).max(1)
    }
    fn clamp_to(self, bounds: Rect) -> Self {
        Self {
            left: self.left.clamp(bounds.left, bounds.right),
            top: self.top.clamp(bounds.top, bounds.bottom),
            right: self.right.clamp(bounds.left, bounds.right),
            bottom: self.bottom.clamp(bounds.top, bounds.bottom),
        }
    }
    fn normalized(a: POINT, b: POINT) -> Self {
        Self {
            left: a.x.min(b.x),
            top: a.y.min(b.y),
            right: a.x.max(b.x),
            bottom: a.y.max(b.y),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum OverlayMode {
    Region,
    Color,
}

enum OverlayResult {
    Region(Option<(Rect, RgbaImage)>),
    Color(Option<(u8, u8, u8)>),
}

struct OverlayState {
    mode: OverlayMode,
    bounds: Rect,
    screen: RgbaImage,
    anchor: Option<POINT>,
    cursor: POINT,
    rect: Option<Rect>,
    done: bool,
    picked: Option<(u8, u8, u8)>,
    wnd: HWND,
    mem_dc: HDC,
    bits: *mut core::ffi::c_void,
    bgra: Vec<u32>,
    font_ui: HFONT,
    font_big: HFONT,
    lang: String,
}

unsafe impl Send for OverlayState {}

fn wide(s: &str) -> Vec<u16> {
    OsString::from(s).encode_wide().chain(Some(0)).collect()
}

fn timestamp_name(ext: &str) -> String {
    let ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    format!("capture-{ms}-{ext}.{ext}")
}

fn virtual_bounds() -> Rect {
    unsafe {
        let x = GetSystemMetrics(SM_XVIRTUALSCREEN);
        let y = GetSystemMetrics(SM_YVIRTUALSCREEN);
        let w = GetSystemMetrics(SM_CXVIRTUALSCREEN).max(1);
        let h = GetSystemMetrics(SM_CYVIRTUALSCREEN).max(1);
        Rect { left: x, top: y, right: x + w, bottom: y + h }
    }
}

/// 以 GDI BitBlt 抓取整个虚拟桌面（多屏可用），转为 32bit RGBA。
unsafe fn grab_screen(bounds: Rect) -> Option<RgbaImage> {
    let screen_dc = GetDC(HWND::default());
    if screen_dc.is_invalid() {
        return None;
    }
    let mem_dc = CreateCompatibleDC(screen_dc);
    if mem_dc.is_invalid() {
        let _ = ReleaseDC(HWND::default(), screen_dc);
        return None;
    }
    let w = bounds.width();
    let h = bounds.height();
    let bitmap = CreateCompatibleBitmap(screen_dc, w, h);
    if bitmap.is_invalid() {
        let _ = DeleteDC(mem_dc);
        let _ = ReleaseDC(HWND::default(), screen_dc);
        return None;
    }
    let old = SelectObject(mem_dc, bitmap);
    let ok = BitBlt(mem_dc, 0, 0, w, h, screen_dc, bounds.left, bounds.top, SRCCOPY | CAPTUREBLT).is_ok();
    let _ = SelectObject(mem_dc, old);
    let _ = ReleaseDC(HWND::default(), screen_dc);
    if !ok {
        let _ = DeleteObject(bitmap);
        let _ = DeleteDC(mem_dc);
        return None;
    }

    let mut bmi = BITMAPINFO {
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
    let mut pixels = vec![0u8; (w as usize) * (h as usize) * 4];
    let lines = GetDIBits(
        mem_dc,
        bitmap,
        0,
        h as u32,
        Some(pixels.as_mut_ptr() as *mut _),
        &mut bmi,
        DIB_RGB_COLORS,
    );
    let _ = DeleteObject(bitmap);
    let _ = DeleteDC(mem_dc);
    if lines == 0 {
        return None;
    }
    for px in pixels.chunks_exact_mut(4) {
        px.swap(0, 2); // BGRA -> RGBA
        px[3] = 255;
    }
    RgbaImage::from_raw(w as u32, h as u32, pixels)
}

fn crop(img: &RgbaImage, bounds: Rect, rect: Rect) -> Option<RgbaImage> {
    let x = rect.left - bounds.left;
    let y = rect.top - bounds.top;
    if x < 0 || y < 0 {
        return None;
    }
    let w = rect.width() as u32;
    let h = rect.height() as u32;
    if x as u32 + w > img.width() || y as u32 + h > img.height() {
        return None;
    }
    Some(image::RgbaImage::from_fn(w, h, |px, py| {
        *img.get_pixel(x as u32 + px, y as u32 + py)
    }))
}

fn save_image(img: &RgbaImage, dir: &Path, ext: &str) -> Option<PathBuf> {
    std::fs::create_dir_all(dir).ok()?;
    let name = timestamp_name(ext);
    let path = dir.join(&name);
    let format = match ext {
        "png" => ImageFormat::Png,
        "jpg" | "jpeg" => ImageFormat::Jpeg,
        "webp" => ImageFormat::WebP,
        "bmp" => ImageFormat::Bmp,
        _ => return None,
    };
    let mut file = std::fs::File::create(&path).ok()?;
    img.write_to(&mut file, format).ok()?;
    Some(path)
}

/// 用 GDI 把水印文字渲染成带 alpha 的图层，再低透明度混合到图片右下角。
unsafe fn watermark(img: &RgbaImage, text: &str) -> Option<RgbaImage> {
    if text.trim().is_empty() {
        return Some(img.clone());
    }
    let w = img.width() as i32;
    let h = img.height() as i32;
    let screen_dc = GetDC(HWND::default());
    if screen_dc.is_invalid() {
        return Some(img.clone());
    }
    let mem_dc = CreateCompatibleDC(screen_dc);
    let bmi = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w,
            biHeight: -h,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
    let Ok(bitmap) = CreateDIBSection(mem_dc, &bmi, DIB_RGB_COLORS, &mut bits, None, 0) else {
        let _ = DeleteDC(mem_dc);
        let _ = ReleaseDC(HWND::default(), screen_dc);
        return Some(img.clone());
    };
    let old_bmp = SelectObject(mem_dc, bitmap);
    let font = CreateFontW(
        -(20i32),
        0,
        0,
        0,
        FW_BOLD.0 as i32,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        0,
        PCWSTR(wide("Microsoft YaHei UI").as_ptr()),
    );
    let old_font = SelectObject(mem_dc, font);
    let _ = SetTextColor(mem_dc, COLORREF(0x00FFFFFF));
    let _ = SetBkMode(mem_dc, TRANSPARENT);
    let mut rect = RECT { left: 0, top: 0, right: w - 12, bottom: h - 12 };
    let mut text_wide = wide(text);
    let _ = DrawTextW(
        mem_dc,
        &mut text_wide,
        &mut rect,
        DT_RIGHT | DT_BOTTOM | DT_SINGLELINE | DT_NOCLIP,
    );
    let layer = std::slice::from_raw_parts(bits as *const u8, (w as usize) * (h as usize) * 4);
    let mut out = img.clone();
    const ALPHA: f32 = 0.42;
    for y in 0..h as usize {
        for x in 0..w as usize {
            let i = (y * w as usize + x) * 4;
            let lum = (layer[i].max(layer[i + 1]).max(layer[i + 2]) as f32) / 255.0;
            if lum <= 0.02 {
                continue;
            }
            let src = out.get_pixel_mut(x as u32, y as u32);
            let a = lum * ALPHA;
            let blend = |c: u8| -> u8 {
                ((c as f32) * (1.0 - a) + 255.0 * a).round().clamp(0.0, 255.0) as u8
            };
            *src = Rgba([blend(src[0]), blend(src[1]), blend(src[2]), 255]);
        }
    }
    let _ = SelectObject(mem_dc, old_font);
    let _ = SelectObject(mem_dc, old_bmp);
    let _ = DeleteObject(font);
    let _ = DeleteObject(bitmap);
    let _ = DeleteDC(mem_dc);
    let _ = ReleaseDC(HWND::default(), screen_dc);
    Some(out)
}

/// 估算相邻两帧的纵向滚动距离（像素）。
/// 将画面切成若干小块并排除位置不变的小块（固定顶栏 / 侧栏 / 纯色区域），
/// 对所有候选位移累加块误差求最小：真实位移会让所有滚动内容块精确贴合，
/// 对固定栏、重复文字行、局部动画以及轻微抗锯齿差异都比较稳健。
fn scroll_delta(prev: &RgbaImage, next: &RgbaImage) -> Option<usize> {
    if prev.dimensions() != next.dimensions() {
        return None;
    }
    let (wu, hu) = prev.dimensions();
    let w = wu as usize;
    let h = hu as usize;
    if h < 60 || w < 16 {
        return None;
    }
    let pw = w.min(80);
    let ph = h.min(20);
    let min_d = 1usize;
    let max_d = 600.min(h.saturating_sub(ph + 4));
    if max_d < min_d || pw < 8 {
        return None;
    }
    let lum = |img: &RgbaImage| -> Vec<u8> {
        let raw = img.as_raw();
        let mut out = vec![0u8; w * h];
        for i in 0..w * h {
            let j = i * 4;
            out[i] = (((raw[j] as u32) * 77 + (raw[j + 1] as u32) * 150 + (raw[j + 2] as u32) * 29) >> 8) as u8;
        }
        out
    };
    let plum = lum(prev);
    let nlum = lum(next);
    let ncols = 10usize;
    let cols_off: Vec<usize> = (0..ncols).map(|i| i * (pw - 1) / (ncols - 1)).collect();
    struct Patch {
        x0: usize,
        y0: usize,
        vals: Vec<u8>,
    }
    let mut patches: Vec<Patch> = Vec::new();
    for yi in 0..4usize {
        let y0 = (h - ph) * yi / 3;
        for xi in 0..4usize {
            let x0 = (w - pw) * xi / 3;
            let mut same = 0i64;
            let mut count = 0i64;
            for y in 0..ph {
                let base = (y0 + y) * w + x0;
                for &off in &cols_off {
                    same += (nlum[base + off] as i32 - plum[base + off] as i32).abs() as i64;
                    count += 1;
                }
            }
            // 完全相同（零变化）的块属于固定栏 / 纯色背景，不参与滚动匹配；
            // 阈值必须足够低：重复行页面里往往只有行号等极小区域发生变化
            if (same as f64) / (count.max(1) as f64) < 0.4 {
                continue;
            }
            let mut vals = Vec::with_capacity(ph * ncols);
            for y in 0..ph {
                let base = (y0 + y) * w + x0;
                for &off in &cols_off {
                    vals.push(nlum[base + off]);
                }
            }
            patches.push(Patch { x0, y0, vals });
        }
    }
    if patches.len() < 2 {
        return None;
    }
    let samples = (ph * ncols) as f64;
    // 逐块投票：动画/视频/变色吸顶栏等少数动态块不参与否决；
    // 只要多数内容块能在某个位移处精确对上，就认为发生了滚动。
    let match_err = 16.0f64;
    let mut best_d = 0usize;
    let mut best_good = 0usize;
    let mut best_avg = f64::INFINITY;
    let mut errs: Vec<f64> = Vec::with_capacity(patches.len());
    for d in min_d..=max_d {
        errs.clear();
        for p in &patches {
            let py = p.y0 + d;
            if py + ph > h {
                continue;
            }
            let mut e = 0u64;
            let mut k = 0usize;
            for y in 0..ph {
                let base = (py + y) * w + p.x0;
                for &off in &cols_off {
                    e += (p.vals[k] as i32 - plum[base + off] as i32).unsigned_abs() as u64;
                    k += 1;
                }
            }
            errs.push((e as f64 / samples).min(80.0));
        }
        let cnt = errs.len();
        if cnt < 2 {
            continue;
        }
        let mut good = 0usize;
        let mut sum = 0f64;
        for &e in &errs {
            if e < match_err {
                good += 1;
                sum += e;
            }
        }
        if good < 2 || good * 4 < patches.len() {
            continue;
        }
        let avg = sum / good as f64;
        if good > best_good || (good == best_good && avg < best_avg) {
            best_good = good;
            best_avg = avg;
            best_d = d;
        }
    }
    if best_good < 2 || best_d == 0 {
        return None;
    }
    Some(best_d)
}

/// 抽样比较两帧是否几乎相同（滚动到底后画面不再变化）。
fn frames_similar(a: &RgbaImage, b: &RgbaImage) -> bool {
    if a.dimensions() != b.dimensions() {
        return false;
    }
    let (w, h) = a.dimensions();
    if w == 0 || h == 0 {
        return true;
    }
    let wu = w as usize;
    let hu = h as usize;
    let step_x = (wu / 160).max(1);
    let step_y = (hu / 160).max(1);
    let ar = a.as_raw();
    let br = b.as_raw();
    let mut changed = 0u64;
    let mut n = 0u64;
    let mut y = 0usize;
    while y < hu {
        let mut x = 0usize;
        while x < wu {
            let i = (y * wu + x) * 4;
            let d = (ar[i] as i32 - br[i] as i32).abs()
                .max((ar[i + 1] as i32 - br[i + 1] as i32).abs())
                .max((ar[i + 2] as i32 - br[i + 2] as i32).abs());
            if d > 12 {
                changed += 1;
            }
            n += 1;
            x += step_x;
        }
        y += step_y;
    }
    // 画面中真正变化的像素不足 0.2% 视为未滚动（忽略闪烁光标等微小变化）
    (changed as f64) / (n.max(1) as f64) < 0.002
}

/// 取一帧底部 rows 行，作为滚动新增的内容条带。
fn bottom_strip(img: &RgbaImage, rows: usize) -> RgbaImage {
    let w = img.width();
    let h = img.height();
    let d = (rows as u32).min(h).max(1);
    let start = h - d;
    let mut out = RgbaImage::new(w, d);
    for y in 0..d {
        for x in 0..w {
            out.put_pixel(x, y, *img.get_pixel(x, start + y));
        }
    }
    out
}

/// 把首帧完整画面与后续每帧的新增条带纵向堆叠，得到无缝长图。
fn stack_strips(strips: &[RgbaImage]) -> Option<RgbaImage> {
    if strips.is_empty() {
        return None;
    }
    if strips.len() == 1 {
        return Some(strips[0].clone());
    }
    const MAX_STITCH_HEIGHT: usize = 32_000;
    let w = strips[0].width();
    let mut total_h = 0usize;
    let mut count = 0usize;
    for strip in strips {
        if strip.width() != w {
            break;
        }
        let sh = strip.height() as usize;
        if total_h + sh > MAX_STITCH_HEIGHT {
            break;
        }
        total_h += sh;
        count += 1;
    }
    if count == 0 {
        return None;
    }
    let mut out = RgbaImage::new(w, total_h as u32);
    let mut cursor = 0usize;
    for strip in strips.iter().take(count) {
        let sh = strip.height() as usize;
        for y in 0..sh {
            for x in 0..w as usize {
                out.put_pixel(x as u32, (cursor + y) as u32, *strip.get_pixel(x as u32, y as u32));
            }
        }
        cursor += sh;
    }
    Some(out)
}

fn in_round_rect(x: i32, y: i32, rect: Rect, radius: i32) -> bool {
    if x < rect.left || x >= rect.right || y < rect.top || y >= rect.bottom {
        return false;
    }
    let r = radius
        .max(0)
        .min((rect.right - rect.left) / 2)
        .min((rect.bottom - rect.top) / 2);
    if r == 0 {
        return true;
    }
    let cx = if x < rect.left + r {
        rect.left + r
    } else if x >= rect.right - r {
        rect.right - r - 1
    } else {
        x
    };
    let cy = if y < rect.top + r {
        rect.top + r
    } else if y >= rect.bottom - r {
        rect.bottom - r - 1
    } else {
        y
    };
    let dx = x - cx;
    let dy = y - cy;
    dx * dx + dy * dy <= r * r
}

fn paint_round_rect(
    pixels: &mut [u32], w: usize, h: usize, bounds: &Rect,
    rect: Rect, radius: i32, color: u32,
) {
    let x0 = (rect.left - bounds.left).max(0) as usize;
    let y0 = (rect.top - bounds.top).max(0) as usize;
    let x1 = (rect.right - bounds.left).min(w as i32).max(0) as usize;
    let y1 = (rect.bottom - bounds.top).min(h as i32).max(0) as usize;
    for y in y0..y1.min(h) {
        let row = y * w;
        for x in x0..x1.min(w) {
            if in_round_rect((x + bounds.left as usize) as i32, (y + bounds.top as usize) as i32, rect, radius) {
                pixels[row + x] = color;
            }
        }
    }
}

fn paint_rect(
    pixels: &mut [u32], w: usize, h: usize, bounds: &Rect,
    rect: Rect, color: u32, border: usize,
) {
    let x0 = (rect.left - bounds.left).max(0) as usize;
    let y0 = (rect.top - bounds.top).max(0) as usize;
    let x1 = (rect.right - bounds.left).min(w as i32).max(0) as usize;
    let y1 = (rect.bottom - bounds.top).min(h as i32).max(0) as usize;
    if x0 >= x1 || y0 >= y1 || x0 >= w || y0 >= h {
        return;
    }
    let x1 = x1.min(w);
    let y1 = y1.min(h);
    if border == 0 {
        for y in y0..y1 {
            let row = y * w;
            pixels[row + x0..row + x1].fill(color);
        }
        return;
    }
    let b = border.min(x1 - x0).min(y1 - y0);
    for y in y0..(y0 + b).min(y1) {
        let row = y * w;
        pixels[row + x0..row + x1].fill(color);
    }
    for y in (y1.saturating_sub(b)).max(y0)..y1 {
        let row = y * w;
        pixels[row + x0..row + x1].fill(color);
    }
    let mid0 = (y0 + b).min(y1);
    let mid1 = y1.saturating_sub(b).max(y0);
    if mid0 < mid1 {
        let xl = (x0 + b).min(x1);
        let xr = x1.saturating_sub(b).max(x0);
        for y in mid0..mid1 {
            let row = y * w;
            if x0 < xl {
                pixels[row + x0..row + xl].fill(color);
            }
            if xr < x1 {
                pixels[row + xr..row + x1].fill(color);
            }
        }
    }
}

unsafe fn draw_dc_text(dc: HDC, x: i32, y: i32, w: i32, h: i32, text: &str, font: HFONT, color: COLORREF, centered: bool) {
    let old = SelectObject(dc, font);
    let _ = SetBkMode(dc, TRANSPARENT);
    let _ = SetTextColor(dc, color);
    let mut buf = wide(text);
    let mut r = RECT { left: x, top: y, right: x + w, bottom: y + h };
    let fmt = if centered { DT_CENTER | DT_VCENTER | DT_SINGLELINE } else { DT_LEFT | DT_VCENTER | DT_SINGLELINE };
    let _ = DrawTextW(dc, &mut buf, &mut r, fmt);
    let _ = SelectObject(dc, old);
}

/// 在覆盖层 DIB 上写文字，并把该区域的 alpha 修正为不透明（GDI 写 DIB 时 alpha 字节为 0）。
unsafe fn overlay_text(st: &mut OverlayState, x: i32, y: i32, w: i32, h: i32, text: &str, font: HFONT, color: COLORREF, centered: bool) {
    draw_dc_text(st.mem_dc, x, y, w, h, text, font, color, centered);
    let sw = st.bounds.width() as usize;
    let sh = st.bounds.height() as usize;
    let x0 = x.max(0) as usize;
    let y0 = y.max(0) as usize;
    let x1 = (x + w).min(sw as i32).max(0) as usize;
    let y1 = (y + h).min(sh as i32).max(0) as usize;
    if x0 >= x1 || y0 >= y1 {
        return;
    }
    let pixels = std::slice::from_raw_parts_mut(st.bits as *mut u32, sw * sh);
    for row in y0..y1 {
        for px in &mut pixels[row * sw + x0..row * sw + x1] {
            *px |= 0xFF000000;
        }
    }
}

unsafe fn present_layered(st: &OverlayState) {
    let blend = BLENDFUNCTION {
        BlendOp: AC_SRC_OVER as u8,
        BlendFlags: 0,
        SourceConstantAlpha: 255,
        AlphaFormat: AC_SRC_ALPHA as u8,
    };
    let pt = POINT { x: st.bounds.left, y: st.bounds.top };
    let sz = SIZE { cx: st.bounds.width(), cy: st.bounds.height() };
    let src = POINT { x: 0, y: 0 };
    if let Err(e) = UpdateLayeredWindow(
        st.wnd, HDC::default(), Some(&pt), Some(&sz), st.mem_dc, Some(&src),
        COLORREF(0), Some(&blend), ULW_ALPHA,
    ) {
        static LOGGED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
        if !LOGGED.swap(true, Ordering::SeqCst) {
            crate::log::warn(format!("截图覆盖层绘制失败：{e}"));
        }
    }
}

/// 取色后的确认卡片：显示色块、HEX、RGB 与“已复制到剪贴板”，短暂停留后自动关闭。
unsafe fn draw_color_confirm(st: &mut OverlayState) {
    let Some((r, g, b)) = st.picked else { return };
    let w = st.bounds.width() as usize;
    let h = st.bounds.height() as usize;
    if st.bgra.len() != w * h {
        return;
    }
    let cw = 430i32.min(w as i32 - 40).max(240);
    let ch = 158i32.min(h as i32 - 40).max(110);
    let cx = ((w as i32) - cw) / 2;
    let cy = ((h as i32) - ch) / 2;
    let swatch = 86i32.min(ch - 44).max(48);
    let sx = cx + 24;
    let sy = cy + (ch - swatch) / 2;
    {
        let pixels = std::slice::from_raw_parts_mut(st.bits as *mut u32, w * h);
        pixels.fill(0xCC000000);
        let bd = st.bounds;
        paint_rect(pixels, w, h, &bd, Rect { left: bd.left + cx, top: bd.top + cy, right: bd.left + cx + cw, bottom: bd.top + cy + ch }, 0xFF4A4C5A, 0);
        paint_rect(pixels, w, h, &bd, Rect { left: bd.left + cx + 1, top: bd.top + cy + 1, right: bd.left + cx + cw - 1, bottom: bd.top + cy + ch - 1 }, 0xFF1B1C22, 0);
        let color = (0xFFu32 << 24) | ((r as u32) << 16) | ((g as u32) << 8) | (b as u32);
        paint_rect(pixels, w, h, &bd, Rect { left: bd.left + sx, top: bd.top + sy, right: bd.left + sx + swatch, bottom: bd.top + sy + swatch }, 0xFFFFFFFF, 2);
        paint_rect(pixels, w, h, &bd, Rect { left: bd.left + sx + 2, top: bd.top + sy + 2, right: bd.left + sx + swatch - 2, bottom: bd.top + sy + swatch - 2 }, color, 0);
    }
    let tx = sx + swatch + 22;
    let tw = cx + cw - tx - 16;
    if tw > 60 {
        let hex = format!("#{:02X}{:02X}{:02X}", r, g, b);
        overlay_text(st, tx, cy + 32, tw, 40, &hex, st.font_big, COLORREF(0x00FFFFFF), false);
        overlay_text(st, tx, cy + 78, tw, 24, &format!("RGB {}, {}, {}", r, g, b), st.font_ui, COLORREF(0x00C8CAD4), false);
        overlay_text(st, tx, cy + 106, tw, 24, "已复制到剪贴板", st.font_ui, COLORREF(0x00C8CAD4), false);
    }
    present_layered(st);
}

unsafe fn draw_overlay(st: &mut OverlayState) {
    if st.bits.is_null() || st.mem_dc.is_invalid() {
        return;
    }
    if st.mode == OverlayMode::Color && st.picked.is_some() {
        draw_color_confirm(st);
        return;
    }
    let w = st.bounds.width() as usize;
    let h = st.bounds.height() as usize;
    if st.bgra.len() != w * h {
        return;
    }
    let pixels = std::slice::from_raw_parts_mut(st.bits as *mut u32, w * h);
    // 半透明黑幕（BGRA，alpha=120）
    // A layered window needs nonzero alpha to receive clicks outside the lens.
    pixels.fill(if st.mode == OverlayMode::Color { 0x4D000000 } else { 0x78000000 });

    let sel = st.rect.map(|r| r.clamp_to(st.bounds));
    if let Some(r) = sel {
        // 选区内还原真实画面，形成"手电筒"效果（整行内存拷贝，避免逐像素循环）
        let x0 = (r.left - st.bounds.left).max(0) as usize;
        let y0 = (r.top - st.bounds.top).max(0) as usize;
        let x1 = (r.right - st.bounds.left).min(w as i32).max(0) as usize;
        let y1 = (r.bottom - st.bounds.top).min(h as i32).max(0) as usize;
        if x0 < x1 && y0 < y1 {
            for sy in y0..y1 {
                let start = sy * w + x0;
                let end = sy * w + x1;
                pixels[start..end].copy_from_slice(&st.bgra[start..end]);
            }
        }
        paint_rect(pixels, w, h, &st.bounds, r, 0xFFFF3B6C, 2); // 玫红描边
    }

    if st.mode == OverlayMode::Region {
        // 十字参考线（预乘 alpha 叠加半透明白）
        let cx = st.cursor.x - st.bounds.left;
        let cy = st.cursor.y - st.bounds.top;
        if cx >= 0 && cy >= 0 && (cx as usize) < w && (cy as usize) < h {
            const A: u32 = 60;
            const INV: u32 = 255 - A;
            let overlay_line = |dst: &mut u32| {
                let d = *dst;
                let da = (d >> 24) & 0xff;
                let dr = (d >> 16) & 0xff;
                let dg = (d >> 8) & 0xff;
                let db = d & 0xff;
                let a = (da * INV / 255 + A).min(255);
                let r = (dr * INV / 255 + A).min(255);
                let g = (dg * INV / 255 + A).min(255);
                let b = (db * INV / 255 + A).min(255);
                *dst = (a << 24) | (r << 16) | (g << 8) | b;
            };
            let row = cy as usize * w;
            for x in 0..w {
                overlay_line(&mut pixels[row + x]);
            }
            let col = cx as usize;
            for y in 0..h {
                overlay_line(&mut pixels[y * w + col]);
            }
        }
    }

    if matches!(st.mode, OverlayMode::Color | OverlayMode::Region) {
        // 光标周围放大镜：11x11 像素，每格放大 12 倍
        let cx = st.cursor.x - st.bounds.left;
        let cy = st.cursor.y - st.bounds.top;
        let scale = 12i32;
        let span = 5i32;
        let lens_size = (span * 2 + 1) * scale;
        let place = |cursor: i32, limit: i32| {
            let offset = if cursor + 20 + lens_size <= limit {
                cursor + 20
            } else {
                cursor - 20 - lens_size
            };
            offset.clamp(0, (limit - lens_size).max(0))
        };
        let ox = place(cx, w as i32);
        let oy = place(cy, h as i32);
        for gy in -span..=span {
            for gx in -span..=span {
                let sx = cx + gx;
                let sy = cy + gy;
                if sx < 0 || sy < 0 || sx as usize >= w || sy as usize >= h {
                    continue;
                }
                let c = st.bgra[sy as usize * w + sx as usize];
                let x_start = ox + (gx + span) * scale;
                let y_start = oy + (gy + span) * scale;
                for py in 0..scale {
                    let dy = y_start + py;
                    if dy < 0 || dy as usize >= h {
                        continue;
                    }
                    let row = dy as usize * w;
                    for px in 0..scale {
                        let dx = x_start + px;
                        if dx >= 0 && (dx as usize) < w {
                            pixels[row + dx as usize] = c;
                        }
                    }
                }
            }
        }
        paint_rect(
            pixels, w, h, &st.bounds,
            Rect { left: st.bounds.left + ox, top: st.bounds.top + oy,
                   right: st.bounds.left + ox + (span * 2 + 1) * scale,
                   bottom: st.bounds.top + oy + (span * 2 + 1) * scale },
            0xFFFFFFFF,
            2,
        );
        let center = Rect {
            left: st.bounds.left + ox + span * scale,
            top: st.bounds.top + oy + span * scale,
            right: st.bounds.left + ox + (span + 1) * scale,
            bottom: st.bounds.top + oy + (span + 1) * scale,
        };
        paint_rect(pixels, w, h, &st.bounds, center, 0xFF55C9FF, 1);
    }

    // 顶部操作提示条
    let ov_txt = crate::i18n::capture_overlay_texts(&st.lang);
    let hint = if st.mode == OverlayMode::Region {
        ov_txt.region_hint
    } else {
        ov_txt.color_hint
    };
    let hw = (520i32).min(w as i32 - 16).max(120);
    let hh = 32i32;
    let hx = ((w as i32) - hw) / 2;
    let hy = 22i32.min(h as i32 - hh).max(0);
    let hint_rect = Rect {
        left: st.bounds.left + hx, top: st.bounds.top + hy,
        right: st.bounds.left + hx + hw, bottom: st.bounds.top + hy + hh,
    };
    paint_rect(pixels, w, h, &st.bounds, hint_rect, 0xFF4A4C5A, 0);
    paint_rect(pixels, w, h, &st.bounds,
        Rect { left: hint_rect.left + 1, top: hint_rect.top + 1, right: hint_rect.right - 1, bottom: hint_rect.bottom - 1 },
        0xFF1B1C22, 0);
    overlay_text(st, hx, hy, hw, hh, hint, st.font_ui, COLORREF(0x00EEE8E6), true);
    present_layered(st);
}

unsafe fn mouse_screen_point(hwnd: HWND, lparam: LPARAM) -> POINT {
    let mut point = POINT {
        x: lparam.0 as i16 as i32,
        y: (lparam.0 >> 16) as i16 as i32,
    };
    let _ = ClientToScreen(hwnd, &mut point);
    point
}
unsafe extern "system" fn overlay_wndproc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    let ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA);
    if ptr == 0 {
        return DefWindowProcW(hwnd, msg, wparam, lparam);
    }
    let state = &mut *(ptr as *mut OverlayState);
    match msg {
        WM_LBUTTONDOWN => {
            if state.picked.is_some() {
                return LRESULT(0);
            }
            let p = mouse_screen_point(hwnd, lparam);
            state.anchor = Some(p);
            state.cursor = p;
            let _ = SetCapture(hwnd);
            return LRESULT(0);
        }
        WM_MOUSEMOVE => {
            if state.picked.is_some() {
                return LRESULT(0);
            }
            let p = mouse_screen_point(hwnd, lparam);
            let moved = p.x != state.cursor.x || p.y != state.cursor.y;
            state.cursor = p;
            if let Some(a) = state.anchor.filter(|_| state.mode != OverlayMode::Color) {
                state.rect = Some(Rect::normalized(a, p));
            }
            if moved {
                draw_overlay(state);
            }
            return LRESULT(0);
        }
        WM_LBUTTONUP => {
            if state.picked.is_some() {
                return LRESULT(0);
            }
            let _ = ReleaseCapture();
            let p = mouse_screen_point(hwnd, lparam);
            state.cursor = p;
            match state.mode {
                OverlayMode::Region => {
                    state.rect = state.anchor.and_then(|a| {
                        let r = Rect::normalized(a, p).clamp_to(state.bounds);
                        // 误触（几乎未拖动）视为取消，避免生成 1×1 截图
                        if r.right - r.left < 3 || r.bottom - r.top < 3 { None } else { Some(r) }
                    });
                    state.done = true;
                    let _ = DestroyWindow(hwnd);
                }
                OverlayMode::Color => {
                    // 取松手瞬间光标所在的像素，而不是按下瞬间的 anchor（点击时鼠标轻微移动会导致取到相邻像素）
                    let lx = p.x - state.bounds.left;
                    let ly = p.y - state.bounds.top;
                    if lx >= 0 && ly >= 0 && lx < state.screen.width() as i32 && ly < state.screen.height() as i32 {
                        let px = state.screen.get_pixel(lx as u32, ly as u32);
                        state.picked = Some((px[0], px[1], px[2]));
                        draw_overlay(state);
                        let _ = SetTimer(hwnd, TIMER_COLOR_CONFIRM, 1300, None);
                    } else {
                        state.done = true;
                        let _ = DestroyWindow(hwnd);
                    }
                }
            }
            return LRESULT(0);
        }
        WM_RBUTTONDOWN => {
            if state.picked.is_some() {
                return LRESULT(0);
            }
            state.done = true;
            state.rect = None;
            let _ = DestroyWindow(hwnd);
            return LRESULT(0);
        }
        WM_KEYDOWN => {
            if state.picked.is_some() {
                return LRESULT(0);
            }
            let vk = wparam.0 as u16;
            if vk == VK_ESCAPE.0 {
                state.done = true;
                state.rect = None;
                let _ = DestroyWindow(hwnd);
                return LRESULT(0);
            } else if vk == VK_RETURN.0 {
                if state.mode == OverlayMode::Color {
                    let p = state.cursor;
                    let lx = p.x - state.bounds.left;
                    let ly = p.y - state.bounds.top;
                    if lx >= 0 && ly >= 0 && lx < state.screen.width() as i32 && ly < state.screen.height() as i32 {
                        let px = state.screen.get_pixel(lx as u32, ly as u32);
                        state.picked = Some((px[0], px[1], px[2]));
                        draw_overlay(state);
                        let _ = SetTimer(hwnd, TIMER_COLOR_CONFIRM, 1300, None);
                        return LRESULT(0);
                    }
                    state.rect = Some(Rect { left: p.x, top: p.y, right: p.x + 1, bottom: p.y + 1 });
                }
                state.done = true;
                let _ = DestroyWindow(hwnd);
                return LRESULT(0);
            }
        }
        WM_TIMER => {
            match wparam.0 as usize {
                TIMER_ESC => {
                    if state.picked.is_none() && (GetAsyncKeyState(VK_ESCAPE.0 as i32) as u16 & 0x8000) != 0 {
                        state.done = true;
                        state.rect = None;
                        let _ = DestroyWindow(hwnd);
                    }
                }
                TIMER_COLOR_CONFIRM => {
                    if state.picked.is_some() {
                        let _ = KillTimer(hwnd, TIMER_COLOR_CONFIRM);
                        state.done = true;
                        let _ = DestroyWindow(hwnd);
                    }
                }
                _ => {}
            }
            return LRESULT(0);
        }
        WM_DESTROY => {
            let _ = KillTimer(hwnd, TIMER_COLOR_CONFIRM);
            let _ = KillTimer(hwnd, TIMER_ESC);
            PostQuitMessage(0);
            return LRESULT(0);
        }
        _ => {}
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

fn ensure_overlay_class() -> bool {
    static REGISTERED: OnceLock<bool> = OnceLock::new();
    *REGISTERED.get_or_init(|| unsafe {
        let class = WNDCLASSW {
            lpfnWndProc: Some(overlay_wndproc),
            hInstance: HINSTANCE::from(GetModuleHandleW(PCWSTR::null()).unwrap_or_default()),
            lpszClassName: PCWSTR(wide(OVERLAY_CLASS).as_ptr()),
            ..Default::default()
        };
        RegisterClassW(&class) != 0
    })
}

/// 在独立 UI 线程上跑覆盖层（区域选择 / 取色 / 滚动截屏），不阻塞 Tauri 主循环。
fn run_overlay(
    mode: OverlayMode,
    bounds: Rect,
    initial_rect: Option<Rect>,
    lang: String,
) -> OverlayResult {
    let (tx, rx) = mpsc::channel::<OverlayResult>();
    std::thread::spawn(move || unsafe {
        if !ensure_overlay_class() {
            crate::log::warn("截图覆盖层窗口类注册失败".to_string());
            let _ = tx.send(match mode {
                OverlayMode::Region => OverlayResult::Region(None),
                OverlayMode::Color => OverlayResult::Color(None),
            });
            return;
        }
        let Some(screen) = grab_screen(bounds) else {
            crate::log::warn("截图抓取屏幕失败".to_string());
            let _ = tx.send(match mode {
                OverlayMode::Region => OverlayResult::Region(None),
                OverlayMode::Color => OverlayResult::Color(None),
            });
            return;
        };
        let ex_style = WS_EX_LAYERED | WS_EX_TOOLWINDOW;
        let ov_txt = crate::i18n::capture_overlay_texts(&lang);
        let Ok(hwnd) = CreateWindowExW(
            ex_style,
            PCWSTR(wide(OVERLAY_CLASS).as_ptr()),
            PCWSTR(wide(ov_txt.overlay_win_title).as_ptr()),
            WS_POPUP | WS_VISIBLE,
            bounds.left, bounds.top, bounds.width(), bounds.height(),
            HWND::default(), None,
            HINSTANCE::from(GetModuleHandleW(PCWSTR::null()).unwrap_or_default()), None,
        ) else {
            crate::log::warn(format!("截图覆盖层窗口创建失败: {}", std::io::Error::last_os_error()));
            let _ = tx.send(match mode {
                OverlayMode::Region => OverlayResult::Region(None),
                OverlayMode::Color => OverlayResult::Color(None),
            });
            return;
        };
        let mem_dc = CreateCompatibleDC(HDC::default());
        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: bounds.width(),
                biHeight: -bounds.height(),
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0,
                ..Default::default()
            },
            ..Default::default()
        };
        let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
        let Ok(bitmap) = CreateDIBSection(mem_dc, &bmi, DIB_RGB_COLORS, &mut bits, None, 0)
        else {
            crate::log::warn("截图覆盖层位图创建失败".to_string());
            let _ = tx.send(match mode {
                OverlayMode::Region => OverlayResult::Region(None),
                OverlayMode::Color => OverlayResult::Color(None),
            });
            return;
        };
        // 关键：把 DIB 选入内存 DC，UpdateLayeredWindow 才能读到像素缓冲
        let old_bmp = SelectObject(mem_dc, bitmap);
        let bgra: Vec<u32> = screen
            .pixels()
            .map(|p| ((255u32) << 24) | ((p[0] as u32) << 16) | ((p[1] as u32) << 8) | p[2] as u32)
            .collect();
        let font_ui = CreateFontW(
            -15i32, 0, 0, 0, 400, 0, 0, 0, 0, 0, 0, 0, 0,
            PCWSTR(wide("Microsoft YaHei UI").as_ptr()),
        );
        let font_big = CreateFontW(
            -26i32, 0, 0, 0, FW_BOLD.0 as i32, 0, 0, 0, 0, 0, 0, 0, 0,
            PCWSTR(wide("Microsoft YaHei UI").as_ptr()),
        );
        let mut cursor = POINT::default();
        let _ = GetCursorPos(&mut cursor);
        let mut state = Box::new(OverlayState {
            mode,
            bounds,
            screen,
            anchor: None,
            cursor,
            rect: initial_rect,
            done: false,
            picked: None,
            wnd: hwnd,
            mem_dc,
            bits,
            bgra,
            font_ui,
            font_big,
            lang,
        });
        SetWindowLongPtrW(hwnd, GWLP_USERDATA, (&mut *state as *mut OverlayState) as isize);
        let _ = ShowWindow(hwnd, SW_SHOW);
        let _ = UpdateWindow(hwnd);
        draw_overlay(&mut state);
        let _ = SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE);
        let _ = SetForegroundWindow(hwnd);
        let _ = SetTimer(hwnd, TIMER_ESC, 50, None);
        let mut msg = std::mem::zeroed();
        while GetMessageW(&mut msg, HWND::default(), 0, 0).into() {
            let _ = TranslateMessage(&msg);
            let _ = DispatchMessageW(&msg);
            if state.done {
                break;
            }
        }
        SetWindowLongPtrW(hwnd, GWLP_USERDATA, 0);
        let _ = SelectObject(mem_dc, old_bmp);
        let _ = DeleteDC(mem_dc);
        if !bitmap.is_invalid() {
            let _ = DeleteObject(bitmap);
        }
        let _ = DeleteObject(font_ui);
        let _ = DeleteObject(font_big);
        let result = match state.mode {
            OverlayMode::Region => OverlayResult::Region(
                state.rect.and_then(|rect| crop(&state.screen, bounds, rect).map(|image| (rect, image)))
            ),
            OverlayMode::Color => OverlayResult::Color(state.picked),
        };
        let _ = tx.send(result);
    });
    rx.recv_timeout(Duration::from_secs(120)).unwrap_or_else(|_| match mode {
        OverlayMode::Region => OverlayResult::Region(None),
        OverlayMode::Color => OverlayResult::Color(None),
    })
}

struct LayerDib {
    dc: HDC,
    bmp: HBITMAP,
    old: HGDIOBJ,
    bits: *mut core::ffi::c_void,
}

unsafe fn create_layer_dib(w: i32, h: i32) -> Option<LayerDib> {
    let dc = CreateCompatibleDC(HDC::default());
    if dc.is_invalid() {
        return None;
    }
    let bmi = BITMAPINFO {
        bmiHeader: BITMAPINFOHEADER {
            biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
            biWidth: w.max(1),
            biHeight: -h.max(1),
            biPlanes: 1,
            biBitCount: 32,
            biCompression: BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    };
    let mut bits: *mut core::ffi::c_void = std::ptr::null_mut();
    let Ok(bmp) = CreateDIBSection(dc, &bmi, DIB_RGB_COLORS, &mut bits, None, 0) else {
        let _ = DeleteDC(dc);
        return None;
    };
    let old = SelectObject(dc, bmp);
    Some(LayerDib { dc, bmp, old, bits })
}

impl LayerDib {
    unsafe fn release(&mut self) {
        if !self.dc.is_invalid() {
            let _ = SelectObject(self.dc, self.old);
            let _ = DeleteDC(self.dc);
            self.dc = HDC::default();
        }
        if !self.bmp.is_invalid() {
            let _ = DeleteObject(self.bmp);
            self.bmp = HBITMAP::default();
        }
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum SessionKind {
    Scroll,
    Record,
}

enum SessionOutput {
    Scroll(Vec<RgbaImage>),
    Record(Vec<RgbaImage>),
}

struct SessionUi {
    kind: SessionKind,
    bounds: Rect,
    rect: Rect,
    frames: Vec<RgbaImage>,
    strips: Vec<RgbaImage>,
    last_frame: Option<RgbaImage>,
    last_wheel: Instant,
    awaiting: bool,
    same_ticks: usize,
    no_delta_ticks: usize,
    stall_wheels: usize,
    wheel_sends: usize,
    est_height: usize,
    max_frames: usize,
    max_height: usize,
    finished: bool,
    cancelled: bool,
    tail_rect: Option<Rect>,
    target_root: HWND,
    border_hwnd: HWND,
    bar_hwnd: HWND,
    border_dib: LayerDib,
    bar_dib: LayerDib,
    bar_font: HFONT,
    bar_x: i32,
    bar_y: i32,
    bar_w: i32,
    bar_h: i32,
    bar_inside_region: bool,
    bar_status: String,
    lang: String,
}

const BAR_W: i32 = 640;
const BAR_H: i32 = 44;

fn bar_confirm_rect(w: i32) -> Rect {
    Rect { left: w - 186, top: 8, right: w - 76, bottom: 36 }
}
fn bar_cancel_rect(w: i32) -> Rect {
    Rect { left: w - 68, top: 8, right: w - 12, bottom: 36 }
}

unsafe fn draw_session_bar(ui: &mut SessionUi) {
    let w = ui.bar_w as usize;
    let h = ui.bar_h as usize;
    if w == 0 || h == 0 || ui.bar_dib.bits.is_null() {
        return;
    }
    let confirm = bar_confirm_rect(ui.bar_w);
    let cancel = bar_cancel_rect(ui.bar_w);
    let base = Rect { left: 0, top: 0, right: ui.bar_w, bottom: ui.bar_h };
    {
        let pixels = std::slice::from_raw_parts_mut(ui.bar_dib.bits as *mut u32, w * h);
        pixels.fill(0);
        paint_round_rect(pixels, w, h, &base, base, 14, 0xFF3B3F52);
        paint_round_rect(pixels, w, h, &base, Rect { left: 1, top: 1, right: ui.bar_w - 1, bottom: ui.bar_h - 1 }, 13, 0xFF171A24);
        paint_round_rect(pixels, w, h, &base, Rect { left: confirm.left, top: confirm.top, right: confirm.right, bottom: confirm.bottom }, 9, 0xFFFF3B6C);
        paint_round_rect(pixels, w, h, &base, Rect { left: cancel.left, top: cancel.top, right: cancel.right, bottom: cancel.bottom }, 9, 0xFF2B2F3E);
        // 左侧状态指示点
        for y in 0..ui.bar_h {
            for x in 0..ui.bar_w {
                let dx = x - 15;
                let dy = y - ui.bar_h / 2;
                if dx * dx + dy * dy <= 9 {
                    pixels[(y as usize) * w + x as usize] = 0xFFFF3B6C;
                }
            }
        }
    }
    let ov_txt = crate::i18n::capture_overlay_texts(&ui.lang);
    let label = if ui.kind == SessionKind::Record { ov_txt.stop_and_save } else { ov_txt.done };
    let status = ui.bar_status.clone();
    draw_dc_text(ui.bar_dib.dc, 26, 0, confirm.left - 34, ui.bar_h, &status, ui.bar_font, COLORREF(0x00D9E0EC), false);
    draw_dc_text(ui.bar_dib.dc, confirm.left, confirm.top, confirm.right - confirm.left, confirm.bottom - confirm.top, label, ui.bar_font, COLORREF(0x00FFFFFF), true);
    draw_dc_text(ui.bar_dib.dc, cancel.left, cancel.top, cancel.right - cancel.left, cancel.bottom - cancel.top, ov_txt.cancel, ui.bar_font, COLORREF(0x00FFFFFF), true);
    {
        let pixels = std::slice::from_raw_parts_mut(ui.bar_dib.bits as *mut u32, w * h);
        for y in 0..h {
            for x in 0..w {
                let i = y * w + x;
                if in_round_rect(x as i32, y as i32, base, 14) {
                    pixels[i] |= 0xFF000000;
                } else {
                    pixels[i] = 0;
                }
            }
        }
    }
    let blend = BLENDFUNCTION {
        BlendOp: AC_SRC_OVER as u8,
        BlendFlags: 0,
        SourceConstantAlpha: 255,
        AlphaFormat: AC_SRC_ALPHA as u8,
    };
    let pt = POINT { x: ui.bar_x, y: ui.bar_y };
    let sz = SIZE { cx: ui.bar_w, cy: ui.bar_h };
    let src = POINT { x: 0, y: 0 };
    let _ = UpdateLayeredWindow(ui.bar_hwnd, HDC::default(), Some(&pt), Some(&sz), ui.bar_dib.dc, Some(&src), COLORREF(0), Some(&blend), ULW_ALPHA);
}

/// 会话期间：选区内部保持完全透明可穿透，选区外压暗，选区外沿描 3px 高亮边框。
unsafe fn draw_session_border(ui: &SessionUi) {
    let w = ui.bounds.width() as usize;
    let h = ui.bounds.height() as usize;
    if w == 0 || h == 0 || ui.border_dib.bits.is_null() {
        return;
    }
    let x0 = (ui.rect.left - ui.bounds.left).max(0) as usize;
    let y0 = (ui.rect.top - ui.bounds.top).max(0) as usize;
    let x1 = (ui.rect.right - ui.bounds.left).min(w as i32).max(0) as usize;
    let y1 = (ui.rect.bottom - ui.bounds.top).min(h as i32).max(0) as usize;
    {
        let pixels = std::slice::from_raw_parts_mut(ui.border_dib.bits as *mut u32, w * h);
        pixels.fill(0x78000000);
        if x0 < x1 && y0 < y1 {
            for y in y0..y1 {
                let row = y * w;
                pixels[row + x0..row + x1].fill(0);
            }
        }
        let t = 3usize;
        let bx0 = x0.saturating_sub(t);
        let by0 = y0.saturating_sub(t);
        let bx1 = (x1 + t).min(w);
        let by1 = (y1 + t).min(h);
        if by0 < y0 {
            for y in by0..y0 {
                pixels[y * w + bx0..y * w + bx1].fill(0xFFFF3B6C);
            }
        }
        if y1 < by1 {
            for y in y1..by1 {
                pixels[y * w + bx0..y * w + bx1].fill(0xFFFF3B6C);
            }
        }
        if bx0 < x0 {
            for y in y0..y1 {
                let row = y * w;
                pixels[row + bx0..row + x0].fill(0xFFFF3B6C);
            }
        }
        if x1 < bx1 {
            for y in y0..y1 {
                let row = y * w;
                pixels[row + x1..row + bx1].fill(0xFFFF3B6C);
            }
        }
    }
    let blend = BLENDFUNCTION {
        BlendOp: AC_SRC_OVER as u8,
        BlendFlags: 0,
        SourceConstantAlpha: 255,
        AlphaFormat: AC_SRC_ALPHA as u8,
    };
    let pt = POINT { x: ui.bounds.left, y: ui.bounds.top };
    let sz = SIZE { cx: ui.bounds.width(), cy: ui.bounds.height() };
    let src = POINT { x: 0, y: 0 };
    let _ = UpdateLayeredWindow(ui.border_hwnd, HDC::default(), Some(&pt), Some(&sz), ui.border_dib.dc, Some(&src), COLORREF(0), Some(&blend), ULW_ALPHA);
}

/// 滚动到底部时，选区底边可能高于可滚动视口底边，导致页面最下方的内容从未进入选区。
/// 这里在结束前临时隐藏覆盖层，把选区底边到视口底边之间的尾部内容补齐拼接到长图末尾。
unsafe fn append_bottom_tail(ui: &mut SessionUi) {
    let Some(tail) = ui.tail_rect.take() else { return };
    if ui.finished || ui.cancelled {
        return;
    }
    let tail_h = tail.height() as usize;
    if tail_h == 0 || ui.est_height + tail_h > ui.max_height {
        return;
    }
    if !ui.bar_hwnd.0.is_null() {
        let _ = ShowWindow(ui.bar_hwnd, SW_HIDE);
    }
    if !ui.border_hwnd.0.is_null() {
        let _ = ShowWindow(ui.border_hwnd, SW_HIDE);
    }
    std::thread::sleep(Duration::from_millis(60));
    if let Some(img) = grab_screen(tail) {
        ui.est_height += img.height() as usize;
        ui.strips.push(img);
    }
}

unsafe fn end_session(ui: &mut SessionUi, cancelled: bool) {
    if ui.finished || ui.cancelled {
        return;
    }
    if cancelled {
        ui.cancelled = true;
    } else {
        ui.finished = true;
    }
    let _ = KillTimer(ui.border_hwnd, SESSION_TIMER_CAPTURE);
    let _ = KillTimer(ui.border_hwnd, SESSION_TIMER_KEYS);
    let _ = KillTimer(ui.border_hwnd, SESSION_TIMER_AUTO);
    let bar = ui.bar_hwnd;
    ui.bar_hwnd = HWND::default();
    if !bar.0.is_null() {
        let _ = DestroyWindow(bar);
    }
    if !ui.border_hwnd.0.is_null() {
        let _ = DestroyWindow(ui.border_hwnd);
    }
}

unsafe fn session_tick(ui: &mut SessionUi) {
    if ui.finished || ui.cancelled {
        return;
    }
    if ui.bar_inside_region && !ui.bar_hwnd.0.is_null() {
        let _ = ShowWindow(ui.bar_hwnd, SW_HIDE);
    }
    let grabbed = grab_screen(ui.rect);
    if ui.bar_inside_region && !ui.bar_hwnd.0.is_null() {
        let _ = ShowWindow(ui.bar_hwnd, SW_SHOWNOACTIVATE);
    }
    let Some(frame) = grabbed else { return };
    match ui.kind {
        SessionKind::Scroll => {
            if let Some(last) = ui.last_frame.as_ref() {
                if frames_similar(last, &frame) {
                    if ui.awaiting {
                        ui.same_ticks += 1;
                    }
                    return;
                }
                ui.same_ticks = 0;
                let Some(step) = scroll_delta(last, &frame) else {
                    // 画面变化但不像纵向滚动（动画/切换页面等），跳过该帧避免拼坏
                    if ui.awaiting {
                        ui.no_delta_ticks += 1;
                    }
                    return;
                };
                if ui.strips.len() >= ui.max_frames || ui.est_height + step > ui.max_height {
                    end_session(ui, false);
                    return;
                }
                let strip = bottom_strip(&frame, step);
                ui.strips.push(strip);
                ui.last_frame = Some(frame);
                ui.est_height += step;
                ui.awaiting = false;
                ui.no_delta_ticks = 0;
                ui.stall_wheels = 0;
            } else {
                ui.est_height = frame.height() as usize;
                ui.last_frame = Some(frame.clone());
                ui.strips.push(frame);
            }
            ui.bar_status = crate::i18n::format_scroll_capture_status(&ui.lang, ui.strips.len(), ui.est_height);
        }
        SessionKind::Record => {
            if ui.frames.len() >= ui.max_frames {
                end_session(ui, false);
                return;
            }
            ui.frames.push(frame);
            let secs = ui.frames.len() as f32 * 0.11;
            ui.bar_status = crate::i18n::format_record_capture_status(&ui.lang, secs, ui.frames.len());
        }
    }
    draw_session_bar(ui);
}

unsafe extern "system" fn session_wndproc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
) -> LRESULT {
    let ptr = GetWindowLongPtrW(hwnd, GWLP_USERDATA);
    if ptr == 0 {
        return DefWindowProcW(hwnd, msg, wparam, lparam);
    }
    let ui = &mut *(ptr as *mut SessionUi);
    match msg {
        WM_LBUTTONDOWN if hwnd == ui.bar_hwnd => {
            let x = (lparam.0 & 0xFFFF) as i16 as i32;
            let y = ((lparam.0 >> 16) & 0xFFFF) as i16 as i32;
            let hit = |r: Rect| x >= r.left && x < r.right && y >= r.top && y < r.bottom;
            if hit(bar_cancel_rect(ui.bar_w)) {
                end_session(ui, true);
            } else if hit(bar_confirm_rect(ui.bar_w)) {
                end_session(ui, false);
            }
            return LRESULT(0);
        }
        WM_TIMER if hwnd == ui.border_hwnd => {
            let id = wparam.0 as usize;
            if id == SESSION_TIMER_KEYS {
                let esc = (GetAsyncKeyState(VK_ESCAPE.0 as i32) as u16 & 0x8000) != 0;
                let enter = (GetAsyncKeyState(VK_RETURN.0 as i32) as u16 & 0x8000) != 0;
                if esc {
                    end_session(ui, true);
                } else if enter {
                    end_session(ui, false);
                }
            } else if id == SESSION_TIMER_CAPTURE {
                session_tick(ui);
            } else if id == SESSION_TIMER_AUTO {
                if ui.kind == SessionKind::Scroll && !ui.finished && !ui.cancelled {
                    if ui.strips.len() >= ui.max_frames || ui.wheel_sends >= 1200 {
                        end_session(ui, false);
                        return LRESULT(0);
                    }
                    if ui.strips.is_empty() {
                        return LRESULT(0);
                    }
                    if ui.awaiting {
                        let waited = ui.last_wheel.elapsed();
                        if waited >= Duration::from_millis(1200) && ui.same_ticks >= 10 {
                            // 连续多帧画面完全不变：已滚到底部
                            append_bottom_tail(ui);
                            end_session(ui, false);
                            return LRESULT(0);
                        }
                        if waited >= Duration::from_millis(1500) {
                            // 本轮滚轮没匹配到可用滚动帧（可能页面动画/懒加载，或已到底）。
                            // 不提前放弃：保留上一帧继续发滚轮，只有连续多次完全无进展才结束。
                            ui.stall_wheels += 1;
                            if ui.stall_wheels >= 3 {
                                append_bottom_tail(ui);
                                end_session(ui, false);
                                return LRESULT(0);
                            }
                            ui.awaiting = false;
                            ui.same_ticks = 0;
                            ui.no_delta_ticks = 0;
                            return LRESULT(0);
                        }
                        return LRESULT(0);
                    }
                    force_foreground(ui.target_root);
                    let scroll = INPUT {
                        r#type: INPUT_MOUSE,
                        Anonymous: INPUT_0 {
                            mi: MOUSEINPUT {
                                dx: 0,
                                dy: 0,
                                mouseData: (-(WHEEL_DELTA as i32)) as u32,
                                dwFlags: MOUSEEVENTF_WHEEL,
                                time: 0,
                                dwExtraInfo: 0,
                            },
                        },
                    };
                    let _ = SendInput(&[scroll], std::mem::size_of::<INPUT>() as i32);
                    ui.wheel_sends += 1;
                    ui.awaiting = true;
                    ui.last_wheel = Instant::now();
                    ui.same_ticks = 0;
                    ui.no_delta_ticks = 0;
                }
            }
            return LRESULT(0);
        }
        WM_DESTROY => {
            if hwnd == ui.border_hwnd {
                PostQuitMessage(0);
            }
            return LRESULT(0);
        }
        _ => {}
    }
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

fn ensure_session_class() -> bool {
    static REGISTERED: OnceLock<bool> = OnceLock::new();
    *REGISTERED.get_or_init(|| unsafe {
        let class = WNDCLASSW {
            lpfnWndProc: Some(session_wndproc),
            hInstance: HINSTANCE::from(GetModuleHandleW(PCWSTR::null()).unwrap_or_default()),
            lpszClassName: PCWSTR(wide(SESSION_CLASS).as_ptr()),
            ..Default::default()
        };
        RegisterClassW(&class) != 0
    })
}

/// 交互式滚动截屏 / GIF 录屏会话：用户自然滚动（或操作）页面，自动检测新画面并拼接。
fn run_capture_session(
    kind: SessionKind,
    rect: Rect,
    bounds: Rect,
    max_frames: usize,
    max_height: usize,
    lang: String,
) -> Option<SessionOutput> {
    let timeout = Duration::from_secs(600);
    let (tx, rx) = mpsc::channel::<Option<SessionOutput>>();
    std::thread::spawn(move || unsafe {
        if !ensure_session_class() {
            crate::log::warn("截图会话窗口类注册失败".to_string());
            let _ = tx.send(None);
            return;
        }
        let cx = (rect.left + rect.right) / 2;
        let cy = (rect.top + rect.bottom) / 2;
        let target = WindowFromPoint(POINT { x: cx, y: cy });
        let root = if target.0.is_null() {
            HWND::default()
        } else {
            let r = GetAncestor(target, GA_ROOT);
            if r.0.is_null() { target } else { r }
        };
        force_foreground(root);
        // 估算可滚动视口底边，用于在滚动到底部时补齐选区底边之外的最后一段内容
        let mut viewport_bottom = bounds.bottom;
        if !root.0.is_null() {
            let mut cr = RECT::default();
            if GetClientRect(root, &mut cr).is_ok() {
                let mut pt = POINT { x: cr.right, y: cr.bottom };
                if ClientToScreen(root, &mut pt).as_bool() {
                    viewport_bottom = viewport_bottom.min(pt.y).min(bounds.bottom);
                }
            }
            if !target.0.is_null() && target != root {
                let mut hr = RECT::default();
                if GetWindowRect(target, &mut hr).is_ok() {
                    let hit_w = hr.right - hr.left;
                    if hit_w * 5 >= rect.width() * 4 {
                        viewport_bottom = viewport_bottom.min(hr.bottom);
                    }
                }
            }
        }
        let tail_rect = if kind == SessionKind::Scroll && viewport_bottom > rect.bottom + 4 {
            Some(Rect {
                left: rect.left,
                top: rect.bottom,
                right: rect.right,
                bottom: viewport_bottom.min(bounds.bottom),
            })
        } else {
            None
        };
        std::thread::sleep(Duration::from_millis(90));

        let hinst = HINSTANCE::from(GetModuleHandleW(PCWSTR::null()).unwrap_or_default());
        let max_x = (bounds.right - BAR_W).max(bounds.left);
        let bar_x = (rect.right - BAR_W).max(bounds.left).min(max_x);
        let bar_y = if rect.bottom + 12 + BAR_H <= bounds.bottom {
            rect.bottom + 12
        } else if rect.top - 12 - BAR_H >= bounds.top {
            rect.top - 12 - BAR_H
        } else {
            (rect.bottom - BAR_H - 8).max(bounds.top)
        };
        let bar_inside_region = bar_x < rect.right && bar_x + BAR_W > rect.left
            && bar_y < rect.bottom && bar_y + BAR_H > rect.top;

        let ov_txt = crate::i18n::capture_overlay_texts(&lang);
        let border_hwnd = match CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE,
            PCWSTR(wide(SESSION_CLASS).as_ptr()),
            PCWSTR(wide(ov_txt.scroll_win_title).as_ptr()),
            WS_POPUP,
            bounds.left, bounds.top, bounds.width(), bounds.height(),
            HWND::default(), None, hinst, None,
        ) {
            Ok(h) => h,
            Err(_) => {
                crate::log::warn("滚动截屏边框窗口创建失败".to_string());
                let _ = tx.send(None);
                return;
            }
        };
        let bar_hwnd = match CreateWindowExW(
            WS_EX_LAYERED | WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
            PCWSTR(wide(SESSION_CLASS).as_ptr()),
            PCWSTR(wide("MinusOne 截图控制条").as_ptr()),
            WS_POPUP,
            bar_x, bar_y, BAR_W, BAR_H,
            HWND::default(), None, hinst, None,
        ) {
            Ok(h) => h,
            Err(_) => {
                let _ = DestroyWindow(border_hwnd);
                crate::log::warn("截图控制条窗口创建失败".to_string());
                let _ = tx.send(None);
                return;
            }
        };
        let Some(border_dib) = create_layer_dib(bounds.width(), bounds.height()) else {
            let _ = DestroyWindow(bar_hwnd);
            let _ = DestroyWindow(border_hwnd);
            crate::log::warn("滚动截屏位图创建失败".to_string());
            let _ = tx.send(None);
            return;
        };
        let Some(bar_dib) = create_layer_dib(BAR_W, BAR_H) else {
            let _ = DestroyWindow(bar_hwnd);
            let _ = DestroyWindow(border_hwnd);
            crate::log::warn("截图控制条位图创建失败".to_string());
            let _ = tx.send(None);
            return;
        };
        let bar_font = CreateFontW(
            -14i32, 0, 0, 0, 400, 0, 0, 0, 0, 0, 0, 0, 0,
            PCWSTR(wide("Microsoft YaHei UI").as_ptr()),
        );
        let frames: Vec<RgbaImage> = Vec::new();
        let mut strips: Vec<RgbaImage> = Vec::new();
        let mut last_frame: Option<RgbaImage> = None;
        let mut est_height = 0usize;
        if kind == SessionKind::Scroll {
            let _ = SetCursorPos((rect.left + rect.right) / 2, (rect.top + rect.bottom) / 2);
            if let Some(frame) = grab_screen(rect) {
                est_height = frame.height() as usize;
                last_frame = Some(frame.clone());
                strips.push(frame);
            }
        }
        let mut ui = Box::new(SessionUi {
            kind,
            bounds,
            rect,
            frames,
            strips,
            last_frame,
            last_wheel: Instant::now(),
            awaiting: false,
            same_ticks: 0,
            no_delta_ticks: 0,
            stall_wheels: 0,
            wheel_sends: 0,
            est_height,
            max_frames,
            max_height,
            finished: false,
            cancelled: false,
            tail_rect,
            target_root: root,
            border_hwnd,
            bar_hwnd,
            border_dib,
            bar_dib,
            bar_font,
            bar_x,
            bar_y,
            bar_w: BAR_W,
            bar_h: BAR_H,
            bar_inside_region,
            bar_status: String::new(),
            lang,
        });
        let ptr = (&mut *ui as *mut SessionUi) as isize;
        SetWindowLongPtrW(border_hwnd, GWLP_USERDATA, ptr);
        SetWindowLongPtrW(bar_hwnd, GWLP_USERDATA, ptr);
        ui.bar_status = match ui.kind {
            SessionKind::Scroll => crate::i18n::format_scroll_capture_status(&ui.lang, ui.strips.len(), ui.est_height),
            SessionKind::Record => crate::i18n::format_record_capture_status(&ui.lang, 0.0, 0),
        };
        let _ = ShowWindow(border_hwnd, SW_SHOWNOACTIVATE);
        let _ = ShowWindow(bar_hwnd, SW_SHOWNOACTIVATE);
        let _ = SetWindowPos(border_hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        let _ = SetWindowPos(bar_hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE);
        draw_session_border(&ui);
        draw_session_bar(&mut ui);
        let _ = SetTimer(border_hwnd, SESSION_TIMER_CAPTURE, 100, None);
        let _ = SetTimer(border_hwnd, SESSION_TIMER_KEYS, 35, None);
        if ui.kind == SessionKind::Scroll {
            let _ = SetTimer(border_hwnd, SESSION_TIMER_AUTO, 230, None);
        }
        let mut msg = std::mem::zeroed();
        while GetMessageW(&mut msg, HWND::default(), 0, 0).into() {
            let _ = TranslateMessage(&msg);
            let _ = DispatchMessageW(&msg);
        }
        if !ui.bar_hwnd.0.is_null() {
            SetWindowLongPtrW(ui.bar_hwnd, GWLP_USERDATA, 0);
            let _ = DestroyWindow(ui.bar_hwnd);
            ui.bar_hwnd = HWND::default();
        }
        if !ui.border_hwnd.0.is_null() {
            SetWindowLongPtrW(ui.border_hwnd, GWLP_USERDATA, 0);
            let _ = DestroyWindow(ui.border_hwnd);
        }
        ui.border_dib.release();
        ui.bar_dib.release();
        let _ = DeleteObject(ui.bar_font);
        let cancelled = ui.cancelled;
        let output = if cancelled {
            None
        } else if ui.kind == SessionKind::Scroll {
            let strips = std::mem::take(&mut ui.strips);
            if strips.is_empty() { None } else { Some(SessionOutput::Scroll(strips)) }
        } else {
            let frames = std::mem::take(&mut ui.frames);
            if frames.is_empty() { None } else { Some(SessionOutput::Record(frames)) }
        };
        let _ = tx.send(output);
    });
    rx.recv_timeout(timeout).unwrap_or(None)
}

/// 全局快捷键管理器：严格遵循 AGENT.md §2.1 / §4.8 / §4.11，
/// 仅使用标准 Win32 RegisterHotKey + 阻塞式 GetMessageW（零全局低级钩子、0% 空闲 CPU）。
pub struct HotkeyManager {
    on_fire: Arc<dyn Fn(String) + Send + Sync>,
    stop: Arc<AtomicBool>,
    thread_id: Arc<AtomicU32>,
    thread: Mutex<Option<std::thread::JoinHandle<()>>>,
}

impl HotkeyManager {
    pub fn new(on_fire: Arc<dyn Fn(String) + Send + Sync>) -> Self {
        Self {
            on_fire,
            stop: Arc::new(AtomicBool::new(false)),
            thread_id: Arc::new(AtomicU32::new(0)),
            thread: Mutex::new(None),
        }
    }

    pub fn reconfigure(&self, bindings: Vec<(String, String)>) {
        self.stop.store(true, Ordering::SeqCst);
        let tid = self.thread_id.load(Ordering::SeqCst);
        if tid != 0 {
            unsafe {
                let _ = PostThreadMessageW(tid, WM_QUIT, WPARAM(0), LPARAM(0));
            }
        }
        if let Some(t) = self.thread.lock().take() {
            let _ = t.join();
        }
        self.thread_id.store(0, Ordering::SeqCst);
        if bindings.is_empty() {
            return;
        }
        self.stop.store(false, Ordering::SeqCst);
        let on_fire = self.on_fire.clone();
        let stop = self.stop.clone();
        let thread_id = self.thread_id.clone();
        let handle = std::thread::spawn(move || unsafe {
            let cur_tid = GetCurrentThreadId();
            thread_id.store(cur_tid, Ordering::SeqCst);
            let class = WNDCLASSW {
                lpfnWndProc: Some(hotkey_wndproc),
                hInstance: HINSTANCE::from(GetModuleHandleW(PCWSTR::null()).unwrap_or_default()),
                lpszClassName: PCWSTR(wide(HOTKEY_CLASS).as_ptr()),
                ..Default::default()
            };
            let _ = RegisterClassW(&class);
            let hwnd = match CreateWindowExW(
                windows::Win32::UI::WindowsAndMessaging::WINDOW_EX_STYLE(0),
                PCWSTR(wide(HOTKEY_CLASS).as_ptr()),
                PCWSTR(wide("MinusOne 截图快捷键").as_ptr()),
                windows::Win32::UI::WindowsAndMessaging::WINDOW_STYLE(0),
                0, 0, 0, 0,
                HWND_MESSAGE,
                None,
                HINSTANCE::from(GetModuleHandleW(PCWSTR::null()).unwrap_or_default()),
                None,
            ) {
                Ok(h) => h,
                Err(e) => {
                    crate::log::warn(format!("截图快捷键窗口创建失败: {e}"));
                    thread_id.store(0, Ordering::SeqCst);
                    return;
                }
            };
            let mut ids: Vec<(i32, String)> = Vec::new();
            let mut failed = Vec::new();
            for (action, combo) in bindings.iter() {
                let (mods, vk) = parse_combo(combo);
                if vk != 0 && RegisterHotKey(hwnd, ids.len() as i32, HOT_KEY_MODIFIERS(mods), vk).is_ok() {
                    ids.push((ids.len() as i32, action.clone()));
                } else {
                    failed.push(format!("{action}={combo}"));
                }
            }
            if ids.is_empty() && !failed.is_empty() {
                crate::log::warn(format!("截图快捷键注册均失败：[{}]", failed.join(", ")));
            }
            let mut msg = std::mem::zeroed();
            let mut last_post = Instant::now() - Duration::from_secs(1);
            while !stop.load(Ordering::SeqCst) && GetMessageW(&mut msg, HWND::default(), 0, 0).as_bool() {
                if msg.message == WM_QUIT {
                    break;
                }
                if msg.message == WM_HOTKEY {
                    if let Some((_, action)) = ids.iter().find(|(id, _)| *id as usize == msg.wParam.0) {
                        if last_post.elapsed() >= Duration::from_millis(400) {
                            last_post = Instant::now();
                            on_fire(action.clone());
                        }
                    }
                }
                let _ = TranslateMessage(&msg);
                let _ = DispatchMessageW(&msg);
            }
            for (id, _) in ids {
                let _ = UnregisterHotKey(hwnd, id);
            }
            let _ = DestroyWindow(hwnd);
            thread_id.store(0, Ordering::SeqCst);
        });
        *self.thread.lock() = Some(handle);
    }
}

unsafe extern "system" fn hotkey_wndproc(
    hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM,
) -> LRESULT {
    DefWindowProcW(hwnd, msg, wparam, lparam)
}

fn parse_combo(combo: &str) -> (u32, u32) {
    let parts: Vec<&str> = combo.split('+').map(str::trim).filter(|s| !s.is_empty()).collect();
    let mut mods = 0u32;
    let mut vk = 0u32;
    for part in parts {
        let p = part.to_ascii_lowercase();
        match p.as_str() {
            "ctrl" | "control" => mods |= windows::Win32::UI::Input::KeyboardAndMouse::MOD_CONTROL.0,
            "alt" => mods |= windows::Win32::UI::Input::KeyboardAndMouse::MOD_ALT.0,
            "shift" => mods |= windows::Win32::UI::Input::KeyboardAndMouse::MOD_SHIFT.0,
            "win" => mods |= windows::Win32::UI::Input::KeyboardAndMouse::MOD_WIN.0,
            _ => {
                let key = if p.len() == 1 {
                    p.as_bytes()[0].to_ascii_uppercase() as u16
                } else {
                    match p.as_str() {
                        "f1" => 0x70, "f2" => 0x71, "f3" => 0x72, "f4" => 0x73,
                        "f5" => 0x74, "f6" => 0x75, "f7" => 0x76, "f8" => 0x77,
                        "f9" => 0x78, "f10" => 0x79, "f11" => 0x7A, "f12" => 0x7B,
                        "space" => VK_SPACE.0,
                        _ => 0,
                    }
                };
                if key != 0 {
                    vk = key as u32;
                }
            }
        }
    }
    (mods, vk)
}

/// 截图原生服务：所有方法返回可直接 `post_to_web` 的 JSON。
pub struct CaptureService {
    app: AppHandle,
    storage: StorageService,
    cache_dir: PathBuf,
    hotkeys: HotkeyManager,
    record_frames: Mutex<Vec<RgbaImage>>,
    recording: AtomicBool,
    language: RwLock<String>,
}

impl CaptureService {
    pub fn new(
        app: AppHandle,
        storage: StorageService,
        on_hotkey: Arc<dyn Fn(String) + Send + Sync>,
    ) -> Arc<Self> {
        let cache_dir = storage.get_plugin_cache_directory("plugin.capture");
        Arc::new(Self {
            app: app.clone(),
            storage,
            cache_dir,
            hotkeys: HotkeyManager::new(on_hotkey),
            record_frames: Mutex::new(Vec::new()),
            recording: AtomicBool::new(false),
            language: RwLock::new(crate::i18n::DEFAULT_LANGUAGE.to_string()),
        })
    }

    pub fn set_language(&self, lang: &str) {
        *self.language.write() = crate::i18n::normalize_language(lang).to_string();
    }

    pub fn cache_dir(&self) -> &Path {
        &self.cache_dir
    }

    pub fn clear_hotkeys(&self) {
        self.hotkeys.reconfigure(Vec::new());
    }

    fn clipboard_owner_hwnd(&self) -> HWND {
        HWND::default()
    }

    fn copy_image_to_clipboard(&self, img: &RgbaImage) -> bool {
        super::clipboard::set_clipboard_dib_image(self.clipboard_owner_hwnd(), img)
    }

    fn copy_file_to_clipboard(&self, path: &Path) -> bool {
        super::clipboard::set_clipboard_file_drop_list(
            self.clipboard_owner_hwnd(),
            &[path.to_string_lossy().to_string()],
        )
    }

    fn result(&self, action: &str, instance_id: &str, ok: bool, message: &str, extra: Value) -> Value {
        json!({
            "type": "captureResult",
            "action": action,
            "instanceId": instance_id,
            "ok": ok,
            "message": message,
            "path": "",
            "url": "",
            "width": 0,
            "height": 0
        })
        .as_object()
        .map(|m| {
            let mut map = m.clone();
            if let Value::Object(obj) = extra {
                for (k, v) in obj {
                    map.insert(k.clone(), v);
                }
            }
            Value::Object(map)
        })
        .unwrap_or(Value::Null)
    }

    fn file_url(&self, name: &str) -> String {
        format!("http://m1asset.localhost/capture/{}", urlencoding::encode(name))
    }

    fn remember_last(&self, path: &Path) {
        let _ = self.storage.write_scoped_cache(
            true, "plugin.capture", "last-capture.txt", &path.to_string_lossy(),
        );
    }

    /// 处理来自截图插件的全部动作；耗时操作放到阻塞线程池执行。
    pub async fn handle_action(self: &Arc<Self>, msg: &Value) -> Value {
        let action = msg.get("action").and_then(Value::as_str).unwrap_or("").to_string();
        let instance_id = msg.get("instanceId").and_then(Value::as_str).unwrap_or("").to_string();
        let watermark = msg.get("watermark").and_then(Value::as_str).unwrap_or("").to_string();
        let format = msg.get("format").and_then(Value::as_str).unwrap_or("png").to_string();
        let delay_sec = msg.get("delaySec").and_then(Value::as_i64).unwrap_or(3).clamp(1, 30) as u64;
        let overlap = msg.get("overlap").and_then(Value::as_i64).unwrap_or(0) as i32;
        let max_frames = msg.get("maxFrames").and_then(Value::as_i64).unwrap_or(2000).clamp(2, 4000) as usize;
        let auto_scroll = msg.get("autoScroll").and_then(Value::as_bool).unwrap_or(true);
        let path_arg = msg.get("path").and_then(Value::as_str).unwrap_or("").to_string();
        let move_dx = msg.get("dx").and_then(Value::as_f64).unwrap_or(0.0) as i32;
        let move_dy = msg.get("dy").and_then(Value::as_f64).unwrap_or(0.0) as i32;
        let pin_top = msg.get("top").and_then(Value::as_bool).unwrap_or(true);

        let svc = self.clone();
        let done = tauri::async_runtime::spawn_blocking(move || {
            svc.do_action(
                &action, &instance_id, &watermark, &format,
                delay_sec, overlap, max_frames, auto_scroll, &path_arg, move_dx, move_dy, pin_top,
            )
        })
        .await
        .unwrap_or_else(|_| json!({}));
        done
    }

    fn do_action(
        self: &Arc<Self>,
        action: &str,
        instance_id: &str,
        watermark: &str,
        format: &str,
        delay_sec: u64,
        overlap: i32,
        max_frames: usize,
        auto_scroll: bool,
        path_arg: &str,
        move_dx: i32,
        move_dy: i32,
        pin_top: bool,
    ) -> Value {
        let bounds = virtual_bounds();
        let lang = self.language.read().clone();
        match action {
            "fullscreen" | "region" | "delayed" | "editRegion" | "editFullscreen" => {
                if action == "delayed" {
                    std::thread::sleep(Duration::from_secs(delay_sec));
                }
                let picked = if matches!(action, "fullscreen" | "editFullscreen") {
                    unsafe { grab_screen(bounds) }
                } else {
                    match run_overlay(OverlayMode::Region, bounds, None, lang.clone()) {
                        OverlayResult::Region(region) => region.map(|(_, image)| image),
                        _ => None,
                    }
                };
                let Some(mut img) = picked else {
                    return self.result(action, instance_id, false, "截图已取消或画面无法读取", json!({}));
                };
                if let Some(wm) = watermark_img(&mut img, watermark) {
                    img = wm;
                }
                let ext = normalize_format(format);
                if let Some(path) = save_image(&img, &self.cache_dir, &ext) {
                    self.remember_last(&path);
                    let name = path.file_name().unwrap_or_default().to_string_lossy().to_string();
                    if matches!(action, "editRegion" | "editFullscreen") {
                        let open_res = self.open_editor(&name);
                        let copied = self.copy_image_to_clipboard(&img);
                        return match open_res {
                            Ok(()) => self.result(
                                action,
                                instance_id,
                                true,
                                if copied { "截图已复制到剪贴板" } else { "" },
                                json!({ "copied": copied }),
                            ),
                            Err(error) => self.result(action, instance_id, false, &error, json!({ "copied": copied })),
                        };
                    }
                    let copied = self.copy_image_to_clipboard(&img);
                    self.result(
                        action,
                        instance_id,
                        true,
                        if copied { "截图已保存并复制到剪贴板" } else { "截图已保存" },
                        json!({
                            "path": path.to_string_lossy().to_string(),
                            "url": self.file_url(&name),
                            "width": img.width(),
                            "height": img.height(),
                            "copied": copied
                        }),
                    )
                } else {
                    self.result(action, instance_id, false, "图片保存失败", json!({}))
                }
            }
            "scroll" => {
                // 框选区域后进入交互式滚动采集：用户自己滚动页面，自动识别新画面并实时拼接
                let rect = match run_overlay(OverlayMode::Region, bounds, None, lang.clone()) {
                    OverlayResult::Region(region) => region.map(|(rect, _)| rect),
                    _ => None,
                };
                let Some(rect) = rect else {
                    return self.result(action, instance_id, false, "已取消滚动截屏", json!({}));
                };
                let _ = (auto_scroll, overlap);
                let session = run_capture_session(SessionKind::Scroll, rect, bounds, max_frames, 120_000, lang.clone());
                let Some(SessionOutput::Scroll(strips)) = session else {
                    return self.result(action, instance_id, false, "已取消滚动截屏", json!({}));
                };
                let frame_count = strips.len();
                let Some(stitched) = stack_strips(&strips) else {
                    return self.result(action, instance_id, false, "未采集到滚动帧", json!({}));
                };
                if let Some(path) = save_image(&stitched, &self.cache_dir, "png") {
                    self.remember_last(&path);
                    let name = path.file_name().unwrap_or_default().to_string_lossy().to_string();
                    let open_res = self.open_editor(&name);
                    let copied = self.copy_image_to_clipboard(&stitched);
                    let message = if frame_count <= 1 {
                        if copied { "未检测到滚动，已截取并复制到剪贴板" } else { "未检测到滚动，已截取当前选区" }
                    } else if copied {
                        "长图已拼接并复制到剪贴板"
                    } else {
                        "长图已拼接完成"
                    };
                    match open_res {
                        Ok(()) => self.result(action, instance_id, true, message, json!({
                            "path": path.to_string_lossy().to_string(),
                            "url": self.file_url(&name),
                            "width": stitched.width(),
                            "height": stitched.height(),
                            "frames": frame_count,
                            "copied": copied
                        })),
                        Err(error) => self.result(action, instance_id, false, &format!("长图已保存但无法打开标注：{error}"), json!({
                            "path": path.to_string_lossy().to_string(),
                            "url": self.file_url(&name),
                            "copied": copied
                        })),
                    }
                } else {
                    self.result(action, instance_id, false, "长图保存失败", json!({}))
                }
            }
            "record" | "systemRecording" => {
                let rect = match run_overlay(OverlayMode::Region, bounds, None, lang.clone()) {
                    OverlayResult::Region(region) => region.map(|(rect, _)| rect),
                    _ => None,
                };
                let Some(rect) = rect else {
                    return self.result(action, instance_id, false, "已取消录屏", json!({}));
                };
                let session = run_capture_session(SessionKind::Record, rect, bounds, 150, 32_000, lang.clone());
                let Some(SessionOutput::Record(frames)) = session else {
                    return self.result(action, instance_id, false, "已取消录屏", json!({}));
                };
                let frame_count = frames.len();
                let path = self.cache_dir.join(timestamp_name("gif"));
                let encode_ok = (|| -> Option<()> {
                    std::fs::create_dir_all(&self.cache_dir).ok()?;
                    let mut file = std::fs::File::create(&path).ok()?;
                    let mut encoder = image::codecs::gif::GifEncoder::new_with_speed(&mut file, 1);
                    encoder.set_repeat(image::codecs::gif::Repeat::Infinite).ok()?;
                    encoder.encode_frames(frames.into_iter().map(|img| {
                        image::Frame::from_parts(img, 0, 0, image::Delay::from_numer_denom_ms(110, 1))
                    })).ok()?;
                    Some(())
                })();
                if encode_ok.is_none() {
                    return self.result(action, instance_id, false, "GIF 编码失败", json!({}));
                }
                let copied = self.copy_file_to_clipboard(&path);
                let name = path.file_name().unwrap_or_default().to_string_lossy().to_string();
                let msg_text = if copied {
                    format!("录屏已保存为 GIF 并复制到剪贴板（{frame_count} 帧）")
                } else {
                    format!("录屏已保存为 GIF（{frame_count} 帧）")
                };
                self.result(action, instance_id, true, &msg_text, json!({
                    "path": path.to_string_lossy().to_string(),
                    "url": self.file_url(&name),
                    "copied": copied
                }))
            }
            "color" => {
                match run_overlay(OverlayMode::Color, bounds, None, lang.clone()) {
                    OverlayResult::Color(Some((r, g, b))) => {
                        let hex = format!("#{:02X}{:02X}{:02X}", r, g, b);
                        let _ = self.storage.write_scoped_cache(
                            true, "plugin.capture", "last-color.txt", &hex,
                        );
                        self.result(action, instance_id, true, &format!("已取色 {hex}"), json!({
                            "hex": hex, "r": r, "g": g, "b": b
                        }))
                    }
                    _ => self.result(action, instance_id, false, "已取消取色", json!({})),
                }
            }
            "convert" => {
                let src = PathBuf::from(path_arg);
                if !src.exists() {
                    return self.result(action, instance_id, false, "源文件不存在", json!({}));
                }
                let Some(img) = image::open(&src).ok().map(|d| d.to_rgba8()) else {
                    return self.result(action, instance_id, false, "图片解码失败", json!({}));
                };
                let ext = normalize_format(format);
                if let Some(path) = save_image(&img, &self.cache_dir, &ext) {
                    let name = path.file_name().unwrap_or_default().to_string_lossy().to_string();
                    self.result(action, instance_id, true, "格式转换完成", json!({
                        "path": path.to_string_lossy().to_string(),
                        "url": self.file_url(&name),
                        "width": img.width(),
                        "height": img.height()
                    }))
                } else {
                    self.result(action, instance_id, false, "不支持的目标格式", json!({}))
                }
            }
            "recordStart" => {
                if self.recording.swap(true, Ordering::SeqCst) {
                    return self.result(action, instance_id, false, "录屏正在进行中", json!({}));
                }
                *self.record_frames.lock() = Vec::new();
                let svc = self.clone();
                let iid = instance_id.to_string();
                std::thread::spawn(move || {
                    let deadline = Instant::now() + Duration::from_secs(60);
                    while svc.recording.load(Ordering::SeqCst) && Instant::now() < deadline {
                        if let Some(frame) = unsafe { grab_screen(bounds) } {
                            svc.record_frames.lock().push(frame);
                        }
                        std::thread::sleep(Duration::from_millis(120));
                    }
                    let _ = iid;
                });
                self.result(action, instance_id, true, "录屏已开始（再次点击结束）", json!({}))
            }
            "recordStop" => {
                self.recording.store(false, Ordering::SeqCst);
                let frames = std::mem::take(&mut *self.record_frames.lock());
                if frames.is_empty() {
                    return self.result(action, instance_id, false, "没有录到画面", json!({}));
                }
                let path = self.cache_dir.join(timestamp_name("gif"));
                let encode_ok = (|| -> Option<()> {
                    std::fs::create_dir_all(&self.cache_dir).ok()?;
                    let mut file = std::fs::File::create(&path).ok()?;
                    let mut encoder = image::codecs::gif::GifEncoder::new_with_speed(&mut file, 1);
                    encoder.set_repeat(image::codecs::gif::Repeat::Infinite).ok()?;
                    encoder.encode_frames(frames.into_iter().map(|img| {
                        image::Frame::from_parts(img, 0, 0, image::Delay::from_numer_denom_ms(120, 1))
                    })).ok()?;
                    Some(())
                })();
                if encode_ok.is_none() {
                    return self.result(action, instance_id, false, "GIF 编码失败", json!({}));
                }
                let name = path.file_name().unwrap_or_default().to_string_lossy().to_string();
                self.result(action, instance_id, true, "屏幕录像已保存为 GIF", json!({
                    "path": path.to_string_lossy().to_string(),
                    "url": self.file_url(&name)
                }))
            }
            "pin" => {
                let src = if path_arg.is_empty() {
                    self.storage.read_scoped_cache(true, "plugin.capture", "last-capture.txt")
                        .unwrap_or_default()
                } else {
                    path_arg.to_string()
                };
                if src.is_empty() || !Path::new(&src).exists() {
                    return self.result(action, instance_id, false, "请先完成一次截图", json!({}));
                }
                match self.pin_image(&src) {
                    Ok(label) => self.result(action, instance_id, true, "已固定到桌面，可拖动 / 置顶 / 关闭", json!({
                        "pinId": label
                    })),
                    Err(e) => self.result(action, instance_id, false, &format!("固定失败：{e}"), json!({})),
                }
            }
            "pinClose" => {
                if !path_arg.is_empty() {
                    if let Some(win) = self.app.get_webview_window(path_arg) {
                        let _ = win.close();
                    }
                }
                self.result(action, instance_id, true, "", json!({}))
            }
            "pinToggle" => {
                if !path_arg.is_empty() {
                    if let Some(win) = self.app.get_webview_window(path_arg)
                        .filter(|w| w.label().starts_with("pin_"))
                    {
                        let _ = win.set_always_on_top(pin_top);
                    }
                }
                self.result(action, instance_id, true, "", json!({}))
            }
            "pinDrag" | "pinZoomIn" | "pinZoomOut" => {
                if let Some(win) = self.app.get_webview_window(path_arg).filter(|w| w.label().starts_with("pin_")) {
                    if action == "pinDrag" {
                        let _ = win.start_dragging();
                    } else if let (Ok(size), Ok(scale)) = (win.inner_size(), win.scale_factor()) {
                        let factor = if action == "pinZoomIn" { 1.12 } else { 1.0 / 1.12 };
                        let bar = PIN_BAR_H_DIP * scale;
                        let width = (f64::from(size.width) * factor).round();
                        let height = ((f64::from(size.height) - bar).max(1.0) * factor + bar).round();
                        if (156.0 * scale..=3000.0).contains(&width) && (80.0 * scale..=2200.0).contains(&height) {
                            let _ = win.set_size(tauri::PhysicalSize::new(width as u32, height as u32));
                        }
                    }
                }
                self.result(action, instance_id, true, "", json!({}))
            }
            "pinMove" => {
                let dx = move_dx;
                let dy = move_dy;
                if !path_arg.is_empty() {
                    if let Some(win) = self.app.get_webview_window(path_arg) {
                        if let Ok(hwnd) = win.hwnd() {
                            let raw = hwnd.0 as isize;
                            let _ = self.app.run_on_main_thread(move || unsafe {
                                let h = HWND(raw as *mut core::ffi::c_void);
                                let mut r = RECT::default();
                                if GetWindowRect(h, &mut r).is_ok() {
                                    let _ = SetWindowPos(
                                        h, HWND_TOPMOST,
                                        r.left + dx, r.top + dy, 0, 0,
                                        SWP_NOSIZE | SWP_NOACTIVATE,
                                    );
                                }
                            });
                        }
                    }
                }
                self.result(action, instance_id, true, "", json!({}))
            }
            "hotkeys" => {
                let cfg = self.storage.load_scoped_config(true, "plugin.capture")
                    .unwrap_or_else(|| json!({}));
                let mut bindings = Vec::new();
                if let Some(obj) = cfg.as_object() {
                    for (action_name, val) in obj {
                        if action_name.starts_with("hk_") {
                            if let Some(combo) = val.as_str() {
                                if !combo.is_empty() {
                                    bindings.push((action_name.trim_start_matches("hk_").to_string(), combo.to_string()));
                                }
                            }
                        }
                    }
                }
                // 默认快捷键采用组合键（Alt+Shift+1~5），避免劫持系统与其他软件的裸 F1~F5 功能键。
                // 配置中显式写了 hk_* 的以配置为准（写成空字符串表示禁用该快捷键）。
                let defaults = [
                    ("editRegion", "Alt+Shift+1"),
                    ("editFullscreen", "Alt+Shift+2"),
                    ("scroll", "Alt+Shift+3"),
                    ("record", "Alt+Shift+4"),
                    ("pin", "Alt+Shift+5"),
                ];
                for (action_name, combo) in defaults {
                    let key = format!("hk_{}", action_name);
                    let configured = cfg.as_object().and_then(|m| m.get(&key));
                    if configured.is_none() {
                        bindings.push((action_name.to_string(), combo.to_string()));
                    }
                }
                self.hotkeys.reconfigure(bindings);
                self.result(action, instance_id, true, "快捷键已更新", json!({}))
            }
            "clearHotkeys" => {
                self.hotkeys.reconfigure(Vec::new());
                self.result(action, instance_id, true, "", json!({}))
            }
            _ => self.result(action, instance_id, false, "未知操作", json!({})),
        }
    }

    fn open_editor(&self, name: &str) -> Result<(), String> {
        let label = format!("capture_editor_{}", SystemTime::now().duration_since(UNIX_EPOCH)
            .map_err(|e| e.to_string())?.as_nanos());
        let lang = self.language.read().clone();
        let url = format!(
            "capture-editor.html?image={}&lang={}",
            urlencoding::encode(name),
            urlencoding::encode(&lang)
        );
        let win = WebviewWindowBuilder::new(&self.app, label, WebviewUrl::App(url.into()))
            .title(crate::i18n::capture_editor_title(&lang))
            .data_directory(self.storage.data_directory().join("WebView2"))
            .additional_browser_args(crate::WEBVIEW_BROWSER_ARGS)
            .browser_extensions_enabled(false)
            .background_color(tauri::window::Color(16, 20, 27, 255))
            .inner_size(900.0, 640.0)
            .center()
            .visible(false)
            .focused(false)
            .always_on_top(false)
            .build()
            .map_err(|e| e.to_string())?;
        let win_fallback = win.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(320)).await;
            let _ = win_fallback.show();
            let _ = win_fallback.set_focus();
        });
        Ok(())
    }

    pub(crate) fn export_edited(
        &self,
        window: &tauri::WebviewWindow,
        action: &str,
        png: &str,
    ) -> Result<bool, String> {
        use base64::{engine::general_purpose::STANDARD, Engine};

        if !matches!(action, "copy" | "save" | "pin") || png.len() > 128_000_000 {
            return Err("截图操作无效或图片过大".into());
        }
        let bytes = STANDARD.decode(png).map_err(|e| e.to_string())?;
        let image = image::load_from_memory_with_format(&bytes, ImageFormat::Png)
            .map_err(|e| e.to_string())?.into_rgba8();
        match action {
            "copy" => {
                let owner = HWND::default();
                if !super::clipboard::set_clipboard_dib_image(owner, &image) {
                    return Err("无法写入剪贴板".into());
                }
            }
            "save" => {
                let lang = self.language.read().clone();
                let Some(path) = rfd::FileDialog::new()
                    .set_parent(window)
                    .set_file_name(crate::i18n::default_screenshot_filename(&lang))
                    .add_filter("PNG", &["png"])
                    .save_file() else {
                        return Ok(false);
                    };
                std::fs::write(path, bytes).map_err(|e| e.to_string())?;
            }
            "pin" => {
                let path = save_image(&image, &self.cache_dir, "png")
                    .ok_or("无法保存贴图")?;
                self.remember_last(&path);
                self.pin_image(&path.to_string_lossy())?;
            }
            _ => unreachable!(),
        }
        Ok(true)
    }

    fn pin_image(&self, src: &str) -> Result<String, String> {
        let label = format!("pin_{}", SystemTime::now().duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis()).unwrap_or(0));
        let name = Path::new(src).file_name().and_then(|n| n.to_str()).unwrap_or("capture.png");
        let dims = image::open(src).ok().map(|d| d.dimensions()).unwrap_or((480, 320));
        let m = crate::win32::primary_screen_metrics();
        let scale = m.scale_x;
        let raw_w = (dims.0 as f64) / scale;
        let raw_h = (dims.1 as f64) / scale;
        let max_w = (m.work_width_dip() * 0.85).clamp(320.0, 1600.0);
        let max_h = (m.work_height_dip() * 0.85 - PIN_BAR_H_DIP).clamp(240.0, 1200.0);
        let down_k = (max_w / raw_w.max(1.0))
            .min(max_h / raw_h.max(1.0))
            .min(1.0);
        let min_w = 156.0;
        let k = if raw_w * down_k < min_w {
            min_w / raw_w.max(1.0)
        } else {
            down_k
        };
        let img_w = (raw_w * k).round().max(min_w);
        let img_h = (raw_h * k).round().max(48.0);
        let w = img_w;
        let h = img_h + PIN_BAR_H_DIP;
        let mut pos = POINT::default();
        unsafe { let _ = GetCursorPos(&mut pos); }
        let lang = self.language.read().clone();
        let query = format!(
            "?image={}&label={}&lang={}",
            urlencoding::encode(name),
            urlencoding::encode(&label),
            urlencoding::encode(&lang)
        );
        let win = WebviewWindowBuilder::new(
            &self.app,
            &label,
            WebviewUrl::App(format!("pin.html{query}").into()),
        )
        .title(crate::i18n::capture_pin_title(&lang))
        .data_directory(self.storage.data_directory().join("WebView2"))
        .additional_browser_args(crate::WEBVIEW_BROWSER_ARGS)
        .browser_extensions_enabled(false)
        .inner_size(w, h)
        .position(pos.x as f64 / scale - w / 2.0, pos.y as f64 / scale - h / 2.0)
        .decorations(false)
        .transparent(true)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        .shadow(false)
        .visible(false)
        .focused(false)
        .build()
        .map_err(|e| e.to_string())?;
        let _ = win.show();
        Ok(label)
    }
}

fn normalize_format(format: &str) -> &'static str {
    match format.to_ascii_lowercase().as_str() {
        "jpg" | "jpeg" => "jpg",
        "webp" => "webp",
        "bmp" => "bmp",
        _ => "png",
    }
}

fn watermark_img(img: &mut RgbaImage, text: &str) -> Option<RgbaImage> {
    if text.trim().is_empty() {
        return None;
    }
    unsafe { watermark(img, text) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn capture_creates_missing_cache() {
        let dir = std::env::temp_dir().join(format!("m1-shot-{}", chrono::Utc::now().timestamp_micros()));
        let path = save_image(&RgbaImage::new(8, 8), &dir, "png").unwrap();
        assert!(path.is_file());
        std::fs::remove_dir_all(dir).unwrap();
    }

    fn line_bit(line: u32, x: u32, glyph: u32) -> bool {
        let mut h = line
            .wrapping_add(1)
            .wrapping_mul(2654435761)
            ^ x.wrapping_add(3).wrapping_mul(40503)
            ^ glyph.wrapping_add(5).wrapping_mul(7919);
        h = h.wrapping_mul(2246822519);
        h ^= h >> 13;
        h = h.wrapping_mul(3266489917);
        (h >> 7) & 1 == 1
    }

    fn source_frame(w: u32, h: u32, top: u32) -> RgbaImage {
        RgbaImage::from_fn(w, h, |x, y| {
            let gy = top + y;
            image::Rgba([(gy % 256) as u8, ((gy * 37 + x) % 256) as u8, ((gy * 101 + x * 3) % 256) as u8, 255])
        })
    }

    /// 带固定顶栏的滚动视口：顶栏 40px 不随滚动变化，下方内容按 top 偏移。
    fn sticky_frame(w: u32, h: u32, top: u32, header: u32) -> RgbaImage {
        let content = source_frame(w, h, top);
        RgbaImage::from_fn(w, h, |x, y| {
            if y < header {
                image::Rgba([((y * 53 + x * 17) % 256) as u8, ((y * 29 + x * 7) % 256) as u8, ((y * 11 + x) % 256) as u8, 255])
            } else {
                *content.get_pixel(x, y)
            }
        })
    }

    #[test]
    fn scroll_delta_tolerates_sticky_header() {
        let a = sticky_frame(200, 300, 0, 60);
        let b = sticky_frame(200, 300, 80, 60);
        assert_eq!(scroll_delta(&a, &b), Some(80));
        assert!(frames_similar(&a, &a));
        assert!(!frames_similar(&a, &b));
    }

    fn text_page_frame(w: u32, h: u32, top: u32) -> RgbaImage {
        let header = 60u32;
        let line_h = 23u32;
        RgbaImage::from_fn(w, h, |x, y| {
            if y < header {
                let v = ((x * 3 + y * 7) % 2) * 120 + 80;
                return image::Rgba([v as u8, (v / 2 + 40) as u8, 200, 255]);
            }
            let gy = top + y - header;
            let line = gy / line_h;
            let glyph = gy % line_h;
            if glyph >= 3 && glyph < line_h - 3 {
                if x < 44 {
                    let v = if line_bit(line, x, glyph) { 30u8 } else { 230u8 };
                    return image::Rgba([v, v, v, 255]);
                }
                let d = ((x / 4 + glyph / 3) % 3) == 1;
                let v = if d { 40u8 } else { 235u8 };
                return image::Rgba([v, v, v, 255]);
            }
            image::Rgba([235, 235, 235, 255])
        })
    }

    #[test]
    fn scroll_delta_survives_repetitive_lines() {
        let a = text_page_frame(540, 600, 0);
        for d in [37u32, 55, 100, 180] {
            let b = text_page_frame(540, 600, d);
            assert_eq!(scroll_delta(&a, &b), Some(d as usize), "delta {d}");
        }
    }

    fn page_with_sidebar_frame(w: u32, h: u32, top: u32, sidebar: u32) -> RgbaImage {
        let header = 50u32;
        let line_h = 21u32;
        RgbaImage::from_fn(w, h, |x, y| {
            if x < sidebar {
                // 固定左侧栏：不随滚动变化
                let v = ((x * 5 + y * 3) % 7) as u8 * 30 + 20;
                return image::Rgba([v, v.saturating_add(30), 180, 255]);
            }
            if y < header {
                let v = ((x * 3 + y * 11) % 2) * 100 + 90;
                return image::Rgba([v as u8, (v / 2 + 50) as u8, 190, 255]);
            }
            let gy = top + y - header;
            let line = gy / line_h;
            let glyph = gy % line_h;
            let cx = x - sidebar;
            if glyph >= 2 && glyph < line_h - 2 {
                if cx < 36 {
                    let v = if line_bit(line, cx, glyph) { 25u8 } else { 232u8 };
                    return image::Rgba([v, v, v, 255]);
                }
                let d = ((cx / 4 + glyph / 3) % 3) == 1;
                let v = if d { 40u8 } else { 235u8 };
                return image::Rgba([v, v, v, 255]);
            }
            image::Rgba([235, 235, 235, 255])
        })
    }

    /// 每一行正文完全相同、只有左侧行号变化（真实终端/列表/文档常见）
    fn uniform_rows_frame(w: u32, h: u32, top: u32) -> RgbaImage {
        let line_h = 22u32;
        RgbaImage::from_fn(w, h, |x, y| {
            let gy = top + y;
            let line = gy / line_h;
            let glyph = gy % line_h;
            if glyph >= 3 && glyph < line_h - 3 {
                if x < 44 {
                    let v = if line_bit(line, x, glyph) { 30u8 } else { 230u8 };
                    return image::Rgba([v, v, v, 255]);
                }
                // 所有行在这一区域完全一致（重复的虚线 + 固定文字块）
                let d = (x % 37) < 4;
                let v = if d { 40u8 } else { 235u8 };
                return image::Rgba([v, v, v, 255]);
            }
            image::Rgba([235, 235, 235, 255])
        })
    }

    #[test]
    fn scroll_delta_survives_identical_repeated_rows() {
        let a = uniform_rows_frame(540, 700, 0);
        for d in [44u32, 66, 132] {
            let b = uniform_rows_frame(540, 700, d);
            assert_eq!(scroll_delta(&a, &b), Some(d as usize), "delta {d}");
            assert!(!frames_similar(&a, &b), "shift {d} should count as changed");
        }
    }

    #[test]
    fn scroll_delta_tolerates_dynamic_blocks_and_rejects_pure_animation() {
        // 内容滚动的同时，顶部吸顶栏每帧变色动画、页面中还有动态噪点块
        let base = uniform_rows_frame(540, 700, 0);
        let next = uniform_rows_frame(540, 700, 66);
        let with_dynamic = |img: &RgbaImage, phase: u32| -> RgbaImage {
            let mut out = img.clone();
            let hash = |x: u32, y: u32, p: u32| -> u32 {
                let mut v = x
                    .wrapping_mul(374761393)
                    .wrapping_add(y.wrapping_mul(668265263))
                    .wrapping_add(p.wrapping_mul(2246822519));
                v = (v ^ (v >> 13)).wrapping_mul(1274126177);
                v ^ (v >> 16)
            };
            for y in 0..90u32 {
                for x in 0..540u32 {
                    let v = (hash(x, y, phase) % 140 + 50) as u8;
                    out.put_pixel(x, y, image::Rgba([v, v / 2, 200, 255]));
                }
            }
            for y in 226..246u32 {
                for x in 200..300u32 {
                    let v = (hash(x, y, phase) % 255) as u8;
                    out.put_pixel(x, y, image::Rgba([v, 40, 40, 255]));
                }
            }
            out
        };
        let a = with_dynamic(&base, 1);
        let b = with_dynamic(&next, 2);
        assert_eq!(scroll_delta(&a, &b), Some(66));
        // 完全没有滚动，只有动态噪点变化：不能误判出位移
        let still1 = with_dynamic(&base, 1);
        let still2 = with_dynamic(&base, 3);
        assert_eq!(scroll_delta(&still1, &still2), None);
    }

    #[test]
    fn scroll_delta_captures_small_residual_scroll() {
        let a = uniform_rows_frame(540, 700, 0);
        for d in [1u32, 3, 6, 9] {
            let b = uniform_rows_frame(540, 700, d);
            assert_eq!(scroll_delta(&a, &b), Some(d as usize), "delta {d}");
        }
    }

    #[test]
    fn scroll_delta_tolerates_fixed_sidebar_and_ignores_small_changes() {
        let a = page_with_sidebar_frame(360, 420, 0, 90);
        for d in [33u32, 70, 120] {
            let b = page_with_sidebar_frame(360, 420, d, 90);
            assert_eq!(scroll_delta(&a, &b), Some(d as usize), "delta {d}");
        }
        // 页面没滚动，仅一处小块变化：不应误判为滚动
        let mut c = a.clone();
        for y in 100..112u32 {
            for x in 150..200u32 {
                c.put_pixel(x, y, image::Rgba([10, 10, 10, 255]));
            }
        }
        assert_eq!(scroll_delta(&a, &c), None);
    }

    #[test]
    fn stitch_appends_only_new_rows_without_duplicating_header() {
        let header = 60u32;
        let h = 300u32;
        let a = sticky_frame(200, h, 0, header);
        let b = sticky_frame(200, h, 80, header);
        let c = sticky_frame(200, h, 170, header);
        let d1 = scroll_delta(&a, &b).expect("delta1");
        let d2 = scroll_delta(&b, &c).expect("delta2");
        let strips = vec![a.clone(), bottom_strip(&b, d1), bottom_strip(&c, d2)];
        let out = stack_strips(&strips).expect("stitched");
        assert_eq!(out.dimensions(), (200, h + d1 as u32 + d2 as u32));
        // 顶栏只在开头出现一次：第二帧的顶栏不应覆盖进拼接结果
        for y in 0..header {
            for x in 0..200u32 {
                assert_eq!(out.get_pixel(x, y), a.get_pixel(x, y));
            }
        }
        // 新增的底部内容与滚动来源一致
        for y in 0..d1 as u32 {
            let sy = h - d1 as u32 + y;
            for x in 0..200u32 {
                assert_eq!(out.get_pixel(x, h + y), b.get_pixel(x, sy));
            }
        }
        for y in 0..d2 as u32 {
            let sy = h - d2 as u32 + y;
            for x in 0..200u32 {
                assert_eq!(out.get_pixel(x, h + d1 as u32 + y), c.get_pixel(x, sy));
            }
        }
    }
}
