use crate::licensing::machine_identity_current;
use crate::models::{FileDropPeer, FileDropReceivedItem, FileDropSnapshot};
use crate::storage::sanitize_segment;
use chrono::{Local, Utc};
use parking_lot::Mutex;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::net::{Ipv4Addr, SocketAddrV4, UdpSocket as StdUdpSocket};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::fs::File as AsyncFile;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream, UdpSocket};
use tokio::sync::watch;

const MULTICAST_IP: Ipv4Addr = Ipv4Addr::new(224, 0, 0, 167);
const DEFAULT_PORT: u16 = 53317;
const MAX_UPLOAD_BYTES: u64 = 2 * 1024 * 1024 * 1024;

struct UploadFileMeta {
    expected_size: Option<u64>,
    file_name: String,
    token: String,
    sender_name: String,
}

struct FileDropInner {
    is_running: bool,
    alias: String,
    fingerprint: String,
    lan_ip: String,
    port: u16,
    receive_dir: PathBuf,
    peers: HashMap<String, FileDropPeer>,
    recent_files: Vec<FileDropReceivedItem>,
    sessions: HashMap<String, HashMap<String, UploadFileMeta>>,
    last_message: Option<String>,
    stop_tx: Option<watch::Sender<bool>>,
    udp_announce_sock: Option<Arc<StdUdpSocket>>,
}

#[derive(Clone)]
pub struct FileDropService {
    inner: Arc<Mutex<FileDropInner>>,
    on_state_changed: Arc<Mutex<Option<Arc<dyn Fn(FileDropSnapshot) + Send + Sync>>>>,
    on_file_received: Arc<Mutex<Option<Arc<dyn Fn(FileDropReceivedItem) + Send + Sync>>>>,
}

impl FileDropService {
    pub fn new() -> Self {
        let machine = std::env::var("COMPUTERNAME").unwrap_or_else(|_| "MinusOne PC".to_string());
        let alias = format!("{} (MinusOne)", machine.trim());
        let mut hasher = Sha256::new();
        hasher.update(format!("MinusOne.FileDrop|{}", machine_identity_current()).as_bytes());
        let digest = hasher.finalize();
        let mut fp = String::with_capacity(32);
        for &b in &digest[..16] {
            use std::fmt::Write;
            let _ = write!(&mut fp, "{:02x}", b);
        }

        let default_dir = std::env::var("USERPROFILE")
            .map(|p| PathBuf::from(p).join("Downloads").join("MinusOne"))
            .unwrap_or_else(|_| PathBuf::from("Received"));

        Self {
            inner: Arc::new(Mutex::new(FileDropInner {
                is_running: false,
                alias,
                fingerprint: fp,
                lan_ip: detect_lan_ipv4(),
                port: DEFAULT_PORT,
                receive_dir: default_dir,
                peers: HashMap::new(),
                recent_files: Vec::new(),
                sessions: HashMap::new(),
                last_message: None,
                stop_tx: None,
                udp_announce_sock: None,
            })),
            on_state_changed: Arc::new(Mutex::new(None)),
            on_file_received: Arc::new(Mutex::new(None)),
        }
    }

    pub fn set_callbacks(
        &self,
        on_state: impl Fn(FileDropSnapshot) + Send + Sync + 'static,
        on_file: impl Fn(FileDropReceivedItem) + Send + Sync + 'static,
    ) {
        *self.on_state_changed.lock() = Some(Arc::new(on_state));
        *self.on_file_received.lock() = Some(Arc::new(on_file));
    }

    pub fn set_receive_directory(&self, dir: impl Into<PathBuf>) {
        self.inner.lock().receive_dir = dir.into();
    }

    pub fn receive_directory(&self) -> PathBuf {
        self.inner.lock().receive_dir.clone()
    }

    pub fn snapshot(&self) -> FileDropSnapshot {
        let mut st = self.inner.lock();
        let cutoff = Utc::now().timestamp_millis() - 180_000;
        st.peers.retain(|_, p| p.last_seen_unix_ms >= cutoff);

        let mut peers: Vec<FileDropPeer> = st.peers.values().cloned().collect();
        peers.sort_by(|a, b| b.last_seen_unix_ms.cmp(&a.last_seen_unix_ms));
        peers.truncate(12);

        let share_url = if st.is_running {
            format!("http://{}:{}/", st.lan_ip, st.port)
        } else {
            String::new()
        };

        FileDropSnapshot {
            is_running: st.is_running,
            alias: st.alias.clone(),
            lan_ip: st.lan_ip.clone(),
            port: st.port,
            share_url,
            receive_directory: st.receive_dir.to_string_lossy().to_string(),
            peers,
            recent_files: st.recent_files.iter().take(12).cloned().collect(),
            last_message: st.last_message.clone(),
        }
    }

    fn emit_state(&self) {
        let snap = self.snapshot();
        if let Some(cb) = self.on_state_changed.lock().clone() {
            cb(snap);
        }
    }

    pub async fn toggle(&self, enable: bool) {
        if !enable {
            self.stop();
            self.emit_state();
            return;
        }
        if self.inner.lock().is_running {
            self.announce_now();
            self.emit_state();
            return;
        }

        let mut bound_listener: Option<(TcpListener, u16)> = None;
        for port in [53317u16, 53318, 53319, 0] {
            if let Ok(l) = TcpListener::bind(("0.0.0.0", port)).await {
                let actual_port = l.local_addr().map(|a| a.port()).unwrap_or(DEFAULT_PORT);
                bound_listener = Some((l, actual_port));
                break;
            }
        }

        let Some((listener, actual_port)) = bound_listener else {
            crate::log::warn("局域网快传 TCP 监听端口绑定全部失败");
            self.inner.lock().last_message = Some("启动快传端口失败".to_string());
            self.emit_state();
            return;
        };
        if actual_port != DEFAULT_PORT {
            crate::log::warn(format!(
                "局域网快传默认端口 {DEFAULT_PORT} 已被占用，已自动回退到端口 {actual_port}"
            ));
        }

        let (stop_tx, stop_rx) = watch::channel(false);
        let std_udp = bind_multicast_udp();

        {
            let mut st = self.inner.lock();
            let _ = fs::create_dir_all(&st.receive_dir);
            st.lan_ip = detect_lan_ipv4();
            st.port = actual_port;
            st.is_running = true;
            st.last_message = Some("局域网快传已就绪".to_string());
            st.stop_tx = Some(stop_tx);
            st.udp_announce_sock = std_udp.clone();
        }

        // HTTP accept task
        let svc_http = self.clone();
        let mut rx_http = stop_rx.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::select! {
                    _ = rx_http.changed() => {
                        if *rx_http.borrow() { break; }
                    }
                    accept_res = listener.accept() => {
                        if let Ok((stream, addr)) = accept_res {
                            let peer_ip = addr.ip().to_string();
                            let s = svc_http.clone();
                            tauri::async_runtime::spawn(async move {
                                let _ = s.handle_http_client(stream, peer_ip).await;
                            });
                        }
                    }
                }
            }
        });

        // UDP multicast listener + 30s periodic announce task
        if let Some(std_sock) = std_udp {
            let _ = std_sock.set_nonblocking(true);
            if let Ok(udp_clone) = std_sock.try_clone() {
                if let Ok(async_udp) = UdpSocket::from_std(udp_clone) {
                    let svc_udp = self.clone();
                    let mut rx_udp = stop_rx.clone();
                    tauri::async_runtime::spawn(async move {
                        let mut buf = vec![0u8; 4096];
                        let mut tick = tokio::time::interval(Duration::from_secs(30));
                        loop {
                            tokio::select! {
                                _ = rx_udp.changed() => {
                                    if *rx_udp.borrow() { break; }
                                }
                                _ = tick.tick() => {
                                    svc_udp.send_multicast_packet(true);
                                    svc_udp.emit_state();
                                }
                                recv_res = async_udp.recv_from(&mut buf) => {
                                    if let Ok((n, src_addr)) = recv_res {
                                        svc_udp.handle_udp_packet(&buf[..n], src_addr.ip().to_string());
                                    }
                                }
                            }
                        }
                    });
                }
            }
        }

        self.announce_now();
        self.emit_state();
    }

    pub fn stop(&self) {
        let mut st = self.inner.lock();
        if let Some(tx) = st.stop_tx.take() {
            let _ = tx.send(true);
        }
        st.udp_announce_sock = None;
        st.is_running = false;
        st.sessions.clear();
        st.last_message = Some("已关闭局域网快传".to_string());
    }

    pub fn announce_now(&self) {
        self.inner.lock().lan_ip = detect_lan_ipv4();
        self.send_multicast_packet(true);
    }

    fn send_multicast_packet(&self, announce: bool) {
        let (sock_opt, pkt) = {
            let st = self.inner.lock();
            if !st.is_running {
                return;
            }
            let body = json!({
                "alias": st.alias,
                "version": "2.1",
                "deviceModel": "Windows",
                "deviceType": "desktop",
                "fingerprint": st.fingerprint,
                "port": st.port,
                "protocol": "http",
                "download": false,
                "announce": announce
            });
            (st.udp_announce_sock.clone(), body.to_string())
        };
        if let Some(sock) = sock_opt {
            let target = SocketAddrV4::new(MULTICAST_IP, DEFAULT_PORT);
            let _ = sock.send_to(pkt.as_bytes(), target);
        }
    }

    fn handle_udp_packet(&self, data: &[u8], src_ip: String) {
        let Ok(v) = serde_json::from_slice::<Value>(data) else {
            return;
        };
        let fp = v
            .get("fingerprint")
            .and_then(Value::as_str)
            .unwrap_or("")
            .trim()
            .to_string();
        if fp.is_empty() {
            return;
        }

        let mut should_reply = false;
        {
            let mut st = self.inner.lock();
            if fp == st.fingerprint {
                return;
            }
            let alias = v
                .get("alias")
                .and_then(Value::as_str)
                .unwrap_or("局域网设备")
                .to_string();
            let port = v
                .get("port")
                .and_then(Value::as_u64)
                .unwrap_or(DEFAULT_PORT as u64) as u16;
            let protocol = v
                .get("protocol")
                .and_then(Value::as_str)
                .unwrap_or("http")
                .to_string();
            let model = v
                .get("deviceModel")
                .and_then(Value::as_str)
                .unwrap_or("Device")
                .to_string();

            st.peers.insert(
                fp.clone(),
                FileDropPeer {
                    fingerprint: fp,
                    alias,
                    ip: src_ip,
                    port,
                    protocol,
                    device_model: model,
                    last_seen_unix_ms: Utc::now().timestamp_millis(),
                },
            );
            if v.get("announce").and_then(Value::as_bool) == Some(true) {
                should_reply = true;
            }
        }

        if should_reply {
            self.send_multicast_packet(false);
        }
        self.emit_state();
    }

    pub async fn send_files_to_peer(&self, peer_fp: &str, files: Vec<PathBuf>) {
        if files.is_empty() {
            return;
        }
        let (peer, local_info) = {
            let st = self.inner.lock();
            let Some(p) = st.peers.get(peer_fp).cloned() else {
                return;
            };
            let info = json!({
                "alias": st.alias,
                "version": "2.1",
                "deviceModel": "Windows",
                "deviceType": "desktop",
                "fingerprint": st.fingerprint,
                "port": st.port,
                "protocol": "http",
                "download": false
            });
            (p, info)
        };

        {
            let mut st = self.inner.lock();
            st.last_message = Some(format!("正在向 {} 发送 {} 个文件...", peer.alias, files.len()));
        }
        self.emit_state();

        let client = reqwest::Client::builder()
            .danger_accept_invalid_certs(true)
            .timeout(Duration::from_secs(120))
            .build()
            .unwrap_or_default();

        let mut files_manifest = serde_json::Map::new();
        let mut id_to_path: HashMap<String, PathBuf> = HashMap::new();
        for (idx, p) in files.into_iter().take(20).enumerate() {
            if let Ok(meta) = fs::metadata(&p) {
                if meta.is_file() {
                    let fid = format!("f{idx}");
                    let fname = p
                        .file_name()
                        .map(|n| n.to_string_lossy().to_string())
                        .unwrap_or_else(|| format!("file_{idx}"));
                    files_manifest.insert(
                        fid.clone(),
                        json!({
                            "id": fid,
                            "fileName": fname,
                            "size": meta.len(),
                            "fileType": "application/octet-stream"
                        }),
                    );
                    id_to_path.insert(fid, p);
                }
            }
        }

        let base = format!("{}://{}:{}", peer.protocol, peer.ip, peer.port);
        let prep_url = format!("{base}/api/localsend/v2/prepare-upload");
        let prep_body = json!({
            "info": local_info,
            "files": files_manifest
        });

        let Ok(prep_resp) = client.post(&prep_url).json(&prep_body).send().await else {
            self.inner.lock().last_message = Some(format!("连接 {} 失败", peer.alias));
            self.emit_state();
            return;
        };
        if !prep_resp.status().is_success() {
            self.inner.lock().last_message =
                Some(format!("对方拒绝接收（HTTP {}）", prep_resp.status()));
            self.emit_state();
            return;
        }

        let Ok(prep_json) = prep_resp.json::<Value>().await else {
            return;
        };
        let session_id = prep_json
            .get("sessionId")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let Some(tokens_obj) = prep_json.get("files").and_then(Value::as_object) else {
            return;
        };

        let mut sent_ok = 0usize;
        for (fid, tok_val) in tokens_obj {
            let Some(token) = tok_val.as_str() else {
                continue;
            };
            let Some(path) = id_to_path.get(fid) else {
                continue;
            };
            let Ok(bytes) = tokio::fs::read(path).await else {
                continue;
            };
            let up_url = format!(
                "{base}/api/localsend/v2/upload?sessionId={}&fileId={}&token={}",
                urlencoding::encode(&session_id),
                urlencoding::encode(fid),
                urlencoding::encode(token)
            );
            if let Ok(r) = client
                .post(&up_url)
                .header("Content-Type", "application/octet-stream")
                .body(bytes)
                .send()
                .await
            {
                if r.status().is_success() {
                    sent_ok += 1;
                }
            }
        }

        self.inner.lock().last_message =
            Some(format!("已成功向 {} 发送 {} 个文件", peer.alias, sent_ok));
        self.emit_state();
    }

    async fn handle_http_client(&self, mut stream: TcpStream, peer_ip: String) -> Option<()> {
        let head = read_http_head(&mut stream).await?;
        match (head.method.as_str(), head.path.as_str()) {
            ("GET", "/api/localsend/v2/info") | ("GET", "/api/localsend/v1/info") => {
                let info = {
                    let st = self.inner.lock();
                    json!({
                        "alias": st.alias,
                        "version": "2.1",
                        "deviceModel": "Windows",
                        "deviceType": "desktop",
                        "fingerprint": st.fingerprint,
                        "download": false
                    })
                };
                write_json_resp(&mut stream, 200, "OK", &info).await;
            }
            ("GET", "/") | ("GET", "/index.html") => {
                let alias = self.inner.lock().alias.clone();
                let html = build_mobile_upload_html(&alias);
                write_raw_resp(&mut stream, 200, "OK", "text/html; charset=utf-8", html.as_bytes())
                    .await;
            }
            ("POST", "/api/localsend/v2/prepare-upload") => {
                let body = read_exact_body(&mut stream, &head.leftover, head.content_length, 512 * 1024).await;
                let Ok(v) = serde_json::from_slice::<Value>(&body) else {
                    write_raw_resp(&mut stream, 400, "Bad Request", "text/plain", b"").await;
                    return None;
                };
                let sender = v
                    .get("info")
                    .and_then(|i| i.get("alias"))
                    .and_then(Value::as_str)
                    .unwrap_or(&peer_ip)
                    .to_string();
                let Some(files_obj) = v.get("files").and_then(Value::as_object) else {
                    write_raw_resp(&mut stream, 400, "Bad Request", "text/plain", b"").await;
                    return None;
                };

                let sid = format!("s_{}", Utc::now().timestamp_millis());
                let mut token_map = serde_json::Map::new();
                let mut meta_map = HashMap::new();
                for (idx, (fid, fval)) in files_obj.iter().enumerate() {
                    let fname = fval
                        .get("fileName")
                        .and_then(Value::as_str)
                        .unwrap_or("received.bin");
                    let tok = format!("t_{idx}_{}", Utc::now().timestamp_subsec_nanos());
                    token_map.insert(fid.clone(), Value::String(tok.clone()));
                    meta_map.insert(
                        fid.clone(),
                        UploadFileMeta {
                            expected_size: fval.get("size").and_then(Value::as_u64),
                        file_name: sanitize_segment(fname),
                            token: tok,
                            sender_name: sender.clone(),
                        },
                    );
                }

                self.inner.lock().sessions.insert(sid.clone(), meta_map);
                let resp = json!({
                    "sessionId": sid,
                    "files": token_map
                });
                write_json_resp(&mut stream, 200, "OK", &resp).await;
            }
            ("POST", "/api/localsend/v2/upload") => {
                let sid = head.query.get("sessionId").cloned().unwrap_or_default();
                let fid = head.query.get("fileId").cloned().unwrap_or_default();
                let tok = head.query.get("token").cloned().unwrap_or_default();

                let meta_info = {
                    let mut st = self.inner.lock();
                    let dir = st.receive_dir.clone();
                    let found = st
                        .sessions
                        .get_mut(&sid)
                        .and_then(|m| m.remove(&fid))
                        .filter(|m| m.token == tok);
                    found.map(|m| (dir, m.file_name, m.sender_name, m.expected_size))
                };

                let Some((recv_dir, safe_name, sender, expected_size)) = meta_info else {
                    write_raw_resp(&mut stream, 403, "Forbidden", "text/plain", b"").await;
                    return None;
                };
                if expected_size.is_some_and(|size| size != head.content_length) {
                    write_raw_resp(&mut stream, 400, "Bad Request", "text/plain", b"").await;
                    return None;
                }
                if head.content_length > MAX_UPLOAD_BYTES {
                    write_raw_resp(&mut stream, 413, "Payload Too Large", "text/plain", b"").await;
                    return None;
                }

                let dest = recv_dir.join(&safe_name);
                match save_stream_to_file(&mut stream, &head.leftover, head.content_length, &dest)
                    .await
                {
                    Ok((dest, written)) => {
                        self.record_received_file(&dest, written, &sender);
                        write_raw_resp(&mut stream, 200, "OK", "text/plain", b"").await;
                    }
                    Err(_) => {
                        write_raw_resp(&mut stream, 500, "Internal Error", "text/plain", b"").await;
                    }
                }
            }
            ("POST", "/api/localsend/v2/cancel") => {
                if let Some(sid) = head.query.get("sessionId") {
                    self.inner.lock().sessions.remove(sid);
                }
                write_raw_resp(&mut stream, 200, "OK", "text/plain", b"").await;
            }
            ("POST", "/upload") => {
                if head.content_length == 0 || head.content_length > MAX_UPLOAD_BYTES {
                    write_raw_resp(&mut stream, 400, "Bad Request", "text/plain", b"").await;
                    return None;
                }
                let raw_name = head
                    .query
                    .get("name")
                    .cloned()
                    .unwrap_or_else(|| "upload.bin".to_string());
                let safe_name = sanitize_segment(&raw_name);
                let recv_dir = self.inner.lock().receive_dir.clone();
                let dest = recv_dir.join(&safe_name);
                match save_stream_to_file(&mut stream, &head.leftover, head.content_length, &dest)
                    .await
                {
                    Ok((dest, written)) => {
                        let final_name = dest
                            .file_name()
                            .map(|n| n.to_string_lossy().to_string())
                            .unwrap_or(safe_name);
                        self.record_received_file(&dest, written, "浏览器直传");
                        write_json_resp(
                            &mut stream,
                            200,
                            "OK",
                            &json!({ "ok": true, "fileName": final_name, "size": written }),
                        )
                        .await;
                    }
                    Err(_) => {
                        write_raw_resp(&mut stream, 500, "Internal Error", "text/plain", b"").await;
                    }
                }
            }
            _ => {
                write_raw_resp(&mut stream, 404, "Not Found", "text/plain", b"Not Found").await;
            }
        }
        Some(())
    }

    fn record_received_file(&self, dest: &Path, size_bytes: u64, sender_name: &str) {
        let fname = dest
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_else(|| "file".to_string());
        let item = FileDropReceivedItem {
            id: format!("rx_{}", Utc::now().timestamp_millis()),
            file_name: fname.clone(),
            full_path: dest.to_string_lossy().to_string(),
            size_bytes,
            sender_name: sender_name.to_string(),
            received_at: Local::now().format("%H:%M").to_string(),
        };
        {
            let mut st = self.inner.lock();
            st.recent_files.insert(0, item.clone());
            st.recent_files.truncate(12);
            st.last_message = Some(format!("已接收：{fname}"));
        }
        if let Some(cb) = self.on_file_received.lock().clone() {
            cb(item);
        }
        self.emit_state();
    }
}

struct HttpHead {
    method: String,
    path: String,
    query: HashMap<String, String>,
    content_length: u64,
    leftover: Vec<u8>,
}

async fn read_http_head(stream: &mut TcpStream) -> Option<HttpHead> {
    let mut acc = Vec::with_capacity(4096);
    let mut buf = [0u8; 4096];
    let mut header_end = None;

    while header_end.is_none() && acc.len() < 65536 {
        let n = stream.read(&mut buf).await.ok()?;
        if n == 0 {
            return None;
        }
        acc.extend_from_slice(&buf[..n]);
        if let Some(pos) = acc.windows(4).position(|w| w == b"\r\n\r\n") {
            header_end = Some(pos + 4);
        }
    }

    let end = header_end?;
    let head_str = String::from_utf8_lossy(&acc[..end - 4]);
    let mut lines = head_str.split("\r\n");
    let first = lines.next()?;
    let mut parts = first.split_whitespace();
    let method = parts.next()?.to_ascii_uppercase();
    let raw_target = parts.next()?;

    let mut query = HashMap::new();
    let path = if let Some((p, q)) = raw_target.split_once('?') {
        for kv in q.split('&') {
            if let Some((k, v)) = kv.split_once('=') {
                let dk = urlencoding::decode(k).map(|c| c.into_owned()).unwrap_or_else(|_| k.to_string());
                let dv = urlencoding::decode(v).map(|c| c.into_owned()).unwrap_or_else(|_| v.to_string());
                query.insert(dk, dv);
            }
        }
        p.to_string()
    } else {
        raw_target.to_string()
    };

    let mut content_length: u64 = 0;
    for line in lines {
        if let Some((k, v)) = line.split_once(':') {
            if k.trim().eq_ignore_ascii_case("Content-Length") {
                content_length = v.trim().parse().unwrap_or(0);
            }
        }
    }

    let leftover = acc[end..].to_vec();
    Some(HttpHead {
        method,
        path,
        query,
        content_length,
        leftover,
    })
}

async fn read_exact_body(
    stream: &mut TcpStream,
    leftover: &[u8],
    content_length: u64,
    max_bytes: u64,
) -> Vec<u8> {
    if content_length == 0 || content_length > max_bytes {
        return Vec::new();
    }
    let want = content_length as usize;
    let mut out = Vec::with_capacity(want);
    let initial = leftover.len().min(want);
    out.extend_from_slice(&leftover[..initial]);
    let mut buf = [0u8; 8192];
    while out.len() < want {
        let to_read = (want - out.len()).min(buf.len());
        match stream.read(&mut buf[..to_read]).await {
            Ok(0) | Err(_) => break,
            Ok(n) => out.extend_from_slice(&buf[..n]),
        }
    }
    out
}

async fn save_stream_to_file(
    stream: &mut (impl tokio::io::AsyncRead + Unpin),
    leftover: &[u8],
    content_length: u64,
    dest: &Path,
) -> std::io::Result<(PathBuf, u64)> {
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }
    let (tmp, file) = crate::storage::create_temp_file(dest)?;
    let mut written: u64 = 0;
    let res: Result<(), std::io::Error> = async {
        let mut f = AsyncFile::from_std(file);
        if !leftover.is_empty() {
            let take = (leftover.len() as u64).min(content_length) as usize;
            f.write_all(&leftover[..take]).await?;
            written += take as u64;
        }
        let mut buf = vec![0u8; 65536];
        while written < content_length {
            let want = ((content_length - written) as usize).min(buf.len());
            let n = stream.read(&mut buf[..want]).await?;
            if n == 0 {
                return Err(std::io::Error::new(std::io::ErrorKind::UnexpectedEof, "文件接收不完整"));
            }
            f.write_all(&buf[..n]).await?;
            written += n as u64;
        }
        f.flush().await?;
        Ok(())
    }
    .await;

    let result = res.and_then(|_| publish_received_file(&tmp, dest));
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result.map(|path| (path, written))
}

// 在提交时用不覆盖目标的重命名占用文件名，避免并发上传抢到同一个名称。
fn publish_received_file(tmp: &Path, dest: &Path) -> std::io::Result<PathBuf> {
    use std::os::windows::ffi::OsStrExt;
    use windows::{core::PCWSTR, Win32::Storage::FileSystem::MoveFileW};
    let source: Vec<u16> = tmp.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut candidate = dest.to_owned();
    for index in 1..=10000 {
        let target: Vec<u16> = candidate.as_os_str().encode_wide().chain(Some(0)).collect();
        if let Err(e) = unsafe { MoveFileW(PCWSTR(source.as_ptr()), PCWSTR(target.as_ptr())) } {
            if !candidate.exists() {
                return Err(std::io::Error::other(e.to_string()));
            }
            let mut name = dest.file_stem().unwrap_or_default().to_os_string();
            name.push(format!(" ({index})"));
            if let Some(ext) = dest.extension() {
                name.push(".");
                name.push(ext);
            }
            candidate = dest.with_file_name(name);
        } else {
            return Ok(candidate);
        }
    }
    Err(std::io::Error::new(std::io::ErrorKind::AlreadyExists, "重名文件过多"))
}

async fn write_json_resp(stream: &mut TcpStream, code: u16, reason: &str, data: &Value) {
    let body = serde_json::to_vec(data).unwrap_or_default();
    write_raw_resp(stream, code, reason, "application/json; charset=utf-8", &body).await;
}

async fn write_raw_resp(
    stream: &mut TcpStream,
    code: u16,
    reason: &str,
    ctype: &str,
    body: &[u8],
) {
    let hdr = format!(
        "HTTP/1.1 {code} {reason}\r\nContent-Type: {ctype}\r\nContent-Length: {}\r\nConnection: close\r\nAccess-Control-Allow-Origin: *\r\n\r\n",
        body.len()
    );
    let _ = stream.write_all(hdr.as_bytes()).await;
    if !body.is_empty() {
        let _ = stream.write_all(body).await;
    }
}

fn bind_multicast_udp() -> Option<Arc<StdUdpSocket>> {
    let sock = StdUdpSocket::bind(SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, DEFAULT_PORT))
        .or_else(|_| StdUdpSocket::bind(SocketAddrV4::new(Ipv4Addr::UNSPECIFIED, 0)))
        .ok()?;
    let _ = sock.set_broadcast(true);
    let _ = sock.join_multicast_v4(&MULTICAST_IP, &Ipv4Addr::UNSPECIFIED);
    Some(Arc::new(sock))
}

fn detect_lan_ipv4() -> String {
    let udp_route_ip = StdUdpSocket::bind("0.0.0.0:0")
        .ok()
        .and_then(|sock| {
            sock.connect("223.5.5.5:53").ok()?;
            match sock.local_addr().ok()?.ip() {
                std::net::IpAddr::V4(v4)
                    if !v4.is_loopback() && !v4.is_unspecified() && !v4.is_link_local() =>
                {
                    Some(v4)
                }
                _ => None,
            }
        });

    if let Some(best) = pick_physical_lan_ipv4(udp_route_ip) {
        return best.to_string();
    }
    if let Some(v4) = udp_route_ip {
        let o = v4.octets();
        if !(o[0] == 198 && (o[1] == 18 || o[1] == 19)) {
            return v4.to_string();
        }
    }
    "127.0.0.1".to_string()
}

fn pick_physical_lan_ipv4(preferred_route: Option<Ipv4Addr>) -> Option<Ipv4Addr> {
    use windows::Win32::Foundation::NO_ERROR;
    use windows::Win32::NetworkManagement::IpHelper::{
        GetIfEntry2, GetIpAddrTable, IF_TYPE_ETHERNET_CSMACD, IF_TYPE_IEEE80211, MIB_IF_ROW2,
        MIB_IPADDRROW_XP, MIB_IPADDRTABLE,
    };
    use windows::Win32::NetworkManagement::Ndis::IfOperStatusUp;

    unsafe {
        let mut size: u32 = 0;
        let _ = GetIpAddrTable(None, &mut size, false);
        if size == 0 {
            return None;
        }
        let mut buf = vec![0u8; (size as usize) + 256];
        let mut actual_size = buf.len() as u32;
        let table_ptr = buf.as_mut_ptr() as *mut MIB_IPADDRTABLE;
        if GetIpAddrTable(Some(table_ptr), &mut actual_size, false) != NO_ERROR.0 {
            return None;
        }

        let count = (*table_ptr).dwNumEntries as usize;
        let rows_ptr = (*table_ptr).table.as_ptr();
        let max_rows = (buf.len().saturating_sub(std::mem::size_of::<u32>()))
            / std::mem::size_of::<MIB_IPADDRROW_XP>();
        let rows = std::slice::from_raw_parts(rows_ptr, count.min(max_rows));

        let mut best: Option<(i32, Ipv4Addr)> = None;
        for row in rows {
            let ip = Ipv4Addr::from(row.dwAddr.to_ne_bytes());
            if ip.is_loopback() || ip.is_unspecified() || ip.is_link_local() || ip.is_multicast() {
                continue;
            }
            let o = ip.octets();
            // Skip Clash / Mihomo / Sing-box fake-IP & TUN subnet 198.18.0.0/15
            if o[0] == 198 && (o[1] == 18 || o[1] == 19) {
                continue;
            }
            if o[0] == 255 {
                continue;
            }

            let mut if_row = MIB_IF_ROW2 {
                InterfaceIndex: row.dwIndex,
                ..Default::default()
            };
            if GetIfEntry2(&mut if_row) != NO_ERROR {
                continue;
            }
            if if_row.OperStatus != IfOperStatusUp {
                continue;
            }
            let flags = if_row.InterfaceAndOperStatusFlags._bitfield;
            if (flags & 0x02) != 0 {
                // FilterInterface
                continue;
            }

            let is_hw = (flags & 0x01) != 0;
            let desc_end = if_row
                .Description
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(if_row.Description.len());
            let desc = String::from_utf16_lossy(&if_row.Description[..desc_end]).to_ascii_lowercase();
            let alias_end = if_row
                .Alias
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(if_row.Alias.len());
            let alias = String::from_utf16_lossy(&if_row.Alias[..alias_end]).to_ascii_lowercase();

            let is_virtual_name = [
                "wsl",
                "hyper-v",
                "vethernet",
                "vmware",
                "vmnet",
                "virtualbox",
                "vbox",
                "docker",
                "tailscale",
                "zerotier",
                "wireguard",
                "wintun",
                "clash",
                "mihomo",
                "meta",
                "sing-box",
                "tun",
                "tap-",
                "loopback",
            ]
            .iter()
            .any(|kw| desc.contains(kw) || alias == *kw || alias.contains(kw));

            let mut score: i32 = 0;
            if is_hw {
                score += 100;
            }
            if if_row.Type == IF_TYPE_IEEE80211 {
                score += 55;
            } else if if_row.Type == IF_TYPE_ETHERNET_CSMACD {
                score += 50;
            }
            if is_virtual_name {
                score -= 120;
            }
            if o[0] == 192 && o[1] == 168 {
                score += 35;
            } else if o[0] == 10 || (o[0] == 172 && (16..=31).contains(&o[1])) {
                score += 25;
            } else if o[0] == 100 && (64..=127).contains(&o[1]) {
                score -= 30;
            }
            if preferred_route == Some(ip) {
                score += 20;
            }

            if best.map(|(s, _)| score > s).unwrap_or(true) {
                best = Some((score, ip));
            }
        }
        best.map(|(_, ip)| ip)
    }
}

fn html_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

fn build_mobile_upload_html(alias: &str) -> String {
    let safe_alias = html_escape(alias);
    format!(
        r#"<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>MinusOne 局域网快传</title>
<style>
  body{{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#11131a;color:#f5f6fa;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;padding:20px;box-sizing:border-box}}
  .box{{width:100%;max-width:420px;background:#1c1f2b;border:1px solid rgba(255,255,255,.1);border-radius:22px;padding:24px;box-shadow:0 20px 50px rgba(0,0,0,.4)}}
  h1{{margin:0 0 6px;font-size:19px}}
  p{{margin:0 0 18px;font-size:13px;color:rgba(255,255,255,.65)}}
  .pick{{display:block;width:100%;padding:14px;border-radius:14px;border:0;background:#0a84ff;color:#fff;font-size:15px;font-weight:600;cursor:pointer;text-align:center;box-sizing:border-box}}
  input[type=file]{{display:none}}
  #list{{margin-top:16px;display:flex;flex-direction:column;gap:8px;font-size:13px}}
  .row{{background:rgba(255,255,255,.06);padding:10px 12px;border-radius:10px;display:flex;justify-content:space-between;gap:8px}}
  .ok{{color:#32d74b}}.err{{color:#ff453a}}
</style>
</head>
<body>
<div class="box">
  <h1>发送到 {safe_alias}</h1>
  <p>局域网免流量直传，文件将自动保存到电脑指定接收目录。</p>
  <label class="pick">选择照片 / 视频 / 文件<input id="f" type="file" multiple/></label>
  <div id="list"></div>
</div>
<script>
const f=document.getElementById('f'),list=document.getElementById('list');
f.addEventListener('change',async()=>{{
  for(const file of f.files){{
    const row=document.createElement('div');row.className='row';
    row.innerHTML='<span></span><b>上传中...</b>';
    row.firstChild.textContent=file.name;
    list.prepend(row);
    try{{
      const r=await fetch('/upload?name='+encodeURIComponent(file.name),{{method:'POST',body:file}});
      if(r.ok){{row.lastChild.textContent='已送达';row.lastChild.className='ok';}}
      else{{row.lastChild.textContent='失败 '+r.status;row.lastChild.className='err';}}
    }}catch(e){{row.lastChild.textContent='网络中断';row.lastChild.className='err';}}
  }}
  f.value='';
}});
</script>
</body>
</html>"#
    )
}

#[cfg(test)]
mod receive_tests {
    use super::*;

    #[tokio::test]
    async fn partial_file_is_discarded_and_name_collisions_preserve_contents() {
        let dir = std::env::temp_dir().join(format!("m1-receive-{}-{}", std::process::id(), Utc::now().timestamp_micros()));
        fs::create_dir(&dir).unwrap();
        let name = dir.join("test.txt");
        let mut short = &b"123"[..];
        let err = save_stream_to_file(&mut short, &[], 10, &name).await.unwrap_err();
        assert_eq!(err.kind(), std::io::ErrorKind::UnexpectedEof);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        fs::write(&name, b"original").unwrap();
        let mut a = &b"abc"[..];
        let mut b = &b"def"[..];
        let (one, two) = tokio::join!(
            save_stream_to_file(&mut a, b"1", 4, &name),
            save_stream_to_file(&mut b, b"2", 4, &name),
        );
        let (first, second) = (one.unwrap().0, two.unwrap().0);
        assert_ne!(first, second);
        assert_eq!(fs::read(&first).unwrap(), b"1abc");
        assert_eq!(fs::read(&second).unwrap(), b"2def");
        assert_eq!(fs::read(&name).unwrap(), b"original");
        for path in [first, second, name] {
            fs::remove_file(path).unwrap();
        }
        fs::remove_dir(dir).unwrap();
    }
}
