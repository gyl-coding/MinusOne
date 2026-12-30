use crate::edge_trigger::EdgeTriggerWindow;
use crate::licensing::LicenseService;
use crate::models::{
    calculate_max_columns_for_screen, calculate_panel_height, calculate_panel_width,
    get_max_allowed_columns, AppSettings, MediaSnapshot, ThemeMode, UpdateStateSnapshot,
    WallpaperInfo, WidgetInstance, EDGE_MARGIN_BOTTOM,
    EDGE_MARGIN_TOP, MIN_COLS, PANEL_PAD_BOTTOM, PANEL_PAD_TOP,
};
use crate::notification::{AbsorbedBannerItem, NotificationService};
use crate::plugins::WidgetPluginManager;
use crate::services::{
    audio_spectrum::AudioSpectrumService,
    bluetooth::BluetoothBatteryService,
    capture::CaptureService,
    clipboard::{ClipboardHistoryService, WM_CLIPBOARDUPDATE_MSG},
    file_drop::FileDropService,
    metrics::{is_wifi_connected, SystemMetricsService},
    native_data::{pick_photo_files_dialog, pick_quick_link_dialog, short_hash, NativeDataService},
    startup::StartupService,
    sys_notifications::{
        activate_or_launch_app, open_windows_notification_settings, CapturedSystemNotification,
        SystemNotificationTakeoverService,
    },
    system_control::SystemControlService,
    theme::ThemeService,
    update::UpdateService,
    weather::WeatherService,
};
use crate::storage::StorageService;
#[cfg(feature = "im-reminders")]
use crate::services::im_reminders;
use crate::win32::{
    activate_window, apply_win11_backdrop, apply_window_dark_titlebar, get_cursor_pos_px,
    get_wallpaper_path,
    get_wallpaper_style_and_tile, hide_from_alt_tab, is_area_covered_by_visible_app_window,
    is_foreground_in_fullscreen_mode, is_fullscreen_game_running, is_mouse_button_down,
    is_sidebar_occluded_or_fullscreen_present, is_window_covered_in_z_order, is_window_foreground,
    move_to_docked_desktop_bottom, move_to_docked_topmost,
    move_to_invisible_wakeup_corner_and_promote, primary_screen_metrics, promote_topmost,
    reassert_desktop_bottom, set_click_through,
    show_notify_overlay_topmost,
};
use chrono::{Datelike, Local, NaiveDateTime, NaiveTime, TimeZone, Utc};
use parking_lot::Mutex;
mod lyrics;
pub(crate) mod plugin_settings;
use serde_json::{json, Value};
use std::ffi::c_void;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc, OnceLock, Weak,
};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::UI::Accessibility::{SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK};
use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{
    ShowWindow, GWL_EXSTYLE, HWND_BOTTOM, HWND_NOTOPMOST, STYLESTRUCT, SWP_NOMOVE, SWP_NOSIZE,
    SWP_NOZORDER, SW_HIDE, SW_SHOWNOACTIVATE, WINDOWPOS, WM_ACTIVATE, WM_DISPLAYCHANGE,
    WM_DWMCOMPOSITIONCHANGED, WM_SETTINGCHANGE, WM_STYLECHANGING, WM_WINDOWPOSCHANGING,
    WS_EX_APPWINDOW, WS_EX_TOOLWINDOW,
};

pub struct SidebarRuntimeState {
    pub settings: AppSettings,
    pub hwnd: isize,
    pub notify_hwnd: isize,
    pub notify_overlay_ready: bool,
    pub notify_measured_h_dip: f64,
    pub first_paint_done: bool,
    pub pending_slide_in: bool,
    pub pending_desktop_show: bool,
    pub is_open: bool,
    pub is_visible: bool,
    pub is_floating_overlay: bool,
    pub is_sliding_out: bool,
    pub is_elevating: bool,
    pub elevate_seq: i32,
    pub pending_post_elevate_msg: Option<String>,
    pub pending_notifications: Vec<Value>,
    pub is_editing_in_web: bool,
    pub is_settings_open_in_web: bool,
    standalone_settings_open: bool,
    pub is_modal_dialog_open: bool,
    pub post_modal_hold_until_reenter: bool,
    pub post_modal_grace_until: Option<Instant>,
    pub had_foreground_during_settings: bool,
    pub settings_opened_at: Option<Instant>,
    pub floating_opened_at: Option<Instant>,
    pub telemetry_tick_count: u32,
    pub last_over_app: bool,
    pub is_occluded_paused: bool,
    pub unocclude_grace_until: Option<Instant>,
    pub resting_bounds_px: Option<(i32, i32, i32, i32)>,
    pub last_media_playing: bool,
    metrics_visible: bool,
    battery_visible: bool,
    music_visible: bool,
    spectrum_visible: bool,
    pub focus_deadline_unix_ms: i64,
    pub focus_deadline_title: String,
    pub focus_deadline_body: String,
    pub current_wallpaper_path: Option<PathBuf>,
    pub last_pushed_cover_sig: String,
}

pub struct AppCore {
    pub app_usage: crate::services::app_usage::AppUsage,
    pub app: AppHandle,
    pub storage: StorageService,
    pub startup: StartupService,
    pub license: Arc<LicenseService>,
    pub theme: Arc<ThemeService>,
    pub metrics: Arc<SystemMetricsService>,
    pub native_data: Arc<NativeDataService>,
    pub weather: Arc<WeatherService>,
    pub update: UpdateService,
    pub notify: NotificationService,
    pub sys_notify: Arc<SystemNotificationTakeoverService>,
    pub audio_spectrum: Arc<AudioSpectrumService>,
    pub bluetooth: BluetoothBatteryService,
    pub system_control: Arc<SystemControlService>,
    pub clipboard: ClipboardHistoryService,
    pub file_drop: FileDropService,
    pub capture: Arc<CaptureService>,
    pub plugins: Arc<WidgetPluginManager>,
    pub edge_trigger: Mutex<Option<EdgeTriggerWindow>>,
    pub state: Mutex<SidebarRuntimeState>,

    auto_hide_gen: AtomicU64,
    hide_fallback_gen: AtomicU64,
    elevate_fallback_gen: AtomicU64,
    first_paint_gen: AtomicU64,
    settings_watch_running: AtomicBool,
    floating_watch_running: AtomicBool,
    telemetry_interval_notify: tokio::sync::Notify,
    panel_active: tokio::sync::watch::Sender<bool>,
    media_active: tokio::sync::watch::Sender<bool>,
    lyrics: Mutex<lyrics::Lyrics>,
    banner_wake: tokio::sync::Notify,
    alarm_wake: tokio::sync::Notify,
    update_wake: tokio::sync::Notify,
    plugin_settings_io: Mutex<()>,
    #[cfg(feature = "im-reminders")]
    im: Mutex<im_reminders::Reminders>,
    #[cfg(feature = "im-reminders")]
    im_flash_ready: parking_lot::Condvar,
    #[cfg(feature = "im-reminders")]
    ding_active: tokio::sync::watch::Sender<bool>,
    reminder_io: Mutex<()>,
    desktop_changed: tokio::sync::Notify,
    desktop_hooks_ready: AtomicBool,
    floating_changed: tokio::sync::Notify,
    settings_changed: tokio::sync::Notify,
}

impl SidebarRuntimeState {
    // 只跟踪从应用上方打开的浮层，避免把用户主动在桌面打开的侧滑窗立即收回。
    fn desktop_return_seq(&self) -> Option<i32> {
        (self.settings.desktop_always_visible && self.is_open && self.is_floating_overlay
            && self.last_over_app && !self.is_elevating && !self.is_sliding_out
            && !self.standalone_settings_open && !self.is_modal_dialog_open
            && !self.is_editing_in_web && !self.is_settings_open_in_web)
            .then_some(self.elevate_seq)
    }
}

impl AppCore {
    pub fn new(
        app: AppHandle,
        storage: StorageService,
        mut settings: AppSettings,
        license: Arc<LicenseService>,
        plugins: Arc<WidgetPluginManager>,
    ) -> Arc<Self> {
        let m = primary_screen_metrics();
        let is_pro = license.current().is_pro;
        let max_cols = get_max_allowed_columns(is_pro, m.work_width_dip());
        settings.columns = settings.columns.clamp(MIN_COLS, max_cols);
        settings.sidebar_columns = settings.sidebar_columns.clamp(MIN_COLS, max_cols);
        settings.metrics_refresh_interval_sec = settings.metrics_refresh_interval_sec.clamp(1, 5);
        settings.auto_hide_delay_ms =
            ((settings.auto_hide_delay_ms.clamp(0, 5000) + 100) / 200) * 200;
        let max_dur = if is_pro { 31 } else { 5 };
        settings.notification_duration_seconds =
            settings.notification_duration_seconds.clamp(0, max_dur);
        settings.notification_max_stack_groups = if is_pro {
            settings.notification_max_stack_groups.clamp(2, 5)
        } else {
            2
        };
        if is_pro && settings.notification_expand_mode.eq_ignore_ascii_case("multi") {
            settings.notification_expand_mode = "multi".to_string();
        } else {
            settings.notification_expand_mode = "single".to_string();
        }
        if !settings.bottom_bar_mode.eq_ignore_ascii_case("autoHide") {
            settings.bottom_bar_mode = "always".to_string();
        } else {
            settings.bottom_bar_mode = "autoHide".to_string();
        }
        if settings.settings_section_mode.eq_ignore_ascii_case("auto") {
            settings.settings_section_mode = "auto".to_string();
        } else {
            settings.settings_section_mode = "always".to_string();
        }
        if settings.settings_open_mode.eq_ignore_ascii_case("panel") {
            settings.settings_open_mode = "panel".to_string();
        } else {
            settings.settings_open_mode = "window".to_string();
        }
        if settings.widget_resize_mode.eq_ignore_ascii_case("toggle") {
            settings.widget_resize_mode = "toggle".to_string();
        } else {
            settings.widget_resize_mode = "drag".to_string();
        }
        settings.language = crate::i18n::normalize_language(&settings.language).to_string();
        if !is_pro {
            settings.independent_sidebar = false;
            settings.widget_stacking_enabled = false;
        }
        settings.update_check_interval_hours =
            UpdateService::normalize_interval_hours(settings.update_check_interval_hours);

        let theme = Arc::new(ThemeService::new(settings.theme));
        let startup = StartupService::new();
        let metrics = Arc::new(SystemMetricsService::new());
        let native_data = Arc::new(NativeDataService::new());
        plugin_settings::weather::restore(&storage, &mut settings);
        let weather = Arc::new(WeatherService::new(storage.clone()));
        let update = UpdateService::new(storage.clone());
        let notify = NotificationService::new();
        let sys_notify = Arc::new(SystemNotificationTakeoverService::new());
        let audio_spectrum = Arc::new(AudioSpectrumService::new());
        let bluetooth = BluetoothBatteryService::new();
        let system_control = Arc::new(SystemControlService::new());
        let clipboard = ClipboardHistoryService::new(storage.clone());
        let file_drop = FileDropService::new();
        // 截图插件的原生服务：快捷键直接在本进程触发截图动作，不再绕行隐藏的侧边栏 WebView（避免 WebView 挂起导致数秒延迟）。
        let hotkey_core: Arc<OnceLock<Weak<AppCore>>> = Arc::new(OnceLock::new());
        let hotkey_core_ref = hotkey_core.clone();
        let capture = CaptureService::new(
            app.clone(),
            storage.clone(),
            Arc::new(move |action: String| {
                if let Some(core) = hotkey_core_ref.get().and_then(|w| w.upgrade()) {
                    tauri::async_runtime::spawn(async move {
                        core.dispatch_capture_action(&json!({
                            "type": "captureAction",
                            "action": action,
                            "instanceId": "",
                        })).await;
                    });
                }
            }),
        );
        capture.set_language(&settings.language);

        // Restore FileDrop custom receiveDir
        if let Some(fd_cfg) = storage.load_scoped_config(true, "plugin.filedrop") {
            if let Some(rdir) = fd_cfg.get("receiveDir").and_then(Value::as_str) {
                if !rdir.trim().is_empty() {
                    file_drop.set_receive_directory(rdir.trim());
                }
            }
        }

        // Restore PhotosPlugin referenced files
        sync_referenced_photos(&native_data, storage.load_scoped_config(true, "plugin.photos").as_ref());

        let core = Arc::new(Self {
            app_usage: Default::default(),
            app,
            storage,
            startup,
            license,
            theme,
            metrics,
            native_data,
            weather,
            update,
            notify,
            sys_notify,
            audio_spectrum,
            bluetooth,
            system_control,
            clipboard,
            file_drop,
            capture,
            plugins,
            edge_trigger: Mutex::new(None),
            state: Mutex::new(SidebarRuntimeState {
                settings,
                hwnd: 0,
                notify_hwnd: 0,
                notify_overlay_ready: false,
                notify_measured_h_dip: 0.0,
                first_paint_done: false,
                pending_slide_in: false,
                pending_desktop_show: false,
                is_open: false,
                is_visible: false,
                is_floating_overlay: false,
                is_sliding_out: false,
                is_elevating: false,
                elevate_seq: 0,
                pending_post_elevate_msg: None,
                pending_notifications: Vec::new(),
                is_editing_in_web: false,
                is_settings_open_in_web: false,
                standalone_settings_open: false,
                is_modal_dialog_open: false,
                post_modal_hold_until_reenter: false,
                post_modal_grace_until: None,
                had_foreground_during_settings: false,
                settings_opened_at: None,
                floating_opened_at: None,
                telemetry_tick_count: 0,
                last_over_app: false,
                is_occluded_paused: false,
                unocclude_grace_until: None,
                resting_bounds_px: None,
                last_media_playing: false,
                metrics_visible: false,
                battery_visible: false,
                music_visible: false,
                spectrum_visible: false,
                focus_deadline_unix_ms: 0,
                focus_deadline_title: String::new(),
                focus_deadline_body: String::new(),
                current_wallpaper_path: None,
                last_pushed_cover_sig: String::new(),
            }),
            auto_hide_gen: AtomicU64::new(0),
            hide_fallback_gen: AtomicU64::new(0),
            elevate_fallback_gen: AtomicU64::new(0),
            first_paint_gen: AtomicU64::new(0),
            settings_watch_running: AtomicBool::new(false),
            floating_watch_running: AtomicBool::new(false),
            telemetry_interval_notify: tokio::sync::Notify::new(),
            panel_active: tokio::sync::watch::channel(false).0,
            media_active: tokio::sync::watch::channel(false).0,
            lyrics: Mutex::new(lyrics::Lyrics::default()),
            banner_wake: tokio::sync::Notify::new(),
            alarm_wake: tokio::sync::Notify::new(),
            update_wake: tokio::sync::Notify::new(),
            plugin_settings_io: Mutex::new(()),
            #[cfg(feature = "im-reminders")]
            im: Mutex::default(),
            #[cfg(feature = "im-reminders")]
            im_flash_ready: parking_lot::Condvar::new(),
            #[cfg(feature = "im-reminders")]
            ding_active: tokio::sync::watch::channel(false).0,
            reminder_io: Mutex::new(()),
            desktop_changed: tokio::sync::Notify::new(),
            desktop_hooks_ready: AtomicBool::new(false),
            floating_changed: tokio::sync::Notify::new(),
            settings_changed: tokio::sync::Notify::new(),
        });

        let _ = hotkey_core.set(Arc::downgrade(&core));

        // Wire live service callbacks
        let c1 = core.clone();
        let c2 = core.clone();
        core.file_drop.set_callbacks(
            move |snap| {
                c1.post_to_web(json!({ "type": "fileDropUpdated", "fileDrop": snap }));
            },
            move |item| {
                let lang = c2.current_language();
                c2.emit_notification_with_label(
                    crate::i18n::file_received_title(&lang),
                    &format!("{} ({})", item.file_name, item.sender_name),
                    "filedrop",
                    None,
                    false,
                );
            },
        );

        let c_bt = core.clone();
        core.bluetooth.set_on_changed(move |devices| {
            c_bt.post_to_web(json!({ "type": "bluetoothBatteriesUpdated", "devices": devices }));
        });

        let c_upd = core.clone();
        core.update.set_on_changed(move |snap| {
            c_upd.post_to_web(json!({ "type": "updateState", "update": snap.clone() }));
            c_upd.maybe_notify_update_detected(&snap);
        });

        let c_med_open = core.clone();
        let c_med_push = core.clone();
        core.native_data.set_media_listener(
            move || *c_med_open.media_active.borrow(),
            move |media| {
                let is_playing = media.has_session && media.is_playing;
                let is_occ = {
                    let mut st = c_med_push.state.lock();
                    st.last_media_playing = is_playing;
                    st.is_occluded_paused
                };
                c_med_push.sync_audio_spectrum_active();
                c_med_push.update_lyrics(&media);
                if !is_occ {
                    let media_val = c_med_push.prepare_media_payload(media, false);
                    c_med_push.post_to_web(json!({
                        "type": "telemetry",
                        "media": media_val
                    }));
                }
            },
        );

        core
    }

    /// 截图动作统一分发：侧边栏 WebView 消息与全局快捷键共用同一路径。
    async fn dispatch_capture_action(self: &Arc<Self>, msg: &Value) {
        let action = msg.get("action").and_then(Value::as_str);
        if action == Some("unmountHotkeys") {
            let has_capture = self.state.lock().settings.has_widget("plugin.capture");
            if !has_capture {
                self.capture.clear_hotkeys();
            }
            return;
        }
        if matches!(action, Some("editRegion" | "editFullscreen" | "color" | "scroll" | "record" | "systemRecording")) {
            self.slide_out();
            // 仅在侧边栏真正处于滑出动画时才等待收起完成；面板本来就没展开时立即进入截图
            if self.state.lock().is_sliding_out {
                tokio::time::sleep(std::time::Duration::from_millis(300)).await;
            }
        }
        let mut result = self.capture.handle_action(msg).await;
        if action == Some("color") {
            if let Some(hex) = result.get("hex").and_then(Value::as_str) {
                let copied = self.clipboard.copy_plain_text_suppressed(hex, 800);
                result["copied"] = Value::Bool(copied);
            }
        }
        if !result.is_null() {
            self.post_to_web(result);
        }
        if matches!(action, Some("color" | "scroll" | "record" | "systemRecording")) {
            self.slide_in_floating();
        }
    }

    pub fn attach_notify_overlay_hwnd(&self, hwnd: HWND) {
        {
            let mut st = self.state.lock();
            st.notify_hwnd = hwnd.0 as isize;
        }
        hide_from_alt_tab(hwnd, true);
        apply_win11_backdrop(hwnd, self.theme.effective_theme());
    }

    pub fn attach_hwnd_and_init(self: &Arc<Self>, hwnd: HWND, start_minimized: bool) {
        {
            let mut st = self.state.lock();
            st.hwnd = hwnd.0 as isize;
        }
        hide_from_alt_tab(hwnd, false);
        apply_win11_backdrop(hwnd, self.theme.effective_theme());
        self.clipboard.attach_to_window(hwnd);
        #[cfg(feature = "im-reminders")]
        self.watch_ding_cards();

        // Install Win32 subclass hook for WM_WINDOWPOSCHANGING, WM_CLIPBOARDUPDATE, WM_DISPLAYCHANGE, WM_SETTINGCHANGE, WM_ACTIVATE
        unsafe {
            let raw_ptr = Arc::into_raw(self.clone()) as usize;
            let _ = SetWindowSubclass(hwnd, Some(sidebar_subclass_proc), 0x4D31, raw_ptr);
        }

        let weak = Arc::downgrade(self);
        self.app_usage.start(self.storage.clone(), hwnd, move |data| {
            if let Some(core) = weak.upgrade() {
                core.post_to_web(json!({ "type": "appUsage", "data": data }));
            }
        });
        self.sync_app_usage();

        // Create EdgeTriggerWindow on UI thread
        let delay_ms = self.state.lock().settings.hover_trigger_delay_ms;
        let c_sup = self.clone();
        let c_trig = self.clone();
        install_desktop_events(self);
        let et = EdgeTriggerWindow::create(
            delay_ms,
            move || {
                let (right_enabled, game_mode) = {
                    let st = c_sup.state.lock();
                    (
                        st.settings.right_edge_float_enabled,
                        st.settings.game_mode_enabled,
                    )
                };
                !right_enabled
                    || (game_mode && is_fullscreen_game_running())
                    || !c_sup.should_allow_right_edge_trigger()
            },
            move || {
                c_trig.on_right_edge_triggered();
            },
        );
        *self.edge_trigger.lock() = Some(et);

        // Start background loops
        self.spawn_background_loops();

        // Initial display state
        self.initialize_display_on_startup(start_minimized);
    }

    fn sync_app_usage(&self) {
        let enabled = self.state.lock().settings.has_widget("plugin.appusage");
        self.app_usage.enable(enabled);
    }

    fn spawn_background_loops(self: &Arc<Self>) {
        // 前台切换、移动和最小化事件合并处理。低频复核覆盖无事件的窗口变化。
        let desktop = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut settle = false;
            loop {
                let (monitor, floating) = {
                    let st = desktop.state.lock();
                    (!st.is_floating_overlay && (st.is_open || st.settings.right_edge_float_enabled),
                     st.desktop_return_seq().is_some())
                };
                // 动画结束后再核对一次。系统钩子不完整时保留原复核周期。
                let delay = if floating {
                    // 部分触控板切换不会改变前台窗口，仅在浮层期间做低频复核。
                    Duration::from_millis(400)
                } else if settle {
                    Duration::from_millis(550)
                } else if desktop.desktop_hooks_ready.load(Ordering::Relaxed) {
                    Duration::from_secs(30)
                } else {
                    Duration::from_secs(3)
                };
                tokio::select! {
                    _ = desktop.desktop_changed.notified() => {
                        settle = true;
                        let wait = if floating { 16 } else { 50 };
                        tokio::time::sleep(Duration::from_millis(wait)).await;
                    }
                    _ = tokio::time::sleep(delay), if monitor || floating => { settle = false; }
                }
                // 跨桌面时鼠标可能一直留在浮层内。连续两次确认遮挡消失，
                // 过滤切换应用时短暂的空隙，且不让旧事件收起新打开的浮层。
                let seq = desktop.state.lock().desktop_return_seq();
                if let Some(seq) = seq {
                    if !desktop.is_sidebar_area_occluded() {
                        tokio::time::sleep(Duration::from_millis(32)).await;
                        if !desktop.is_sidebar_area_occluded() {
                            let c = desktop.clone();
                            desktop.on_ui_thread(move || {
                                let current = c.state.lock().desktop_return_seq();
                                if current == Some(seq) {
                                    c.sink_to_desktop_in_place();
                                }
                            });
                        }
                    }
                    continue;
                }
                let (resting, was_occ, edge) = {
                    let st = desktop.state.lock();
                    (st.is_open && !st.is_floating_overlay, st.is_occluded_paused,
                     st.settings.right_edge_float_enabled && !st.is_floating_overlay)
                };
                if edge {
                    if let Some(et) = desktop.edge_trigger.lock().clone() {
                        let _ = desktop.app.run_on_main_thread(move || et.refresh_suppression_state());
                    }
                }
                if resting && !desktop.sync_occlusion_pause() && was_occ {
                    desktop.push_live_telemetry(false).await;
                }
            }
        });
        // 1) Visible-only configurable telemetry loop (default 2s, Pro 1~5s; 0% idle CPU when hidden!)
        let c_tel = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut last_mem_warn: Option<Instant> = None;
            let mut active = c_tel.panel_active.subscribe();
            loop {
                if !*active.borrow_and_update() {
                    let _ = active.changed().await;
                    continue;
                }
                let sec = {
                    let is_pro = c_tel.license.current().is_pro;
                    let cfg_sec = c_tel.state.lock().settings.metrics_refresh_interval_sec;
                    if is_pro {
                        cfg_sec.clamp(1, 5) as u64
                    } else {
                        2
                    }
                };
                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_secs(sec)) => {}
                    _ = c_tel.telemetry_interval_notify.notified() => {}
                    _ = active.changed() => continue,
                }
                let open = c_tel.state.lock().is_open;
                if open {
                    let occluded = c_tel.sync_occlusion_pause();
                    if !occluded {
                        let t0 = Instant::now();
                        c_tel.push_live_telemetry(false).await;
                        let ms = t0.elapsed().as_millis();
                        if ms > 1500 {
                            crate::log::warn(format!("卡顿告警：遥测推送耗时过长 {ms}ms"));
                        }
                        if last_mem_warn
                            .map(|t| t.elapsed() >= Duration::from_secs(600))
                            .unwrap_or(true)
                        {
                            if let Some(ws_mb) = query_self_working_set_mb() {
                                if ws_mb >= 250 {
                                    last_mem_warn = Some(Instant::now());
                                    crate::log::warn(format!(
                                        "资源报警：主进程物理内存占用偏高（{ws_mb} MB）"
                                    ));
                                }
                            }
                        }
                    }
                }
            }
        });

        // 1b) Visible-only 950ms fast SMTC media sync check (catches players that skip COM events; 0% CPU when hidden)
        let c_med = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut active = c_med.media_active.subscribe();
            let mut last_sig = String::new();
            let mut last_pos_sec = 0.0_f64;
            let mut last_pos_at = Instant::now();
            let mut refresh = true;
            loop {
                if !*active.borrow_and_update() {
                    let _ = active.changed().await;
                    refresh = true;
                    continue;
                }
                // 恢复可见时立刻读一次，避免展示遮挡前的曲目或进度。
                if !std::mem::take(&mut refresh) {
                    let delay = c_med.lyrics.lock().refresh_delay();
                    tokio::select! {
                        _ = tokio::time::sleep(delay) => {}
                        _ = active.changed() => continue,
                    }
                } else {
                    last_sig.clear();
                }
                let (open, occ) = {
                    let st = c_med.state.lock();
                    (st.is_open, st.is_occluded_paused)
                };
                if (!open || occ) && !c_med.lyrics.lock().enabled {
                    continue;
                }
                let nd = c_med.native_data.clone();
                let Ok(media) = tauri::async_runtime::spawn_blocking(move || nd.get_media_snapshot()).await else {
                    continue;
                };
                let is_playing_now = media.has_session && media.is_playing;
                {
                    let mut st = c_med.state.lock();
                    st.last_media_playing = is_playing_now;
                }
                c_med.sync_audio_spectrum_active();
                c_med.update_lyrics(&media);
                if !open || occ { continue; }

                let sig = format!(
                    "{}|{}|{}|{}|{}|{:.0}|{}|{}",
                    media.has_session,
                    media.session_id,
                    media.is_playing,
                    media.title,
                    media.artist,
                    media.duration_sec,
                    media.track_id.as_deref().unwrap_or(""),
                    media.sessions.len()
                );
                let expected_pos = if media.is_playing {
                    last_pos_sec + last_pos_at.elapsed().as_secs_f64() * media.playback_rate
                } else {
                    last_pos_sec
                };
                let pos_jumped = media.has_session && (media.position_sec - expected_pos).abs() > 2.2;
                last_pos_sec = media.position_sec;
                last_pos_at = Instant::now();
                if sig != last_sig || pos_jumped {
                    last_sig = sig;
                    let media_val = c_med.prepare_media_payload(media, false);
                    c_med.post_to_web(json!({
                        "type": "telemetry",
                        "media": media_val
                    }));
                }
            }
        });

        // 只等待最近的截止时间。Notify 保留计算期间到达的配置变化。
        let c_alm = self.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                let due = c_alm.check_background_alarms();
                wait_for_deadline(due, &c_alm.alarm_wake).await;
            }
        });

        // 2b) 150ms active-only standalone notification overlay ticker + desktop-return auto-absorption
        let c_ntf = self.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                if !c_ntf.notify.has_active_banners() {
                    c_ntf.banner_wake.notified().await;
                    continue;
                }
                tokio::time::sleep(Duration::from_millis(150)).await;
                if !c_ntf.notify.has_active_banners() {
                    continue;
                }
                let desktop_ready = {
                    let st = c_ntf.state.lock();
                    st.is_open
                        && !st.is_sliding_out
                        && !st.is_floating_overlay
                        && st.settings.desktop_always_visible
                } && !c_ntf.is_sidebar_area_occluded()
                    && !is_foreground_in_fullscreen_mode();

                if desktop_ready {
                    c_ntf.absorb_standalone_banners_into_sidebar();
                    continue;
                }

                let expired = c_ntf.notify.tick_elapsed_ms(150);
                if !expired.is_empty() {
                    c_ntf.sync_notify_overlay(None);
                    c_ntf.push_absorbed_items_to_sidebar(expired);
                }
            }
        });

        // 2.5) System notification takeover listener (sleeps at 0% CPU when disabled)
        {
            let c_sys_cap = self.clone();
            let c_sys_acc = self.clone();
            let filter_core = self.clone();
            self.sys_notify.start(
                self.app.clone(),
                Arc::new(move |item| c_sys_cap.emit_system_app_notification(item)),
                Arc::new(move |status: String| {
                    c_sys_acc.post_to_web(json!({
                        "type": "systemNotifyAccessStatus",
                        "status": status
                    }));
                }),
                Arc::new(move |id, name| filter_core.notification_filter(id, name)),
            );
            self.refresh_notification_sources();
        }

        // 2.6) Real-time WASAPI loopback audio spectrum (0% CPU when hidden, occluded, or paused)
        {
            let c_spec = self.clone();
            self.audio_spectrum.start(Arc::new(move |bands| {
                // 频谱直接使用 WebView2 消息通道，避免每帧编译新的脚本。
                let Some(win) = c_spec.app.get_webview_window("sidebar") else { return; };
                let fallback = c_spec.clone();
                if win.with_webview(move |wv| {
                    let text = format!(r#"{{"type":"audioSpectrum","bands":{:?}}}"#, bands);
                    let msg = windows_strings::HSTRING::from(text);
                    let sent = unsafe {
                        wv.controller().CoreWebView2().and_then(|core| core.PostWebMessageAsJson(&msg))
                    };
                    if sent.is_err() {
                        fallback.post_to_web(json!({"type": "audioSpectrum", "bands": bands}));
                    }
                }).is_err() {
                    c_spec.post_to_web(json!({"type": "audioSpectrum", "bands": bands}));
                }
            }));
            self.sync_audio_spectrum_active();
        }

        // 2.7) 上新插件提示（等待 UI 与通知悬浮层就绪后执行一次）
        let c_new = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(8)).await;
            c_new.check_new_plugins_and_notify();
        });

        // 启动检查后按实际截止时间等待。仅已有待安装版本时保留安装重试。
        let c_upd = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(6)).await;
            c_upd.update.check_and_auto_download(false).await;
            c_upd.try_auto_apply_ready_update(false).await;

            loop {
                let (hrs, auto) = {
                    let st = c_upd.state.lock();
                    (st.settings.update_check_interval_hours, st.settings.auto_update_enabled)
                };
                let snap = c_upd.update.current();
                let now = Utc::now().timestamp_millis();
                let due = snap.is_supported.then(|| {
                    let next = snap.last_checked_unix_ms
                        + i64::from(UpdateService::normalize_interval_hours(hrs)) * 3_600_000;
                    if auto && snap.status == "ready" { next.min(now + 300_000) } else { next }
                });
                wait_for_deadline(due, &c_upd.update_wake).await;
                let current_hours = c_upd.state.lock().settings.update_check_interval_hours;
                if c_upd.update.should_run_scheduled_check(current_hours) {
                    c_upd.update.check_and_auto_download(false).await;
                } else if due.is_some_and(|time| time <= now)
                    && c_upd.update.current().last_checked_unix_ms == snap.last_checked_unix_ms
                    && hrs == current_hours
                {
                    // 手动检查完成后会发出唤醒信号，避免下载期间重复检查。
                    let _ = tokio::time::timeout(Duration::from_secs(300), c_upd.update_wake.notified()).await;
                    continue;
                }
                c_upd.try_auto_apply_ready_update(false).await;
            }
        });
    }

    pub fn emit_notification(
        self: &Arc<Self>,
        title: &str,
        body: &str,
        category: &str,
        bypass_enable_check: bool,
    ) {
        self.emit_notification_with_label(title, body, category, None, bypass_enable_check);
    }

    pub fn emit_notification_with_label(
        self: &Arc<Self>,
        title: &str,
        body: &str,
        category: &str,
        category_label: Option<&str>,
        bypass_enable_check: bool,
    ) {
        self.emit_rich_notification(
            title,
            body,
            category,
            category_label,
            None,
            None,
            None,
            Utc::now().timestamp_millis(),
            bypass_enable_check,
        );
    }

    fn refresh_notification_sources(&self) {
        let st = self.state.lock();
        let enabled = st.settings.notifications_enabled;
        let all = st.settings.takeover_system_notifications;
        #[cfg(feature = "im-reminders")]
        let hwnd = HWND(st.hwnd as _);
        drop(st);
        #[cfg(feature = "im-reminders")]
        let all = {
            let mut im = self.im.lock();
            im.configure(&self.storage, &self.plugins, hwnd, enabled);
            self.ding_active.send_replace(im.source("DingTalk", "").is_some());
            all || im.active()
        };
        self.sys_notify.set_enabled(enabled && all);
    }

    #[cfg(feature = "im-reminders")]
    fn watch_ding_cards(self: &Arc<Self>) {
        let weak = Arc::downgrade(self);
        let mut active = self.ding_active.subscribe();
        tauri::async_runtime::spawn(async move {
            while active.wait_for(|on| *on).await.is_ok() {
                let mut watcher = im_reminders::dingtalk::Watcher::default();
                while *active.borrow() {
                    if let Some((target, pid)) = watcher.appeared() {
                        let Some(app) = weak.upgrade() else { return };
                        tauri::async_runtime::spawn(app.handle_im_flash(target, pid));
                    }
                    tokio::time::sleep(std::time::Duration::from_millis(400)).await;
                }
            }
        });
    }

    #[cfg(feature = "im-reminders")]
    async fn handle_im_flash(self: Arc<Self>, target: isize, pid: u32) {
        let Some(path) = crate::services::sys_notifications::query_process_exe_path(pid) else { return };
        let Some((i, time)) = self.im.lock().schedule(&path, pid) else { return };
        if im_reminders::PLUGINS[i].id == "plugin.wechat" {
            self.im_flash_ready.notify_one();
        }
        // 短暂等待同源系统通知，避免与任务栏闪烁重复提醒。
        tokio::time::sleep(std::time::Duration::from_millis(550)).await;
        let ready = self.im.lock().finish(i, pid, time);
        if ready {
            let p = &im_reminders::PLUGINS[i];
            let icon = crate::services::native_data::extract_file_icon_png_data_url(&path);
            let id = if p.id == "plugin.wechat" { im_reminders::instance_id(target, pid) } else { p.id.to_owned() };
            if self.emit_rich_notification(p.name, "有新消息", p.id, Some(p.name),
                Some(&id), Some(id.clone()), icon, Utc::now().timestamp_millis(), false) {
                self.track_im_notification(i, &id);
            }
        }
    }

    #[cfg(feature = "im-reminders")]
    fn track_im_notification(self: &Arc<Self>, i: usize, key: &str) {
        self.im.lock().track(i, key);
        // 系统通知或图标提取可能晚于前台切换，投递后再核对一次。
        let target = unsafe { windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow().0 as isize };
        self.check_notification_foreground(target);
    }

    fn track_system_notification(self: &Arc<Self>, _id: &str, _name: &str, key: &str) {
        #[cfg(feature = "im-reminders")]
        if let Some(i) = im_reminders::identify(_id, _name) {
            self.track_im_notification(i, key);
            return;
        }
        self.sys_notify.track_group(key);
        let target = unsafe { windows::Win32::UI::WindowsAndMessaging::GetForegroundWindow().0 as isize };
        self.check_notification_foreground(target);
    }

    fn check_notification_foreground(self: &Arc<Self>, target: isize) {
        if target == 0 { return; }
        let app = self.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let mut keys = Vec::new();
            if let Some(key) = app.sys_notify.take_foreground_group(target) { keys.push(key); }
            #[cfg(feature = "im-reminders")]
            if app.im.lock().watching() {
                if let Some((i, pid)) = im_reminders::foreground_source(target) {
                    let check_single = app.im.lock().needs_single_check(i);
                    let (started, single) = im_reminders::foreground_identity(i, pid, check_single);
                    keys.extend(app.im.lock().opened(i, pid, started, single));
                }
            }
            if keys.is_empty() { return; }
            app.state.lock().pending_notifications.retain(|msg| {
                !keys.iter().any(|key| msg["groupKey"].as_str() == Some(key.as_str()))
            });
            let mut changed = false;
            for key in keys {
                changed |= app.notify.remove_group(&key).is_some();
                app.post_to_web(json!({"type": "clearNotificationGroup", "key": key}));
            }
            if changed { app.sync_notify_overlay(None); }
        });
    }

    fn notification_filter(&self, _id: &str, _name: &str) -> Option<bool> {
        let st = self.state.lock();
        if !st.settings.notifications_enabled { return None; }
        #[cfg(feature = "im-reminders")]
        if self.im.lock().source(_id, _name).is_some() { return Some(false); }
        st.settings.takeover_system_notifications.then_some(true)
    }

    fn emit_system_app_notification(self: &Arc<Self>, item: CapturedSystemNotification) -> bool {
        #[cfg(feature = "im-reminders")]
        {
            let mut im = self.im.lock();
            if let Some(i) = im.source(&item.app_id, &item.app_name) {
                if !item.is_new { return false; }
                let p = &im_reminders::PLUGINS[i];
                // 系统通知可能先于闪烁到达。仅在通知采集线程短暂等待，同时释放锁。
                if p.id == "plugin.wechat" && !im.has_pending(i) {
                    self.im_flash_ready.wait_for(&mut im, Duration::from_millis(180));
                    if im.source(&item.app_id, &item.app_name) != Some(i) { return false; }
                }
                let source_pid = im.toast(i);
                drop(im);
                let instance = source_pid.filter(|_| p.id == "plugin.wechat")
                    .map(|pid| im_reminders::instance_id(0, pid));
                let key = instance.as_deref().unwrap_or(p.id);
                let delivered = self.emit_rich_notification(
                    p.name, "有新消息", p.id, Some(p.name), Some(key),
                    Some(instance.clone().unwrap_or(item.app_id)), item.app_icon,
                    item.created_unix_ms, false,
                );
                if delivered { self.track_im_notification(i, key); }
                return delivered;
            }
        }
        let game_mode = {
            let st = self.state.lock();
            if !st.settings.notifications_enabled || !st.settings.takeover_system_notifications {
                return false;
            }
            st.settings.game_mode_enabled
        };
        let group_key = crate::services::sys_notifications::system_group_key(&item.app_id);
        if item.is_new && !(game_mode && is_fullscreen_game_running()) {
            let delivered = self.emit_rich_notification(
                &item.title, &item.body, "sysapp", Some(&item.app_name), Some(&group_key),
                Some(item.app_id.clone()), item.app_icon, item.created_unix_ms, false,
            );
            if delivered { self.track_system_notification(&item.app_id, &item.app_name, &group_key); }
            return delivered;
        }

        // 历史消息和游戏免打扰期间的消息只进入侧栏。
        self.push_sidebar_notification(json!({
            "type": "pushNotification",
            "groupKey": group_key,
            "category": "sysapp",
            "categoryLabel": item.app_name,
            "appId": item.app_id,
            "appIcon": item.app_icon,
            "title": item.title,
            "body": item.body,
            "createdAt": item.created_unix_ms,
            "silent": true
        }));
        self.track_system_notification(&item.app_id, &item.app_name, &group_key);
        false
    }

    #[allow(clippy::too_many_arguments)]
    pub fn emit_rich_notification(
        self: &Arc<Self>,
        title: &str,
        body: &str,
        category: &str,
        category_label: Option<&str>,
        group_key_override: Option<&str>,
        app_id: Option<String>,
        app_icon: Option<String>,
        created_at_ms: i64,
        bypass_enable_check: bool,
    ) -> bool {
        let (is_open, is_floating, is_sliding_out, desktop_always, settings) = {
            let st = self.state.lock();
            if !bypass_enable_check {
                if !st.settings.notifications_enabled {
                    return false;
                }
                if st.settings.game_mode_enabled && is_fullscreen_game_running() {
                    return false;
                }
            }
            (
                st.is_open,
                st.is_floating_overlay,
                st.is_sliding_out,
                st.settings.desktop_always_visible,
                st.settings.clone(),
            )
        };

        let is_pro = self.license.current().is_pro;
        let norm_cat = normalize_notification_category(category);
        let resolved_cat_label =
            resolve_notification_category_label(&norm_cat, category_label, &settings.language);
        let app_icon = app_icon
            .filter(|s| s.starts_with("data:image/"))
            .or_else(crate::services::native_data::builtin_self_app_icon_data_url);

        let sidebar_actively_visible = if !is_open || is_sliding_out {
            false
        } else if is_floating {
            true
        } else if desktop_always {
            !self.is_sidebar_area_occluded() && !is_foreground_in_fullscreen_mode()
        } else {
            false
        };

        if !sidebar_actively_visible {
            if let Some(group_key) = self.notify.enqueue_rich(
                &settings,
                is_pro,
                title,
                body,
                &norm_cat,
                &resolved_cat_label,
                group_key_override,
                app_id,
                app_icon,
                created_at_ms,
                bypass_enable_check,
            ) {
                self.sync_notify_overlay(Some(&group_key));
                self.banner_wake.notify_one();
                return true;
            }
            return false;
        }

        let max_dur = if is_pro { 31 } else { 5 };
        let dur_sec = settings.notification_duration_seconds.clamp(0, max_dur);
        let max_groups = if is_pro {
            settings.notification_max_stack_groups.clamp(2, 5)
        } else {
            2
        };
        let clean_title = if title.trim().is_empty() {
            if app_id.is_some() {
                ""
            } else {
                "提醒"
            }
        } else {
            title.trim()
        };
        let clean_body = if body.trim().is_empty() {
            "时间到了"
        } else {
            body.trim()
        };
        let resolved_key = group_key_override
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(&norm_cat);

        let payload = json!({
            "type": "pushNotification",
            "groupKey": resolved_key,
            "title": clean_title,
            "body": clean_body,
            "category": norm_cat,
            "categoryLabel": resolved_cat_label,
            "appId": app_id,
            "appIcon": app_icon,
            "createdAt": created_at_ms,
            "durationSeconds": dur_sec,
            "maxGroups": max_groups,
            "showDetails": settings.notification_show_details,
            "absorbed": false
        });

        self.push_sidebar_notification(payload);
        true
    }

    fn push_sidebar_notification(&self, payload: Value) {
        let queued = {
            let mut st = self.state.lock();
            if !st.first_paint_done || st.is_elevating {
                if st.pending_notifications.len() >= 128 {
                    st.pending_notifications.remove(0);
                }
                st.pending_notifications.push(payload.clone());
                true
            } else {
                false
            }
        };
        if !queued {
            self.post_to_web(payload);
        }
    }

    fn post_to_notify_overlay(&self, payload: Value) {
        let Some(win) = self.app.get_webview_window("notify_overlay") else {
            return;
        };
        let Ok(mut json_str) = serde_json::to_string(&payload) else {
            return;
        };
        if json_str.contains('\u{2028}') || json_str.contains('\u{2029}') {
            json_str = json_str
                .replace('\u{2028}', "\\u2028")
                .replace('\u{2029}', "\\u2029");
        }
        let script = format!("window.__M1_NOTIFY_DISPATCH__&&window.__M1_NOTIFY_DISPATCH__({json_str});");
        let _ = win.eval(&script);
    }

    fn hide_notify_overlay_window(&self) {
        let nh = {
            let mut st = self.state.lock();
            st.notify_measured_h_dip = 0.0;
            st.notify_hwnd
        };
        if nh != 0 {
            self.on_ui_thread(move || {
                let hwnd = HWND(nh as *mut c_void);
                unsafe {
                    let _ = ShowWindow(hwnd, SW_HIDE);
                }
            });
        }
    }

    fn has_overlay(&self) -> bool {
        self.notify.has_active_banners() || self.lyrics.lock().overlay
    }

    fn sync_notify_overlay(&self, animate_key: Option<&str>) {
        if !self.has_overlay() {
            self.post_to_notify_overlay(json!({
                "type": "syncOverlayNotifications",
                "groups": []
            }));
            self.hide_notify_overlay_window();
            return;
        }

        let is_pro = self.license.current().is_pro;
        let (settings, nh, ready, measured_h) = {
            let st = self.state.lock();
            (
                st.settings.clone(),
                st.notify_hwnd,
                st.notify_overlay_ready,
                st.notify_measured_h_dip,
            )
        };
        if !ready || nh == 0 {
            return;
        }

        let over_app = self.is_sidebar_area_occluded() || is_foreground_in_fullscreen_mode();
        let mut payload = self.notify.build_sync_payload(
            &settings,
            is_pro,
            self.theme.effective_theme(),
            over_app,
            animate_key,
        );
        let mut est_h = self.notify.estimated_height_dip(&settings, is_pro);
        {
            let l = self.lyrics.lock();
            if l.overlay {
                if let (Some(group), Some(groups)) = (l.snapshot(), payload["groups"].as_array_mut()) {
                    groups.push(group);
                    est_h += if est_h > 0.0 { 68.0 } else { 58.0 };
                }
            }
        }
        self.post_to_notify_overlay(payload);

        let content_h = if measured_h > 10.0 { measured_h } else { est_h };
        self.position_notification(nh, &settings.notification_position, content_h);
    }

    fn position_notification(&self, nh: isize, position: &str, content_h: f64) {
        let (panel_left, win_top, panel_w, win_h) = popup_bounds(
            Self::bounds_for_columns(crate::notification::OVERLAY_COLUMNS),
            primary_screen_metrics().work_left_dip, position, content_h,
        );
        self.on_ui_thread(move || {
            let hwnd = HWND(nh as *mut c_void);
            show_notify_overlay_topmost(hwnd, panel_left, win_top, panel_w, win_h);
        });
    }

    fn absorb_standalone_banners_into_sidebar(&self) {
        let items = self.notify.drain_active_for_absorption();
        if items.is_empty() {
            return;
        }
        self.sync_notify_overlay(None);
        self.push_absorbed_items_to_sidebar(items);
    }

    fn push_absorbed_items_to_sidebar(&self, items: Vec<AbsorbedBannerItem>) {
        if items.is_empty() {
            return;
        }
        let is_pro = self.license.current().is_pro;
        let (max_groups, show_details, dur_sec) = {
            let st = self.state.lock();
            let mg = if is_pro {
                st.settings.notification_max_stack_groups.clamp(2, 5)
            } else {
                2
            };
            let md = if is_pro { 31 } else { 5 };
            (
                mg,
                st.settings.notification_show_details,
                st.settings.notification_duration_seconds.clamp(0, md),
            )
        };

        let mut st = self.state.lock();
        let queue_only = !st.first_paint_done || st.is_elevating;
        let mut to_send = Vec::new();
        for item in items {
            let norm_cat = normalize_notification_category(&item.category);
            let cat_label = resolve_notification_category_label(
                &norm_cat,
                if item.category_label.is_empty() {
                    None
                } else {
                    Some(item.category_label.as_str())
                },
                &st.settings.language,
            );
            let payload = json!({
                "type": "pushNotification",
                "groupKey": item.group_key,
                "title": item.title,
                "body": item.body,
                "category": norm_cat,
                "categoryLabel": cat_label,
                "appId": item.app_id,
                "appIcon": item.app_icon,
                "createdAt": item.created_at_ms,
                "durationSeconds": dur_sec,
                "remainingMs": item.remaining_ms,
                "maxGroups": max_groups,
                "showDetails": show_details,
                "absorbed": true
            });
            if queue_only {
                if st.pending_notifications.len() >= 128 {
                    st.pending_notifications.remove(0);
                }
                st.pending_notifications.push(payload);
            } else {
                to_send.push(payload);
            }
        }
        drop(st);

        for p in to_send {
            self.post_to_web(p);
        }
    }

    pub fn post_to_settings_window(&self, payload: &Value) {
        let Some(win) = self.app.get_webview_window("settings_window") else {
            return;
        };
        let Ok(mut json_str) = serde_json::to_string(payload) else {
            return;
        };
        if json_str.contains('\u{2028}') || json_str.contains('\u{2029}') {
            json_str = json_str
                .replace('\u{2028}', "\\u2028")
                .replace('\u{2029}', "\\u2029");
        }
        let script = format!("window.__M1_SETTINGS_DISPATCH__&&window.__M1_SETTINGS_DISPATCH__({json_str});");
        let _ = win.eval(&script);
    }

    pub fn current_language(&self) -> String {
        self.state.lock().settings.language.clone()
    }

    // 独立设置窗口只接收清单中声明的开关，避免传递插件的其他私有配置。
    fn send_plugin_settings(&self) {
        if self.app.get_webview_window("settings_window").is_some() {
            self.post_to_settings_window(&json!({"type":"pluginSettings","groups":plugin_settings::groups(self)}));
        }
    }

    // 所有编辑入口共用一次加锁的读改写，成功后才广播实际保存的快照。
    fn update_plugin(&self, id: &str, update: impl FnOnce(&mut Value) -> bool) -> bool {
        let _guard = self.plugin_settings_io.lock();
        let Some(config) = self.storage.update_plugin_config(id, plugin_settings::legacy_scope(id), update) else { return false };
        plugin_settings::changed(self, id);
        self.post_to_web(json!({"type":"pluginConfigUpdated","pluginId":id,"config":config}));
        true
    }

    fn setting_failed(&self, id: &str) {
        self.post_to_web(json!({"type":"pluginSettingError","pluginId":id}));
    }

    pub fn broadcast_settings_patched(&self) {
        let settings = self.state.lock().settings.clone();
        self.post_to_web(json!({
            "type": "settingsPatched",
            "settings": settings
        }));
    }

    pub fn post_to_web(&self, payload: Value) {
        let msg_type = payload.get("type").and_then(Value::as_str).unwrap_or("");
        let should_forward_settings = !matches!(
            msg_type,
            "telemetry"
                | "syncLyrics"
                | "appUsage"
                | "audioSpectrum"
                | "slideIn"
                | "slideOut"
                | "prepareElevateSlideIn"
                | "restoreDesktop"
                | "desktopResting"
                | "overApp"
                | "visibility"
                | "openSettings"
                | "closeSettings"
                | "toggleEdit"
        );
        if should_forward_settings {
            self.post_to_settings_window(&payload);
        }
        let Some(win) = self.app.get_webview_window("sidebar") else {
            return;
        };
        let Ok(mut json_str) = serde_json::to_string(&payload) else {
            return;
        };
        if json_str.contains('\u{2028}') || json_str.contains('\u{2029}') {
            json_str = json_str
                .replace('\u{2028}', "\\u2028")
                .replace('\u{2029}', "\\u2029");
        }
        let script = format!("window.__M1_DISPATCH__&&window.__M1_DISPATCH__({json_str});");
        if script.len() > 256 * 1024 {
            crate::log::warn(format!(
                "资源报警：下发 WebUI 消息体积过大 {} KB type={}",
                script.len() / 1024,
                msg_type
            ));
        }
        if let Err(e) = win.eval(&script) {
            crate::log::warn(format!("WebUI 消息下发失败：{e}"));
        }
    }

    pub fn panel_bounds_dip(&self) -> (f64, f64, f64, f64) {
        let st = self.state.lock();
        let columns = st.settings.layout_columns(st.is_floating_overlay);
        drop(st);
        Self::bounds_for_columns(columns)
    }

    fn bounds_for_columns(columns: i32) -> (f64, f64, f64, f64) {
        let m = primary_screen_metrics();
        let (band_top, band_bottom) = m.panel_vertical_band_dip();
        let band_h = (band_bottom - band_top).max(480.0);
        let w = calculate_panel_width(columns);
        let h = calculate_panel_height(band_h);
        let grid_h = (h - PANEL_PAD_TOP - PANEL_PAD_BOTTOM).max(0.0);
        let orig_grid_top = (band_bottom - EDGE_MARGIN_BOTTOM - grid_h).max(band_top + EDGE_MARGIN_TOP);
        let max_win_top = (band_bottom - 4.0 - h).max(band_top + 2.0);
        let top = (orig_grid_top - PANEL_PAD_TOP).min(max_win_top).max(band_top + 2.0);
        let left = panel_left_dip(m.work_right_dip, w);
        (left, top, w, h)
    }

    fn panel_bounds_px((left, top, w, h): (f64, f64, f64, f64)) -> (i32, i32, i32, i32) {
        let m = primary_screen_metrics();
        (
            (left * m.scale_x).round() as i32,
            (top * m.scale_y).round() as i32,
            ((w * m.scale_x).round() as i32).max(64),
            ((h * m.scale_y).round() as i32).max(64),
        )
    }

    pub fn is_resting_on_desktop_layer(&self) -> bool {
        let st = self.state.lock();
        st.settings.desktop_always_visible && !st.is_floating_overlay && !st.is_sliding_out
    }

    pub fn is_sidebar_area_occluded(&self) -> bool {
        let (l, t, w, h) = self.panel_bounds_dip();
        is_area_covered_by_visible_app_window(l, t, w, h, 0.03)
    }

    pub fn compute_is_over_app_window(&self) -> bool {
        if self.is_resting_on_desktop_layer() {
            return false;
        }
        let (l, t, w, h) = self.panel_bounds_dip();
        is_area_covered_by_visible_app_window(l, t, w, h, 0.15)
    }

    pub fn should_allow_right_edge_trigger(&self) -> bool {
        let (right_enabled, active_float, desktop_always, is_visible, h_raw) = {
            let st = self.state.lock();
            (
                st.settings.right_edge_float_enabled,
                st.is_floating_overlay && !st.is_sliding_out,
                st.settings.desktop_always_visible,
                st.is_visible,
                st.hwnd,
            )
        };
        if !right_enabled {
            return false;
        }
        let (l, t, w, h) = self.panel_bounds_dip();
        let hwnd = HWND(h_raw as *mut c_void);
        if active_float {
            return h_raw != 0 && is_window_covered_in_z_order(hwnd, l, t, w, h);
        }
        if !desktop_always || !is_visible {
            return true;
        }
        is_sidebar_occluded_or_fullscreen_present(hwnd, l, t, w, h, 0.002)
            || is_foreground_in_fullscreen_mode()
    }

    fn on_ui_thread<F>(&self, f: F)
    where
        F: FnOnce() + Send + 'static,
    {
        let _ = self.app.run_on_main_thread(f);
    }

    fn apply_backdrop(&self) {
        let h_raw = self.state.lock().hwnd;
        let eff = self.theme.effective_theme();
        let settings_h_raw = self
            .app
            .get_webview_window("settings_window")
            .and_then(|w| w.hwnd().ok())
            .map(|h| h.0 as isize)
            .unwrap_or(0);
        self.on_ui_thread(move || {
            let hwnd = HWND(h_raw as *mut c_void);
            apply_win11_backdrop(hwnd, eff);
            if settings_h_raw != 0 {
                apply_window_dark_titlebar(HWND(settings_h_raw as *mut c_void), eff);
            }
        });
    }

    fn apply_window_layer_state(self: &Arc<Self>) {
        let (left, top, width, height) = self.panel_bounds_dip();
        let core = self.clone();
        self.on_ui_thread(move || {
            // 执行时确认当前层级，避免排队的旧操作重新置顶桌面侧栏。
            let (hwnd, floating) = {
                let st = core.state.lock();
                if !st.is_open || st.is_elevating || st.is_sliding_out {
                    return;
                }
                (HWND(st.hwnd as *mut c_void), st.is_floating_overlay)
            };
            if floating {
                move_to_docked_topmost(hwnd, left, top, width, height);
            } else {
                reassert_desktop_bottom(hwnd);
            }
        });
    }

    fn build_wallpaper_info(&self) -> Option<WallpaperInfo> {
        let path_str = get_wallpaper_path()?;
        let path = PathBuf::from(&path_str);
        if !path.is_file() {
            return None;
        }
        self.state.lock().current_wallpaper_path = Some(path.clone());
        let fname = path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "wall.jpg".to_string());
        // Windows 可能原地改写同一路径的壁纸。文件内容更新后让前端重建缓存。
        let modified = path.metadata().and_then(|m| m.modified()).ok();
        let token = short_hash(&format!("{path_str}|{modified:?}"));
        let url = format!(
            "http://m1asset.localhost/wallpaper/{}/{}",
            token,
            urlencoding::encode(&fname)
        );

        let m = primary_screen_metrics();
        let (left_dip, top_dip, _, _) = self.panel_bounds_dip();
        let (style, tile) = get_wallpaper_style_and_tile();

        Some(WallpaperInfo {
            url,
            screen_w: m.screen_w_dip,
            screen_h: m.screen_h_dip,
            x: left_dip,
            y: top_dip,
            style,
            tile,
        })
    }

    fn push_wallpaper_info(&self) {
        let info = self.build_wallpaper_info();
        self.post_to_web(json!({ "type": "wallpaper", "wallpaper": info }));
    }

    fn sync_occlusion_pause(&self) -> bool {
        let (is_open, resting, in_grace) = {
            let st = self.state.lock();
            (
                st.is_open,
                st.settings.desktop_always_visible && !st.is_floating_overlay,
                st.unocclude_grace_until
                    .map(|t| Instant::now() < t)
                    .unwrap_or(false),
            )
        };
        let occluded = if !is_open {
            true
        } else if !resting || in_grace {
            false
        } else {
            let (l, t, w, h) = self.panel_bounds_dip();
            is_area_covered_by_visible_app_window(l, t, w, h, 0.85)
        };
        let changed = {
            let mut st = self.state.lock();
            if st.is_occluded_paused != occluded {
                st.is_occluded_paused = occluded;
                true
            } else {
                false
            }
        };
        if changed {
            self.post_to_web(json!({ "type": "occluded", "occluded": occluded }));
            self.sync_audio_spectrum_active();
        }
        occluded
    }

    pub fn sync_audio_spectrum_active(&self) {
        let should_run = {
            let st = self.state.lock();
            let visible = st.is_open && !st.is_sliding_out && !st.is_occluded_paused;
            self.panel_active.send_if_modified(|active| {
                let changed = *active != visible;
                *active = visible;
                changed
            });
            // 前端汇总实际进入视口的音乐卡片，滚出视口或堆叠隐藏时暂停采集。
            let media = visible && st.music_visible;
            let monitor = media || self.lyrics.lock().enabled;
            self.media_active.send_if_modified(|active| {
                let changed = *active != monitor;
                *active = monitor;
                changed
            });
            media && st.spectrum_visible && st.last_media_playing
        };
        self.audio_spectrum.set_active(should_run);
    }

    fn sync_over_app_state(&self, force: bool) {
        let over = self.compute_is_over_app_window();
        let changed = {
            let mut st = self.state.lock();
            if force || st.last_over_app != over {
                st.last_over_app = over;
                true
            } else {
                false
            }
        };
        if changed {
            self.post_to_web(json!({ "type": "overApp", "overApp": over }));
        }
    }

    fn sync_edge_trigger_visibility(&self) {
        self.desktop_changed.notify_one();
        let (should_hide, hide_indicator) = {
            let st = self.state.lock();
            (
                !st.settings.right_edge_float_enabled || st.is_floating_overlay,
                st.settings.hide_edge_indicator,
            )
        };
        let Some(et) = self.edge_trigger.lock().clone() else {
            return;
        };
        let _ = self.app.run_on_main_thread(move || {
            if should_hide {
                et.hide();
            } else {
                et.show(hide_indicator);
            }
        });
    }

    pub fn initialize_display_on_startup(self: &Arc<Self>, start_minimized: bool) {
        let desktop_always = self.state.lock().settings.desktop_always_visible;
        if desktop_always {
            // 已有应用遮挡桌面不代表用户主动唤出了浮层。
            self.show_on_desktop_layer();
            return;
        }
        if !start_minimized {
            self.slide_in_floating();
        } else {
            self.sync_edge_trigger_visibility();
        }
    }

    pub fn show_from_external_launch(self: &Arc<Self>) {
        let (floating, open, desktop_always, h_raw) = {
            let st = self.state.lock();
            (
                st.is_floating_overlay,
                st.is_open,
                st.settings.desktop_always_visible,
                st.hwnd,
            )
        };
        if floating && open {
            self.on_ui_thread(move || {
                let hwnd = HWND(h_raw as *mut c_void);
                activate_window(hwnd);
                promote_topmost(hwnd);
            });
            return;
        }
        if desktop_always && !self.is_sidebar_area_occluded() {
            self.show_on_desktop_layer();
            return;
        }
        self.slide_in_floating();
    }

    pub fn on_right_edge_triggered(self: &Arc<Self>) {
        if !self.should_allow_right_edge_trigger() {
            return;
        }
        self.slide_in_floating();
    }

    pub fn toggle_open(self: &Arc<Self>) {
        let (floating, desktop_always, open) = {
            let st = self.state.lock();
            (
                st.is_floating_overlay,
                st.settings.desktop_always_visible,
                st.is_open,
            )
        };
        if floating {
            self.slide_out();
            return;
        }
        if desktop_always {
            if self.is_sidebar_area_occluded() {
                self.slide_in_floating();
            }
            return;
        }
        if open {
            self.slide_out();
        } else {
            self.slide_in_floating();
        }
    }

    pub fn toggle_edit_mode(self: &Arc<Self>) {
        let (is_open, check_occluded) = {
            let st = self.state.lock();
            (
                st.is_open,
                st.settings.desktop_always_visible && !st.is_floating_overlay,
            )
        };
        let need_float = !is_open || (check_occluded && self.is_sidebar_area_occluded());
        if need_float {
            self.slide_in_floating();
        }
        {
            let mut st = self.state.lock();
            if st.is_elevating {
                st.pending_post_elevate_msg = Some("toggleEdit".to_string());
                return;
            }
        }
        self.post_to_web(json!({ "type": "toggleEdit" }));
    }

    pub fn open_in_panel_settings(self: &Arc<Self>) {
        let (is_open, check_occluded) = {
            let st = self.state.lock();
            (
                st.is_open,
                st.settings.desktop_always_visible && !st.is_floating_overlay,
            )
        };
        let need_float = !is_open || (check_occluded && self.is_sidebar_area_occluded());
        if need_float {
            self.slide_in_floating();
        }
        {
            let mut st = self.state.lock();
            if st.is_elevating {
                st.pending_post_elevate_msg = Some("openSettings".to_string());
                return;
            }
        }
        self.post_to_web(json!({ "type": "openSettings", "forcePanel": true }));
    }

    fn set_standalone_settings_open(&self, open: bool) {
        self.state.lock().standalone_settings_open = open;
        self.auto_hide_gen.fetch_add(1, Ordering::SeqCst);
        self.wake_window_checks();
    }

    pub fn open_standalone_settings_window(self: &Arc<Self>, tab: Option<&str>) {
        // 创建窗口和切换焦点之前就暂停自动收起，避免失焦事件先到。
        self.set_standalone_settings_open(true);
        // 保持当前桌面或浮层状态，设置窗口与侧栏的前后顺序由系统维护。
        if let Some(win) = self.app.get_webview_window("settings_window") {
            let _ = win.unminimize();
            let _ = win.show();
            let _ = win.set_focus();
            if let Some(t) = tab.filter(|s| !s.is_empty()) {
                self.post_to_settings_window(&json!({ "type": "switchSettingsTab", "tab": t }));
            }
            return;
        }
        let eff = self.theme.effective_theme();
        let bg = if eff == crate::models::EffectiveTheme::Dark {
            tauri::window::Color(24, 25, 31, 255)
        } else {
            tauri::window::Color(247, 248, 251, 255)
        };
        let url = match tab {
            Some(t) if !t.is_empty() => format!("settings.html?tab={}", urlencoding::encode(t)),
            _ => "settings.html".to_string(),
        };
        let lang = self.current_language();
        let Some(sidebar) = self.app.get_webview_window("sidebar") else {
            self.set_standalone_settings_open(false);
            crate::log::warn("创建独立设置窗口失败：组件窗口不可用");
            return;
        };
        match WebviewWindowBuilder::new(&self.app, "settings_window", WebviewUrl::App(url.into()))
            .title(crate::i18n::settings_window_title(&lang))
            .data_directory(self.storage.data_directory().join("WebView2"))
            .additional_browser_args(crate::WEBVIEW_BROWSER_ARGS)
            .browser_extensions_enabled(false)
            .background_color(bg)
            .inner_size(920.0, 650.0)
            .min_inner_size(740.0, 500.0)
            .center()
            .visible(false)
            .focused(false)
            .owner(&sidebar)
            .and_then(|builder| builder.build())
        {
            Ok(win) => {
                let core = Arc::downgrade(self);
                win.on_window_event(move |event| {
                    if matches!(event, tauri::WindowEvent::Destroyed) {
                        if let Some(core) = core.upgrade() {
                            core.set_standalone_settings_open(false);
                        }
                    }
                });
                if let Some(icon) =
                    tauri::image::Image::from_bytes(include_bytes!("../icons/MinusOne.ico"))
                        .ok()
                        .or_else(|| self.app.default_window_icon().cloned())
                {
                    let _ = win.set_icon(icon);
                }
                let _ = win.with_webview(|wv| unsafe {
                    if let Ok(core_wv) = wv.controller().CoreWebView2() {
                        if let Ok(s) = core_wv.Settings() {
                            let _ = s.SetAreDefaultContextMenusEnabled(false);
                            let _ = s.SetIsZoomControlEnabled(false);
                            let _ = s.SetIsStatusBarEnabled(false);
                            #[cfg(not(debug_assertions))]
                            let _ = s.SetAreDevToolsEnabled(false);
                        }
                    }
                });
                if let Ok(raw_hwnd) = win.hwnd() {
                    apply_window_dark_titlebar(HWND(raw_hwnd.0), eff);
                }
                let win_fallback = win.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(320)).await;
                    let _ = win_fallback.show();
                    let _ = win_fallback.set_focus();
                });
            }
            Err(e) => {
                self.set_standalone_settings_open(false);
                crate::log::warn(format!("独立设置窗口创建失败：{e}"));
                self.open_in_panel_settings();
            }
        }
    }

    pub fn open_settings_modal(self: &Arc<Self>) {
        let use_window = self
            .state
            .lock()
            .settings
            .settings_open_mode
            .eq_ignore_ascii_case("window");
        if use_window {
            self.open_standalone_settings_window(None);
        } else {
            self.open_in_panel_settings();
        }
    }

    fn ensure_prewarmed_offscreen(self: &Arc<Self>) {
        let m = primary_screen_metrics();
        let (_, _, w_dip, h_dip) = self.panel_bounds_dip();
        let w_px = ((w_dip * m.scale_x).round() as i32).max(64);
        let h_px = ((h_dip * m.scale_y).round() as i32).max(64);

        let (was_vis, h_raw) = {
            let mut st = self.state.lock();
            let v = st.is_visible;
            st.is_visible = true;
            (v, st.hwnd)
        };
        if !was_vis && h_raw != 0 {
            self.on_ui_thread(move || {
                let hwnd = HWND(h_raw as *mut c_void);
                move_to_invisible_wakeup_corner_and_promote(hwnd, w_px, h_px);
                unsafe {
                    let _ = ShowWindow(hwnd, SW_SHOWNOACTIVATE);
                }
            });
        }

        let gen = self.first_paint_gen.fetch_add(1, Ordering::SeqCst) + 1;
        let c = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(2500)).await;
            if c.first_paint_gen.load(Ordering::SeqCst) == gen {
                let should_complete = {
                    let mut st = c.state.lock();
                    if !st.first_paint_done {
                        st.first_paint_done = true;
                        true
                    } else {
                        false
                    }
                };
                if should_complete {
                    crate::log::warn("卡顿告警：首屏渲染 firstPaint 超时（2500ms），已触发兜底显示");
                    c.complete_pending_open_after_first_paint();
                }
            }
        });
    }

    fn complete_pending_open_after_first_paint(self: &Arc<Self>) {
        let (do_slide, do_desk, do_hide) = {
            let mut st = self.state.lock();
            if st.pending_slide_in {
                st.pending_slide_in = false;
                st.pending_desktop_show = false;
                (true, false, false)
            } else if st.pending_desktop_show {
                st.pending_desktop_show = false;
                (false, true, false)
            } else if !st.is_open && st.is_visible {
                (false, false, true)
            } else {
                (false, false, false)
            }
        };

        if do_slide {
            self.perform_slide_in_floating();
        } else if do_desk {
            self.perform_show_on_desktop_layer();
        } else if do_hide {
            self.hide_window_native();
            self.sync_edge_trigger_visibility();
        }
    }

    pub fn show_on_desktop_layer(self: &Arc<Self>) {
        self.hide_fallback_gen.fetch_add(1, Ordering::SeqCst);
        let ready = {
            let mut st = self.state.lock();
            st.pending_slide_in = false;
            if !st.first_paint_done {
                st.pending_desktop_show = true;
                false
            } else {
                true
            }
        };
        if !ready {
            self.ensure_prewarmed_offscreen();
            return;
        }
        self.perform_show_on_desktop_layer();
    }

    fn perform_show_on_desktop_layer(self: &Arc<Self>) {
        self.absorb_standalone_banners_into_sidebar();
        self.elevate_fallback_gen.fetch_add(1, Ordering::SeqCst);
        let (left, top, width, height) = Self::bounds_for_columns(self.state.lock().settings.columns);
        let bounds_px = Self::panel_bounds_px((left, top, width, height));
        let h_raw = {
            let mut st = self.state.lock();
            st.is_elevating = false;
            st.is_sliding_out = false;
            st.pending_post_elevate_msg = None;
            st.elevate_seq += 1;
            st.is_floating_overlay = false;
            st.is_open = true;
            st.is_visible = true;
            st.is_occluded_paused = false;
            st.resting_bounds_px = Some(bounds_px);
            st.hwnd
        };

        let eff = self.theme.effective_theme();
        self.on_ui_thread(move || {
            let hwnd = HWND(h_raw as *mut c_void);
            set_click_through(hwnd, false);
            move_to_docked_desktop_bottom(hwnd, left, top, width, height);
            apply_win11_backdrop(hwnd, eff);
        });

        self.push_wallpaper_info();
        self.sync_over_app_state(true);
        self.post_to_web(json!({ "type": "restoreDesktop" }));
        let queued: Vec<Value> = self.state.lock().pending_notifications.drain(..).collect();
        for p in queued {
            self.post_to_web(p);
        }

        let c = self.clone();
        tauri::async_runtime::spawn(async move {
            c.push_live_telemetry(true).await;
        });

        self.sync_edge_trigger_visibility();
        self.sync_audio_spectrum_active();
    }

    pub fn slide_in_floating(self: &Arc<Self>) {
        self.hide_fallback_gen.fetch_add(1, Ordering::SeqCst);
        let ready = {
            let mut st = self.state.lock();
            if !st.first_paint_done {
                st.pending_slide_in = true;
                false
            } else {
                true
            }
        };
        if !ready {
            self.ensure_prewarmed_offscreen();
            return;
        }
        self.perform_slide_in_floating();
    }

    fn perform_slide_in_floating(self: &Arc<Self>) {
        self.auto_hide_gen.fetch_add(1, Ordering::SeqCst);
        self.hide_fallback_gen.fetch_add(1, Ordering::SeqCst);
        self.elevate_fallback_gen.fetch_add(1, Ordering::SeqCst);
        self.absorb_standalone_banners_into_sidebar();

        let (seq, h_raw) = {
            let mut st = self.state.lock();
            if st.is_floating_overlay && st.is_open && !st.is_sliding_out {
                if st.is_elevating {
                    return;
                }
                st.floating_opened_at = Some(Instant::now());
                let cur_seq = st.elevate_seq;
                let hr = st.hwnd;
                drop(st);
                self.on_ui_thread(move || {
                    let h = HWND(hr as *mut c_void);
                    set_click_through(h, false);
                    activate_window(h);
                    promote_topmost(h);
                });
                self.post_to_web(json!({ "type": "slideIn", "seq": cur_seq }));
                self.start_floating_dismiss_watch();
                return;
            }
            st.is_sliding_out = false;
            st.is_floating_overlay = true;
            st.is_elevating = true;
            st.is_open = true;
            st.is_visible = true;
            st.is_occluded_paused = false;
            st.post_modal_hold_until_reenter = false;
            st.post_modal_grace_until = None;
            st.resting_bounds_px = None;
            st.elevate_seq += 1;
            (st.elevate_seq, st.hwnd)
        };

        if let Some(et) = self.edge_trigger.lock().clone() {
            let _ = self.app.run_on_main_thread(move || et.hide());
        }

        let m = primary_screen_metrics();
        let (_, _, w_dip, h_dip) = self.panel_bounds_dip();
        let w_px = ((w_dip * m.scale_x).round() as i32).max(64);
        let h_px = ((h_dip * m.scale_y).round() as i32).max(64);
        let eff = self.theme.effective_theme();

        self.on_ui_thread(move || {
            let hwnd = HWND(h_raw as *mut c_void);
            set_click_through(hwnd, false);
            move_to_invisible_wakeup_corner_and_promote(hwnd, w_px, h_px);
            apply_win11_backdrop(hwnd, eff);
        });
        self.push_wallpaper_info();
        let over_app = self.compute_is_over_app_window();
        self.state.lock().last_over_app = over_app;
        self.post_to_web(json!({
            "type": "prepareElevateSlideIn",
            "overApp": over_app,
            "seq": seq
        }));

        let gen = self.elevate_fallback_gen.fetch_add(1, Ordering::SeqCst) + 1;
        let c = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(600)).await;
            if c.elevate_fallback_gen.load(Ordering::SeqCst) == gen {
                c.finish_elevate_to_floating_overlay(Some(seq), true);
            }
        });
    }

    fn finish_elevate_to_floating_overlay(self: &Arc<Self>, seq: Option<i32>, from_fallback: bool) {
        let (cur_seq, pending_msg, h_raw) = {
            let mut st = self.state.lock();
            if !st.is_elevating || !st.is_floating_overlay {
                return;
            }
            if let Some(s) = seq {
                if s != st.elevate_seq {
                    return;
                }
            }
            st.is_elevating = false;
            st.floating_opened_at = Some(Instant::now());
            (st.elevate_seq, st.pending_post_elevate_msg.take(), st.hwnd)
        };

        self.elevate_fallback_gen.fetch_add(1, Ordering::SeqCst);
        self.auto_hide_gen.fetch_add(1, Ordering::SeqCst);

        if from_fallback {
            crate::log::warn("全屏浮层预唤醒超时（600ms），已触发兜底滑出");
        }

        let (left, top, width, height) = self.panel_bounds_dip();
        self.on_ui_thread(move || {
            let hwnd = HWND(h_raw as *mut c_void);
            move_to_docked_topmost(hwnd, left, top, width, height);
            activate_window(hwnd);
            promote_topmost(hwnd);
        });

        self.sync_over_app_state(true);
        self.post_to_web(json!({ "type": "slideIn", "seq": cur_seq }));
        if let Some(m) = pending_msg {
            self.post_to_web(json!({ "type": m }));
        }
        let queued: Vec<Value> = self.state.lock().pending_notifications.drain(..).collect();
        for p in queued {
            self.post_to_web(p);
        }

        self.start_floating_dismiss_watch();
        self.desktop_changed.notify_one();
        self.sync_audio_spectrum_active();

        let c_tel = self.clone();
        tauri::async_runtime::spawn(async move {
            c_tel.push_live_telemetry(true).await;
        });

        // After 360ms slide-in animation completes, arm auto-hide if cursor already left
        let c_chk = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(360)).await;
            if c_chk.can_auto_hide_now() && !c_chk.is_cursor_inside_sidebar_or_right_edge() {
                c_chk.schedule_auto_hide();
            }
        });
    }

    fn sink_to_desktop_in_place(self: &Arc<Self>) {
        self.absorb_standalone_banners_into_sidebar();
        self.auto_hide_gen.fetch_add(1, Ordering::SeqCst);
        self.hide_fallback_gen.fetch_add(1, Ordering::SeqCst);
        self.elevate_fallback_gen.fetch_add(1, Ordering::SeqCst);

        let (left, top, width, height) = Self::bounds_for_columns(self.state.lock().settings.columns);
        let bounds_px = Self::panel_bounds_px((left, top, width, height));
        let h_raw = {
            let mut st = self.state.lock();
            st.is_elevating = false;
            st.is_sliding_out = false;
            st.pending_post_elevate_msg = None;
            st.elevate_seq += 1;
            st.is_floating_overlay = false;
            st.is_open = true;
            st.is_editing_in_web = false;
            st.is_settings_open_in_web = false;
            st.post_modal_hold_until_reenter = false;
            st.post_modal_grace_until = None;
            st.resting_bounds_px = Some(bounds_px);
            st.hwnd
        };

        let eff = self.theme.effective_theme();
        self.on_ui_thread(move || {
            let hwnd = HWND(h_raw as *mut c_void);
            set_click_through(hwnd, false);
            move_to_docked_desktop_bottom(hwnd, left, top, width, height);
            apply_win11_backdrop(hwnd, eff);
        });
        self.push_wallpaper_info();
        self.sync_over_app_state(true);
        self.post_to_web(json!({ "type": "restoreDesktop" }));
        self.sync_edge_trigger_visibility();
        self.sync_audio_spectrum_active();
    }

    pub fn slide_out(self: &Arc<Self>) {
        self.first_paint_gen.fetch_add(1, Ordering::SeqCst);
        self.elevate_fallback_gen.fetch_add(1, Ordering::SeqCst);
        self.auto_hide_gen.fetch_add(1, Ordering::SeqCst);

        let (desktop_always, h_raw) = {
            let mut st = self.state.lock();
            if st.is_sliding_out {
                return;
            }
            st.pending_slide_in = false;
            st.is_elevating = false;
            st.pending_post_elevate_msg = None;
            st.post_modal_hold_until_reenter = false;
            st.post_modal_grace_until = None;
            st.elevate_seq += 1;
            if !st.is_open {
                return;
            }
            if !st.is_floating_overlay && st.settings.desktop_always_visible {
                return;
            }
            (st.settings.desktop_always_visible, st.hwnd)
        };

        if desktop_always && !self.is_sidebar_area_occluded() {
            self.sink_to_desktop_in_place();
            return;
        }

        {
            let mut st = self.state.lock();
            // Keep is_floating_overlay + is_sliding_out active during the ~220ms exit transition
            // so WM_WINDOWPOSCHANGING / WM_ACTIVATE do NOT drop the window to HWND_BOTTOM behind
            // fullscreen apps at t = 0ms before the slideOut animation finishes.
            st.is_sliding_out = true;
            st.is_editing_in_web = false;
            st.is_settings_open_in_web = false;
        }

        if h_raw != 0 {
            self.on_ui_thread(move || {
                let hwnd = HWND(h_raw as *mut c_void);
                set_click_through(hwnd, true);
                promote_topmost(hwnd);
            });
        }
        self.post_to_web(json!({ "type": "slideOut" }));
        self.sync_audio_spectrum_active();

        let gen = self.hide_fallback_gen.fetch_add(1, Ordering::SeqCst) + 1;
        let c = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(320)).await;
            if c.hide_fallback_gen.load(Ordering::SeqCst) == gen {
                c.finish_slide_out_hide();
            }
        });
    }

    fn finish_slide_out_hide(self: &Arc<Self>) {
        self.hide_fallback_gen.fetch_add(1, Ordering::SeqCst);
        let (was_sliding, desktop_always, h_raw) = {
            let mut st = self.state.lock();
            if !st.is_sliding_out {
                return;
            }
            st.is_sliding_out = false;
            st.is_floating_overlay = false;
            let desk = st.settings.desktop_always_visible;
            st.is_open = desk;
            (true, desk, st.hwnd)
        };
        if !was_sliding {
            return;
        }
        self.sync_audio_spectrum_active();
        if desktop_always {
            let (left, top, width, height) = self.panel_bounds_dip();
            let bounds_px = Self::panel_bounds_px((left, top, width, height));
            self.state.lock().resting_bounds_px = Some(bounds_px);
            let c_after = self.clone();
            self.on_ui_thread(move || {
                let hwnd = HWND(h_raw as *mut c_void);
                set_click_through(hwnd, false);
                move_to_docked_desktop_bottom(hwnd, left, top, width, height);
                c_after.push_wallpaper_info();
                c_after.sync_over_app_state(true);
                c_after.post_to_web(json!({ "type": "restoreDesktop" }));
                c_after.sync_edge_trigger_visibility();
            });
            return;
        }
        if h_raw != 0 {
            self.on_ui_thread(move || {
                let hwnd = HWND(h_raw as *mut c_void);
                set_click_through(hwnd, false);
            });
        }
        self.hide_window_native();
        self.sync_edge_trigger_visibility();
        self.sync_audio_spectrum_active();
    }

    fn hide_window_native(&self) {
        let h_raw = {
            let mut st = self.state.lock();
            if !st.is_visible {
                return;
            }
            st.is_visible = false;
            st.hwnd
        };
        if h_raw != 0 {
            self.on_ui_thread(move || {
                let hwnd = HWND(h_raw as *mut c_void);
                unsafe {
                    let _ = ShowWindow(hwnd, SW_HIDE);
                }
            });
        }
    }

    fn begin_modal_dialog(&self) {
        self.auto_hide_gen.fetch_add(1, Ordering::SeqCst);
        let mut st = self.state.lock();
        st.is_modal_dialog_open = true;
        st.post_modal_hold_until_reenter = true;
        st.post_modal_grace_until = None;
    }

    fn end_modal_dialog(&self) {
        self.auto_hide_gen.fetch_add(1, Ordering::SeqCst);
        let promote_h_raw = {
            let mut st = self.state.lock();
            st.is_modal_dialog_open = false;
            st.post_modal_grace_until = Some(Instant::now() + Duration::from_millis(900));
            st.post_modal_hold_until_reenter = true;
            if st.is_open && st.is_floating_overlay && !st.is_sliding_out {
                st.hwnd
            } else {
                0
            }
        };
        self.wake_window_checks();
        if promote_h_raw != 0 {
            self.on_ui_thread(move || {
                let hwnd = HWND(promote_h_raw as *mut c_void);
                promote_topmost(hwnd);
                activate_window(hwnd);
            });
        }
    }

    fn can_auto_hide_now(&self) -> bool {
        let st = self.state.lock();
        st.is_open
            && st.is_floating_overlay
            && !st.is_sliding_out
            && !st.is_elevating
            && !st.standalone_settings_open
            && !st.post_modal_grace_until.is_some_and(|until| Instant::now() < until)
            && st.settings.auto_hide_on_mouse_leave
            && !st.is_editing_in_web
            && !st.is_settings_open_in_web
            && !st.is_modal_dialog_open
            && !st.post_modal_hold_until_reenter
    }

    fn is_cursor_inside_panel_bounds(&self) -> bool {
        let (cx_px, cy_px) = get_cursor_pos_px();
        let m = primary_screen_metrics();
        let cx = (cx_px as f64) / m.scale_x;
        let cy = (cy_px as f64) / m.scale_y;
        let (left, top, w, h) = self.panel_bounds_dip();
        cx >= left && cx <= left + w && cy >= top && cy <= top + h
    }

    fn is_cursor_inside_sidebar_or_right_edge(&self) -> bool {
        let (cx_px, cy_px) = get_cursor_pos_px();
        let m = primary_screen_metrics();
        let cx = (cx_px as f64) / m.scale_x;
        let cy = (cy_px as f64) / m.scale_y;
        let (left, top, _, h) = self.panel_bounds_dip();
        cx >= left && cy >= top && cy <= top + h
    }

    fn is_cursor_in_right_edge_band(&self) -> bool {
        let (cx_px, cy_px) = get_cursor_pos_px();
        let m = primary_screen_metrics();
        let cx = (cx_px as f64) / m.scale_x;
        let cy = (cy_px as f64) / m.scale_y;
        let (left, _, _, _) = self.panel_bounds_dip();
        cx >= left && cy >= 38.0
    }

    fn schedule_auto_hide(self: &Arc<Self>) {
        let gen = self.auto_hide_gen.fetch_add(1, Ordering::SeqCst) + 1;
        let delay_ms = {
            let is_pro = self.license.current().is_pro;
            let cfg_ms = self.state.lock().settings.auto_hide_delay_ms;
            if is_pro {
                (((cfg_ms.clamp(0, 5000) + 100) / 200) * 200) as u64
            } else {
                400
            }
        };
        let wait_ms = delay_ms.max(16);
        let c = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(wait_ms)).await;
            if c.auto_hide_gen.load(Ordering::SeqCst) == gen
                && c.can_auto_hide_now()
                && !c.is_cursor_inside_sidebar_or_right_edge()
            {
                c.slide_out();
            }
        });
    }

    fn wake_window_checks(&self) {
        if self.floating_watch_running.load(Ordering::SeqCst) {
            self.floating_changed.notify_one();
        }
        if self.settings_watch_running.load(Ordering::SeqCst) {
            self.settings_changed.notify_one();
        }
    }

    fn start_floating_dismiss_watch(self: &Arc<Self>) {
        self.floating_changed.notify_one();
        if self.floating_watch_running.swap(true, Ordering::SeqCst) {
            return;
        }
        let c = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut delay = Duration::ZERO;
            let mut leave_hide_scheduled = false;
            loop {
                // 进入、离开和窗口切换会立即唤醒。兜底处理跨屏或鼠标捕获造成的漏报。
                tokio::select! {
                    _ = c.floating_changed.notified() => {}
                    _ = tokio::time::sleep(delay) => {}
                }
                let inside_panel = c.is_cursor_inside_panel_bounds();
                let (keep_running, can_dismiss_click, in_grace, hold_reenter, opened_at, h_raw) = {
                    let mut st = c.state.lock();
                    if !st.is_open || !st.is_floating_overlay || st.is_sliding_out {
                        c.floating_watch_running.store(false, Ordering::SeqCst);
                        return;
                    }
                    let now = Instant::now();
                    delay = window_check_delay(st.floating_opened_at.map(|t| t.elapsed()),
                        st.post_modal_grace_until.and_then(|t| t.checked_duration_since(now)));
                    let grace = st.post_modal_grace_until.map(|t| now < t).unwrap_or(false);
                    if inside_panel && !st.is_modal_dialog_open && !grace {
                        st.post_modal_hold_until_reenter = false;
                    }
                    let dismissable = !st.standalone_settings_open
                        && !st.is_elevating
                        && !st.is_modal_dialog_open
                        && !st.is_editing_in_web
                        && !st.is_settings_open_in_web;
                    (
                        true,
                        dismissable,
                        grace,
                        st.post_modal_hold_until_reenter,
                        st.floating_opened_at,
                        st.hwnd,
                    )
                };
                if !keep_running {
                    c.floating_watch_running.store(false, Ordering::SeqCst);
                    return;
                }
                if !can_dismiss_click || in_grace {
                    leave_hide_scheduled = false;
                    continue;
                }
                let elapsed = opened_at
                    .map(|t0| t0.elapsed())
                    .unwrap_or(Duration::from_secs(10));
                if elapsed < Duration::from_millis(280) {
                    continue;
                }
                if is_mouse_button_down() && !inside_panel {
                    c.state.lock().post_modal_hold_until_reenter = false;
                    c.slide_out();
                    c.floating_watch_running.store(false, Ordering::SeqCst);
                    return;
                }
                if hold_reenter {
                    leave_hide_scheduled = false;
                    continue;
                }
                let inside_or_edge = c.is_cursor_inside_sidebar_or_right_edge();
                if elapsed >= Duration::from_millis(420) && c.can_auto_hide_now() {
                    if !inside_or_edge {
                        if !leave_hide_scheduled {
                            leave_hide_scheduled = true;
                            c.schedule_auto_hide();
                        }
                    } else {
                        leave_hide_scheduled = false;
                    }
                } else {
                    leave_hide_scheduled = false;
                }
                if elapsed >= Duration::from_millis(750) && !inside_or_edge && h_raw != 0 {
                    let (l, t, w, h) = c.panel_bounds_dip();
                    if is_window_covered_in_z_order(HWND(h_raw as *mut c_void), l, t, w, h) {
                        c.slide_out();
                        c.floating_watch_running.store(false, Ordering::SeqCst);
                        return;
                    }
                }
            }
        });
    }

    fn start_settings_focus_watch(self: &Arc<Self>) {
        self.settings_changed.notify_one();
        if self.settings_watch_running.swap(true, Ordering::SeqCst) {
            return;
        }
        let c = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut delay = Duration::ZERO;
            loop {
                tokio::select! {
                    _ = c.settings_changed.notified() => {}
                    _ = tokio::time::sleep(delay) => {}
                }
                delay = Duration::from_secs(2);
                let (open, opened_at, had_fg, hwnd) = {
                    let mut st = c.state.lock();
                    if !st.is_settings_open_in_web {
                        c.settings_watch_running.store(false, Ordering::SeqCst);
                        return;
                    }
                    let h = HWND(st.hwnd as *mut c_void);
                    if is_window_foreground(h) {
                        st.had_foreground_during_settings = true;
                    }
                    (
                        st.is_settings_open_in_web,
                        st.settings_opened_at,
                        st.had_foreground_during_settings,
                        h,
                    )
                };
                if !open {
                    c.settings_watch_running.store(false, Ordering::SeqCst);
                    return;
                }
                if let Some(t0) = opened_at {
                    if let Some(remaining) = Duration::from_millis(200).checked_sub(t0.elapsed()) {
                        delay = remaining;
                        continue;
                    }
                }
                let mouse_outside = is_mouse_button_down() && !c.is_cursor_inside_panel_bounds();
                let lost_fg = had_fg && !is_window_foreground(hwnd);
                if mouse_outside || lost_fg {
                    c.dismiss_settings_on_external_blur();
                    c.settings_watch_running.store(false, Ordering::SeqCst);
                    return;
                }
            }
        });
    }

    fn dismiss_settings_on_external_blur(self: &Arc<Self>) {
        let (should_slide_out, resting_h_raw) = {
            let mut st = self.state.lock();
            if !st.is_settings_open_in_web {
                return;
            }
            st.is_settings_open_in_web = false;
            st.had_foreground_during_settings = false;
            self.storage.save_json("settings.json", &st.settings);
            let slide = st.is_open && st.is_floating_overlay && !st.is_editing_in_web
                && !st.standalone_settings_open;
            let resting_h = if st.settings.desktop_always_visible
                && !st.is_floating_overlay
                && !st.is_sliding_out
            {
                st.hwnd
            } else {
                0
            };
            (slide, resting_h)
        };
        self.post_to_web(json!({ "type": "closeSettings" }));
        if should_slide_out {
            self.slide_out();
        } else {
            self.apply_backdrop();
            if resting_h_raw != 0 {
                self.on_ui_thread(move || {
                    reassert_desktop_bottom(HWND(resting_h_raw as *mut c_void));
                });
            }
        }
    }

    pub fn on_window_deactivated(self: &Arc<Self>) {
        let (ignore, settings_open, opened_at, floating_opened_at, should_slide, resting_h_raw) = {
            let st = self.state.lock();
            let h = HWND(st.hwnd as *mut c_void);
            let resting_h = if st.settings.desktop_always_visible
                && !st.is_floating_overlay
                && !st.is_sliding_out
            {
                st.hwnd
            } else {
                0
            };
            (
                st.standalone_settings_open
                    || st.is_modal_dialog_open
                    || st.post_modal_grace_until.map(|t| Instant::now() < t).unwrap_or(false)
                    || (st.post_modal_hold_until_reenter && !is_mouse_button_down())
                    || st.is_elevating
                    || st.is_sliding_out
                    || is_window_foreground(h),
                st.is_settings_open_in_web,
                st.settings_opened_at,
                st.floating_opened_at,
                st.is_open && st.is_floating_overlay && !st.is_editing_in_web,
                resting_h,
            )
        };
        if ignore {
            return;
        }
        if settings_open {
            if opened_at
                .map(|t| t.elapsed() >= Duration::from_millis(160))
                .unwrap_or(true)
            {
                self.dismiss_settings_on_external_blur();
            }
            return;
        }
        if should_slide {
            // When right-edge hover opens the sidebar over a fullscreen app without clicking, Windows Foreground Lock
            // may bounce activation back to the fullscreen app while the cursor is still near the right edge.
            if floating_opened_at
                .map(|t| {
                    t.elapsed() < Duration::from_millis(650)
                        && (t.elapsed() < Duration::from_millis(380)
                            || self.is_cursor_in_right_edge_band())
                })
                .unwrap_or(false)
                && !is_mouse_button_down()
            {
                return;
            }
            self.slide_out();
        } else if resting_h_raw != 0 {
            self.on_ui_thread(move || {
                reassert_desktop_bottom(HWND(resting_h_raw as *mut c_void));
            });
        }
    }

    fn handle_desktop_always_visible_changed(self: &Arc<Self>, enabled: bool) {
        if enabled {
            // 切换模式立即生效，即使设置窗口正在覆盖侧栏。
            self.show_on_desktop_layer();
        } else {
            let action = {
                let mut st = self.state.lock();
                if st.is_open && !st.is_floating_overlay {
                    st.is_floating_overlay = true;
                    if st.is_editing_in_web || st.is_settings_open_in_web || st.standalone_settings_open {
                        1
                    } else {
                        2
                    }
                } else {
                    0
                }
            };
            if action == 1 {
                self.apply_window_layer_state();
                self.push_wallpaper_info();
                self.post_to_web(json!({ "type": "desktopResting", "resting": false }));
                self.sync_over_app_state(true);
                self.sync_edge_trigger_visibility();
            } else if action == 2 {
                self.slide_out();
            } else {
                self.sync_edge_trigger_visibility();
            }
        }
    }

    fn set_columns(&self, requested_cols: i32, sidebar: bool) {
        let m = primary_screen_metrics();
        let max_cols = get_max_allowed_columns(self.license.current().is_pro, m.work_width_dip());
        let cols = requested_cols.clamp(MIN_COLS, max_cols);
        let changed = {
            let mut st = self.state.lock();
            if sidebar && !st.settings.independent_sidebar { return; }
            let before = st.settings.layout_columns(st.is_floating_overlay);
            let target = if sidebar { &mut st.settings.sidebar_columns } else { &mut st.settings.columns };
            if *target == cols { return; }
            *target = cols;
            self.storage.save_json("settings.json", &st.settings);
            before != st.settings.layout_columns(st.is_floating_overlay)
        };
        if changed { self.resize_layout(); }
        self.broadcast_settings_patched();
    }

    fn resize_layout(&self) {
        let (is_open, is_elevating, is_resting, h_raw) = {
            let st = self.state.lock();
            (st.is_open, st.is_elevating, st.settings.desktop_always_visible && !st.is_floating_overlay, st.hwnd)
        };
        let (left, top, width, height) = self.panel_bounds_dip();
        if is_resting {
            let bounds_px = Self::panel_bounds_px((left, top, width, height));
            self.state.lock().resting_bounds_px = Some(bounds_px);
        }
        if is_open && !is_elevating {
            self.on_ui_thread(move || {
                let hwnd = HWND(h_raw as *mut c_void);
                if is_resting {
                    move_to_docked_desktop_bottom(hwnd, left, top, width, height);
                } else {
                    move_to_docked_topmost(hwnd, left, top, width, height);
                }
            });
            self.push_wallpaper_info();
            self.sync_over_app_state(false);
        }
    }

    fn prepare_media_payload(&self, mut media: MediaSnapshot, force_cover: bool) -> Value {
        let cover_sig = match media.cover_data_url.as_deref() {
            Some(url) if !url.is_empty() => {
                let bytes = url.as_bytes();
                let prefix = &bytes[..bytes.len().min(32)];
                let suffix = &bytes[bytes.len().saturating_sub(32)..];
                format!(
                    "{}|{}|{}|{}|{:x?}|{:x?}",
                    media.app_id,
                    media.title,
                    media.artist,
                    bytes.len(),
                    prefix,
                    suffix
                )
            }
            _ => String::new(),
        };
        let mut cover_unchanged = false;
        {
            let mut st = self.state.lock();
            if !force_cover && !cover_sig.is_empty() && st.last_pushed_cover_sig == cover_sig {
                cover_unchanged = true;
                media.cover_data_url = None;
            } else {
                st.last_pushed_cover_sig = cover_sig;
            }
        }
        let mut val = serde_json::to_value(media).unwrap_or(Value::Null);
        if cover_unchanged {
            if let Some(obj) = val.as_object_mut() {
                obj.insert("coverUnchanged".to_string(), Value::Bool(true));
            }
        }
        val
    }

    /// 当前是否能真正弹出通知（全局通知开启且未处于全屏游戏静默）
    fn can_deliver_notification_now(&self) -> bool {
        let (enabled, game_mode) = {
            let st = self.state.lock();
            (
                st.settings.notifications_enabled,
                st.settings.game_mode_enabled,
            )
        };
        enabled && !(game_mode && is_fullscreen_game_running())
    }

    fn maybe_notify_update_detected(self: &Arc<Self>, snap: &UpdateStateSnapshot) {
        if !snap.is_supported || !snap.has_update {
            return;
        }
        if snap.status != "downloading" && snap.status != "ready" {
            return;
        }
        let Some(ver) = snap
            .latest_version
            .as_deref()
            .map(str::trim)
            .filter(|v| !v.is_empty())
        else {
            return;
        };
        if !self.can_deliver_notification_now() {
            return;
        }
        let (auto, lang) = {
            let mut st = self.state.lock();
            if st.settings.notified_update_version == ver {
                return;
            }
            st.settings.notified_update_version = ver.to_string();
            self.storage.save_json("settings.json", &st.settings);
            (st.settings.auto_update_enabled, st.settings.language.clone())
        };
        let (title, body) =
            crate::i18n::format_update_detected(&lang, ver, auto, snap.status == "ready");
        self.emit_notification_with_label(&title, &body, "update", None, false);
    }

    fn check_new_plugins_and_notify(self: &Arc<Self>) {
        let discovered = self.plugins.get_discovered_plugins();
        if discovered.is_empty() {
            return;
        }
        let deliverable = self.can_deliver_notification_now();
        let (new_names, lang): (Vec<String>, String) = {
            let mut st = self.state.lock();
            let lang_now = st.settings.language.clone();
            let all_ids: Vec<String> = discovered
                .iter()
                .map(|p| p.id.to_ascii_lowercase())
                .collect();
            let was_none = st.settings.known_plugin_ids.is_none();
            let known = st.settings.known_plugin_ids.clone().unwrap_or_else(|| {
                crate::models::LEGACY_BUILTIN_PLUGIN_IDS
                    .iter()
                    .map(|x| x.to_string())
                    .collect()
            });
            let known_set: std::collections::HashSet<String> =
                known.iter().map(|s| s.to_ascii_lowercase()).collect();
            let fresh: Vec<String> = discovered
                .iter()
                .filter(|p| !known_set.contains(&p.id.to_ascii_lowercase()))
                .map(|p| crate::i18n::plugin_display_name(&p.id, &p.name, &lang_now))
                .collect();
            if fresh.is_empty() {
                if was_none {
                    st.settings.known_plugin_ids = Some(known);
                    self.storage.save_json("settings.json", &st.settings);
                }
                (Vec::new(), lang_now)
            } else if !deliverable {
                // 通知被关闭或处于全屏游戏静默时不记账，下次启动再提醒
                (Vec::new(), lang_now)
            } else {
                let mut merged = known;
                for id in all_ids {
                    if !known_set.contains(&id) {
                        merged.push(id);
                    }
                }
                st.settings.known_plugin_ids = Some(merged);
                self.storage.save_json("settings.json", &st.settings);
                (fresh, lang_now)
            }
        };
        if new_names.is_empty() {
            return;
        }
        let (title, body) = crate::i18n::format_new_plugins(&lang, &new_names);
        self.emit_notification_with_label(&title, &body, "update", None, false);
    }

    fn exit_for_update(&self) {
        self.app_usage.flush();
        self.clipboard.detach();
        self.file_drop.stop();
        std::thread::spawn(|| {
            std::thread::sleep(Duration::from_millis(1200));
            std::process::exit(0);
        });
        self.app.exit(0);
    }

    async fn try_auto_apply_ready_update(self: &Arc<Self>, manual_trigger: bool) -> bool {
        let (enabled, busy_ui, game_mode) = {
            let st = self.state.lock();
            (
                st.settings.auto_update_enabled,
                st.is_editing_in_web || st.is_modal_dialog_open,
                st.settings.game_mode_enabled,
            )
        };
        if !enabled || busy_ui {
            return false;
        }
        if !manual_trigger && game_mode && is_fullscreen_game_running() {
            return false;
        }
        let snap = self.update.current();
        if !snap.is_supported || snap.status != "ready" {
            return false;
        }
        let Some(ver) = snap.latest_version.as_deref() else {
            return false;
        };
        if !manual_trigger && !self.update.can_auto_install_version(ver) {
            return false;
        }
        self.update.mark_auto_install_launched(ver);
        self.update.mark_installing();
        tokio::time::sleep(Duration::from_millis(400)).await;
        match self.update.try_launch_pending_update() {
            Ok(()) => {
                self.exit_for_update();
                true
            }
            Err(err) => {
                crate::log::warn(format!("自动更新静默启动失败：{err}"));
                self.update.mark_install_failed(err);
                false
            }
        }
    }

    async fn push_initial_state(self: &Arc<Self>) {
        let m = primary_screen_metrics();
        let max_screen_cols = calculate_max_columns_for_screen(m.work_width_dip());
        let startup_enabled = self.startup.is_enabled();
        let license = self.license.current();
        let plugins = self.plugins.get_discovered_plugins();
        let mut plugin_configs = self.storage.load_all_scoped_configs(true);
        // Clipboard history is already sent via `clipboardItems`; avoid duplicating ~70-200 KB in `init.pluginConfigs`.
        plugin_configs.remove("plugin.clipboard");
        let widget_configs = self.storage.load_all_scoped_configs(false);

        let sys_ctrl = self.system_control.clone();
        let switches = tauri::async_runtime::spawn_blocking(move || sys_ctrl.get_state(false))
            .await
            .unwrap_or_default();

        let bt_cached = self.bluetooth.cached();
        let clipboard_items = self.clipboard.get_items();
        let file_drop_snap = self.file_drop.snapshot();

        let photos_cache_dir = self.storage.get_plugin_cache_directory("plugin.photos");
        let nd = self.native_data.clone();
        let ((photos, photo_files), initial_media) = tauri::async_runtime::spawn_blocking(move || {
            let ph = nd.list_local_photo_urls(&photos_cache_dir);
            let med = nd.get_media_snapshot();
            (ph, med)
        })
        .await
        .unwrap_or_default();

        let wallpaper = self.build_wallpaper_info();
        let weather = self.weather.current();
        let update = self.update.current();
        let over_app = self.compute_is_over_app_window();

        let (settings, resting, start_hidden) = {
            let mut st = self.state.lock();
            st.last_over_app = over_app;
            (
                st.settings.clone(),
                st.settings.desktop_always_visible && !st.is_floating_overlay,
                !st.is_open && !st.pending_desktop_show,
            )
        };

        let initial_media_val = self.prepare_media_payload(initial_media, true);
        self.post_to_web(json!({
            "type": "init",
            "settings": settings,
            "effectiveTheme": self.theme.effective_theme().as_lower_str(),
            "license": license,
            "startupEnabled": startup_enabled,
            "plugins": plugins,
            "pluginConfigs": plugin_configs,
            "pluginSettingsGroups": plugin_settings::groups(self),
            "widgetConfigs": widget_configs,
            "switches": switches,
            "media": initial_media_val,
            "bluetoothBatteries": bt_cached,
            "clipboardItems": clipboard_items,
            "fileDrop": file_drop_snap,
            "photos": photos,
            "photoFiles": photo_files,
            "pluginsDirectory": self.plugins.user_plugins_directory().to_string_lossy(),
            "maxScreenColumns": max_screen_cols,
            "wallpaper": wallpaper,
            "weather": weather,
            "update": update,
            "overApp": over_app,
            "desktopResting": resting,
            "startHidden": start_hidden,
            "sysNotifyAccessStatus": self.sys_notify.last_status()
        }));

        self.reload_lyrics();
        let group = self.lyrics.lock().snapshot();
        if group.is_some() { self.post_to_web(json!({"type":"syncLyrics","group":group})); }

        // Trigger non-blocking weather & bluetooth refresh in background
        let c_w = self.clone();
        tauri::async_runtime::spawn(async move {
            c_w.refresh_weather_in_background(false).await;
        });

        self.bluetooth.refresh_async_if_stale(0);
    }

    pub async fn push_live_telemetry(self: &Arc<Self>, force_all: bool) {
        self.sync_over_app_state(false);

        let (tick, full, battery) = {
            let mut st = self.state.lock();
            st.telemetry_tick_count = st.telemetry_tick_count.wrapping_add(1);
            (st.telemetry_tick_count, force_all || st.metrics_visible || st.is_editing_in_web,
                st.battery_visible)
        };

        let metrics_svc = self.metrics.clone();
        let nd_svc = self.native_data.clone();
        let ctrl_svc = self.system_control.clone();
        let bt_svc = self.bluetooth.clone();

        // 媒体事件及快速同步负责播放变化，普通采样只需间歇校准。
        let include_media = force_all || (tick % 3 == 0 && *self.media_active.borrow());
        let include_switches = force_all || (tick % 3 == 0);
        let sample_wifi = force_all || (tick % 4 == 0);
        if force_all || (tick % 9 == 0) {
            bt_svc.refresh_async_if_stale(18);
        }

        let weather_loc = self.state.lock().settings.weather_location_id.clone();
        if self.weather.is_stale(&weather_loc) {
            let c_wx = self.clone();
            tauri::async_runtime::spawn(async move {
                c_wx.refresh_weather_in_background(false).await;
            });
        }

        let res = tauri::async_runtime::spawn_blocking(move || {
            let slow = |name: &str, t: Instant| {
                let ms = t.elapsed().as_millis();
                if ms > 800 {
                    crate::log::warn(format!("卡顿告警：遥测采样 {name} 耗时 {ms}ms"));
                }
            };
            let t = Instant::now();
            let m = full.then(|| metrics_svc.sample());
            let power = (!full && battery).then(SystemMetricsService::battery_snapshot);
            slow("metrics", t);
            let t = Instant::now();
            let media = include_media.then(|| nd_svc.get_media_snapshot());
            slow("media", t);
            let t = Instant::now();
            let switches = if include_switches {
                Some(ctrl_svc.get_state(false))
            } else {
                None
            };
            slow("switches", t);
            let t = Instant::now();
            let wifi = if sample_wifi {
                Some(is_wifi_connected())
            } else {
                None
            };
            slow("wifi", t);
            (m, power, media, switches, wifi)
        })
        .await;

        let Ok((m, power, media, switches, wifi_opt)) = res else {
            crate::log::warn("遥测采样任务执行失败");
            return;
        };
        if !full && !battery && media.is_none() && switches.is_none() && wifi_opt.is_none() {
            return;
        }
        let bt = (full || battery).then(|| bt_svc.cached());

        let media_val = media.map(|media| {
            self.state.lock().last_media_playing = media.has_session && media.is_playing;
            self.prepare_media_payload(media, false)
        });
        let mut payload = json!({
            "type": "telemetry",
            "metrics": m,
            "battery": power,
            "media": media_val,
            "switches": switches,
            "bluetoothBatteries": bt,
        });
        if let Some(wifi) = wifi_opt {
            payload["wifiConnected"] = Value::Bool(wifi);
        }
        self.post_to_web(payload);
        self.sync_audio_spectrum_active();
    }

    async fn refresh_weather_in_background(&self, force: bool) {
        let (loc, city, parent) = {
            let st = self.state.lock();
            (
                st.settings.weather_location_id.clone(),
                st.settings.weather_city_name.clone(),
                st.settings.weather_parent_city.clone(),
            )
        };
        let (snap_opt, ok) = self.weather.refresh(&loc, &city, &parent, force).await;
        if let Some(snap) = snap_opt {
            self.post_to_web(json!({
                "type": "weatherUpdated",
                "weather": snap,
                "ok": ok,
                "manual": force
            }));
        } else if force {
            self.post_to_web(json!({
                "type": "weatherUpdated",
                "weather": Value::Null,
                "ok": false,
                "manual": true
            }));
        }
    }

    fn check_background_alarms(self: &Arc<Self>) -> Option<i64> {
        let now_ms = Utc::now().timestamp_millis();
        let mut fired_focus: Option<(i64, AppSettings, String, String)> = None;
        let mut next = {
            let mut st = self.state.lock();
            if st.focus_deadline_unix_ms > 0 && now_ms >= st.focus_deadline_unix_ms {
                let deadline = st.focus_deadline_unix_ms;
                st.focus_deadline_unix_ms = 0;
                fired_focus = Some((
                    deadline,
                    st.settings.clone(),
                    st.focus_deadline_title.clone(),
                    st.focus_deadline_body.clone(),
                ));
            }
            (st.focus_deadline_unix_ms > 0).then_some(st.focus_deadline_unix_ms)
        };

        if let Some((deadline_ms, _s, title, body)) = fired_focus {
            self.emit_notification(&title, &body, "focus", false);
            self.post_to_web(json!({
                "type": "focusDeadlineFired",
                "endUnixMs": deadline_ms
            }));
        }

        let guard = self.reminder_io.lock();
        let Some(mut cfg) = self.storage.load_scoped_config(true, "plugin.reminders") else {
            return next;
        };
        let Some(items) = cfg.get_mut("items").and_then(Value::as_array_mut) else {
            return next;
        };

        let now_local = Local::now();
        let mut changed = false;
        let mut to_notify: Vec<String> = Vec::new();

        for item in items.iter_mut() {
            let Some(obj) = item.as_object_mut() else {
                continue;
            };
            if let Some(date) = reminder_to_fire(obj, now_local, &mut next, &mut changed) {
                obj.insert("notified".into(), json!(true));
                obj.insert("notifiedDate".into(), json!(date.to_string()));
                changed = true;
                let text = obj.get("text").and_then(Value::as_str).unwrap_or("").trim();
                to_notify.push(if text.is_empty() { "待办时间已到" } else { text }.to_owned());
            }
        }

        if changed {
            let _ = self
                .storage
                .save_scoped_config(true, "plugin.reminders", &cfg);
            drop(guard);
            let lang = self.current_language();
            let rem_title = crate::i18n::reminder_due_title(&lang);
            let rem_fallback = crate::i18n::reminder_due_fallback_body(&lang);
            for body in to_notify {
                let final_body = if body == "待办时间已到" {
                    rem_fallback
                } else {
                    body.as_str()
                };
                self.emit_notification_with_label(rem_title, final_body, "reminder", None, false);
            }
            self.post_to_web(json!({
                "type": "pluginConfigUpdated",
                "pluginId": "plugin.reminders",
                "config": cfg
            }));
        }
        next
    }

    pub async fn handle_web_message(self: &Arc<Self>, msg: Value) {
        let msg = if msg["type"] == "pluginAction" {
            let id = msg["pluginId"].as_str().unwrap_or_default();
            let key = msg["key"].as_str().unwrap_or_default();
            if !self.plugins.settings_groups().iter().any(|g| g.id == id && g.settings.iter().any(|f| f.key == key)) { return; }
            let Some(action) = plugin_settings::action(self, id, key, &msg["value"]) else { self.setting_failed(id); return };
            action
        } else { msg };
        let Some(msg_type) = msg.get("type").and_then(Value::as_str) else {
            return;
        };

        match msg_type {
            "diag" => {}
            "clientError" => {
                let source = msg.get("source").and_then(Value::as_str).unwrap_or("");
                let message = msg
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("(无消息内容)");
                let stack = msg.get("stack").and_then(Value::as_str).unwrap_or("");
                let text = if source.is_empty() {
                    message.to_string()
                } else {
                    format!("[{source}] {message}")
                };
                if stack.is_empty() {
                    crate::log::error(format!("WebUI 异常：{text}"));
                } else {
                    crate::log::error(format!("WebUI 异常：{text}\r\n{stack}"));
                }
            }
            "ready" => {
                self.state.lock().last_pushed_cover_sig.clear();
                self.push_initial_state().await;
                let need_tel = {
                    let st = self.state.lock();
                    st.is_open || st.pending_slide_in || st.pending_desktop_show
                };
                if need_tel {
                    let c = self.clone();
                    tauri::async_runtime::spawn(async move {
                        c.push_live_telemetry(true).await;
                    });
                }
            }
            "checkOcclusionNow" => {
                let was_occ = {
                    let mut st = self.state.lock();
                    st.unocclude_grace_until = Some(Instant::now() + Duration::from_millis(450));
                    st.is_occluded_paused
                };
                self.desktop_changed.notify_one();
                let now_occ = self.sync_occlusion_pause();
                if was_occ && !now_occ {
                    let c = self.clone();
                    tauri::async_runtime::spawn(async move {
                        c.push_live_telemetry(false).await;
                    });
                }
            }
            "firstPaint" => {
                self.first_paint_gen.fetch_add(1, Ordering::SeqCst);
                self.state.lock().first_paint_done = true;
                self.complete_pending_open_after_first_paint();
            }
            "slideOutDone" => {
                self.finish_slide_out_hide();
            }
            "readyToElevate" => {
                let seq = msg.get("seq").and_then(Value::as_i64).map(|v| v as i32);
                self.finish_elevate_to_floating_overlay(seq, false);
            }
            "mouseEnter" => {
                self.auto_hide_gen.fetch_add(1, Ordering::SeqCst);
                let mut st = self.state.lock();
                if !st.is_modal_dialog_open {
                    st.post_modal_hold_until_reenter = false;
                }
                drop(st);
                self.wake_window_checks();
            }
            "setModalDialogOpen" => {
                if msg.get("open").and_then(Value::as_bool).unwrap_or(false) {
                    self.begin_modal_dialog();
                } else {
                    self.end_modal_dialog();
                }
            }
            "mouseLeave" => {
                if self.can_auto_hide_now() && !self.is_cursor_inside_sidebar_or_right_edge() {
                    self.schedule_auto_hide();
                } else {
                    self.wake_window_checks();
                }
            }
            "uiState" => {
                let mut start_watch = false;
                let mut should_sink = false;
                let mut activate_h_raw: isize = 0;
                let mut reassert_bottom_h_raw: isize = 0;
                {
                    let mut st = self.state.lock();
                    let was_settings = st.is_settings_open_in_web;
                    if let Some(ed) = msg.get("editing").and_then(Value::as_bool) {
                        st.is_editing_in_web = ed;
                    }
                    if let Some(so) = msg.get("settingsOpen").and_then(Value::as_bool) {
                        st.is_settings_open_in_web = so;
                    }
                    if st.is_editing_in_web || st.is_settings_open_in_web {
                        self.auto_hide_gen.fetch_add(1, Ordering::SeqCst);
                    }
                    let h = HWND(st.hwnd as *mut c_void);
                    if st.is_settings_open_in_web && !was_settings {
                        st.settings_opened_at = Some(Instant::now());
                        activate_h_raw = st.hwnd;
                        st.had_foreground_during_settings = is_window_foreground(h);
                        start_watch = true;
                    } else if !st.is_settings_open_in_web {
                        st.had_foreground_during_settings = false;
                        if was_settings {
                            self.storage.save_json("settings.json", &st.settings);
                        }
                    }
                    if !st.is_elevating
                        && !st.is_sliding_out
                        && !st.is_editing_in_web
                        && !st.is_settings_open_in_web
                        && !st.standalone_settings_open
                        && st.settings.desktop_always_visible
                    {
                        if st.is_floating_overlay {
                            should_sink = true;
                        } else {
                            reassert_bottom_h_raw = st.hwnd;
                        }
                    }
                }
                if activate_h_raw != 0 {
                    self.on_ui_thread(move || {
                        let hwnd = HWND(activate_h_raw as *mut c_void);
                        activate_window(hwnd);
                    });
                }
                self.wake_window_checks();
                if start_watch {
                    self.start_settings_focus_watch();
                }
                self.apply_backdrop();
                self.sync_audio_spectrum_active();
                if should_sink && !self.is_sidebar_area_occluded() {
                    self.sink_to_desktop_in_place();
                } else if reassert_bottom_h_raw != 0 {
                    self.on_ui_thread(move || {
                        reassert_desktop_bottom(HWND(reassert_bottom_h_raw as *mut c_void));
                    });
                }
                let can_try_upd = {
                    let st = self.state.lock();
                    !st.is_editing_in_web && !st.is_settings_open_in_web && !st.is_modal_dialog_open
                };
                if can_try_upd {
                    let c_upd = self.clone();
                    tauri::async_runtime::spawn(async move {
                        c_upd.try_auto_apply_ready_update(false).await;
                    });
                }
            }
            "restoreDefaultLayout" => {
                let is_pro = self.license.current().is_pro;
                let max_cols = get_max_allowed_columns(is_pro, primary_screen_metrics().work_width_dip());
                let saved = {
                    let mut st = self.state.lock();
                    let mut next = st.settings.clone();
                    next.restore_default_layout(is_pro, max_cols);
                    if self.storage.save_json("settings.json", &next) {
                        st.settings = next;
                        Some(st.settings.clone())
                    } else {
                        None
                    }
                };
                if let Some(settings) = saved {
                    self.capture.clear_hotkeys();
                    self.sync_app_usage();
                    self.resize_layout();
                    self.post_to_web(json!({
                        "type": "settingsPatched", "settings": settings, "layoutRestored": true
                    }));
                    self.sync_audio_spectrum_active();
                } else {
                    self.post_to_web(json!({ "type": "layoutRestoreFailed" }));
                }
            }
            "setColumns" => {
                if let Some(cols) = msg.get("cols").and_then(Value::as_i64) {
                    self.set_columns(cols as i32, msg["sidebar"].as_bool().unwrap_or(false));
                }
            }
            "metricsVisibility" => {
                let refresh = {
                    let mut st = self.state.lock();
                    let metrics = msg.get("metrics").and_then(Value::as_bool).unwrap_or(false);
                    let battery = msg.get("battery").and_then(Value::as_bool).unwrap_or(false);
                    let refresh = (metrics && !st.metrics_visible) || (battery && !st.battery_visible);
                    st.metrics_visible = metrics;
                    st.battery_visible = battery;
                    refresh
                };
                if refresh { self.telemetry_interval_notify.notify_one(); }
            }
            "musicVisibility" => {
                {
                    let mut st = self.state.lock();
                    st.music_visible = msg.get("visible").and_then(Value::as_bool).unwrap_or(false);
                    st.spectrum_visible = msg.get("spectrum").and_then(Value::as_bool).unwrap_or(false);
                }
                self.sync_audio_spectrum_active();
            }
            "appUsageVisibility" => {
                if let Some(visible) = msg.get("visible").and_then(Value::as_bool) {
                    self.app_usage.set_visible(visible);
                }
            }
            "saveWidgets" => {
                if let Some(w_val) = msg.get("widgets") {
                    if let Ok(parsed) =
                        serde_json::from_value::<Vec<WidgetInstance>>(w_val.clone())
                    {
                        let mut st = self.state.lock();
                        if msg["sidebar"].as_bool().unwrap_or(false) {
                            if !st.settings.independent_sidebar { return; }
                            st.settings.sidebar_widgets = parsed;
                        } else {
                            st.settings.widgets = parsed;
                        }
                        let has_capture = st.settings.has_widget("plugin.capture");
                        self.storage.save_json("settings.json", &st.settings);
                        drop(st);
                        self.sync_app_usage();
                        if !has_capture {
                            self.capture.clear_hotkeys();
                        }
                    }
                    self.sync_audio_spectrum_active();
                }
            }
            "setLanguage" => {
                if let Some(raw_lang) = msg
                    .get("language")
                    .or_else(|| msg.get("value"))
                    .and_then(Value::as_str)
                {
                    let norm = crate::i18n::normalize_language(raw_lang).to_string();
                    {
                        let mut st = self.state.lock();
                        if st.settings.language != norm {
                            st.settings.language = norm.clone();
                            self.storage.save_json("settings.json", &st.settings);
                        }
                    }
                    self.capture.set_language(&norm);
                    crate::apply_host_language(&self.app, &norm);
                    self.broadcast_settings_patched();
                    self.sync_notify_overlay(None);
                }
            }
            "setTheme" => {
                if let Some(mode_str) = msg.get("mode").and_then(Value::as_str) {
                    if let Some(tm) = ThemeMode::from_str_loose(mode_str) {
                        {
                            let mut st = self.state.lock();
                            st.settings.theme = tm;
                            self.storage.save_json("settings.json", &st.settings);
                        }
                        let (eff, _) = self.theme.apply_theme(tm);
                        self.apply_backdrop();
                        self.post_to_web(json!({
                            "type": "themeChanged",
                            "effectiveTheme": eff.as_lower_str(),
                            "selectedMode": tm.as_pascal_str()
                        }));
                        self.broadcast_settings_patched();
                    }
                }
            }
            "setBool" => {
                let key = msg.get("key").and_then(Value::as_str).unwrap_or("");
                let Some(val) = msg.get("value").and_then(Value::as_bool) else {
                    return;
                };
                match key {
                    "independentSidebar" => {
                        if val && !self.license.current().is_pro {
                            self.broadcast_settings_patched();
                            return;
                        }
                        {
                            let mut st = self.state.lock();
                            st.settings.independent_sidebar = val;
                            self.storage.save_json("settings.json", &st.settings);
                        }
                        self.sync_app_usage();
                        self.resize_layout();
                    }
                    "desktopAlwaysVisible" => {
                        {
                            let mut st = self.state.lock();
                            st.settings.desktop_always_visible = val;
                            self.storage.save_json("settings.json", &st.settings);
                        }
                        self.handle_desktop_always_visible_changed(val);
                    }
                    "rightEdgeFloatEnabled" | "hideEdgeIndicator" => {
                        {
                            let mut st = self.state.lock();
                            if key == "rightEdgeFloatEnabled" {
                                st.settings.right_edge_float_enabled = val;
                            } else {
                                st.settings.hide_edge_indicator = val;
                            }
                            self.storage.save_json("settings.json", &st.settings);
                        }
                        self.sync_edge_trigger_visibility();
                    }
                    "transparentBackground" => {
                        let mut st = self.state.lock();
                        st.settings.transparent_background = val;
                        self.storage.save_json("settings.json", &st.settings);
                    }
                    "autoHideOnMouseLeave" => {
                        if !val {
                            self.auto_hide_gen.fetch_add(1, Ordering::SeqCst);
                        }
                        let mut st = self.state.lock();
                        st.settings.auto_hide_on_mouse_leave = val;
                        self.storage.save_json("settings.json", &st.settings);
                    }
                    "gameModeEnabled" => {
                        {
                            let mut st = self.state.lock();
                            st.settings.game_mode_enabled = val;
                            self.storage.save_json("settings.json", &st.settings);
                        }
                        if let Some(et) = self.edge_trigger.lock().clone() {
                            let _ = self
                                .app
                                .run_on_main_thread(move || et.refresh_suppression_state());
                        }
                    }
                    "widgetTransparent" => {
                        let mut st = self.state.lock();
                        st.settings.widget_transparent = val;
                        let prev = st.settings.widget_transparency;
                        st.settings.widget_transparency = if val {
                            if prev == 0 { 10 } else { prev.max(1) }
                        } else {
                            0
                        };
                        self.storage.save_json("settings.json", &st.settings);
                    }
                    "notificationsEnabled" => {
                        {
                            let mut st = self.state.lock();
                            st.settings.notifications_enabled = val;
                            self.storage.save_json("settings.json", &st.settings);
                        }
                        self.refresh_notification_sources();
                        self.reload_lyrics();
                    }
                    "takeoverSystemNotifications" => {
                        {
                            let mut st = self.state.lock();
                            st.settings.takeover_system_notifications = val;
                            self.storage.save_json("settings.json", &st.settings);
                        }
                        self.refresh_notification_sources();
                    }
                    "widgetStackingEnabled" => {
                        if !self.license.current().is_pro {
                            return;
                        }
                        {
                            let mut st = self.state.lock();
                            st.settings.widget_stacking_enabled = val;
                            self.storage.save_json("settings.json", &st.settings);
                        }
                        self.sync_audio_spectrum_active();
                    }
                    "autoUpdateEnabled" => {
                        {
                            let mut st = self.state.lock();
                            st.settings.auto_update_enabled = val;
                            self.update_wake.notify_one();
                            self.storage.save_json("settings.json", &st.settings);
                        }
                        if val {
                            let c_upd = self.clone();
                            tauri::async_runtime::spawn(async move {
                                c_upd.try_auto_apply_ready_update(false).await;
                            });
                        }
                    }
                    "notificationShowDetails" => {
                        let mut st = self.state.lock();
                        st.settings.notification_show_details = val;
                        self.storage.save_json("settings.json", &st.settings);
                    }
                    _ => return,
                }
                self.broadcast_settings_patched();
            }
            "setNotificationPosition" => {
                if let Some(pos) = msg.get("position").and_then(Value::as_str) {
                    {
                        let mut st = self.state.lock();
                        st.settings.notification_position = crate::notification::popup_position(pos).into();
                        self.storage.save_json("settings.json", &st.settings);
                    }
                    self.broadcast_settings_patched();
                    self.sync_notify_overlay(None);
                }
            }
            "setNotificationDuration" => {
                if let Some(sec) = msg.get("seconds").and_then(Value::as_i64) {
                    let is_pro = self.license.current().is_pro;
                    let max_sec = if is_pro { 31 } else { 5 };
                    {
                        let mut st = self.state.lock();
                        st.settings.notification_duration_seconds = (sec as i32).clamp(0, max_sec);
                        self.storage.save_json("settings.json", &st.settings);
                    }
                    self.broadcast_settings_patched();
                }
            }
            "setNotificationStackGroups" => {
                if let Some(cnt) = msg.get("count").and_then(Value::as_i64) {
                    let is_pro = self.license.current().is_pro;
                    let clamped = if is_pro { (cnt as i32).clamp(2, 5) } else { 2 };
                    {
                        let mut st = self.state.lock();
                        st.settings.notification_max_stack_groups = clamped;
                        self.storage.save_json("settings.json", &st.settings);
                    }
                    self.broadcast_settings_patched();
                }
            }
            "setNotificationExpandMode" => {
                if let Some(mode) = msg.get("mode").and_then(Value::as_str) {
                    let is_pro = self.license.current().is_pro;
                    let normalized = if is_pro && mode.eq_ignore_ascii_case("multi") {
                        "multi".to_string()
                    } else {
                        "single".to_string()
                    };
                    {
                        let mut st = self.state.lock();
                        st.settings.notification_expand_mode = normalized;
                        self.storage.save_json("settings.json", &st.settings);
                    }
                    self.broadcast_settings_patched();
                }
            }
            "setMetricsRefreshInterval" => {
                if let Some(sec) = msg.get("seconds").and_then(Value::as_i64) {
                    let is_pro = self.license.current().is_pro;
                    let clamped = if is_pro { (sec as i32).clamp(1, 5) } else { 2 };
                    {
                        let mut st = self.state.lock();
                        st.settings.metrics_refresh_interval_sec = clamped;
                        self.storage.save_json("settings.json", &st.settings);
                    }
                    self.telemetry_interval_notify.notify_one();
                    self.broadcast_settings_patched();
                }
            }
            "setBottomBarMode" => {
                if let Some(mode) = msg.get("mode").and_then(Value::as_str) {
                    let is_pro = self.license.current().is_pro;
                    let normalized = if is_pro && mode.eq_ignore_ascii_case("autoHide") {
                        "autoHide".to_string()
                    } else {
                        "always".to_string()
                    };
                    {
                        let mut st = self.state.lock();
                        st.settings.bottom_bar_mode = normalized;
                        self.storage.save_json("settings.json", &st.settings);
                    }
                    self.broadcast_settings_patched();
                }
            }
            "setEditTriggerMode" => {
                if let Some(mode) = msg.get("mode").and_then(Value::as_str) {
                    let normalized = if mode.eq_ignore_ascii_case("longPress") {
                        "longPress".to_string()
                    } else {
                        "button".to_string()
                    };
                    {
                        let mut st = self.state.lock();
                        st.settings.edit_trigger_mode = normalized;
                        self.storage.save_json("settings.json", &st.settings);
                    }
                    self.broadcast_settings_patched();
                }
            }
            "setWidgetResizeMode" => {
                if let Some(mode) = msg.get("mode").and_then(Value::as_str) {
                    let normalized = if mode.eq_ignore_ascii_case("drag") {
                        "drag".to_string()
                    } else {
                        "toggle".to_string()
                    };
                    {
                        let mut st = self.state.lock();
                        st.settings.widget_resize_mode = normalized;
                        self.storage.save_json("settings.json", &st.settings);
                    }
                    self.broadcast_settings_patched();
                }
            }
            "openNotificationApp" => {
                let app_id = msg.get("appId").and_then(Value::as_str).unwrap_or("");
                let app_name = msg.get("appName").and_then(Value::as_str).unwrap_or("");
                let group_key = msg.get("groupKey").and_then(Value::as_str).unwrap_or("");
                let from_overlay = msg["fromOverlay"].as_bool().unwrap_or(false);
                // 点击时立即交给系统，不依赖横幅在退场后仍存在。
                activate_or_launch_app(app_id, app_name);
                if !group_key.is_empty() && self.notify.remove_group(group_key).is_some() {
                    self.sync_notify_overlay(None);
                }
                if !app_id.trim().is_empty() {
                    self.sys_notify.clear_app_notifications(app_id);
                }
                if from_overlay {
                    self.post_to_web(json!({"type": "clearNotificationGroup", "key": group_key}));
                } else if self.state.lock().is_floating_overlay {
                    self.slide_out();
                }
            }
            "openSystemNotificationSettings" => {
                open_windows_notification_settings(false);
            }
            "openWindowsBannerSettings" => {
                open_windows_notification_settings(true);
            }
            "setAutoHideDelayMs" => {
                if let Some(ms) = msg.get("ms").and_then(Value::as_i64) {
                    let is_pro = self.license.current().is_pro;
                    let snapped = if is_pro {
                        (((ms as i32).clamp(0, 5000) + 100) / 200) * 200
                    } else {
                        400
                    };
                    {
                        let mut st = self.state.lock();
                        st.settings.auto_hide_delay_ms = snapped;
                        self.storage.save_json("settings.json", &st.settings);
                    }
                    self.broadcast_settings_patched();
                }
            }
            "setSettingsSectionMode" => {
                if let Some(mode) = msg.get("mode").and_then(Value::as_str) {
                    let normalized = if mode.eq_ignore_ascii_case("auto") {
                        "auto".to_string()
                    } else {
                        "always".to_string()
                    };
                    {
                        let mut st = self.state.lock();
                        st.settings.settings_section_mode = normalized;
                        self.storage.save_json("settings.json", &st.settings);
                    }
                    self.broadcast_settings_patched();
                }
            }
            "setSettingsOpenMode" => {
                if let Some(mode) = msg.get("mode").and_then(Value::as_str) {
                    let normalized = if mode.eq_ignore_ascii_case("window") {
                        "window".to_string()
                    } else {
                        "panel".to_string()
                    };
                    {
                        let mut st = self.state.lock();
                        st.settings.settings_open_mode = normalized;
                        self.storage.save_json("settings.json", &st.settings);
                    }
                    self.broadcast_settings_patched();
                }
            }
            "openStandaloneSettings" => {
                let tab = msg.get("tab").and_then(Value::as_str).map(ToString::to_string);
                {
                    let mut st = self.state.lock();
                    st.standalone_settings_open = true;
                    st.is_settings_open_in_web = false;
                    st.is_editing_in_web = false;
                    st.had_foreground_during_settings = false;
                }
                self.open_standalone_settings_window(tab.as_deref());
            }
            "switchToInPanelSettings" => {
                {
                    let mut st = self.state.lock();
                    st.settings.settings_open_mode = "panel".to_string();
                    // 关闭独立窗口到内嵌设置显示之间继续保护侧栏。
                    st.post_modal_grace_until = Some(Instant::now() + Duration::from_millis(400));
                    self.storage.save_json("settings.json", &st.settings);
                }
                self.broadcast_settings_patched();
                if let Some(win) = self.app.get_webview_window("settings_window") {
                    let _ = win.close();
                }
                self.open_in_panel_settings();
            }
            "settingsWindowReady" => {
                self.send_plugin_settings();
                if let Some(win) = self.app.get_webview_window("settings_window") {
                    let _ = win.show();
                    let _ = win.set_focus();
                }
                let m = primary_screen_metrics();
                let max_screen_cols = calculate_max_columns_for_screen(m.work_width_dip());
                let startup_enabled = self.startup.is_enabled();
                let license = self.license.current();
                let update = self.update.current();
                let settings = self.state.lock().settings.clone();
                self.post_to_settings_window(&json!({
                    "type": "settingsInit",
                    "settings": settings,
                    "effectiveTheme": self.theme.effective_theme().as_lower_str(),
                    "license": license,
                    "startupEnabled": startup_enabled,
                    "maxScreenColumns": max_screen_cols,
                    "update": update,
                    "pluginsDirectory": self.plugins.user_plugins_directory().to_string_lossy(),
                    "sysNotifyAccessStatus": self.sys_notify.last_status(),
                    "version": env!("CARGO_PKG_VERSION")
                }));
            }
            "openLogFile" => {
                crate::open_log_file_in_explorer();
            }
            "notify" => {
                let title = msg
                    .get("title")
                    .and_then(Value::as_str)
                    .unwrap_or("提醒");
                let body = msg.get("body").and_then(Value::as_str).unwrap_or("");
                let cat = msg
                    .get("category")
                    .and_then(Value::as_str)
                    .unwrap_or("default");
                let cat_label = msg.get("categoryLabel").and_then(Value::as_str);
                let app_icon = msg
                    .get("appIcon")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| s.starts_with("data:image/"))
                    .map(ToString::to_string);
                let app_id = msg
                    .get("appId")
                    .and_then(Value::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(ToString::to_string);
                let preview = msg
                    .get("preview")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                self.emit_rich_notification(
                    title,
                    body,
                    cat,
                    cat_label,
                    None,
                    app_id,
                    app_icon,
                    Utc::now().timestamp_millis(),
                    preview,
                );
            }
            "lyricsAction" => self.lyric_action(msg["close"].as_bool().unwrap_or(false)),
            "notifyOverlayReady" => {
                {
                    let mut st = self.state.lock();
                    st.notify_overlay_ready = true;
                }
                if self.has_overlay() {
                    self.sync_notify_overlay(None);
                }
            }
            "overlayGroupHover" => {
                if let Some(key) = msg.get("key").and_then(Value::as_str) {
                    let hovered = msg.get("hovered").and_then(Value::as_bool).unwrap_or(false);
                    self.notify.set_hovered(key, hovered);
                }
            }
            "overlayDismissGroup" => {
                if let Some(key) = msg.get("key").and_then(Value::as_str) {
                    if self.notify.remove_group(key).is_some() {
                        self.sync_notify_overlay(None);
                    }
                }
            }
            "overlayMeasuredHeight" => {
                let h = msg.get("heightDip").and_then(Value::as_f64).unwrap_or(0.0);
                if h > 10.0 && self.has_overlay() {
                    let (nh, position) = {
                        let mut st = self.state.lock();
                        st.notify_measured_h_dip = h;
                        (st.notify_hwnd, st.settings.notification_position.clone())
                    };
                    if nh != 0 {
                        self.position_notification(nh, &position, h);
                    }
                }
            }
            "scheduleFocusDeadline" => {
                let end_ms = msg.get("endUnixMs").and_then(Value::as_i64).unwrap_or(0);
                let (def_title, def_body) = crate::i18n::focus_done_fallback(&self.current_language());
                let title = msg
                    .get("title")
                    .and_then(Value::as_str)
                    .unwrap_or(def_title)
                    .to_string();
                let body = msg
                    .get("body")
                    .and_then(Value::as_str)
                    .unwrap_or(def_body)
                    .to_string();
                let mut st = self.state.lock();
                st.focus_deadline_unix_ms = end_ms;
                st.focus_deadline_title = title;
                st.focus_deadline_body = body;
                self.alarm_wake.notify_one();
            }
            "completeFocusDeadline" => {
                let end_ms = msg.get("endUnixMs").and_then(Value::as_i64).unwrap_or(0);
                let (def_title, def_body) = crate::i18n::focus_done_fallback(&self.current_language());
                let fallback_title = msg
                    .get("title")
                    .and_then(Value::as_str)
                    .unwrap_or(def_title)
                    .to_string();
                let fallback_body = msg
                    .get("body")
                    .and_then(Value::as_str)
                    .unwrap_or(def_body)
                    .to_string();
                let to_fire = {
                    let mut st = self.state.lock();
                    if st.focus_deadline_unix_ms > 0
                        && (end_ms <= 0
                            || st.focus_deadline_unix_ms == end_ms
                            || (st.focus_deadline_unix_ms - end_ms).abs() <= 2500)
                    {
                        st.focus_deadline_unix_ms = 0;
                        let t = if st.focus_deadline_title.is_empty() {
                            fallback_title
                        } else {
                            st.focus_deadline_title.clone()
                        };
                        let b = if st.focus_deadline_body.is_empty() {
                            fallback_body
                        } else {
                            st.focus_deadline_body.clone()
                        };
                        Some((st.settings.clone(), t, b))
                    } else {
                        None
                    }
                };
                if let Some((_s, title, body)) = to_fire {
                    self.alarm_wake.notify_one();
                    self.emit_notification(&title, &body, "focus", false);
                }
            }
            "setPluginSwitch" | "setPluginSetting" => {
                let (Some(pid), Some(key)) = (msg["pluginId"].as_str(), msg["key"].as_str()) else { return };
                if !plugin_settings::save(self, pid, key, msg["value"].clone()) { self.setting_failed(pid); }
            }
            "editReminder" => {
                let change = &msg["change"];
                let _guard = self.reminder_io.lock();
                let saved = self.storage.update_plugin_config("plugin.reminders", None, |cfg| {
                    plugin_settings::calendar::apply_change(cfg, change)
                });
                let ok = saved.is_some();
                let config = saved.or_else(|| self.storage.load_scoped_config(true, "plugin.reminders"))
                    .unwrap_or_else(|| json!({"items":[]}));
                self.post_to_web(json!({
                    "type":"pluginConfigUpdated","pluginId":"plugin.reminders","config":config,
                    "request":change["request"],"ok":ok
                }));
                if ok { self.alarm_wake.notify_one(); }
            }
            "savePluginConfig" => {
                let (Some(pid), Some(cfg)) = (msg["pluginId"].as_str(), msg.get("config")) else { return };
                if self.plugins.settings_only(pid) { return; }
                if let Some(group) = self.plugins.settings_groups().into_iter().find(|g| g.id == pid) {
                    if !self.update_plugin(pid, |saved| {
                        plugin_settings::merge_card(&group.settings, saved, cfg, &msg["base"])
                    }) { self.setting_failed(pid); }
                } else if pid == "plugin.reminders" {
                    let _guard = self.reminder_io.lock();
                    // 设置窗口可能刚写入日程，旧的卡片快照不能覆盖这次修改。
                    let saved = self.storage.update_plugin_config(pid, None, |current| {
                        if msg.get("baseItems").is_some_and(|base| base != &current["items"]) {
                            return false;
                        }
                        if !cfg["items"].is_array() { return false; }
                        current["items"] = cfg["items"].clone();
                        true
                    });
                    if let Some(cfg) = saved {
                        self.post_to_settings_window(&json!({"type":"pluginConfigUpdated","pluginId":pid,"config":cfg}));
                        self.alarm_wake.notify_one();
                    } else {
                        let stored = self.storage.load_scoped_config(true, pid).unwrap_or_else(|| json!({"items":[]}));
                        self.post_to_web(json!({"type":"pluginConfigUpdated","pluginId":pid,"config":stored}));
                        self.setting_failed(pid);
                    }
                } else if !self.storage.save_scoped_config(true, pid, cfg) { self.setting_failed(pid); }
            }
            "saveWidgetConfig" => {
                if let (Some(wt), Some(cfg)) = (
                    msg.get("widgetType").and_then(Value::as_str),
                    msg.get("config"),
                ) {
                    let _ = self.storage.save_scoped_config(false, wt, cfg);
                }
            }
            "captureAction" => {
                // 截图插件原生动作（截图/滚动拼接/固定到桌面/取色/格式转换/录屏/快捷键）
                self.dispatch_capture_action(&msg).await;
            }
            "readScopedCache" => {
                let req_id = msg
                    .get("reqId")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let is_plugin = msg
                    .get("isPlugin")
                    .and_then(Value::as_bool)
                    .unwrap_or(true);
                let scope_id = msg.get("scopeId").and_then(Value::as_str).unwrap_or("");
                let key = msg.get("key").and_then(Value::as_str).unwrap_or("");
                let content = self.storage.read_scoped_cache(is_plugin, scope_id, key);
                self.post_to_web(json!({
                    "type": "scopedCacheResult",
                    "reqId": req_id,
                    "content": content
                }));
            }
            "writeScopedCache" => {
                let is_plugin = msg
                    .get("isPlugin")
                    .and_then(Value::as_bool)
                    .unwrap_or(true);
                let scope_id = msg.get("scopeId").and_then(Value::as_str).unwrap_or("");
                let key = msg.get("key").and_then(Value::as_str).unwrap_or("");
                let content = msg.get("content").and_then(Value::as_str).unwrap_or("");
                let _ = self
                    .storage
                    .write_scoped_cache(is_plugin, scope_id, key, content);
            }
            "execSystemSwitch" => {
                let action = msg
                    .get("action")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                if action == "dnd" {
                    let enabled = {
                        let mut st = self.state.lock();
                        st.settings.notifications_enabled = !st.settings.notifications_enabled;
                        self.storage.save_json("settings.json", &st.settings);
                        st.settings.notifications_enabled
                    };
                    self.reload_lyrics();
                    let ctrl = self.system_control.clone();
                    let sw = tauri::async_runtime::spawn_blocking(move || ctrl.get_state(false))
                        .await
                        .unwrap_or_default();
                    let m_text = if enabled {
                        "已关闭勿扰模式"
                    } else {
                        "已开启勿扰模式"
                    };
                    self.post_to_web(json!({
                        "type": "systemSwitchesUpdated",
                        "switches": sw,
                        "notificationsEnabled": enabled,
                        "ok": true,
                        "message": m_text,
                        "action": "dnd"
                    }));
                } else if action == "keepAwake" {
                    let next = !self.system_control.keep_awake_enabled();
                    self.system_control.set_keep_awake_flag(next);
                    let ctrl_ui = self.system_control.clone();
                    let _ = self.app.run_on_main_thread(move || {
                        ctrl_ui.set_keep_awake_on_calling_thread(next);
                    });
                    let ctrl = self.system_control.clone();
                    let mut sw = tauri::async_runtime::spawn_blocking(move || ctrl.get_state(false))
                        .await
                        .unwrap_or_default();
                    sw.keep_awake = next;
                    let m_text = if next {
                        "已开启屏幕常亮防休眠"
                    } else {
                        "已恢复系统默认休眠"
                    };
                    self.post_to_web(json!({
                        "type": "systemSwitchesUpdated",
                        "switches": sw,
                        "ok": true,
                        "message": m_text,
                        "action": "keepAwake"
                    }));
                } else {
                    let ctrl = self.system_control.clone();
                    let act_clone = action.clone();
                    if let Ok((ok, m_text, sw)) =
                        tauri::async_runtime::spawn_blocking(move || ctrl.execute_switch(&act_clone)).await
                    {
                        if ok && action == "systemDark" {
                            if let Some(new_eff) = self.theme.refresh_from_system() {
                                self.apply_backdrop();
                                let sel = self.theme.selected_mode().as_pascal_str();
                                self.post_to_web(json!({
                                    "type": "themeChanged",
                                    "effectiveTheme": new_eff.as_lower_str(),
                                    "selectedMode": sel
                                }));
                            }
                        }
                        self.post_to_web(json!({
                            "type": "systemSwitchesUpdated",
                            "switches": sw,
                            "ok": ok,
                            "message": m_text,
                            "action": action
                        }));
                        if action == "cleanMemory" && !m_text.is_empty() {
                            let lang = self.current_language();
                            self.emit_notification_with_label(
                                crate::i18n::clean_memory_title(&lang),
                                &m_text,
                                "shortcuts",
                                None,
                                false,
                            );
                        }
                    }
                }
            }
            "requestLyrics" => {
                let title = msg
                    .get("title")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let artist = msg
                    .get("artist")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let album = msg
                    .get("album")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let dur = msg
                    .get("durationSec")
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0);
                let app_id = msg
                    .get("appId")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let track_id = msg
                    .get("trackId")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let force = msg.get("force").and_then(Value::as_bool).unwrap_or(false);
                if !force && self.lyrics.lock().waiting_for(&title, &artist) { return; }
                let req = crate::services::native_data::LyricsLookupReq {
                    title: title.clone(),
                    artist: artist.clone(),
                    album,
                    duration_sec: dur,
                    app_id,
                    track_id,
                    force,
                };
                self.lookup_lyrics(req).await;
            }
            "pickQuickLink" => {
                let lang = self.current_language();
                self.begin_modal_dialog();
                let picked = run_sta_dialog(move || pick_quick_link_dialog(&lang)).await.flatten();
                self.end_modal_dialog();
                if let Some(item) = picked {
                    self.post_to_web(json!({
                        "type": "quickLinkPicked",
                        "request": msg["request"],
                        "item": item
                    }));
                }
            }
            "pickPhotoFiles" => {
                let append = msg.get("append").and_then(Value::as_bool).unwrap_or(false);
                let slot = msg.get("slot").and_then(Value::as_i64).unwrap_or(-1) as i32;
                let lang = self.current_language();
                self.begin_modal_dialog();
                let chosen = run_sta_dialog(move || pick_photo_files_dialog(slot >= 0, &lang))
                    .await
                    .unwrap_or_default();
                self.end_modal_dialog();

                if !chosen.is_empty() {
                    let mut current = if (0..24).contains(&slot) || append {
                        self.native_data.get_effective_photo_slots()
                    } else {
                        self.native_data.get_referenced_photo_files()
                    };
                    if (0..24).contains(&slot) {
                        let idx = slot as usize;
                        while current.len() <= idx {
                            current.push(String::new());
                        }
                        current[idx] = chosen[0].clone();
                    } else if append {
                        for f in chosen {
                            if current.len() >= 24 {
                                break;
                            }
                            if !current.iter().any(|x| x.eq_ignore_ascii_case(&f)) {
                                current.push(f);
                            }
                        }
                    } else {
                        current = chosen.into_iter().take(24).collect();
                    }
                    if !self.update_plugin("plugin.photos", |cfg| { cfg["files"] = json!(current); true }) {
                        self.setting_failed("plugin.photos");
                        return;
                    }
                    self.native_data.set_referenced_photo_files(Some(current.clone()));
                    let cache_dir = self.storage.get_plugin_cache_directory("plugin.photos");
                    let nd = self.native_data.clone();
                    let (photos, files) = tauri::async_runtime::spawn_blocking(move || {
                        nd.list_local_photo_urls(&cache_dir)
                    })
                    .await
                    .unwrap_or_default();

                    self.post_to_web(json!({
                        "type": "photoFilesPicked",
                        "files": files,
                        "photos": photos,
                        "slot": slot
                    }));
                }
            }
            "copyClipboardItem" => {
                if let Some(id) = msg.get("id").and_then(Value::as_str) {
                    let ok = self.clipboard.copy_item_to_system_clipboard(id);
                    self.post_to_web(json!({
                        "type": "clipboardCopied",
                        "id": id,
                        "ok": ok
                    }));
                }
            }
            "copyText" => {
                if let Some(txt) = msg.get("text").and_then(Value::as_str) {
                    if !txt.is_empty() {
                        let _ = self.clipboard.copy_plain_text_suppressed(txt, 800);
                    }
                }
            }
            "pinClipboardItem" => {
                if let Some(id) = msg.get("id").and_then(Value::as_str) {
                    let items = self.clipboard.toggle_pin(id);
                    self.post_to_web(json!({ "type": "clipboardUpdated", "items": items }));
                }
            }
            "deleteClipboardItem" => {
                if let Some(id) = msg.get("id").and_then(Value::as_str) {
                    let items = self.clipboard.delete_item(id);
                    self.post_to_web(json!({ "type": "clipboardUpdated", "items": items }));
                }
            }
            "clearClipboardHistory" => {
                let items = self.clipboard.clear_unpinned();
                self.post_to_web(json!({ "type": "clipboardUpdated", "items": items }));
            }
            "fileDropToggle" => {
                let enable = msg.get("enable").and_then(Value::as_bool).unwrap_or(false);
                self.file_drop.toggle(enable).await;
            }
            "fileDropRefresh" => {
                self.file_drop.announce_now();
                self.post_to_web(json!({
                    "type": "fileDropUpdated",
                    "fileDrop": self.file_drop.snapshot()
                }));
            }
            "fileDropPickDir" => {
                let cur = self.file_drop.receive_directory();
                let title = crate::i18n::file_drop_pick_dir_title(&self.current_language());
                self.begin_modal_dialog();
                let picked = run_sta_dialog(move || {
                    rfd::FileDialog::new()
                        .set_title(title)
                        .set_directory(cur)
                        .pick_folder()
                })
                .await
                .flatten();
                self.end_modal_dialog();

                if let Some(dir) = picked {
                    let dir_str = dir.to_string_lossy().to_string();
                    if !self.update_plugin("plugin.filedrop", |cfg| { cfg["receiveDir"] = json!(dir_str); true }) {
                        self.setting_failed("plugin.filedrop");
                        return;
                    }
                    self.file_drop.set_receive_directory(&dir);
                    self.post_to_web(json!({
                        "type": "fileDropUpdated",
                        "fileDrop": self.file_drop.snapshot()
                    }));
                }
            }
            "fileDropOpenDir" => {
                let dir = self.file_drop.receive_directory();
                let _ = fs::create_dir_all(&dir);
                let _ = Command::new("explorer.exe").arg(dir).spawn();
            }
            "fileDropSendToPeer" => {
                let fp = msg
                    .get("fingerprint")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                if !fp.is_empty() {
                    let title = crate::i18n::file_drop_send_files_title(&self.current_language());
                    self.begin_modal_dialog();
                    let picked = run_sta_dialog(move || {
                        rfd::FileDialog::new()
                            .set_title(title)
                            .pick_files()
                            .unwrap_or_default()
                    })
                    .await
                    .unwrap_or_default();
                    self.end_modal_dialog();

                    if !picked.is_empty() {
                        let fd = self.file_drop.clone();
                        tauri::async_runtime::spawn(async move {
                            fd.send_files_to_peer(&fp, picked).await;
                        });
                    }
                }
            }
            "syncCalendarIcs" => {
                let url = msg
                    .get("url")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let force = msg.get("force").and_then(Value::as_bool).unwrap_or(false);
                let (ok, message, events) = self
                    .native_data
                    .fetch_calendar_ics(&self.storage, &url, force)
                    .await;
                if ok && !plugin_settings::calendar::save_events(self, &url, &events) { return; }
                self.post_to_web(json!({"type":"pluginActionResult", "ok":ok, "message": message}));
                self.post_to_web(json!({
                    "type": "calendarIcsResult",
                    "url": url,
                    "ok": ok,
                    "message": message,
                    "events": events
                }));
            }
            "setWidgetBackground" => {
                let Some(sidebar) = msg["sidebar"].as_bool() else { return };
                let Ok(value) = serde_json::from_value::<crate::models::WidgetBackground>(msg["value"].clone()) else { return };
                {
                    let mut st = self.state.lock();
                    let target = if sidebar { &mut st.settings.sidebar_background } else { &mut st.settings.desktop_background };
                    *target = Some(value.normalized());
                    self.storage.save_json("settings.json", &st.settings);
                }
                self.broadcast_settings_patched();
            }
            "setWidgetBackgroundBlur" => {
                if let Some(value) = msg["value"].as_i64() {
                    {
                        let mut st = self.state.lock();
                        st.settings.widget_background_blur = value.clamp(0, 100) as i32;
                        self.storage.save_json("settings.json", &st.settings);
                    }
                    self.broadcast_settings_patched();
                }
            }
            "setWidgetTransparency" => {
                if let Some(val) = msg.get("value").and_then(Value::as_i64) {
                    let clamped = (val as i32).clamp(0, 100);
                    {
                        let mut st = self.state.lock();
                        st.settings.widget_transparency = clamped;
                        st.settings.widget_transparent = clamped > 0;
                        self.storage.save_json("settings.json", &st.settings);
                    }
                    self.broadcast_settings_patched();
                }
            }
            "setStartup" => {
                let desired = msg
                    .get("enabled")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let startup = self.startup.clone();
                if let Ok(((ok, message), actual)) = tauri::async_runtime::spawn_blocking(move || {
                    let r = startup.set_enabled(desired);
                    let act = startup.is_enabled();
                    (r, act)
                })
                .await
                {
                    self.post_to_web(json!({
                        "type": "startupState",
                        "enabled": actual,
                        "ok": ok,
                        "message": message
                    }));
                }
            }
            "activateLicense" => {
                let code = msg.get("code").and_then(Value::as_str).unwrap_or("");
                let (ok, message, status) = self.license.activate(code);
                self.post_to_web(json!({
                    "type": "licenseResult",
                    "ok": ok,
                    "message": message,
                    "status": status
                }));
            }
            "refreshPlugins" => {
                let list = self.plugins.discover_all();
                self.refresh_notification_sources();
                self.send_plugin_settings();
                self.post_to_web(json!({
                    "type": "pluginsUpdated",
                    "plugins": list,
                    "pluginSettingsGroups": plugin_settings::groups(self)
                }));
            }
            "openPluginsFolder" => {
                let dir = self.plugins.user_plugins_directory().to_path_buf();
                let _ = fs::create_dir_all(&dir);
                let _ = Command::new("explorer.exe").arg(dir).spawn();
            }
            "launch" => {
                if let Some(target) = msg.get("target").and_then(Value::as_str) {
                    launch_external_target(target);
                }
            }
            "mediaControl" => {
                let action = msg
                    .get("action")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                if action == "setVolume" {
                    if let Some(vol) = msg.get("volume").and_then(Value::as_i64) {
                        let ctrl = self.system_control.clone();
                        let v = vol as i32;
                        if let Ok((ok, m_text, sw)) =
                            tauri::async_runtime::spawn_blocking(move || ctrl.set_master_volume(v)).await
                        {
                            self.post_to_web(json!({
                                "type": "systemSwitchesUpdated",
                                "switches": sw,
                                "ok": ok,
                                "message": m_text,
                                "action": "setVolume"
                            }));
                        }
                    }
                } else {
                    let app_id = msg
                        .get("sessionId")
                        .or_else(|| msg.get("appId"))
                        .and_then(Value::as_str)
                        .map(ToString::to_string);
                    let seek = msg.get("seekSec").and_then(Value::as_f64);
                    let is_transport = matches!(action.as_str(), "playPause" | "toggle" | "play" | "pause" | "next" | "prev");
                    let nd = self.native_data.clone();
                    if let Ok(media) = tauri::async_runtime::spawn_blocking(move || {
                        nd.control_media(&action, app_id.as_deref(), seek)
                    })
                    .await
                    {
                        self.update_lyrics(&media);
                        let media_val = self.prepare_media_payload(media, false);
                        self.post_to_web(json!({
                            "type": "telemetry",
                            "media": media_val
                        }));
                    }
                    let c_follow = self.clone();
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(Duration::from_millis(260)).await;
                        c_follow.push_live_telemetry(true).await;
                        if is_transport {
                            tokio::time::sleep(Duration::from_millis(500)).await;
                            c_follow.push_live_telemetry(true).await;
                        }
                    });
                }
            }
            "searchWeatherCity" => {
                let q = msg
                    .get("query")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let cities = self.weather.search_cities(&q).await;
                self.post_to_web(json!({
                    "type": "weatherCities",
                    "query": q,
                    "cities": cities
                }));
            }
            "selectWeatherCity" => {
                let id = msg
                    .get("id")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .trim()
                    .to_string();
                if !id.is_empty() {
                    let name = msg
                        .get("name")
                        .and_then(Value::as_str)
                        .unwrap_or("上海")
                        .to_string();
                    let adm2 = msg
                        .get("adm2")
                        .and_then(Value::as_str)
                        .unwrap_or(&name)
                        .to_string();
                    let mut next = self.state.lock().settings.clone();
                    next.weather_location_id = id;
                    next.weather_city_name = name;
                    next.weather_parent_city = adm2;
                    if !self.update_plugin("plugin.weather", |cfg| {
                        plugin_settings::weather::save_city(cfg, &next);
                        true
                    }) {
                        self.setting_failed("plugin.weather");
                        return;
                    }
                    {
                        let mut st = self.state.lock();
                        st.settings.weather_location_id = next.weather_location_id;
                        st.settings.weather_city_name = next.weather_city_name;
                        st.settings.weather_parent_city = next.weather_parent_city;
                    }
                    self.broadcast_settings_patched();
                    self.refresh_weather_in_background(true).await;
                }
            }
            "refreshWeather" => {
                self.refresh_weather_in_background(true).await;
            }
            "setUpdateInterval" => {
                if let Some(h) = msg.get("hours").and_then(Value::as_i64) {
                    let norm = UpdateService::normalize_interval_hours(h as i32);
                    {
                        let mut st = self.state.lock();
                        st.settings.update_check_interval_hours = norm;
                        self.storage.save_json("settings.json", &st.settings);
                    }
                    self.broadcast_settings_patched();
                    self.update_wake.notify_one();
                }
            }
            "checkUpdateNow" => {
                let c_upd = self.clone();
                tauri::async_runtime::spawn(async move {
                    c_upd.update.check_and_auto_download(true).await;
                    c_upd.try_auto_apply_ready_update(true).await;
                    c_upd.update_wake.notify_one();
                });
            }
            "installUpdate" => {
                self.update.mark_installing();
                match self.update.try_launch_pending_update() {
                    Ok(()) => {
                        self.exit_for_update();
                    }
                    Err(err) => {
                        self.update.mark_install_failed(err);
                    }
                }
            }
            "openFeedback" => {
                self.open_feedback_issues();
            }
            "close" => {
                self.slide_out();
            }
            _ => {}
        }
    }

    fn open_feedback_issues(&self) {
        let m = primary_screen_metrics();
        let ver = env!("CARGO_PKG_VERSION");
        let lic = self.license.current();
        let lic_text = if lic.is_pro {
            match lic.serial.as_deref() {
                Some(sn) if !sn.is_empty() => format!("已激活（Pro 专业版 · SN: {sn}）"),
                _ => "已激活（Pro 专业版）".to_string(),
            }
        } else {
            "未激活（免费版）".to_string()
        };

        let (cols, theme, desktop_bg, sidebar_bg) = {
            let st = self.state.lock();
            let describe = |profile: Option<crate::models::WidgetBackground>| {
                let bg = profile.unwrap_or(crate::models::WidgetBackground {
                    glass: st.settings.transparent_background,
                    solid_transparency: 0,
                    glass_transparency: st.settings.widget_transparency.clamp(0, 100) as u8,
                    blur: st.settings.widget_background_blur.clamp(0, 100) as u8,
                });
                if bg.glass {
                    format!("毛玻璃 透明度 {}% 模糊 {}%", bg.glass_transparency, bg.blur)
                } else {
                    format!("纯色 透明度 {}%", bg.solid_transparency)
                }
            };
            (
                st.settings.columns,
                st.settings.theme.as_pascal_str(),
                describe(st.settings.desktop_background),
                describe(st.settings.sidebar_background),
            )
        };

        let raw_log_path = crate::log::file_path()
            .unwrap_or_else(|| self.storage.exe_directory().join(crate::log::LOG_FILE_NAME));
        let (log_summary, recent_lines) = match fs::metadata(&raw_log_path) {
            Ok(meta) => {
                let len = meta.len();
                let sz = if len >= 1024 * 1024 {
                    format!("{:.2} MB", (len as f64) / (1024.0 * 1024.0))
                } else {
                    format!("{:.1} KB", ((len as f64) / 1024.0).max(0.1))
                };
                let summary = format!(
                    "{}（{sz}）",
                    sanitize_path_for_issue(&raw_log_path.to_string_lossy())
                );
                let lines = read_recent_sanitized_log_lines(&raw_log_path, 32 * 1024, 80);
                (summary, lines)
            }
            Err(_) => (
                format!(
                    "{}（尚未生成）",
                    sanitize_path_for_issue(&raw_log_path.to_string_lossy())
                ),
                Vec::new(),
            ),
        };

        let header = [
            "### 问题描述 / 功能建议".to_string(),
            "（请在此描述遇到的问题或功能建议，可附截图）".to_string(),
            String::new(),
            "### 运行环境".to_string(),
            format!("- MinusOne 版本：v{ver} (Tauri Rust)"),
            format!("- 是否激活：{lic_text}"),
            format!(
                "- 屏幕工作区：{:.0}×{:.0} DIP ({:.0}% 缩放)",
                m.work_width_dip(),
                m.work_height_dip(),
                m.scale_x * 100.0
            ),
            format!(
                "- 面板配置：{cols} 列 · 主题 {theme} · 桌面 {desktop_bg} · 侧滑 {sidebar_bg}"
            ),
            format!("- 日志文件：{log_summary}"),
        ]
        .join("\r\n");

        let build_tpl = |slice: &[String], truncated: bool| -> String {
            if slice.is_empty() {
                return header.clone();
            }
            let mut body = slice.join("\r\n");
            if truncated {
                body = format!(
                    "# 为避免浏览器 URL 超长，此处仅预填最近 {} 行；完整最近 {} 行已复制到剪贴板，可按 Ctrl+V 粘贴\r\n{}",
                    slice.len(),
                    recent_lines.len(),
                    body
                );
            }
            [
                header.as_str(),
                "",
                "### 运行日志（MinusOne.log）",
                "<details>",
                "<summary>点击展开最近运行日志</summary>",
                "",
                "```text",
                &body,
                "```",
                "</details>",
            ]
            .join("\r\n")
        };

        let full_clip = build_tpl(&recent_lines, false);
        let _ = self.clipboard.copy_plain_text_suppressed(&full_clip, 600);

        let mut line_count = recent_lines.len().min(25);
        let mut encoded;
        loop {
            let start = recent_lines.len().saturating_sub(line_count);
            let tpl = build_tpl(
                &recent_lines[start..],
                line_count > 0 && line_count < recent_lines.len(),
            );
            encoded = urlencoding::encode(&tpl).into_owned();
            if encoded.len() <= 3200 || line_count == 0 {
                break;
            }
            line_count = line_count.saturating_sub(3);
        }

        let issue_url =
            format!("https://gitee.com/gyl_coding/minus-one/issues/new?issue%5Bdescription%5D={encoded}");
        launch_external_target(&issue_url);
    }
}

// 桌面与侧滑模式共用工作区右边界，组件内边距由前端保留。
// 首次估高和实际测高共用停靠规则，避免通知更新时跳回右侧。
fn popup_bounds(
    (right_x, top, width, height): (f64, f64, f64, f64),
    work_left: f64, position: &str, content_h: f64,
) -> (f64, f64, f64, f64) {
    let pos = crate::notification::popup_position(position);
    let h = (content_h + 28.0).clamp(80.0, height);
    let x = if pos.ends_with("Left") { work_left } else { right_x };
    let y = if pos.starts_with("Bottom") { top + height - h } else { (top - 10.0).max(0.0) };
    (x, y, width, h)
}

#[test]
fn popup_corners_keep_anchor_after_resize() {
    for (pos, x, bottom) in [
        ("TopLeft", 48., false), ("BottomLeft", 48., true),
        ("TopRight", 900., false), ("BottomRight", 900., true),
        ("invalid", 900., false),
    ] {
        for content in [40., 230., 1500.] {
            let (left, y, w, h) = popup_bounds((900., 30., 356., 800.), 48., pos, content);
            assert_eq!((left, w), (x, 356.));
            assert_eq!(if bottom { y + h } else { y }, if bottom { 830. } else { 20. });
        }
    }
}

fn panel_left_dip(work_right: f64, width: f64) -> f64 {
    work_right - width
}

#[test]
fn panel_flush_right_at_common_scales() {
    for columns in [2, 3, 5] {
        let width = calculate_panel_width(columns);
        for scale in [1.0, 1.25, 1.5, 1.75, 2.0] {
            let left = panel_left_dip(2560.0 / scale, width);
            assert_eq!((left * scale).round() + (width * scale).round(), 2560.0);
        }
    }
}

// 仅在打开保护期的边界、对话框宽限期结束时额外复核。
fn window_check_delay(elapsed: Option<Duration>, grace: Option<Duration>) -> Duration {
    let next = elapsed.and_then(|age| {
        [280, 420, 750].into_iter().map(Duration::from_millis)
            .find(|&limit| limit > age).map(|limit| limit - age)
    }).unwrap_or(Duration::from_secs(1));
    grace.map_or(next, |remaining| remaining.min(next))
}

#[test]
fn window_check_respects_grace_and_opening() {
    let ms = Duration::from_millis;
    assert_eq!(window_check_delay(Some(ms(270)), None), ms(10));
    assert_eq!(window_check_delay(Some(ms(280)), None), ms(140));
    assert_eq!(window_check_delay(Some(ms(420)), None), ms(330));
    assert_eq!(window_check_delay(Some(ms(900)), Some(ms(125))), ms(125));
    assert_eq!(window_check_delay(None, None), ms(1000));
}

// 进程外事件在注册它的窗口线程上回调。只发出唤醒信号，避免回调中枚举窗口。
thread_local! {
    static DESKTOP_HOOKS: std::cell::RefCell<(Weak<AppCore>, Vec<HWINEVENTHOOK>)> =
        std::cell::RefCell::new((Weak::new(), Vec::new()));
}

unsafe extern "system" fn desktop_event(
    _: HWINEVENTHOOK, _event: u32, _hwnd: HWND, _: i32, _: i32, _: u32, _: u32,
) {
    DESKTOP_HOOKS.with(|slot| {
        if let Some(core) = slot.borrow().0.upgrade() {
            core.desktop_changed.notify_one();
            core.wake_window_checks();
            if _event == windows::Win32::UI::WindowsAndMessaging::EVENT_SYSTEM_FOREGROUND {
                core.check_notification_foreground(_hwnd.0 as isize);
            }
        }
    });
}

fn uninstall_desktop_events() {
    let (_, hooks) = DESKTOP_HOOKS.with(|slot| slot.take());
    for hook in hooks {
        unsafe { let _ = UnhookWinEvent(hook); }
    }
}

fn install_desktop_events(core: &Arc<AppCore>) {
    use windows::Win32::UI::WindowsAndMessaging::{
        EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MINIMIZEEND, EVENT_SYSTEM_MINIMIZESTART,
        EVENT_SYSTEM_MOVESIZEEND, EVENT_SYSTEM_DESKTOPSWITCH, EVENT_OBJECT_CLOAKED,
        EVENT_OBJECT_UNCLOAKED, WINEVENT_OUTOFCONTEXT,
    };
    uninstall_desktop_events();
    let mut hooks = Vec::new();
    let events = [
        (EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND),
        (EVENT_SYSTEM_MOVESIZEEND, EVENT_SYSTEM_MOVESIZEEND),
        (EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZEEND),
        (EVENT_SYSTEM_DESKTOPSWITCH, EVENT_SYSTEM_DESKTOPSWITCH),
        (EVENT_OBJECT_CLOAKED, EVENT_OBJECT_UNCLOAKED),
    ];
    for (start, end) in events {
        let hook = unsafe {
            SetWinEventHook(start, end, None, Some(desktop_event), 0, 0, WINEVENT_OUTOFCONTEXT)
        };
        if !hook.is_invalid() {
            hooks.push(hook);
        }
    }
    core.desktop_hooks_ready.store(hooks.len() == events.len(), Ordering::Relaxed);
    DESKTOP_HOOKS.with(|slot| slot.replace((Arc::downgrade(core), hooks)));
}

unsafe extern "system" fn sidebar_subclass_proc(
    hwnd: HWND,
    msg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _uid: usize,
    ref_data: usize,
) -> LRESULT {
    if ref_data != 0 {
        let core_ptr = ref_data as *const AppCore;
        let core = &*core_ptr;

        #[cfg(feature = "im-reminders")]
        if msg >= 0xc000 && core.im.lock().flash(hwnd, msg, wparam.0) {
            let target = lparam.0;
            if let Some(pid) = im_reminders::flash_pid(target) {
                Arc::increment_strong_count(core_ptr);
                let app = Arc::from_raw(core_ptr);
                tauri::async_runtime::spawn(app.handle_im_flash(target, pid));
            }
        }
        match msg {
            windows::Win32::UI::WindowsAndMessaging::WM_NCDESTROY => {
                #[cfg(feature = "im-reminders")]
                core.im.lock().stop(hwnd);
                uninstall_desktop_events();
                core.app_usage.unregister();
            }
            windows::Win32::UI::WindowsAndMessaging::WM_TIMECHANGE => {
                core.post_to_web(json!({ "type": "clockChanged" }));
                core.alarm_wake.notify_one();
                core.update_wake.notify_one();
            }
            windows::Win32::UI::WindowsAndMessaging::WM_POWERBROADCAST => {
                use windows::Win32::UI::WindowsAndMessaging::{PBT_APMRESUMEAUTOMATIC, PBT_APMRESUMESUSPEND};
                if matches!(wparam.0 as u32, PBT_APMRESUMEAUTOMATIC | PBT_APMRESUMESUSPEND) {
                    core.alarm_wake.notify_one();
                    core.update_wake.notify_one();
                }
                core.app_usage.power(wparam.0, lparam.0);
            }
            WM_STYLECHANGING => {
                if wparam.0 == (GWL_EXSTYLE.0 as usize) && lparam.0 != 0 {
                    let ss = &mut *(lparam.0 as *mut STYLESTRUCT);
                    ss.styleNew = (ss.styleNew & !WS_EX_APPWINDOW.0) | WS_EX_TOOLWINDOW.0;
                }
            }
            WM_WINDOWPOSCHANGING => {
                if core.is_resting_on_desktop_layer() && lparam.0 != 0 {
                    let wp = &mut *(lparam.0 as *mut WINDOWPOS);
                    // 允许 HWND_NOTOPMOST 先行通过以清除 WS_EX_TOPMOST 位，随后非 NoZOrder 变更压入 HWND_BOTTOM
                    if wp.hwndInsertAfter != HWND_NOTOPMOST
                        && (wp.flags.0 & SWP_NOZORDER.0) == 0
                    {
                        wp.hwndInsertAfter = HWND_BOTTOM;
                    }
                    let locked_rect = {
                        let st = core.state.lock();
                        if st.is_open && st.first_paint_done && !st.is_elevating {
                            st.resting_bounds_px
                        } else {
                            None
                        }
                    };
                    if let Some((rx, ry, rw, rh)) = locked_rect {
                        if (wp.flags.0 & SWP_NOMOVE.0) == 0 {
                            wp.x = rx;
                            wp.y = ry;
                        }
                        if (wp.flags.0 & SWP_NOSIZE.0) == 0 {
                            wp.cx = rw;
                            wp.cy = rh;
                        }
                    }
                }
            }
            WM_DWMCOMPOSITIONCHANGED => {
                apply_win11_backdrop(hwnd, core.theme.effective_theme());
            }
            WM_DISPLAYCHANGE => {
                let m = primary_screen_metrics();
                let screen_max = calculate_max_columns_for_screen(m.work_width_dip());
                // 切换全屏应用时可能收到重复的显示消息。只更新实际变化的几何位置，
                // 保持桌面归属、层级和合成背景，避免在桌面切换动画中重新挂接窗口。
                if core.is_resting_on_desktop_layer() {
                    let bounds = AppCore::panel_bounds_px(core.panel_bounds_dip());
                    let changed = {
                        let mut st = core.state.lock();
                        st.is_open && !st.is_elevating && st.resting_bounds_px.replace(bounds) != Some(bounds)
                    };
                    if changed {
                        use windows::Win32::UI::WindowsAndMessaging::{SetWindowPos, SWP_NOACTIVATE};
                        let (x, y, w, h) = bounds;
                        let _ = SetWindowPos(hwnd, HWND::default(), x, y, w, h, SWP_NOACTIVATE | SWP_NOZORDER);
                    }
                }
                core.post_to_web(json!({
                    "type": "screenMetrics",
                    "maxScreenColumns": screen_max
                }));
            }
            WM_SETTINGCHANGE => {
                if let Some(new_eff) = core.theme.refresh_from_system() {
                    apply_win11_backdrop(hwnd, new_eff);
                    let sel = core.theme.selected_mode().as_pascal_str();
                    core.post_to_web(json!({
                        "type": "themeChanged",
                        "effectiveTheme": new_eff.as_lower_str(),
                        "selectedMode": sel
                    }));
                }
            }
            WM_CLIPBOARDUPDATE_MSG => {
                Arc::increment_strong_count(core_ptr);
                let arc_core = Arc::from_raw(core_ptr);
                tauri::async_runtime::spawn_blocking(move || {
                    if let Some(items) = arc_core.clipboard.on_clipboard_updated() {
                        arc_core.post_to_web(json!({
                            "type": "clipboardUpdated",
                            "items": items
                        }));
                    }
                });
            }
            WM_ACTIVATE => {
                core.wake_window_checks();
                let active_state = wparam.0 & 0xFFFF;
                if active_state == 0 {
                    Arc::increment_strong_count(core_ptr);
                    let arc_core = Arc::from_raw(core_ptr);
                    let seq = core.state.lock().desktop_return_seq();
                    let wait_for_desktop = seq.is_some() && core.is_cursor_inside_panel_bounds();
                    if wait_for_desktop {
                        core.desktop_changed.notify_one();
                    }
                    tauri::async_runtime::spawn(async move {
                        let delay = if wait_for_desktop { 150 } else { 10 };
                        tokio::time::sleep(Duration::from_millis(delay)).await;
                        if !wait_for_desktop || arc_core.state.lock().desktop_return_seq() == seq {
                            arc_core.on_window_deactivated();
                        }
                    });
                }
            }
            _ => {}
        }
    }
    DefSubclassProc(hwnd, msg, wparam, lparam)
}

/// Run native Windows file/folder pickers (`rfd` / `IFileOpenDialog`) on a fresh OS thread
/// with no prior COM MTA initialization, avoiding `RPC_E_CHANGED_MODE` on Tokio blocking threads.
async fn run_sta_dialog<T, F>(f: F) -> Option<T>
where
    T: Send + 'static,
    F: FnOnce() -> T + Send + 'static,
{
    let (tx, rx) = tokio::sync::oneshot::channel();
    let _ = std::thread::Builder::new()
        .name("m1-sta-dialog".to_string())
        .spawn(move || {
            let res = f();
            let _ = tx.send(res);
        });
    rx.await.ok()
}

fn sync_referenced_photos(nd: &NativeDataService, cfg_opt: Option<&Value>) {
    if let Some(arr) = cfg_opt
        .and_then(|v| v.get("files"))
        .and_then(Value::as_array)
    {
        let list: Vec<String> = arr
            .iter()
            .filter_map(Value::as_str)
            .map(ToString::to_string)
            .collect();
        nd.set_referenced_photo_files(Some(list));
    } else {
        nd.set_referenced_photo_files(None);
    }
}

async fn wait_for_deadline(due: Option<i64>, wake: &tokio::sync::Notify) {
    if let Some(ms) = due {
        let delay = ms.saturating_sub(Utc::now().timestamp_millis()).max(0);
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_millis(delay as u64)) => {}
            _ = wake.notified() => {}
        }
    } else {
        wake.notified().await;
    }
}

// 提前提醒仍以日程发生日期去重。跨午夜时另外检查明天，不提前重置今天的完成状态。
fn reminder_to_fire(
    obj: &mut serde_json::Map<String, Value>,
    now: chrono::DateTime<Local>,
    next: &mut Option<i64>,
    changed: &mut bool,
) -> Option<chrono::NaiveDate> {
    let today = now.date_naive();
    let eligible = prepare_reminder(obj, today, next, changed);
    if obj.get("deleted") == Some(&Value::Bool(true)) || obj.get("advanceMinutes") == Some(&Value::Null) {
        return None;
    }
    let lead = obj.get("advanceMinutes").and_then(Value::as_u64).unwrap_or(0).min(60) as i64 * 60;
    let due = obj.get("due").or_else(|| obj.get("time"))?.as_str()?.trim();
    let due_ts = parse_reminder_due_local_unix(due, today)?;
    let wake = |next: &mut Option<i64>, ts: i64| {
        let deadline = ts * 1000;
        *next = Some(next.map_or(deadline, |old| old.min(deadline)));
    };
    if eligible {
        let alarm = due_ts - lead;
        if now.timestamp() < alarm {
            wake(next, alarm);
        } else if now.timestamp() - due_ts <= 12 * 3600 {
            return Some(today);
        } else if due.len() <= 5 {
            // 旧版仅保存时分的提醒需要在次日重新解释。
            let midnight = today.succ_opt()?.and_hms_opt(0, 0, 0)?;
            wake(next, Local.from_local_datetime(&midnight).earliest()?.timestamp());
        }
    }
    if lead > 0 && due.len() <= 5 {
        let tomorrow = today.succ_opt()?;
        let stamp = tomorrow.to_string();
        let days = obj.get("repeatDays")?.as_array()?;
        if days.contains(&json!(tomorrow.weekday().number_from_monday()))
            && !obj.get("repeatFrom").and_then(Value::as_str).is_some_and(|s| s > stamp.as_str())
            && obj.get("notifiedDate").and_then(Value::as_str) != Some(&stamp)
            && obj.get("doneDate").and_then(Value::as_str) != Some(&stamp)
        {
            let alarm = parse_reminder_due_local_unix(due, tomorrow)? - lead;
            if now.timestamp() >= alarm {
                return Some(tomorrow);
            }
            wake(next, alarm);
        }
    }
    None
}

// 周一为 1，周日为 7。无论本次是否已完成，都要为下一次重复安排唤醒。
fn prepare_reminder(
    obj: &mut serde_json::Map<String, Value>,
    today: chrono::NaiveDate,
    next: &mut Option<i64>,
    changed: &mut bool,
) -> bool {
    // 删除后仅保留历史记录，不再调度或重置重复提醒。
    if obj.get("deleted").and_then(Value::as_bool) == Some(true) {
        return false;
    }
    let done = obj.get("done").and_then(Value::as_bool).unwrap_or(false);
    let notified = obj.get("notified").and_then(Value::as_bool).unwrap_or(false);
    let Some(days) = obj.get("repeatDays").and_then(Value::as_array).filter(|v| !v.is_empty()) else {
        return !done && !notified;
    };
    let selected = |date: chrono::NaiveDate| {
        let weekday = u64::from(date.weekday().number_from_monday());
        days.iter().any(|d| d.as_u64() == Some(weekday))
    };
    for offset in 1..=7 {
        let date = today + chrono::Days::new(offset);
        if selected(date) {
            if let Some(midnight) = date.and_hms_opt(0, 0, 0)
                .and_then(|dt| Local.from_local_datetime(&dt).earliest())
            {
                let deadline = midnight.timestamp_millis();
                *next = Some(next.map_or(deadline, |old| old.min(deadline)));
                break;
            }
        }
    }
    let stamp = today.to_string();
    if !selected(today) || obj.get("repeatFrom").and_then(Value::as_str).is_some_and(|s| s > stamp.as_str()) {
        return false;
    }
    if done && obj.get("doneDate").and_then(Value::as_str) != Some(&stamp) {
        obj.insert("done".into(), Value::Bool(false));
        obj.remove("doneDate");
        obj.remove("completedAt");
        *changed = true;
    }
    !obj.get("done").and_then(Value::as_bool).unwrap_or(false)
        && obj.get("notifiedDate").and_then(Value::as_str) != Some(&stamp)
}

#[cfg(test)]
mod deadline_tests {
    use super::*;
    use tokio::sync::Notify;
    use tokio::time::timeout;

    #[test]
    fn calendar_alarm_and_legacy_time() {
        let now = Local.with_ymd_and_hms(2026, 12, 21, 9, 30, 0).single().unwrap();
        let mut item = json!({"due":"2026-12-21T10:00","advanceMinutes":15});
        let mut next = None;
        let mut changed = false;
        let obj = item.as_object_mut().unwrap();
        assert_eq!(reminder_to_fire(obj, now, &mut next, &mut changed), None);
        let fire = now + chrono::Duration::minutes(15);
        assert_eq!(next, Some(fire.timestamp_millis()));
        assert_eq!(reminder_to_fire(obj, fire, &mut next, &mut changed), Some(now.date_naive()));
        for mut silent in [
            json!({"due":"2026-12-21T09:30","advanceMinutes":null}),
            json!({"due":"2026-12-21T09:30","done":true}),
            json!({"due":"2026-12-21T09:30","notified":true}),
            json!({"due":"09:30","deleted":true,"repeatDays":[1],"advanceMinutes":15}),
        ] {
            let mut next = None;
            assert_eq!(reminder_to_fire(silent.as_object_mut().unwrap(), now, &mut next, &mut changed), None);
            assert_eq!(next, None);
        }
        let mut old = json!({"time":"9:30"});
        assert_eq!(reminder_to_fire(old.as_object_mut().unwrap(), now, &mut next, &mut changed), Some(now.date_naive()));
    }

    #[test]
    fn calendar_repeat_across_midnight_fires_once() {
        let now = Local.with_ymd_and_hms(2026, 12, 21, 23, 30, 0).single().unwrap();
        let mut item = json!({"repeatFrom":"2026-12-22","repeatDays":[2],"due":"00:10","advanceMinutes":30});
        let obj = item.as_object_mut().unwrap();
        let mut next = None;
        let mut changed = false;
        assert_eq!(reminder_to_fire(obj, now, &mut next, &mut changed), None);
        let fire = now + chrono::Duration::minutes(10);
        assert_eq!(next, Some(fire.timestamp_millis()));
        let date = reminder_to_fire(obj, fire, &mut next, &mut changed).unwrap();
        assert_eq!(date.to_string(), "2026-12-22");
        obj.insert("notifiedDate".into(), json!(date.to_string()));
        for t in [fire, fire + chrono::Duration::minutes(30)] {
            assert_eq!(reminder_to_fire(obj, t, &mut next, &mut changed), None);
        }
    }

    #[test]
    fn deleted_reminders_never_notify_or_reset() {
        let today = chrono::NaiveDate::from_ymd_opt(2026, 12, 21).unwrap();
        for mut item in [
            json!({"deleted":true, "done":false}),
            json!({"deleted":true, "done":true, "repeatDays":[1], "doneDate":"2026-12-14"}),
        ] {
            let mut next = None;
            let mut changed = false;
            assert!(!prepare_reminder(item.as_object_mut().unwrap(), today, &mut next, &mut changed));
            assert!(next.is_none() && !changed);
        }
    }

    #[test]
    fn weekly_reminder_resets_only_on_selected_days() {
        let mut item = json!({"done":true,"doneDate":"2026-12-21","completedAt":123,"notified":true,
            "notifiedDate":"2026-12-21","repeatDays":[1,3]});
        let obj = item.as_object_mut().unwrap();
        let monday = chrono::NaiveDate::from_ymd_opt(2026,12,21).unwrap();
        let mut next = None;
        let mut changed = false;
        for n in 0..=2 {
            assert_eq!(prepare_reminder(obj, monday + chrono::Days::new(n), &mut next, &mut changed), n == 2);
            assert!(next.is_some());
            assert_eq!(changed, n == 2);
            assert_eq!(obj.contains_key("completedAt"), n != 2);
        }
        let wed = monday + chrono::Days::new(2);
        obj.insert("repeatFrom".into(), json!("2026-12-24"));
        assert!(!prepare_reminder(obj, wed, &mut next, &mut changed));
        obj.remove("repeatFrom");
        obj.insert("notifiedDate".into(), json!("2026-12-23"));
        assert!(!prepare_reminder(obj, wed, &mut next, &mut changed));
        obj.remove("repeatDays");
        assert!(!prepare_reminder(obj, wed, &mut next, &mut changed));
    }

    #[tokio::test]
    async fn idle_waits_and_keeps_early_notifications() {
        let wake = Notify::new();
        assert!(timeout(Duration::from_millis(30), wait_for_deadline(None, &wake)).await.is_err());
        wake.notify_one();
        timeout(Duration::from_secs(1), wait_for_deadline(None, &wake)).await.unwrap();
    }

    #[tokio::test]
    async fn rescheduling_interrupts_future_deadline() {
        let wake = Notify::new();
        let later = Utc::now().timestamp_millis() + 60_000;
        let change = async {
            tokio::time::sleep(Duration::from_millis(20)).await;
            wake.notify_one();
        };
        let (outcome, _) = tokio::join!(
            timeout(Duration::from_secs(1), wait_for_deadline(Some(later), &wake)), change
        );
        outcome.unwrap();
        let due = Utc::now().timestamp_millis() + 40;
        timeout(Duration::from_secs(1), wait_for_deadline(Some(due), &wake)).await.unwrap();
        assert!(Utc::now().timestamp_millis() >= due);
        timeout(Duration::from_secs(1), wait_for_deadline(Some(due - 1), &wake)).await.unwrap();
    }
}

fn parse_reminder_due_local_unix(raw: &str, today: chrono::NaiveDate) -> Option<i64> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    // 1) "HH:mm" or "H:mm"
    if let Ok(nt) = NaiveTime::parse_from_str(s, "%H:%M") {
        let ndt = today.and_time(nt);
        return Local
            .from_local_datetime(&ndt)
            .single()
            .map(|dt| dt.timestamp());
    }
    // 2) Full date-time
    for fmt in [
        "%Y-%m-%dT%H:%M",
        "%Y-%m-%d %H:%M",
        "%Y-%m-%dT%H:%M:%S",
        "%Y-%m-%d %H:%M:%S",
    ] {
        if let Ok(ndt) = NaiveDateTime::parse_from_str(s, fmt) {
            if let Some(dt) = Local.from_local_datetime(&ndt).single() {
                return Some(dt.timestamp());
            }
        }
    }
    None
}

pub fn launch_external_target(target: &str) {
    let t = target.trim();
    if t.is_empty() {
        return;
    }
    // Security guard matching AGENT.md §4.7: forbid launching script runners or parameterized shell commands
    let low = t.to_ascii_lowercase();
    for blocked in [
        "wscript.exe",
        "cscript.exe",
        "mshta.exe",
        "rundll32.exe",
        "regsvr32.exe",
    ] {
        if low == blocked || low.ends_with(&format!("\\{blocked}")) || low.ends_with(&format!("/{blocked}")) {
            crate::log::warn(format!("已拦截受限脚本宿主启动请求：{t}"));
            return;
        }
    }
    for ext in [".vbs", ".vbe", ".wsf", ".wsh", ".hta"] {
        if low.ends_with(ext) {
            crate::log::warn(format!("已拦截受限脚本文件启动请求：{t}"));
            return;
        }
    }
    // Reject parameterized command-interpreter invocations (e.g. "cmd.exe /c ...", "powershell -enc ..."),
    // while allowing bare interactive terminal presets ("cmd.exe", "powershell.exe", "pwsh.exe") with NULL params.
    for shell_bin in ["cmd.exe", "cmd", "powershell.exe", "powershell", "pwsh.exe", "pwsh"] {
        if low.starts_with(&format!("{shell_bin} ")) || low.contains(&format!("\\{shell_bin} ")) {
            crate::log::warn(format!("已拦截带参命令解释器启动请求：{t}"));
            return;
        }
    }

    let resolved = resolve_launch_target(t);
    if try_shell_execute(&resolved) {
        return;
    }

    // Built-in QuickLinks fallbacks for machines without Windows Terminal or legacy SnippingTool
    if low == "wt.exe" {
        let sys_root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string());
        let ps = format!("{sys_root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe");
        let cmd = format!("{sys_root}\\System32\\cmd.exe");
        if (Path::new(&ps).is_file() && try_shell_execute(&ps))
            || (Path::new(&cmd).is_file() && try_shell_execute(&cmd))
        {
            return;
        }
    } else if low == "snippingtool.exe" && try_shell_execute("ms-screenclip:") {
        return;
    }

    crate::log::warn(format!("启动外部目标失败：{t}"));
}

fn resolve_launch_target(t: &str) -> String {
    let low = t.to_ascii_lowercase();
    let has_sep = t.contains('\\') || t.contains('/');
    let has_scheme = t.contains(':');

    if !has_sep && !has_scheme {
        if low.ends_with(".exe") || low.ends_with(".msc") || low.ends_with(".cpl") {
            let sys_root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".to_string());
            let sys32 = PathBuf::from(&sys_root).join("System32").join(t);
            if sys32.is_file() {
                return sys32.to_string_lossy().to_string();
            }
            if low == "powershell.exe" {
                let ps = PathBuf::from(&sys_root)
                    .join("System32\\WindowsPowerShell\\v1.0\\powershell.exe");
                if ps.is_file() {
                    return ps.to_string_lossy().to_string();
                }
            }
            if let Ok(local_app) = std::env::var("LOCALAPPDATA") {
                let win_apps = PathBuf::from(local_app)
                    .join("Microsoft\\WindowsApps")
                    .join(t);
                if win_apps.exists() {
                    return win_apps.to_string_lossy().to_string();
                }
            }
        } else if t.contains('.') && !t.contains(' ') && !Path::new(t).exists() {
            return format!("https://{t}");
        }
    } else if !has_scheme && !t.starts_with("\\\\") && !Path::new(t).exists() {
        let first_seg = t.split('/').next().unwrap_or("");
        if first_seg.contains('.') && !first_seg.contains(' ') {
            return format!("https://{t}");
        }
    }

    t.to_string()
}

fn try_shell_execute(target: &str) -> bool {
    unsafe {
        use windows::core::PCWSTR;
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

        let work_dir = Path::new(target)
            .parent()
            .filter(|p| !p.as_os_str().is_empty() && p.is_dir())
            .map(Path::to_path_buf)
            .or_else(|| {
                std::env::var("USERPROFILE")
                    .ok()
                    .map(PathBuf::from)
                    .filter(|p| p.is_dir())
            });

        let op: Vec<u16> = "open\0".encode_utf16().collect();
        let mut file: Vec<u16> = target.encode_utf16().collect();
        file.push(0);
        let dir_wide: Option<Vec<u16>> = work_dir.map(|d| {
            let mut v: Vec<u16> = d.to_string_lossy().encode_utf16().collect();
            v.push(0);
            v
        });
        let dir_ptr = dir_wide
            .as_ref()
            .map(|v| PCWSTR(v.as_ptr()))
            .unwrap_or(PCWSTR::null());

        let res = ShellExecuteW(
            HWND::default(),
            PCWSTR(op.as_ptr()),
            PCWSTR(file.as_ptr()),
            PCWSTR::null(),
            dir_ptr,
            SW_SHOWNORMAL,
        );
        (res.0 as isize) > 32
    }
}

fn sanitize_path_for_issue(input: &str) -> String {
    let mut out = input.to_string();
    if let Ok(up) = std::env::var("USERPROFILE") {
        if !up.is_empty() {
            out = replace_case_insensitive(&out, &up, "%USERPROFILE%");
        }
    }
    if let Ok(un) = std::env::var("USERNAME") {
        if !un.is_empty() {
            out = replace_case_insensitive(&out, &format!("\\Users\\{un}\\"), "\\Users\\***\\");
        }
    }
    out
}

fn replace_case_insensitive(haystack: &str, needle: &str, replacement: &str) -> String {
    if needle.is_empty() {
        return haystack.to_string();
    }
    let low_h = haystack.to_ascii_lowercase();
    let low_n = needle.to_ascii_lowercase();
    let mut res = String::with_capacity(haystack.len());
    let mut last = 0usize;
    while let Some(pos) = low_h[last..].find(&low_n) {
        let abs = last + pos;
        res.push_str(&haystack[last..abs]);
        res.push_str(replacement);
        last = abs + needle.len();
    }
    res.push_str(&haystack[last..]);
    res
}

fn read_recent_sanitized_log_lines(path: &Path, max_bytes: u64, max_lines: usize) -> Vec<String> {
    let Ok(mut f) = File::open(path) else {
        return Vec::new();
    };
    let Ok(meta) = f.metadata() else {
        return Vec::new();
    };
    let len = meta.len();
    if len == 0 {
        return Vec::new();
    }
    let to_read = len.min(max_bytes);
    if len > to_read {
        let _ = f.seek(SeekFrom::Start(len - to_read));
    }
    let mut buf = vec![0u8; to_read as usize];
    let Ok(n) = f.read(&mut buf) else {
        return Vec::new();
    };
    buf.truncate(n);

    let mut start = 0usize;
    if len > to_read {
        while start < buf.len() && buf[start] != b'\n' {
            start += 1;
        }
        if start < buf.len() {
            start += 1;
        }
    }

    let text = String::from_utf8_lossy(&buf[start..]);
    let all: Vec<String> = text
        .lines()
        .map(str::trim_end)
        .filter(|l| !l.is_empty())
        .map(sanitize_path_for_issue)
        .collect();
    let skip = all.len().saturating_sub(max_lines);
    all.into_iter().skip(skip).collect()
}

fn query_self_working_set_mb() -> Option<u64> {
    use windows::Win32::System::ProcessStatus::{K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS};
    use windows::Win32::System::Threading::GetCurrentProcess;
    unsafe {
        let mut pmc = PROCESS_MEMORY_COUNTERS {
            cb: std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
            ..Default::default()
        };
        if K32GetProcessMemoryInfo(
            GetCurrentProcess(),
            &mut pmc,
            std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32,
        )
        .as_bool()
        {
            Some((pmc.WorkingSetSize as u64) / (1024 * 1024))
        } else {
            None
        }
    }
}

fn normalize_notification_category(category: &str) -> String {
    let raw = category.trim().to_ascii_lowercase();
    match raw.as_str() {
        "" => "default".to_string(),
        "plugin.shortcuts" => "shortcuts".to_string(),
        "plugin.reminders" => "reminder".to_string(),
        "plugin.filedrop" => "filedrop".to_string(),
        "plugin.clipboard" => "clipboard".to_string(),
        "plugin.music" => "music".to_string(),
        s if s.starts_with("plugin.") && s.len() > 7 => s[7..].to_string(),
        _ => raw,
    }
}

fn resolve_notification_category_label(
    category: &str,
    custom_label: Option<&str>,
    lang: &str,
) -> String {
    if let Some(lbl) = custom_label {
        let trimmed = lbl.trim();
        if !trimmed.is_empty() {
            return trimmed.to_string();
        }
    }
    crate::i18n::notification_category_label(category, lang).to_string()
}
