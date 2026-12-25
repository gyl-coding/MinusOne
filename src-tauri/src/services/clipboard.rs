use crate::models::ClipboardRecordItem;
use crate::storage::StorageService;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chrono::Utc;
use image::{imageops::FilterType, DynamicImage, ImageFormat, RgbaImage};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Cursor;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};
use windows::Win32::Foundation::{HANDLE, HGLOBAL, HWND};
use windows::Win32::Graphics::Gdi::{BITMAPINFOHEADER, BI_BITFIELDS, BI_RGB};
use windows::Win32::System::DataExchange::{
    AddClipboardFormatListener, CloseClipboard, EmptyClipboard, GetClipboardData,
    GetClipboardSequenceNumber, IsClipboardFormatAvailable, OpenClipboard,
    RemoveClipboardFormatListener, SetClipboardData,
};
use windows::Win32::System::Memory::{
    GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE,
};
use windows::Win32::System::Ole::{CF_DIB, CF_HDROP, CF_UNICODETEXT};
use windows::Win32::UI::Shell::{DragQueryFileW, DROPFILES, HDROP};

pub const WM_CLIPBOARDUPDATE_MSG: u32 = 0x031D;
const MAX_RECORDS: usize = 50;
pub(crate) const SCOPE_ID: &str = "plugin.clipboard";

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct ClipboardConfig {
    items: Vec<ClipboardRecordItem>,
}

struct ClipboardInner {
    items: Vec<ClipboardRecordItem>,
    last_seq: u32,
    suppress_until: Option<Instant>,
    attached_hwnd: isize,
}

#[derive(Clone)]
pub struct ClipboardHistoryService {
    storage: StorageService,
    inner: Arc<Mutex<ClipboardInner>>,
    writable: bool,
}

impl ClipboardHistoryService {
    pub fn new(storage: StorageService) -> Self {
        let path = storage.clipboard_history_path();
        // 无法解析旧历史时禁止用空列表覆盖，保留文件和关联图片。
        let (mut loaded, writable) = match fs::read(&path) {
            Ok(bytes) => match serde_json::from_slice::<ClipboardConfig>(&bytes) {
                Ok(history) => (history.items, true),
                Err(_) => (Vec::new(), false),
            },
            Err(e) => (Vec::new(), e.kind() == std::io::ErrorKind::NotFound),
        };
        if !writable { crate::log::warn("剪贴板历史读取失败，已暂停写入以保护原文件"); }
        sort_items(&mut loaded);

        Self {
            storage,
            writable,
            inner: Arc::new(Mutex::new(ClipboardInner {
                items: loaded,
                last_seq: unsafe { GetClipboardSequenceNumber() },
                suppress_until: None,
                attached_hwnd: 0,
            })),
        }
    }

    pub fn attach_to_window(&self, hwnd: HWND) {
        if hwnd.0.is_null() {
            return;
        }
        unsafe {
            match AddClipboardFormatListener(hwnd) {
                Ok(()) => {
                    self.inner.lock().attached_hwnd = hwnd.0 as isize;
                }
                Err(e) => {
                    crate::log::warn(format!("剪贴板监听器注册失败：{e}"));
                }
            }
        }
    }

    pub fn detach(&self) {
        let raw = {
            let mut st = self.inner.lock();
            let h = st.attached_hwnd;
            st.attached_hwnd = 0;
            h
        };
        if raw != 0 {
            unsafe {
                let _ = RemoveClipboardFormatListener(HWND(raw as *mut _));
            }
        }
    }

    pub fn get_items(&self) -> Vec<ClipboardRecordItem> {
        self.inner.lock().items.clone()
    }

    pub fn suppress_next_capture(&self, ms: u64) {
        self.inner.lock().suppress_until = Some(Instant::now() + Duration::from_millis(ms));
    }

    /// Returns `Some(updated_items)` if clipboard history changed.
    pub fn on_clipboard_updated(&self) -> Option<Vec<ClipboardRecordItem>> {
        if !self.writable { return None; }
        let seq = unsafe { GetClipboardSequenceNumber() };
        {
            let mut st = self.inner.lock();
            if seq == st.last_seq {
                return None;
            }
            if let Some(until) = st.suppress_until {
                if Instant::now() < until {
                    st.last_seq = seq;
                    return None;
                }
                st.suppress_until = None;
            }
        }

        let (captured_opt, opened_ok) = self.capture_from_os_clipboard();
        if !opened_ok {
            // Clipboard remained locked after retries; keep last_seq unchanged so next check can capture it.
            return None;
        }
        let mut st = self.inner.lock();
        st.last_seq = seq;
        let captured = captured_opt?;

        let previous = st.items.clone();
        let mut inherited_pin = false;
        if captured.kind == "text" {
            st.items.retain(|it| {
                if it.kind == "text" && it.text == captured.text {
                    if it.pinned {
                        inherited_pin = true;
                    }
                    false
                } else {
                    true
                }
            });
        } else if captured.kind == "files" {
            let low = captured.text.to_ascii_lowercase();
            st.items.retain(|it| {
                if it.kind == "files" && it.text.to_ascii_lowercase() == low {
                    if it.pinned {
                        inherited_pin = true;
                    }
                    false
                } else {
                    true
                }
            });
        }

        let mut item = captured;
        if inherited_pin {
            item.pinned = true;
        }
        st.items.insert(0, item);
        sort_items(&mut st.items);

        while st.items.len() > MAX_RECORDS {
            let evict_idx = st
                .items
                .iter()
                .rposition(|it| !it.pinned)
                .unwrap_or(st.items.len() - 1);
            st.items.remove(evict_idx);
        }

        self.commit(&mut st, previous).then(|| st.items.clone())
    }

    pub fn toggle_pin(&self, id: &str) -> Vec<ClipboardRecordItem> {
        let mut st = self.inner.lock();
        let previous = st.items.clone();
        if let Some(it) = st.items.iter_mut().find(|i| i.id == id) {
            it.pinned = !it.pinned;
        }
        sort_items(&mut st.items);
        self.commit(&mut st, previous);
        st.items.clone()
    }

    pub fn delete_item(&self, id: &str) -> Vec<ClipboardRecordItem> {
        let mut st = self.inner.lock();
        let previous = st.items.clone();
        st.items.retain(|it| it.id != id);
        self.commit(&mut st, previous);
        st.items.clone()
    }

    pub fn clear_unpinned(&self) -> Vec<ClipboardRecordItem> {
        let mut st = self.inner.lock();
        let previous = st.items.clone();
        st.items.retain(|it| it.pinned);
        self.commit(&mut st, previous);
        st.items.clone()
    }

    pub fn copy_item_to_system_clipboard(&self, id: &str) -> bool {
        let (item, owner) = {
            let st = self.inner.lock();
            (
                st.items.iter().find(|i| i.id == id).cloned(),
                HWND(st.attached_hwnd as *mut _),
            )
        };
        let Some(it) = item else {
            return false;
        };

        self.suppress_next_capture(800);
        match it.kind.as_str() {
            "text" => set_clipboard_unicode_text(owner, &it.text),
            "files" => {
                let existing: Vec<String> = it
                    .files
                    .clone()
                    .unwrap_or_default()
                    .into_iter()
                    .filter(|p| PathBuf::from(p).exists())
                    .collect();
                if !existing.is_empty() && set_clipboard_file_drop_list(owner, &existing) {
                    true
                } else {
                    set_clipboard_unicode_text(owner, &it.text)
                }
            }
            "image" => {
                if let Some(cf) = &it.cache_file {
                    let path = self.storage.get_plugin_cache_directory(SCOPE_ID).join(cf);
                    if let Ok(img) = image::open(&path) {
                        return set_clipboard_dib_image(owner, &img.to_rgba8());
                    }
                }
                false
            }
            _ => false,
        }
    }

    pub fn copy_plain_text_suppressed(&self, text: &str, suppress_ms: u64) -> bool {
        let owner = HWND(self.inner.lock().attached_hwnd as *mut _);
        self.suppress_next_capture(suppress_ms);
        set_clipboard_unicode_text(owner, text)
    }

    // 持锁提交，先落盘再删除无引用图片。两份历史并存时保留旧文件可能引用的图片。
    fn commit(&self, st: &mut ClipboardInner, previous: Vec<ClipboardRecordItem>) -> bool {
        let path = self.storage.clipboard_history_path();
        if !self.writable || !crate::storage::atomic_write_json(&path, &serde_json::json!({"items": st.items})) {
            st.items = previous;
            crate::log::warn("剪贴板历史保存失败，已保留原记录");
            return false;
        }
        let old = path.with_file_name("config.json");
        if path == old || matches!(old.try_exists(), Ok(false)) {
            for item in previous {
                if item.cache_file.is_some() && !st.items.iter().any(|i| i.cache_file == item.cache_file) {
                    self.remove_cached_image(&item);
                }
            }
        }
        true
    }

    fn remove_cached_image(&self, item: &ClipboardRecordItem) {
        if let Some(cf) = &item.cache_file {
            if std::path::Path::new(cf).file_name().and_then(|n| n.to_str()) == Some(cf.as_str()) {
                let p = self.storage.get_plugin_cache_directory(SCOPE_ID).join(cf);
                let _ = fs::remove_file(p);
            }
        }
    }

    /// Returns `(captured_item, opened_clipboard_ok)`.
    fn capture_from_os_clipboard(&self) -> (Option<ClipboardRecordItem>, bool) {
        let now_ms = Utc::now().timestamp_millis();
        let rand_hex = format!("{:04x}", (now_ms as u32) ^ std::process::id());
        let id = format!("cb_{now_ms}_{rand_hex}");

        unsafe {
            if !open_clipboard_with_retry(HWND::default()) {
                return (None, false);
            }

            // 1) CF_UNICODETEXT
            if IsClipboardFormatAvailable(CF_UNICODETEXT.0 as u32).is_ok() {
                if let Ok(handle) = GetClipboardData(CF_UNICODETEXT.0 as u32) {
                    let hmem = HGLOBAL(handle.0);
                    let ptr = GlobalLock(hmem) as *const u16;
                    if !ptr.is_null() {
                        let max_u16 = GlobalSize(hmem) / 2;
                        let mut len = 0usize;
                        while len < max_u16 && *ptr.add(len) != 0 {
                            len += 1;
                        }
                        let raw_str =
                            String::from_utf16_lossy(std::slice::from_raw_parts(ptr, len));
                        let _ = GlobalUnlock(hmem);
                        let _ = CloseClipboard();

                        if raw_str.trim().is_empty() {
                            return (None, true);
                        }
                        let text: String = raw_str.chars().take(32768).collect();
                        let preview = collapse_preview(&text, 140);
                        return (
                            Some(ClipboardRecordItem {
                                id,
                                kind: "text".to_string(),
                                text,
                                preview,
                                thumb_data_url: None,
                                cache_file: None,
                                files: None,
                                pinned: false,
                                time_ms: now_ms,
                            }),
                            true,
                        );
                    }
                }
            }

            // 2) CF_HDROP
            if IsClipboardFormatAvailable(CF_HDROP.0 as u32).is_ok() {
                if let Ok(handle) = GetClipboardData(CF_HDROP.0 as u32) {
                    let hdrop = HDROP(handle.0);
                    let count = DragQueryFileW(hdrop, 0xFFFFFFFF, None);
                    let mut files = Vec::new();
                    for i in 0..count.min(20) {
                        let needed = DragQueryFileW(hdrop, i, None);
                        if needed > 0 {
                            let mut buf = vec![0u16; (needed + 1) as usize];
                            let got = DragQueryFileW(hdrop, i, Some(&mut buf));
                            if got > 0 {
                                files.push(String::from_utf16_lossy(&buf[..got as usize]));
                            }
                        }
                    }
                    let _ = CloseClipboard();
                    if !files.is_empty() {
                        let first_name = PathBuf::from(&files[0])
                            .file_name()
                            .map(|n| n.to_string_lossy().to_string())
                            .unwrap_or_else(|| files[0].clone());
                        let preview = if files.len() == 1 {
                            format!("[文件] {first_name}")
                        } else {
                            format!("[文件] {first_name} 等 {} 项", files.len())
                        };
                        return (
                            Some(ClipboardRecordItem {
                                id,
                                kind: "files".to_string(),
                                text: files.join("\n"),
                                preview,
                                thumb_data_url: None,
                                cache_file: None,
                                files: Some(files),
                                pinned: false,
                                time_ms: now_ms,
                            }),
                            true,
                        );
                    }
                    return (None, true);
                }
            }

            // 3) CF_DIB image
            if IsClipboardFormatAvailable(CF_DIB.0 as u32).is_ok() {
                if let Ok(handle) = GetClipboardData(CF_DIB.0 as u32) {
                    let hmem = HGLOBAL(handle.0);
                    let size = GlobalSize(hmem);
                    let ptr = GlobalLock(hmem) as *const u8;
                    let dib_bytes = if !ptr.is_null() && size > std::mem::size_of::<BITMAPINFOHEADER>() {
                        Some(std::slice::from_raw_parts(ptr, size).to_vec())
                    } else {
                        None
                    };
                    if !ptr.is_null() {
                        let _ = GlobalUnlock(hmem);
                    }
                    let _ = CloseClipboard();

                    if let Some(dib) = dib_bytes {
                        if let Some(img) = decode_cf_dib(&dib) {
                            let (w, h) = (img.width(), img.height());
                            let cache_file = format!("{id}.png");
                            let cache = self.storage.get_plugin_cache_directory(SCOPE_ID);
                            let dyn_img = DynamicImage::ImageRgba8(img);
                            if fs::create_dir_all(&cache).is_err()
                                || dyn_img.save_with_format(cache.join(&cache_file), ImageFormat::Png).is_err() {
                                return (None, true);
                            }

                            let thumb = dyn_img.resize(140, 64, FilterType::Triangle);
                            let mut jpg_buf = Cursor::new(Vec::new());
                            let thumb_url = if thumb
                                .write_to(&mut jpg_buf, ImageFormat::Jpeg)
                                .is_ok()
                            {
                                Some(format!(
                                    "data:image/jpeg;base64,{}",
                                    BASE64.encode(jpg_buf.into_inner())
                                ))
                            } else {
                                None
                            };

                            return (
                                Some(ClipboardRecordItem {
                                    id,
                                    kind: "image".to_string(),
                                    text: format!("[图片 {w}×{h}]"),
                                    preview: format!("图片截图 ({w}×{h})"),
                                    thumb_data_url: thumb_url,
                                    cache_file: Some(cache_file),
                                    files: None,
                                    pinned: false,
                                    time_ms: now_ms,
                                }),
                                true,
                            );
                        }
                    }
                    return (None, true);
                }
            }

            let _ = CloseClipboard();
            (None, true)
        }
    }
}

fn sort_items(items: &mut [ClipboardRecordItem]) {
    items.sort_by(|a, b| {
        b.pinned
            .cmp(&a.pinned)
            .then_with(|| b.time_ms.cmp(&a.time_ms))
    });
}

fn collapse_preview(s: &str, max_chars: usize) -> String {
    let mut out = String::new();
    let mut prev_space = false;
    for ch in s.trim().chars() {
        if ch.is_whitespace() {
            if !prev_space {
                out.push(' ');
                prev_space = true;
            }
        } else {
            out.push(ch);
            prev_space = false;
        }
        if out.chars().count() >= max_chars {
            break;
        }
    }
    out
}

fn decode_cf_dib(dib: &[u8]) -> Option<RgbaImage> {
    if dib.len() < std::mem::size_of::<BITMAPINFOHEADER>() {
        return None;
    }
    let hdr: BITMAPINFOHEADER =
        unsafe { std::ptr::read_unaligned(dib.as_ptr() as *const BITMAPINFOHEADER) };
    let w = hdr.biWidth;
    let top_down = hdr.biHeight < 0;
    let h = hdr.biHeight.abs();
    if w <= 0 || h <= 0 || w > 12000 || h > 12000 {
        return None;
    }
    let bpp = hdr.biBitCount;
    if bpp != 24 && bpp != 32 {
        return None;
    }

    let mut offset = hdr.biSize as usize;
    if hdr.biCompression == BI_BITFIELDS.0 && bpp == 32 && hdr.biSize == 40 {
        offset += 12;
    } else if hdr.biCompression != BI_RGB.0 && hdr.biCompression != BI_BITFIELDS.0 {
        return None;
    }

    let stride = (((w as usize) * (bpp as usize) + 31) / 32) * 4;
    if offset + stride * (h as usize) > dib.len() {
        return None;
    }

    let pixels_src = &dib[offset..];
    let mut rgba = vec![0u8; (w as usize) * (h as usize) * 4];
    let bytes_pp = (bpp / 8) as usize;

    let mut any_alpha = false;
    if bpp == 32 {
        for y in 0..(h as usize) {
            let row = &pixels_src[y * stride..y * stride + (w as usize) * 4];
            if row.chunks_exact(4).any(|p| p[3] != 0) {
                any_alpha = true;
                break;
            }
        }
    }

    for y in 0..(h as usize) {
        let src_y = if top_down { y } else { (h as usize) - 1 - y };
        let src_row = &pixels_src[src_y * stride..];
        let dst_row = &mut rgba[y * (w as usize) * 4..(y + 1) * (w as usize) * 4];
        for x in 0..(w as usize) {
            let s = &src_row[x * bytes_pp..];
            let d = &mut dst_row[x * 4..x * 4 + 4];
            d[0] = s[2];
            d[1] = s[1];
            d[2] = s[0];
            d[3] = if bpp == 32 && any_alpha { s[3] } else { 255 };
        }
    }

    RgbaImage::from_raw(w as u32, h as u32, rgba)
}

unsafe fn open_clipboard_with_retry(owner: HWND) -> bool {
    for attempt in 0..8 {
        if OpenClipboard(owner).is_ok() {
            return true;
        }
        if !owner.0.is_null() && OpenClipboard(HWND::default()).is_ok() {
            return true;
        }
        if attempt < 7 {
            std::thread::sleep(Duration::from_millis(12));
        }
    }
    false
}

fn set_clipboard_unicode_text(owner: HWND, text: &str) -> bool {
    unsafe {
        if !open_clipboard_with_retry(owner) {
            return false;
        }
        let _ = EmptyClipboard();
        let mut wide: Vec<u16> = text.encode_utf16().collect();
        wide.push(0);
        let byte_len = wide.len() * 2;
        let Ok(hmem) = GlobalAlloc(GMEM_MOVEABLE, byte_len) else {
            let _ = CloseClipboard();
            return false;
        };
        let dst = GlobalLock(hmem) as *mut u8;
        if dst.is_null() {
            let _ = CloseClipboard();
            return false;
        }
        std::ptr::copy_nonoverlapping(wide.as_ptr() as *const u8, dst, byte_len);
        let _ = GlobalUnlock(hmem);
        let ok = SetClipboardData(CF_UNICODETEXT.0 as u32, HANDLE(hmem.0)).is_ok();
        let _ = CloseClipboard();
        ok
    }
}

pub(super) fn set_clipboard_file_drop_list(owner: HWND, files: &[String]) -> bool {
    unsafe {
        if !open_clipboard_with_retry(owner) {
            return false;
        }
        let _ = EmptyClipboard();
        let mut wide_files: Vec<u16> = Vec::new();
        for f in files {
            wide_files.extend(f.encode_utf16());
            wide_files.push(0);
        }
        wide_files.push(0);

        let hdr_size = std::mem::size_of::<DROPFILES>();
        let total_bytes = hdr_size + wide_files.len() * 2;
        let Ok(hmem) = GlobalAlloc(GMEM_MOVEABLE, total_bytes) else {
            let _ = CloseClipboard();
            return false;
        };
        let dst = GlobalLock(hmem) as *mut u8;
        if dst.is_null() {
            let _ = CloseClipboard();
            return false;
        }
        std::ptr::write_bytes(dst, 0, total_bytes);
        let df = dst as *mut DROPFILES;
        (*df).pFiles = hdr_size as u32;
        (*df).fWide = true.into();
        std::ptr::copy_nonoverlapping(
            wide_files.as_ptr() as *const u8,
            dst.add(hdr_size),
            wide_files.len() * 2,
        );
        let _ = GlobalUnlock(hmem);
        let ok = SetClipboardData(CF_HDROP.0 as u32, HANDLE(hmem.0)).is_ok();
        let _ = CloseClipboard();
        ok
    }
}

pub(super) fn set_clipboard_dib_image(owner: HWND, img: &RgbaImage) -> bool {
    let w = img.width() as i32;
    let h = img.height() as i32;
    if w <= 0 || h <= 0 {
        return false;
    }
    let hdr = BITMAPINFOHEADER {
        biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
        biWidth: w,
        biHeight: h, // bottom-up DIB for maximum app paste compatibility
        biPlanes: 1,
        biBitCount: 32,
        biCompression: BI_RGB.0,
        biSizeImage: (w * h * 4) as u32,
        ..Default::default()
    };
    let hdr_size = std::mem::size_of::<BITMAPINFOHEADER>();
    let total = hdr_size + (w as usize) * (h as usize) * 4;

    unsafe {
        if !open_clipboard_with_retry(owner) {
            return false;
        }
        let _ = EmptyClipboard();
        let Ok(hmem) = GlobalAlloc(GMEM_MOVEABLE, total) else {
            let _ = CloseClipboard();
            return false;
        };
        let dst = GlobalLock(hmem) as *mut u8;
        if dst.is_null() {
            let _ = CloseClipboard();
            return false;
        }
        std::ptr::copy_nonoverlapping(&hdr as *const _ as *const u8, dst, hdr_size);
        let px_dst = std::slice::from_raw_parts_mut(dst.add(hdr_size), (w as usize) * (h as usize) * 4);
        let raw = img.as_raw();
        for y in 0..(h as usize) {
            let src_y = (h as usize) - 1 - y;
            for x in 0..(w as usize) {
                let si = (src_y * (w as usize) + x) * 4;
                let di = (y * (w as usize) + x) * 4;
                px_dst[di] = raw[si + 2];
                px_dst[di + 1] = raw[si + 1];
                px_dst[di + 2] = raw[si];
                px_dst[di + 3] = raw[si + 3];
            }
        }
        let _ = GlobalUnlock(hmem);
        let ok = SetClipboardData(CF_DIB.0 as u32, HANDLE(hmem.0)).is_ok();
        let _ = CloseClipboard();
        ok
    }
}
