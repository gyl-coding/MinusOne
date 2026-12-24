use super::*;
use crate::models::LyricLine;
use crate::services::native_data::LyricsLookupReq;

// 歌词是一个实时状态，不进入通知历史、超时队列或系统通知清理流程。
#[derive(Default)]
pub(super) struct Lyrics {
    pub enabled: bool,
    hide_on_pause: bool,
    playing: bool,
    dismissed: bool,
    seen_playback: bool,
    seq: u64,
    track: String,
    app: (String, String),
    stream: TitleStream,
    lines: Vec<LyricLine>,
    pending: bool,
    global_offset: f64,
    offsets: Value,
    group: Option<Value>,
    cover: Option<String>,
    next_line: Option<Instant>,
    pause_until: Option<Instant>,
    near_end: bool,
    pub overlay: bool,
}

// 部分播放器将逐句歌词写入系统媒体标题。沿用播放组件的判定窗口，
// 连续换句时保留最初的歌名，避免将每一句当成新曲目查询。
#[derive(Default)]
struct TitleStream {
    source: String,
    title: String,
    last: String,
    position: f64,
    changes: Vec<Instant>,
    active: bool,
}

impl TitleStream {
    fn observe(&mut self, m: &MediaSnapshot) {
        let source = format!("{}|{}|{:.0}", m.session_id, m.artist, m.duration_sec / 2.0);
        if self.source != source || m.position_sec < 1.5 || m.duration_sec <= 15.0 {
            self.source = source;
            self.title.clone_from(&m.title);
            self.changes.clear();
            self.active = false;
        } else if m.position_sec > 2.5 && m.position_sec >= self.position - 1.5
            && m.title != self.last && !self.active
        {
            self.changes.retain(|t| t.elapsed() < Duration::from_secs(22));
            self.changes.push(Instant::now());
            self.active = self.changes.len() >= 3;
        }
        self.position = m.position_sec;
        self.last.clone_from(&m.title);
    }
}

impl Lyrics {
    // 首次显示和切换窗口时附带封面，普通换句只发送文字。
    pub fn snapshot(&self) -> Option<Value> {
        let mut group = self.group.clone()?;
        group["appIcon"] = json!(self.cover);
        Some(group)
    }

    pub fn refresh_delay(&self) -> Duration {
        let normal = Duration::from_millis(950);
        self.pause_until.or(self.next_line).map_or(normal, |at| {
            at.saturating_duration_since(Instant::now()).clamp(Duration::from_millis(60), normal)
        })
    }

    // 自动切歌时，系统媒体会先短暂上报暂停、空会话或占位标题。
    // 只在第一次中断时设置截止时间，后续重复事件不能推迟真正的暂停。
    fn hold_transition(&mut self, m: &MediaSnapshot, now: Instant) -> bool {
        let playing = m.has_session && m.is_playing;
        let missing_title = m.title.trim().is_empty() || m.title == "正在播放";
        let lost_title = missing_title && self.group.as_ref()
            .is_some_and(|g| g["items"][0]["title"] != m.title);
        let interrupted = !m.has_session || (!playing && self.hide_on_pause) || lost_title;
        if self.group.is_some() && interrupted {
            let delay = if self.near_end || !m.has_session || missing_title {
                Duration::from_millis(1500)
            } else {
                Duration::from_millis(450)
            };
            if now < *self.pause_until.get_or_insert(now + delay) {
                return true;
            }
        }
        self.pause_until = None;
        self.near_end = playing && m.duration_sec > 0.0 && m.duration_sec - m.position_sec <= 2.5;
        false
    }

    fn visible(&mut self, playing: bool, session: bool) -> bool {
        if !session {
            self.seen_playback = false;
            self.stream = TitleStream::default();
        }
        if playing && !self.playing {
            self.dismissed = false;
            self.seen_playback = true;
        }
        self.playing = playing;
        self.enabled && session && self.seen_playback && !self.dismissed
            && (playing || !self.hide_on_pause)
    }

    fn line(&self, position: f64, artist: &str, rate: f64) -> (String, Option<f64>) {
        let offset = self.offsets[&self.track].as_f64().unwrap_or_default() + self.global_offset;
        let pos = position + offset.clamp(-10.0, 10.0);
        let end = self.lines.partition_point(|l| l.time_sec <= pos);
        let text = self.lines[..end].last().map(|l| l.text.trim())
            .filter(|s| !s.is_empty()).unwrap_or(artist);
        let seconds = self.lines.get(end).map(|l| (l.time_sec - pos) / rate.clamp(0.1, 4.0));
        (text.to_owned(), seconds)
    }

    pub fn waiting_for(&self, title: &str, artist: &str) -> bool {
        self.enabled && self.pending && self.track == format!("{title}|{artist}")
    }
}

impl AppCore {
    pub(super) fn configure_lyrics(&self, cfg: &Value) {
        let enabled = cfg["notifyLyrics"].as_bool().unwrap_or(false)
            && self.state.lock().settings.notifications_enabled;
        let clear = {
            let mut l = self.lyrics.lock();
            l.global_offset = cfg["globalOffsetSec"].as_f64().unwrap_or_default();
            l.offsets = cfg["trackOffsets"].clone();
            l.hide_on_pause = cfg["hideLyricsOnPause"].as_bool().unwrap_or(true);
            l.enabled = enabled;
            if !enabled {
                let clear = l.group.is_some();
                *l = Lyrics::default();
                clear
            } else {
                false
            }
        };
        self.sync_audio_spectrum_active();
        if clear {
            self.post_to_web(json!({"type":"syncLyrics","group":null}));
            self.sync_notify_overlay(None);
        }
    }

    pub(super) fn reload_lyrics(&self) {
        let config = self.storage.load_scoped_config(true, "plugin.music").unwrap_or_default();
        self.configure_lyrics(&config);
    }

    pub(super) fn lyric_action(self: &Arc<Self>, close: bool) {
        let mut l = self.lyrics.lock();
        if l.group.is_none() { return; }
        if close {
            l.dismissed = true;
            l.group = None;
            l.next_line = None;
            l.pause_until = None;
            l.cover = None;
            l.overlay = false;
            drop(l);
            self.post_to_web(json!({"type":"syncLyrics","group":null}));
            self.sync_notify_overlay(None);
        } else {
            let (id, name) = l.app.clone();
            drop(l);
            activate_or_launch_app(&id, &name);
            if self.state.lock().is_floating_overlay { self.slide_out(); }
        }
    }

    pub(super) fn update_lyrics(self: &Arc<Self>, m: &MediaSnapshot) {
        if !self.lyrics.lock().enabled { return; }
        let (open, floating, details) = {
            let st = self.state.lock();
            (st.is_open && !st.is_sliding_out, st.is_floating_overlay, st.settings.notification_show_details)
        };
        let overlay = (!open || (!floating && (self.is_sidebar_area_occluded() || is_foreground_in_fullscreen_mode())))
            && self.can_deliver_notification_now();
        let mut l = self.lyrics.lock();
        if !l.enabled || m.sample_seq < l.seq { return; }
        l.seq = m.sample_seq;
        let was_waiting = l.pause_until.is_some();
        if l.hold_transition(m, Instant::now()) {
            drop(l);
            // 让已有媒体采样循环按截止时间复核，避免等满常规采样周期。
            if !was_waiting { self.media_active.send_modify(|_| {}); }
            return;
        }
        let visible = l.visible(m.has_session && m.is_playing, m.has_session);
        let mut request = None;
        let mut group = None;
        l.next_line = None;
        let cover = m.cover_data_url.as_ref().filter(|_| visible && details);
        let cover_changed = l.cover.as_ref() != cover;
        if cover_changed { l.cover = cover.cloned(); }
        if visible {
            l.stream.observe(m);
            let title = if l.stream.active { l.stream.title.clone() } else { m.title.clone() };
            let track = format!("{}|{}", title, m.artist);
            if !l.stream.active && (l.track != track || l.app.0 != m.app_id) {
                l.track = track;
                l.app = (m.app_id.clone(), m.app_name.clone());
                l.lines.clear();
                l.pending = true;
                request = Some(LyricsLookupReq {
                    title: m.title.clone(), artist: m.artist.clone(), album: m.album.clone(),
                    duration_sec: m.duration_sec.round(), app_id: m.app_id.clone(),
                    track_id: m.track_id.clone().unwrap_or_default(), force: false,
                });
            }
            let (body, seconds) = if l.stream.active {
                (m.title.clone(), None)
            } else {
                l.line(m.position_sec, &m.artist, m.playback_rate)
            };
            if m.is_playing {
                if let Some(s) = seconds.filter(|s| *s > 0.0 && *s < 0.95) {
                    l.next_line = Some(Instant::now() + Duration::from_secs_f64(s + 0.025));
                }
            }
            let seconds = seconds.unwrap_or(6.0).clamp(0.35, 12.0);
            let body = if body.is_empty() { &m.app_name } else { &body };
            let old = l.group.as_ref();
            if let Some(prev) = old.filter(|g| g["items"][0]["body"] == *body
                && g["items"][0]["title"] == title && g["paused"] == !m.is_playing
                && g["details"] == details) {
                group = Some(prev.clone());
            } else {
                group = Some(json!({
                    "key":"liveLyrics","label":"播放","category":"music","autoCloseMs":null,
                    "paused":!m.is_playing,"details":details,"seconds":seconds,
                    "items":[{"id":"liveLyrics","title":title,"body":body}]
                }));
            }
        }
        let show_overlay = overlay && visible;
        let route_changed = l.overlay != show_overlay;
        let entering = visible && l.group.is_none();
        let leaving = l.overlay && !visible;
        let changed = l.group != group || cover_changed;
        let include_cover = cover_changed || l.group.is_none();
        l.overlay = show_overlay;
        l.group = group.clone();
        if changed && include_cover { group = l.snapshot(); }
        drop(l);
        if changed {
            let msg = json!({"type":"syncLyrics","group":group});
            self.post_to_web(msg.clone());
            if show_overlay && !route_changed { self.post_to_notify_overlay(msg); }
        }
        if leaving {
            // 原生窗口必须等卡片退出后再收起。恢复播放时旧任务不再操作窗口。
            self.post_to_notify_overlay(json!({"type":"leaveLyrics"}));
            let core = self.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_millis(280)).await;
                if !core.lyrics.lock().overlay { core.sync_notify_overlay(None); }
            });
        } else if route_changed {
            self.sync_notify_overlay(entering.then_some("liveLyrics"));
        }
        if let Some(req) = request {
            let core = self.clone();
            tauri::async_runtime::spawn(async move { core.lookup_lyrics(req).await; });
        }
    }

    pub(super) async fn lookup_lyrics(&self, req: LyricsLookupReq) {
        let (title, artist, dur) = (req.title.clone(), req.artist.clone(), req.duration_sec);
        let result = self.native_data.get_lyrics(&self.storage, req).await;
        {
            let mut l = self.lyrics.lock();
            if l.track == format!("{title}|{artist}") {
                l.pending = false;
                if let Some((lines, _)) = &result { l.lines.clone_from(lines); }
            }
        }
        if let Some((lines, src_dur)) = result {
            self.post_to_web(json!({"type":"lyricsResult","title":title,"artist":artist,
                "durationSec":dur,"sourceDurationSec":src_dur,"lines":lines}));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pause_waits_but_does_not_extend_on_repeated_events() {
        let mut l = Lyrics { hide_on_pause: true, group: Some(json!({})), ..Default::default() };
        let m = MediaSnapshot { has_session: true, title: "曲目".into(), ..Default::default() };
        let now = Instant::now();
        assert!(l.hold_transition(&m, now));
        assert!(l.hold_transition(&m, now + Duration::from_millis(300)));
        assert!(!l.hold_transition(&m, now + Duration::from_millis(460)));
        l.hide_on_pause = false;
        assert!(!l.hold_transition(&m, now));
    }

    #[test]
    fn automatic_track_change_keeps_banner() {
        let mut l = Lyrics { hide_on_pause: true, group: Some(json!({})), ..Default::default() };
        let mut m = MediaSnapshot { has_session: true, title: "曲目一".into(), is_playing: true,
            duration_sec: 120.0, position_sec: 119.0, ..Default::default() };
        let now = Instant::now();
        assert!(!l.hold_transition(&m, now));
        m.is_playing = false;
        assert!(l.hold_transition(&m, now));
        assert!(l.hold_transition(&MediaSnapshot::default(), now + Duration::from_millis(850)));
        m.is_playing = true;
        m.position_sec = 0.0;
        m.title = "曲目二".into();
        assert!(!l.hold_transition(&m, now + Duration::from_millis(1050)));
        assert!(l.pause_until.is_none());
    }

    #[test]
    fn title_stream_keeps_song_name() {
        let mut stream = TitleStream::default();
        let mut m = MediaSnapshot::default();
        m.title = "歌曲".into();
        m.duration_sec = 180.0;
        stream.observe(&m);
        for n in 1..=3 {
            m.title = format!("歌词{n}");
            m.position_sec += 4.0;
            stream.observe(&m);
        }
        assert!(stream.active);
        assert_eq!(stream.title, "歌曲");
        m.position_sec = 0.0;
        stream.observe(&m);
        assert!(!stream.active);
    }

    #[test]
    fn dismiss_until_resume() {
        let mut l = Lyrics { enabled:true, hide_on_pause:true, ..Default::default() };
        assert!(!l.visible(false, true));
        assert!(l.visible(true, true));
        l.dismissed = true;
        assert!(!l.visible(true, true));
        assert!(!l.visible(false, true));
        assert!(l.visible(true, true));
        assert!(!l.visible(false, true));
        l.hide_on_pause = false;
        assert!(l.visible(false, true));
        assert!(!l.visible(false, false));
    }
    #[test]
    fn line_tracks_seek_and_offset() {
        let l = Lyrics { global_offset: 0.5, lines: vec![
            LyricLine { time_sec: 1., text: "第一句".into() },
            LyricLine { time_sec: 5., text: "第二句".into() },
        ], ..Default::default() };
        assert_eq!(l.line(4.5, "歌手", 1.).0, "第二句");
        assert_eq!(l.line(2., "歌手", 1.), ("第一句".into(), Some(2.5)));
        assert_eq!(l.line(0., "歌手", 1.).0, "歌手");
    }
}
