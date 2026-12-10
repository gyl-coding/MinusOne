pub mod edge_trigger;
pub mod licensing;
pub mod log;
pub mod models;
pub mod notification;
pub mod plugins;
pub mod services;
pub mod sidebar;
pub mod storage;
pub mod win32;

use crate::licensing::LicenseService;
use crate::models::{calculate_panel_width, EDGE_MARGIN_BOTTOM, EDGE_MARGIN_TOP};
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
use tauri::menu::{MenuBuilder, MenuItemBuilder, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{Manager, State, WebviewUrl, WebviewWindowBuilder};
use windows::Win32::Foundation::{HANDLE, HWND, WAIT_OBJECT_0};
use windows::Win32::System::Threading::{WaitForSingleObject, INFINITE};

#[tauri::command]
async fn host_message(core: State<'_, Arc<AppCore>>, msg: Value) -> Result<(), String> {
    core.handle_web_message(msg).await;
    Ok(())
}

pub fn run_app(start_minimized: bool, is_offscreen_render: bool, activate_event_raw: isize) {
    let storage = StorageService::new();
    log::initialize(Some(storage.data_directory()));
    log::info(format!("安装目录 {}", storage.exe_directory().display()));
    if let Some(lp) = log::file_path() {
        log::info(format!("日志文件 {}", lp.display()));
    }
    log::info(format!("数据目录 {}", storage.data_directory().display()));

    let settings = storage.load_and_migrate_settings();
    let license = Arc::new(LicenseService::new(storage.clone()));
    if license.current().is_pro {
        log::info(format!(
            "授权状态 {} 序列号 {}",
            license.current().plan_name,
            license.current().serial.unwrap_or_default()
        ));
    } else if let Some(reason) = license.current().message {
        if !reason.is_empty() {
            log::warn(format!("授权状态异常：{reason}"));
        }
    }

    let plugins = Arc::new(WidgetPluginManager::new(&storage));
    log::info(format!(
        "插件发现完成：{} 个（内置 {}）",
        plugins.get_discovered_plugins().len(),
        plugins.active_builtin_root().display()
    ));

    let storage_for_protocol = storage.clone();
    let plugins_for_protocol = plugins.clone();

    let builder = tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![host_message])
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
            let width_dip = calculate_panel_width(core.state.lock().settings.columns);
            let height_dip =
                (m.work_height_dip() - EDGE_MARGIN_TOP - EDGE_MARGIN_BOTTOM).max(420.0);
            let w_px = ((width_dip * m.scale_x).round() as i32).max(64);
            let h_px = ((height_dip * m.scale_y).round() as i32).max(64);
            let (wake_x_px, wake_y_px) = compute_invisible_wakeup_position_px(w_px, h_px);

            let webview_data_dir = storage.data_directory().join("WebView2");
            let _ = fs::create_dir_all(&webview_data_dir);

            let win = WebviewWindowBuilder::new(app, "sidebar", WebviewUrl::App("index.html".into()))
                .title("MinusOne")
                .data_directory(webview_data_dir)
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

fn setup_tray_icon(app: &tauri::AppHandle, core: Arc<AppCore>) -> tauri::Result<()> {
    let item_toggle = MenuItemBuilder::with_id("toggle", "打开 / 收起侧边栏").build(app)?;
    let item_edit = MenuItemBuilder::with_id("edit", "进入 / 退出编辑模式").build(app)?;
    let item_settings = MenuItemBuilder::with_id("settings", "设置与 Pro 激活").build(app)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let item_log = MenuItemBuilder::with_id("log", "打开日志文件").build(app)?;
    let item_quit = MenuItemBuilder::with_id("quit", "退出 MinusOne").build(app)?;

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
        .tooltip("MinusOne 灵动负一屏")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(move |app_handle, event| match event.id().as_ref() {
            "toggle" => c_menu.toggle_open(),
            "edit" => c_menu.toggle_edit_mode(),
            "settings" => c_menu.open_settings_modal(),
            "log" => open_log_file_in_explorer(),
            "quit" => {
                c_menu.clipboard.detach();
                c_menu.file_drop.stop();
                app_handle.exit(0);
            }
            _ => {}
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
    app.manage(tray);
    log::info("系统托盘图标初始化完成");
    Ok(())
}

fn open_log_file_in_explorer() {
    let Some(path) = log::file_path() else {
        log::warn("日志文件尚未生成");
        return;
    };
    if !path.exists() {
        log::warn("日志文件尚未生成");
        return;
    }
    let _ = Command::new("explorer.exe")
        .arg(format!("/select,\"{}\"", path.display()))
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
