using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("MinusOne 灵动负一屏 安装程序")]
[assembly: AssemblyProduct("MinusOne")]
[assembly: AssemblyCompany("MinusOne Studio")]

namespace MinusOneSetup
{
    internal static class Program
    {
        [DllImport("user32.dll")]
        private static extern bool SetProcessDPIAware();

        [STAThread]
        private static int Main(string[] args)
        {
            try { SetProcessDPIAware(); } catch { }
            try
            {
                ServicePointManager.SecurityProtocol =
                    SecurityProtocolType.Tls12 | (SecurityProtocolType)12288;
            }
            catch
            {
                ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            }

            string defaultDir = Directory.Exists(@"D:\")
                ? @"D:\Apps\MinusOne"
                : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\MinusOne");

            bool silent = false;
            string previewPng = null;
            string targetDir = defaultDir;
            foreach (string a in args)
            {
                if (string.Equals(a, "--silent", StringComparison.OrdinalIgnoreCase) ||
                    string.Equals(a, "/S", StringComparison.OrdinalIgnoreCase))
                {
                    silent = true;
                }
                else if (a.StartsWith("--dir=", StringComparison.OrdinalIgnoreCase))
                {
                    targetDir = a.Substring(6).Trim('"');
                }
                else if (a.StartsWith("--preview-ui=", StringComparison.OrdinalIgnoreCase))
                {
                    previewPng = a.Substring(13).Trim('"');
                }
            }

            if (!string.IsNullOrEmpty(previewPng))
            {
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                using (var form = new SetupForm(defaultDir))
                {
                    form.ShowInTaskbar = false;
                    form.StartPosition = FormStartPosition.Manual;
                    form.Location = new Point(-4000, -4000);
                    form.Show();
                    form.Refresh();
                    using (var bmp = new Bitmap(form.Width, form.Height))
                    {
                        form.DrawToBitmap(bmp, new Rectangle(0, 0, form.Width, form.Height));
                        string dir = Path.GetDirectoryName(previewPng);
                        if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
                        bmp.Save(previewPng, ImageFormat.Png);
                    }
                    form.Close();
                }
                return 0;
            }

            if (silent)
            {
                try
                {
                    InstallerCore.Install(targetDir, true, true, null, null);
                    return 0;
                }
                catch (Exception ex)
                {
                    InstallerCore.LogSetupError(targetDir, "静默安装失败", ex);
                    return 1;
                }
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            Application.Run(new SetupForm(defaultDir));
            return 0;
        }
    }

    internal static class InstallerCore
    {
        private const string GiteeRuntimeBaseUrl = "https://gitee.com/gyl_coding/minus-one/raw/runtime/";
        private const string MicrosoftRuntimeUrl = "https://aka.ms/dotnet/8.0/windowsdesktop-runtime-win-x64.exe";
        private const long MinValidRuntimeBytes = 20L * 1024L * 1024L;

        public static void LogSetupError(string targetDir, string context, Exception ex)
        {
            try
            {
                string logPath = null;
                if (!string.IsNullOrEmpty(targetDir))
                {
                    try
                    {
                        Directory.CreateDirectory(targetDir);
                        logPath = Path.Combine(targetDir, "MinusOne.log");
                    }
                    catch { }
                }
                if (string.IsNullOrEmpty(logPath))
                {
                    string fallbackDir = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                        "MinusOne");
                    Directory.CreateDirectory(fallbackDir);
                    logPath = Path.Combine(fallbackDir, "MinusOne.log");
                }

                string line = string.Format(
                    "{0} ERROR [Setup {1}] {2} | {3}: {4}{5}{6}{7}",
                    DateTime.Now.ToString("MM-dd HH:mm:ss.fff"),
                    AppVersion,
                    context,
                    ex != null ? ex.GetType().Name : "Error",
                    ex != null ? ex.Message : "Unknown",
                    Environment.NewLine,
                    ex != null && !string.IsNullOrEmpty(ex.StackTrace) ? ex.StackTrace : string.Empty,
                    Environment.NewLine);
                File.AppendAllText(logPath, line, Encoding.UTF8);
            }
            catch { }
        }

        public static string AppVersion
        {
            get
            {
                var attr = Assembly.GetExecutingAssembly().GetName().Version;
                return attr != null ? string.Format("{0}.{1}.{2}", attr.Major, attr.Minor, attr.Build) : "0.2.0";
            }
        }

        private static bool? _isSelfContainedPayload;

        public static bool IsSelfContainedPayload()
        {
            if (_isSelfContainedPayload.HasValue) return _isSelfContainedPayload.Value;
            bool bundled = false;
            try
            {
                using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("MinusOnePayload.zip"))
                {
                    if (s != null)
                    {
                        using (var zip = new ZipArchive(s, ZipArchiveMode.Read))
                        {
                            foreach (var entry in zip.Entries)
                            {
                                if (entry.FullName.EndsWith("coreclr.dll", StringComparison.OrdinalIgnoreCase) ||
                                    entry.FullName.EndsWith("hostfxr.dll", StringComparison.OrdinalIgnoreCase))
                                {
                                    bundled = true;
                                    break;
                                }
                            }
                        }
                    }
                }
            }
            catch { }
            _isSelfContainedPayload = bundled;
            return bundled;
        }

        public static bool HasDotNet8DesktopRuntime()
        {
            if (IsSelfContainedPayload()) return true;
            string programW6432 = Environment.GetEnvironmentVariable("ProgramW6432");
            string dotnetRoot = Environment.GetEnvironmentVariable("DOTNET_ROOT");
            string[] roots = new[]
            {
                !string.IsNullOrEmpty(programW6432) ? Path.Combine(programW6432, @"dotnet\shared\Microsoft.WindowsDesktop.App") : null,
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"dotnet\shared\Microsoft.WindowsDesktop.App"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Microsoft\dotnet\shared\Microsoft.WindowsDesktop.App"),
                !string.IsNullOrEmpty(dotnetRoot) ? Path.Combine(dotnetRoot, @"shared\Microsoft.WindowsDesktop.App") : null
            };
            foreach (string root in roots)
            {
                if (string.IsNullOrEmpty(root) || !Directory.Exists(root)) continue;
                try
                {
                    foreach (string sub in Directory.GetDirectories(root, "8.*"))
                    {
                        if (Directory.GetFiles(sub, "*.dll").Length > 0)
                            return true;
                    }
                }
                catch { }
            }
            return false;
        }

        private static bool IsValidPeInstaller(string path)
        {
            try
            {
                var fi = new FileInfo(path);
                if (!fi.Exists || fi.Length < MinValidRuntimeBytes) return false;
                using (var fs = File.OpenRead(path))
                {
                    int b0 = fs.ReadByte();
                    int b1 = fs.ReadByte();
                    return b0 == 0x4D && b1 == 0x5A; // "MZ"
                }
            }
            catch
            {
                return false;
            }
        }

        private static string ComputeSha256Hex(string path)
        {
            using (var sha = SHA256.Create())
            using (var fs = File.OpenRead(path))
            {
                byte[] hash = sha.ComputeHash(fs);
                var sb = new StringBuilder(hash.Length * 2);
                for (int i = 0; i < hash.Length; i++)
                    sb.Append(hash[i].ToString("X2"));
                return sb.ToString();
            }
        }

        private static HttpWebRequest CreateHttpRequest(string url)
        {
            var req = (HttpWebRequest)WebRequest.Create(url);
            req.Method = "GET";
            req.AllowAutoRedirect = true;
            req.MaximumAutomaticRedirections = 10;
            req.UserAgent = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) MinusOneSetup/1.0";
            req.Timeout = 20000;
            req.ReadWriteTimeout = 30000;
            return req;
        }

        public static void EnsureDotNet8DesktopRuntime(Action<string> reportStatus, Action<int> reportProgress)
        {
            if (HasDotNet8DesktopRuntime()) return;

            string tempExe = Path.Combine(Path.GetTempPath(), "windowsdesktop-runtime-8-win-x64.exe");
            if (!IsValidPeInstaller(tempExe))
            {
                Exception lastError = null;
                bool downloaded = false;

                try
                {
                    DownloadChunkedFromGitee(tempExe, reportStatus, reportProgress);
                    downloaded = true;
                }
                catch (Exception ex)
                {
                    lastError = ex;
                    LogSetupError(null, "从 Gitee 下载 .NET 8 桌面运行库失败", ex);
                }

                if (!downloaded)
                {
                    try
                    {
                        DownloadFileWithProgress(MicrosoftRuntimeUrl, tempExe, "微软官方备用", reportStatus, reportProgress);
                        downloaded = true;
                    }
                    catch (Exception ex)
                    {
                        lastError = ex;
                        LogSetupError(null, "从微软官方备用源下载 .NET 8 桌面运行库失败", ex);
                    }
                }

                if (!downloaded)
                {
                    string reason = lastError != null ? lastError.Message : "网络连接失败";
                    throw new InvalidOperationException(
                        "自动下载 .NET 8 桌面运行库失败：" + reason +
                        "\n\n请检查网络连接后重试，或手动访问 https://dotnet.microsoft.com/zh-cn/download/dotnet/8.0 安装 .NET Desktop Runtime 8.0 (x64)。");
                }
            }

            if (reportStatus != null) reportStatus("正在安装 .NET 8 桌面运行库（如弹出权限确认请点击“是”）...");
            if (reportProgress != null) reportProgress(-1);

            int exitCode = -1;
            try
            {
                var p = Process.Start(new ProcessStartInfo
                {
                    FileName = tempExe,
                    Arguments = "/install /quiet /norestart",
                    UseShellExecute = true,
                    Verb = "runas"
                });
                if (p != null)
                {
                    p.WaitForExit();
                    exitCode = p.ExitCode;
                }
            }
            catch (System.ComponentModel.Win32Exception w32)
            {
                if (w32.NativeErrorCode == 1223)
                {
                    throw new InvalidOperationException(
                        "已取消 .NET 8 桌面运行库安装权限授权。\n请重新点击「立即安装」并在弹出的权限提示中点击“是”。");
                }
                throw new InvalidOperationException("启动 .NET 8 桌面运行库安装程序失败：" + w32.Message);
            }

            if (!HasDotNet8DesktopRuntime())
            {
                throw new InvalidOperationException(
                    string.Format(".NET 8 桌面运行库未完成安装（退出码：{0}）。\n请重新点击「立即安装」重试。", exitCode));
            }

            try { File.Delete(tempExe); } catch { }
        }

        private static void DownloadChunkedFromGitee(
            string destPath,
            Action<string> reportStatus,
            Action<int> reportProgress)
        {
            const string sourceLabel = "Gitee 国内加速";
            string partPath = destPath + ".part";
            try { if (File.Exists(partPath)) File.Delete(partPath); } catch { }

            if (reportStatus != null) reportStatus("正在连接 " + sourceLabel + " 获取运行库信息...");
            if (reportProgress != null) reportProgress(0);

            int parts = 0;
            long totalBytes = 0;
            string expectedSha256 = null;

            using (var resp = (HttpWebResponse)CreateHttpRequest(GiteeRuntimeBaseUrl + "manifest.txt").GetResponse())
            using (var reader = new StreamReader(resp.GetResponseStream(), Encoding.UTF8))
            {
                string line;
                while ((line = reader.ReadLine()) != null)
                {
                    int eq = line.IndexOf('=');
                    if (eq <= 0) continue;
                    string key = line.Substring(0, eq).Trim();
                    string val = line.Substring(eq + 1).Trim();
                    if (string.Equals(key, "parts", StringComparison.OrdinalIgnoreCase))
                        int.TryParse(val, out parts);
                    else if (string.Equals(key, "total_bytes", StringComparison.OrdinalIgnoreCase))
                        long.TryParse(val, out totalBytes);
                    else if (string.Equals(key, "sha256", StringComparison.OrdinalIgnoreCase))
                        expectedSha256 = val;
                }
            }

            if (parts <= 0 || parts > 50)
                throw new InvalidOperationException("Gitee 运行库清单无效");

            var sw = Stopwatch.StartNew();
            long lastUiMs = -1000;
            long received = 0;
            byte[] buf = new byte[65536];

            using (var dst = new FileStream(partPath, FileMode.Create, FileAccess.Write, FileShare.None, 65536))
            {
                for (int i = 1; i <= parts; i++)
                {
                    string chunkUrl = string.Format("{0}dotnet8-win-x64.part{1:D2}", GiteeRuntimeBaseUrl, i);
                    using (var resp = (HttpWebResponse)CreateHttpRequest(chunkUrl).GetResponse())
                    {
                        if (resp.StatusCode != HttpStatusCode.OK)
                            throw new WebException("HTTP " + (int)resp.StatusCode);

                        using (var src = resp.GetResponseStream())
                        {
                            bool checkedHeader = (i != 1);
                            int read;
                            while ((read = src.Read(buf, 0, buf.Length)) > 0)
                            {
                                if (!checkedHeader)
                                {
                                    checkedHeader = true;
                                    if (read < 2 || buf[0] != 0x4D || buf[1] != 0x5A)
                                        throw new InvalidOperationException(sourceLabel + " 返回了非安装包内容");
                                }

                                dst.Write(buf, 0, read);
                                received += read;

                                long nowMs = sw.ElapsedMilliseconds;
                                if (nowMs - lastUiMs >= 120)
                                {
                                    lastUiMs = nowMs;
                                    double speedKb = sw.Elapsed.TotalSeconds > 0.1
                                        ? (received / 1024.0) / sw.Elapsed.TotalSeconds
                                        : 0;
                                    string speedText = speedKb >= 1024.0
                                        ? string.Format("{0:F1} MB/s", speedKb / 1024.0)
                                        : string.Format("{0:F0} KB/s", speedKb);

                                    if (totalBytes > 0)
                                    {
                                        int pct = (int)Math.Min(100, Math.Max(0, (received * 100L) / totalBytes));
                                        if (reportProgress != null) reportProgress(pct);
                                        if (reportStatus != null)
                                        {
                                            reportStatus(string.Format(
                                                "正在下载 .NET 8 运行库（{0}）{1}% · {2:F1}/{3:F1} MB · {4}",
                                                sourceLabel, pct, received / 1048576.0, totalBytes / 1048576.0, speedText));
                                        }
                                    }
                                    else
                                    {
                                        int pct = (int)Math.Min(99, (i * 100) / parts);
                                        if (reportProgress != null) reportProgress(pct);
                                        if (reportStatus != null)
                                        {
                                            reportStatus(string.Format(
                                                "正在下载 .NET 8 运行库（{0}）{1}/{2} · {3:F1} MB · {4}",
                                                sourceLabel, i, parts, received / 1048576.0, speedText));
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            if (reportStatus != null) reportStatus("正在校验 .NET 8 桌面运行库完整性...");
            if (!IsValidPeInstaller(partPath))
            {
                try { File.Delete(partPath); } catch { }
                throw new InvalidOperationException(sourceLabel + " 下载的文件不完整");
            }

            if (!string.IsNullOrEmpty(expectedSha256))
            {
                string actualSha = ComputeSha256Hex(partPath);
                if (!string.Equals(actualSha, expectedSha256, StringComparison.OrdinalIgnoreCase))
                {
                    try { File.Delete(partPath); } catch { }
                    throw new InvalidOperationException("下载的运行库校验失败");
                }
            }

            if (File.Exists(destPath)) File.Delete(destPath);
            File.Move(partPath, destPath);
            if (reportProgress != null) reportProgress(100);
        }

        private static void DownloadFileWithProgress(
            string url,
            string destPath,
            string sourceLabel,
            Action<string> reportStatus,
            Action<int> reportProgress)
        {
            string partPath = destPath + ".part";
            try { if (File.Exists(partPath)) File.Delete(partPath); } catch { }

            if (reportStatus != null) reportStatus("正在连接 " + sourceLabel + " 下载 .NET 8 桌面运行库...");
            if (reportProgress != null) reportProgress(0);

            var req = CreateHttpRequest(url);

            using (var resp = (HttpWebResponse)req.GetResponse())
            {
                if (resp.StatusCode != HttpStatusCode.OK)
                    throw new WebException("HTTP " + (int)resp.StatusCode);

                long totalBytes = resp.ContentLength;
                using (var src = resp.GetResponseStream())
                using (var dst = new FileStream(partPath, FileMode.Create, FileAccess.Write, FileShare.None, 65536))
                {
                    byte[] buf = new byte[65536];
                    long received = 0;
                    bool checkedHeader = false;
                    var sw = Stopwatch.StartNew();
                    long lastUiMs = -1000;

                    int read;
                    while ((read = src.Read(buf, 0, buf.Length)) > 0)
                    {
                        if (!checkedHeader)
                        {
                            checkedHeader = true;
                            if (read < 2 || buf[0] != 0x4D || buf[1] != 0x5A)
                                throw new InvalidOperationException(sourceLabel + " 返回了非安装包内容");
                        }

                        dst.Write(buf, 0, read);
                        received += read;

                        long nowMs = sw.ElapsedMilliseconds;
                        if (nowMs - lastUiMs >= 120)
                        {
                            lastUiMs = nowMs;
                            double speedKb = sw.Elapsed.TotalSeconds > 0.1
                                ? (received / 1024.0) / sw.Elapsed.TotalSeconds
                                : 0;
                            string speedText = speedKb >= 1024.0
                                ? string.Format("{0:F1} MB/s", speedKb / 1024.0)
                                : string.Format("{0:F0} KB/s", speedKb);

                            if (totalBytes > 0)
                            {
                                int pct = (int)Math.Min(100, Math.Max(0, (received * 100L) / totalBytes));
                                if (reportProgress != null) reportProgress(pct);
                                if (reportStatus != null)
                                {
                                    reportStatus(string.Format(
                                        "正在下载 .NET 8 运行库（{0}）{1}% · {2:F1}/{3:F1} MB · {4}",
                                        sourceLabel, pct, received / 1048576.0, totalBytes / 1048576.0, speedText));
                                }
                            }
                            else
                            {
                                if (reportProgress != null) reportProgress(-1);
                                if (reportStatus != null)
                                {
                                    reportStatus(string.Format(
                                        "正在下载 .NET 8 运行库（{0}）已下载 {1:F1} MB · {2}",
                                        sourceLabel, received / 1048576.0, speedText));
                                }
                            }
                        }
                    }
                }
            }

            if (!IsValidPeInstaller(partPath))
            {
                try { File.Delete(partPath); } catch { }
                throw new InvalidOperationException(sourceLabel + " 下载的文件不完整");
            }

            if (File.Exists(destPath)) File.Delete(destPath);
            File.Move(partPath, destPath);
            if (reportProgress != null) reportProgress(100);
        }

        public static void Install(
            string installDir,
            bool createDesktopShortcut,
            bool launchNow,
            Action<string> reportStatus,
            Action<int> reportProgress)
        {
            if (!HasDotNet8DesktopRuntime())
            {
                EnsureDotNet8DesktopRuntime(reportStatus, reportProgress);
            }

            if (reportProgress != null) reportProgress(10);
            if (reportStatus != null) reportStatus("正在停止运行中的旧版进程...");
            foreach (var p in Process.GetProcessesByName("MinusOne"))
            {
                try
                {
                    if (!p.WaitForExit(1200))
                    {
                        p.Kill();
                        p.WaitForExit(3000);
                    }
                }
                catch { }
            }
            System.Threading.Thread.Sleep(450);

            Directory.CreateDirectory(installDir);

            if (reportProgress != null) reportProgress(20);
            if (reportStatus != null) reportStatus("正在释放程序与组件插件...");
            using (Stream payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("Payload.zip"))
            {
                if (payload == null)
                    throw new InvalidOperationException("安装包内嵌资源缺失（Payload.zip）。");

                using (var archive = new ZipArchive(payload, ZipArchiveMode.Read))
                {
                    int totalEntries = Math.Max(1, archive.Entries.Count);
                    int doneEntries = 0;
                    foreach (var entry in archive.Entries)
                    {
                        doneEntries++;
                        string fullPath = Path.GetFullPath(Path.Combine(installDir, entry.FullName));
                        string rootFull = Path.GetFullPath(installDir.TrimEnd('\\') + "\\");
                        if (!fullPath.StartsWith(rootFull, StringComparison.OrdinalIgnoreCase))
                            continue;

                        if (string.IsNullOrEmpty(entry.Name))
                        {
                            Directory.CreateDirectory(fullPath);
                            continue;
                        }

                        string parent = Path.GetDirectoryName(fullPath);
                        if (!string.IsNullOrEmpty(parent))
                            Directory.CreateDirectory(parent);

                        for (int attempt = 1; ; attempt++)
                        {
                            try
                            {
                                entry.ExtractToFile(fullPath, true);
                                break;
                            }
                            catch (IOException)
                            {
                                if (attempt >= 8) throw;
                                System.Threading.Thread.Sleep(350);
                            }
                            catch (UnauthorizedAccessException)
                            {
                                if (attempt >= 8) throw;
                                System.Threading.Thread.Sleep(350);
                            }
                        }

                        if (reportProgress != null)
                        {
                            int pct = 20 + (int)((doneEntries * 68L) / totalEntries);
                            reportProgress(Math.Min(88, pct));
                        }
                    }
                }
            }

            string exePath = Path.Combine(installDir, "MinusOne.exe");

            if (reportProgress != null) reportProgress(92);
            if (reportStatus != null) reportStatus("正在创建快捷方式...");
            string startMenuDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.StartMenu), "Programs");
            Directory.CreateDirectory(startMenuDir);
            CreateShortcut(Path.Combine(startMenuDir, "MinusOne 灵动负一屏.lnk"), exePath, installDir);

            if (createDesktopShortcut)
            {
                string desktopDir = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                CreateShortcut(Path.Combine(desktopDir, "MinusOne 灵动负一屏.lnk"), exePath, installDir);
            }

            if (reportProgress != null) reportProgress(100);
            if (launchNow && File.Exists(exePath))
            {
                if (reportStatus != null) reportStatus("正在启动 MinusOne...");
                Process.Start(new ProcessStartInfo
                {
                    FileName = exePath,
                    WorkingDirectory = installDir,
                    UseShellExecute = true
                });
            }
        }

        private static void CreateShortcut(string lnkPath, string targetExe, string workDir)
        {
            try
            {
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null) return;
                dynamic shell = Activator.CreateInstance(shellType);
                dynamic sc = shell.CreateShortcut(lnkPath);
                sc.TargetPath = targetExe;
                sc.WorkingDirectory = workDir;
                sc.IconLocation = targetExe + ",0";
                sc.Description = "MinusOne 灵动负一屏";
                sc.Save();
            }
            catch { }
        }
    }

    internal sealed class SetupForm : Form
    {
        private readonly float _dpiScale;
        private readonly Panel _envPanel;
        private readonly Label _lblEnv;
        private readonly TextBox _dirBox;
        private readonly CheckBox _chkDesktop;
        private readonly CheckBox _chkLaunch;
        private readonly ProgressBar _progressBar;
        private readonly Button _btnInstall;
        private readonly Button _btnBrowse;
        private readonly Label _lblStatus;
        private bool _hasDotNet8;

        private int S(int px96)
        {
            return (int)Math.Round(px96 * _dpiScale);
        }

        public SetupForm(string defaultDir)
        {
            using (Graphics g = CreateGraphics())
            {
                _dpiScale = Math.Max(1.0f, g.DpiX / 96.0f);
            }

            _hasDotNet8 = InstallerCore.HasDotNet8DesktopRuntime();

            SuspendLayout();

            AutoScaleMode = AutoScaleMode.None;
            Text = "MinusOne 灵动负一屏 v" + InstallerCore.AppVersion + " 安装向导";
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(247, 248, 251);
            Font = new Font("Microsoft YaHei UI", 9.5F, FontStyle.Regular, GraphicsUnit.Point);

            try
            {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch { }

            int clientW = S(504);
            int padX = S(26);
            int padY = S(22);
            int innerW = clientW - padX * 2;

            var root = new TableLayoutPanel
            {
                ColumnCount = 1,
                RowCount = 8,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                Location = new Point(0, 0),
                Width = clientW,
                MinimumSize = new Size(clientW, 0),
                MaximumSize = new Size(clientW, 0),
                Padding = new Padding(padX, padY, padX, padY),
                BackColor = Color.Transparent
            };
            root.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100F));
            for (int i = 0; i < 8; i++)
            {
                root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
            }

            var lblTitle = new Label
            {
                Text = "MinusOne 灵动负一屏",
                Font = new Font("Microsoft YaHei UI", 15F, FontStyle.Bold, GraphicsUnit.Point),
                ForeColor = Color.FromArgb(24, 26, 32),
                AutoSize = true,
                Margin = new Padding(0, 0, 0, S(6))
            };

            var lblSub = new Label
            {
                Text = "轻量级毛玻璃桌面小组件负一屏 · 免管理员权限 · 配置与数据保存在安装目录",
                Font = new Font("Microsoft YaHei UI", 8.8F, FontStyle.Regular, GraphicsUnit.Point),
                ForeColor = Color.FromArgb(104, 110, 124),
                AutoSize = true,
                MaximumSize = new Size(innerW, 0),
                Margin = new Padding(0, 0, 0, S(14))
            };

            _envPanel = new Panel
            {
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                Width = innerW,
                MinimumSize = new Size(innerW, S(34)),
                MaximumSize = new Size(innerW, 0),
                Padding = new Padding(S(11), S(8), S(11), S(8)),
                Margin = new Padding(0, 0, 0, S(14))
            };

            _lblEnv = new Label
            {
                Font = new Font("Microsoft YaHei UI", 8.8F, FontStyle.Regular, GraphicsUnit.Point),
                AutoSize = true,
                MaximumSize = new Size(innerW - S(22), 0),
                Location = new Point(S(11), S(8))
            };
            _envPanel.Controls.Add(_lblEnv);
            UpdateEnvBanner(_hasDotNet8);

            var lblDir = new Label
            {
                Text = "安装位置：",
                Font = new Font("Microsoft YaHei UI", 9.5F, FontStyle.Regular, GraphicsUnit.Point),
                ForeColor = Color.FromArgb(42, 45, 54),
                AutoSize = true,
                Margin = new Padding(0, 0, 0, S(6))
            };

            var dirRow = new TableLayoutPanel
            {
                ColumnCount = 2,
                RowCount = 1,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                Width = innerW,
                MinimumSize = new Size(innerW, 0),
                Margin = new Padding(0, 0, 0, S(12))
            };
            dirRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100F));
            dirRow.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            dirRow.RowStyles.Add(new RowStyle(SizeType.AutoSize));

            _dirBox = new TextBox
            {
                Text = defaultDir,
                Dock = DockStyle.Fill,
                Anchor = AnchorStyles.Left | AnchorStyles.Right,
                Margin = new Padding(0, S(2), S(10), S(2))
            };

            int browseH = Math.Max(S(30), _dirBox.PreferredHeight + S(4));
            _btnBrowse = new Button
            {
                Text = "浏览...",
                AutoSize = false,
                Size = new Size(S(82), browseH),
                Margin = new Padding(0),
                FlatStyle = FlatStyle.System,
                Cursor = Cursors.Hand
            };
            _btnBrowse.Click += (_, __) =>
            {
                using (var dlg = new FolderBrowserDialog { SelectedPath = _dirBox.Text, Description = "选择 MinusOne 安装目录" })
                {
                    if (dlg.ShowDialog(this) == DialogResult.OK)
                    {
                        string picked = dlg.SelectedPath;
                        if (!picked.EndsWith("MinusOne", StringComparison.OrdinalIgnoreCase))
                            picked = Path.Combine(picked, "MinusOne");
                        _dirBox.Text = picked;
                    }
                }
            };
            dirRow.Controls.Add(_dirBox, 0, 0);
            dirRow.Controls.Add(_btnBrowse, 1, 0);

            var chkFlow = new FlowLayoutPanel
            {
                FlowDirection = FlowDirection.LeftToRight,
                WrapContents = true,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                Width = innerW,
                MaximumSize = new Size(innerW, 0),
                Margin = new Padding(0, 0, 0, S(12))
            };

            _chkDesktop = new CheckBox
            {
                Text = "创建桌面快捷方式",
                Checked = true,
                AutoSize = true,
                Margin = new Padding(0, 0, S(26), S(4))
            };

            _chkLaunch = new CheckBox
            {
                Text = "安装完成后立即启动",
                Checked = true,
                AutoSize = true,
                Margin = new Padding(0, 0, 0, S(4))
            };
            chkFlow.Controls.Add(_chkDesktop);
            chkFlow.Controls.Add(_chkLaunch);

            _progressBar = new ProgressBar
            {
                Width = innerW,
                Height = S(10),
                Minimum = 0,
                Maximum = 100,
                Value = 0,
                Style = ProgressBarStyle.Continuous,
                Margin = new Padding(0, 0, 0, S(12))
            };

            var footRow = new TableLayoutPanel
            {
                ColumnCount = 2,
                RowCount = 1,
                AutoSize = true,
                AutoSizeMode = AutoSizeMode.GrowAndShrink,
                Width = innerW,
                MinimumSize = new Size(innerW, 0),
                Margin = new Padding(0, S(2), 0, 0)
            };
            footRow.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100F));
            footRow.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            footRow.RowStyles.Add(new RowStyle(SizeType.AutoSize));

            int btnW = S(136);
            int btnH = S(38);

            _lblStatus = new Label
            {
                Text = _hasDotNet8
                    ? "点击「立即安装」即可一键完成部署（升级安装自动保留原有配置）。"
                    : "点击「立即安装」将自动下载运行库并完成部署（升级保留原有配置）。",
                Font = new Font("Microsoft YaHei UI", 8.5F, FontStyle.Regular, GraphicsUnit.Point),
                ForeColor = Color.FromArgb(98, 105, 120),
                AutoSize = true,
                MaximumSize = new Size(innerW - btnW - S(14), 0),
                Anchor = AnchorStyles.Left,
                Margin = new Padding(0, 0, S(12), 0)
            };

            _btnInstall = new Button
            {
                Text = "立即安装",
                Font = new Font("Microsoft YaHei UI", 10F, FontStyle.Bold, GraphicsUnit.Point),
                BackColor = Color.FromArgb(10, 132, 255),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat,
                AutoSize = false,
                Size = new Size(btnW, btnH),
                Anchor = AnchorStyles.Right,
                Margin = new Padding(0),
                Cursor = Cursors.Hand
            };
            _btnInstall.FlatAppearance.BorderSize = 0;
            _btnInstall.Click += async (_, __) => await RunInstallAsync();

            footRow.Controls.Add(_lblStatus, 0, 0);
            footRow.Controls.Add(_btnInstall, 1, 0);

            root.Controls.Add(lblTitle, 0, 0);
            root.Controls.Add(lblSub, 0, 1);
            root.Controls.Add(_envPanel, 0, 2);
            root.Controls.Add(lblDir, 0, 3);
            root.Controls.Add(dirRow, 0, 4);
            root.Controls.Add(chkFlow, 0, 5);
            root.Controls.Add(_progressBar, 0, 6);
            root.Controls.Add(footRow, 0, 7);

            Controls.Add(root);
            ResumeLayout(true);
            PerformLayout();

            ClientSize = new Size(clientW, root.PreferredSize.Height);
        }

        private void UpdateEnvBanner(bool hasDotNet8)
        {
            _hasDotNet8 = hasDotNet8;
            if (hasDotNet8)
            {
                _envPanel.BackColor = Color.FromArgb(236, 253, 245);
                _lblEnv.ForeColor = Color.FromArgb(21, 128, 61);
                _lblEnv.Text = "✓ 运行环境就绪：已检测到 .NET 8 桌面运行库，可直接快速安装";
            }
            else
            {
                _envPanel.BackColor = Color.FromArgb(255, 247, 237);
                _lblEnv.ForeColor = Color.FromArgb(180, 83, 9);
                _lblEnv.Text = "● 运行环境检测：未检测到 .NET 8 桌面运行库，安装时将在本页自动下载（约 56 MB）";
            }
        }

        private void SetProgress(int pct)
        {
            if (pct < 0)
            {
                if (_progressBar.Style != ProgressBarStyle.Marquee)
                {
                    _progressBar.Style = ProgressBarStyle.Marquee;
                    _progressBar.MarqueeAnimationSpeed = 28;
                }
            }
            else
            {
                if (_progressBar.Style != ProgressBarStyle.Continuous)
                {
                    _progressBar.Style = ProgressBarStyle.Continuous;
                    _progressBar.MarqueeAnimationSpeed = 0;
                }
                _progressBar.Value = Math.Max(0, Math.Min(100, pct));
            }
        }

        private async Task RunInstallAsync()
        {
            string dir = _dirBox.Text.Trim();
            if (string.IsNullOrEmpty(dir))
            {
                MessageBox.Show(this, "请选择有效的安装目录。", "提示", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                return;
            }

            _btnInstall.Enabled = false;
            _btnBrowse.Enabled = false;
            _dirBox.ReadOnly = true;
            _chkDesktop.Enabled = false;
            _chkLaunch.Enabled = false;
            bool makeDesk = _chkDesktop.Checked;
            bool launch = _chkLaunch.Checked;

            try
            {
                await Task.Run(() =>
                {
                    if (!InstallerCore.HasDotNet8DesktopRuntime())
                    {
                        InstallerCore.EnsureDotNet8DesktopRuntime(
                            msg => { try { BeginInvoke((Action)(() => _lblStatus.Text = msg)); } catch { } },
                            pct => { try { BeginInvoke((Action)(() => SetProgress(pct))); } catch { } }
                        );
                        try { BeginInvoke((Action)(() => UpdateEnvBanner(true))); } catch { }
                    }

                    InstallerCore.Install(
                        dir,
                        makeDesk,
                        launch,
                        msg => { try { BeginInvoke((Action)(() => _lblStatus.Text = msg)); } catch { } },
                        pct => { try { BeginInvoke((Action)(() => SetProgress(pct))); } catch { } }
                    );
                });
                Close();
            }
            catch (Exception ex)
            {
                InstallerCore.LogSetupError(dir, "图形化安装失败", ex);
                SetProgress(0);
                UpdateEnvBanner(InstallerCore.HasDotNet8DesktopRuntime());
                MessageBox.Show(this, "安装失败：" + ex.Message, "错误", MessageBoxButtons.OK, MessageBoxIcon.Error);
                _btnInstall.Enabled = true;
                _btnBrowse.Enabled = true;
                _dirBox.ReadOnly = false;
                _chkDesktop.Enabled = true;
                _chkLaunch.Enabled = true;
                _lblStatus.Text = "安装未完成，请重试或更换目录。";
            }
        }
    }
}
