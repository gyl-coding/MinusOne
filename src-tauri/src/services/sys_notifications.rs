use base64::Engine;
use parking_lot::{Condvar, Mutex};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use std::time::Duration;
use windows::core::{w, PCWSTR};
use windows::Foundation::{EventRegistrationToken, Size, TypedEventHandler};
use windows::Storage::Streams::DataReader;
use windows::UI::Notifications::Management::{
    UserNotificationListener, UserNotificationListenerAccessStatus,
};
use windows::UI::Notifications::{KnownNotificationBindings, NotificationKinds, UserNotification, UserNotificationChangedEventArgs};
use windows::Win32::Foundation::{BOOL, HWND, LPARAM, SIZE};
use windows::Win32::Graphics::Gdi::DeleteObject;
use windows::Win32::Storage::FileSystem::FILE_FLAGS_AND_ATTRIBUTES;
use windows::Win32::System::Com::{
    CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED, COINIT_MULTITHREADED,
};
use windows::Win32::System::Threading::{
    OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
};
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::{
    IShellItemImageFactory, SHCreateItemFromParsingName, SHGetFileInfoW, SHParseDisplayName,
    ShellExecuteW, SHFILEINFOW, SHGFI_ICON, SHGFI_LARGEICON, SHGFI_PIDL, SIIGBF_BIGGERSIZEOK,
    SIIGBF_ICONONLY,
};
use windows::Win32::UI::WindowsAndMessaging::{
    DestroyIcon, EnumWindows, GetClassNameW, GetWindowTextLengthW, GetForegroundWindow,
    GetWindowTextW, GetWindowThreadProcessId, IsIconic, IsWindowVisible, SetForegroundWindow,
    ShowWindowAsync, SW_RESTORE, SW_SHOW, SW_SHOWNORMAL,
};

const EPOCH_DIFF_100NS: i64 = 116_444_736_000_000_000;

#[derive(Debug, Clone)]
pub struct CapturedSystemNotification {
    pub notif_id: u32,
    pub app_id: String,
    pub app_name: String,
    pub app_icon: Option<String>,
    pub title: String,
    pub body: String,
    pub created_unix_ms: i64,
    pub is_new: bool,
}

type CaptureCallback = Arc<dyn Fn(CapturedSystemNotification) -> bool + Send + Sync + 'static>;
type AccessCallback = Arc<dyn Fn(String) + Send + Sync + 'static>;

pub struct SystemNotificationTakeoverService {
    tracked_groups: Mutex<std::collections::VecDeque<String>>,
    enabled: Arc<AtomicBool>,
    wake: Arc<(Mutex<u64>, Condvar)>,
    icon_cache: Arc<Mutex<HashMap<String, String>>>,
    last_access_status: Arc<Mutex<String>>,
    started: AtomicBool,
}

impl SystemNotificationTakeoverService {
    pub fn new() -> Self {
        Self {
            tracked_groups: Mutex::default(),
            enabled: Arc::new(AtomicBool::new(false)),
            wake: Arc::new((Mutex::new(0), Condvar::new())),
            icon_cache: Arc::new(Mutex::new(HashMap::new())),
            last_access_status: Arc::new(Mutex::new("unknown".to_string())),
            started: AtomicBool::new(false),
        }
    }

    pub fn last_status(&self) -> String {
        self.last_access_status.lock().clone()
    }

    pub fn track_group(&self, key: &str) {
        let mut groups = self.tracked_groups.lock();
        groups.retain(|k| k != key);
        groups.push_front(key.to_owned());
        groups.truncate(128);
    }

    pub fn take_foreground_group(&self, target: isize) -> Option<String> {
        if self.tracked_groups.lock().is_empty() { return None; }
        let hwnd = HWND(target as _);
        let mut pid = 0;
        unsafe {
            if GetForegroundWindow() != hwnd || !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                return None;
            }
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
        }
        let id = window_app_id(hwnd).or_else(|| process_app_id(pid))?;
        self.take_app_group(&id)
    }

    fn take_app_group(&self, id: &str) -> Option<String> {
        let key = system_group_key(id);
        let mut groups = self.tracked_groups.lock();
        let pos = groups.iter().position(|k| *k == key)?;
        groups.remove(pos)
    }

    pub fn set_enabled(&self, enabled: bool) {
        self.enabled.store(enabled, Ordering::SeqCst);
        let (lock, cv) = &*self.wake;
        let mut seq = lock.lock();
        *seq = seq.wrapping_add(1);
        cv.notify_all();
    }

    pub fn start(&self, app: tauri::AppHandle, on_captured: CaptureCallback, on_access: AccessCallback,
        filter: Arc<dyn Fn(&str, &str) -> Option<bool> + Send + Sync>) {
        if self.started.swap(true, Ordering::SeqCst) {
            return;
        }
        let enabled = self.enabled.clone();
        let wake = self.wake.clone();
        let icon_cache = self.icon_cache.clone();
        let last_access = self.last_access_status.clone();

        let _ = std::thread::Builder::new()
            .name("m1-sys-notify".to_string())
            .spawn(move || {
                unsafe {
                    let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                }

                let mut seen_set: HashSet<u32> = HashSet::new();
                let mut was_enabled = false;
                let mut enabled_since = 0;
                let mut requested_once = false;
                let mut _subscription: Option<NotificationSubscription> = None;
                let mut tried = false;

                let report_status = |status: &str, force: bool| {
                    let changed = {
                        let mut st = last_access.lock();
                        if force || *st != status {
                            *st = status.to_string();
                            true
                        } else {
                            false
                        }
                    };
                    if changed {
                        if matches!(status, "unavailable" | "denied") {
                            crate::log::warn(format!(
                                "系统通知接管状态异常：{status}（请确认系统通知访问权限已开启）"
                            ));
                        }
                        on_access(status.to_string());
                    }
                };

                loop {
                    if !enabled.load(Ordering::SeqCst) {
                        _subscription = None;
                        tried = false;
                        was_enabled = false;
                        requested_once = false;
                        let (lock, cv) = &*wake;
                        let mut seq = lock.lock();
                        if !enabled.load(Ordering::SeqCst) {
                            cv.wait(&mut seq);
                        }
                        continue;
                    }

                    let just_enabled = !was_enabled;
                    if just_enabled {
                        enabled_since = chrono::Utc::now().timestamp_millis();
                    }
                    let observed = *wake.0.lock();
                    was_enabled = true;

                    let Ok(listener) = UserNotificationListener::Current() else {
                        _subscription = None;
                        tried = false;
                        report_status("unavailable", just_enabled);
                        wait_interruptible(&wake, observed, Duration::from_secs(5));
                        continue;
                    };

                    let mut status = listener
                        .GetAccessStatus()
                        .unwrap_or(UserNotificationListenerAccessStatus::Unspecified);

                    if status == UserNotificationListenerAccessStatus::Unspecified
                        || (just_enabled && !requested_once && status != UserNotificationListenerAccessStatus::Allowed)
                    {
                        requested_once = true;
                        if let Ok(op) = listener.RequestAccessAsync() {
                            if let Ok(res) = op.get() {
                                status = res;
                            }
                        }
                    }

                    match status {
                        UserNotificationListenerAccessStatus::Allowed => {
                            report_status("allowed", just_enabled);
                            if !tried {
                                tried = true;
                                _subscription = NotificationSubscription::on_ui_thread(&app, wake.clone());
                            }
                        }
                        UserNotificationListenerAccessStatus::Denied => {
                            _subscription = None;
                            tried = false;
                            report_status("denied", just_enabled);
                            wait_interruptible(&wake, observed, Duration::from_millis(2500));
                            continue;
                        }
                        _ => {
                            _subscription = None;
                            tried = false;
                            report_status("unspecified", just_enabled);
                            wait_interruptible(&wake, observed, Duration::from_millis(2500));
                            continue;
                        }
                    }

                    if let Ok(op) = listener.GetNotificationsAsync(NotificationKinds::Toast) {
                        if let Ok((list, count)) = op.get().and_then(|list| list.Size().map(|count| (list, count))) {
                            let mut current = HashSet::new();
                            let mut captured = Vec::new();
                            for i in 0..count {
                                let Ok(un) = list.GetAt(i) else {
                                    continue;
                                };
                                let id = un.Id().unwrap_or(0);
                                if id == 0 || !current.insert(id) || seen_set.contains(&id) {
                                    continue;
                                }

                                if let Some(item) = extract_notification(&un, &icon_cache, enabled_since, &*filter) {
                                    captured.push(item);
                                }
                            }
                            // 按当前快照去重，避免旧通知被循环收录。
                            if current.len() == count as usize {
                                seen_set = current;
                            } else {
                                // 读取不完整时保留旧记录，避免下次扫描重复投递。
                                seen_set.extend(current);
                            }
                            if !captured.is_empty() {
                                captured.sort_by_key(|c| c.created_unix_ms);
                                for item in captured {
                                    if !enabled.load(Ordering::SeqCst) {
                                        break;
                                    }
                                    let id = item.notif_id;
                                    // 仅撤下已由窗口接收的新消息，保留历史记录和投递失败的通知。
                                    if on_captured(item) {
                                        if listener.RemoveNotification(id).is_err() {
                                            crate::log::warn("撤下 Windows 通知失败，原生横幅可能仍然显示");
                                        }
                                    }
                                }
                            }
                        }
                    }

                    // 事件优先唤醒，未收到事件时也每 500 毫秒补查一次。
                    wait_interruptible(&wake, observed, Duration::from_millis(500));
                }

                #[allow(unreachable_code)]
                unsafe {
                    CoUninitialize();
                }
            });
    }

    /// Best-effort cleanup of any remaining OS notifications for the given AUMID.
    pub fn clear_app_notifications(&self, app_id: &str) {
        #[cfg(feature = "im-reminders")]
        if app_id.starts_with("plugin.wechat:") || super::im_reminders::PLUGINS.iter().any(|p| p.id == app_id) { return; }
        let target = app_id.trim().to_ascii_lowercase();
        if target.is_empty() {
            return;
        }
        let _ = std::thread::Builder::new()
            .name("m1-sys-ntf-clr".to_string())
            .spawn(move || {
                unsafe {
                    let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                }
                if let Ok(listener) = UserNotificationListener::Current() {
                    if listener.GetAccessStatus().ok()
                        == Some(UserNotificationListenerAccessStatus::Allowed)
                    {
                        if let Ok(op) = listener.GetNotificationsAsync(NotificationKinds::Toast) {
                            if let Ok(list) = op.get() {
                                let count = list.Size().unwrap_or(0);
                                for i in 0..count {
                                    if let Ok(un) = list.GetAt(i) {
                                        let id = un.Id().unwrap_or(0);
                                        let aumid = un
                                            .AppInfo()
                                            .and_then(|a| a.AppUserModelId())
                                            .map(|h| h.to_string().to_ascii_lowercase())
                                            .unwrap_or_default();
                                        if id != 0 && aumid == target {
                                            let _ = listener.RemoveNotification(id);
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
                unsafe {
                    CoUninitialize();
                }
            });
    }
}

struct NotificationSubscription(UserNotificationListener, EventRegistrationToken);

impl NotificationSubscription {
    fn on_ui_thread(app: &tauri::AppHandle, wake: Arc<(Mutex<u64>, Condvar)>) -> Option<Self> {
        // 只把事件注册交给窗口线程，通知枚举和图标处理仍在工作线程。
        let (tx, rx) = std::sync::mpsc::sync_channel(1);
        let warn = |reason: String| {
            let package = if crate::storage::detect_is_msix_packaged() { "MSIX" } else { "非打包应用" };
            crate::log::warn(format!(
                "通知事件注册失败：{reason}；应用={package}，通知访问权限=已允许，改用 500 毫秒轮询"
            ));
        };
        if let Err(err) = app.run_on_main_thread(move || {
            let sub = UserNotificationListener::Current()
                .map_err(|e| format!("UI 线程获取监听器失败：{e}"))
                .and_then(|listener| Self::attach(&listener, wake));
            let _ = tx.send(sub);
        }) {
            warn(format!("投递到 UI 线程失败：{err}"));
            return None;
        }
        match rx.recv_timeout(Duration::from_secs(2)) {
            Ok(Ok(sub)) => Some(sub),
            Ok(Err(reason)) => { warn(reason); None }
            Err(err) => { warn(format!("等待 UI 线程返回失败（限时 2 秒）：{err}")); None }
        }
    }

    fn attach(listener: &UserNotificationListener, wake: Arc<(Mutex<u64>, Condvar)>) -> Result<Self, String> {
        let handler = TypedEventHandler::<UserNotificationListener, UserNotificationChangedEventArgs>::new(
            move |_, _| {
                let mut seq = wake.0.lock();
                *seq = seq.wrapping_add(1);
                wake.1.notify_one();
                Ok(())
            },
        );
        listener.NotificationChanged(&handler)
            .map(|token| Self(listener.clone(), token))
            .map_err(|e| format!("UI 线程 UserNotificationListener.NotificationChanged：{e}"))
    }
}

impl Drop for NotificationSubscription {
    fn drop(&mut self) {
        let _ = self.0.RemoveNotificationChanged(self.1);
    }
}

fn wait_interruptible(wake: &(Mutex<u64>, Condvar), observed: u64, dur: Duration) {
    let (lock, cv) = wake;
    let mut seq = lock.lock();
    if *seq == observed {
        let _ = cv.wait_for(&mut seq, dur);
    }
}

fn should_popup(created: Option<i64>, enabled_since: i64) -> bool {
    created.is_some_and(|ms| ms >= enabled_since)
}

#[test]
fn only_new_notifications_popup() {
    assert!(!should_popup(None, 100));
    assert!(!should_popup(Some(99), 100));
    assert!(should_popup(Some(100), 100));
    assert!(should_popup(Some(101), 100));
}

fn extract_notification(
    un: &UserNotification,
    icon_cache: &Arc<Mutex<HashMap<String, String>>>,
    enabled_since: i64,
    filter: &dyn Fn(&str, &str) -> Option<bool>,
) -> Option<CapturedSystemNotification> {
    let id = un.Id().unwrap_or(0);
    let now_ms = chrono::Utc::now().timestamp_millis();
    let created_unix_ms = un
        .CreationTime()
        .ok()
        .map(|dt| (dt.UniversalTime - EPOCH_DIFF_100NS) / 10_000)
        .filter(|&ms| ms > 946_684_800_000); // > 2000-01-01

    let app_info = un.AppInfo().ok();
    let raw_app_id = app_info
        .as_ref()
        .and_then(|a| a.AppUserModelId().ok())
        .map(|h| h.to_string())
        .unwrap_or_default();
    let raw_app_name = app_info
        .as_ref()
        .and_then(|a| a.DisplayInfo().ok())
        .and_then(|d| d.DisplayName().ok())
        .map(|h| h.to_string())
        .unwrap_or_default();

    let lower_id = raw_app_id.to_ascii_lowercase();
    if lower_id.contains("minusone")
        || raw_app_name.contains("MinusOne")
        || raw_app_name.contains("灵动负一屏")
    {
        return None;
    }

    let app_id = if !raw_app_id.trim().is_empty() {
        raw_app_id.trim().to_string()
    } else if !raw_app_name.trim().is_empty() {
        raw_app_name.trim().to_string()
    } else {
        "windows.system".to_string()
    };

    let app_name = if !raw_app_name.trim().is_empty() {
        raw_app_name.trim().to_string()
    } else {
        derive_app_name_from_id(&app_id)
    };

    // None 跳过该应用，Some(false) 仅接收提醒，不读取通知文本。
    let read_text = filter(&app_id, &app_name)?;
    let mut texts: Vec<String> = Vec::new();
    if let Some(notif) = read_text.then(|| un.Notification().ok()).flatten() {
        if let Ok(visual) = notif.Visual() {
            if let Ok(binding_name) = KnownNotificationBindings::ToastGeneric() {
                if let Ok(binding) = visual.GetBinding(&binding_name) {
                    if let Ok(elems) = binding.GetTextElements() {
                        let n = elems.Size().unwrap_or(0);
                        for i in 0..n {
                            if let Ok(el) = elems.GetAt(i) {
                                if let Ok(txt) = el.Text() {
                                    let s = txt.to_string();
                                    let trimmed = s.trim();
                                    if !trimmed.is_empty() {
                                        texts.push(trimmed.to_string());
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    let (title, body) = match texts.len() {
        0 => (String::new(), "收到一条新通知".to_string()),
        1 => (String::new(), texts[0].clone()),
        _ => (texts[0].clone(), texts[1..].join(" · ")),
    };

    let cache_key = app_id.to_ascii_lowercase();
    let app_icon = {
        let cached = icon_cache.lock().get(&cache_key).cloned();
        match cached {
            Some(v) => Some(v),
            None => {
                let extracted =
                    extract_app_logo_data_url(app_info.as_ref(), &app_id, &app_name);
                if let Some(ref url) = extracted {
                    let mut map = icon_cache.lock();
                    if map.len() > 256 {
                        map.clear();
                    }
                    map.insert(cache_key, url.clone());
                }
                extracted
            }
        }
    };

    Some(CapturedSystemNotification {
        notif_id: id,
        app_id,
        app_name,
        app_icon,
        title,
        body,
        // 启用前已有或时间未知的通知只补入列表，防止重启时弹出历史消息。
        is_new: should_popup(created_unix_ms, enabled_since),
        created_unix_ms: created_unix_ms.unwrap_or(now_ms),
    })
}

fn derive_app_name_from_id(app_id: &str) -> String {
    let before_bang = app_id.split('!').next().unwrap_or(app_id);
    let last_seg = before_bang
        .rsplit(|c| c == '\\' || c == '/')
        .next()
        .unwrap_or(before_bang);
    let stem = last_seg
        .strip_suffix(".exe")
        .or_else(|| last_seg.strip_suffix(".EXE"))
        .unwrap_or(last_seg);
    let trimmed = stem.trim();
    if trimmed.is_empty() {
        "系统通知".to_string()
    } else {
        trimmed.to_string()
    }
}

fn extract_app_logo_data_url(
    app_info: Option<&windows::ApplicationModel::AppInfo>,
    app_id: &str,
    app_name: &str,
) -> Option<String> {
    // 1. Official Windows Shell AppsFolder icon on STA (works for UWP, MSIX, Win32, Electron, Chrome, WeChat, Antigravity)
    if let Some(url) = extract_shell_icon_on_sta(app_id, app_name) {
        return Some(url);
    }

    // 2. UWP / MSIX AppInfo.DisplayInfo().GetLogo stream
    if let Some(info) = app_info {
        if let Ok(display) = info.DisplayInfo() {
            if let Ok(stream_ref) = display.GetLogo(Size {
                Width: 64.0,
                Height: 64.0,
            }) {
                if let Ok(open_op) = stream_ref.OpenReadAsync() {
                    if let Ok(stream) = open_op.get() {
                        let size = stream.Size().unwrap_or(0).min(512 * 1024) as u32;
                        if size > 0 {
                            if let Ok(reader) = DataReader::CreateDataReader(&stream) {
                                if let Ok(load_op) = reader.LoadAsync(size) {
                                    if let Ok(loaded) = load_op.get() {
                                        if loaded > 0 {
                                            let mut buf = vec![0u8; loaded as usize];
                                            if reader.ReadBytes(&mut buf).is_ok() {
                                                if let Some(url) = bytes_to_png_data_url(&buf) {
                                                    return Some(url);
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    None
}

fn extract_shell_icon_on_sta(app_id: &str, app_name: &str) -> Option<String> {
    let app_id_owned = app_id.trim().to_string();
    let app_name_owned = app_name.trim().to_string();
    if app_id_owned.is_empty() && app_name_owned.is_empty() {
        return None;
    }

    std::thread::Builder::new()
        .name("m1-ntf-icon-sta".to_string())
        .spawn(move || {
            unsafe {
                let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            }
            let result = extract_shell_icon_sta_inner(&app_id_owned, &app_name_owned);
            unsafe {
                CoUninitialize();
            }
            result
        })
        .ok()?
        .join()
        .ok()
        .flatten()
}

fn extract_shell_icon_sta_inner(app_id: &str, app_name: &str) -> Option<String> {
    // 1a. shell:AppsFolder\<app_id> via IShellItemImageFactory (64x64 crisp RGBA)
    if !app_id.is_empty() {
        let parsing_name = format!("shell:AppsFolder\\{app_id}");
        if let Some(url) = extract_shell_parsing_name_icon(&parsing_name) {
            return Some(url);
        }
    }

    // 1b. Expanded KnownFolder / executable path directly from app_id
    if let Some(expanded) = expand_known_folder_path(app_id) {
        let p = Path::new(&expanded);
        if p.exists() {
            if let Some(url) = crate::services::native_data::extract_file_icon_png_data_url(p) {
                return Some(url);
            }
        }
    }

    // 1c. Running top-level window's executable path matching app_id / app_name
    if let Some(exe_path) = find_running_process_exe_path(app_id, app_name) {
        if exe_path.exists() {
            if let Some(url) = crate::services::native_data::extract_file_icon_png_data_url(&exe_path) {
                return Some(url);
            }
        }
    }

    // 1d. Start Menu .lnk shortcut matching app_name or exe stem
    if let Some(lnk_path) = find_start_menu_shortcut(app_id, app_name) {
        if let Some(url) = crate::services::native_data::extract_file_icon_png_data_url(&lnk_path) {
            return Some(url);
        }
    }

    None
}

fn extract_shell_parsing_name_icon(parsing_name: &str) -> Option<String> {
    let wide: Vec<u16> = parsing_name
        .encode_utf16()
        .chain(std::iter::once(0))
        .collect();
    unsafe {
        if let Ok(factory) = SHCreateItemFromParsingName::<_, _, IShellItemImageFactory>(
            PCWSTR(wide.as_ptr()),
            None,
        ) {
            if let Ok(hbm) = factory.GetImage(
                SIZE { cx: 64, cy: 64 },
                SIIGBF_BIGGERSIZEOK | SIIGBF_ICONONLY,
            ) {
                let res = crate::services::native_data::hbitmap_to_png_data_url(hbm);
                let _ = DeleteObject(hbm);
                if res.is_some() {
                    return res;
                }
            }
        }

        let mut pidl: *mut ITEMIDLIST = std::ptr::null_mut();
        if SHParseDisplayName(PCWSTR(wide.as_ptr()), None, &mut pidl, 0, None).is_ok()
            && !pidl.is_null()
        {
            let mut shfi = SHFILEINFOW::default();
            let got = SHGetFileInfoW(
                PCWSTR(pidl as *const u16),
                FILE_FLAGS_AND_ATTRIBUTES(0),
                Some(&mut shfi),
                std::mem::size_of::<SHFILEINFOW>() as u32,
                SHGFI_PIDL | SHGFI_ICON | SHGFI_LARGEICON,
            );
            CoTaskMemFree(Some(pidl as *const _));
            if got != 0 && !shfi.hIcon.0.is_null() {
                let res = crate::services::native_data::hicon_to_png_data_url(shfi.hIcon);
                let _ = DestroyIcon(shfi.hIcon);
                if res.is_some() {
                    return res;
                }
            }
        }
    }
    None
}

fn find_start_menu_shortcut(app_id: &str, app_name: &str) -> Option<PathBuf> {
    let mut targets: Vec<String> = Vec::new();
    let name_low = app_name.trim().to_ascii_lowercase();
    if name_low.len() >= 2 {
        targets.push(name_low);
    }
    let stem = derive_app_name_from_id(app_id).to_ascii_lowercase();
    if stem.len() >= 2 && !targets.contains(&stem) {
        targets.push(stem);
    }
    if targets.is_empty() {
        return None;
    }

    let mut roots = Vec::new();
    if let Ok(appdata) = std::env::var("APPDATA") {
        roots.push(PathBuf::from(appdata).join(r"Microsoft\Windows\Start Menu\Programs"));
    }
    if let Ok(progdata) = std::env::var("ProgramData") {
        roots.push(PathBuf::from(progdata).join(r"Microsoft\Windows\Start Menu\Programs"));
    }

    for root in roots {
        if let Some(found) = scan_lnk_dir(&root, &targets, 0) {
            return Some(found);
        }
    }
    None
}

fn scan_lnk_dir(dir: &Path, targets: &[String], depth: usize) -> Option<PathBuf> {
    if depth > 3 {
        return None;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return None;
    };
    let mut subdirs = Vec::new();
    for entry in entries.flatten() {
        let p = entry.path();
        if p.is_dir() {
            subdirs.push(p);
            continue;
        }
        if p.extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("lnk"))
            .unwrap_or(false)
        {
            if let Some(stem) = p.file_stem().and_then(|s| s.to_str()) {
                let s_low = stem.trim().to_ascii_lowercase();
                if targets.iter().any(|t| s_low == *t) {
                    return Some(p);
                }
            }
        }
    }
    for sub in subdirs {
        if let Some(found) = scan_lnk_dir(&sub, targets, depth + 1) {
            return Some(found);
        }
    }
    None
}

fn bytes_to_png_data_url(buf: &[u8]) -> Option<String> {
    if buf.len() >= 8 && &buf[..8] == b"\x89PNG\r\n\x1a\n" {
        let b64 = base64::engine::general_purpose::STANDARD.encode(buf);
        return Some(format!("data:image/png;base64,{b64}"));
    }
    let img = image::load_from_memory(buf).ok()?;
    let mut out = std::io::Cursor::new(Vec::new());
    img.write_to(&mut out, image::ImageFormat::Png).ok()?;
    let b64 = base64::engine::general_purpose::STANDARD.encode(out.into_inner());
    Some(format!("data:image/png;base64,{b64}"))
}

fn expand_known_folder_path(app_id: &str) -> Option<String> {
    let trimmed = app_id.split('!').next().unwrap_or(app_id).trim();
    if trimmed.is_empty() {
        return None;
    }
    if Path::new(trimmed).is_absolute() {
        return Some(trimmed.to_string());
    }
    let upper = trimmed.to_ascii_uppercase();
    let mappings: [(&str, Option<String>); 8] = [
        (
            "{6D809377-6AF0-444B-8957-A3773F02200E}",
            std::env::var("ProgramFiles").ok(),
        ),
        (
            "{7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E}",
            std::env::var("ProgramFiles(x86)").ok(),
        ),
        (
            "{F1B32785-6FBA-4FCF-9D55-7B8E7F157091}",
            std::env::var("LOCALAPPDATA").ok(),
        ),
        (
            "{3EB685DB-65F9-4CF6-A03A-E3EF65729F3D}",
            std::env::var("APPDATA").ok(),
        ),
        (
            "{62AB5D82-FDC1-4DC3-A9DD-070D1D495D97}",
            std::env::var("ProgramData").ok(),
        ),
        (
            "{F38BF404-1D43-42F2-9305-67DE0B28FC23}",
            std::env::var("SystemRoot").ok(),
        ),
        (
            "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}",
            std::env::var("SystemRoot")
                .ok()
                .map(|r| format!("{r}\\System32")),
        ),
        (
            "{D65231B0-B2F1-4857-A4CE-A8E7C6EA7D27}",
            std::env::var("SystemRoot")
                .ok()
                .map(|r| format!("{r}\\SysWOW64")),
        ),
    ];
    for (guid, base_opt) in mappings {
        if upper.starts_with(guid) {
            if let Some(base) = base_opt {
                let rest = &trimmed[guid.len()..];
                return Some(format!("{base}{rest}"));
            }
        }
    }
    None
}

pub fn activate_or_launch_app(app_id: &str, app_name: &str) {
    let app_id_owned = app_id.trim().to_string();
    let app_name_owned = app_name.trim().to_string();
    if app_id_owned.is_empty() && app_name_owned.is_empty() {
        return;
    }

    let _ = std::thread::Builder::new()
        .name("m1-open-app".to_string())
        .spawn(move || {
            #[cfg(feature = "im-reminders")]
            if app_id_owned.starts_with("plugin.wechat:") {
                super::im_reminders::activate_instance(&app_id_owned);
                return;
            }
            #[cfg(feature = "im-reminders")]
            match super::im_reminders::notification_plugin(&app_id_owned, &app_name_owned) {
                Some("plugin.qq") => {
                    if !super::im_reminders::qq::activate() {
                        crate::log::warn("未能通过 QQ 托盘唤起主窗口");
                    }
                    return;
                }
                Some("plugin.telegram" | "plugin.wecom" | "plugin.feishu") => {
                    // 闪烁提醒只有插件 ID，系统通知则沿用 Windows 提供的应用标识。
                    let id = match app_id_owned.as_str() {
                        "plugin.telegram" => "Telegram.TelegramDesktop",
                        other => other,
                    };
                    if !shell_execute_open(&format!("shell:AppsFolder\\{id}")) {
                        crate::log::warn("无法从 Windows 应用列表打开通知来源");
                    }
                    return;
                }
                _ => {}
            }
            #[cfg(feature = "im-reminders")]
            if let Some((exe, protocol)) = super::im_reminders::activation(&app_id_owned, &app_name_owned) {
                // 没有关联进程的系统通知只能按应用打开，避免按窗口标题选中其他账号。
                if exe == "Weixin" {
                    if !super::im_reminders::open_wechat_protocol() {
                        crate::log::warn("微信协议调用失败");
                    }
                    return;
                }
                // 钉钉关闭到托盘后主窗口隐藏，优先按主窗口类名恢复。
                if exe == "DingTalk" && super::im_reminders::dingtalk::activate_main() {
                    return;
                }
                if try_activate_existing_window(exe, &app_name_owned) || shell_execute_open(protocol) {
                    return;
                }
                if super::im_reminders::PLUGINS.iter().any(|p| p.id == app_id_owned) { return; }
            }
            if try_activate_existing_window(&app_id_owned, &app_name_owned) {
                return;
            }

            if !app_id_owned.is_empty() {
                let apps_folder_target = format!("shell:AppsFolder\\{app_id_owned}");
                if shell_execute_open(&apps_folder_target) {
                    return;
                }
                if let Some(expanded) = expand_known_folder_path(&app_id_owned) {
                    if Path::new(&expanded).exists() && shell_execute_open(&expanded) {
                        return;
                    }
                }
            }
        });
}

pub fn open_windows_notification_settings(banners: bool) {
    let _ = std::thread::Builder::new()
        .name("m1-ntf-settings".to_string())
        .spawn(move || {
            let uri = if banners { "ms-settings:notifications" } else { "ms-settings:privacy-notifications" };
            let _ = shell_execute_open(uri);
        });
}

fn shell_execute_open(target: &str) -> bool {
    let wide: Vec<u16> = target.encode_utf16().chain(std::iter::once(0)).collect();
    unsafe {
        let res = ShellExecuteW(
            None,
            w!("open"),
            PCWSTR(wide.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        );
        (res.0 as isize) > 32
    }
}

struct WindowMatchCtx {
    self_pid: u32,
    exe_stem_lower: String,
    aumid_base_lower: String,
    app_name_lower: String,
    matched_hwnd: Option<HWND>,
    matched_exe_path: Option<PathBuf>,
}

fn find_running_process_exe_path(app_id: &str, app_name: &str) -> Option<PathBuf> {
    let before_bang = app_id.split('!').next().unwrap_or(app_id);
    let last_seg = before_bang
        .rsplit(|c| c == '\\' || c == '/')
        .next()
        .unwrap_or(before_bang);
    let exe_stem = last_seg
        .strip_suffix(".exe")
        .or_else(|| last_seg.strip_suffix(".EXE"))
        .unwrap_or(last_seg)
        .trim()
        .to_ascii_lowercase();

    let mut ctx = WindowMatchCtx {
        self_pid: std::process::id(),
        exe_stem_lower: exe_stem,
        aumid_base_lower: before_bang.trim().to_ascii_lowercase(),
        app_name_lower: app_name.trim().to_ascii_lowercase(),
        matched_hwnd: None,
        matched_exe_path: None,
    };

    unsafe {
        let _ = EnumWindows(
            Some(enum_window_match_proc),
            LPARAM(&mut ctx as *mut WindowMatchCtx as isize),
        );
    }
    ctx.matched_exe_path
}

/// 隐藏和最小化窗口可能需要几个消息循环才能恢复。只在后台唤起线程等待。
pub(crate) fn focus_app_window(hwnd: HWND) -> bool {
    focus_window(hwnd, true)
}

#[cfg(feature = "im-reminders")]
pub(crate) fn focus_visible_window(hwnd: HWND) -> bool {
    focus_window(hwnd, false)
}

fn focus_window(hwnd: HWND, allow_show: bool) -> bool {
    unsafe {
        let mut pid = 0;
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 { return false; }
        if !allow_show && !IsWindowVisible(hwnd).as_bool() { return false; }
        if IsIconic(hwnd).as_bool() {
            let _ = ShowWindowAsync(hwnd, SW_RESTORE);
        } else if allow_show && !IsWindowVisible(hwnd).as_bool() {
            let _ = ShowWindowAsync(hwnd, SW_SHOW);
        }
        for wait in [0, 20, 40, 80, 120] {
            if wait > 0 { std::thread::sleep(Duration::from_millis(wait)); }
            let mut current = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut current));
            if current != pid { return false; }
            if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() { continue; }
            if GetForegroundWindow() == hwnd { return true; }
            let _ = SetForegroundWindow(hwnd);
            if GetForegroundWindow() == hwnd { return true; }
        }
    }
    false
}

fn try_activate_existing_window(app_id: &str, app_name: &str) -> bool {
    let before_bang = app_id.split('!').next().unwrap_or(app_id);
    let last_seg = before_bang
        .rsplit(|c| c == '\\' || c == '/')
        .next()
        .unwrap_or(before_bang);
    let exe_stem = last_seg
        .strip_suffix(".exe")
        .or_else(|| last_seg.strip_suffix(".EXE"))
        .unwrap_or(last_seg)
        .trim()
        .to_ascii_lowercase();

    let mut ctx = WindowMatchCtx {
        self_pid: std::process::id(),
        exe_stem_lower: exe_stem,
        aumid_base_lower: before_bang.trim().to_ascii_lowercase(),
        app_name_lower: app_name.trim().to_ascii_lowercase(),
        matched_hwnd: None,
        matched_exe_path: None,
    };

    unsafe {
        let _ = EnumWindows(
            Some(enum_window_match_proc),
            LPARAM(&mut ctx as *mut WindowMatchCtx as isize),
        );
        if let Some(hwnd) = ctx.matched_hwnd {
            return focus_app_window(hwnd);
        }
    }
    false
}

unsafe extern "system" fn enum_window_match_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let ctx = &mut *(lparam.0 as *mut WindowMatchCtx);
    if !IsWindowVisible(hwnd).as_bool() {
        return BOOL(1);
    }
    let title_len = GetWindowTextLengthW(hwnd);
    if title_len <= 0 {
        return BOOL(1);
    }

    let mut pid: u32 = 0;
    GetWindowThreadProcessId(hwnd, Some(&mut pid));
    if pid == 0 || pid == ctx.self_pid {
        return BOOL(1);
    }

    let mut cls_buf = [0u16; 64];
    let cls_len = GetClassNameW(hwnd, &mut cls_buf) as usize;
    let cls = String::from_utf16_lossy(&cls_buf[..cls_len]);
    if cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" {
        return BOOL(1);
    }

    let proc_path = query_process_exe_path(pid);
    let proc_stem = proc_path
        .as_deref()
        .and_then(|p| p.file_stem())
        .map(|s| s.to_string_lossy().to_ascii_lowercase())
        .unwrap_or_default();
    let mut title_buf = vec![0u16; (title_len as usize) + 2];
    let read_len = GetWindowTextW(hwnd, &mut title_buf) as usize;
    let title_lower = String::from_utf16_lossy(&title_buf[..read_len])
        .trim()
        .to_ascii_lowercase();

    let mut matched = false;
    if !proc_stem.is_empty() {
        if ctx.exe_stem_lower.len() >= 2 && proc_stem == ctx.exe_stem_lower {
            matched = true;
        } else if proc_stem.len() >= 3 && ctx.aumid_base_lower.contains(&proc_stem) {
            matched = true;
        } else if ctx.app_name_lower.len() >= 2 && proc_stem == ctx.app_name_lower {
            matched = true;
        }
    }
    if !matched && ctx.app_name_lower.len() >= 2 {
        if title_lower == ctx.app_name_lower
            || title_lower.ends_with(&format!(" - {}", ctx.app_name_lower))
            || title_lower.ends_with(&format!(" — {}", ctx.app_name_lower))
        {
            matched = true;
        }
    }

    if matched {
        ctx.matched_hwnd = Some(hwnd);
        ctx.matched_exe_path = proc_path;
        return BOOL(0);
    }
    BOOL(1)
}

pub(crate) fn system_group_key(id: &str) -> String {
    format!("sysapp:{}", id.trim().to_ascii_lowercase())
}

// 系统时钟等应用的前台窗口可能属于共享宿主，应用标识应先从窗口本身读取。
fn window_app_id(hwnd: HWND) -> Option<String> {
    use windows::Win32::Storage::EnhancedStorage::PKEY_AppUserModel_ID;
    use windows::Win32::UI::Shell::PropertiesSystem::{IPropertyStore, SHGetPropertyStoreForWindow};
    unsafe {
        let initialized = CoInitializeEx(None, COINIT_MULTITHREADED).is_ok();
        let id = SHGetPropertyStoreForWindow::<_, IPropertyStore>(hwnd)
            .and_then(|store| store.GetValue(&PKEY_AppUserModel_ID))
            .and_then(|value| windows::core::BSTR::try_from(&value))
            .ok()
            .map(|s| s.to_string())
            .filter(|s| !s.trim().is_empty());
        if initialized { CoUninitialize(); }
        id
    }
}

fn process_app_id(pid: u32) -> Option<String> {
    use windows::Win32::Storage::Packaging::Appx::GetApplicationUserModelId;
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 256];
        let mut len = buf.len() as u32;
        let result = GetApplicationUserModelId(process, &mut len, windows::core::PWSTR(buf.as_mut_ptr()));
        let _ = windows::Win32::Foundation::CloseHandle(process);
        if result.is_err() || len <= 1 { return None; }
        String::from_utf16(buf.get(..len as usize - 1)?).ok()
    }
}

pub(crate) fn query_process_exe_path(pid: u32) -> Option<PathBuf> {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 512];
        let mut len = buf.len() as u32;
        let ok = QueryFullProcessImageNameW(
            h,
            PROCESS_NAME_WIN32,
            windows::core::PWSTR(buf.as_mut_ptr()),
            &mut len,
        )
        .is_ok();
        let _ = windows::Win32::Foundation::CloseHandle(h);
        if !ok || len == 0 {
            return None;
        }
        let path_str = String::from_utf16_lossy(&buf[..len as usize]);
        Some(PathBuf::from(path_str))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn opened_app_clears_only_its_exact_notification_group() {
        let s = SystemNotificationTakeoverService::new();
        let clock = "Microsoft.WindowsAlarms_8wekyb3d8bbwe!App";
        let key = system_group_key(clock);
        s.track_group(&key);
        s.track_group(&key);
        s.track_group("sysapp:other");
        assert!(s.take_app_group("Microsoft.WindowsAlarms_8wekyb3d8bbwe!Other").is_none());
        assert_eq!(s.take_app_group(&clock.to_uppercase()), Some(key));
        assert!(s.take_app_group(clock).is_none());
        assert_eq!(s.take_app_group("Other").as_deref(), Some("sysapp:other"));
    }

    #[test]
    #[ignore = "需要真实的时钟宿主窗口，校验窗口标识和通知分组"]
    fn clock_frame_matches_system_notification() {
        let handle = std::env::var("M1_CLOCK_FRAME").unwrap().parse::<isize>().unwrap();
        let id = window_app_id(HWND(handle as _)).unwrap();
        let key = system_group_key("Microsoft.WindowsAlarms_8wekyb3d8bbwe!App");
        let s = SystemNotificationTakeoverService::new();
        let banners = crate::notification::NotificationService::new();
        let settings = crate::models::AppSettings::create_default();
        let group = banners.enqueue_rich(&settings, false, "计时结束", "5秒", "sysapp", "时钟",
            Some(&key), Some(id.clone()), None, 0, true).unwrap();
        s.track_group(&group);
        assert!(banners.has_active_banners());
        let opened = s.take_app_group(&id).unwrap();
        assert!(banners.remove_group(&opened).is_some());
        assert!(!banners.has_active_banners());
        assert!(banners.drain_active_for_absorption().is_empty());
    }

    #[test]
    #[ignore = "需要本机已启动 Windows 时钟"]
    fn running_clock_matches_system_notification() {
        let pid = std::env::var("M1_CLOCK_PID").unwrap().parse().unwrap();
        assert_eq!(process_app_id(pid).as_deref(), Some("Microsoft.WindowsAlarms_8wekyb3d8bbwe!App"));
    }

    #[test]
    fn notification_during_scan_skips_wait() {
        let wake = (Mutex::new(3), Condvar::new());
        let start = std::time::Instant::now();
        wait_interruptible(&wake, 2, Duration::from_secs(2));
        assert!(start.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn builtin_self_icon_decodes_to_png_data_url() {
        let url = crate::services::native_data::builtin_self_app_icon_data_url();
        assert!(url.as_deref().unwrap_or("").starts_with("data:image/png;base64,"));
    }

    #[test]
    fn shell_apps_folder_icon_extracts_for_explorer() {
        let url = extract_shell_icon_on_sta("Microsoft.Windows.Explorer", "File Explorer");
        assert!(url.as_deref().unwrap_or("").starts_with("data:image/png;base64,"));
    }
}
