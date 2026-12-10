#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use minus_one_lib::{log, run_app};
use windows::core::PCWSTR;
use windows::Win32::Foundation::{CloseHandle, GetLastError, ERROR_ALREADY_EXISTS};
use windows::Win32::System::Threading::{
    CreateEventW, CreateMutexW, OpenEventW, SetEvent, EVENT_MODIFY_STATE,
};

const SINGLE_INSTANCE_MUTEX: &str = "MinusOne.DesktopWidgets.SingleInstance\0";
const ACTIVATE_EVENT_NAME: &str = "MinusOne.DesktopWidgets.ActivateInstance\0";

fn main() {
    log::initialize(None);

    std::panic::set_hook(Box::new(|info| {
        log::error(format!("Rust Panic 未处理异常：{info}"));
    }));

    let args: Vec<String> = std::env::args().skip(1).collect();
    if !args.is_empty() {
        log::info(format!("启动参数 {}", args.join(" ")));
    }

    let is_offscreen_render = args
        .iter()
        .any(|a| a.to_ascii_lowercase().starts_with("--render="));
    let start_minimized = args
        .iter()
        .any(|a| a.eq_ignore_ascii_case("--minimized"));

    let mutex_name: Vec<u16> = if is_offscreen_render {
        "MinusOne.DesktopWidgets.OffscreenRender\0"
            .encode_utf16()
            .collect()
    } else {
        SINGLE_INSTANCE_MUTEX.encode_utf16().collect()
    };

    let _mutex_handle = unsafe {
        let Ok(m) = CreateMutexW(None, true, PCWSTR(mutex_name.as_ptr())) else {
            log::error("创建单实例互斥量失败");
            return;
        };
        if GetLastError() == ERROR_ALREADY_EXISTS && !is_offscreen_render {
            log::info(format!(
                "检测到已有实例，唤醒后退出（本进程 {}）",
                std::process::id()
            ));
            let ev_name: Vec<u16> = ACTIVATE_EVENT_NAME.encode_utf16().collect();
            match OpenEventW(EVENT_MODIFY_STATE, false, PCWSTR(ev_name.as_ptr())) {
                Ok(ev) => {
                    let _ = SetEvent(ev);
                    let _ = CloseHandle(ev);
                }
                Err(e) => {
                    log::warn(format!("唤醒已有实例失败：{e}"));
                }
            }
            let _ = CloseHandle(m);
            return;
        }
        m
    };

    let activate_event_raw: isize = if is_offscreen_render {
        0
    } else {
        unsafe {
            let ev_name: Vec<u16> = ACTIVATE_EVENT_NAME.encode_utf16().collect();
            CreateEventW(None, false, false, PCWSTR(ev_name.as_ptr()))
                .map(|h| h.0 as isize)
                .unwrap_or(0)
        }
    };

    run_app(start_minimized, is_offscreen_render, activate_event_raw);
}
