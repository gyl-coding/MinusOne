use crate::models::UpdateStateSnapshot;
use crate::storage::{detect_is_msix_packaged, StorageService};
use chrono::Utc;
use futures_util::StreamExt;
use parking_lot::Mutex;
use regex::Regex;
use serde_json::Value;
use std::fs;
use std::path::PathBuf;
use std::process::Command;
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc, OnceLock,
};
use std::time::{Duration, Instant};
use tokio::io::AsyncWriteExt;

#[derive(Clone)]
pub struct UpdateService {
    storage: StorageService,
    state: Arc<Mutex<UpdateStateSnapshot>>,
    ready_exe_path: Arc<Mutex<Option<PathBuf>>>,
    busy: Arc<AtomicBool>,
    on_changed: Arc<Mutex<Option<Arc<dyn Fn(UpdateStateSnapshot) + Send + Sync>>>>,
}

impl UpdateService {
    pub fn new(storage: StorageService) -> Self {
        let is_supported = !detect_is_msix_packaged();
        let cur_ver = env!("CARGO_PKG_VERSION").to_string();
        if is_supported {
            clean_installed_packages(&storage.data_directory().join("Updates"), &cur_ver);
        }
        let snap = UpdateStateSnapshot {
            is_supported,
            current_version: cur_ver.clone(),
            status: "idle".to_string(),
            has_update: false,
            latest_version: None,
            source_repo: None,
            progress_percent: 0,
            downloaded_bytes: 0,
            total_bytes: 0,
            message: format!("当前版本 v{cur_ver}"),
            last_checked_unix_ms: 0,
        };

        Self {
            storage,
            state: Arc::new(Mutex::new(snap)),
            ready_exe_path: Arc::new(Mutex::new(None)),
            busy: Arc::new(AtomicBool::new(false)),
            on_changed: Arc::new(Mutex::new(None)),
        }
    }

    pub fn normalize_interval_hours(hours: i32) -> i32 {
        match hours {
            1 | 12 | 24 => hours,
            h if h <= 4 => 1,
            h if h <= 18 => 12,
            _ => 24,
        }
    }

    pub fn set_on_changed(&self, cb: impl Fn(UpdateStateSnapshot) + Send + Sync + 'static) {
        *self.on_changed.lock() = Some(Arc::new(cb));
    }

    pub fn current(&self) -> UpdateStateSnapshot {
        self.state.lock().clone()
    }

    pub fn should_run_scheduled_check(&self, interval_hours: i32) -> bool {
        let st = self.state.lock();
        if !st.is_supported || self.busy.load(Ordering::Relaxed) {
            return false;
        }
        let hrs = Self::normalize_interval_hours(interval_hours) as i64;
        let now_ms = Utc::now().timestamp_millis();
        now_ms - st.last_checked_unix_ms >= hrs * 3600 * 1000
    }

    fn emit(&self) {
        let snap = self.state.lock().clone();
        if let Some(cb) = self.on_changed.lock().clone() {
            cb(snap);
        }
    }

    pub async fn check_and_auto_download(&self, force: bool) {
        if !self.state.lock().is_supported {
            return;
        }
        if self.busy.swap(true, Ordering::SeqCst) {
            return;
        }

        if force || self.state.lock().status != "ready" {
            {
                let mut st = self.state.lock();
                st.status = "checking".to_string();
                st.message = "正在检查更新（Gitee 优先）...".to_string();
            }
            self.emit();
        }

        let res = self.run_check_inner().await;
        self.busy.store(false, Ordering::SeqCst);
        if let Err(err_msg) = res {
            let mut st = self.state.lock();
            st.status = "error".to_string();
            st.message = err_msg;
            st.last_checked_unix_ms = Utc::now().timestamp_millis();
            drop(st);
            self.emit();
        }
    }

    async fn run_check_inner(&self) -> Result<(), String> {
        let gitee_client = reqwest::Client::builder()
            .user_agent("MinusOne-Updater/0.3")
            .connect_timeout(Duration::from_secs(5))
            .timeout(Duration::from_secs(8))
            .build()
            .map_err(|e| e.to_string())?;

        let (best_ver, best_ver_str, source_repo, urls) =
            if let Some((gv, gs, mut gu)) = probe_gitee(&gitee_client).await {
                push_unique_url(
                    &mut gu,
                    format!(
                        "https://github.com/gyl-coding/MinusOne/releases/download/v{gs}/MinusOne-Setup-v{gs}-win-x64.exe"
                    ),
                );
                (gv, gs, "Gitee".to_string(), gu)
            } else {
                {
                    let mut st = self.state.lock();
                    st.status = "checking".to_string();
                    st.message = "Gitee 暂不可用，正在从 GitHub 校验更新...".to_string();
                }
                self.emit();

                let github_client = reqwest::Client::builder()
                    .user_agent("MinusOne-Updater/0.3")
                    .connect_timeout(Duration::from_secs(6))
                    .timeout(Duration::from_secs(10))
                    .build()
                    .map_err(|e| e.to_string())?;

                if let Some((hv, hs, hu)) = probe_github(&github_client).await {
                    (hv, hs, "GitHub".to_string(), hu)
                } else {
                    return Err("检查更新失败（Gitee 与 GitHub 均不可达），请稍后重试".to_string());
                }
            };

        let cur_ver_str = self.state.lock().current_version.clone();
        let cur_tuple = parse_semver(&cur_ver_str).unwrap_or((0, 0, 0));

        let now_ms = Utc::now().timestamp_millis();
        if best_ver <= cur_tuple {
            let mut st = self.state.lock();
            st.status = "idle".to_string();
            st.has_update = false;
            st.latest_version = Some(cur_ver_str);
            st.source_repo = Some(source_repo);
            st.message = "当前已是最新版本".to_string();
            st.last_checked_unix_ms = now_ms;
            drop(st);
            self.emit();
            return Ok(());
        }

        let updates_dir = self.storage.data_directory().join("Updates");
        let _ = fs::create_dir_all(&updates_dir);
        let target_exe = updates_dir.join(format!("MinusOne-Setup-v{best_ver_str}-win-x64.exe"));

        if is_valid_downloaded_exe(&target_exe) {
            *self.ready_exe_path.lock() = Some(target_exe);
            let mut st = self.state.lock();
            st.status = "ready".to_string();
            st.has_update = true;
            st.latest_version = Some(best_ver_str.clone());
            st.source_repo = Some(source_repo);
            st.progress_percent = 100;
            st.message = format!("新版本 v{best_ver_str} 已就绪，点击立即更新");
            st.last_checked_unix_ms = now_ms;
            drop(st);
            self.emit();
            return Ok(());
        }

        {
            let mut st = self.state.lock();
            st.status = "downloading".to_string();
            st.has_update = true;
            st.latest_version = Some(best_ver_str.clone());
            st.source_repo = Some(source_repo.clone());
            st.progress_percent = 0;
            st.downloaded_bytes = 0;
            st.total_bytes = 0;
            st.message = format!("正在后台下载 v{best_ver_str}...");
            st.last_checked_unix_ms = now_ms;
        }
        self.emit();

        let dl_client = reqwest::Client::builder()
            .user_agent("MinusOne-Updater/0.3")
            .timeout(Duration::from_secs(300))
            .build()
            .map_err(|e| e.to_string())?;

        for url in urls {
            let active_source = if url.contains("github.com") {
                "GitHub"
            } else {
                "Gitee"
            };
            {
                let mut st = self.state.lock();
                st.source_repo = Some(active_source.to_string());
            }
            self.emit();

            if self
                .try_download_from(&dl_client, &url, &target_exe, &best_ver_str)
                .await
            {
                *self.ready_exe_path.lock() = Some(target_exe);
                let mut st = self.state.lock();
                st.status = "ready".to_string();
                st.progress_percent = 100;
                st.message = format!("新版本 v{best_ver_str} 已就绪，点击立即更新");
                drop(st);
                self.emit();
                return Ok(());
            }
        }

        Err(format!("发现 v{best_ver_str}，但自动下载未成功"))
    }

    async fn try_download_from(
        &self,
        client: &reqwest::Client,
        url: &str,
        dest: &PathBuf,
        ver_str: &str,
    ) -> bool {
        let Ok(resp) = client.get(url).send().await else {
            return false;
        };
        if !resp.status().is_success() {
            return false;
        }
        let total = resp.content_length().unwrap_or(0);
        let part = dest.with_extension("exe.part");
        let Ok(mut file) = tokio::fs::File::create(&part).await else {
            return false;
        };

        let mut stream = resp.bytes_stream();
        let mut received: u64 = 0;
        let mut header_checked = false;
        let mut last_emit = Instant::now();

        while let Some(chunk_res) = stream.next().await {
            let Ok(chunk) = chunk_res else {
                let _ = fs::remove_file(&part);
                return false;
            };
            if !header_checked && !chunk.is_empty() {
                header_checked = true;
                if chunk.len() < 2 || chunk[0] != 0x4D || chunk[1] != 0x5A {
                    let _ = fs::remove_file(&part);
                    return false;
                }
            }
            if file.write_all(&chunk).await.is_err() {
                let _ = fs::remove_file(&part);
                return false;
            }
            received += chunk.len() as u64;
            if last_emit.elapsed() >= Duration::from_millis(120) {
                last_emit = Instant::now();
                let pct = if total > 0 {
                    ((received * 100) / total).clamp(0, 99) as i32
                } else {
                    50
                };
                {
                    let mut st = self.state.lock();
                    st.downloaded_bytes = received;
                    st.total_bytes = total;
                    st.progress_percent = pct;
                    st.message = format!("正在下载 v{ver_str} ({pct}%)");
                }
                self.emit();
            }
        }
        let _ = file.flush().await;
        drop(file);

        if total > 0 && received != total {
            let _ = fs::remove_file(&part);
            return false;
        }
        if !is_valid_downloaded_exe(&part) {
            let _ = fs::remove_file(&part);
            return false;
        }
        let _ = fs::remove_file(dest);
        fs::rename(&part, dest).is_ok()
    }

    pub fn can_auto_install_version(&self, ver: &str) -> bool {
        let ver = ver.trim();
        if ver.is_empty() {
            return false;
        }
        let Some(guard) = self
            .storage
            .load_json::<Value>("Updates/auto_install_guard.json")
        else {
            return true;
        };
        let last_ver = guard.get("version").and_then(Value::as_str).unwrap_or("");
        let last_ms = guard
            .get("launchedUnixMs")
            .and_then(Value::as_i64)
            .unwrap_or(0);
        if last_ver != ver {
            return true;
        }
        let now_ms = Utc::now().timestamp_millis();
        now_ms - last_ms >= 3600 * 1000
    }

    pub fn mark_auto_install_launched(&self, ver: &str) {
        let payload = serde_json::json!({
            "version": ver.trim(),
            "launchedUnixMs": Utc::now().timestamp_millis()
        });
        let _ = self
            .storage
            .save_json("Updates/auto_install_guard.json", &payload);
    }

    pub fn mark_install_failed(&self, message: String) {
        let mut st = self.state.lock();
        st.status = "error".to_string();
        st.message = message;
        st.progress_percent = 0;
        drop(st);
        self.emit();
    }

    pub fn mark_installing(&self) {
        let mut st = self.state.lock();
        let ver_txt = st
            .latest_version
            .as_deref()
            .filter(|v| !v.is_empty())
            .map(|v| format!("v{v}"))
            .unwrap_or_else(|| "新版本".to_string());
        st.status = "installing".to_string();
        st.progress_percent = 100;
        st.message = format!("正在自动安装 {ver_txt} 并重启...");
        drop(st);
        self.emit();
    }

    pub fn try_launch_pending_update(&self) -> Result<(), String> {
        let Some(exe) = self.ready_exe_path.lock().clone() else {
            return Err("尚未准备好更新安装包".to_string());
        };
        if !is_valid_downloaded_exe(&exe) {
            return Err("安装包文件不存在或已损坏".to_string());
        }
        let install_dir = self
            .storage
            .exe_directory()
            .to_string_lossy()
            .to_string();
        let temp_dir = std::env::temp_dir();

        let launch_exe = exe
            .file_name()
            .map(|name| temp_dir.join(name))
            .filter(|staged| {
                fs::copy(&exe, staged).is_ok() && is_valid_downloaded_exe(staged)
            })
            .unwrap_or(exe);

        Command::new(&launch_exe)
            .arg("--silent")
            .arg(format!("--dir={install_dir}"))
            .current_dir(&temp_dir)
            .spawn()
            .map_err(|e| format!("启动更新程序失败：{e}"))?;
        Ok(())
    }
}

fn is_valid_downloaded_exe(path: &PathBuf) -> bool {
    let Ok(meta) = fs::metadata(path) else {
        return false;
    };
    if meta.len() < 512 * 1024 {
        return false;
    }
    let Ok(bytes) = fs::read(path) else {
        return false;
    };
    bytes.len() >= 2 && bytes[0] == 0x4D && bytes[1] == 0x5A
}

// 以实际启动的版本为准，下载完成并不意味着安装成功。
fn clean_installed_packages(dir: &std::path::Path, current: &str) {
    let Some(installed) = parse_semver_strict_line(current) else { return };
    let Ok(entries) = fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        if !e.file_type().is_ok_and(|t| t.is_file()) { continue; }
        let name = e.file_name();
        let Some(version) = name.to_str()
            .and_then(|s| s.strip_prefix("MinusOne-Setup-v"))
            .and_then(|s| s.strip_suffix("-win-x64.exe"))
            .and_then(parse_semver_strict_line) else { continue };
        let (a, b, c) = version;
        if version <= installed && name == std::ffi::OsStr::new(&format!("MinusOne-Setup-v{a}.{b}.{c}-win-x64.exe")) {
            let _ = fs::remove_file(e.path());
        }
    }
}

fn parse_semver(raw: &str) -> Option<(u32, u32, u32)> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"v?(\d+)\.(\d+)\.(\d+)").unwrap());
    let cap = re.captures(raw)?;
    Some((
        cap.get(1)?.as_str().parse().ok()?,
        cap.get(2)?.as_str().parse().ok()?,
        cap.get(3)?.as_str().parse().ok()?,
    ))
}

fn parse_semver_strict_line(raw: &str) -> Option<(u32, u32, u32)> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"^v?(\d+)\.(\d+)\.(\d+)$").unwrap());
    let cleaned = raw.trim().trim_start_matches('\u{feff}').trim();
    let cap = re.captures(cleaned)?;
    Some((
        cap.get(1)?.as_str().parse().ok()?,
        cap.get(2)?.as_str().parse().ok()?,
        cap.get(3)?.as_str().parse().ok()?,
    ))
}

fn parse_github_release_location(loc: &str) -> Option<(u32, u32, u32)> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"/releases/tag/v?(\d+)\.(\d+)\.(\d+)").unwrap());
    let cap = re.captures(loc)?;
    Some((
        cap.get(1)?.as_str().parse().ok()?,
        cap.get(2)?.as_str().parse().ok()?,
        cap.get(3)?.as_str().parse().ok()?,
    ))
}

fn push_unique_url(urls: &mut Vec<String>, url: String) {
    if !urls.iter().any(|u| u == &url) {
        urls.push(url);
    }
}

fn append_gitee_download_urls(urls: &mut Vec<String>, ver_str: &str) {
    push_unique_url(
        urls,
        format!(
            "https://gitee.com/gyl_coding/minus-one/releases/download/v{ver_str}/MinusOne-Setup-v{ver_str}-win-x64.exe"
        ),
    );
    push_unique_url(
        urls,
        format!(
            "https://gitee.com/gyl_coding/minus-one/raw/release/MinusOne-Setup-v{ver_str}-win-x64.exe"
        ),
    );
    push_unique_url(
        urls,
        "https://gitee.com/gyl_coding/minus-one/raw/release/MinusOne-Setup-win-x64.exe"
            .to_string(),
    );
}

async fn probe_gitee(client: &reqwest::Client) -> Option<((u32, u32, u32), String, Vec<String>)> {
    if let Ok(resp) = client
        .get("https://gitee.com/api/v5/repos/gyl_coding/minus-one/releases/latest")
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(json) = resp.json::<Value>().await {
                if let Some(tag) = json.get("tag_name").and_then(Value::as_str) {
                    if let Some(ver) = parse_semver_strict_line(tag) {
                        let ver_str = format!("{}.{}.{}", ver.0, ver.1, ver.2);
                        let mut urls = Vec::new();
                        if let Some(assets) = json.get("assets").and_then(Value::as_array) {
                            for a in assets {
                                if let Some(u) =
                                    a.get("browser_download_url").and_then(Value::as_str)
                                {
                                    if u.to_ascii_lowercase().ends_with(".exe") {
                                        push_unique_url(&mut urls, u.to_string());
                                    }
                                }
                            }
                        }
                        append_gitee_download_urls(&mut urls, &ver_str);
                        return Some((ver, ver_str, urls));
                    }
                }
            }
        }
    }

    if let Ok(resp) = client
        .get("https://gitee.com/gyl_coding/minus-one/raw/release/VERSION.txt")
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(txt) = resp.text().await {
                if txt.len() < 256 {
                    if let Some(first) = txt.lines().next() {
                        if let Some(ver) = parse_semver_strict_line(first) {
                            let ver_str = format!("{}.{}.{}", ver.0, ver.1, ver.2);
                            let mut urls = Vec::new();
                            append_gitee_download_urls(&mut urls, &ver_str);
                            return Some((ver, ver_str, urls));
                        }
                    }
                }
            }
        }
    }
    None
}

async fn probe_github(client: &reqwest::Client) -> Option<((u32, u32, u32), String, Vec<String>)> {
    if let Ok(resp) = client
        .get("https://api.github.com/repos/gyl-coding/MinusOne/releases/latest")
        .send()
        .await
    {
        if resp.status().is_success() {
            if let Ok(json) = resp.json::<Value>().await {
                if let Some(tag) = json.get("tag_name").and_then(Value::as_str) {
                    if let Some(ver) = parse_semver_strict_line(tag) {
                        let ver_str = format!("{}.{}.{}", ver.0, ver.1, ver.2);
                        let mut urls = Vec::new();
                        if let Some(assets) = json.get("assets").and_then(Value::as_array) {
                            for a in assets {
                                if let Some(u) =
                                    a.get("browser_download_url").and_then(Value::as_str)
                                {
                                    if u.to_ascii_lowercase().ends_with(".exe") {
                                        push_unique_url(&mut urls, u.to_string());
                                    }
                                }
                            }
                        }
                        push_unique_url(
                            &mut urls,
                            format!(
                                "https://github.com/gyl-coding/MinusOne/releases/download/v{ver_str}/MinusOne-Setup-v{ver_str}-win-x64.exe"
                            ),
                        );
                        return Some((ver, ver_str, urls));
                    }
                }
            }
        }
    }

    let no_redir = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .user_agent("MinusOne-Updater/0.3")
        .connect_timeout(Duration::from_secs(6))
        .timeout(Duration::from_secs(8))
        .build()
        .ok()?;
    let latest_url = "https://github.com/gyl-coding/MinusOne/releases/latest";
    let loc = match no_redir.head(latest_url).send().await {
        Ok(r) => r
            .headers()
            .get("location")
            .and_then(|v| v.to_str().ok())
            .map(str::to_string),
        Err(_) => None,
    };
    let loc = match loc {
        Some(l) => l,
        None => no_redir
            .get(latest_url)
            .send()
            .await
            .ok()?
            .headers()
            .get("location")?
            .to_str()
            .ok()?
            .to_string(),
    };
    let ver = parse_github_release_location(&loc)?;
    let ver_str = format!("{}.{}.{}", ver.0, ver.1, ver.2);
    let urls = vec![format!(
        "https://github.com/gyl-coding/MinusOne/releases/download/v{ver_str}/MinusOne-Setup-v{ver_str}-win-x64.exe"
    )];
    Some((ver, ver_str, urls))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleanup_only_installed_packages() {
        let dir = std::env::temp_dir().join(format!("m1-updates-{}", chrono::Utc::now().timestamp_micros()));
        fs::create_dir(&dir).unwrap();
        let files = ["MinusOne-Setup-v1.1.0-win-x64.exe", "MinusOne-Setup-v1.7.1-win-x64.exe",
            "MinusOne-Setup-v1.8.0-win-x64.exe", "MinusOne-Setup-v1.0.0-win-x64.exe.part",
            "MinusOne-Setup-custom.exe", "auto_install_guard.json"];
        for name in files { fs::write(dir.join(name), []).unwrap(); }
        clean_installed_packages(&dir, "1.7.1");
        for (i, name) in files.iter().enumerate() {
            assert_eq!(dir.join(name).exists(), i >= 2);
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn failed_install_is_visible_after_reopening_settings() {
        let service = super::UpdateService::new(crate::storage::StorageService::new());
        service.mark_installing();
        service.mark_install_failed("测试失败".to_string());
        let state = service.current();
        assert_eq!(state.status, "error");
        assert_eq!(state.progress_percent, 0);
        assert_eq!(state.message, "测试失败");
    }

    #[test]
    fn strict_semver_line_handles_bom_and_rejects_html() {
        assert_eq!(parse_semver_strict_line("v0.3.7"), Some((0, 3, 7)));
        assert_eq!(parse_semver_strict_line("0.3.8"), Some((0, 3, 8)));
        assert_eq!(parse_semver_strict_line("\u{feff}v0.3.7\r\n"), Some((0, 3, 7)));
        assert_eq!(
            parse_semver_strict_line("<html><center>nginx/1.24.0</center></html>"),
            None
        );
        assert_eq!(parse_semver_strict_line("Updated: 2026-12-17"), None);
    }

    #[test]
    fn github_release_location_extracts_tag_only() {
        assert_eq!(
            parse_github_release_location(
                "https://github.com/gyl-coding/MinusOne/releases/tag/v0.3.8"
            ),
            Some((0, 3, 8))
        );
        assert_eq!(
            parse_github_release_location("https://github.com/login?return_to=1.2.3"),
            None
        );
    }
}
