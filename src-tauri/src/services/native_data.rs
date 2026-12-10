use crate::models::{
    CalendarIcsEvent, LyricLine, MediaSessionItem, MediaSnapshot, PickedAppShortcut,
};
use crate::storage::StorageService;
use base64::{engine::general_purpose::STANDARD as BASE64, Engine as _};
use chrono::{Datelike, Duration as ChronoDuration, NaiveDate, Utc};
use image::{imageops::FilterType, DynamicImage, ImageFormat, RgbaImage};
use parking_lot::Mutex;
use regex::Regex;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{sync_channel, SyncSender};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, UNIX_EPOCH};
use windows::core::PCWSTR;
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession, GlobalSystemMediaTransportControlsSessionManager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus,
};
use windows::Storage::Streams::DataReader;
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, DeleteDC, DeleteObject, GetDIBits, GetObjectW, BITMAP, BITMAPINFO,
    BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HDC,
};
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
use windows::Win32::UI::Shell::{SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON};
use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, GetIconInfo, HICON, ICONINFO};

enum SmtcCmd {
    Refresh(Option<SyncSender<MediaSnapshot>>),
    Control {
        action: String,
        app_id: Option<String>,
        seek_sec: Option<f64>,
    },
}

pub struct NativeDataService {
    preferred_app_id: Arc<Mutex<Option<String>>>,
    cached_media: Arc<Mutex<MediaSnapshot>>,
    smtc_tx: SyncSender<SmtcCmd>,
    referenced_photos: Mutex<Option<Vec<String>>>,
    http: reqwest::Client,
}

impl NativeDataService {
    pub fn new() -> Self {
        let http = reqwest::Client::builder()
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) MinusOne/0.3")
            .timeout(Duration::from_secs(8))
            .build()
            .unwrap_or_default();

        let preferred_app_id = Arc::new(Mutex::new(None));
        let cover_cache = Arc::new(Mutex::new(HashMap::<String, Option<String>>::new()));
        let cached_media = Arc::new(Mutex::new(MediaSnapshot::default()));
        let (smtc_tx, smtc_rx) = sync_channel::<SmtcCmd>(2);

        let pref_w = preferred_app_id.clone();
        let cover_w = cover_cache.clone();
        let cache_w = cached_media.clone();

        let _ = std::thread::Builder::new()
            .name("m1-smtc-worker".to_string())
            .spawn(move || {
                unsafe {
                    let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                }
                while let Ok(cmd) = smtc_rx.recv() {
                    match cmd {
                        SmtcCmd::Refresh(reply) => {
                            let snap = collect_media_snapshot_mta(&pref_w, &cover_w);
                            *cache_w.lock() = snap.clone();
                            if let Some(tx) = reply {
                                let _ = tx.try_send(snap);
                            }
                        }
                        SmtcCmd::Control {
                            action,
                            app_id,
                            seek_sec,
                        } => {
                            control_media_mta(&pref_w, &action, app_id.as_deref(), seek_sec);
                            let snap = collect_media_snapshot_mta(&pref_w, &cover_w);
                            *cache_w.lock() = snap;
                        }
                    }
                }
            });

        Self {
            preferred_app_id,
            cached_media,
            smtc_tx,
            referenced_photos: Mutex::new(None),
            http,
        }
    }

    pub fn get_media_snapshot(&self) -> MediaSnapshot {
        let (tx, rx) = sync_channel(1);
        if self.smtc_tx.try_send(SmtcCmd::Refresh(Some(tx))).is_ok() {
            if let Ok(fresh) = rx.recv_timeout(Duration::from_millis(450)) {
                return fresh;
            }
        }
        self.cached_media.lock().clone()
    }

    pub fn control_media(&self, action: &str, app_id: Option<&str>, seek_sec: Option<f64>) {
        if action == "selectSession" {
            *self.preferred_app_id.lock() = app_id
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string);
            let _ = self.smtc_tx.try_send(SmtcCmd::Refresh(None));
            return;
        }

        let _ = self.smtc_tx.try_send(SmtcCmd::Control {
            action: action.to_string(),
            app_id: app_id.map(ToString::to_string),
            seek_sec,
        });
    }

    pub async fn get_lyrics(
        &self,
        storage: &StorageService,
        raw_title: &str,
        raw_artist: &str,
        duration_sec: f64,
    ) -> Vec<LyricLine> {
        let clean_title = strip_trailing_brackets(raw_title);
        if clean_title.is_empty() || clean_title == "未在播放" {
            return Vec::new();
        }
        let clean_artist = if matches!(raw_artist.trim(), "系统媒体会话" | "系统媒体")
            || raw_artist.contains("联动")
        {
            ""
        } else {
            raw_artist.trim()
        };

        let hash = short_hash(&format!("{clean_title}|{clean_artist}"));
        let cache_dir = storage.get_plugin_cache_directory("plugin.music");
        let cache_path = cache_dir.join(format!("lyrics_{hash}.lrc"));

        if let Ok(cached) = fs::read_to_string(&cache_path) {
            if !cached.trim().starts_with("#NONE") {
                let parsed = parse_lrc(&cached);
                if !parsed.is_empty() {
                    return parsed;
                }
            }
        }

        // 2) Local %USERPROFILE%\Music\*.lrc
        if let Ok(profile) = std::env::var("USERPROFILE") {
            let music_dir = PathBuf::from(profile).join("Music");
            if music_dir.is_dir() {
                let mut candidates = Vec::new();
                if !clean_artist.is_empty() {
                    candidates.push(format!("{clean_artist} - {}.lrc", raw_title.trim()));
                    candidates.push(format!("{clean_artist} - {clean_title}.lrc"));
                }
                candidates.push(format!("{}.lrc", raw_title.trim()));
                candidates.push(format!("{clean_title}.lrc"));
                for name in candidates {
                    let p = music_dir.join(name);
                    if let Ok(lrc) = fs::read_to_string(&p) {
                        let parsed = parse_lrc(&lrc);
                        if !parsed.is_empty() {
                            return parsed;
                        }
                    }
                }
            }
        }

        let query = if clean_artist.is_empty() {
            clean_title.clone()
        } else {
            format!("{clean_title} {clean_artist}")
        };

        // 3) NetEase Cloud Music public API
        if let Some(lrc_text) = self.fetch_netease_lrc(&query).await {
            let parsed = parse_lrc(&lrc_text);
            if !parsed.is_empty() {
                let _ = fs::write(&cache_path, &lrc_text);
                return parsed;
            }
        }

        // 4) LRCLIB fallback
        if let Some(lrc_text) = self.fetch_lrclib_lrc(&query, duration_sec).await {
            let parsed = parse_lrc(&lrc_text);
            if !parsed.is_empty() {
                let _ = fs::write(&cache_path, &lrc_text);
                return parsed;
            }
        }

        Vec::new()
    }

    async fn fetch_netease_lrc(&self, query: &str) -> Option<String> {
        let search_url = format!(
            "https://music.163.com/api/search/get/web?s={}&type=1&limit=3",
            urlencoding::encode(query)
        );
        let resp = self
            .http
            .get(&search_url)
            .header("Referer", "https://music.163.com/")
            .send()
            .await
            .ok()?;
        let json: Value = resp.json().await.ok()?;
        let song_id = json
            .get("result")?
            .get("songs")?
            .as_array()?
            .first()?
            .get("id")?
            .as_i64()?;

        let lyric_url =
            format!("https://music.163.com/api/song/lyric?id={song_id}&lv=1&kv=1&tv=-1");
        let lresp = self
            .http
            .get(&lyric_url)
            .header("Referer", "https://music.163.com/")
            .send()
            .await
            .ok()?;
        let ljson: Value = lresp.json().await.ok()?;
        let lrc = ljson
            .get("lrc")?
            .get("lyric")?
            .as_str()?
            .trim()
            .to_string();
        if lrc.is_empty() {
            None
        } else {
            Some(lrc)
        }
    }

    async fn fetch_lrclib_lrc(&self, query: &str, duration_sec: f64) -> Option<String> {
        let url = format!(
            "https://lrclib.net/api/search?q={}",
            urlencoding::encode(query)
        );
        let resp = self.http.get(&url).send().await.ok()?;
        let arr: Vec<Value> = resp.json().await.ok()?;
        let mut best: Option<(f64, String)> = None;
        for item in arr {
            let Some(synced) = item
                .get("syncedLyrics")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                continue;
            };
            let dur = item.get("duration").and_then(Value::as_f64).unwrap_or(0.0);
            let diff = if duration_sec > 1.0 && dur > 1.0 {
                (dur - duration_sec).abs()
            } else {
                0.0
            };
            if best.as_ref().map(|(d, _)| diff < *d).unwrap_or(true) {
                best = Some((diff, synced.to_string()));
            }
        }
        best.map(|(_, s)| s)
    }

    pub async fn fetch_calendar_ics(
        &self,
        storage: &StorageService,
        url: &str,
        force: bool,
    ) -> (bool, String, Vec<CalendarIcsEvent>) {
        let trimmed = url.trim();
        if !trimmed.to_ascii_lowercase().starts_with("https://") {
            return (
                false,
                "日历订阅仅支持 https:// 安全链接".to_string(),
                Vec::new(),
            );
        }

        let cache_dir = storage.scoped_cache_dir(false, "calendar");
        let cache_path = cache_dir.join(format!("ics_{}.ics", short_hash(trimmed)));

        if !force {
            if let Ok(cached) = fs::read_to_string(&cache_path) {
                let events = parse_ics_events(&cached);
                if !events.is_empty() {
                    return (
                        true,
                        format!("已加载 {} 条日程", events.len()),
                        events,
                    );
                }
            }
        }

        match self.http.get(trimmed).send().await {
            Ok(resp) if resp.status().is_success() => match resp.bytes().await {
                Ok(bytes) if bytes.len() <= 1536 * 1024 => {
                    let text = String::from_utf8_lossy(&bytes).to_string();
                    let events = parse_ics_events(&text);
                    let _ = fs::write(&cache_path, text.as_bytes());
                    (
                        true,
                        format!("已同步 {} 条日程", events.len()),
                        events,
                    )
                }
                Ok(_) => (false, "日历文件超过 1.5MB 大小上限".to_string(), Vec::new()),
                Err(e) => (false, format!("读取日历响应失败：{e}"), Vec::new()),
            },
            _ => {
                if let Ok(cached) = fs::read_to_string(&cache_path) {
                    let events = parse_ics_events(&cached);
                    (
                        true,
                        format!("离线回退缓存（{} 条）", events.len()),
                        events,
                    )
                } else {
                    (false, "无法连接该日历订阅地址".to_string(), Vec::new())
                }
            }
        }
    }

    pub fn set_referenced_photo_files(&self, files: Option<Vec<String>>) {
        *self.referenced_photos.lock() = files.map(|list| {
            list.into_iter()
                .take(24)
                .collect()
        });
    }

    pub fn get_referenced_photo_files(&self) -> Vec<String> {
        self.referenced_photos
            .lock()
            .clone()
            .unwrap_or_default()
    }

    pub fn list_local_photo_urls(&self, cache_dir: &Path) -> (Vec<String>, Vec<String>) {
        let _ = fs::create_dir_all(cache_dir);
        let explicit = self.referenced_photos.lock().clone().unwrap_or_default();
        let has_any_valid_explicit = explicit
            .iter()
            .any(|p| !p.trim().is_empty() && Path::new(p).is_file());

        let source_slots: Vec<String> = if has_any_valid_explicit {
            explicit
        } else {
            scan_default_pictures_folder()
        };

        let mut urls = Vec::with_capacity(source_slots.len());
        let mut active_cache_names = HashSet::new();

        for slot_path in &source_slots {
            if slot_path.trim().is_empty() {
                urls.push(String::new());
                continue;
            }
            let p = Path::new(slot_path);
            if !p.is_file() {
                urls.push(String::new());
                continue;
            }
            if let Some(cached_name) = ensure_photo_thumbnail(p, cache_dir) {
                active_cache_names.insert(cached_name.to_ascii_lowercase());
                urls.push(format!(
                    "http://m1asset.localhost/photos/{}",
                    urlencoding::encode(&cached_name)
                ));
            } else {
                urls.push(String::new());
            }
        }

        // Prune stale cache thumbnails
        if let Ok(entries) = fs::read_dir(cache_dir) {
            for entry in entries.flatten() {
                let fname = entry.file_name().to_string_lossy().to_ascii_lowercase();
                if !active_cache_names.contains(&fname) {
                    let _ = fs::remove_file(entry.path());
                }
            }
        }

        let out_files = if has_any_valid_explicit {
            source_slots
        } else {
            Vec::new()
        };
        (urls, out_files)
    }
}

pub fn pick_quick_link_dialog() -> Option<PickedAppShortcut> {
    let picked = rfd::FileDialog::new()
        .set_title("选择快捷启动程序或快捷方式")
        .add_filter("应用程序与快捷方式", &["exe", "lnk", "url"])
        .add_filter("所有文件", &["*"])
        .pick_file()?;

    let full_path = picked.to_string_lossy().to_string();
    let name = picked
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "快捷启动".to_string());
    let icon_data_url = extract_file_icon_png_data_url(&picked);

    Some(PickedAppShortcut {
        name,
        target: full_path,
        icon_data_url,
    })
}

pub fn pick_photo_files_dialog(single: bool) -> Vec<String> {
    let dlg = rfd::FileDialog::new()
        .set_title("选择回忆相册照片")
        .add_filter("图片文件", &["jpg", "jpeg", "png", "webp", "bmp"]);
    if single {
        dlg.pick_file()
            .into_iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect()
    } else {
        dlg.pick_files()
            .unwrap_or_default()
            .into_iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect()
    }
}

pub fn extract_file_icon_png_data_url(path: &Path) -> Option<String> {
    unsafe {
        let mut wide: Vec<u16> = path.to_string_lossy().encode_utf16().collect();
        wide.push(0);
        let mut shfi = SHFILEINFOW::default();
        let res = SHGetFileInfoW(
            PCWSTR(wide.as_ptr()),
            windows::Win32::Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES(0),
            Some(&mut shfi),
            std::mem::size_of::<SHFILEINFOW>() as u32,
            SHGFI_ICON | SHGFI_LARGEICON,
        );
        if res == 0 || shfi.hIcon.0.is_null() {
            return None;
        }
        let png = hicon_to_png_data_url(shfi.hIcon);
        let _ = DestroyIcon(shfi.hIcon);
        png
    }
}

unsafe fn hicon_to_png_data_url(hicon: HICON) -> Option<String> {
    let mut ii = ICONINFO::default();
    if GetIconInfo(hicon, &mut ii).is_err() {
        return None;
    }
    let hbm_color = ii.hbmColor;
    let hbm_mask = ii.hbmMask;
    let cleanup = || {
        if !hbm_color.is_invalid() {
            let _ = DeleteObject(hbm_color);
        }
        if !hbm_mask.is_invalid() {
            let _ = DeleteObject(hbm_mask);
        }
    };

    if hbm_color.is_invalid() {
        cleanup();
        return None;
    }

    let mut bm = BITMAP::default();
    if GetObjectW(
        hbm_color,
        std::mem::size_of::<BITMAP>() as i32,
        Some(&mut bm as *mut _ as *mut _),
    ) == 0
        || bm.bmWidth <= 0
        || bm.bmHeight <= 0
    {
        cleanup();
        return None;
    }

    let w = bm.bmWidth;
    let h = bm.bmHeight;
    let dc = CreateCompatibleDC(HDC::default());
    if dc.is_invalid() {
        cleanup();
        return None;
    }

    let mut bmi = BITMAPINFO {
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

    let mut bgra = vec![0u8; (w * h * 4) as usize];
    let lines = GetDIBits(
        dc,
        hbm_color,
        0,
        h as u32,
        Some(bgra.as_mut_ptr() as *mut _),
        &mut bmi,
        DIB_RGB_COLORS,
    );
    let _ = DeleteDC(dc);
    cleanup();
    if lines == 0 {
        return None;
    }

    let has_any_alpha = bgra.chunks_exact(4).any(|px| px[3] != 0);
    let mut rgba = Vec::with_capacity(bgra.len());
    for px in bgra.chunks_exact(4) {
        rgba.push(px[2]);
        rgba.push(px[1]);
        rgba.push(px[0]);
        rgba.push(if has_any_alpha { px[3] } else { 255 });
    }

    let img = RgbaImage::from_raw(w as u32, h as u32, rgba)?;
    let mut buf = Cursor::new(Vec::new());
    DynamicImage::ImageRgba8(img)
        .write_to(&mut buf, ImageFormat::Png)
        .ok()?;
    Some(format!(
        "data:image/png;base64,{}",
        BASE64.encode(buf.into_inner())
    ))
}

fn scan_default_pictures_folder() -> Vec<String> {
    let Ok(profile) = std::env::var("USERPROFILE") else {
        return Vec::new();
    };
    let dir = PathBuf::from(profile).join("Pictures").join("MinusOne");
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut files: Vec<(u64, PathBuf)> = entries
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            if !p.is_file() {
                return None;
            }
            let ext = p.extension()?.to_string_lossy().to_ascii_lowercase();
            if !matches!(ext.as_str(), "jpg" | "jpeg" | "png" | "webp" | "bmp") {
                return None;
            }
            let mtime = e
                .metadata()
                .ok()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            Some((mtime, p))
        })
        .collect();
    files.sort_by(|a, b| b.0.cmp(&a.0));
    files
        .into_iter()
        .take(16)
        .map(|(_, p)| p.to_string_lossy().to_string())
        .collect()
}

fn ensure_photo_thumbnail(src: &Path, cache_dir: &Path) -> Option<String> {
    let full = src.to_string_lossy();
    let mtime_ns = fs::metadata(src)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let token = format!("{}_{:x}", short_hash(&full), mtime_ns);
    let ext = src
        .extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();

    if ext == "webp" {
        let name = format!("{token}.webp");
        let dst = cache_dir.join(&name);
        if !dst.exists() {
            fs::copy(src, &dst).ok()?;
        }
        return Some(name);
    }

    let name = format!("{token}.jpg");
    let dst = cache_dir.join(&name);
    if !dst.exists() {
        if let Ok(img) = image::open(src) {
            let resized = if img.width() > 720 || img.height() > 720 {
                img.resize(720, 720, FilterType::Triangle)
            } else {
                img
            };
            if resized.save_with_format(&dst, ImageFormat::Jpeg).is_err() {
                fs::copy(src, &dst).ok()?;
            }
        } else {
            fs::copy(src, &dst).ok()?;
        }
    }
    Some(name)
}

fn collect_media_snapshot_mta(
    preferred_app_id: &Mutex<Option<String>>,
    cover_cache: &Mutex<HashMap<String, Option<String>>>,
) -> MediaSnapshot {
    let Ok(op) = GlobalSystemMediaTransportControlsSessionManager::RequestAsync() else {
        return MediaSnapshot::default();
    };
    let Ok(mgr) = op.get() else {
        return MediaSnapshot::default();
    };
    let Ok(sessions_vec) = mgr.GetSessions() else {
        return MediaSnapshot::default();
    };
    let count = sessions_vec.Size().unwrap_or(0);
    if count == 0 {
        return MediaSnapshot::default();
    }

    let mut all: Vec<GlobalSystemMediaTransportControlsSession> = Vec::new();
    for i in 0..count {
        if let Ok(s) = sessions_vec.GetAt(i) {
            all.push(s);
        }
    }
    if all.is_empty() {
        return MediaSnapshot::default();
    }

    let pref = preferred_app_id.lock().clone();
    let mut selected: Option<GlobalSystemMediaTransportControlsSession> = None;

    if let Some(p) = &pref {
        for s in &all {
            let id = s
                .SourceAppUserModelId()
                .map(|h| h.to_string_lossy())
                .unwrap_or_default();
            if id.eq_ignore_ascii_case(p) {
                selected = Some(s.clone());
                break;
            }
        }
    }
    if selected.is_none() {
        selected = mgr.GetCurrentSession().ok();
    }
    let active = selected.unwrap_or_else(|| all[0].clone());
    let active_id = active
        .SourceAppUserModelId()
        .map(|h| h.to_string_lossy())
        .unwrap_or_default();

    let mut session_items = Vec::new();
    for s in &all {
        let sid = s
            .SourceAppUserModelId()
            .map(|h| h.to_string_lossy())
            .unwrap_or_default();
        let sname = friendly_player_name(&sid);
        let splaying = s
            .GetPlaybackInfo()
            .and_then(|p| p.PlaybackStatus())
            .map(|st| st == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
            .unwrap_or(false);
        let (stitle, sartist, _) = read_session_props(s);
        session_items.push(MediaSessionItem {
            is_selected: sid.eq_ignore_ascii_case(&active_id),
            app_id: sid,
            app_name: sname,
            title: if stitle.is_empty() {
                "未知曲目".to_string()
            } else {
                stitle
            },
            artist: sartist,
            is_playing: splaying,
        });
    }

    let is_playing = active
        .GetPlaybackInfo()
        .and_then(|p| p.PlaybackStatus())
        .map(|st| st == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
        .unwrap_or(false);

    let (raw_title, raw_artist, album) = read_session_props(&active);
    let title = if raw_title.trim().is_empty() {
        "正在播放".to_string()
    } else {
        raw_title.trim().to_string()
    };
    let artist = raw_artist.trim().to_string();

    let (pos_sec, dur_sec) = read_timeline(&active, is_playing);
    let ratio = if dur_sec > 0.1 {
        (pos_sec / dur_sec).clamp(0.0, 1.0)
    } else {
        0.0
    };

    let cache_key = format!("{active_id}|{title}|{artist}");
    let cover_data_url = {
        let existing = cover_cache.lock().get(&cache_key).cloned();
        if let Some(cached) = existing {
            cached
        } else {
            let loaded = read_session_cover_data_url(&active);
            let mut guard = cover_cache.lock();
            if guard.len() > 24 {
                guard.clear();
            }
            guard.insert(cache_key, loaded.clone());
            loaded
        }
    };

    MediaSnapshot {
        has_session: true,
        app_id: active_id.clone(),
        app_name: friendly_player_name(&active_id),
        title,
        artist,
        album,
        is_playing,
        position_sec: pos_sec,
        duration_sec: dur_sec,
        progress_ratio: ratio,
        position_text: format_mm_ss(pos_sec),
        duration_text: format_mm_ss(dur_sec),
        cover_data_url,
        sessions: session_items,
    }
}

fn control_media_mta(
    preferred_app_id: &Mutex<Option<String>>,
    action: &str,
    app_id: Option<&str>,
    seek_sec: Option<f64>,
) {
    let Ok(op) = GlobalSystemMediaTransportControlsSessionManager::RequestAsync() else {
        return;
    };
    let Ok(mgr) = op.get() else {
        return;
    };

    let target_id = app_id
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(ToString::to_string)
        .or_else(|| preferred_app_id.lock().clone());

    let mut session: Option<GlobalSystemMediaTransportControlsSession> = None;
    if let (Some(tid), Ok(list)) = (&target_id, mgr.GetSessions()) {
        let n = list.Size().unwrap_or(0);
        for i in 0..n {
            if let Ok(s) = list.GetAt(i) {
                let sid = s
                    .SourceAppUserModelId()
                    .map(|h| h.to_string_lossy())
                    .unwrap_or_default();
                if sid.eq_ignore_ascii_case(tid) {
                    session = Some(s);
                    break;
                }
            }
        }
    }
    if session.is_none() {
        session = mgr.GetCurrentSession().ok().or_else(|| {
            mgr.GetSessions()
                .ok()
                .and_then(|l| if l.Size().unwrap_or(0) > 0 { l.GetAt(0).ok() } else { None })
        });
    }
    let Some(sess) = session else {
        return;
    };

    match action {
        "playPause" | "toggle" => {
            if let Ok(op) = sess.TryTogglePlayPauseAsync() {
                let _ = op.get();
            }
        }
        "next" => {
            if let Ok(op) = sess.TrySkipNextAsync() {
                let _ = op.get();
            }
        }
        "prev" => {
            if let Ok(op) = sess.TrySkipPreviousAsync() {
                let _ = op.get();
            }
        }
        "seek" => {
            if let Some(sec) = seek_sec {
                let ticks = (sec.max(0.0) * 10_000_000.0).round() as i64;
                if let Ok(op) = sess.TryChangePlaybackPositionAsync(ticks) {
                    let _ = op.get();
                }
            }
        }
        _ => {}
    }
}

fn read_session_props(
    sess: &GlobalSystemMediaTransportControlsSession,
) -> (String, String, String) {
    let Ok(op) = sess.TryGetMediaPropertiesAsync() else {
        return (String::new(), String::new(), String::new());
    };
    let Ok(props) = op.get() else {
        return (String::new(), String::new(), String::new());
    };
    let title = props.Title().map(|h| h.to_string_lossy()).unwrap_or_default();
    let artist = props.Artist().map(|h| h.to_string_lossy()).unwrap_or_default();
    let album = props
        .AlbumTitle()
        .map(|h| h.to_string_lossy())
        .unwrap_or_default();
    (title, artist, album)
}

fn read_timeline(
    sess: &GlobalSystemMediaTransportControlsSession,
    is_playing: bool,
) -> (f64, f64) {
    let Ok(tl) = sess.GetTimelineProperties() else {
        return (0.0, 0.0);
    };
    let start_ticks = tl.StartTime().map(|t| t.Duration).unwrap_or(0);
    let end_ticks = tl.EndTime().map(|t| t.Duration).unwrap_or(0);
    let pos_ticks = tl.Position().map(|t| t.Duration).unwrap_or(0);

    let dur_sec = ((end_ticks - start_ticks).max(0) as f64) / 10_000_000.0;
    let mut pos_sec = ((pos_ticks - start_ticks).max(0) as f64) / 10_000_000.0;

    if is_playing {
        if let Ok(last_upd) = tl.LastUpdatedTime() {
            // Windows::Foundation::DateTime UniversalTime is 100-ns intervals since 1601-01-01 UTC
            const EPOCH_DIFF_100NS: i64 = 116_444_736_000_000_000;
            if last_upd.UniversalTime > EPOCH_DIFF_100NS {
                let upd_unix_ms = (last_upd.UniversalTime - EPOCH_DIFF_100NS) / 10_000;
                let now_ms = Utc::now().timestamp_millis();
                let elapsed_sec = ((now_ms - upd_unix_ms) as f64) / 1000.0;
                if elapsed_sec > 0.0 && elapsed_sec < 600.0 {
                    pos_sec += elapsed_sec;
                }
            }
        }
    }

    if dur_sec > 0.0 {
        pos_sec = pos_sec.clamp(0.0, dur_sec);
    }
    (pos_sec, dur_sec)
}

fn read_session_cover_data_url(
    sess: &GlobalSystemMediaTransportControlsSession,
) -> Option<String> {
    let props = sess.TryGetMediaPropertiesAsync().ok()?.get().ok()?;
    let thumb_ref = props.Thumbnail().ok()?;
    let stream = thumb_ref.OpenReadAsync().ok()?.get().ok()?;
    let size = stream.Size().ok()?;
    if size == 0 || size > 6 * 1024 * 1024 {
        return None;
    }
    let reader = DataReader::CreateDataReader(&stream).ok()?;
    reader.LoadAsync(size as u32).ok()?.get().ok()?;
    let mut raw = vec![0u8; size as usize];
    reader.ReadBytes(&mut raw).ok()?;

    let img = image::load_from_memory(&raw).ok()?;
    let resized = if img.width() > 220 || img.height() > 220 {
        img.resize(220, 220, FilterType::Triangle)
    } else {
        img
    };
    let mut out = Cursor::new(Vec::new());
    resized.write_to(&mut out, ImageFormat::Jpeg).ok()?;
    Some(format!(
        "data:image/jpeg;base64,{}",
        BASE64.encode(out.into_inner())
    ))
}

fn friendly_player_name(app_id: &str) -> String {
    let low = app_id.to_ascii_lowercase();
    let mapped = if low.contains("qqmusic") {
        "QQ 音乐"
    } else if low.contains("cloudmusic") || low.contains("netease") {
        "网易云音乐"
    } else if low.contains("soda") || low.contains("qishui") {
        "汽水音乐"
    } else if low.contains("kugou") {
        "酷狗音乐"
    } else if low.contains("kuwo") {
        "酷我音乐"
    } else if low.contains("spotify") {
        "Spotify"
    } else if low.contains("applemusic") || low.contains("itunes") {
        "Apple Music"
    } else if low.contains("lx-music") || low.contains("lxmusic") {
        "洛雪音乐"
    } else if low.contains("yesplaymusic") {
        "YesPlayMusic"
    } else if low.contains("foobar") {
        "foobar2000"
    } else if low.contains("musicbee") {
        "MusicBee"
    } else if low.contains("msedge") {
        "Edge 浏览器"
    } else if low.contains("chrome") {
        "Chrome 浏览器"
    } else if low.contains("firefox") {
        "Firefox"
    } else if low.contains("potplayer") {
        "PotPlayer"
    } else if low.contains("vlc") {
        "VLC"
    } else {
        ""
    };

    if !mapped.is_empty() {
        return mapped.to_string();
    }
    Path::new(app_id)
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "系统媒体".to_string())
}

fn format_mm_ss(sec: f64) -> String {
    let total = sec.max(0.0).floor() as u64;
    format!("{}:{:02}", total / 60, total % 60)
}

pub fn short_hash(input: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(input.as_bytes());
    let digest = hasher.finalize();
    let mut s = String::with_capacity(12);
    for &b in &digest[..6] {
        use std::fmt::Write;
        let _ = write!(&mut s, "{:02x}", b);
    }
    s
}

fn strip_trailing_brackets(title: &str) -> String {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| {
        Regex::new(r"\s*[\(\[（【][^)\]）】]*[\)\]）】]\s*$").unwrap()
    });
    let t = title.trim();
    let stripped = re.replace(t, "").trim().to_string();
    if stripped.is_empty() {
        t.to_string()
    } else {
        stripped
    }
}

fn parse_lrc(raw: &str) -> Vec<LyricLine> {
    static TAG_RE: OnceLock<Regex> = OnceLock::new();
    let re = TAG_RE.get_or_init(|| {
        Regex::new(r"\[(\d{1,2}):(\d{2})(?:[\.:](\d{1,3}))?\]").unwrap()
    });
    let mut out = Vec::new();
    for line in raw.lines() {
        let mut last_end = 0usize;
        let mut times = Vec::new();
        for cap in re.captures_iter(line) {
            if let Some(m) = cap.get(0) {
                last_end = m.end();
            }
            let min: f64 = cap.get(1).and_then(|m| m.as_str().parse().ok()).unwrap_or(0.0);
            let sec: f64 = cap.get(2).and_then(|m| m.as_str().parse().ok()).unwrap_or(0.0);
            let frac: f64 = match cap.get(3).map(|m| m.as_str()) {
                Some(f) if f.len() == 1 => f.parse::<f64>().unwrap_or(0.0) / 10.0,
                Some(f) if f.len() == 2 => f.parse::<f64>().unwrap_or(0.0) / 100.0,
                Some(f) => f.parse::<f64>().unwrap_or(0.0) / 1000.0,
                None => 0.0,
            };
            times.push(min * 60.0 + sec + frac);
        }
        if !times.is_empty() {
            let text = line[last_end..].trim().to_string();
            if !text.is_empty() {
                for t in times {
                    out.push(LyricLine {
                        time_sec: t,
                        text: text.clone(),
                    });
                }
            }
        }
    }
    out.sort_by(|a, b| {
        a.time_sec
            .partial_cmp(&b.time_sec)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    out
}

fn parse_ics_events(raw: &str) -> Vec<CalendarIcsEvent> {
    // Unfold RFC 5545 folded lines
    let mut unfolded = String::with_capacity(raw.len());
    for line in raw.split('\n') {
        let clean = line.trim_end_matches('\r');
        if let Some(rest) = clean.strip_prefix(' ').or_else(|| clean.strip_prefix('\t')) {
            unfolded.push_str(rest);
        } else {
            if !unfolded.is_empty() {
                unfolded.push('\n');
            }
            unfolded.push_str(clean);
        }
    }

    let cur_year = Utc::now().year();
    let min_year = cur_year - 1;
    let max_year = cur_year + 2;

    let mut events = Vec::new();
    let mut in_event = false;
    let mut dt_start = String::new();
    let mut dt_end = String::new();
    let mut summary = String::new();

    for line in unfolded.lines() {
        let trimmed = line.trim();
        if trimmed.eq_ignore_ascii_case("BEGIN:VEVENT") {
            in_event = true;
            dt_start.clear();
            dt_end.clear();
            summary.clear();
            continue;
        }
        if trimmed.eq_ignore_ascii_case("END:VEVENT") {
            if in_event && !dt_start.is_empty() && !summary.is_empty() {
                append_vevent(&dt_start, &dt_end, &summary, min_year, max_year, &mut events);
            }
            in_event = false;
            continue;
        }
        if !in_event {
            continue;
        }
        if let Some((k, v)) = trimmed.split_once(':') {
            let key = k.split(';').next().unwrap_or("").to_ascii_uppercase();
            match key.as_str() {
                "DTSTART" => dt_start = v.trim().to_string(),
                "DTEND" => dt_end = v.trim().to_string(),
                "SUMMARY" => {
                    summary = v
                        .trim()
                        .replace("\\n", " ")
                        .replace("\\,", ",")
                        .replace("\\;", ";")
                }
                _ => {}
            }
        }
    }

    events
}

fn append_vevent(
    dt_start: &str,
    dt_end: &str,
    raw_summary: &str,
    min_year: i32,
    max_year: i32,
    out: &mut Vec<CalendarIcsEvent>,
) {
    let Some(start_date) = parse_ics_date(dt_start) else {
        return;
    };
    if start_date.year() < min_year || start_date.year() > max_year {
        return;
    }

    let badge = if raw_summary.contains("补班")
        || raw_summary.contains("上班")
        || raw_summary.contains("调休上班")
    {
        "work"
    } else if ["休", "假", "春节", "国庆", "元旦", "清明", "劳动", "端午", "中秋"]
        .iter()
        .any(|kw| raw_summary.contains(kw))
    {
        "rest"
    } else {
        ""
    };

    static CLEAN_RE: OnceLock<Regex> = OnceLock::new();
    let re = CLEAN_RE.get_or_init(|| {
        Regex::new(r"[\(（](?:休|班|放假|补班|调休)[\)）]").unwrap()
    });
    let clean_sum = re.replace_all(raw_summary, "").trim().to_string();
    let final_sum = if clean_sum.is_empty() {
        raw_summary.trim().to_string()
    } else {
        clean_sum
    };

    let span_days = if dt_start.len() == 8 {
        if let Some(end_date) = parse_ics_date(dt_end) {
            (end_date - start_date).num_days().clamp(1, 14)
        } else {
            1
        }
    } else {
        1
    };

    for offset in 0..span_days {
        let d = start_date + ChronoDuration::days(offset);
        out.push(CalendarIcsEvent {
            date: d.format("%Y-%m-%d").to_string(),
            summary: final_sum.clone(),
            badge: badge.to_string(),
        });
    }
}

fn parse_ics_date(val: &str) -> Option<NaiveDate> {
    let digits: String = val.chars().take(8).collect();
    if digits.len() < 8 {
        return None;
    }
    NaiveDate::parse_from_str(&digits, "%Y%m%d").ok()
}
