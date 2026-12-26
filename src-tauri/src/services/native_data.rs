use crate::models::{
    CalendarIcsEvent, LyricLine, MediaSessionItem, MediaSnapshot, PickedAppShortcut,
};
use crate::services::lyrics_native;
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
use std::sync::mpsc::{channel, sync_channel, Sender, SyncSender};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use windows::core::PCWSTR;
use windows::Foundation::{EventRegistrationToken, TypedEventHandler};
use windows::Media::Control::{
    GlobalSystemMediaTransportControlsSession, GlobalSystemMediaTransportControlsSessionManager,
    GlobalSystemMediaTransportControlsSessionPlaybackStatus,
};
use windows::Storage::Streams::DataReader;
use windows::Win32::Graphics::Gdi::{
    CreateCompatibleDC, DeleteDC, DeleteObject, GetDIBits, GetObjectW, BITMAP, BITMAPINFO,
    BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, HBITMAP, HDC,
};
use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_EXTENDEDKEY,
    KEYEVENTF_KEYUP, VIRTUAL_KEY, VK_MEDIA_NEXT_TRACK, VK_MEDIA_PLAY_PAUSE,
    VK_MEDIA_PREV_TRACK,
};
use windows::Win32::UI::Shell::{SHGetFileInfoW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON};
use windows::Win32::UI::WindowsAndMessaging::{DestroyIcon, GetIconInfo, HICON, ICONINFO};

enum SmtcCmd {
    Refresh(Option<SyncSender<MediaSnapshot>>),
    EventTriggered,
    FollowUpEvent,
    Control {
        action: String,
        app_id: Option<String>,
        seek_sec: Option<f64>,
        done: Option<SyncSender<MediaSnapshot>>,
    },
}

struct WatchedSessionTokens {
    sess: GlobalSystemMediaTransportControlsSession,
    pb_tok: Option<EventRegistrationToken>,
    mp_tok: Option<EventRegistrationToken>,
    tl_tok: Option<EventRegistrationToken>,
}

// 会话句柄仅留在媒体工作线程，同一应用的不同标签页分别编号。
struct MediaTarget {
    id: String,
    app: String,
    title: String,
    session: GlobalSystemMediaTransportControlsSession,
}

#[derive(Default)]
struct SmtcEventWatcher {
    targets: Vec<MediaTarget>,
    next_id: u64,
    mgr: Option<GlobalSystemMediaTransportControlsSessionManager>,
    sessions_dirty: Arc<AtomicBool>,
    bound_ids: Vec<String>,
    watched: Vec<WatchedSessionTokens>,
}

impl SmtcEventWatcher {
    fn ensure_manager(
        &mut self,
        tx: &Sender<SmtcCmd>,
    ) -> Option<GlobalSystemMediaTransportControlsSessionManager> {
        if let Some(ref existing) = self.mgr {
            return Some(existing.clone());
        }
        let fresh_mgr = request_fresh_smtc_manager()?;
        let tx_s = tx.clone();
        let dirty_s = self.sessions_dirty.clone();
        let _ = fresh_mgr.SessionsChanged(&TypedEventHandler::new(move |_, _| {
            dirty_s.store(true, Ordering::Relaxed);
            let _ = tx_s.send(SmtcCmd::EventTriggered);
            Ok(())
        }));
        let tx_c = tx.clone();
        let dirty_c = self.sessions_dirty.clone();
        let _ = fresh_mgr.CurrentSessionChanged(&TypedEventHandler::new(move |_, _| {
            dirty_c.store(true, Ordering::Relaxed);
            let _ = tx_c.send(SmtcCmd::EventTriggered);
            Ok(())
        }));
        self.sessions_dirty.store(true, Ordering::Relaxed);
        self.mgr = Some(fresh_mgr.clone());
        Some(fresh_mgr)
    }

    fn sync_subscriptions(
        &mut self,
        sessions: &[GlobalSystemMediaTransportControlsSession],
        tx: &Sender<SmtcCmd>,
    ) {
        let ids: Vec<String> = sessions
            .iter()
            .map(|s| {
                s.SourceAppUserModelId()
                    .map(|h| h.to_string_lossy())
                    .unwrap_or_default()
            })
            .collect();

        let dirty = self.sessions_dirty.swap(false, Ordering::Relaxed);
        if !dirty && ids == self.bound_ids && self.watched.len() == sessions.len() {
            return;
        }

        for w in self.watched.drain(..) {
            if let Some(t) = w.pb_tok {
                let _ = w.sess.RemovePlaybackInfoChanged(t);
            }
            if let Some(t) = w.mp_tok {
                let _ = w.sess.RemoveMediaPropertiesChanged(t);
            }
            if let Some(t) = w.tl_tok {
                let _ = w.sess.RemoveTimelinePropertiesChanged(t);
            }
        }

        self.bound_ids = ids;
        for s in sessions {
            let tx1 = tx.clone();
            let pb_tok = s
                .PlaybackInfoChanged(&TypedEventHandler::new(move |_, _| {
                    let _ = tx1.send(SmtcCmd::EventTriggered);
                    Ok(())
                }))
                .ok();
            let tx2 = tx.clone();
            let mp_tok = s
                .MediaPropertiesChanged(&TypedEventHandler::new(move |_, _| {
                    let _ = tx2.send(SmtcCmd::EventTriggered);
                    Ok(())
                }))
                .ok();
            let tx3 = tx.clone();
            let tl_tok = s
                .TimelinePropertiesChanged(&TypedEventHandler::new(move |_, _| {
                    let _ = tx3.send(SmtcCmd::EventTriggered);
                    Ok(())
                }))
                .ok();
            self.watched.push(WatchedSessionTokens {
                sess: s.clone(),
                pb_tok,
                mp_tok,
                tl_tok,
            });
        }
    }
}

#[derive(Default)]
struct SmtcTimelineTracker {
    track_key: String,
    raw_sec: f64,
    duration: f64,
    position: f64,
    rate: f64,
    sampled_at: Option<Instant>,
    updated: i64,
}

pub struct LyricsLookupReq {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_sec: f64,
    pub app_id: String,
    pub track_id: String,
    pub force: bool,
}

pub struct NativeDataService {
    preferred_session_id: Arc<Mutex<Option<String>>>,
    cached_media: Arc<Mutex<MediaSnapshot>>,
    on_media_changed: Arc<Mutex<Option<Arc<dyn Fn(MediaSnapshot) + Send + Sync>>>>,
    is_panel_open: Arc<Mutex<Option<Arc<dyn Fn() -> bool + Send + Sync>>>>,
    smtc_tx: Sender<SmtcCmd>,
    referenced_photos: Mutex<Option<Vec<String>>>,
    // 设置窗口只复用已生成的缩略图地址，不重复解码原图。
    photo_previews: Mutex<Vec<(String, String)>>,
    lyrics_req_seq: AtomicU64,
    active_lyrics_sig: Mutex<String>,
    pub(super) http: reqwest::Client,
}

impl NativeDataService {
    pub fn new() -> Self {
        let http = reqwest::Client::builder()
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 MinusOne/0.3")
            .timeout(Duration::from_secs(8))
            .build()
            .unwrap_or_default();

        let preferred_session_id = Arc::new(Mutex::new(None));
        let last_session_id = Arc::new(Mutex::new(None::<String>));
        let cover_cache = Arc::new(Mutex::new(HashMap::<String, Option<String>>::new()));
        let cached_media = Arc::new(Mutex::new(MediaSnapshot::default()));
        let on_media_changed: Arc<Mutex<Option<Arc<dyn Fn(MediaSnapshot) + Send + Sync>>>> =
            Arc::new(Mutex::new(None));
        let is_panel_open: Arc<Mutex<Option<Arc<dyn Fn() -> bool + Send + Sync>>>> =
            Arc::new(Mutex::new(None));
        let (smtc_tx, smtc_rx) = channel::<SmtcCmd>();

        let pref_w = preferred_session_id.clone();
        let active_w = last_session_id.clone();
        let cover_w = cover_cache.clone();
        let cache_w = cached_media.clone();
        let cb_w = on_media_changed.clone();
        let open_w = is_panel_open.clone();
        let tx_w = smtc_tx.clone();

        let _ = std::thread::Builder::new()
            .name("m1-smtc-worker".to_string())
            .spawn(move || {
                unsafe {
                    let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                }
                let mut watcher = SmtcEventWatcher::default();
                let mut tl_tracker = SmtcTimelineTracker::default();
                let followup_pending = Arc::new(AtomicBool::new(false));
                let mut sample_seq = 0_u64;
                let mut last_pushed_playing: Option<bool> = None;
                let mut last_pushed_title = String::new();
                while let Ok(first_cmd) = smtc_rx.recv() {
                    if matches!(first_cmd, SmtcCmd::EventTriggered) {
                        // Coalesce rapid SMTC event bursts (e.g. PlaybackInfo + Timeline + MediaProperties)
                        std::thread::sleep(Duration::from_millis(40));
                    }
                    let mut pending = vec![first_cmd];
                    while let Ok(next_cmd) = smtc_rx.try_recv() {
                        pending.push(next_cmd);
                    }

                    let mut refresh_waiters: Vec<SyncSender<MediaSnapshot>> = Vec::new();
                    let mut need_refresh = false;
                    let mut event_push = false;
                    let mut followup_push = false;

                    for cmd in pending {
                        match cmd {
                            SmtcCmd::Refresh(reply) => {
                                need_refresh = true;
                                if let Some(tx) = reply {
                                    refresh_waiters.push(tx);
                                }
                            }
                            SmtcCmd::EventTriggered => {
                                let panel_open = open_w
                                    .lock()
                                    .as_ref()
                                    .map(|f| f())
                                    .unwrap_or(true);
                                if panel_open {
                                    need_refresh = true;
                                    event_push = true;
                                }
                            }
                            SmtcCmd::FollowUpEvent => {
                                let panel_open = open_w
                                    .lock()
                                    .as_ref()
                                    .map(|f| f())
                                    .unwrap_or(true);
                                if panel_open {
                                    need_refresh = true;
                                    followup_push = true;
                                }
                            }
                            SmtcCmd::Control {
                                action,
                                app_id,
                                seek_sec,
                                done,
                            } => {
                                control_media_mta(
                                    &watcher.targets,
                                    &pref_w,
                                    &active_w,
                                    &action,
                                    app_id.as_deref(),
                                    seek_sec,
                                );
                                let mut snap = collect_media_snapshot_mta(
                                    &mut watcher,
                                    &mut tl_tracker,
                                    &tx_w,
                                    &pref_w,
                                    &active_w,
                                    &cover_w,
                                );
                                sample_seq += 1;
                                snap.sample_seq = sample_seq;
                                *cache_w.lock() = snap.clone();
                                last_pushed_playing = Some(snap.is_playing);
                                last_pushed_title = snap.title.clone();
                                if let Some(tx) = done {
                                    let _ = tx.try_send(snap);
                                }
                                need_refresh = false;
                                event_push = false;
                                followup_push = false;
                            }
                        }
                    }

                    if need_refresh || !refresh_waiters.is_empty() {
                        let mut snap = collect_media_snapshot_mta(
                            &mut watcher,
                            &mut tl_tracker,
                            &tx_w,
                            &pref_w,
                            &active_w,
                            &cover_w,
                        );
                        sample_seq += 1;
                        snap.sample_seq = sample_seq;
                        *cache_w.lock() = snap.clone();
                        for tx in refresh_waiters {
                            let _ = tx.try_send(snap.clone());
                        }
                        let should_emit = if event_push {
                            true
                        } else if followup_push {
                            last_pushed_playing != Some(snap.is_playing)
                                || last_pushed_title != snap.title
                        } else {
                            false
                        };
                        if should_emit {
                            last_pushed_playing = Some(snap.is_playing);
                            last_pushed_title = snap.title.clone();
                            if let Some(cb) = cb_w.lock().clone() {
                                cb(snap);
                            }
                        }
                        if event_push && !followup_pending.swap(true, Ordering::SeqCst) {
                            let tx_fu = tx_w.clone();
                            let flag_fu = followup_pending.clone();
                            let _ = std::thread::Builder::new()
                                .name("m1-smtc-fu".to_string())
                                .spawn(move || {
                                    std::thread::sleep(Duration::from_millis(180));
                                    flag_fu.store(false, Ordering::SeqCst);
                                    let _ = tx_fu.send(SmtcCmd::FollowUpEvent);
                                });
                        }
                    }
                }
            });

        Self {
            preferred_session_id,
            cached_media,
            on_media_changed,
            is_panel_open,
            smtc_tx,
            referenced_photos: Mutex::new(None),
            photo_previews: Mutex::new(Vec::new()),
            lyrics_req_seq: AtomicU64::new(0),
            active_lyrics_sig: Mutex::new(String::new()),
            http,
        }
    }

    pub fn set_media_listener(
        &self,
        is_open: impl Fn() -> bool + Send + Sync + 'static,
        on_changed: impl Fn(MediaSnapshot) + Send + Sync + 'static,
    ) {
        *self.is_panel_open.lock() = Some(Arc::new(is_open));
        *self.on_media_changed.lock() = Some(Arc::new(on_changed));
        let _ = self.smtc_tx.send(SmtcCmd::EventTriggered);
    }

    pub fn get_media_snapshot(&self) -> MediaSnapshot {
        let (tx, rx) = sync_channel(1);
        if self.smtc_tx.send(SmtcCmd::Refresh(Some(tx))).is_ok() {
            if let Ok(fresh) = rx.recv_timeout(Duration::from_millis(1500)) {
                return fresh;
            }
        }
        self.cached_media.lock().clone()
    }

    pub fn control_media(&self, action: &str, app_id: Option<&str>, seek_sec: Option<f64>) -> MediaSnapshot {
        if action == "selectSession" {
            *self.preferred_session_id.lock() = app_id
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(ToString::to_string);
            return self.get_media_snapshot();
        }

        let (tx, rx) = sync_channel(1);
        if self
            .smtc_tx
            .send(SmtcCmd::Control {
                action: action.to_string(),
                app_id: app_id.map(ToString::to_string),
                seek_sec,
                done: Some(tx),
            })
            .is_ok()
        {
            if let Ok(fresh) = rx.recv_timeout(Duration::from_millis(1800)) {
                return fresh;
            }
        }
        self.cached_media.lock().clone()
    }

    fn is_lyrics_req_superseded(&self, req_seq: u64, req_sig: &str) -> bool {
        if self.lyrics_req_seq.load(Ordering::SeqCst) == req_seq {
            return false;
        }
        // Only abort if a *different* track (or meaningfully updated duration) superseded us
        self.active_lyrics_sig.lock().as_str() != req_sig
    }

    pub async fn get_lyrics(
        &self,
        storage: &StorageService,
        req: LyricsLookupReq,
    ) -> Option<(Vec<LyricLine>, Option<f64>)> {
        let raw_title_trim = req.title.trim();
        let clean_title = strip_trailing_brackets(raw_title_trim);
        if clean_title.is_empty()
            || matches!(clean_title.as_str(), "未在播放" | "未命名曲目" | "正在播放" | "未知曲目")
        {
            return Some((Vec::new(), None));
        }
        let clean_artist = if matches!(req.artist.trim(), "系统媒体会话" | "系统媒体")
            || req.artist.contains("联动")
        {
            ""
        } else {
            req.artist.trim()
        };
        let duration_sec = req.duration_sec;
        let dur_bucket = if duration_sec > 5.0 {
            (duration_sec / 2.0).round() as i64
        } else {
            0
        };
        let req_sig = format!(
            "{}|{}|{}|{}",
            raw_title_trim,
            clean_artist,
            dur_bucket,
            req.track_id.trim()
        );
        let req_seq = {
            let mut active = self.active_lyrics_sig.lock();
            *active = req_sig.clone();
            self.lyrics_req_seq.fetch_add(1, Ordering::SeqCst) + 1
        };

        let cache_dir = storage.get_plugin_cache_directory("plugin.music");
        let cache_key = if dur_bucket > 0 {
            format!("{}|{}|{}", clean_title, clean_artist, dur_bucket)
        } else {
            format!("{}|{}", clean_title, clean_artist)
        };
        let cache_path_v3 = cache_dir.join(format!("lyrics_v3_{}.lrc", short_hash(&cache_key)));
        let cache_path_v2 = cache_dir.join(format!("lyrics_v2_{}.lrc", short_hash(&cache_key)));
        let legacy_path = cache_dir.join(format!(
            "lyrics_{}.lrc",
            short_hash(&format!("{clean_title}|{clean_artist}"))
        ));

        let now_unix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);

        // 1) Local %USERPROFILE%\Music\*.lrc (highest priority)
        if let Ok(profile) = std::env::var("USERPROFILE") {
            let music_dir = PathBuf::from(profile).join("Music");
            if music_dir.is_dir() {
                let mut candidates = Vec::new();
                if !clean_artist.is_empty() {
                    candidates.push(format!("{clean_artist} - {raw_title_trim}.lrc"));
                    candidates.push(format!("{raw_title_trim} - {clean_artist}.lrc"));
                    candidates.push(format!("{clean_artist} - {clean_title}.lrc"));
                    candidates.push(format!("{clean_title} - {clean_artist}.lrc"));
                }
                candidates.push(format!("{raw_title_trim}.lrc"));
                candidates.push(format!("{clean_title}.lrc"));
                for name in candidates {
                    let p = music_dir.join(name);
                    if let Ok(lrc) = fs::read_to_string(&p) {
                        let parsed = parse_lrc_clean(&lrc, duration_sec);
                        if !parsed.is_empty() {
                            return Some((parsed, None));
                        }
                    }
                }
            }
        }

        // 2) Native read-only client caches (SodaMusic LMDB / KuGou KRC / LX Music local API)
        let app_low = req.app_id.to_ascii_lowercase();
        if lyrics_native::is_lx_music_app(&app_low) {
            if let Some((raw_lrc, src_dur)) =
                lyrics_native::fetch_lx_local_lyrics(raw_title_trim, duration_sec).await
            {
                let parsed = parse_lrc_clean(&raw_lrc, src_dur.unwrap_or(duration_sec));
                if !parsed.is_empty() {
                    return Some((parsed, src_dur));
                }
            }
        }
        if app_low.contains("soda") || app_low.contains("qishui") || req.app_id.contains("汽水") {
            let t = raw_title_trim.to_string();
            let a = clean_artist.to_string();
            if let Ok(Some((raw_lrc, src_dur))) =
                tokio::task::spawn_blocking(move || lyrics_native::read_soda_local_cache(&t, &a, duration_sec)).await
            {
                let parsed = parse_lrc_clean(&raw_lrc, src_dur.unwrap_or(duration_sec));
                if !parsed.is_empty() {
                    return Some((parsed, src_dur));
                }
            }
        } else if app_low.contains("kugou") {
            let t = raw_title_trim.to_string();
            let a = clean_artist.to_string();
            if let Ok(Some((raw_lrc, src_dur))) =
                tokio::task::spawn_blocking(move || lyrics_native::read_kugou_local_cache(&t, &a, duration_sec)).await
            {
                let parsed = parse_lrc_clean(&raw_lrc, src_dur.unwrap_or(duration_sec));
                if !parsed.is_empty() {
                    return Some((parsed, src_dur));
                }
            }
        }

        // 3) Scoped disk cache: reuse positive lyrics from v3/v2/legacy, ignore polluted v2/legacy #NONE
        if !req.force {
            if let Ok(cached) = fs::read_to_string(&cache_path_v3) {
                let trimmed = cached.trim();
                if let Some(ts_str) = trimmed.strip_prefix("#NONE|") {
                    if dur_bucket > 0 {
                        if let Ok(ts) = ts_str.trim().parse::<u64>() {
                            if now_unix.saturating_sub(ts) < 86400 {
                                return Some((Vec::new(), None));
                            }
                        }
                    }
                } else if !trimmed.starts_with("#NONE") {
                    let parsed = parse_lrc_clean(&cached, duration_sec);
                    if !parsed.is_empty() {
                        return Some((parsed, None));
                    }
                }
            }
            for p in [&cache_path_v2, &legacy_path] {
                if let Ok(cached) = fs::read_to_string(p) {
                    let trimmed = cached.trim();
                    if !trimmed.starts_with("#NONE") {
                        let parsed = parse_lrc_clean(&cached, duration_sec);
                        if !parsed.is_empty() {
                            return Some((parsed, None));
                        }
                    }
                }
            }
        }

        // 4) Direct exact track_id fast-path (NCM-<id> / QQ-<mid_or_id> from SMTC Genres)
        let tid = req.track_id.trim();
        let all_clean_no_err = AtomicBool::new(true);
        if let Some(ncm_id) = tid.strip_prefix("NCM-").and_then(|s| s.parse::<i64>().ok()) {
            if let Some((raw_lrc, lines)) =
                self.fetch_netease_by_id(ncm_id, duration_sec, &all_clean_no_err).await
            {
                let _ = crate::storage::atomic_write_bytes(&cache_path_v3, raw_lrc.as_bytes());
                return Some((lines, None));
            }
        } else if let Some(qq_id) = tid
            .strip_prefix("QQ-")
            .filter(|s| !s.is_empty() && s.len() <= 64 && s.bytes().all(|b| b.is_ascii_alphanumeric()))
        {
            if let Some((raw_lrc, lines)) =
                self.fetch_qqmusic_by_track_id(qq_id, duration_sec, &all_clean_no_err).await
            {
                let _ = crate::storage::atomic_write_bytes(&cache_path_v3, raw_lrc.as_bytes());
                return Some((lines, None));
            }
        }

        // 5) Multi-keyword progressive search + 4-source concurrent race (Kugou / QQ / NetEase / LRCLIB)
        let has_cjk = contains_cjk(raw_title_trim) || contains_cjk(clean_artist);
        let keywords = build_progressive_keywords(raw_title_trim, &clean_title, clean_artist);

        let mut best_overall: Option<(f64, String, Vec<LyricLine>, Option<f64>)> = None;

        for (kw_title, kw_artist, kw_query) in &keywords {
            if self.is_lyrics_req_superseded(req_seq, &req_sig) {
                return None;
            }

            let target = LyricMatchTarget {
                raw_title: raw_title_trim,
                search_title: kw_title,
                artist: if kw_artist.is_empty() {
                    clean_artist
                } else {
                    kw_artist
                },
                album: req.album.trim(),
                allow_title_only: kw_artist.is_empty(),
                duration_sec,
                has_cjk,
            };

            let (kg_res, qq_res, ne_res, lr_res) = tokio::join!(
                self.fetch_kugou_scored(kw_query, &target, &all_clean_no_err),
                self.fetch_qqmusic_scored(kw_query, &target, &all_clean_no_err),
                self.fetch_netease_scored(kw_query, &target, &all_clean_no_err),
                self.fetch_lrclib_scored(kw_query, &target, &all_clean_no_err),
            );

            if self.is_lyrics_req_superseded(req_seq, &req_sig) {
                return None;
            }

            for cand in [kg_res, qq_res, ne_res, lr_res].into_iter().flatten() {
                let better = best_overall
                    .as_ref()
                    .map(|(sc, _, _, _)| cand.0 > *sc)
                    .unwrap_or(true);
                if better {
                    best_overall = Some(cand);
                }
            }

            if let Some((sc, _, _, _)) = &best_overall {
                if *sc >= 88.0 {
                    break;
                }
            }
        }

        if self.is_lyrics_req_superseded(req_seq, &req_sig) {
            return None;
        }

        if let Some((score, raw_lrc, lines, src_dur)) = best_overall {
            if score >= 62.0 && !lines.is_empty() {
                let _ = crate::storage::atomic_write_bytes(&cache_path_v3, raw_lrc.as_bytes());
                return Some((lines, src_dur));
            }
        }

        // Only write 24h negative cache when duration > 5s AND every online source had zero errors
        if duration_sec > 5.0 && all_clean_no_err.load(Ordering::Relaxed) {
            let _ = crate::storage::atomic_write_bytes(&cache_path_v3, format!("#NONE|{now_unix}").as_bytes());
        }

        Some((Vec::new(), None))
    }

    async fn fetch_kugou_scored(
        &self,
        query: &str,
        target: &LyricMatchTarget<'_>,
        no_err: &AtomicBool,
    ) -> Option<(f64, String, Vec<LyricLine>, Option<f64>)> {
        // mobilecdn.kugou.com often fails TLS handshake on HTTPS; HTTP matches fly-island & Lyricify
        let search_url = format!(
            "http://mobilecdn.kugou.com/api/v3/search/song?format=json&keyword={}&page=1&pagesize=20",
            urlencoding::encode(query)
        );
        let resp = match self.http.get(&search_url).send().await {
            Ok(r) if r.status().is_success() => r,
            _ => {
                no_err.store(false, Ordering::Relaxed);
                return None;
            }
        };
        let json: Value = match resp.json().await {
            Ok(j) => j,
            Err(_) => {
                no_err.store(false, Ordering::Relaxed);
                return None;
            }
        };
        if json.get("status").and_then(Value::as_i64) == Some(0)
            || json.get("errcode").and_then(Value::as_i64).is_some_and(|c| c != 0)
        {
            no_err.store(false, Ordering::Relaxed);
            return None;
        }
        let list = json
            .get("data")
            .and_then(|d| d.get("info"))
            .and_then(Value::as_array)?;

        let src_bonus = if target.has_cjk { 1.5 } else { 0.0 };
        let mut ranked: Vec<(f64, String, f64)> = Vec::new();
        for item in list {
            let hash = item
                .get("hash")
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            if hash.is_empty() {
                continue;
            }
            let sname = item
                .get("songname")
                .and_then(Value::as_str)
                .unwrap_or("");
            let artist = item
                .get("singername")
                .and_then(Value::as_str)
                .unwrap_or("");
            let album = item
                .get("album_name")
                .and_then(Value::as_str)
                .unwrap_or("");
            let dur = item
                .get("duration")
                .and_then(Value::as_f64)
                .unwrap_or(0.0);
            let sc = score_lyric_candidate(target, sname, artist, album, dur) + src_bonus;
            if sc >= 60.0 {
                ranked.push((sc, hash.to_string(), dur));
            }
        }
        ranked.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));

        for (sc, hash, dur_sec) in ranked.into_iter().take(3) {
            let dur_ms = (dur_sec * 1000.0).round() as i64;
            // Omit noisy keyword param so Kugou returns exact hash candidates
            let lsearch = format!(
                "https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&hash={}&duration={}",
                urlencoding::encode(&hash),
                dur_ms.max(0)
            );
            let Ok(lresp) = self.http.get(&lsearch).send().await else {
                no_err.store(false, Ordering::Relaxed);
                continue;
            };
            let Ok(ljson) = lresp.json::<Value>().await else {
                no_err.store(false, Ordering::Relaxed);
                continue;
            };
            if ljson.get("status").and_then(Value::as_i64) == Some(0) {
                no_err.store(false, Ordering::Relaxed);
                continue;
            }
            let Some(cand) = ljson
                .get("candidates")
                .and_then(Value::as_array)
                .and_then(|a| a.first())
            else {
                continue;
            };
            let id = cand
                .get("id")
                .and_then(|v| {
                    v.as_str()
                        .map(ToString::to_string)
                        .or_else(|| v.as_i64().map(|n| n.to_string()))
                })
                .unwrap_or_default();
            let accesskey = cand
                .get("accesskey")
                .and_then(Value::as_str)
                .unwrap_or("");
            if id.is_empty() || accesskey.is_empty() {
                continue;
            }
            let dur_opt = (dur_sec > 5.0).then_some(dur_sec);

            // Prefer Kugou native KRC (broader catalog than LRC), fallback to fmt=lrc
            let krc_url = format!(
                "https://lyrics.kugou.com/download?ver=1&client=pc&id={}&accesskey={}&fmt=krc&charset=utf8",
                urlencoding::encode(&id),
                urlencoding::encode(accesskey)
            );
            if let Ok(dresp) = self.http.get(&krc_url).send().await {
                if let Ok(djson) = dresp.json::<Value>().await {
                    if let Some(b64) = djson.get("content").and_then(Value::as_str) {
                        if let Some(raw_krc) = lyrics_native::decrypt_krc_base64(b64) {
                            if let Some((lrc, krc_dur)) = lyrics_native::parse_krc_to_lrc(&raw_krc) {
                                let lines = parse_lrc_clean(&lrc, target.duration_sec);
                                if lines.len() >= 2 {
                                    return Some((sc, lrc, lines, dur_opt.or(krc_dur)));
                                }
                            }
                        }
                    }
                }
            }

            let lrc_url = format!(
                "https://lyrics.kugou.com/download?ver=1&client=pc&id={}&accesskey={}&fmt=lrc&charset=utf8",
                urlencoding::encode(&id),
                urlencoding::encode(accesskey)
            );
            let Ok(dresp) = self.http.get(&lrc_url).send().await else {
                no_err.store(false, Ordering::Relaxed);
                continue;
            };
            let Ok(djson) = dresp.json::<Value>().await else {
                continue;
            };
            let Some(b64) = djson.get("content").and_then(Value::as_str) else {
                continue;
            };
            if let Ok(bytes) = BASE64.decode(b64.trim()) {
                let text = String::from_utf8_lossy(&bytes).to_string();
                let lines = parse_lrc_clean(&text, target.duration_sec);
                if lines.len() >= 2 {
                    return Some((sc, text, lines, dur_opt));
                }
            }
        }
        None
    }

    async fn fetch_qqmusic_by_mid(
        &self,
        mid: &str,
        target_dur_sec: f64,
        no_err: &AtomicBool,
    ) -> Option<(String, Vec<LyricLine>)> {
        let lurl = format!(
            "https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?songmid={}&format=json&nobase64=1",
            urlencoding::encode(mid)
        );
        let Ok(lresp) = self
            .http
            .get(&lurl)
            .header("Referer", "https://y.qq.com/")
            .send()
            .await
        else {
            no_err.store(false, Ordering::Relaxed);
            return None;
        };
        let Ok(raw_body) = lresp.text().await else {
            return None;
        };
        let trimmed = raw_body
            .trim()
            .trim_start_matches("MusicJsonCallback(")
            .trim_end_matches(')');
        let Ok(ljson) = serde_json::from_str::<Value>(trimmed) else {
            return None;
        };
        if let Some(code) = ljson.get("code").and_then(Value::as_i64) {
            if code != 0 && code != -1901 {
                no_err.store(false, Ordering::Relaxed);
                return None;
            }
        }
        let lfield = ljson.get("lyric").and_then(Value::as_str)?;
        let decoded = if lfield.trim_start().starts_with('[') {
            lfield.to_string()
        } else {
            BASE64
                .decode(lfield.trim())
                .ok()
                .map(|b| String::from_utf8_lossy(&b).to_string())
                .unwrap_or_else(|| lfield.to_string())
        };
        let lines = parse_lrc_clean(&decoded, target_dur_sec);
        (lines.len() >= 2).then_some((decoded, lines))
    }

    async fn fetch_qqmusic_by_track_id(
        &self,
        qq_id: &str,
        target_dur_sec: f64,
        no_err: &AtomicBool,
    ) -> Option<(String, Vec<LyricLine>)> {
        let mid = if qq_id.bytes().all(|b| b.is_ascii_digit()) {
            let song_id = qq_id.parse::<u64>().ok()?;
            let data = serde_json::json!({
                "comm": { "ct": 24, "cv": 0, "format": "json" },
                "req": {
                    "module": "music.pf_song_detail_svr",
                    "method": "get_song_detail_yqq",
                    "param": { "song_id": song_id }
                }
            });
            let url = format!(
                "https://u.y.qq.com/cgi-bin/musicu.fcg?data={}",
                urlencoding::encode(&data.to_string())
            );
            let resp = self
                .http
                .get(&url)
                .header("Referer", "https://y.qq.com/")
                .send()
                .await
                .ok()?;
            let json: Value = resp.json().await.ok()?;
            json.pointer("/req/data/track_info/mid")
                .and_then(Value::as_str)?
                .to_string()
        } else {
            qq_id.to_string()
        };
        self.fetch_qqmusic_by_mid(&mid, target_dur_sec, no_err).await
    }

    async fn fetch_qqmusic_scored(
        &self,
        query: &str,
        target: &LyricMatchTarget<'_>,
        no_err: &AtomicBool,
    ) -> Option<(f64, String, Vec<LyricLine>, Option<f64>)> {
        let mut list_opt: Option<Vec<Value>> = None;

        // 1) Primary: client_search_cp (lightweight & reliable)
        let cp_url = format!(
            "https://c.y.qq.com/soso/fcgi-bin/client_search_cp?w={}&format=json&p=1&n=15",
            urlencoding::encode(query)
        );
        if let Ok(r) = self
            .http
            .get(&cp_url)
            .header("Referer", "https://y.qq.com/")
            .send()
            .await
        {
            if r.status().is_success() {
                if let Ok(j) = r.json::<Value>().await {
                    if j.get("code").and_then(Value::as_i64) == Some(0) {
                        if let Some(arr) = j
                            .pointer("/data/song/list")
                            .and_then(Value::as_array)
                            .filter(|a| !a.is_empty())
                        {
                            list_opt = Some(arr.clone());
                        }
                    } else {
                        no_err.store(false, Ordering::Relaxed);
                    }
                }
            } else {
                no_err.store(false, Ordering::Relaxed);
            }
        } else {
            no_err.store(false, Ordering::Relaxed);
        }

        // 2) Fallback: musicu.fcg WITH required "comm" header
        if list_opt.is_none() {
            let body = serde_json::json!({
                "comm": { "ct": 24, "cv": 0, "format": "json" },
                "req": {
                    "module": "music.search.SearchCgiService",
                    "method": "DoSearchForQQMusicDesktop",
                    "param": {
                        "query": query,
                        "page_num": 1,
                        "num_per_page": 15,
                        "search_type": 0
                    }
                }
            });
            match self
                .http
                .post("https://u.y.qq.com/cgi-bin/musicu.fcg")
                .header("Referer", "https://y.qq.com/")
                .header("Origin", "https://y.qq.com")
                .json(&body)
                .send()
                .await
            {
                Ok(r) if r.status().is_success() => {
                    if let Ok(j) = r.json::<Value>().await {
                        if j.get("code").and_then(Value::as_i64) == Some(0) {
                            if let Some(arr) = j
                                .pointer("/req/data/body/song/list")
                                .and_then(Value::as_array)
                            {
                                list_opt = Some(arr.clone());
                            }
                        } else {
                            no_err.store(false, Ordering::Relaxed);
                        }
                    }
                }
                _ => {
                    no_err.store(false, Ordering::Relaxed);
                }
            }
        }

        let list = list_opt?;
        let src_bonus = if target.has_cjk { 0.8 } else { 0.3 };
        let mut ranked: Vec<(f64, String, f64)> = Vec::new();
        for item in &list {
            let mid = item
                .get("mid")
                .or_else(|| item.get("songmid"))
                .and_then(Value::as_str)
                .unwrap_or("")
                .trim();
            if mid.is_empty() || !mid.bytes().all(|b| b.is_ascii_alphanumeric()) {
                continue;
            }
            let sname = item
                .get("name")
                .or_else(|| item.get("songname"))
                .or_else(|| item.get("title"))
                .and_then(Value::as_str)
                .unwrap_or("");
            let artist = item
                .get("singer")
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|s| s.get("name").and_then(Value::as_str))
                        .collect::<Vec<_>>()
                        .join("/")
                })
                .unwrap_or_default();
            let album = item
                .get("albumname")
                .or_else(|| item.pointer("/album/name"))
                .and_then(Value::as_str)
                .unwrap_or("");
            let dur = item
                .get("interval")
                .and_then(Value::as_f64)
                .unwrap_or(0.0);
            let sc = score_lyric_candidate(target, sname, &artist, album, dur) + src_bonus;
            if sc >= 60.0 {
                ranked.push((sc, mid.to_string(), dur));
            }
        }
        ranked.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));

        for (sc, mid, dur_sec) in ranked.into_iter().take(3) {
            if let Some((decoded, lines)) =
                self.fetch_qqmusic_by_mid(&mid, target.duration_sec, no_err).await
            {
                return Some((sc, decoded, lines, (dur_sec > 5.0).then_some(dur_sec)));
            }
        }
        None
    }

    async fn fetch_netease_by_id(
        &self,
        song_id: i64,
        target_dur_sec: f64,
        no_err: &AtomicBool,
    ) -> Option<(String, Vec<LyricLine>)> {
        let urls = [
            format!("https://music.163.com/api/song/lyric/v1?id={song_id}&lv=-1&kv=-1&tv=-1&yv=-1&ytv=-1&yrv=-1&cp=false"),
            format!("https://music.163.com/api/song/lyric?id={song_id}&lv=-1&kv=-1&tv=-1"),
        ];
        for lyric_url in &urls {
            let Ok(lresp) = self
                .http
                .get(lyric_url)
                .header("Referer", "https://music.163.com/")
                .send()
                .await
            else {
                no_err.store(false, Ordering::Relaxed);
                continue;
            };
            let Ok(ljson) = lresp.json::<Value>().await else {
                continue;
            };
            if ljson.get("code").and_then(Value::as_i64).is_some_and(|c| c != 200) {
                no_err.store(false, Ordering::Relaxed);
                continue;
            }
            if let Some(lrc) = ljson
                .get("lrc")
                .and_then(|l| l.get("lyric"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                let lines = parse_lrc_clean(lrc, target_dur_sec);
                if lines.len() >= 2 {
                    return Some((lrc.to_string(), lines));
                }
            }
            if let Some(yrc) = ljson
                .get("yrc")
                .and_then(|l| l.get("lyric"))
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                if let Some(lrc) = lyrics_native::parse_yrc_to_lrc(yrc) {
                    let lines = parse_lrc_clean(&lrc, target_dur_sec);
                    if lines.len() >= 2 {
                        return Some((lrc, lines));
                    }
                }
            }
        }
        None
    }

    async fn fetch_netease_scored(
        &self,
        query: &str,
        target: &LyricMatchTarget<'_>,
        no_err: &AtomicBool,
    ) -> Option<(f64, String, Vec<LyricLine>, Option<f64>)> {
        let urls = [
            format!(
                "http://music.163.com/api/search/get/web?s={}&type=1&offset=0&limit=20",
                urlencoding::encode(query)
            ),
            format!(
                "https://music.163.com/api/cloudsearch/pc?s={}&type=1&offset=0&limit=20",
                urlencoding::encode(query)
            ),
        ];

        let mut songs_opt: Option<Vec<Value>> = None;
        for u in &urls {
            match self
                .http
                .get(u)
                .header("Referer", "https://music.163.com/")
                .send()
                .await
            {
                Ok(r) if r.status().is_success() => {
                    if let Ok(j) = r.json::<Value>().await {
                        if j.get("code").and_then(Value::as_i64) != Some(200) {
                            // Anti-bot (-460 / 406) must mark error so we never pollute negative cache
                            no_err.store(false, Ordering::Relaxed);
                            continue;
                        }
                        if let Some(arr) = j
                            .get("result")
                            .and_then(|res| res.get("songs"))
                            .and_then(Value::as_array)
                            .filter(|a| !a.is_empty())
                        {
                            songs_opt = Some(arr.clone());
                            break;
                        }
                    } else {
                        no_err.store(false, Ordering::Relaxed);
                    }
                }
                _ => {
                    no_err.store(false, Ordering::Relaxed);
                }
            }
        }
        let songs = songs_opt?;

        let src_bonus = if target.has_cjk { 1.1 } else { 0.9 };
        let mut ranked: Vec<(f64, i64, f64)> = Vec::new();
        for s in &songs {
            let Some(id) = s.get("id").and_then(Value::as_i64) else {
                continue;
            };
            let sname = s.get("name").and_then(Value::as_str).unwrap_or("");
            let artist = s
                .get("ar")
                .or_else(|| s.get("artists"))
                .and_then(Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|a| a.get("name").and_then(Value::as_str))
                        .collect::<Vec<_>>()
                        .join("/")
                })
                .unwrap_or_default();
            let album = s
                .pointer("/al/name")
                .or_else(|| s.pointer("/album/name"))
                .and_then(Value::as_str)
                .unwrap_or("");
            let dur_sec = s
                .get("dt")
                .or_else(|| s.get("duration"))
                .and_then(Value::as_f64)
                .unwrap_or(0.0)
                / 1000.0;
            let sc = score_lyric_candidate(target, sname, &artist, album, dur_sec) + src_bonus;
            if sc >= 60.0 {
                ranked.push((sc, id, dur_sec));
            }
        }
        ranked.sort_by(|a, b| b.0.partial_cmp(&a.0).unwrap_or(std::cmp::Ordering::Equal));

        for (sc, song_id, dur_sec) in ranked.into_iter().take(3) {
            if let Some((lrc, lines)) =
                self.fetch_netease_by_id(song_id, target.duration_sec, no_err).await
            {
                return Some((sc, lrc, lines, (dur_sec > 5.0).then_some(dur_sec)));
            }
        }
        None
    }

    async fn fetch_lrclib_scored(
        &self,
        query: &str,
        target: &LyricMatchTarget<'_>,
        no_err: &AtomicBool,
    ) -> Option<(f64, String, Vec<LyricLine>, Option<f64>)> {
        let src_bonus = if target.has_cjk { 0.0 } else { 1.5 };

        // 1) Fast exact endpoint when artist + duration are known
        if !target.allow_title_only && !target.artist.is_empty() && target.duration_sec > 5.0 {
            let exact_url = format!(
                "https://lrclib.net/api/get?track_name={}&artist_name={}&duration={}",
                urlencoding::encode(target.search_title),
                urlencoding::encode(target.artist),
                target.duration_sec.round() as i64
            );
            if let Ok(r) = self.http.get(&exact_url).send().await {
                if r.status().is_success() {
                    if let Ok(item) = r.json::<Value>().await {
                        if let Some(synced) = item
                            .get("syncedLyrics")
                            .and_then(Value::as_str)
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                        {
                            let sname = item
                                .get("trackName")
                                .or_else(|| item.get("name"))
                                .and_then(Value::as_str)
                                .unwrap_or(target.search_title);
                            let artist = item
                                .get("artistName")
                                .and_then(Value::as_str)
                                .unwrap_or(target.artist);
                            let album = item
                                .get("albumName")
                                .and_then(Value::as_str)
                                .unwrap_or("");
                            let dur = item
                                .get("duration")
                                .and_then(Value::as_f64)
                                .unwrap_or(target.duration_sec);
                            let sc = score_lyric_candidate(target, sname, artist, album, dur) + src_bonus;
                            if sc >= 62.0 {
                                let lines = parse_lrc_clean(synced, target.duration_sec);
                                if lines.len() >= 2 {
                                    return Some((sc, synced.to_string(), lines, (dur > 5.0).then_some(dur)));
                                }
                            }
                        }
                    }
                }
            }
        }

        // 2) Search endpoint
        let url = format!(
            "https://lrclib.net/api/search?q={}",
            urlencoding::encode(query)
        );
        let resp = match self.http.get(&url).send().await {
            Ok(r) if r.status().is_success() => r,
            _ => {
                no_err.store(false, Ordering::Relaxed);
                return None;
            }
        };
        let arr: Vec<Value> = match resp.json().await {
            Ok(a) => a,
            Err(_) => {
                no_err.store(false, Ordering::Relaxed);
                return None;
            }
        };

        let mut best: Option<(f64, String, Vec<LyricLine>, Option<f64>)> = None;
        for item in arr.into_iter().take(12) {
            let Some(synced) = item
                .get("syncedLyrics")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty())
            else {
                continue;
            };
            let sname = item
                .get("trackName")
                .or_else(|| item.get("name"))
                .and_then(Value::as_str)
                .unwrap_or("");
            let artist = item
                .get("artistName")
                .and_then(Value::as_str)
                .unwrap_or("");
            let album = item
                .get("albumName")
                .and_then(Value::as_str)
                .unwrap_or("");
            let dur = item.get("duration").and_then(Value::as_f64).unwrap_or(0.0);
            let sc = score_lyric_candidate(target, sname, artist, album, dur) + src_bonus;
            if sc < 60.0 {
                continue;
            }
            if best.as_ref().map(|(b, _, _, _)| sc > *b).unwrap_or(true) {
                let lines = parse_lrc_clean(synced, target.duration_sec);
                if lines.len() >= 2 {
                    best = Some((sc, synced.to_string(), lines, (dur > 5.0).then_some(dur)));
                }
            }
        }
        best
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

        let key = format!("ics_{}.ics", short_hash(trimmed));
        let read_cache = || storage.read_scoped_cache(true, "plugin.calendar", &key);

        if !force {
            if let Some(cached) = read_cache() {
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
                    let _ = storage.write_scoped_cache(true, "plugin.calendar", &key, &text);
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
                if let Some(cached) = read_cache() {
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

    pub fn get_effective_photo_slots(&self) -> Vec<String> {
        let explicit = self.referenced_photos.lock().clone().unwrap_or_default();
        let has_any_valid_explicit = explicit
            .iter()
            .any(|p| !p.trim().is_empty() && Path::new(p).is_file());
        if has_any_valid_explicit {
            explicit
        } else {
            scan_default_pictures_folder()
        }
    }

    pub fn list_local_photo_urls(&self, cache_dir: &Path) -> (Vec<String>, Vec<String>) {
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
        *self.photo_previews.lock() = out_files.iter().cloned().zip(urls.iter().cloned()).collect();
        (urls, out_files)
    }

    pub fn photo_preview_urls(&self, files: &[serde_json::Value]) -> Vec<String> {
        let previews = self.photo_previews.lock();
        files.iter().map(|file| {
            previews.iter().find(|(path, _)| file.as_str() == Some(path.as_str()))
                .map(|(_, url)| url.clone()).unwrap_or_default()
        }).collect()
    }
}

pub fn pick_quick_link_dialog(lang: &str) -> Option<PickedAppShortcut> {
    let (title, app_filter, all_filter, default_name) = crate::i18n::quick_link_dialog_texts(lang);
    let picked = rfd::FileDialog::new()
        .set_title(title)
        .add_filter(app_filter, &["exe", "lnk", "url"])
        .add_filter(all_filter, &["*"])
        .pick_file()?;

    let full_path = picked.to_string_lossy().to_string();
    let name = picked
        .file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| default_name.to_string());
    let icon_data_url = extract_file_icon_png_data_url(&picked);

    Some(PickedAppShortcut {
        name,
        target: full_path,
        icon_data_url,
    })
}

pub fn pick_photo_files_dialog(single: bool, lang: &str) -> Vec<String> {
    let (title, img_filter) = crate::i18n::photo_files_dialog_texts(lang);
    let dlg = rfd::FileDialog::new()
        .set_title(title)
        .add_filter(img_filter, &["jpg", "jpeg", "png", "webp", "bmp"]);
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

pub fn builtin_self_app_icon_data_url() -> Option<String> {
    static SELF_ICON: OnceLock<Option<String>> = OnceLock::new();
    SELF_ICON
        .get_or_init(|| {
            const MINUS_ONE_ICO: &[u8] = include_bytes!("../../icons/MinusOne.ico");
            if let Ok(img) = image::load_from_memory_with_format(MINUS_ONE_ICO, ImageFormat::Ico) {
                let resized = if img.width() > 64 || img.height() > 64 {
                    img.resize(64, 64, FilterType::Lanczos3)
                } else {
                    img
                };
                let mut buf = Cursor::new(Vec::new());
                if resized.write_to(&mut buf, ImageFormat::Png).is_ok() {
                    return Some(format!(
                        "data:image/png;base64,{}",
                        BASE64.encode(buf.into_inner())
                    ));
                }
            }
            std::env::current_exe()
                .ok()
                .and_then(|p| extract_file_icon_png_data_url(&p))
        })
        .clone()
}

pub unsafe fn hbitmap_to_png_data_url(hbm_color: HBITMAP) -> Option<String> {
    if hbm_color.is_invalid() {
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
        return None;
    }

    let w = bm.bmWidth;
    let h = bm.bmHeight;
    let dc = CreateCompatibleDC(HDC::default());
    if dc.is_invalid() {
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

pub unsafe fn hicon_to_png_data_url(hicon: HICON) -> Option<String> {
    let mut ii = ICONINFO::default();
    if GetIconInfo(hicon, &mut ii).is_err() {
        return None;
    }
    let hbm_color = ii.hbmColor;
    let hbm_mask = ii.hbmMask;
    let res = hbitmap_to_png_data_url(hbm_color);
    if !hbm_color.is_invalid() {
        let _ = DeleteObject(hbm_color);
    }
    if !hbm_mask.is_invalid() {
        let _ = DeleteObject(hbm_mask);
    }
    res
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
    fs::create_dir_all(cache_dir).ok()?;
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

pub(super) fn request_fresh_smtc_manager() -> Option<GlobalSystemMediaTransportControlsSessionManager> {
    let op = GlobalSystemMediaTransportControlsSessionManager::RequestAsync().ok()?;
    op.get().ok()
}

pub(super) fn is_session_playing(sess: &GlobalSystemMediaTransportControlsSession) -> bool {
    sess.GetPlaybackInfo()
        .and_then(|p| p.PlaybackStatus())
        .map(|st| st == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
        .unwrap_or(false)
}

fn collect_media_snapshot_mta(
    watcher: &mut SmtcEventWatcher,
    tl_tracker: &mut SmtcTimelineTracker,
    smtc_tx: &Sender<SmtcCmd>,
    preferred_session_id: &Mutex<Option<String>>,
    last_session_id: &Mutex<Option<String>>,
    cover_cache: &Mutex<HashMap<String, Option<String>>>,
) -> MediaSnapshot {
    let Some(mut mgr) = watcher.ensure_manager(smtc_tx) else {
        return MediaSnapshot::default();
    };
    // 订阅保留在长寿命管理器上，快照重新获取，避免沿用控制前的播放状态。
    if let Some(fresh) = request_fresh_smtc_manager() {
        mgr = fresh;
    }
    let sessions_vec = match mgr.GetSessions() {
        Ok(v) => v,
        Err(_) => {
            watcher.mgr = None;
            let Some(fresh) = watcher.ensure_manager(smtc_tx) else {
                return MediaSnapshot::default();
            };
            mgr = fresh;
            let Ok(v) = mgr.GetSessions() else {
                return MediaSnapshot::default();
            };
            v
        }
    };
    let count = sessions_vec.Size().unwrap_or(0);
    let mut all: Vec<GlobalSystemMediaTransportControlsSession> = Vec::new();
    for i in 0..count {
        if let Ok(s) = sessions_vec.GetAt(i) {
            all.push(s);
        }
    }
    watcher.sync_subscriptions(&all, smtc_tx);

    let mut previous = std::mem::take(&mut watcher.targets);
    if all.is_empty() {
        *last_session_id.lock() = None;
        *preferred_session_id.lock() = None;
        *tl_tracker = SmtcTimelineTracker::default();
        return MediaSnapshot::default();
    }

    let mut session_items = Vec::new();
    let mut properties = Vec::new();
    for sess in &all {
        let app = sess.SourceAppUserModelId().map(|h| h.to_string_lossy()).unwrap_or_default();
        let props = read_session_props(sess);
        // 部分播放器刷新后会给同一会话返回不同的 COM 对象。
        let matched = previous.iter().position(|old| old.session == *sess)
            .or_else(|| previous.iter().position(|old| old.app == app && old.title == props.0))
            .or_else(|| {
                if all.len() == 1 && previous.len() == 1 && previous[0].app == app {
                    Some(0)
                } else {
                    None
                }
            });
        let id = if let Some(index) = matched {
            previous.swap_remove(index).id
        } else {
            watcher.next_id += 1;
            format!("smtc-{}", watcher.next_id)
        };
        watcher.targets.push(MediaTarget {
            id: id.clone(), app: app.clone(), title: props.0.clone(), session: sess.clone(),
        });
        session_items.push(MediaSessionItem {
            session_id: id,
            app_name: friendly_player_name(&app),
            app_id: app,
            title: if props.0.is_empty() { "未知曲目".to_string() } else { props.0.clone() },
            artist: props.1.clone(),
            is_playing: is_session_playing(sess),
            is_selected: false,
        });
        properties.push(props);
    }
    let current = mgr.GetCurrentSession().ok().and_then(|cur| {
        all.iter().position(|s| s == &cur).or_else(|| {
            let id = cur.SourceAppUserModelId().ok()?.to_string_lossy();
            let mut matches = session_items.iter().enumerate().filter(|(_, s)| s.app_id == id);
            let (first, _) = matches.next()?;
            if matches.next().is_none() {
                return Some(first);
            }
            let title = read_session_props(&cur).0;
            session_items.iter().position(|s| s.app_id == id && s.title == title)
        })
    });
    let mut pref = preferred_session_id.lock();
    let pinned = pref.as_ref().and_then(|id| session_items.iter()
        .position(|s| &s.session_id == id || s.app_id.eq_ignore_ascii_case(id)));
    if pinned.is_none() {
        *pref = None;
    }
    drop(pref);
    let last = last_session_id.lock().clone();
    let index = pinned
        .or_else(|| current.filter(|&i| session_items[i].is_playing))
        .or_else(|| session_items.iter().position(|s| s.is_playing))
        .or_else(|| session_items.iter().position(|s| Some(&s.session_id) == last.as_ref()))
        .or(current)
        .unwrap_or(0);
    session_items[index].is_selected = true;
    let session_id = session_items[index].session_id.clone();
    *last_session_id.lock() = Some(session_id.clone());
    let active = &all[index];
    let active_id = session_items[index].app_id.clone();
    let is_playing = session_items[index].is_playing;
    let playback_rate = active.GetPlaybackInfo().ok()
        .and_then(|p| p.PlaybackRate().ok())
        .and_then(|r| r.Value().ok())
        .filter(|r| r.is_finite() && *r > 0.1 && *r <= 4.0)
        .unwrap_or(1.0);

    let (raw_title, raw_artist, album, track_id) = properties.swap_remove(index);
    let title = if raw_title.trim().is_empty() {
        "正在播放".to_string()
    } else {
        raw_title.trim().to_string()
    };
    let artist = clean_smtc_artist(raw_artist.trim(), album.trim());

    let track_key = format!("{session_id}|{title}|{artist}");
    let (pos_sec, dur_sec) =
        read_timeline(active, is_playing, playback_rate, &track_key, tl_tracker);
    let ratio = if dur_sec > 0.1 {
        (pos_sec / dur_sec).clamp(0.0, 1.0)
    } else {
        0.0
    };

    let cache_key = format!("{active_id}|{title}|{artist}");
    let cover_data_url = {
        let existing = cover_cache.lock().get(&cache_key).cloned().flatten();
        if existing.is_some() {
            existing
        } else {
            let loaded = read_session_cover_data_url(active);
            if loaded.is_some() {
                let mut guard = cover_cache.lock();
                if guard.len() > 24 {
                    guard.clear();
                }
                guard.insert(cache_key, loaded.clone());
            }
            loaded
        }
    };

    MediaSnapshot {
        session_id,
        playback_rate,
        sample_seq: 0,
        has_session: true,
        app_id: active_id.clone(),
        app_name: friendly_player_name(&active_id),
        title,
        artist,
        album,
        track_id,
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

fn send_media_virtual_key(vk: VIRTUAL_KEY) {
    unsafe {
        let down = INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: 0,
                    dwFlags: KEYEVENTF_EXTENDEDKEY,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        let up = INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: 0,
                    dwFlags: KEYEVENTF_EXTENDEDKEY | KEYEVENTF_KEYUP,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        let _ = SendInput(&[down, up], std::mem::size_of::<INPUT>() as i32);
    }
}

fn control_media_mta(
    targets: &[MediaTarget],
    preferred_session_id: &Mutex<Option<String>>,
    last_session_id: &Mutex<Option<String>>,
    action: &str,
    app_id: Option<&str>,
    seek_sec: Option<f64>,
) {
    let target_id = app_id.filter(|id| !id.is_empty()).map(str::to_owned)
        .or_else(|| preferred_session_id.lock().clone())
        .or_else(|| last_session_id.lock().clone());
    let target = target_id.as_ref().and_then(|id| targets.iter()
        .find(|t| &t.id == id || t.app.eq_ignore_ascii_case(id)));
    let Some(target) = target else {
        // 会话已消失时不把定向命令发给其他播放器。
        if target_id.is_none() {
            match action {
                "playPause" | "toggle" | "play" | "pause" => send_media_virtual_key(VK_MEDIA_PLAY_PAUSE),
                "next" => send_media_virtual_key(VK_MEDIA_NEXT_TRACK),
                "prev" => send_media_virtual_key(VK_MEDIA_PREV_TRACK),
                _ => {}
            }
        }
        return;
    };
    let sess = target.session.clone();
    match action {
        "playPause" | "toggle" | "play" | "pause" => {
            let playing = is_session_playing(&sess);
            let want_play = match action {
                "play" => true,
                "pause" => false,
                _ => !playing,
            };
            let controls = sess.GetPlaybackInfo().and_then(|pb| pb.Controls()).ok();
            let direct = controls.as_ref().and_then(|c| {
                if want_play { c.IsPlayEnabled().ok() } else { c.IsPauseEnabled().ok() }
            });
            let toggle = controls.as_ref().and_then(|c| c.IsPlayPauseToggleEnabled().ok());
            // 先用明确的目标状态。只有无法创建请求时才回退，已发出的请求绝不再反转。
            let mut request = if direct != Some(false) {
                if want_play { sess.TryPlayAsync().ok() } else { sess.TryPauseAsync().ok() }
            } else {
                None
            };
            if request.is_none() && playing != want_play && toggle != Some(false) {
                request = sess.TryTogglePlayPauseAsync().ok();
            }
            if let Some(op) = request {
                if !op.get().unwrap_or(false) {
                    crate::log::warn("播放器未确认播放或暂停请求");
                }
            } else if targets.len() == 1 && playing != want_play {
                send_media_virtual_key(VK_MEDIA_PLAY_PAUSE);
            }
        }
        "next" => {
            let (old_title, _, _, _) = read_session_props(&sess);
            let can_next = sess
                .GetPlaybackInfo()
                .ok()
                .and_then(|p| p.Controls().ok())
                .and_then(|c| c.IsNextEnabled().ok())
                .unwrap_or(true);
            let mut handled = false;
            if can_next {
                if let Ok(op) = sess.TrySkipNextAsync() {
                    handled = op.get().unwrap_or(false);
                }
            }
            if !handled {
                send_media_virtual_key(VK_MEDIA_NEXT_TRACK);
            }
            for _ in 0..11 {
                std::thread::sleep(Duration::from_millis(50));
                let (new_title, _, _, _) = read_session_props(&sess);
                if !new_title.is_empty() && new_title != old_title {
                    break;
                }
            }
        }
        "prev" => {
            let (old_title, _, _, _) = read_session_props(&sess);
            let can_prev = sess
                .GetPlaybackInfo()
                .ok()
                .and_then(|p| p.Controls().ok())
                .and_then(|c| c.IsPreviousEnabled().ok())
                .unwrap_or(true);
            let mut handled = false;
            if can_prev {
                if let Ok(op) = sess.TrySkipPreviousAsync() {
                    handled = op.get().unwrap_or(false);
                }
            }
            if !handled {
                send_media_virtual_key(VK_MEDIA_PREV_TRACK);
            }
            for _ in 0..11 {
                std::thread::sleep(Duration::from_millis(50));
                let (new_title, _, _, _) = read_session_props(&sess);
                if !new_title.is_empty() && new_title != old_title {
                    break;
                }
            }
        }
        "seek" => {
            if let Some(sec) = seek_sec {
                let start_ticks = sess
                    .GetTimelineProperties()
                    .ok()
                    .and_then(|tl| tl.StartTime().ok())
                    .map(|t| t.Duration)
                    .unwrap_or(0);
                let ticks = start_ticks + (sec.max(0.0) * 10_000_000.0).round() as i64;
                if let Ok(op) = sess.TryChangePlaybackPositionAsync(ticks) {
                    let _ = op.get();
                }
                std::thread::sleep(Duration::from_millis(60));
            }
        }
        _ => {}
    }
}

fn read_session_props(
    sess: &GlobalSystemMediaTransportControlsSession,
) -> (String, String, String, Option<String>) {
    let Ok(op) = sess.TryGetMediaPropertiesAsync() else {
        return (String::new(), String::new(), String::new(), None);
    };
    let Ok(props) = op.get() else {
        return (String::new(), String::new(), String::new(), None);
    };
    let title = props.Title().map(|h| h.to_string_lossy()).unwrap_or_default();
    let artist = props.Artist().map(|h| h.to_string_lossy()).unwrap_or_default();
    let album = props
        .AlbumTitle()
        .map(|h| h.to_string_lossy())
        .unwrap_or_default();
    let mut track_id = None;
    if let Ok(genres) = props.Genres() {
        let n = genres.Size().unwrap_or(0);
        for i in 0..n {
            if let Ok(g) = genres.GetAt(i) {
                let s = g.to_string_lossy();
                let t = s.trim();
                if t.starts_with("NCM-") || t.starts_with("QQ-") {
                    track_id = Some(t.to_string());
                    break;
                }
            }
        }
    }
    (title, artist, album, track_id)
}

fn clean_smtc_artist(raw_artist: &str, album: &str) -> String {
    // Strip Apple Music / player "Artist — Album" concatenation
    for sep in [" — ", " – ", " - "] {
        if let Some((left, right)) = raw_artist.split_once(sep) {
            let l = left.trim();
            let r = right.trim();
            if !l.is_empty() && (!album.is_empty() && r.eq_ignore_ascii_case(album)) {
                return l.to_string();
            }
        }
    }
    raw_artist.to_string()
}

fn read_timeline(
    sess: &GlobalSystemMediaTransportControlsSession,
    is_playing: bool,
    playback_rate: f64,
    track_key: &str,
    tracker: &mut SmtcTimelineTracker,
) -> (f64, f64) {
    let now = Instant::now();
    let sample = sess.GetTimelineProperties().ok().and_then(|tl| {
        let start = tl.StartTime().ok()?.Duration;
        let position = tl.Position().ok()?.Duration;
        let end = tl.EndTime().ok()?.Duration;
        Some((
            position.saturating_sub(start).max(0) as f64 / 10_000_000.0,
            end.saturating_sub(start).max(0) as f64 / 10_000_000.0,
            tl.LastUpdatedTime().map(|t| t.UniversalTime).unwrap_or(0),
        ))
    });
    tracker.update(track_key, sample, is_playing, playback_rate, now)
}

impl SmtcTimelineTracker {
    fn update(
        &mut self, track: &str, sample: Option<(f64, f64, i64)>,
        playing: bool, rate: f64, now: Instant,
    ) -> (f64, f64) {
        let changed = self.track_key != track;
        if changed {
            *self = Self { track_key: track.to_owned(), raw_sec: -1.0, ..Self::default() };
        }
        // 按单调时钟推进上次锚点，不把暂停时间计入播放进度。
        let elapsed = self.sampled_at.map(|t| now.duration_since(t).as_secs_f64()).unwrap_or(0.0);
        self.position += elapsed * self.rate;
        if let Some((raw, duration, updated)) = sample {
            let stale = updated > 0 && updated < self.updated;
            let missing = duration == 0.0 && raw == 0.0 && self.duration > 0.0;
            if !stale && !missing {
                if duration > 0.0 {
                    self.duration = duration;
                }
                // 进度未变代表播放器重复上报同一位置。只在新位置到达时重新校准。
                if raw != self.raw_sec {
                    let mut pos = raw;
                    if self.raw_sec < 0.0 && playing && updated > 0 {
                        let age = (Utc::now().timestamp_millis() - (updated - 116_444_736_000_000_000) / 10_000) as f64 / 1000.0;
                        if (0.0..=5.0).contains(&age) {
                            pos += age * rate;
                        }
                    }
                    if self.raw_sec < 0.0 || !playing || raw < self.raw_sec || (pos - self.position).abs() > 1.5 {
                        self.position = pos;
                    }
                    self.raw_sec = raw;
                }
                self.updated = updated;
            }
        }
        self.rate = if playing { rate } else { 0.0 };
        self.sampled_at = Some(now);
        if self.duration > 0.0 {
            self.position = self.position.min(self.duration);
        }
        (self.position, self.duration)
    }
}

#[cfg(test)]
mod timeline_tests {
    use super::*;

    #[test]
    fn thumbnail_creates_missing_cache() {
        let dir = std::env::temp_dir().join(format!("m1-photo-{}", chrono::Utc::now().timestamp_micros()));
        fs::create_dir(&dir).unwrap();
        let source = dir.join("test.png");
        image::RgbaImage::new(8, 8).save(&source).unwrap();
        let cache = dir.join("cache");
        let name = ensure_photo_thumbnail(&source, &cache).unwrap();
        assert!(cache.join(name).is_file());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    #[ignore = "需要桌面上有正在运行的系统媒体会话，仅手动检查"]
    fn desktop_media_samples() {
        let service = NativeDataService::new();
        let mut last: Option<MediaSnapshot> = None;
        for _ in 0..4 {
            let snap = service.get_media_snapshot();
            assert!(snap.has_session);
            assert_eq!(snap.sessions.iter().filter(|s| s.is_selected).count(), 1);
            let delta = last.as_ref().map(|s| snap.position_sec - s.position_sec).unwrap_or(0.0);
            println!("seq={} playing={} delta={delta:.2}", snap.sample_seq, snap.is_playing);
            if let Some(prev) = last {
                assert!(snap.sample_seq > prev.sample_seq);
            }
            last = Some(snap);
            std::thread::sleep(Duration::from_millis(600));
        }
    }

    #[test]
    fn repeated_sample_and_pause_do_not_rewind() {
        let mut tracker = SmtcTimelineTracker::default();
        let t = Instant::now();
        let raw = Some((30.0, 120.0, 0));
        for (sec, playing, expected) in [(0, true, 30.), (2, true, 32.), (3, false, 33.),
            (12, false, 33.), (13, true, 33.), (15, true, 35.)] {
            let pos = tracker.update("a", raw, playing, 1.0, t + Duration::from_secs(sec));
            assert_eq!(pos, (expected, 120.0));
        }
    }

    #[test]
    fn seek_stale_sample_and_track_change() {
        let mut tr = SmtcTimelineTracker::default();
        let t = Instant::now();
        let mut sample = |sec, track, pos, stamp| {
            tr.update(track, Some((pos, 100., stamp)), true, 2., t + Duration::from_secs(sec)).0
        };
        assert_eq!(sample(0, "a", 60., 100), 60.);
        assert_eq!(sample(1, "a", 10., 200), 10.);
        assert_eq!(sample(2, "a", 60., 100), 12.);
        assert_eq!(sample(3, "b", 0., 50), 0.);
        assert_eq!(sample(4, "b", 0., 50), 2.);
    }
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

pub(super) fn friendly_player_name(app_id: &str) -> String {
    let low = app_id.to_ascii_lowercase();
    let mapped = if low.contains("qqmusic") {
        "QQ 音乐"
    } else if low.contains("cloudmusic") || low.contains("netease") {
        "网易云音乐"
    } else if low.contains("soda") || low.contains("qishui") || app_id.contains("汽水") {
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

struct LyricMatchTarget<'a> {
    raw_title: &'a str,
    search_title: &'a str,
    artist: &'a str,
    album: &'a str,
    allow_title_only: bool,
    duration_sec: f64,
    has_cjk: bool,
}

fn contains_cjk(s: &str) -> bool {
    s.chars().any(|c| {
        let u = c as u32;
        (0x4E00..=0x9FFF).contains(&u) || (0x3400..=0x4DBF).contains(&u)
    })
}

fn trad_to_simp_char(c: char) -> char {
    match c {
        '愛' => '爱', '與' => '与', '邊' => '边', '緣' => '缘', '風' => '风', '純' => '纯',
        '樂' => '乐', '夢' => '梦', '戀' => '恋', '淚' => '泪', '涙' => '泪', '傷' => '伤',
        '聽' => '听', '說' => '说', '時' => '时', '間' => '间', '雲' => '云', '飛' => '飞',
        '歸' => '归', '華' => '华', '陳' => '陈', '張' => '张', '劉' => '刘', '黃' => '黄',
        '鄧' => '邓', '鄭' => '郑', '謝' => '谢', '鍾' => '钟', '羅' => '罗', '蘇' => '苏',
        '蕭' => '萧', '倫' => '伦', '傑' => '杰', '學' => '学', '國' => '国', '語' => '语',
        '粵' => '粤', '歲' => '岁', '紅' => '红', '綠' => '绿', '藍' => '蓝', '讓' => '让',
        '誰' => '谁', '為' => '为', '無' => '无', '開' => '开', '關' => '关', '門' => '门',
        '問' => '问', '見' => '见', '觀' => '观', '歡' => '欢', '離' => '离', '難' => '难',
        '願' => '愿', '顧' => '顾', '顏' => '颜', '類' => '类', '顯' => '显', '驚' => '惊',
        '驛' => '驿', '驕' => '骄', '體' => '体', '髮' => '发', '發' => '发', '點' => '点',
        '齊' => '齐', '龍' => '龙', '龜' => '龟', '東' => '东', '車' => '车', '馬' => '马',
        '鳥' => '鸟', '魚' => '鱼', '麥' => '麦', '麵' => '面', '麗' => '丽', '書' => '书',
        '買' => '买', '賣' => '卖', '親' => '亲', '億' => '亿', '優' => '优', '兒' => '儿',
        '兩' => '两', '凍' => '冻', '別' => '别', '動' => '动', '務' => '务', '勝' => '胜',
        '區' => '区', '協' => '协', '單' => '单', '卻' => '却', '歷' => '历', '雙' => '双',
        '葉' => '叶', '號' => '号', '嘆' => '叹', '團' => '团', '園' => '园', '場' => '场',
        '壞' => '坏', '夠' => '够', '頭' => '头', '奪' => '夺', '奮' => '奋', '婦' => '妇',
        '媽' => '妈', '實' => '实', '寧' => '宁', '寶' => '宝', '對' => '对', '導' => '导',
        '將' => '将', '尋' => '寻', '盡' => '尽', '層' => '层', '嶼' => '屿', '嶺' => '岭',
        '帶' => '带', '師' => '师', '廣' => '广', '從' => '从', '復' => '复', '後' => '后',
        '憶' => '忆', '懷' => '怀', '態' => '态', '總' => '总', '戰' => '战', '戲' => '戏',
        '擁' => '拥', '擇' => '择', '擊' => '击', '敗' => '败', '數' => '数', '斷' => '断',
        '舊' => '旧', '會' => '会', '條' => '条', '極' => '极', '樓' => '楼', '樣' => '样',
        '樹' => '树', '橋' => '桥', '殘' => '残', '氣' => '气', '決' => '决', '沒' => '没',
        '滄' => '沧', '淺' => '浅', '溫' => '温', '灣' => '湾', '滿' => '满', '漸' => '渐',
        '燈' => '灯', '燒' => '烧', '熱' => '热', '獨' => '独', '現' => '现', '瑤' => '瑶',
        '畫' => '画', '異' => '异', '當' => '当', '瘋' => '疯', '著' => '着', '禮' => '礼',
        '種' => '种', '節' => '节', '簡' => '简', '約' => '约', '紙' => '纸', '細' => '细',
        '終' => '终', '經' => '经', '結' => '结', '絕' => '绝', '統' => '统', '絲' => '丝',
        '網' => '网', '緊' => '紧', '線' => '线', '聲' => '声', '膚' => '肤', '臉' => '脸',
        '蒼' => '苍', '處' => '处', '裡' => '里', '補' => '补', '裝' => '装', '覺' => '觉',
        '記' => '记', '許' => '许', '設' => '设', '訴' => '诉', '詞' => '词', '試' => '试',
        '詩' => '诗', '話' => '话', '該' => '该', '詳' => '详', '認' => '认', '誠' => '诚',
        '誤' => '误', '調' => '调', '談' => '谈', '請' => '请', '諸' => '诸', '諾' => '诺',
        '讀' => '读', '變' => '变', '貝' => '贝', '負' => '负', '財' => '财', '責' => '责',
        '貴' => '贵', '費' => '费', '賀' => '贺', '跡' => '迹', '轉' => '转', '輕' => '轻',
        '辭' => '辞', '農' => '农', '連' => '连', '週' => '周', '進' => '进', '遊' => '游',
        '運' => '运', '過' => '过', '達' => '达', '違' => '违', '遙' => '遥', '遠' => '远',
        '適' => '适', '選' => '选', '遺' => '遗', '還' => '还', '鄉' => '乡', '銀' => '银',
        '錯' => '错', '錶' => '表', '鎮' => '镇', '鏡' => '镜', '長' => '长', '閃' => '闪',
        '閉' => '闭', '閒' => '闲', '閣' => '阁', '陽' => '阳', '陰' => '阴', '陣' => '阵',
        '際' => '际', '隨' => '随', '險' => '险', '隱' => '隐', '隻' => '只', '電' => '电',
        '霧' => '雾', '靜' => '静', '響' => '响', '頁' => '页', '頂' => '顶', '頃' => '顷',
        '項' => '项', '順' => '顺', '須' => '须', '頑' => '顽', '頓' => '顿', '頗' => '颇',
        '領' => '领', '頻' => '频', '顆' => '颗', '題' => '题', '額' => '额', '飄' => '飘',
        '飯' => '饭', '飲' => '饮', '飽' => '饱', '飾' => '饰', '餘' => '余', '館' => '馆',
        '駐' => '驻', '駕' => '驾', '駛' => '驶', '驗' => '验', '鮮' => '鲜', '鳳' => '凤',
        '鳴' => '鸣', '鴻' => '鸿', '齒' => '齿', '龐' => '庞',
        _ => c,
    }
}

fn normalize_for_match(input: &str) -> String {
    static NOISE_RE: OnceLock<Regex> = OnceLock::new();
    let noise_re = NOISE_RE.get_or_init(|| {
        Regex::new(r"(?i)\b(feat\.?|ft\.?|remastered|remaster|deluxe|explicit|bonus\s*track|anniversary|official\s*(audio|video)|hd|hq|sq)\b").unwrap()
    });
    let mut s = String::with_capacity(input.len());
    for ch in input.chars() {
        let half = match ch {
            '\u{3000}' => ' ',
            '\u{FF01}'..='\u{FF5E}' => char::from_u32(ch as u32 - 0xFEE0).unwrap_or(ch),
            _ => ch,
        };
        let simp = trad_to_simp_char(half);
        for lc in simp.to_lowercase() {
            s.push(lc);
        }
    }
    let cleaned = noise_re.replace_all(&s, " ");
    let mut out = String::with_capacity(cleaned.len());
    let mut prev_space = true;
    for ch in cleaned.chars() {
        if ch.is_alphanumeric() || contains_cjk_char(ch) {
            out.push(ch);
            prev_space = false;
        } else if !prev_space {
            out.push(' ');
            prev_space = true;
        }
    }
    out.trim().to_string()
}

fn contains_cjk_char(c: char) -> bool {
    let u = c as u32;
    (0x4E00..=0x9FFF).contains(&u) || (0x3400..=0x4DBF).contains(&u)
}

fn jaro_winkler_sim(a: &str, b: &str) -> f64 {
    if a == b {
        return if a.is_empty() { 0.0 } else { 1.0 };
    }
    let ca: Vec<char> = a.chars().collect();
    let cb: Vec<char> = b.chars().collect();
    if ca.is_empty() || cb.is_empty() {
        return 0.0;
    }
    let la = ca.len();
    let lb = cb.len();
    let match_dist = (la.max(lb) / 2).saturating_sub(1);

    let mut a_matches = vec![false; la];
    let mut b_matches = vec![false; lb];
    let mut matches = 0usize;

    for i in 0..la {
        let start = i.saturating_sub(match_dist);
        let end = (i + match_dist + 1).min(lb);
        for j in start..end {
            if !b_matches[j] && ca[i] == cb[j] {
                a_matches[i] = true;
                b_matches[j] = true;
                matches += 1;
                break;
            }
        }
    }
    if matches == 0 {
        return 0.0;
    }

    let mut k = 0usize;
    let mut transpositions = 0usize;
    for i in 0..la {
        if !a_matches[i] {
            continue;
        }
        while !b_matches[k] {
            k += 1;
        }
        if ca[i] != cb[k] {
            transpositions += 1;
        }
        k += 1;
    }

    let m = matches as f64;
    let jaro = (m / la as f64 + m / lb as f64 + (m - (transpositions as f64) / 2.0) / m) / 3.0;
    let prefix = ca
        .iter()
        .zip(cb.iter())
        .take(4)
        .take_while(|(x, y)| x == y)
        .count() as f64;
    jaro + prefix * 0.1 * (1.0 - jaro)
}

fn split_artists(raw: &str) -> Vec<String> {
    static SPLIT_RE: OnceLock<Regex> = OnceLock::new();
    let re = SPLIT_RE.get_or_init(|| {
        Regex::new(r"(?i)\s*(?:/|、|&|,|，|;|；|×|\bfeat\.?\b|\bft\.?\b|\bwith\b|\bvs\.?\b|[\(\[（【]|[\)\]）】])\s*").unwrap()
    });
    re.split(raw)
        .map(normalize_for_match)
        .filter(|s| !s.is_empty())
        .collect()
}

fn has_version_kw(raw: &str, kws: &[&str]) -> bool {
    let low = normalize_for_match(raw);
    kws.iter().any(|k| low.contains(k))
}

fn score_lyric_candidate(
    target: &LyricMatchTarget<'_>,
    cand_raw_title: &str,
    cand_raw_artist: &str,
    cand_raw_album: &str,
    cand_dur_sec: f64,
) -> f64 {
    // 1) Strict duration constraint (>8s mismatch -> immediate reject)
    let has_dur = target.duration_sec > 5.0 && cand_dur_sec > 5.0;
    let dur_sim = if has_dur {
        let diff = (target.duration_sec - cand_dur_sec).abs();
        if diff > 8.0 {
            return 0.0;
        } else if diff <= 1.5 {
            1.0
        } else if diff <= 3.5 {
            1.0 - ((diff - 1.5) / 2.0) * 0.2
        } else {
            0.8 * (1.0 - (diff - 3.5) / 4.5)
        }
    } else {
        0.0
    };

    // 2) Title similarity (also compare non-version stripped titles so "身份 (副歌名句)" matches "身份")
    let cand_t_norm = normalize_for_match(cand_raw_title);
    let cand_t_stripped = normalize_for_match(&strip_trailing_brackets(cand_raw_title));
    let t_raw_norm = normalize_for_match(target.raw_title);
    let t_raw_stripped = normalize_for_match(&strip_trailing_brackets(target.raw_title));
    let t_search_norm = normalize_for_match(target.search_title);

    let title_sim = jaro_winkler_sim(&t_raw_norm, &cand_t_norm)
        .max(jaro_winkler_sim(&t_raw_stripped, &cand_t_stripped))
        .max(jaro_winkler_sim(&t_raw_stripped, &cand_t_norm))
        .max(jaro_winkler_sim(&t_search_norm, &cand_t_stripped))
        .max(jaro_winkler_sim(&t_search_norm, &cand_t_norm));
    if title_sim < 0.50 {
        return 0.0;
    }

    // 3) Artist similarity (order-independent multi-artist & alias pairing)
    let target_artists = split_artists(target.artist);
    let cand_artists = split_artists(cand_raw_artist);
    let has_artist = !target.allow_title_only && !target_artists.is_empty() && !cand_artists.is_empty();
    let mut artist_sim = 0.0_f64;
    if !target_artists.is_empty() && !cand_artists.is_empty() {
        let mut matched_sum = 0.0_f64;
        for ta in &target_artists {
            let best_for_ta = cand_artists
                .iter()
                .map(|ca| jaro_winkler_sim(ta, ca))
                .fold(0.0_f64, f64::max);
            matched_sum += best_for_ta;
            artist_sim = artist_sim.max(best_for_ta);
        }
        let avg_cov = matched_sum / (target_artists.len() as f64);
        artist_sim = artist_sim.max(avg_cov);
    }

    // 4) Weighted combination
    let mut score = if has_artist && has_dur {
        (title_sim * 0.40 + artist_sim * 0.25 + dur_sim * 0.35) * 100.0
    } else if has_dur {
        if target.allow_title_only && (title_sim < 0.85 || dur_sim < 0.72) {
            return 0.0;
        }
        (title_sim * 0.62 + dur_sim * 0.38) * 96.0
    } else if has_artist {
        (title_sim * 0.60 + artist_sim * 0.40) * 95.0
    } else {
        title_sim * 82.0
    };

    // Album tie-breaker (+3 pts)
    if !target.album.is_empty()
        && !cand_raw_album.trim().is_empty()
        && normalize_for_match(target.album) == normalize_for_match(cand_raw_album)
    {
        score += 3.0;
    }

    // 5) Version tag mismatch penalty (-40 pts; instrumental mismatch -60 pts)
    let inst_kws = ["伴奏", "instrumental", "纯音乐", "karaoke", "卡拉ok"];
    if has_version_kw(target.raw_title, &inst_kws) != has_version_kw(cand_raw_title, &inst_kws) {
        score -= 60.0;
    }
    for group in [
        &["live", "现场", "演唱会"][..],
        &["remix", "混音版", "混音"][..],
        &["dj", "dj版"][..],
        &["acoustic", "不插电"][..],
        &["翻唱", "cover"][..],
        &["粤语", "cantonese"][..],
    ] {
        if has_version_kw(target.raw_title, group) != has_version_kw(cand_raw_title, group) {
            score -= 40.0;
        }
    }

    score.clamp(0.0, 100.0)
}

fn build_progressive_keywords(
    raw_title: &str,
    clean_title: &str,
    clean_artist: &str,
) -> Vec<(String, String, String)> {
    let mut out: Vec<(String, String, String)> = Vec::new();
    let mut seen = HashSet::new();
    let primary_artist = split_artists(clean_artist)
        .into_iter()
        .next()
        .unwrap_or_default();

    let mut push_kw = |t: &str, a: &str| {
        let tt = t.trim();
        let aa = a.trim();
        if tt.is_empty() {
            return;
        }
        let q = if aa.is_empty() {
            tt.to_string()
        } else {
            format!("{tt} {aa}")
        };
        let norm_key = q.to_lowercase();
        if seen.insert(norm_key) {
            out.push((tt.to_string(), aa.to_string(), q));
        }
    };

    let dash_stripped = clean_title
        .split(" - ")
        .next()
        .unwrap_or(clean_title)
        .trim();

    // 1) Exact raw title + artist
    if !clean_artist.is_empty() {
        push_kw(raw_title, clean_artist);
    }
    // 2) Stripped title (without subtitle brackets / "- version") + full artist
    if !clean_artist.is_empty() && dash_stripped != raw_title {
        push_kw(dash_stripped, clean_artist);
    }
    // 3) Stripped title + primary artist (rescues multi-artist formatting differences like "何洁, 苏醒" vs "何洁/苏醒")
    if !primary_artist.is_empty() {
        push_kw(dash_stripped, &primary_artist);
    }
    // 4) Title-only fallback (gated by strict title + duration in scorer)
    push_kw(dash_stripped, "");
    if dash_stripped != raw_title {
        push_kw(raw_title, "");
    }

    out.truncate(4);
    out
}

fn parse_lrc_clean(raw: &str, target_dur_sec: f64) -> Vec<LyricLine> {
    static TAG_RE: OnceLock<Regex> = OnceLock::new();
    static INLINE_TAG_RE: OnceLock<Regex> = OnceLock::new();
    static CREDIT_RE: OnceLock<Regex> = OnceLock::new();

    let re = TAG_RE.get_or_init(|| {
        Regex::new(r"\[(\d{1,2}):(\d{2})(?:[\.:](\d{1,3}))?\]").unwrap()
    });
    let inline_re = INLINE_TAG_RE.get_or_init(|| {
        Regex::new(r"<\d{1,2}:\d{2}(?:[\.:]\d{1,3})?>|<\d+,\d+(?:,\d+)?>").unwrap()
    });
    let credit_re = CREDIT_RE.get_or_init(|| {
        Regex::new(r"(?i)^\s*(作词|作曲|编曲|制作人?|混音|母带|录音|监制|统筹|出品|发行|演唱|原唱|词|曲|编|和声|吉他|贝斯|鼓|弦乐|录音棚|op|sp)\s*[:：/丨｜]").unwrap()
    });

    let unescaped = raw
        .replace("&apos;", "'")
        .replace("&#39;", "'")
        .replace("&quot;", "\"")
        .replace("&#34;", "\"")
        .replace("&#32;", " ")
        .replace("&amp;", "&");

    let mut out = Vec::new();
    for line in unescaped.lines() {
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
            let raw_txt = inline_re.replace_all(&line[last_end..], "");
            let text = raw_txt.trim().to_string();
            if text.is_empty() || text == "//" {
                continue;
            }
            if credit_re.is_match(&text) {
                continue;
            }
            for t in times {
                out.push(LyricLine {
                    time_sec: t,
                    text: text.clone(),
                });
            }
        }
    }
    out.sort_by(|a, b| {
        a.time_sec
            .partial_cmp(&b.time_sec)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    // Reject severely overrun recordings (last lyric > song duration + 15s)
    if target_dur_sec > 15.0 {
        if let Some(last) = out.last() {
            if last.time_sec > target_dur_sec + 15.0 {
                return Vec::new();
            }
        }
    }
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
