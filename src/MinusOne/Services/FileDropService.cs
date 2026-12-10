using System.Collections.Concurrent;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace MinusOne.Services;

public sealed record FileDropPeer(
    string Fingerprint,
    string Alias,
    string Ip,
    int Port,
    string Protocol,
    string DeviceModel,
    long LastSeenUnixMs);

public sealed record FileDropReceivedItem(
    string Id,
    string FileName,
    string FullPath,
    long SizeBytes,
    string SenderName,
    string ReceivedAt);

public sealed record FileDropSnapshot(
    bool IsRunning,
    string Alias,
    string LanIp,
    int Port,
    string ShareUrl,
    string ReceiveDirectory,
    IReadOnlyList<FileDropPeer> Peers,
    IReadOnlyList<FileDropReceivedItem> RecentFiles,
    string? LastMessage);

/// <summary>
/// 免提权、零驱动的局域网快传服务（兼容 LocalSend v2 开放协议 + 任意手机浏览器直传）：
/// - 基于纯用户态 TcpListener（无需 HttpListener URLACL 或管理员权限）；
/// - 支持 UDP 组播 224.0.0.167:53317 发现局域网内 LocalSend（小米/OPPO/vivo/荣耀/iPhone/Mac/Win）设备；
/// - 内置移动端网页上传页（GET / + POST /upload），手机无需装 App 也能直接传文件到本机自定义接收目录；
/// - 仅在开启接收时运行，关闭后立即释放所有 Socket（0% 空闲 CPU）。
/// </summary>
public sealed class FileDropService : IDisposable
{
    private const string MulticastAddress = "224.0.0.167";
    private const int DefaultPort = 53317;
    private const long MaxSingleFileBytes = 2L * 1024 * 1024 * 1024; // 2 GB

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        PropertyNameCaseInsensitive = true,
        DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull
    };

    private static readonly HttpClient SendHttp = new(new HttpClientHandler
    {
        ServerCertificateCustomValidationCallback = (_, _, _, _) => true
    })
    {
        Timeout = TimeSpan.FromMinutes(5)
    };

    private readonly object _lock = new();
    private readonly string _fingerprint;
    private readonly ConcurrentDictionary<string, FileDropPeer> _peers = new(StringComparer.OrdinalIgnoreCase);
    private readonly ConcurrentDictionary<string, PendingUploadSession> _sessions = new(StringComparer.OrdinalIgnoreCase);
    private readonly List<FileDropReceivedItem> _recentFiles = new();

    private CancellationTokenSource? _cts;
    private TcpListener? _tcpListener;
    private UdpClient? _udpMulticast;
    private string _receiveDirectory;
    private string _alias;
    private string _lanIp = "127.0.0.1";
    private int _port = DefaultPort;
    private bool _isRunning;
    private string? _lastMessage;

    public event Action<FileDropSnapshot>? StateChanged;
    public event Action<FileDropReceivedItem>? FileReceived;

    public FileDropService()
    {
        _fingerprint = ComputeFingerprint();
        _alias = string.IsNullOrWhiteSpace(Environment.MachineName) ? "MinusOne PC" : $"{Environment.MachineName} (MinusOne)";
        _receiveDirectory = GetDefaultReceiveDirectory();
        _lanIp = DetectLanIpv4();
    }

    public static string GetDefaultReceiveDirectory()
    {
        var userProfile = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        var downloads = Path.Combine(userProfile, "Downloads", "MinusOne");
        return downloads;
    }

    public string ReceiveDirectory
    {
        get { lock (_lock) return _receiveDirectory; }
    }

    public void SetReceiveDirectory(string? directory)
    {
        if (string.IsNullOrWhiteSpace(directory)) return;
        string trimmed = directory.Trim();
        try
        {
            Directory.CreateDirectory(trimmed);
            lock (_lock)
            {
                _receiveDirectory = trimmed;
                _lastMessage = $"接收目录已更新";
            }
            RaiseStateChanged();
        }
        catch (Exception ex)
        {
            Log.Warn($"设置快传接收目录失败：{ex.Message}");
        }
    }

    public FileDropSnapshot GetSnapshot()
    {
        PruneStalePeers();
        lock (_lock)
        {
            string shareUrl = _isRunning ? $"http://{_lanIp}:{_port}/" : string.Empty;
            return new FileDropSnapshot(
                IsRunning: _isRunning,
                Alias: _alias,
                LanIp: _lanIp,
                Port: _port,
                ShareUrl: shareUrl,
                ReceiveDirectory: _receiveDirectory,
                Peers: _peers.Values.OrderByDescending(p => p.LastSeenUnixMs).Take(12).ToList(),
                RecentFiles: _recentFiles.Take(12).ToList(),
                LastMessage: _lastMessage);
        }
    }

    public void Start()
    {
        lock (_lock)
        {
            if (_isRunning) return;
            Directory.CreateDirectory(_receiveDirectory);
            _lanIp = DetectLanIpv4();

            _tcpListener = BindTcpListener(out _port);
            if (_tcpListener is null)
            {
                _lastMessage = "启动失败：无可用本地端口";
                RaiseStateChanged();
                return;
            }

            _cts = new CancellationTokenSource();
            _isRunning = true;
            _lastMessage = $"已就绪 · {_lanIp}:{_port}";
        }

        var token = _cts.Token;
        _ = Task.Run(() => AcceptTcpLoopAsync(token), token);
        _ = Task.Run(() => RunMulticastDiscoveryLoopAsync(token), token);
        RaiseStateChanged();
    }

    public void Stop()
    {
        CancellationTokenSource? cts;
        TcpListener? tcp;
        UdpClient? udp;

        lock (_lock)
        {
            if (!_isRunning) return;
            _isRunning = false;
            _lastMessage = "接收已关闭";
            cts = _cts; _cts = null;
            tcp = _tcpListener; _tcpListener = null;
            udp = _udpMulticast; _udpMulticast = null;
        }

        try { cts?.Cancel(); } catch { }
        try { tcp?.Stop(); } catch { }
        try { udp?.Close(); udp?.Dispose(); } catch { }
        try { cts?.Dispose(); } catch { }
        _sessions.Clear();
        RaiseStateChanged();
    }

    public void AnnounceNow()
    {
        if (!_isRunning) return;
        _ = Task.Run(SendMulticastAnnouncement);
    }

    public string? PickReceiveDirectory()
    {
        using var dlg = new System.Windows.Forms.FolderBrowserDialog
        {
            Description = "选择局域网快传的默认接收文件目录",
            UseDescriptionForTitle = true,
            ShowNewFolderButton = true,
            InitialDirectory = Directory.Exists(ReceiveDirectory) ? ReceiveDirectory : Environment.GetFolderPath(Environment.SpecialFolder.UserProfile)
        };

        if (dlg.ShowDialog() != System.Windows.Forms.DialogResult.OK || string.IsNullOrWhiteSpace(dlg.SelectedPath))
            return null;

        SetReceiveDirectory(dlg.SelectedPath);
        return dlg.SelectedPath;
    }

    public IReadOnlyList<string>? PickFilesToSend()
    {
        using var dlg = new System.Windows.Forms.OpenFileDialog
        {
            Title = "选择要发送到局域网设备的文件（支持多选）",
            CheckFileExists = true,
            Multiselect = true
        };

        if (dlg.ShowDialog() != System.Windows.Forms.DialogResult.OK || dlg.FileNames is not { Length: > 0 })
            return null;

        return dlg.FileNames.Where(File.Exists).Take(20).ToList();
    }

    public async Task<(bool Ok, string Message)> SendFilesToPeerAsync(string peerFingerprint, IReadOnlyList<string> filePaths)
    {
        if (filePaths.Count == 0) return (false, "未选择文件");
        if (!_peers.TryGetValue(peerFingerprint, out var peer))
            return (false, "目标设备已离线，请刷新设备列表");

        try
        {
            var filesMeta = new Dictionary<string, object>();
            var idToPath = new Dictionary<string, string>();
            int idx = 0;
            foreach (var path in filePaths)
            {
                if (!File.Exists(path)) continue;
                var fi = new FileInfo(path);
                string fid = $"f{++idx}";
                idToPath[fid] = path;
                filesMeta[fid] = new
                {
                    id = fid,
                    fileName = fi.Name,
                    size = fi.Length,
                    fileType = GuessMime(fi.Extension)
                };
            }

            if (filesMeta.Count == 0) return (false, "所选文件不存在");

            string scheme = string.Equals(peer.Protocol, "https", StringComparison.OrdinalIgnoreCase) ? "https" : "http";
            string baseUrl = $"{scheme}://{peer.Ip}:{peer.Port}";

            var prepareReq = new
            {
                info = BuildLocalInfoObject(),
                files = filesMeta
            };

            using var prepContent = new StringContent(JsonSerializer.Serialize(prepareReq, JsonOpts), Encoding.UTF8, "application/json");
            using var prepResp = await SendHttp.PostAsync($"{baseUrl}/api/localsend/v2/prepare-upload", prepContent);
            if (!prepResp.IsSuccessStatusCode)
            {
                return (false, $"对方拒绝或未响应 (HTTP {(int)prepResp.StatusCode})");
            }

            var prepJson = await prepResp.Content.ReadAsStringAsync();
            using var prepDoc = JsonDocument.Parse(prepJson);
            string sessionId = prepDoc.RootElement.GetProperty("sessionId").GetString() ?? string.Empty;
            var tokenMap = prepDoc.RootElement.GetProperty("files");

            int sentCount = 0;
            foreach (var kv in idToPath)
            {
                if (!tokenMap.TryGetProperty(kv.Key, out var tokEl)) continue;
                string tok = tokEl.GetString() ?? string.Empty;
                if (string.IsNullOrEmpty(tok)) continue;

                await using var fs = new FileStream(kv.Value, FileMode.Open, FileAccess.Read, FileShare.Read);
                using var streamContent = new StreamContent(fs);
                streamContent.Headers.ContentType = new System.Net.Http.Headers.MediaTypeHeaderValue("application/octet-stream");
                string upUrl = $"{baseUrl}/api/localsend/v2/upload?sessionId={Uri.EscapeDataString(sessionId)}&fileId={Uri.EscapeDataString(kv.Key)}&token={Uri.EscapeDataString(tok)}";
                using var upResp = await SendHttp.PostAsync(upUrl, streamContent);
                if (upResp.IsSuccessStatusCode) sentCount++;
            }

            string msg = sentCount == idToPath.Count
                ? $"已发送 {sentCount} 个文件至 {peer.Alias}"
                : $"已发送 {sentCount}/{idToPath.Count} 个文件至 {peer.Alias}";
            lock (_lock) _lastMessage = msg;
            RaiseStateChanged();
            return (sentCount > 0, msg);
        }
        catch (Exception ex)
        {
            string err = $"发送失败：{ex.Message}";
            Log.Warn($"局域网快传发送异常：{ex.Message}");
            lock (_lock) _lastMessage = err;
            RaiseStateChanged();
            return (false, err);
        }
    }

    private static TcpListener? BindTcpListener(out int boundPort)
    {
        foreach (int candidate in new[] { DefaultPort, 53318, 53319, 0 })
        {
            try
            {
                var l = new TcpListener(IPAddress.Any, candidate);
                l.Start();
                boundPort = ((IPEndPoint)l.LocalEndpoint).Port;
                return l;
            }
            catch { }
        }
        boundPort = 0;
        return null;
    }

    private async Task AcceptTcpLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            TcpClient? client = null;
            try
            {
                var listener = _tcpListener;
                if (listener is null) break;
                client = await listener.AcceptTcpClientAsync(ct);
                _ = Task.Run(() => HandleHttpClientAsync(client, ct), ct);
            }
            catch (OperationCanceledException)
            {
                break;
            }
            catch (ObjectDisposedException)
            {
                break;
            }
            catch
            {
                client?.Dispose();
            }
        }
    }

    private async Task HandleHttpClientAsync(TcpClient client, CancellationToken ct)
    {
        using (client)
        {
            try
            {
                client.ReceiveTimeout = 30000;
                client.SendTimeout = 15000;
                await using var stream = client.GetStream();

                var req = await ReadHttpRequestHeadAsync(stream, ct);
                if (req is null) return;

                string path = req.Path;
                string method = req.Method;

                // 1) LocalSend v2 Info
                if (method == "GET" && (path == "/api/localsend/v2/info" || path == "/api/localsend/v1/info"))
                {
                    await WriteJsonResponseAsync(stream, 200, "OK", BuildLocalInfoObject(), ct);
                    return;
                }

                // 2) LocalSend v2 Prepare Upload
                if (method == "POST" && path == "/api/localsend/v2/prepare-upload")
                {
                    var bodyBytes = await ReadExactBodyAsync(stream, req.Leftover, req.ContentLength, 2 * 1024 * 1024, ct);
                    await HandlePrepareUploadAsync(stream, bodyBytes, ct);
                    return;
                }

                // 3) LocalSend v2 Upload File
                if (method == "POST" && path == "/api/localsend/v2/upload")
                {
                    await HandleLocalSendFileUploadAsync(stream, req, ct);
                    return;
                }

                // 4) LocalSend v2 Cancel
                if (method == "POST" && path == "/api/localsend/v2/cancel")
                {
                    if (req.Query.TryGetValue("sessionId", out var sid))
                        _sessions.TryRemove(sid, out _);
                    await WriteEmptyResponseAsync(stream, 200, "OK", ct);
                    return;
                }

                // 5) Browser Direct Upload UI (any phone without LocalSend app!)
                if (method == "GET" && (path == "/" || path == "/index.html"))
                {
                    await WriteHtmlResponseAsync(stream, 200, "OK", BuildMobileUploadHtml(), ct);
                    return;
                }

                // 6) Browser Direct File Upload (POST /upload?name=xxx)
                if (method == "POST" && path == "/upload")
                {
                    await HandleBrowserDirectUploadAsync(stream, req, ct);
                    return;
                }

                await WriteEmptyResponseAsync(stream, 404, "Not Found", ct);
            }
            catch
            {
                // Ignore broken client socket quietly
            }
        }
    }

    private async Task HandlePrepareUploadAsync(NetworkStream stream, byte[] bodyBytes, CancellationToken ct)
    {
        try
        {
            using var doc = JsonDocument.Parse(bodyBytes);
            string senderAlias = "局域网设备";
            if (doc.RootElement.TryGetProperty("info", out var infoEl) &&
                infoEl.TryGetProperty("alias", out var aliasEl) &&
                aliasEl.GetString() is { Length: > 0 } a)
            {
                senderAlias = a;
            }

            if (!doc.RootElement.TryGetProperty("files", out var filesEl) || filesEl.ValueKind != JsonValueKind.Object)
            {
                await WriteEmptyResponseAsync(stream, 400, "Bad Request", ct);
                return;
            }

            string sessionId = Guid.NewGuid().ToString("N")[..16];
            var session = new PendingUploadSession(sessionId, senderAlias);
            var tokenMap = new Dictionary<string, string>();

            foreach (var prop in filesEl.EnumerateObject())
            {
                string fid = prop.Name;
                string fileName = prop.Value.TryGetProperty("fileName", out var fnEl)
                    ? (fnEl.GetString() ?? "file.bin")
                    : "file.bin";
                long size = prop.Value.TryGetProperty("size", out var szEl) && szEl.TryGetInt64(out var s) ? s : 0;
                if (size > MaxSingleFileBytes) continue;

                string token = Guid.NewGuid().ToString("N")[..12];
                session.Files[fid] = new PendingUploadFile(fid, SanitizeFileName(fileName), size, token);
                tokenMap[fid] = token;
            }

            _sessions[sessionId] = session;
            await WriteJsonResponseAsync(stream, 200, "OK", new { sessionId, files = tokenMap }, ct);
        }
        catch
        {
            await WriteEmptyResponseAsync(stream, 400, "Bad Request", ct);
        }
    }

    private async Task HandleLocalSendFileUploadAsync(NetworkStream stream, HttpRequestHead req, CancellationToken ct)
    {
        if (!req.Query.TryGetValue("sessionId", out var sid) ||
            !req.Query.TryGetValue("fileId", out var fid) ||
            !req.Query.TryGetValue("token", out var tok) ||
            !_sessions.TryGetValue(sid, out var session) ||
            !session.Files.TryGetValue(fid, out var meta) ||
            !string.Equals(meta.Token, tok, StringComparison.Ordinal))
        {
            await WriteEmptyResponseAsync(stream, 403, "Forbidden", ct);
            return;
        }

        if (req.ContentLength < 0 || req.ContentLength > MaxSingleFileBytes)
        {
            await WriteEmptyResponseAsync(stream, 413, "Payload Too Large", ct);
            return;
        }

        string destPath = AllocateUniqueFilePath(ReceiveDirectory, meta.FileName);
        long written = await SaveBodyToFileAsync(stream, req.Leftover, req.ContentLength, destPath, ct);

        await WriteEmptyResponseAsync(stream, 200, "OK", ct);
        RecordReceivedFile(Path.GetFileName(destPath), destPath, written, session.SenderAlias);
    }

    private async Task HandleBrowserDirectUploadAsync(NetworkStream stream, HttpRequestHead req, CancellationToken ct)
    {
        string rawName = req.Query.TryGetValue("name", out var n) && !string.IsNullOrWhiteSpace(n)
            ? n
            : $"file_{DateTime.Now:yyyyMMdd_HHmmss}.bin";
        string safeName = SanitizeFileName(rawName);

        if (req.ContentLength < 0 || req.ContentLength > MaxSingleFileBytes)
        {
            await WriteEmptyResponseAsync(stream, 413, "Payload Too Large", ct);
            return;
        }

        string destPath = AllocateUniqueFilePath(ReceiveDirectory, safeName);
        long written = await SaveBodyToFileAsync(stream, req.Leftover, req.ContentLength, destPath, ct);

        await WriteJsonResponseAsync(stream, 200, "OK", new { ok = true, fileName = Path.GetFileName(destPath), size = written }, ct);
        RecordReceivedFile(Path.GetFileName(destPath), destPath, written, "浏览器直传");
    }

    private void RecordReceivedFile(string fileName, string fullPath, long sizeBytes, string senderName)
    {
        var item = new FileDropReceivedItem(
            Id: Guid.NewGuid().ToString("N")[..10],
            FileName: fileName,
            FullPath: fullPath,
            SizeBytes: sizeBytes,
            SenderName: senderName,
            ReceivedAt: DateTime.Now.ToString("HH:mm"));

        lock (_lock)
        {
            _recentFiles.Insert(0, item);
            if (_recentFiles.Count > 24)
                _recentFiles.RemoveRange(24, _recentFiles.Count - 24);
            _lastMessage = $"已接收 {fileName}";
        }

        FileReceived?.Invoke(item);
        RaiseStateChanged();
    }

    private async Task RunMulticastDiscoveryLoopAsync(CancellationToken ct)
    {
        try
        {
            var udp = new UdpClient();
            udp.Client.SetSocketOption(SocketOptionLevel.Socket, SocketOptionName.ReuseAddress, true);
            udp.Client.Bind(new IPEndPoint(IPAddress.Any, DefaultPort));
            udp.JoinMulticastGroup(IPAddress.Parse(MulticastAddress));
            lock (_lock) _udpMulticast = udp;

            SendMulticastAnnouncement();

            // Periodic re-announce every 30s while running
            _ = Task.Run(async () =>
            {
                while (!ct.IsCancellationRequested)
                {
                    try
                    {
                        await Task.Delay(TimeSpan.FromSeconds(30), ct);
                        SendMulticastAnnouncement();
                    }
                    catch { break; }
                }
            }, ct);

            while (!ct.IsCancellationRequested)
            {
                var res = await udp.ReceiveAsync(ct);
                HandleMulticastPacket(res.Buffer, res.RemoteEndPoint.Address);
            }
        }
        catch (OperationCanceledException) { }
        catch (ObjectDisposedException) { }
        catch
        {
            // UDP 53317 multicast unavailable -> browser direct upload & HTTP still work cleanly
        }
    }

    private void SendMulticastAnnouncement()
    {
        try
        {
            var udp = _udpMulticast;
            if (udp is null || !_isRunning) return;

            var payload = new
            {
                alias = _alias,
                version = "2.1",
                deviceModel = "Windows",
                deviceType = "desktop",
                fingerprint = _fingerprint,
                port = _port,
                protocol = "http",
                download = false,
                announce = true
            };
            var bytes = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(payload, JsonOpts));
            udp.Send(bytes, bytes.Length, new IPEndPoint(IPAddress.Parse(MulticastAddress), DefaultPort));
        }
        catch { }
    }

    private void HandleMulticastPacket(byte[] buffer, IPAddress remoteIp)
    {
        try
        {
            using var doc = JsonDocument.Parse(buffer);
            var root = doc.RootElement;
            string fp = root.TryGetProperty("fingerprint", out var fpEl) ? (fpEl.GetString() ?? string.Empty) : string.Empty;
            if (string.IsNullOrWhiteSpace(fp) || string.Equals(fp, _fingerprint, StringComparison.OrdinalIgnoreCase))
                return;

            string alias = root.TryGetProperty("alias", out var alEl) ? (alEl.GetString() ?? "局域网设备") : "局域网设备";
            int port = root.TryGetProperty("port", out var ptEl) && ptEl.TryGetInt32(out var p) ? p : DefaultPort;
            string protocol = root.TryGetProperty("protocol", out var prEl) ? (prEl.GetString() ?? "https") : "https";
            string model = root.TryGetProperty("deviceModel", out var mdEl) ? (mdEl.GetString() ?? "Device") : "Device";

            bool isNew = !_peers.ContainsKey(fp);
            _peers[fp] = new FileDropPeer(
                Fingerprint: fp,
                Alias: alias,
                Ip: remoteIp.ToString(),
                Port: port,
                Protocol: protocol,
                DeviceModel: model,
                LastSeenUnixMs: DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());

            // Respond to peer announce so it discovers us right away
            if (root.TryGetProperty("announce", out var annEl) && annEl.ValueKind == JsonValueKind.True)
            {
                SendMulticastAnnouncement();
            }

            if (isNew) RaiseStateChanged();
        }
        catch { }
    }

    private void PruneStalePeers()
    {
        long cutoff = DateTimeOffset.UtcNow.AddMinutes(-3).ToUnixTimeMilliseconds();
        foreach (var kv in _peers)
        {
            if (kv.Value.LastSeenUnixMs < cutoff)
                _peers.TryRemove(kv.Key, out _);
        }
    }

    private object BuildLocalInfoObject() => new
    {
        alias = _alias,
        version = "2.1",
        deviceModel = "Windows",
        deviceType = "desktop",
        fingerprint = _fingerprint,
        download = false
    };

    private string BuildMobileUploadHtml()
    {
        string safeAlias = WebUtility.HtmlEncode(_alias);
        return $$"""
<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>MinusOne 局域网快传</title>
<style>
  body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#11131a;color:#f5f6fa;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft YaHei",sans-serif;padding:20px;box-sizing:border-box}
  .box{width:100%;max-width:420px;background:#1c1f2b;border:1px solid rgba(255,255,255,.1);border-radius:22px;padding:24px;box-shadow:0 20px 50px rgba(0,0,0,.4)}
  h1{margin:0 0 6px;font-size:19px}
  p{margin:0 0 18px;font-size:13px;color:rgba(255,255,255,.65)}
  .pick{display:block;width:100%;padding:14px;border-radius:14px;border:0;background:#0a84ff;color:#fff;font-size:15px;font-weight:600;cursor:pointer;text-align:center;box-sizing:border-box}
  input[type=file]{display:none}
  #list{margin-top:16px;display:flex;flex-direction:column;gap:8px;font-size:13px}
  .row{background:rgba(255,255,255,.06);padding:10px 12px;border-radius:10px;display:flex;justify-content:space-between;gap:8px}
  .ok{color:#32d74b}.err{color:#ff453a}
</style>
</head>
<body>
<div class="box">
  <h1>发送到 {{safeAlias}}</h1>
  <p>局域网免流量直传，文件将自动保存到电脑指定接收目录。</p>
  <label class="pick">选择照片 / 视频 / 文件<input id="f" type="file" multiple/></label>
  <div id="list"></div>
</div>
<script>
const f=document.getElementById('f'),list=document.getElementById('list');
f.addEventListener('change',async()=>{
  for(const file of f.files){
    const row=document.createElement('div');row.className='row';
    row.innerHTML='<span></span><b>上传中...</b>';
    row.firstChild.textContent=file.name;
    list.prepend(row);
    try{
      const r=await fetch('/upload?name='+encodeURIComponent(file.name),{method:'POST',body:file});
      if(r.ok){row.lastChild.textContent='已送达';row.lastChild.className='ok';}
      else{row.lastChild.textContent='失败 '+r.status;row.lastChild.className='err';}
    }catch(e){row.lastChild.textContent='网络中断';row.lastChild.className='err';}
  }
  f.value='';
});
</script>
</body>
</html>
""";
    }

    private void RaiseStateChanged() => StateChanged?.Invoke(GetSnapshot());

    private static async Task<HttpRequestHead?> ReadHttpRequestHeadAsync(NetworkStream stream, CancellationToken ct)
    {
        var ms = new MemoryStream();
        var buf = new byte[4096];
        int headerEnd = -1;

        while (headerEnd < 0 && ms.Length < 65536)
        {
            int n = await stream.ReadAsync(buf, ct);
            if (n <= 0) return null;
            ms.Write(buf, 0, n);
            var arr = ms.GetBuffer();
            int len = (int)ms.Length;
            for (int i = 0; i <= len - 4; i++)
            {
                if (arr[i] == '\r' && arr[i + 1] == '\n' && arr[i + 2] == '\r' && arr[i + 3] == '\n')
                {
                    headerEnd = i + 4;
                    break;
                }
            }
        }

        if (headerEnd < 0) return null;
        var all = ms.ToArray();
        var headText = Encoding.UTF8.GetString(all, 0, headerEnd - 4);
        var lines = headText.Split("\r\n");
        if (lines.Length == 0) return null;

        var parts = lines[0].Split(' ');
        if (parts.Length < 2) return null;

        string method = parts[0].ToUpperInvariant();
        string rawTarget = parts[1];
        string path = rawTarget;
        var query = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        int qIdx = rawTarget.IndexOf('?');
        if (qIdx >= 0)
        {
            path = rawTarget[..qIdx];
            foreach (var kv in rawTarget[(qIdx + 1)..].Split('&', StringSplitOptions.RemoveEmptyEntries))
            {
                int eq = kv.IndexOf('=');
                if (eq > 0)
                {
                    query[Uri.UnescapeDataString(kv[..eq])] = Uri.UnescapeDataString(kv[(eq + 1)..]);
                }
            }
        }

        long contentLength = 0;
        for (int i = 1; i < lines.Length; i++)
        {
            int colon = lines[i].IndexOf(':');
            if (colon <= 0) continue;
            string name = lines[i][..colon].Trim();
            string val = lines[i][(colon + 1)..].Trim();
            if (name.Equals("Content-Length", StringComparison.OrdinalIgnoreCase))
            {
                long.TryParse(val, out contentLength);
            }
        }

        int leftoverLen = all.Length - headerEnd;
        var leftover = leftoverLen > 0 ? all[headerEnd..] : Array.Empty<byte>();
        return new HttpRequestHead(method, path, query, contentLength, leftover);
    }

    private static async Task<byte[]> ReadExactBodyAsync(NetworkStream stream, byte[] leftover, long contentLength, long maxBytes, CancellationToken ct)
    {
        if (contentLength <= 0 || contentLength > maxBytes) return Array.Empty<byte>();
        var result = new byte[contentLength];
        int copied = Math.Min(leftover.Length, (int)contentLength);
        if (copied > 0) Buffer.BlockCopy(leftover, 0, result, 0, copied);

        while (copied < contentLength)
        {
            int n = await stream.ReadAsync(result.AsMemory(copied, (int)contentLength - copied), ct);
            if (n <= 0) break;
            copied += n;
        }
        return result;
    }

    private static async Task<long> SaveBodyToFileAsync(NetworkStream stream, byte[] leftover, long contentLength, string destPath, CancellationToken ct)
    {
        string tmpPath = destPath + ".part";
        long written = 0;
        try
        {
            await using (var fs = new FileStream(tmpPath, FileMode.Create, FileAccess.Write, FileShare.None, 65536, useAsync: true))
            {
                if (leftover.Length > 0)
                {
                    int toWrite = contentLength > 0 ? (int)Math.Min(leftover.Length, contentLength) : leftover.Length;
                    await fs.WriteAsync(leftover.AsMemory(0, toWrite), ct);
                    written += toWrite;
                }

                var buf = new byte[65536];
                while (written < contentLength)
                {
                    int want = (int)Math.Min(buf.Length, contentLength - written);
                    int n = await stream.ReadAsync(buf.AsMemory(0, want), ct);
                    if (n <= 0) break;
                    await fs.WriteAsync(buf.AsMemory(0, n), ct);
                    written += n;
                }
            }

            File.Move(tmpPath, destPath, overwrite: true);
            return written;
        }
        catch
        {
            try { if (File.Exists(tmpPath)) File.Delete(tmpPath); } catch { }
            throw;
        }
    }

    private static Task WriteJsonResponseAsync(NetworkStream stream, int code, string reason, object data, CancellationToken ct)
    {
        var body = Encoding.UTF8.GetBytes(JsonSerializer.Serialize(data, JsonOpts));
        return WriteRawResponseAsync(stream, code, reason, "application/json; charset=utf-8", body, ct);
    }

    private static Task WriteHtmlResponseAsync(NetworkStream stream, int code, string reason, string html, CancellationToken ct)
    {
        var body = Encoding.UTF8.GetBytes(html);
        return WriteRawResponseAsync(stream, code, reason, "text/html; charset=utf-8", body, ct);
    }

    private static Task WriteEmptyResponseAsync(NetworkStream stream, int code, string reason, CancellationToken ct) =>
        WriteRawResponseAsync(stream, code, reason, "text/plain; charset=utf-8", Array.Empty<byte>(), ct);

    private static async Task WriteRawResponseAsync(NetworkStream stream, int code, string reason, string contentType, byte[] body, CancellationToken ct)
    {
        var header = $"HTTP/1.1 {code} {reason}\r\nContent-Type: {contentType}\r\nContent-Length: {body.Length}\r\nConnection: close\r\nAccess-Control-Allow-Origin: *\r\n\r\n";
        var hBytes = Encoding.ASCII.GetBytes(header);
        await stream.WriteAsync(hBytes, ct);
        if (body.Length > 0) await stream.WriteAsync(body, ct);
    }

    private static string SanitizeFileName(string raw)
    {
        string name = Path.GetFileName(raw.Replace('\\', '/')).Trim();
        if (string.IsNullOrWhiteSpace(name)) name = "file.bin";
        foreach (var c in Path.GetInvalidFileNameChars())
            name = name.Replace(c, '_');
        return name.Length > 180 ? name[..180] : name;
    }

    private static string AllocateUniqueFilePath(string dir, string fileName)
    {
        Directory.CreateDirectory(dir);
        string candidate = Path.Combine(dir, fileName);
        if (!File.Exists(candidate)) return candidate;

        string stem = Path.GetFileNameWithoutExtension(fileName);
        string ext = Path.GetExtension(fileName);
        for (int i = 1; i < 9999; i++)
        {
            candidate = Path.Combine(dir, $"{stem} ({i}){ext}");
            if (!File.Exists(candidate)) return candidate;
        }
        return Path.Combine(dir, $"{stem}_{DateTime.Now:HHmmss}{ext}");
    }

    private static string DetectLanIpv4()
    {
        try
        {
            foreach (var ni in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (ni.OperationalStatus != OperationalStatus.Up) continue;
                if (ni.NetworkInterfaceType is NetworkInterfaceType.Loopback or NetworkInterfaceType.Tunnel) continue;
                var desc = ni.Description.ToLowerInvariant();
                if (desc.Contains("virtual") || desc.Contains("vmware") || desc.Contains("hyper-v") || desc.Contains("wsl")) continue;

                foreach (var ua in ni.GetIPProperties().UnicastAddresses)
                {
                    if (ua.Address.AddressFamily != AddressFamily.InterNetwork) continue;
                    var ip = ua.Address.ToString();
                    if (ip.StartsWith("192.168.") || ip.StartsWith("10.") || ip.StartsWith("172."))
                        return ip;
                }
            }
        }
        catch { }
        return "127.0.0.1";
    }

    private static string ComputeFingerprint()
    {
        var raw = $"MinusOne.FileDrop|{MachineIdentity.Current}";
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(raw)))[..32].ToLowerInvariant();
    }

    private static string GuessMime(string ext) => ext.ToLowerInvariant() switch
    {
        ".jpg" or ".jpeg" => "image/jpeg",
        ".png" => "image/png",
        ".webp" => "image/webp",
        ".gif" => "image/gif",
        ".mp4" => "video/mp4",
        ".pdf" => "application/pdf",
        ".txt" => "text/plain",
        ".zip" => "application/zip",
        _ => "application/octet-stream"
    };

    public void Dispose() => Stop();

    private sealed record HttpRequestHead(
        string Method,
        string Path,
        Dictionary<string, string> Query,
        long ContentLength,
        byte[] Leftover);

    private sealed record PendingUploadFile(string FileId, string FileName, long Size, string Token);

    private sealed class PendingUploadSession(string sessionId, string senderAlias)
    {
        public string SessionId { get; } = sessionId;
        public string SenderAlias { get; } = senderAlias;
        public Dictionary<string, PendingUploadFile> Files { get; } = new(StringComparer.OrdinalIgnoreCase);
    }
}
