pub mod edge_trigger;
pub mod i18n;
pub mod licensing;
pub mod log;
pub mod models;
pub mod notification;
pub mod plugins;
pub mod services;
pub mod sidebar;
pub mod storage;
pub mod win32;
mod widget_blur;

use crate::licensing::LicenseService;
use crate::plugins::WidgetPluginManager;
use crate::services::device_register::spawn_device_register_if_needed;
use crate::sidebar::AppCore;
use crate::storage::StorageService;
use crate::win32::{compute_invisible_wakeup_position_px, primary_screen_metrics};
use serde_json::Value;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::Arc;
use tauri::http::{header, Response, StatusCode};
use tauri::menu::{MenuBuilder, MenuItem, MenuItemBuilder, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIcon, TrayIconBuilder, TrayIconEvent};
use tauri::{Manager, State, WebviewUrl, WebviewWindowBuilder};
use windows::Win32::Foundation::{HANDLE, HWND, WAIT_OBJECT_0};
use windows::Win32::System::Threading::{WaitForSingleObject, INFINITE};

pub(crate) const WEBVIEW_BROWSER_ARGS: &str = "--process-per-site --disk-cache-size=16777216 --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,SpareRendererForSitePerProcess,TranslateUI";

#[tauri::command]
async fn host_message(core: State<'_, Arc<AppCore>>, msg: Value) -> Result<(), String> {
    let c = core.inner().clone();
    // 几何变化按到达顺序提交，避免滚动结束后旧坐标覆盖新坐标。
    if msg["type"] == "widgetBlurScroll" {
        if let Some(offset) = msg["offsetY"].as_i64() {
            c.app.run_on_main_thread(move || widget_blur::scroll(offset as f32))
                .map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    if msg["type"] == "widgetBlurRegions" {
        let rects = serde_json::from_value::<Vec<[f32; 5]>>(msg["rects"].clone())
            .map_err(|e| e.to_string())?;
        let hwnd = c.state.lock().hwnd;
        let level = msg["level"].as_i64().unwrap_or(0).clamp(0, 100) as i32;
        if hwnd != 0 && rects.len() <= 128 {
            c.app.run_on_main_thread(move || widget_blur::update(hwnd, level, &rects))
                .map_err(|e| e.to_string())?;
        }
        return Ok(());
    }
    tauri::async_runtime::spawn(async move {
        c.handle_web_message(msg).await;
    });
    Ok(())
}

#[tauri::command]
async fn capture_image_data(
    window: tauri::WebviewWindow,
    core: State<'_, Arc<AppCore>>,
    name: String,
) -> Result<String, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};

    let label = window.label();
    if !(label.starts_with("capture_editor_") || label.starts_with("pin_"))
        || !name.starts_with("capture-")
        || !name.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'.'))
    {
        return Err("无效的截图文件".into());
    }
    let path = core.capture.cache_dir().join(&name);
    let bytes = tokio::fs::read(&path).await.map_err(|e| format!("截图读取失败：{e}"))?;
    let mime = guess_mime(&path);
    if !mime.starts_with("image/") {
        return Err("截图格式无效".into());
    }
    Ok(format!("data:{mime};base64,{}", STANDARD.encode(bytes)))
}

#[tauri::command]
async fn edited_capture(
    window: tauri::WebviewWindow,
    core: State<'_, Arc<AppCore>>,
    action: String,
    png: Option<String>,
) -> Result<(), String> {
    if !window.label().starts_with("capture_editor_") {
        return Err("无效的截图编辑窗口".into());
    }
    if action == "close" {
        return window.close().map_err(|e| e.to_string());
    }
    if action == "ready" {
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(());
    }
    if action == "topOn" || action == "topOff" {
        return window
            .set_always_on_top(action == "topOn")
            .map_err(|e| e.to_string());
    }
    let service = core.capture.clone();
    let editor = window.clone();
    let png = png.ok_or("截图数据为空")?;
    let exported = tauri::async_runtime::spawn_blocking(move || {
        service.export_edited(&editor, &action, &png)
    })
    .await
    .map_err(|e| e.to_string())??;
    if exported {
        window.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

pub fn run_app(start_minimized: bool, is_offscreen_render: bool, activate_event_raw: isize) {
    let storage = StorageService::new();
    log::initialize(Some(storage.data_directory()));

    let license = Arc::new(LicenseService::new(storage.clone()));
    let settings = storage.load_and_migrate_settings(license.current().is_pro);
    if !license.current().is_pro {
        if let Some(reason) = license.current().message {
            if !reason.is_empty() {
                log::warn(format!("授权状态异常：{reason}"));
            }
        }
    }

    let plugins = Arc::new(WidgetPluginManager::new(&storage));

    let storage_for_protocol = storage.clone();
    let plugins_for_protocol = plugins.clone();

    let builder = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            host_message, edited_capture, capture_image_data, services::daily_feed::official_hotboard
        ])
        .register_uri_scheme_protocol("m1asset", move |ctx, request| {
            serve_m1_asset(
                ctx.app_handle(),
                &storage_for_protocol,
                &plugins_for_protocol,
                request.uri().path(),
            )
        })
        .setup(move |app| {
            let handle = app.handle().clone();
            let core = AppCore::new(
                handle.clone(),
                storage.clone(),
                settings.clone(),
                license.clone(),
                plugins.clone(),
            );
            app.manage(core.clone());

            if !is_offscreen_render {
                spawn_device_register_if_needed(storage.clone());
            }

            // Compute initial prewarmed geometry
            let m = primary_screen_metrics();
            let (_, _, width_dip, height_dip) = core.panel_bounds_dip();
            let w_px = ((width_dip * m.scale_x).round() as i32).max(64);
            let h_px = ((height_dip * m.scale_y).round() as i32).max(64);
            let (wake_x_px, wake_y_px) = compute_invisible_wakeup_position_px(w_px, h_px);

            let webview_data_dir = storage.data_directory().join("WebView2");
            let _ = fs::create_dir_all(&webview_data_dir);

            let win = WebviewWindowBuilder::new(app, "sidebar", WebviewUrl::App("index.html".into()))
                .title("MinusOne")
                .data_directory(webview_data_dir.clone())
                .additional_browser_args(WEBVIEW_BROWSER_ARGS)
                .inner_size(width_dip, height_dip)
                .position((wake_x_px as f64) / m.scale_x, (wake_y_px as f64) / m.scale_y)
                .decorations(false)
                .transparent(true)
                .resizable(false)
                .maximizable(false)
                .minimizable(false)
                .skip_taskbar(true)
                .focused(false)
                .shadow(false)
                .visible(false)
                .browser_extensions_enabled(false)
                .build()?;

            // Harden WebView2 runtime settings (disable default context menu / zoom / status bar / accelerator keys)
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
                core.attach_hwnd_and_init(HWND(raw_hwnd.0), start_minimized);
            }

            // Dedicated lightweight transparent WebView2 overlay for standalone/fullscreen notifications
            // sharing the exact same .ntf-card template and panel geometry as the sidebar window.
            match WebviewWindowBuilder::new(
                app,
                "notify_overlay",
                WebviewUrl::App("notify.html".into()),
            )
            .title("MinusOneNotify")
            .data_directory(webview_data_dir)
            .additional_browser_args(WEBVIEW_BROWSER_ARGS)
            .inner_size(models::calculate_panel_width(notification::OVERLAY_COLUMNS), 96.0)
            .position((wake_x_px as f64) / m.scale_x, (wake_y_px as f64) / m.scale_y)
            .decorations(false)
            .transparent(true)
            .resizable(false)
            .maximizable(false)
            .minimizable(false)
            .skip_taskbar(true)
            .focused(false)
            .shadow(false)
            .visible(false)
            .browser_extensions_enabled(false)
            .build()
            {
                Ok(notify_win) => {
                    let _ = notify_win.with_webview(|wv| unsafe {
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
                    if let Ok(raw_notify_hwnd) = notify_win.hwnd() {
                        core.attach_notify_overlay_hwnd(HWND(raw_notify_hwnd.0));
                    }
                }
                Err(e) => {
                    log::warn(format!("独立通知悬浮窗创建失败：{e}"));
                }
            }

            setup_tray_icon(app.handle(), core.clone())?;

            // Listen for external secondary-instance wakeup event
            if activate_event_raw != 0 {
                let c_wake = core.clone();
                std::thread::spawn(move || unsafe {
                    let ev = HANDLE(activate_event_raw as *mut _);
                    loop {
                        if WaitForSingleObject(ev, INFINITE) == WAIT_OBJECT_0 {
                            c_wake.show_from_external_launch();
                        } else {
                            break;
                        }
                    }
                });
            }

            Ok(())
        });

    if let Err(e) = builder.run(tauri::generate_context!()) {
        log::error(format!(
            "Tauri / WebView2 启动失败（请确认已安装 Edge WebView2 Runtime）：{e}"
        ));
    }
}

struct TrayMenuHandles {
    toggle: MenuItem<tauri::Wry>,
    edit: MenuItem<tauri::Wry>,
    settings: MenuItem<tauri::Wry>,
    log: MenuItem<tauri::Wry>,
    quit: MenuItem<tauri::Wry>,
}

pub(crate) fn apply_host_language(app: &tauri::AppHandle, lang: &str) {
    let t = crate::i18n::tray_texts(lang);
    if let Some(handles) = app.try_state::<TrayMenuHandles>() {
        let _ = handles.toggle.set_text(t.toggle);
        let _ = handles.edit.set_text(t.edit);
        let _ = handles.settings.set_text(t.settings);
        let _ = handles.log.set_text(t.log);
        let _ = handles.quit.set_text(t.quit);
    }
    if let Some(tray) = app.try_state::<TrayIcon<tauri::Wry>>() {
        let _ = tray.set_tooltip(Some(t.tooltip));
    }
    if let Some(win) = app.get_webview_window("settings_window") {
        let _ = win.set_title(crate::i18n::settings_window_title(lang));
    }
    let norm = crate::i18n::normalize_language(lang);
    let sync_js = format!("window.__M1_SET_LANG__&&window.__M1_SET_LANG__({norm:?});");
    for (label, win) in app.webview_windows() {
        if label.starts_with("capture_editor_") {
            let _ = win.set_title(crate::i18n::capture_editor_title(norm));
            let _ = win.eval(&sync_js);
        } else if label.starts_with("pin_") {
            let _ = win.set_title(crate::i18n::capture_pin_title(norm));
            let _ = win.eval(&sync_js);
        }
    }
}

fn setup_tray_icon(app: &tauri::AppHandle, core: Arc<AppCore>) -> tauri::Result<()> {
    let lang = core.current_language();
    let t = crate::i18n::tray_texts(&lang);
    let item_toggle = MenuItemBuilder::with_id("toggle", t.toggle).build(app)?;
    let item_edit = MenuItemBuilder::with_id("edit", t.edit).build(app)?;
    let item_settings = MenuItemBuilder::with_id("settings", t.settings).build(app)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let item_log = MenuItemBuilder::with_id("log", t.log).build(app)?;
    let item_quit = MenuItemBuilder::with_id("quit", t.quit).build(app)?;

    let menu = MenuBuilder::new(app)
        .items(&[
            &item_toggle,
            &item_edit,
            &item_settings,
            &sep,
            &item_log,
            &item_quit,
        ])
        .build()?;

    let c_menu = core.clone();
    let c_click = core;

    let mut tray_builder = TrayIconBuilder::new()
        .tooltip(t.tooltip)
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app_handle, event| {
            match event.id().as_ref() {
            "toggle" => c_menu.toggle_open(),
            "edit" => c_menu.toggle_edit_mode(),
            "settings" => c_menu.open_settings_modal(),
            "log" => open_log_file_in_explorer(),
            "quit" => {
                c_menu.app_usage.flush();
                c_menu.clipboard.detach();
                c_menu.file_drop.stop();
                app_handle.exit(0);
            }
            _ => {}
            }
        })
        .on_tray_icon_event(move |_tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                c_click.toggle_open();
            }
        });

    let embedded_icon = tauri::image::Image::from_bytes(include_bytes!("../icons/MinusOne.ico"))
        .ok()
        .or_else(|| app.default_window_icon().cloned());
    if let Some(icon) = embedded_icon {
        tray_builder = tray_builder.icon(icon);
    } else {
        log::warn("未能解码内嵌托盘图标 MinusOne.ico");
    }

    let tray = tray_builder.build(app)?;
    app.manage(TrayMenuHandles {
        toggle: item_toggle,
        edit: item_edit,
        settings: item_settings,
        log: item_log,
        quit: item_quit,
    });
    app.manage(tray);
    Ok(())
}

pub(crate) fn open_log_file_in_explorer() {
    let Some(path) = log::file_path() else {
        return;
    };
    if !path.exists() {
        if let Some(parent) = path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let _ = fs::write(&path, b"");
    }
    use std::os::windows::process::CommandExt;
    let _ = Command::new("explorer.exe")
        .raw_arg(format!("/select,\"{}\"", path.display()))
        .spawn();
}

fn serve_m1_asset(
    app: &tauri::AppHandle,
    storage: &StorageService,
    plugins: &WidgetPluginManager,
    raw_path: &str,
) -> Response<Vec<u8>> {
    let decoded = urlencoding::decode(raw_path)
        .map(|c| c.into_owned())
        .unwrap_or_else(|_| raw_path.to_string());
    let clean = decoded.trim_start_matches('/');

    let target_file: Option<PathBuf> = if let Some(rel) = clean.strip_prefix("plugins/") {
        safe_join(&plugins.active_builtin_root(), rel)
    } else if let Some(rel) = clean.strip_prefix("userplugins/") {
        safe_join(plugins.user_plugins_directory(), rel)
    } else if let Some(rel) = clean.strip_prefix("photos/") {
        safe_join(&storage.get_plugin_cache_directory("plugin.photos"), rel)
    } else if let Some(rel) = clean.strip_prefix("capture/") {
        safe_join(&storage.get_plugin_cache_directory("plugin.capture"), rel)
    } else if clean.starts_with("wallpaper/") {
        app.try_state::<Arc<AppCore>>()
            .and_then(|core| core.state.lock().current_wallpaper_path.clone())
    } else {
        None
    };

    let Some(path) = target_file else {
        return empty_response(StatusCode::NOT_FOUND);
    };
    let Ok(bytes) = fs::read(&path) else {
        return empty_response(StatusCode::NOT_FOUND);
    };

    let mime = guess_mime(&path);
    Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .header(header::CACHE_CONTROL, "no-cache")
        .body(bytes)
        .unwrap_or_else(|_| empty_response(StatusCode::INTERNAL_SERVER_ERROR))
}

fn safe_join(base: &Path, rel: &str) -> Option<PathBuf> {
    let mut out = base.to_path_buf();
    for comp in Path::new(rel).components() {
        match comp {
            Component::Normal(seg) => out.push(seg),
            Component::CurDir => {}
            _ => return None, // block ParentDir (..), Prefix, RootDir
        }
    }
    Some(out)
}

fn guess_mime(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "html" | "htm" => "text/html; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "webp" => "image/webp",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "bmp" => "image/bmp",
        "gif" => "image/gif",
        "ico" => "image/x-icon",
        _ => "application/octet-stream",
    }
}

fn empty_response(status: StatusCode) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header(header::ACCESS_CONTROL_ALLOW_ORIGIN, "*")
        .body(Vec::new())
        .unwrap()
}
