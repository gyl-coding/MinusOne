use crate::edge_trigger::EdgeTriggerWindow;
use crate::licensing::LicenseService;
use crate::models::{
    calculate_max_columns_for_screen, calculate_panel_width, get_max_allowed_columns, AppSettings,
    ThemeMode, WallpaperInfo, WidgetInstance, EDGE_MARGIN_BOTTOM, EDGE_MARGIN_RIGHT,
    EDGE_MARGIN_TOP, MIN_COLS,
};
use crate::notification::NotificationService;
use crate::plugins::WidgetPluginManager;
use crate::services::{
    bluetooth::BluetoothBatteryService,
    clipboard::{ClipboardHistoryService, WM_CLIPBOARDUPDATE_MSG},
    file_drop::FileDropService,
    metrics::{is_wifi_connected, SystemMetricsService},
    native_data::{pick_photo_files_dialog, pick_quick_link_dialog, short_hash, NativeDataService},
    startup::StartupService,
    system_control::SystemControlService,
    theme::ThemeService,
    update::UpdateService,
    weather::WeatherService,
};
use crate::storage::StorageService;
use crate::win32::{
    activate_window, apply_win11_backdrop, get_cursor_pos_px, get_wallpaper_path,
    get_wallpaper_style_and_tile, hide_from_alt_tab, is_area_covered_by_visible_app_window, is_foreground_in_fullscreen_mode,
    is_fullscreen_game_running, is_mouse_button_down, is_window_foreground,
    move_to_docked_desktop_bottom, move_to_docked_topmost,
    move_to_invisible_wakeup_corner_and_promote, primary_screen_metrics, promote_topmost,
    set_desktop_owner, set_topmost,
};
use chrono::{Local, NaiveDateTime, NaiveTime, TimeZone, Utc};
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::ffi::c_void;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::{
    atomic::{AtomicBool, AtomicU64, Ordering},
    Arc,
};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
use windows::Win32::UI::WindowsAndMessaging::{
    ShowWindow, HWND_BOTTOM, HWND_NOTOPMOST, SWP_NOZORDER, SW_HIDE, SW_SHOWNOACTIVATE, WINDOWPOS,
    WM_ACTIVATE, WM_DISPLAYCHANGE, WM_DWMCOMPOSITIONCHANGED, WM_SETTINGCHANGE,
    WM_WINDOWPOSCHANGING,
};

pub struct SidebarRuntimeState {
    pub settings: AppSettings,
    pub hwnd: isize,
    pub first_paint_done: bool,
    pub pending_slide_in: bool,
    pub pending_desktop_show: bool,
    pub is_open: bool,
    pub is_visible: bool,
    pub is_floating_overlay: bool,
    pub is_elevating: bool,
    pub elevate_seq: i32,
    pub pending_post_elevate_msg: Option<String>,
    pub is_editing_in_web: bool,
    pub is_settings_open_in_web: bool,
    pub is_modal_dialog_open: bool,
    pub had_foreground_during_settings: bool,
    pub settings_opened_at: Option<Instant>,
    pub floating_opened_at: Option<Instant>,
    pub telemetry_tick_count: u32,
    pub last_over_app: bool,
    pub focus_deadline_unix_ms: i64,
    pub focus_deadline_title: String,
    pub focus_deadline_body: String,
    pub reminder_check_tick: u32,
    pub current_wallpaper_path: Option<PathBuf>,
}

pub struct AppCore {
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
    pub bluetooth: BluetoothBatteryService,
    pub system_control: Arc<SystemControlService>,
    pub clipboard: ClipboardHistoryService,
    pub file_drop: FileDropService,
    pub plugins: Arc<WidgetPluginManager>,
    pub edge_trigger: Mutex<Option<EdgeTriggerWindow>>,
    pub state: Mutex<SidebarRuntimeState>,

    auto_hide_gen: AtomicU64,
    hide_fallback_gen: AtomicU64,
    elevate_fallback_gen: AtomicU64,
    first_paint_gen: AtomicU64,
    settings_watch_running: AtomicBool,
    floating_watch_running: AtomicBool,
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
        let max_cols = get_max_allowed_columns(license.current().is_pro, m.work_width_dip());
        settings.columns = settings.columns.clamp(MIN_COLS, max_cols);
        settings.update_check_interval_hours =
            UpdateService::normalize_interval_hours(settings.update_check_interval_hours);

        let theme = Arc::new(ThemeService::new(settings.theme));
        let startup = StartupService::new();
        let metrics = Arc::new(SystemMetricsService::new());
        let native_data = Arc::new(NativeDataService::new());
        let weather = Arc::new(WeatherService::new(storage.clone()));
        let update = UpdateService::new(storage.clone());
        let notify = NotificationService::new();
        let bluetooth = BluetoothBatteryService::new();
        let system_control = Arc::new(SystemControlService::new());
        let clipboard = ClipboardHistoryService::new(storage.clone());
        let file_drop = FileDropService::new();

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
            bluetooth,
            system_control,
            clipboard,
            file_drop,
            plugins,
            edge_trigger: Mutex::new(None),
            state: Mutex::new(SidebarRuntimeState {
                settings,
                hwnd: 0,
                first_paint_done: false,
                pending_slide_in: false,
                pending_desktop_show: false,
                is_open: false,
                is_visible: false,
                is_floating_overlay: false,
                is_elevating: false,
                elevate_seq: 0,
                pending_post_elevate_msg: None,
                is_editing_in_web: false,
                is_settings_open_in_web: false,
                is_modal_dialog_open: false,
                had_foreground_during_settings: false,
                settings_opened_at: None,
                floating_opened_at: None,
                telemetry_tick_count: 0,
                last_over_app: false,
                focus_deadline_unix_ms: 0,
                focus_deadline_title: String::new(),
                focus_deadline_body: String::new(),
                reminder_check_tick: 0,
                current_wallpaper_path: None,
            }),
            auto_hide_gen: AtomicU64::new(0),
            hide_fallback_gen: AtomicU64::new(0),
            elevate_fallback_gen: AtomicU64::new(0),
            first_paint_gen: AtomicU64::new(0),
            settings_watch_running: AtomicBool::new(false),
            floating_watch_running: AtomicBool::new(false),
        });

        // Wire live service callbacks
        let c1 = core.clone();
        let c2 = core.clone();
        core.file_drop.set_callbacks(
            move |snap| {
                c1.post_to_web(json!({ "type": "fileDropUpdated", "fileDrop": snap }));
            },
            move |item| {
                let s = c2.state.lock().settings.clone();
                let eff = c2.theme.effective_theme();
                c2.notify.show(
                    &s,
                    eff,
                    "局域网快传收到文件",
                    &format!("{}（来自 {}）", item.file_name, item.sender_name),
                    "filedrop",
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
            c_upd.post_to_web(json!({ "type": "updateState", "update": snap }));
        });

        core
    }

    pub fn attach_hwnd_and_init(self: &Arc<Self>, hwnd: HWND, start_minimized: bool) {
        {
            let mut st = self.state.lock();
            st.hwnd = hwnd.0 as isize;
        }
        hide_from_alt_tab(hwnd, false);
        apply_win11_backdrop(hwnd, self.theme.effective_theme());
        self.clipboard.attach_to_window(hwnd);

        // Install Win32 subclass hook for WM_WINDOWPOSCHANGING, WM_CLIPBOARDUPDATE, WM_DISPLAYCHANGE, WM_SETTINGCHANGE, WM_ACTIVATE
        unsafe {
            let raw_ptr = Arc::into_raw(self.clone()) as usize;
            let _ = SetWindowSubclass(hwnd, Some(sidebar_subclass_proc), 0x4D31, raw_ptr);
        }

        // Create EdgeTriggerWindow on UI thread
        let delay_ms = self.state.lock().settings.hover_trigger_delay_ms;
        let c_sup = self.clone();
        let c_trig = self.clone();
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

    fn spawn_background_loops(self: &Arc<Self>) {
        // 1) Visible-only 2200ms telemetry loop (0% idle CPU when hidden!)
        let c_tel = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_millis(2200));
            loop {
                interval.tick().await;
                if c_tel.state.lock().is_open {
                    c_tel.push_live_telemetry(false).await;
                }
            }
        });

        // 2) 1s lightweight alarm check (Focus deadline + Reminders)
        let c_alm = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_secs(1));
            loop {
                interval.tick().await;
                c_alm.check_background_alarms();
            }
        });

        // 3) Startup 6s update check + 5m scheduled check
        let c_upd = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(6)).await;
            c_upd.update.check_and_auto_download(false).await;

            let mut interval = tokio::time::interval(Duration::from_secs(300));
            loop {
                interval.tick().await;
                let hrs = c_upd.state.lock().settings.update_check_interval_hours;
                if c_upd.update.should_run_scheduled_check(hrs) {
                    c_upd.update.check_and_auto_download(false).await;
                }
            }
        });
    }

    pub fn post_to_web(&self, payload: Value) {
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
        let _ = win.eval(&script);
    }

    fn hwnd(&self) -> HWND {
        HWND(self.state.lock().hwnd as *mut c_void)
    }

    fn panel_width_dip(&self) -> f64 {
        calculate_panel_width(self.state.lock().settings.columns)
    }

    fn panel_bounds_dip(&self) -> (f64, f64, f64, f64) {
        let m = primary_screen_metrics();
        let w = self.panel_width_dip();
        let h = (m.work_height_dip() - EDGE_MARGIN_TOP - EDGE_MARGIN_BOTTOM).max(420.0);
        let top = m.work_top_dip + EDGE_MARGIN_TOP;
        let left = m.work_right_dip - w - EDGE_MARGIN_RIGHT;
        (left, top, w, h)
    }

    pub fn is_resting_on_desktop_layer(&self) -> bool {
        let st = self.state.lock();
        st.settings.desktop_always_visible && !st.is_floating_overlay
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
        let (right_enabled, floating, desktop_always) = {
            let st = self.state.lock();
            (
                st.settings.right_edge_float_enabled,
                st.is_floating_overlay,
                st.settings.desktop_always_visible,
            )
        };
        if !right_enabled || floating {
            return false;
        }
        if !desktop_always {
            return true;
        }
        self.is_sidebar_area_occluded() || is_foreground_in_fullscreen_mode()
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
        self.on_ui_thread(move || {
            let hwnd = HWND(h_raw as *mut c_void);
            apply_win11_backdrop(hwnd, eff);
        });
    }

    fn apply_window_layer_state(&self) {
        let h_raw = self.state.lock().hwnd;
        let resting = self.is_resting_on_desktop_layer();
        self.on_ui_thread(move || {
            let hwnd = HWND(h_raw as *mut c_void);
            if resting {
                set_topmost(hwnd, false);
                set_desktop_owner(hwnd, true);
            } else {
                set_desktop_owner(hwnd, false);
                set_topmost(hwnd, true);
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
        let token = short_hash(&path_str);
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
        let should_hide = {
            let st = self.state.lock();
            !st.settings.right_edge_float_enabled || st.is_floating_overlay
        };
        let Some(et) = self.edge_trigger.lock().clone() else {
            return;
        };
        let _ = self.app.run_on_main_thread(move || {
            if should_hide {
                et.hide();
            } else {
                et.reposition();
                et.show();
                et.refresh_suppression_state();
            }
        });
    }

    pub fn initialize_display_on_startup(self: &Arc<Self>, start_minimized: bool) {
        let desktop_always = self.state.lock().settings.desktop_always_visible;
        if desktop_always {
            if !start_minimized && self.is_sidebar_area_occluded() {
                self.slide_in_floating();
            } else {
                self.show_on_desktop_layer();
            }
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
        let need_float = {
            let st = self.state.lock();
            !st.is_open
                || (st.settings.desktop_always_visible
                    && !st.is_floating_overlay
                    && self.is_sidebar_area_occluded())
        };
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

    pub fn open_settings_modal(self: &Arc<Self>) {
        let need_float = {
            let st = self.state.lock();
            !st.is_open
                || (st.settings.desktop_always_visible
                    && !st.is_floating_overlay
                    && self.is_sidebar_area_occluded())
        };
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
        self.post_to_web(json!({ "type": "openSettings" }));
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
        self.elevate_fallback_gen.fetch_add(1, Ordering::SeqCst);
        let h_raw = {
            let mut st = self.state.lock();
            st.is_elevating = false;
            st.pending_post_elevate_msg = None;
            st.elevate_seq += 1;
            st.is_floating_overlay = false;
            st.is_open = true;
            st.is_visible = true;
            st.hwnd
        };

        let (left, top, width, height) = self.panel_bounds_dip();
        let eff = self.theme.effective_theme();
        self.on_ui_thread(move || {
            let hwnd = HWND(h_raw as *mut c_void);
            move_to_docked_desktop_bottom(hwnd, left, top, width, height);
            apply_win11_backdrop(hwnd, eff);
            set_topmost(hwnd, false);
            set_desktop_owner(hwnd, true);
        });

        self.push_wallpaper_info();
        self.sync_over_app_state(true);
        self.post_to_web(json!({ "type": "restoreDesktop" }));

        let c = self.clone();
        tauri::async_runtime::spawn(async move {
            c.push_live_telemetry(true).await;
        });

        self.sync_edge_trigger_visibility();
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

        let (seq, h_raw) = {
            let mut st = self.state.lock();
            if st.is_floating_overlay && st.is_open {
                if st.is_elevating {
                    return;
                }
                let hr = st.hwnd;
                drop(st);
                self.on_ui_thread(move || {
                    let h = HWND(hr as *mut c_void);
                    activate_window(h);
                    promote_topmost(h);
                });
                return;
            }
            st.is_floating_overlay = true;
            st.is_elevating = true;
            st.is_open = true;
            st.is_visible = true;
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

        self.start_floating_dismiss_watch();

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
        self.auto_hide_gen.fetch_add(1, Ordering::SeqCst);
        self.hide_fallback_gen.fetch_add(1, Ordering::SeqCst);
        self.elevate_fallback_gen.fetch_add(1, Ordering::SeqCst);

        let h_raw = {
            let mut st = self.state.lock();
            st.is_elevating = false;
            st.pending_post_elevate_msg = None;
            st.elevate_seq += 1;
            st.is_floating_overlay = false;
            st.is_open = true;
            st.is_editing_in_web = false;
            st.is_settings_open_in_web = false;
            st.hwnd
        };

        let (left, top, width, height) = self.panel_bounds_dip();
        let eff = self.theme.effective_theme();
        self.on_ui_thread(move || {
            let hwnd = HWND(h_raw as *mut c_void);
            move_to_docked_desktop_bottom(hwnd, left, top, width, height);
            apply_win11_backdrop(hwnd, eff);
            set_topmost(hwnd, false);
            set_desktop_owner(hwnd, true);
        });
        self.sync_over_app_state(true);
        self.post_to_web(json!({ "type": "restoreDesktop" }));
        self.sync_edge_trigger_visibility();
    }

    pub fn slide_out(self: &Arc<Self>) {
        self.first_paint_gen.fetch_add(1, Ordering::SeqCst);
        self.elevate_fallback_gen.fetch_add(1, Ordering::SeqCst);
        self.auto_hide_gen.fetch_add(1, Ordering::SeqCst);

        let desktop_always = {
            let mut st = self.state.lock();
            st.pending_slide_in = false;
            st.is_elevating = false;
            st.pending_post_elevate_msg = None;
            st.elevate_seq += 1;
            if !st.is_open {
                return;
            }
            if !st.is_floating_overlay && st.settings.desktop_always_visible {
                return;
            }
            st.settings.desktop_always_visible
        };

        if desktop_always && !self.is_sidebar_area_occluded() {
            self.sink_to_desktop_in_place();
            return;
        }

        {
            let mut st = self.state.lock();
            st.is_floating_overlay = false;
            st.is_editing_in_web = false;
            st.is_settings_open_in_web = false;
            if !desktop_always {
                st.is_open = false;
            }
        }

        self.apply_backdrop();
        self.post_to_web(json!({ "type": "slideOut" }));

        let gen = self.hide_fallback_gen.fetch_add(1, Ordering::SeqCst) + 1;
        let c = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(280)).await;
            if c.hide_fallback_gen.load(Ordering::SeqCst) == gen {
                c.finish_slide_out_hide();
            }
        });
    }

    fn finish_slide_out_hide(self: &Arc<Self>) {
        self.hide_fallback_gen.fetch_add(1, Ordering::SeqCst);
        let (floating, desktop_always, open, h_raw) = {
            let st = self.state.lock();
            (
                st.is_floating_overlay,
                st.settings.desktop_always_visible,
                st.is_open,
                st.hwnd,
            )
        };
        if floating {
            return;
        }
        if desktop_always {
            self.state.lock().is_open = true;
            let (left, top, width, height) = self.panel_bounds_dip();
            self.on_ui_thread(move || {
                let hwnd = HWND(h_raw as *mut c_void);
                move_to_docked_desktop_bottom(hwnd, left, top, width, height);
                set_topmost(hwnd, false);
                set_desktop_owner(hwnd, true);
            });
            self.sync_over_app_state(true);
            self.post_to_web(json!({ "type": "restoreDesktop" }));
            self.sync_edge_trigger_visibility();
            return;
        }
        if open {
            return;
        }
        self.hide_window_native();
        self.sync_edge_trigger_visibility();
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

    fn can_auto_hide_now(&self) -> bool {
        let st = self.state.lock();
        st.is_open
            && st.is_floating_overlay
            && !st.is_elevating
            && st.settings.auto_hide_on_mouse_leave
            && !st.is_editing_in_web
            && !st.is_settings_open_in_web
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

    fn schedule_auto_hide(self: &Arc<Self>) {
        let gen = self.auto_hide_gen.fetch_add(1, Ordering::SeqCst) + 1;
        let c = self.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_millis(380)).await;
            if c.auto_hide_gen.load(Ordering::SeqCst) == gen
                && c.can_auto_hide_now()
                && !c.is_cursor_inside_sidebar_or_right_edge()
            {
                c.slide_out();
            }
        });
    }

    fn start_floating_dismiss_watch(self: &Arc<Self>) {
        if self.floating_watch_running.swap(true, Ordering::SeqCst) {
            return;
        }
        let c = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_millis(90));
            loop {
                interval.tick().await;
                let (keep_running, can_dismiss_click, opened_at) = {
                    let st = c.state.lock();
                    if !st.is_open || !st.is_floating_overlay {
                        c.floating_watch_running.store(false, Ordering::SeqCst);
                        return;
                    }
                    let dismissable = !st.is_elevating
                        && !st.is_modal_dialog_open
                        && !st.is_editing_in_web
                        && !st.is_settings_open_in_web;
                    (true, dismissable, st.floating_opened_at)
                };
                if !keep_running {
                    c.floating_watch_running.store(false, Ordering::SeqCst);
                    return;
                }
                if !can_dismiss_click {
                    continue;
                }
                if let Some(t0) = opened_at {
                    if t0.elapsed() < Duration::from_millis(280) {
                        continue;
                    }
                }
                if is_mouse_button_down() && !c.is_cursor_inside_panel_bounds() {
                    c.slide_out();
                    c.floating_watch_running.store(false, Ordering::SeqCst);
                    return;
                }
            }
        });
    }

    fn start_settings_focus_watch(self: &Arc<Self>) {
        if self.settings_watch_running.swap(true, Ordering::SeqCst) {
            return;
        }
        let c = self.clone();
        tauri::async_runtime::spawn(async move {
            let mut interval = tokio::time::interval(Duration::from_millis(100));
            loop {
                interval.tick().await;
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
                    if t0.elapsed() < Duration::from_millis(200) {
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
        let should_slide_out = {
            let mut st = self.state.lock();
            if !st.is_settings_open_in_web {
                return;
            }
            st.is_settings_open_in_web = false;
            st.had_foreground_during_settings = false;
            self.storage.save_json("settings.json", &st.settings);
            st.is_open && st.is_floating_overlay && !st.is_editing_in_web
        };
        self.post_to_web(json!({ "type": "closeSettings" }));
        self.apply_backdrop();
        if should_slide_out {
            self.slide_out();
        }
    }

    pub fn on_window_deactivated(self: &Arc<Self>) {
        let (ignore, settings_open, opened_at, should_slide) = {
            let st = self.state.lock();
            let h = HWND(st.hwnd as *mut c_void);
            (
                st.is_modal_dialog_open || st.is_elevating || is_window_foreground(h),
                st.is_settings_open_in_web,
                st.settings_opened_at,
                st.is_open && st.is_floating_overlay && !st.is_editing_in_web,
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
            self.slide_out();
        }
    }

    fn handle_desktop_always_visible_changed(self: &Arc<Self>, enabled: bool) {
        if enabled {
            let can_sink = {
                let st = self.state.lock();
                !st.is_editing_in_web && !st.is_settings_open_in_web
            } && !self.is_sidebar_area_occluded();

            if can_sink {
                self.sink_to_desktop_in_place();
            } else {
                self.sync_edge_trigger_visibility();
            }
        } else {
            let action = {
                let mut st = self.state.lock();
                if st.is_open && !st.is_floating_overlay {
                    st.is_floating_overlay = true;
                    if st.is_editing_in_web || st.is_settings_open_in_web {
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

    fn set_columns(&self, requested_cols: i32) {
        let m = primary_screen_metrics();
        let max_cols =
            get_max_allowed_columns(self.license.current().is_pro, m.work_width_dip());
        let cols = requested_cols.clamp(MIN_COLS, max_cols);

        let (changed, is_open, is_elevating, is_resting, h_raw) = {
            let mut st = self.state.lock();
            if st.settings.columns == cols {
                return;
            }
            st.settings.columns = cols;
            self.storage.save_json("settings.json", &st.settings);
            (
                true,
                st.is_open,
                st.is_elevating,
                st.settings.desktop_always_visible && !st.is_floating_overlay,
                st.hwnd,
            )
        };
        if !changed {
            return;
        }

        let (left, top, width, height) = self.panel_bounds_dip();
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

    async fn push_initial_state(self: &Arc<Self>) {
        let m = primary_screen_metrics();
        let max_screen_cols = calculate_max_columns_for_screen(m.work_width_dip());
        let startup_enabled = self.startup.is_enabled();
        let license = self.license.current();
        let plugins = self.plugins.get_discovered_plugins();
        let plugin_configs = self.storage.load_all_scoped_configs(true);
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
        let (photos, photo_files) =
            tauri::async_runtime::spawn_blocking(move || nd.list_local_photo_urls(&photos_cache_dir))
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

        self.post_to_web(json!({
            "type": "init",
            "settings": settings,
            "effectiveTheme": self.theme.effective_theme().as_lower_str(),
            "license": license,
            "startupEnabled": startup_enabled,
            "plugins": plugins,
            "pluginConfigs": plugin_configs,
            "widgetConfigs": widget_configs,
            "switches": switches,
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
            "startHidden": start_hidden
        }));

        // Trigger non-blocking weather & bluetooth refresh in background
        let c_w = self.clone();
        tauri::async_runtime::spawn(async move {
            c_w.refresh_weather_in_background(false).await;
        });

        let c_bt = self.clone();
        tauri::async_runtime::spawn(async move {
            let bt_svc = c_bt.bluetooth.clone();
            if let Ok(devs) =
                tauri::async_runtime::spawn_blocking(move || bt_svc.get_connected_batteries(true)).await
            {
                c_bt.post_to_web(json!({ "type": "bluetoothBatteriesUpdated", "devices": devs }));
            }
        });
    }

    pub async fn push_live_telemetry(self: &Arc<Self>, force_all: bool) {
        self.sync_over_app_state(false);

        let tick = {
            let mut st = self.state.lock();
            st.telemetry_tick_count = st.telemetry_tick_count.wrapping_add(1);
            st.telemetry_tick_count
        };

        let metrics_svc = self.metrics.clone();
        let nd_svc = self.native_data.clone();
        let ctrl_svc = self.system_control.clone();
        let bt_svc = self.bluetooth.clone();

        let include_switches = force_all || (tick % 3 == 0);
        let sample_wifi = force_all || (tick % 4 == 0);
        if force_all || (tick % 9 == 0) {
            bt_svc.refresh_async_if_stale(18);
        }
        let bt = bt_svc.cached();

        let res = tauri::async_runtime::spawn_blocking(move || {
            let m = metrics_svc.sample();
            let media = nd_svc.get_media_snapshot();
            let switches = if include_switches {
                Some(ctrl_svc.get_state(false))
            } else {
                None
            };
            let wifi = if sample_wifi {
                Some(is_wifi_connected())
            } else {
                None
            };
            (m, media, switches, wifi)
        })
        .await;

        let Ok((m, media, switches, wifi_opt)) = res else {
            return;
        };

        if tick == 1 {
            crate::log::info(format!(
                "首帧实时遥测已推送（CPU {:.1}%, RAM {:.0}%）",
                m.cpu, m.ram
            ));
        }

        let mut payload = json!({
            "type": "telemetry",
            "metrics": m,
            "media": media,
            "switches": switches,
            "bluetoothBatteries": bt,
        });
        if let Some(wifi) = wifi_opt {
            payload["wifiConnected"] = Value::Bool(wifi);
        }
        self.post_to_web(payload);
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
        if let Some(snap) = self.weather.refresh(&loc, &city, &parent, force).await {
            self.post_to_web(json!({ "type": "weatherUpdated", "weather": snap }));
        }
    }

    fn check_background_alarms(&self) {
        let now_ms = Utc::now().timestamp_millis();
        let mut fired_focus: Option<(AppSettings, String, String)> = None;
        let should_check_reminders = {
            let mut st = self.state.lock();
            if st.focus_deadline_unix_ms > 0 && now_ms >= st.focus_deadline_unix_ms {
                st.focus_deadline_unix_ms = 0;
                fired_focus = Some((
                    st.settings.clone(),
                    st.focus_deadline_title.clone(),
                    st.focus_deadline_body.clone(),
                ));
            }
            st.reminder_check_tick = st.reminder_check_tick.wrapping_add(1);
            st.reminder_check_tick % 8 == 0
        };

        if let Some((s, title, body)) = fired_focus {
            self.notify
                .show(&s, self.theme.effective_theme(), &title, &body, "focus", false);
            self.post_to_web(json!({ "type": "focusDeadlineFired" }));
        }

        if !should_check_reminders {
            return;
        }

        let Some(mut cfg) = self.storage.load_scoped_config(true, "plugin.reminders") else {
            return;
        };
        let Some(items) = cfg.get_mut("items").and_then(Value::as_array_mut) else {
            return;
        };

        let now_local = Local::now();
        let today_str = now_local.format("%Y-%m-%d").to_string();
        let mut changed = false;
        let mut to_notify: Vec<String> = Vec::new();

        for item in items.iter_mut() {
            let Some(obj) = item.as_object_mut() else {
                continue;
            };
            let done = obj.get("done").and_then(Value::as_bool).unwrap_or(false);
            let notified = obj.get("notified").and_then(Value::as_bool).unwrap_or(false);
            if done || notified {
                continue;
            }
            let due_str = obj
                .get("due")
                .and_then(Value::as_str)
                .or_else(|| obj.get("time").and_then(Value::as_str))
                .unwrap_or("")
                .trim();
            if due_str.is_empty() {
                continue;
            }
            if let Some(due_ts) = parse_reminder_due_local_unix(due_str) {
                let diff_sec = now_local.timestamp() - due_ts;
                if (0..=12 * 3600).contains(&diff_sec) {
                    let text = obj
                        .get("text")
                        .and_then(Value::as_str)
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    obj.insert("notified".to_string(), Value::Bool(true));
                    obj.insert("notifiedDate".to_string(), Value::String(today_str.clone()));
                    changed = true;
                    to_notify.push(if text.is_empty() {
                        "待办时间已到".to_string()
                    } else {
                        text
                    });
                }
            }
        }

        if changed {
            let _ = self
                .storage
                .save_scoped_config(true, "plugin.reminders", &cfg);
            let s = self.state.lock().settings.clone();
            let eff = self.theme.effective_theme();
            for body in to_notify {
                self.notify
                    .show(&s, eff, "提醒事项", &body, "reminder", false);
            }
            self.post_to_web(json!({
                "type": "pluginConfigUpdated",
                "pluginId": "plugin.reminders",
                "config": cfg
            }));
        }
    }

    pub async fn handle_web_message(self: &Arc<Self>, msg: Value) {
        let Some(msg_type) = msg.get("type").and_then(Value::as_str) else {
            return;
        };

        match msg_type {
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
                crate::log::info("收到 WebUI ready 握手，开始推送初始状态");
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
            "firstPaint" => {
                crate::log::info("收到 WebUI firstPaint，完成首屏窗口层挂载");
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
            }
            "mouseLeave" => {
                if self.can_auto_hide_now() && !self.is_cursor_inside_sidebar_or_right_edge() {
                    self.schedule_auto_hide();
                }
            }
            "uiState" => {
                let mut start_watch = false;
                let mut should_sink = false;
                let mut activate_h_raw: isize = 0;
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
                        && !st.is_editing_in_web
                        && !st.is_settings_open_in_web
                        && st.is_floating_overlay
                        && st.settings.desktop_always_visible
                    {
                        should_sink = true;
                    }
                }
                if activate_h_raw != 0 {
                    self.on_ui_thread(move || {
                        let hwnd = HWND(activate_h_raw as *mut c_void);
                        activate_window(hwnd);
                    });
                }
                if start_watch {
                    self.start_settings_focus_watch();
                }
                self.apply_backdrop();
                if should_sink && !self.is_sidebar_area_occluded() {
                    self.sink_to_desktop_in_place();
                }
            }
            "setColumns" => {
                if let Some(cols) = msg.get("cols").and_then(Value::as_i64) {
                    self.set_columns(cols as i32);
                }
            }
            "saveWidgets" => {
                if let Some(w_val) = msg.get("widgets") {
                    if let Ok(parsed) =
                        serde_json::from_value::<Vec<WidgetInstance>>(w_val.clone())
                    {
                        let mut st = self.state.lock();
                        st.settings.widgets = parsed;
                        self.storage.save_json("settings.json", &st.settings);
                    }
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
                    }
                }
            }
            "setBool" => {
                let key = msg.get("key").and_then(Value::as_str).unwrap_or("");
                let Some(val) = msg.get("value").and_then(Value::as_bool) else {
                    return;
                };
                match key {
                    "desktopAlwaysVisible" => {
                        {
                            let mut st = self.state.lock();
                            st.settings.desktop_always_visible = val;
                            self.storage.save_json("settings.json", &st.settings);
                        }
                        self.handle_desktop_always_visible_changed(val);
                    }
                    "rightEdgeFloatEnabled" => {
                        {
                            let mut st = self.state.lock();
                            st.settings.right_edge_float_enabled = val;
                            self.storage.save_json("settings.json", &st.settings);
                        }
                        self.sync_edge_trigger_visibility();
                    }
                    "transparentBackground" => {
                        {
                            let mut st = self.state.lock();
                            st.settings.transparent_background = val;
                            self.storage.save_json("settings.json", &st.settings);
                        }
                        self.apply_backdrop();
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
                            if prev == 0 { 50 } else { prev.max(1) }
                        } else {
                            0
                        };
                        self.storage.save_json("settings.json", &st.settings);
                    }
                    "notificationsEnabled" => {
                        let mut st = self.state.lock();
                        st.settings.notifications_enabled = val;
                        self.storage.save_json("settings.json", &st.settings);
                    }
                    "notificationShowDetails" => {
                        let mut st = self.state.lock();
                        st.settings.notification_show_details = val;
                        self.storage.save_json("settings.json", &st.settings);
                    }
                    _ => {}
                }
            }
            "setNotificationPosition" => {
                if let Some(pos) = msg.get("position").and_then(Value::as_str) {
                    let mut st = self.state.lock();
                    st.settings.notification_position = if pos.eq_ignore_ascii_case("BottomRight") {
                        "BottomRight".to_string()
                    } else {
                        "TopRight".to_string()
                    };
                    self.storage.save_json("settings.json", &st.settings);
                }
            }
            "setNotificationDuration" => {
                if let Some(sec) = msg.get("seconds").and_then(Value::as_i64) {
                    let mut st = self.state.lock();
                    st.settings.notification_duration_seconds = (sec as i32).clamp(0, 31);
                    self.storage.save_json("settings.json", &st.settings);
                }
            }
            "notify" => {
                let title = msg
                    .get("title")
                    .and_then(Value::as_str)
                    .unwrap_or("MinusOne 提醒");
                let body = msg.get("body").and_then(Value::as_str).unwrap_or("");
                let cat = msg
                    .get("category")
                    .and_then(Value::as_str)
                    .unwrap_or("default");
                let preview = msg
                    .get("preview")
                    .and_then(Value::as_bool)
                    .unwrap_or(false);
                let s = self.state.lock().settings.clone();
                self.notify
                    .show(&s, self.theme.effective_theme(), title, body, cat, preview);
            }
            "scheduleFocusDeadline" => {
                let end_ms = msg.get("endUnixMs").and_then(Value::as_i64).unwrap_or(0);
                let title = msg
                    .get("title")
                    .and_then(Value::as_str)
                    .unwrap_or("专注计时")
                    .to_string();
                let body = msg
                    .get("body")
                    .and_then(Value::as_str)
                    .unwrap_or("计时已完成")
                    .to_string();
                let mut st = self.state.lock();
                st.focus_deadline_unix_ms = end_ms;
                st.focus_deadline_title = title;
                st.focus_deadline_body = body;
            }
            "savePluginConfig" => {
                if let (Some(pid), Some(cfg)) = (
                    msg.get("pluginId").and_then(Value::as_str),
                    msg.get("config"),
                ) {
                    let _ = self.storage.save_scoped_config(true, pid, cfg);
                    if pid == "plugin.photos" {
                        sync_referenced_photos(&self.native_data, Some(cfg));
                    }
                }
            }
            "saveWidgetConfig" => {
                if let (Some(wt), Some(cfg)) = (
                    msg.get("widgetType").and_then(Value::as_str),
                    msg.get("config"),
                ) {
                    let _ = self.storage.save_scoped_config(false, wt, cfg);
                }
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
                        self.post_to_web(json!({
                            "type": "systemSwitchesUpdated",
                            "switches": sw,
                            "ok": ok,
                            "message": m_text,
                            "action": action
                        }));
                        if action == "cleanMemory" && !m_text.is_empty() {
                            let s = self.state.lock().settings.clone();
                            self.notify.show(
                                &s,
                                self.theme.effective_theme(),
                                "内存清理完成",
                                &m_text,
                                "system",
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
                let dur = msg
                    .get("durationSec")
                    .and_then(Value::as_f64)
                    .unwrap_or(0.0);
                let lines = self
                    .native_data
                    .get_lyrics(&self.storage, &title, &artist, dur)
                    .await;
                self.post_to_web(json!({
                    "type": "lyricsResult",
                    "title": title,
                    "artist": artist,
                    "lines": lines
                }));
            }
            "pickQuickLink" => {
                self.state.lock().is_modal_dialog_open = true;
                let picked = tauri::async_runtime::spawn_blocking(pick_quick_link_dialog)
                    .await
                    .ok()
                    .flatten();
                self.state.lock().is_modal_dialog_open = false;
                if let Some(item) = picked {
                    self.post_to_web(json!({
                        "type": "quickLinkPicked",
                        "item": item
                    }));
                }
            }
            "pickPhotoFiles" => {
                let append = msg.get("append").and_then(Value::as_bool).unwrap_or(false);
                let slot = msg.get("slot").and_then(Value::as_i64).unwrap_or(-1) as i32;
                self.state.lock().is_modal_dialog_open = true;
                let chosen =
                    tauri::async_runtime::spawn_blocking(move || pick_photo_files_dialog(slot >= 0))
                        .await
                        .unwrap_or_default();
                self.state.lock().is_modal_dialog_open = false;

                if !chosen.is_empty() {
                    let mut current = self.native_data.get_referenced_photo_files();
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
                    self.native_data
                        .set_referenced_photo_files(Some(current.clone()));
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
                self.state.lock().is_modal_dialog_open = true;
                let picked = tauri::async_runtime::spawn_blocking(move || {
                    rfd::FileDialog::new()
                        .set_title("选择局域网快传文件接收目录")
                        .set_directory(cur)
                        .pick_folder()
                })
                .await
                .ok()
                .flatten();
                self.state.lock().is_modal_dialog_open = false;

                if let Some(dir) = picked {
                    let dir_str = dir.to_string_lossy().to_string();
                    self.file_drop.set_receive_directory(&dir);
                    let _ = self.storage.save_scoped_config(
                        true,
                        "plugin.filedrop",
                        &json!({ "receiveDir": dir_str }),
                    );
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
                    self.state.lock().is_modal_dialog_open = true;
                    let picked = tauri::async_runtime::spawn_blocking(|| {
                        rfd::FileDialog::new()
                            .set_title("选择要发送给局域网设备的文件")
                            .pick_files()
                            .unwrap_or_default()
                    })
                    .await
                    .unwrap_or_default();
                    self.state.lock().is_modal_dialog_open = false;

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
                self.post_to_web(json!({
                    "type": "calendarIcsResult",
                    "url": url,
                    "ok": ok,
                    "message": message,
                    "events": events
                }));
            }
            "setWidgetTransparency" => {
                if let Some(val) = msg.get("value").and_then(Value::as_i64) {
                    let clamped = (val as i32).clamp(0, 100);
                    let mut st = self.state.lock();
                    st.settings.widget_transparency = clamped;
                    st.settings.widget_transparent = clamped > 0;
                    self.storage.save_json("settings.json", &st.settings);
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
                self.post_to_web(json!({
                    "type": "pluginsUpdated",
                    "plugins": list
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
                        .get("appId")
                        .and_then(Value::as_str)
                        .map(ToString::to_string);
                    let seek = msg.get("seekSec").and_then(Value::as_f64);
                    let nd = self.native_data.clone();
                    let _ = tauri::async_runtime::spawn_blocking(move || {
                        nd.control_media(&action, app_id.as_deref(), seek);
                    })
                    .await;
                    tokio::time::sleep(Duration::from_millis(180)).await;
                    self.push_live_telemetry(true).await;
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
                    {
                        let mut st = self.state.lock();
                        st.settings.weather_location_id = id;
                        st.settings.weather_city_name = name;
                        st.settings.weather_parent_city = adm2;
                        self.storage.save_json("settings.json", &st.settings);
                    }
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
                    if self.update.should_run_scheduled_check(norm) {
                        let upd = self.update.clone();
                        tauri::async_runtime::spawn(async move {
                            upd.check_and_auto_download(false).await;
                        });
                    }
                }
            }
            "checkUpdateNow" => {
                let upd = self.update.clone();
                tauri::async_runtime::spawn(async move {
                    upd.check_and_auto_download(true).await;
                });
            }
            "installUpdate" => match self.update.try_launch_pending_update() {
                Ok(()) => {
                    self.app.exit(0);
                }
                Err(err) => {
                    let mut snap = self.update.current();
                    snap.status = "error".to_string();
                    snap.message = err;
                    self.post_to_web(json!({ "type": "updateState", "update": snap }));
                }
            },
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

        let (cols, theme, trans_bg, widget_trans) = {
            let st = self.state.lock();
            (
                st.settings.columns,
                st.settings.theme.as_pascal_str(),
                if st.settings.transparent_background { "开" } else { "关" },
                st.settings.widget_transparency,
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
                "- 面板配置：{cols} 列 · 主题 {theme} · 底板透明 {trans_bg} · 组件透明 {widget_trans}%"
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

        match msg {
            WM_WINDOWPOSCHANGING => {
                if core.is_resting_on_desktop_layer() && lparam.0 != 0 {
                    let wp = &mut *(lparam.0 as *mut WINDOWPOS);
                    // 允许 HWND_NOTOPMOST 先行通过以清除 WS_EX_TOPMOST 位，随后非 NoZOrder 变更压入 HWND_BOTTOM
                    if wp.hwndInsertAfter != HWND_NOTOPMOST
                        && (wp.flags.0 & SWP_NOZORDER.0) == 0
                    {
                        wp.hwndInsertAfter = HWND_BOTTOM;
                    }
                }
            }
            WM_DWMCOMPOSITIONCHANGED | WM_DISPLAYCHANGE => {
                apply_win11_backdrop(hwnd, core.theme.effective_theme());
                if msg == WM_DISPLAYCHANGE {
                    let m = primary_screen_metrics();
                    let screen_max = calculate_max_columns_for_screen(m.work_width_dip());
                    core.post_to_web(json!({
                        "type": "screenMetrics",
                        "maxScreenColumns": screen_max
                    }));
                }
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
                if let Some(items) = core.clipboard.on_clipboard_updated() {
                    core.post_to_web(json!({
                        "type": "clipboardUpdated",
                        "items": items
                    }));
                }
            }
            WM_ACTIVATE => {
                let active_state = wparam.0 & 0xFFFF;
                if active_state == 0 {
                    Arc::increment_strong_count(core_ptr);
                    let arc_core = Arc::from_raw(core_ptr);
                    tauri::async_runtime::spawn(async move {
                        tokio::time::sleep(Duration::from_millis(10)).await;
                        arc_core.on_window_deactivated();
                    });
                }
            }
            _ => {}
        }
    }
    DefSubclassProc(hwnd, msg, wparam, lparam)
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

fn parse_reminder_due_local_unix(raw: &str) -> Option<i64> {
    let s = raw.trim();
    if s.is_empty() {
        return None;
    }
    // 1) "HH:mm" or "H:mm"
    if let Ok(nt) = NaiveTime::parse_from_str(s, "%H:%M") {
        let today = Local::now().date_naive();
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
    // Security guard matching AGENT.md §4.7: forbid launching raw script interpreters via ctx.launch
    let low = t.to_ascii_lowercase();
    for blocked in [
        "cmd.exe",
        "powershell.exe",
        "pwsh.exe",
        "wscript.exe",
        "cscript.exe",
        "mshta.exe",
        "rundll32.exe",
    ] {
        if low == blocked || low.ends_with(&format!("\\{blocked}")) {
            crate::log::warn(format!("已拦截受限解释器启动请求：{t}"));
            return;
        }
    }

    unsafe {
        use windows::core::PCWSTR;
        use windows::Win32::UI::Shell::ShellExecuteW;
        use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

        let op: Vec<u16> = "open\0".encode_utf16().collect();
        let mut file: Vec<u16> = t.encode_utf16().collect();
        file.push(0);
        let res = ShellExecuteW(
            HWND::default(),
            PCWSTR(op.as_ptr()),
            PCWSTR(file.as_ptr()),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        );
        if (res.0 as isize) <= 32 {
            crate::log::warn(format!("启动外部目标失败：{t} (code={})", res.0 as isize));
        }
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
