use crate::storage::StorageService;
use chrono::{Local, Timelike};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::sync::{mpsc, OnceLock};
use std::time::{Duration, Instant};
use windows::core::{Interface, GUID};
use windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager;
use windows::Win32::Foundation::HWND;
use windows::Win32::Media::Audio::{
    AudioSessionStateActive, eCapture, eRender, IAudioSessionControl2, IAudioSessionManager2,
    IMMDeviceEnumerator, MMDeviceEnumerator, DEVICE_STATE_ACTIVE,
};
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_ALL, COINIT_MULTITHREADED,
};
use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

pub(crate) const FILE: &str = "app-usage.json";
pub(crate) const ID: &str = "plugin.appusage";
const DISPLAY: GUID = GUID::from_u128(0x6fe69556_704a_47a0_8f24_c28d936fda47);

#[derive(Clone, Copy, Default)]
enum Gap {
    Desktop,
    Excluded,
    #[default]
    Other,
}

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
struct Day {
    date: String,
    apps: BTreeMap<String, u64>,
    hours: [u64; 24],
    used: u64,
    screen: u64,
    // 当天只累计时长，不保存窗口、进程名或事件明细。
    desktop_ms: u64,
    excluded_ms: u64,
    other_ms: u64,
    version: u8,
}

impl Day {
    // 旧版按秒保存且没有亮屏记录。只迁移已知使用量，不推算亮屏时间。
    fn upgrade(&mut self) {
        if self.version == 0 {
            let old = std::mem::take(&mut self.apps);
            for (name, seconds) in old {
                *self.apps.entry(canonical(&name)).or_default() += seconds * 1000;
            }
            self.hours.iter_mut().for_each(|x| *x *= 1000);
            self.used = self.hours.iter().sum();
            self.version = 1;
        }
    }

    fn record(&mut self, now: chrono::DateTime<Local>, elapsed: Duration, active: &BTreeSet<String>, gap: Gap) {
        let date = now.format("%Y-%m-%d").to_string();
        if self.date != date {
            *self = Self { date, version: 1, ..Default::default() };
        }
        // 挂起或调度长时间停顿时不补记。跨日只保留今天的部分。
        if elapsed > Duration::from_secs(10) {
            return;
        }
        let today = now.num_seconds_from_midnight() as u64 * 1000 + now.timestamp_subsec_millis() as u64;
        let ms = (elapsed.as_millis() as u64).min(today);
        self.screen += ms;
        if ms == 0 { return; }
        if active.is_empty() {
            match gap {
                Gap::Desktop => self.desktop_ms += ms,
                Gap::Excluded => self.excluded_ms += ms,
                Gap::Other => self.other_ms += ms,
            }
            return;
        }
        self.used += ms;
        let hour = now.hour() as usize;
        let current = ms.min(today % 3_600_000);
        self.hours[hour] += current;
        if hour > 0 {
            self.hours[hour - 1] += ms - current;
        }
        for name in active {
            *self.apps.entry(name.clone()).or_default() += ms;
        }
    }

    fn snapshot(&self, playing: &BTreeSet<String>, calls: &BTreeSet<String>) -> serde_json::Value {
        let apps: BTreeMap<_, _> = self.apps.iter().filter(|(_, ms)| **ms >= 1000)
            .map(|(k, ms)| (k, ms / 1000)).collect();
        serde_json::json!({
            "date": self.date, "apps": apps, "hours": self.hours.map(|ms| ms / 1000),
            "used": self.used / 1000, "screen": self.screen / 1000,
            "gaps": {
                "desktop": self.desktop_ms, "excluded": self.excluded_ms, "other": self.other_ms,
                "prior": self.screen.saturating_sub(self.used)
                    .saturating_sub(self.desktop_ms).saturating_sub(self.excluded_ms).saturating_sub(self.other_ms)
            },
            "playing": playing, "calls": calls,
        })
    }
}

#[derive(Deserialize)]
#[serde(default)]
struct Options {
    media: bool,
    calls: bool,
    ignored: Vec<String>,
}

impl Default for Options {
    fn default() -> Self {
        Self { media: true, calls: true, ignored: Vec::new() }
    }
}

enum Event {
    Enable(bool),
    Visible(bool),
    Config,
    Display(bool),
    Suspend(bool),
    Flush(mpsc::Sender<()>),
}

#[derive(Default)]
pub struct AppUsage {
    tx: OnceLock<mpsc::Sender<Event>>,
    registration: OnceLock<isize>,
}

impl AppUsage {
    pub fn start(&self, storage: StorageService, hwnd: HWND, publish: impl Fn(serde_json::Value) + Send + 'static) {
        let (tx, rx) = mpsc::channel();
        if self.tx.set(tx).is_err() {
            return;
        }
        let worker = std::thread::Builder::new().name("app-usage".into()).spawn(move || {
            let initialized = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED).is_ok() };
            run(storage, rx, publish);
            if initialized {
                unsafe { CoUninitialize() };
            }
        });
        if let Err(err) = worker {
            crate::log::warn(format!("无法启动应用时长统计线程：{err}"));
            return;
        }
        unsafe {
            use windows::Win32::System::Power::RegisterPowerSettingNotification;
            let registration = RegisterPowerSettingNotification(
                windows::Win32::Foundation::HANDLE(hwnd.0), &DISPLAY,
                windows::Win32::UI::WindowsAndMessaging::DEVICE_NOTIFY_WINDOW_HANDLE,
            );
            match registration {
                Ok(handle) => { let _ = self.registration.set(handle.0 as isize); }
                Err(err) => crate::log::warn(format!("亮屏状态通知注册失败：{err}")),
            }
        }
    }

    pub fn unregister(&self) {
        if let Some(&value) = self.registration.get() {
            use windows::Win32::System::Power::{UnregisterPowerSettingNotification, HPOWERNOTIFY};
            unsafe {
                let _ = UnregisterPowerSettingNotification(HPOWERNOTIFY(value as _));
            }
        }
    }

    fn send(&self, event: Event) {
        if let Some(tx) = self.tx.get() {
            let _ = tx.send(event);
        }
    }

    pub fn enable(&self, enabled: bool) {
        self.send(Event::Enable(enabled));
    }

    pub fn config_changed(&self) {
        self.send(Event::Config);
    }

    pub unsafe fn power(&self, code: usize, data: isize) {
        use windows::Win32::UI::WindowsAndMessaging::{
            PBT_APMRESUMEAUTOMATIC, PBT_APMRESUMESUSPEND, PBT_APMSUSPEND, PBT_POWERSETTINGCHANGE,
        };
        match code as u32 {
            PBT_APMSUSPEND => self.send(Event::Suspend(true)),
            PBT_APMRESUMEAUTOMATIC | PBT_APMRESUMESUSPEND => self.send(Event::Suspend(false)),
            PBT_POWERSETTINGCHANGE if data != 0 => {
                let setting = &*(data as *const windows::Win32::System::Power::POWERBROADCAST_SETTING);
                if setting.PowerSetting == DISPLAY && setting.DataLength == 4 {
                    self.send(Event::Display(setting.Data[0] != 0));
                }
            }
            _ => {}
        }
    }

    pub fn flush(&self) {
        let (tx, rx) = mpsc::channel();
        self.send(Event::Flush(tx));
        let _ = rx.recv_timeout(Duration::from_millis(800));
    }

    pub fn set_visible(&self, visible: bool) {
        self.send(Event::Visible(visible));
    }
}

struct State {
    enabled: bool,
    visible: bool,
    display: bool,
    suspended: bool,
}

impl Default for State {
    fn default() -> Self {
        Self { enabled: false, visible: false, display: true, suspended: false }
    }
}

impl State {
    fn interval(&self) -> Duration {
        Duration::from_secs(if self.visible { 1 } else { 5 })
    }

    fn running(&self) -> bool {
        self.enabled && self.display && !self.suspended
    }
}

fn run(storage: StorageService, rx: mpsc::Receiver<Event>, publish: impl Fn(serde_json::Value)) {
    let mut day = Day::default();
    let mut can_save = false;
    let mut state = State::default();
    let mut options = Options::default();
    let mut sampler = Sampler::default();
    let mut active = BTreeSet::new();
    let mut last = Instant::now();
    let mut saved = last;
    loop {
        let running = state.running();
        // 没有实例或息屏时完全阻塞，等待系统消息，不轮询。
        // 按上次采样时刻计算下一次截止时间，扣除查询和推送本身的耗时。
        let deadline = last + state.interval();
        let event = if running {
            match rx.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
                Ok(e) => Some(e),
                Err(mpsc::RecvTimeoutError::Timeout) => None,
                Err(_) => break,
            }
        } else {
            match rx.recv() {
                Ok(e) => Some(e),
                Err(_) => break,
            }
        };
        let now = Instant::now();
        // 消除定时器毫秒级抖动造成的重复秒和跳秒，实际延迟过长时仍按实计时。
        let sample_time = if event.is_none() && now.saturating_duration_since(deadline) < Duration::from_millis(100) {
            deadline
        } else {
            now
        };
        let local = Local::now();
        if running {
            day.record(local, sample_time.duration_since(last), &active, sampler.gap);
        }
        last = sample_time;
        let mut flush = None;
        match event {
            Some(Event::Enable(on)) if on != state.enabled => {
                state.enabled = on;
                if on {
                    let saved_day = storage.load_json(FILE);
                    can_save = saved_day.is_some() || matches!(storage.json_path(FILE).try_exists(), Ok(false));
                    if !can_save { crate::log::warn("屏幕时长记录读取失败，已暂停写入以保留原文件"); }
                    day = saved_day.unwrap_or_default();
                    day.upgrade();
                    options = load_options(&storage);
                }
            }
            Some(Event::Visible(visible)) => state.visible = visible,
            Some(Event::Config) => {
                options = load_options(&storage);
                sampler = Sampler::default();
            }
            Some(Event::Display(on)) => state.display = on,
            Some(Event::Suspend(value)) => state.suspended = value,
            Some(Event::Flush(tx)) => flush = Some(tx),
            _ => {}
        }
        let next = state.running();
        if running && (!next || flush.is_some() || saved.elapsed().as_secs() >= 30)
            && can_save && storage.save_json(FILE, &day) {
            saved = now;
        }
        if let Some(tx) = flush {
            let _ = tx.send(());
        }
        if next {
            if !running {
                day.record(local, Duration::ZERO, &active, Gap::Other);
            }
            active = sampler.sample(&options);
        } else {
            sampler = Sampler::default();
            active.clear();
        }
        if next && state.visible {
            publish(day.snapshot(&sampler.playing, &sampler.calls));
        }
    }
}

fn load_options(storage: &StorageService) -> Options {
    storage.load_scoped_config(true, ID)
        .and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
}

fn canonical(name: &str) -> String {
    let key = name.trim().to_lowercase();
    let key = key.strip_suffix(".exe").unwrap_or(&key);
    match key {
        "chrome 浏览器" | "谷歌浏览器" => "chrome".into(),
        "edge 浏览器" | "edge" => "msedge".into(),
        "微信" | "wechat" => "weixin".into(),
        "文件资源管理器" => "explorer".into(),
        "vs code" => "code".into(),
        "sodamusic" | "soda" | "qishui" | "qishuimusic" => "汽水音乐".into(),
        "cloudmusic" => "网易云音乐".into(),
        "qqmusic" => "qq 音乐".into(),
        _ => key.to_string(),
    }
}

fn process_name(pid: u32) -> Option<String> {
    if pid == 0 || pid == std::process::id() {
        return None;
    }
    let path = super::sys_notifications::query_process_exe_path(pid)
        .or_else(|| crate::win32::query_process_exe_path(pid).ok().flatten().map(Into::into))?;
    let name = canonical(&path.file_stem()?.to_string_lossy());
    match name.as_str() {
        "lockapp" | "logonui" | "shellexperiencehost" | "startmenuexperiencehost" | "searchhost" => None,
        _ => Some(name),
    }
}

#[derive(Default)]
struct Sampler {
    gap: Gap,
    foreground: Option<(u32, String)>,
    media: Option<GlobalSystemMediaTransportControlsSessionManager>,
    audio: Option<IMMDeviceEnumerator>,
    playing: BTreeSet<String>,
    calls: BTreeSet<String>,
}

impl Sampler {
    fn sample(&mut self, options: &Options) -> BTreeSet<String> {
        let mut active = BTreeSet::new();
        let mut pid = 0;
        let mut shell = false;
        unsafe {
            let hwnd = GetForegroundWindow();
            if !hwnd.0.is_null() {
                GetWindowThreadProcessId(hwnd, Some(&mut pid));
                if pid != 0 {
                    shell = crate::win32::is_non_app_shell_class(&crate::win32::get_class_name(hwnd));
                }
            }
        }
        if self.foreground.as_ref().map(|p| p.0) != Some(pid) {
            self.foreground = process_name(pid).map(|name| (pid, name));
        }
        if let Some((_, name)) = &self.foreground {
            if !shell || name != "explorer" {
                active.insert(name.clone());
            }
        }
        self.gap = if !active.is_empty() {
            // 只有在过滤后没有任何活动应用时，才会使用这个分类。
            Gap::Excluded
        } else if shell && self.foreground.as_ref().is_some_and(|(_, name)| name == "explorer") {
            Gap::Desktop
        } else {
            Gap::Other
        };
        if options.media {
            self.playing.clear();
            if self.media.is_none() {
                self.media = super::native_data::request_fresh_smtc_manager();
            }
            let manager = self.media.as_ref();
            if let Some(sessions) = manager.and_then(|m| m.GetSessions().ok()) {
                for session in sessions {
                    if super::native_data::is_session_playing(&session) {
                        if let Ok(id) = session.SourceAppUserModelId() {
                            let name = super::native_data::friendly_player_name(&id.to_string_lossy());
                            self.playing.insert(canonical(&name));
                        }
                    }
                }
            } else {
                self.media = None;
            }
        }
        if options.calls {
            self.calls = unsafe { call_apps(&mut self.audio) };
        }
        self.combine(active, options)
    }

    fn combine(&mut self, mut active: BTreeSet<String>, options: &Options) -> BTreeSet<String> {
        let ignored: BTreeSet<_> = options.ignored.iter().map(|s| canonical(s)).collect();
        self.playing.retain(|s| !ignored.contains(s));
        self.calls.retain(|s| !ignored.contains(s));
        active.extend(self.playing.iter().chain(&self.calls).cloned());
        active.retain(|s| !ignored.contains(s));
        active
    }
}

// 只检查音频会话状态，既不打开麦克风也不读取音频内容。
unsafe fn call_apps(cache: &mut Option<IMMDeviceEnumerator>) -> BTreeSet<String> {
    if cache.is_none() {
        *cache = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok();
    }
    let Some(devices) = cache.as_ref() else { return BTreeSet::new() };
    let active = |flow| {
        let mut names = BTreeSet::new();
        let Ok(list) = devices.EnumAudioEndpoints(flow, DEVICE_STATE_ACTIVE) else { return names };
        for i in 0..list.GetCount().unwrap_or(0) {
            let Ok(device) = list.Item(i) else { continue };
            let Ok(manager) = device.Activate::<IAudioSessionManager2>(CLSCTX_ALL, None) else { continue };
            let Ok(sessions) = manager.GetSessionEnumerator() else { continue };
            for j in 0..sessions.GetCount().unwrap_or(0) {
                let Ok(session) = sessions.GetSession(j) else { continue };
                if session.GetState().ok() != Some(AudioSessionStateActive) {
                    continue;
                }
                if let Some(name) = session.cast::<IAudioSessionControl2>().ok()
                    .and_then(|s| s.GetProcessId().ok()).and_then(process_name) {
                    names.insert(name);
                }
            }
        }
        names
    };
    let capture = active(eCapture);
    if capture.is_empty() {
        return capture;
    }
    capture.intersection(&active(eRender)).cloned().collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn time(hour: u32, second: u32) -> chrono::DateTime<Local> {
        Local.with_ymd_and_hms(2026, 12, 22, hour, 0, second).unwrap()
    }

    #[test]
    fn visibility_controls_sampling_without_stopping_background_usage() {
        let mut state = State::default();
        assert!(!state.running());
        state.enabled = true;
        assert!(state.running());
        assert_eq!(state.interval(), Duration::from_secs(5));
        state.visible = true;
        assert_eq!(state.interval(), Duration::from_secs(1));
        state.visible = false;
        assert!(state.running());
        assert_eq!(state.interval(), Duration::from_secs(5));
        state.display = false;
        assert!(!state.running());
    }

    #[test]
    fn gaps_are_daily_and_do_not_reclassify_old_time() {
        let mut day = Day { date: time(9, 0).format("%Y-%m-%d").to_string(), screen: 3000,
            used: 1000, version: 1, ..Default::default() };
        let empty = BTreeSet::new();
        for gap in [Gap::Desktop, Gap::Excluded, Gap::Other] {
            day.record(time(9, 1), Duration::from_millis(1500), &empty, gap);
        }
        day.record(time(9, 2), Duration::from_secs(1), &BTreeSet::from(["chrome".into()]), Gap::Excluded);
        let restored: Day = serde_json::from_slice(&serde_json::to_vec(&day).unwrap()).unwrap();
        assert_eq!(restored.snapshot(&empty, &empty)["gaps"], serde_json::json!({
            "desktop": 1500, "excluded": 1500, "other": 1500, "prior": 2000
        }));
        day.date.clear();
        day.record(time(9, 3), Duration::ZERO, &empty, Gap::Other);
        assert_eq!(day.desktop_ms + day.excluded_ms + day.other_ms, 0);
    }

    #[test]
    fn overlapping_apps_and_screen() {
        let mut day = Day::default();
        let mut sampler = Sampler::default();
        sampler.playing.insert(canonical("SodaMusic.exe"));
        sampler.playing.insert(canonical("Chrome 浏览器"));
        sampler.calls.insert(canonical("WeChat"));
        let mut options = Options::default();
        options.ignored.push("微信".into());
        let active = sampler.combine(BTreeSet::from([canonical("chrome.exe")]), &options);
        assert_eq!(active.len(), 2);
        day.record(time(9, 1), Duration::from_millis(1500), &active, Gap::Other);
        day.record(time(9, 2), Duration::from_millis(900), &active, Gap::Other);
        day.record(time(9, 4), Duration::from_secs(2), &BTreeSet::new(), Gap::Other);
        assert_eq!(day.used, 2400);
        assert_eq!(day.screen, 4400);
        assert_eq!(day.apps["chrome"], 2400);
        assert_eq!(day.apps["汽水音乐"], 2400);
        assert_eq!(day.hours[8..10], [500, 1900]);
        assert_eq!(day.snapshot(&sampler.playing, &sampler.calls)["used"], 2);
    }

    #[test]
    fn reading_without_input_and_suspend() {
        let mut state = State::default();
        assert!(!state.running());
        state.enabled = true;
        let mut day = Day::default();
        let chrome = BTreeSet::from(["chrome".into()]);
        for i in 1..=620 {
            assert!(state.running());
            day.record(time(9, 0) + chrono::Duration::seconds(i), Duration::from_secs(1), &chrome, Gap::Other);
        }
        assert_eq!(day.used, 620_000);
        state.display = false;
        assert!(!state.running());
        state.suspended = true;
        state.display = true;
        assert!(!state.running());
        state.suspended = false;
        assert!(state.running());
        day.record(time(11, 0), Duration::from_secs(600), &chrome, Gap::Other);
        assert_eq!(day.screen, 620_000);
        day.record(time(0, 1) + chrono::Duration::days(1), Duration::from_secs(2), &chrome, Gap::Other);
        assert_eq!(day.screen, 1000);
        assert_eq!(day.used, 1000);
        assert_eq!(day.hours[9], 0);
    }

    #[test]
    fn migrates_once_and_restores() {
        let mut day = Day::default();
        day.hours[8] = 9;
        day.apps.insert("Chrome".into(), 9);
        day.upgrade();
        let mut restored: Day = serde_json::from_str(&serde_json::to_string(&day).unwrap()).unwrap();
        restored.upgrade();
        assert_eq!(restored.used, 9000);
        assert_eq!(restored.apps["chrome"], 9000);
        assert_eq!(restored.screen, 0);
    }

    #[test]
    #[ignore = "需要本机运行 Chrome，并指定其窗口进程"]
    fn windows_chrome_process() {
        let pid = std::env::var("USAGE_CHROME_PID").unwrap().parse().unwrap();
        assert_eq!(process_name(pid).as_deref(), Some("chrome"));
    }
}
