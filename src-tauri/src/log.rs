use chrono::Local;
use parking_lot::Mutex;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

pub const LOG_FILE_NAME: &str = "MinusOne.log";
const MAX_BYTES: usize = 3 * 1024 * 1024;

struct LoggerState {
    path: Option<PathBuf>,
    banner_written: bool,
}

static LOGGER: OnceLock<Mutex<LoggerState>> = OnceLock::new();

fn state() -> &'static Mutex<LoggerState> {
    LOGGER.get_or_init(|| {
        Mutex::new(LoggerState {
            path: None,
            banner_written: false,
        })
    })
}

fn exe_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from("."))
}

fn can_write_target(p: &Path) -> bool {
    if p.exists() {
        return OpenOptions::new().append(true).open(p).is_ok();
    }
    let Some(parent) = p.parent() else {
        return false;
    };
    if fs::create_dir_all(parent).is_err() {
        return false;
    }
    let probe = parent.join(format!(".m1_log_probe_{}.tmp", std::process::id()));
    let ok = OpenOptions::new().create(true).write(true).open(&probe).is_ok();
    let _ = fs::remove_file(&probe);
    ok
}

fn resolve_path(fallback_data_dir: Option<&Path>) -> Option<PathBuf> {
    let primary = exe_dir().join(LOG_FILE_NAME);
    if can_write_target(&primary) {
        return Some(primary);
    }
    if let Some(d) = fallback_data_dir {
        let p = d.join(LOG_FILE_NAME);
        if can_write_target(&p) {
            return Some(p);
        }
    }
    if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
        let p = PathBuf::from(local_app_data)
            .join("MinusOne")
            .join(LOG_FILE_NAME);
        if can_write_target(&p) {
            return Some(p);
        }
    }
    None
}

pub fn initialize(fallback_data_dir: Option<&Path>) {
    let mut guard = state().lock();
    if guard.path.is_none() || fallback_data_dir.is_some() {
        if let Some(resolved) = resolve_path(fallback_data_dir) {
            guard.path = Some(resolved);
        }
    }
}

pub fn file_path() -> Option<PathBuf> {
    state().lock().path.clone()
}

pub fn info(msg: impl AsRef<str>) {
    write_entry("INFO ", msg.as_ref());
}

pub fn warn(msg: impl AsRef<str>) {
    write_entry("WARN ", msg.as_ref());
}

pub fn error(msg: impl AsRef<str>) {
    write_entry("ERROR", msg.as_ref());
}

fn write_entry(level: &str, msg: &str) {
    let mut guard = state().lock();
    write_locked(&mut guard, level, msg);
}

fn write_locked(guard: &mut LoggerState, level: &str, msg: &str) {
    let Some(path) = guard.path.as_ref() else {
        return;
    };
    let mut payload = String::new();
    if !guard.banner_written {
        guard.banner_written = true;
        let ts = Local::now().format("%m-%d %H:%M:%S%.3f");
        let ver = env!("CARGO_PKG_VERSION");
        let pid = std::process::id();
        payload.push_str(&format!("{ts} ==== MinusOne v{ver}（PID {pid}）====\r\n"));
    }
    let ts = Local::now().format("%m-%d %H:%M:%S%.3f");
    payload.push_str(&format!("{ts} {level} {msg}\r\n"));
    let line_bytes = payload.as_bytes();

    if let Ok(meta) = fs::metadata(path) {
        if (meta.len() as usize) + line_bytes.len() > MAX_BYTES {
            trim_tail(path);
        }
    }

    if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = f.write_all(line_bytes);
    }
}

fn trim_tail(path: &Path) {
    let Ok(data) = fs::read(path) else {
        return;
    };
    let len = data.len();
    let keep = MAX_BYTES / 2;
    let mut start = len.saturating_sub(keep);
    while start < len && data[start] != b'\n' {
        start += 1;
    }
    if start < len {
        start += 1;
    }
    if start >= len {
        start = 0;
    }
    if let Ok(mut f) = OpenOptions::new()
        .create(true)
        .write(true)
        .truncate(true)
        .open(path)
    {
        let _ = f.write_all(&data[start..]);
        let _ = f.write_all("------ 日志超过 3MB，已丢弃较早内容 ------\r\n".as_bytes());
    }
}
