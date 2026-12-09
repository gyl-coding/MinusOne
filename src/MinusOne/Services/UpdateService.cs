using System.Diagnostics;
using System.IO;
using System.Net.Http;
using System.Reflection;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace MinusOne.Services;

public sealed record UpdateStateSnapshot(
    bool IsSupported,
    string CurrentVersion,
    string Status,
    bool HasUpdate,
    string? LatestVersion,
    string? SourceRepo,
    int ProgressPercent,
    long DownloadedBytes,
    long TotalBytes,
    string? Message,
    long LastCheckedUnixMs);

/// <summary>
/// Dual-repository updater (Gitee + GitHub):
/// - Checks both https://gitee.com/gyl_coding/minus-one and https://github.com/gyl-coding/MinusOne in parallel.
/// - Compares semantic versions and picks the newest release across both repositories.
/// - Automatically downloads MinusOne-Setup-vX.Y.Z-win-x64.exe in the background with real-time progress reporting
///   and automatic mirror failover (validating Windows PE "MZ" header).
/// - Never installs automatically: waits strictly until the user clicks "立即更新".
/// - Disabled automatically inside MSIX Microsoft Store packages (per AGENT.md §2.2).
/// </summary>
public sealed class UpdateService
{
    private const string GiteeLatestApiUrl = "https://gitee.com/api/v5/repos/gyl_coding/minus-one/releases/latest";
    private const string GiteeRawVersionUrl = "https://gitee.com/gyl_coding/minus-one/raw/release/VERSION.txt";
    private const string GitHubLatestApiUrl = "https://api.github.com/repos/gyl-coding/MinusOne/releases/latest";
    private const string GitHubLatestWebUrl = "https://github.com/gyl-coding/MinusOne/releases/latest";

    private static readonly HttpClient ApiHttp = CreateClient(TimeSpan.FromSeconds(10), allowAutoRedirect: true);
    private static readonly HttpClient NoRedirectHttp = CreateClient(TimeSpan.FromSeconds(10), allowAutoRedirect: false);
    private static readonly HttpClient DownloadHttp = CreateClient(TimeSpan.FromMinutes(10), allowAutoRedirect: true);

    private readonly IStorageService _storage;
    private readonly SemaphoreSlim _opLock = new(1, 1);
    private readonly Version _currentVer;
    private readonly string _currentVerText;
    private readonly bool _isSupported;
    private readonly string _updatesDir;

    private DateTimeOffset _lastCheckUtc = DateTimeOffset.MinValue;
    private string? _readyExePath;
    private UpdateStateSnapshot _snapshot;

    public event Action<UpdateStateSnapshot>? StateChanged;

    public UpdateStateSnapshot Current => _snapshot;

    public UpdateService(IStorageService storage)
    {
        _storage = storage;
        _isSupported = !DetectIsStorePackage();

        var asmVer = Assembly.GetExecutingAssembly().GetName().Version ?? new Version(0, 2, 0);
        _currentVer = new Version(asmVer.Major, asmVer.Minor, Math.Max(0, asmVer.Build));
        _currentVerText = $"{_currentVer.Major}.{_currentVer.Minor}.{_currentVer.Build}";

        _updatesDir = Path.Combine(_storage.DataDirectory, "Updates");

        _snapshot = new UpdateStateSnapshot(
            _isSupported,
            _currentVerText,
            "idle",
            false,
            null,
            null,
            0,
            0,
            0,
            $"当前版本 v{_currentVerText}",
            0);
    }

    public static int NormalizeIntervalHours(int hours) => hours switch
    {
        1 => 1,
        12 => 12,
        24 => 24,
        _ => 12
    };

    public bool ShouldRunScheduledCheck(int intervalHours)
    {
        if (!_isSupported) return false;
        if (_snapshot.Status is "checking" or "downloading") return false;
        int h = NormalizeIntervalHours(intervalHours);
        if (_lastCheckUtc == DateTimeOffset.MinValue) return true;
        return (DateTimeOffset.UtcNow - _lastCheckUtc) >= TimeSpan.FromHours(h);
    }

    public async Task CheckAndAutoDownloadAsync(bool force = false)
    {
        if (!_isSupported) return;
        if (!force && (_snapshot.Status is "checking" or "downloading")) return;

        if (!await _opLock.WaitAsync(0))
            return;

        try
        {
            _lastCheckUtc = DateTimeOffset.UtcNow;
            long checkedMs = _lastCheckUtc.ToUnixTimeMilliseconds();

            // 如果之前已经下载就绪且不是强制重检，仍核对远端是否有更高版本
            UpdateSnapshot(_snapshot with
            {
                Status = "checking",
                Message = "正在从 Gitee 与 GitHub 检查更新...",
                LastCheckedUnixMs = checkedMs
            });

            var giteeTask = ProbeGiteeAsync();
            var githubTask = ProbeGitHubAsync();
            await Task.WhenAll(giteeTask, githubTask);

            var gitee = await giteeTask;
            var github = await githubTask;

            if (gitee is null && github is null)
            {
                // 若此前已有下载就绪的安装包，保留 ready 状态以免网络波动把已下载好的更新冲掉
                if (!string.IsNullOrEmpty(_readyExePath) && File.Exists(_readyExePath) && !string.IsNullOrEmpty(_snapshot.LatestVersion))
                {
                    var fi = new FileInfo(_readyExePath);
                    UpdateSnapshot(new UpdateStateSnapshot(
                        _isSupported,
                        _currentVerText,
                        "ready",
                        true,
                        _snapshot.LatestVersion,
                        _snapshot.SourceRepo,
                        100,
                        fi.Length,
                        fi.Length,
                        $"新版本 v{_snapshot.LatestVersion} 已下载就绪",
                        checkedMs));
                    return;
                }

                UpdateSnapshot(_snapshot with
                {
                    Status = "error",
                    Message = "检查更新失败，请稍后重试",
                    LastCheckedUnixMs = checkedMs
                });
                return;
            }

            // 比较双仓版本号，取最高版本；同版本时优先使用国内高速 Gitee Release CDN，GitHub 作为自动容灾备源
            RepoCandidate best;
            var downloadUrls = new List<(string Repo, string Url)>();

            if (gitee is not null && github is not null)
            {
                int cmp = gitee.Version.CompareTo(github.Version);
                if (cmp > 0)
                {
                    best = gitee;
                    foreach (var u in gitee.ExeUrls) downloadUrls.Add(("Gitee", u));
                }
                else if (cmp < 0)
                {
                    best = github;
                    foreach (var u in github.ExeUrls) downloadUrls.Add(("GitHub", u));
                }
                else
                {
                    best = gitee;
                    foreach (var u in gitee.ExeUrls) downloadUrls.Add(("Gitee", u));
                    foreach (var u in github.ExeUrls) downloadUrls.Add(("GitHub", u));
                }
            }
            else if (gitee is not null)
            {
                best = gitee;
                foreach (var u in gitee.ExeUrls) downloadUrls.Add(("Gitee", u));
            }
            else
            {
                best = github!;
                foreach (var u in github!.ExeUrls) downloadUrls.Add(("GitHub", u));
            }

            if (best.Version <= _currentVer)
            {
                _readyExePath = null;
                UpdateSnapshot(new UpdateStateSnapshot(
                    _isSupported,
                    _currentVerText,
                    "upToDate",
                    false,
                    best.VersionText,
                    best.RepoName,
                    0,
                    0,
                    0,
                    $"当前已是最新版本 v{_currentVerText}",
                    checkedMs));
                return;
            }

            string targetVerText = best.VersionText;
            Directory.CreateDirectory(_updatesDir);
            string expectedExe = Path.Combine(_updatesDir, $"MinusOne-Setup-v{targetVerText}-win-x64.exe");

            // 若本地已完整下载过该版本的合法 PE 安装包，直接就绪（0 流量重复消耗）
            if (IsValidPeExecutable(expectedExe))
            {
                _readyExePath = expectedExe;
                CleanupOldInstallers(keepFilePath: expectedExe);
                long len = new FileInfo(expectedExe).Length;
                UpdateSnapshot(new UpdateStateSnapshot(
                    _isSupported,
                    _currentVerText,
                    "ready",
                    true,
                    targetVerText,
                    best.RepoName,
                    100,
                    len,
                    len,
                    $"新版本 v{targetVerText} 已下载就绪，点击「立即更新」安装",
                    checkedMs));
                return;
            }

            // 发现新版本 -> 自动后台下载并实时推送进度
            await DownloadWithFailoverAsync(targetVerText, downloadUrls, expectedExe, checkedMs);
        }
        catch (Exception ex)
        {
            Log.Warn($"自动更新检查异常：{ex.GetType().Name}: {ex.Message}");
            UpdateSnapshot(_snapshot with
            {
                Status = "error",
                Message = "更新检查异常，点击可重试"
            });
        }
        finally
        {
            _opLock.Release();
        }
    }

    public bool TryLaunchPendingUpdate(out string errorMessage)
    {
        errorMessage = string.Empty;
        if (!_isSupported)
        {
            errorMessage = "商店版请通过 Microsoft Store 更新。";
            return false;
        }

        if (string.IsNullOrWhiteSpace(_readyExePath) || !IsValidPeExecutable(_readyExePath))
        {
            errorMessage = "更新安装包尚未准备就绪，请重新下载。";
            return false;
        }

        try
        {
            string appDir = AppContext.BaseDirectory.TrimEnd('\\', '/');
            Log.Info($"用户点击立即更新：启动安装包 {_readyExePath} -> 目标目录 {appDir}");
            Process.Start(new ProcessStartInfo
            {
                FileName = _readyExePath,
                Arguments = $"--silent --dir=\"{appDir}\"",
                WorkingDirectory = Path.GetTempPath(),
                UseShellExecute = true
            });
            return true;
        }
        catch (Exception ex)
        {
            Log.Error("启动更新安装程序失败", ex);
            errorMessage = $"启动安装程序失败：{ex.Message}";
            return false;
        }
    }

    private async Task DownloadWithFailoverAsync(
        string versionText,
        List<(string Repo, string Url)> candidates,
        string finalExePath,
        long checkedMs)
    {
        string partPath = finalExePath + ".part";
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        foreach (var (repo, url) in candidates)
        {
            if (string.IsNullOrWhiteSpace(url) || !seen.Add(url))
                continue;

            try
            {
                if (File.Exists(partPath))
                    File.Delete(partPath);

                UpdateSnapshot(new UpdateStateSnapshot(
                    _isSupported,
                    _currentVerText,
                    "downloading",
                    true,
                    versionText,
                    repo,
                    0,
                    0,
                    0,
                    $"发现新版本 v{versionText}，正在从 {repo} 下载...",
                    checkedMs));

                using var req = new HttpRequestMessage(HttpMethod.Get, url);
                using var resp = await DownloadHttp.SendAsync(req, HttpCompletionOption.ResponseHeadersRead);
                if (!resp.IsSuccessStatusCode)
                    continue;

                long totalBytes = resp.Content.Headers.ContentLength ?? 0;
                long downloaded = 0;
                int lastReportedPct = -1;
                long lastReportTick = 0;

                await using (var netStream = await resp.Content.ReadAsStreamAsync())
                await using (var fileStream = new FileStream(partPath, FileMode.Create, FileAccess.Write, FileShare.None, 32768, useAsync: true))
                {
                    var buffer = new byte[32768];
                    bool headerChecked = false;
                    int headerReadTotal = 0;
                    byte b0 = 0, b1 = 0;

                    while (true)
                    {
                        int read = await netStream.ReadAsync(buffer);
                        if (read <= 0) break;

                        if (!headerChecked)
                        {
                            for (int i = 0; i < read && headerReadTotal < 2; i++)
                            {
                                if (headerReadTotal == 0) b0 = buffer[i];
                                else b1 = buffer[i];
                                headerReadTotal++;
                            }
                            if (headerReadTotal >= 2)
                            {
                                headerChecked = true;
                                if (b0 != 0x4D || b1 != 0x5A) // 'M', 'Z'
                                {
                                    throw new InvalidDataException($"下载源 {repo} 返回非 Windows 可执行文件头");
                                }
                            }
                        }

                        await fileStream.WriteAsync(buffer.AsMemory(0, read));
                        downloaded += read;

                        int pct = totalBytes > 0
                            ? (int)Math.Clamp((downloaded * 100L) / totalBytes, 0, 99)
                            : (int)Math.Clamp((downloaded * 100L) / (8L * 1024 * 1024), 1, 95);

                        long nowTick = Environment.TickCount64;
                        if (pct != lastReportedPct && (nowTick - lastReportTick >= 90 || pct - lastReportedPct >= 3))
                        {
                            lastReportedPct = pct;
                            lastReportTick = nowTick;
                            UpdateSnapshot(new UpdateStateSnapshot(
                                _isSupported,
                                _currentVerText,
                                "downloading",
                                true,
                                versionText,
                                repo,
                                pct,
                                downloaded,
                                totalBytes,
                                $"正在下载新版本 v{versionText}（{pct}%）",
                                checkedMs));
                        }
                    }
                }

                if (!IsValidPeExecutable(partPath))
                    continue;

                File.Move(partPath, finalExePath, overwrite: true);
                _readyExePath = finalExePath;
                CleanupOldInstallers(keepFilePath: finalExePath);

                long finalLen = new FileInfo(finalExePath).Length;
                Log.Info($"新版本 v{versionText} 已从 {repo} 自动下载完成（{finalLen} bytes）");

                UpdateSnapshot(new UpdateStateSnapshot(
                    _isSupported,
                    _currentVerText,
                    "ready",
                    true,
                    versionText,
                    repo,
                    100,
                    finalLen,
                    finalLen,
                    $"新版本 v{versionText} 已下载就绪，点击「立即更新」安装",
                    checkedMs));
                return;
            }
            catch (Exception ex)
            {
                Log.Warn($"从 {repo} 下载更新包失败（将尝试备用仓库）：{ex.Message}");
                try { if (File.Exists(partPath)) File.Delete(partPath); } catch { }
            }
        }

        UpdateSnapshot(new UpdateStateSnapshot(
            _isSupported,
            _currentVerText,
            "error",
            true,
            versionText,
            null,
            0,
            0,
            0,
            $"新版本 v{versionText} 下载失败，点击重试",
            checkedMs));
    }

    private static async Task<RepoCandidate?> ProbeGiteeAsync()
    {
        // 1. 优先查 Gitee 发行版官方接口
        try
        {
            using var resp = await ApiHttp.GetAsync(GiteeLatestApiUrl);
            if (resp.IsSuccessStatusCode)
            {
                var json = await resp.Content.ReadAsStringAsync();
                using var doc = JsonDocument.Parse(json);
                var root = doc.RootElement;
                var tag = root.TryGetProperty("tag_name", out var tEl) ? tEl.GetString() : null;
                if (TryParseVersion(tag, out var ver, out var verText))
                {
                    var urls = new List<string>();
                    if (root.TryGetProperty("assets", out var assets) && assets.ValueKind == JsonValueKind.Array)
                    {
                        foreach (var a in assets.EnumerateArray())
                        {
                            var name = a.TryGetProperty("name", out var nEl) ? (nEl.GetString() ?? "") : "";
                            var dl = a.TryGetProperty("browser_download_url", out var uEl) ? (uEl.GetString() ?? "") : "";
                            if (name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(dl))
                            {
                                urls.Add(dl);
                            }
                        }
                    }
                    urls.Add($"https://gitee.com/gyl_coding/minus-one/releases/download/v{verText}/MinusOne-Setup-v{verText}-win-x64.exe");
                    urls.Add($"https://gitee.com/gyl_coding/minus-one/raw/release/MinusOne-Setup-v{verText}-win-x64.exe");
                    urls.Add("https://gitee.com/gyl_coding/minus-one/raw/release/MinusOne-Setup-win-x64.exe");
                    return new RepoCandidate("Gitee", ver, verText, urls);
                }
            }
        }
        catch { }

        // 2. 兜底查 Gitee release 分支 VERSION.txt
        try
        {
            var txt = await ApiHttp.GetStringAsync(GiteeRawVersionUrl);
            var firstLine = (txt.Split('\r', '\n').FirstOrDefault() ?? "").Trim();
            if (TryParseVersion(firstLine, out var ver, out var verText))
            {
                return new RepoCandidate("Gitee", ver, verText, new List<string>
                {
                    $"https://gitee.com/gyl_coding/minus-one/releases/download/v{verText}/MinusOne-Setup-v{verText}-win-x64.exe",
                    $"https://gitee.com/gyl_coding/minus-one/raw/release/MinusOne-Setup-v{verText}-win-x64.exe",
                    "https://gitee.com/gyl_coding/minus-one/raw/release/MinusOne-Setup-win-x64.exe"
                });
            }
        }
        catch { }

        return null;
    }

    private static async Task<RepoCandidate?> ProbeGitHubAsync()
    {
        // 1. 优先查 GitHub Releases API
        try
        {
            using var resp = await ApiHttp.GetAsync(GitHubLatestApiUrl);
            if (resp.IsSuccessStatusCode)
            {
                var json = await resp.Content.ReadAsStringAsync();
                using var doc = JsonDocument.Parse(json);
                var root = doc.RootElement;
                var tag = root.TryGetProperty("tag_name", out var tEl) ? tEl.GetString() : null;
                if (TryParseVersion(tag, out var ver, out var verText))
                {
                    var urls = new List<string>();
                    if (root.TryGetProperty("assets", out var assets) && assets.ValueKind == JsonValueKind.Array)
                    {
                        foreach (var a in assets.EnumerateArray())
                        {
                            var name = a.TryGetProperty("name", out var nEl) ? (nEl.GetString() ?? "") : "";
                            var dl = a.TryGetProperty("browser_download_url", out var uEl) ? (uEl.GetString() ?? "") : "";
                            if (name.EndsWith(".exe", StringComparison.OrdinalIgnoreCase) && !string.IsNullOrWhiteSpace(dl))
                            {
                                urls.Add(dl);
                            }
                        }
                    }
                    urls.Add($"https://github.com/gyl-coding/MinusOne/releases/download/v{verText}/MinusOne-Setup-v{verText}-win-x64.exe");
                    return new RepoCandidate("GitHub", ver, verText, urls);
                }
            }
        }
        catch { }

        // 2. 兜底通过 GitHub releases/latest 302 重定向解析最新 tag（免 API 配额限制）
        try
        {
            using var req = new HttpRequestMessage(HttpMethod.Head, GitHubLatestWebUrl);
            using var resp = await NoRedirectHttp.SendAsync(req);
            var loc = resp.Headers.Location?.ToString() ?? "";
            var m = Regex.Match(loc, @"/releases/tag/v?(?<v>\d+\.\d+\.\d+)");
            if (m.Success && TryParseVersion(m.Groups["v"].Value, out var ver, out var verText))
            {
                return new RepoCandidate("GitHub", ver, verText, new List<string>
                {
                    $"https://github.com/gyl-coding/MinusOne/releases/download/v{verText}/MinusOne-Setup-v{verText}-win-x64.exe"
                });
            }
        }
        catch { }

        return null;
    }

    private static bool TryParseVersion(string? raw, out Version version, out string normalized)
    {
        version = new Version(0, 0, 0);
        normalized = string.Empty;
        if (string.IsNullOrWhiteSpace(raw)) return false;

        var m = Regex.Match(raw.Trim(), @"(?<maj>\d+)\.(?<min>\d+)(?:\.(?<pat>\d+))?");
        if (!m.Success) return false;

        int maj = int.Parse(m.Groups["maj"].Value);
        int min = int.Parse(m.Groups["min"].Value);
        int pat = m.Groups["pat"].Success ? int.Parse(m.Groups["pat"].Value) : 0;
        version = new Version(maj, min, pat);
        normalized = $"{maj}.{min}.{pat}";
        return true;
    }

    private static bool IsValidPeExecutable(string path)
    {
        try
        {
            var fi = new FileInfo(path);
            if (!fi.Exists || fi.Length < 512 * 1024) return false;
            using var fs = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.Read);
            int b0 = fs.ReadByte();
            int b1 = fs.ReadByte();
            return b0 == 0x4D && b1 == 0x5A; // "MZ"
        }
        catch
        {
            return false;
        }
    }

    private void CleanupOldInstallers(string keepFilePath)
    {
        try
        {
            if (!Directory.Exists(_updatesDir)) return;
            foreach (var f in Directory.EnumerateFiles(_updatesDir, "MinusOne-Setup-*.exe*"))
            {
                if (!string.Equals(Path.GetFullPath(f), Path.GetFullPath(keepFilePath), StringComparison.OrdinalIgnoreCase))
                {
                    try { File.Delete(f); } catch { }
                }
            }
        }
        catch { }
    }

    private void UpdateSnapshot(UpdateStateSnapshot next)
    {
        _snapshot = next;
        StateChanged?.Invoke(next);
    }

    private static bool DetectIsStorePackage()
    {
        try
        {
            var name = global::Windows.ApplicationModel.Package.Current.Id.Name;
            return !string.IsNullOrWhiteSpace(name);
        }
        catch
        {
            return false;
        }
    }

    private static HttpClient CreateClient(TimeSpan timeout, bool allowAutoRedirect)
    {
        var handler = new HttpClientHandler
        {
            AllowAutoRedirect = allowAutoRedirect
        };
        var client = new HttpClient(handler)
        {
            Timeout = timeout
        };
        client.DefaultRequestHeaders.UserAgent.ParseAdd("MinusOne-Updater/0.2");
        return client;
    }

    private sealed record RepoCandidate(
        string RepoName,
        Version Version,
        string VersionText,
        List<string> ExeUrls);
}
