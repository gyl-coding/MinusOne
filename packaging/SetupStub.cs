using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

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

            string defaultDir = InstallerCore.DetectExistingInstallDir();
            if (string.IsNullOrEmpty(defaultDir))
            {
                defaultDir = Directory.Exists(@"D:\")
                    ? @"D:\Apps\MinusOne"
                    : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\MinusOne");
            }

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
                    bool isUpgrade = File.Exists(Path.Combine(targetDir, "MinusOne.exe"));
                    string desktopLnk = Path.Combine(
                        Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
                        "MinusOne 灵动负一屏.lnk");
                    bool createDesktop = !isUpgrade || File.Exists(desktopLnk);
                    InstallerCore.Install(targetDir, createDesktop, true, null, null);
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
        private const string WebView2BootstrapperUrl = "https://go.microsoft.com/fwlink/p/?LinkId=2124703";
        private const string WebView2ClientGuid = "{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}";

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
                return attr != null ? string.Format("{0}.{1}.{2}", attr.Major, attr.Minor, attr.Build) : "0.3.0";
            }
        }

        public static string DetectExistingInstallDir()
        {
            try
            {
                string[] lnkCandidates = new[]
                {
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "MinusOne 灵动负一屏.lnk"),
                    Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.StartMenu), @"Programs\MinusOne 灵动负一屏.lnk")
                };
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType != null)
                {
                    dynamic shell = Activator.CreateInstance(shellType);
                    foreach (string lnk in lnkCandidates)
                    {
                        if (!File.Exists(lnk)) continue;
                        try
                        {
                            dynamic sc = shell.CreateShortcut(lnk);
                            string target = sc.TargetPath as string;
                            if (!string.IsNullOrEmpty(target))
                            {
                                string dir = Path.GetDirectoryName(target);
                                if (!string.IsNullOrEmpty(dir) && Directory.Exists(dir))
                                    return dir;
                            }
                        }
                        catch { }
                    }
                }
            }
            catch { }

            try
            {
                using (var runKey = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run"))
                {
                    if (runKey != null)
                    {
                        string raw = runKey.GetValue("MinusOne") as string;
                        if (!string.IsNullOrEmpty(raw))
                        {
                            raw = raw.Trim();
                            string exe = null;
                            if (raw.StartsWith("\""))
                            {
                                int endQuote = raw.IndexOf('"', 1);
                                if (endQuote > 1) exe = raw.Substring(1, endQuote - 1);
                            }
                            else
                            {
                                int sp = raw.IndexOf(' ');
                                exe = sp > 0 ? raw.Substring(0, sp) : raw;
                            }
                            if (!string.IsNullOrEmpty(exe) &&
                                exe.IndexOf(@"\dist\MinusOne\", StringComparison.OrdinalIgnoreCase) < 0)
                            {
                                string dir = Path.GetDirectoryName(exe);
                                if (!string.IsNullOrEmpty(dir) && Directory.Exists(dir))
                                    return dir;
                            }
                        }
                    }
                }
            }
            catch { }

            string[] knownDirs = new[]
            {
                @"D:\MinusOne",
                @"D:\Apps\MinusOne",
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\MinusOne")
            };
            foreach (string candidate in knownDirs)
            {
                try
                {
                    if (File.Exists(Path.Combine(candidate, "MinusOne.exe")))
                        return candidate;
                }
                catch { }
            }

            return null;
        }

        public static bool HasWebView2Runtime()
        {
            string[] regPaths = new[]
            {
                @"SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\" + WebView2ClientGuid,
                @"SOFTWARE\Microsoft\EdgeUpdate\Clients\" + WebView2ClientGuid
            };

            foreach (string path in regPaths)
            {
                try
                {
                    using (var key = Registry.LocalMachine.OpenSubKey(path))
                    {
                        if (IsValidWebView2Pv(key)) return true;
                    }
                }
                catch { }
                try
                {
                    using (var key = Registry.CurrentUser.OpenSubKey(path))
                    {
                        if (IsValidWebView2Pv(key)) return true;
                    }
                }
                catch { }
            }
            return false;
        }

        private static bool IsValidWebView2Pv(RegistryKey key)
        {
            if (key == null) return false;
            object pvObj = key.GetValue("pv");
            string pv = pvObj != null ? pvObj.ToString().Trim() : "";
            return !string.IsNullOrEmpty(pv) && pv != "0.0.0.0";
        }

        public static void EnsureWebView2IfMissing(Action<string> reportStatus, Action<int> reportProgress)
        {
            if (HasWebView2Runtime()) return;

            string tempExe = Path.Combine(Path.GetTempPath(), "MicrosoftEdgeWebview2Setup.exe");
            try
            {
                if (reportStatus != null) reportStatus("正在补充系统 WebView2 组件（约 1.7 MB）...");
                if (reportProgress != null) reportProgress(-1);

                var req = (HttpWebRequest)WebRequest.Create(WebView2BootstrapperUrl);
                req.Method = "GET";
                req.AllowAutoRedirect = true;
                req.UserAgent = "MinusOneSetup/0.3";
                req.Timeout = 20000;

                using (var resp = (HttpWebResponse)req.GetResponse())
                using (var src = resp.GetResponseStream())
                using (var dst = new FileStream(tempExe, FileMode.Create, FileAccess.Write, FileShare.None))
                {
                    src.CopyTo(dst);
                }

                var p = Process.Start(new ProcessStartInfo
                {
                    FileName = tempExe,
                    Arguments = "/silent /install",
                    UseShellExecute = false,
                    CreateNoWindow = true
                });
                if (p != null) p.WaitForExit(120000);
            }
            catch (Exception ex)
            {
                LogSetupError(null, "自动安装 WebView2 Runtime 失败", ex);
            }
            finally
            {
                try { if (File.Exists(tempExe)) File.Delete(tempExe); } catch { }
            }
        }

        private static void CleanLegacyDotNetArtifacts(string installDir)
        {
            if (!Directory.Exists(installDir)) return;
            try
            {
                // 清理旧版 .NET 8 残留的根目录 DLL / runtimeconfig / deps.json 与旧外置 WebUI 目录，完整保留 Data\ 与 Plugins\
                string[] patterns = new[] { "*.dll", "*.deps.json", "*.runtimeconfig.json", "*.pdb" };
                foreach (string pat in patterns)
                {
                    foreach (string f in Directory.GetFiles(installDir, pat, SearchOption.TopDirectoryOnly))
                    {
                        try { File.Delete(f); } catch { }
                    }
                }
                string legacyWebUi = Path.Combine(installDir, "WebUI");
                if (Directory.Exists(legacyWebUi))
                {
                    try { Directory.Delete(legacyWebUi, true); } catch { }
                }
            }
            catch { }
        }

        public static void Install(
            string installDir,
            bool createDesktopShortcut,
            bool launchNow,
            Action<string> reportStatus,
            Action<int> reportProgress)
        {
            if (!HasWebView2Runtime())
            {
                EnsureWebView2IfMissing(reportStatus, reportProgress);
            }

            if (reportProgress != null) reportProgress(10);
            if (reportStatus != null) reportStatus("正在停止运行中的旧版进程...");
            foreach (var p in Process.GetProcessesByName("MinusOne"))
            {
                try
                {
                    // 不影响其他安装目录的便携版或测试版。
                    if (!string.Equals(p.MainModule.FileName, Path.GetFullPath(Path.Combine(installDir, "MinusOne.exe")), StringComparison.OrdinalIgnoreCase))
                        continue;
                    if (!p.WaitForExit(2500))
                    {
                        p.Kill();
                        p.WaitForExit(3000);
                    }
                }
                catch { }
            }
            System.Threading.Thread.Sleep(450);

            Directory.CreateDirectory(installDir);
            CleanLegacyDotNetArtifacts(installDir);

            if (reportProgress != null) reportProgress(22);
            if (reportStatus != null) reportStatus("正在释放原生程序与组件插件...");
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
                                if (attempt >= 15) throw;
                                System.Threading.Thread.Sleep(350);
                            }
                            catch (UnauthorizedAccessException)
                            {
                                if (attempt >= 15) throw;
                                System.Threading.Thread.Sleep(350);
                            }
                        }

                        if (reportProgress != null)
                        {
                            int pct = 22 + (int)((doneEntries * 66L) / totalEntries);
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
                try
                {
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = exePath,
                        WorkingDirectory = installDir,
                        UseShellExecute = true
                    });
                }
                catch
                {
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = exePath,
                        WorkingDirectory = installDir,
                        UseShellExecute = false
                    });
                }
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

            bool hasWv2 = InstallerCore.HasWebView2Runtime();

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
                Text = "轻量级毛玻璃桌面小组件负一屏 · 原生 Tauri 架构 · 免运行库下载 · 免管理员权限",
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
            UpdateEnvBanner(hasWv2);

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
                Text = "点击「立即安装」即可一键完成部署（升级安装自动保留原有配置与激活状态）。",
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

        private void UpdateEnvBanner(bool hasWv2)
        {
            if (hasWv2)
            {
                _envPanel.BackColor = Color.FromArgb(236, 253, 245);
                _lblEnv.ForeColor = Color.FromArgb(21, 128, 61);
                _lblEnv.Text = "✓ 运行环境就绪：原生 Rust 架构，免安装 .NET 运行库，可直接秒级安装";
            }
            else
            {
                _envPanel.BackColor = Color.FromArgb(255, 247, 237);
                _lblEnv.ForeColor = Color.FromArgb(180, 83, 9);
                _lblEnv.Text = "● 运行环境检测：系统缺少 WebView2 组件，安装时将自动补充（约 1.7 MB）";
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
                InstallerCore.LogSetupError(dir, "图形向导安装失败", ex);
                SetProgress(0);
                _lblStatus.Text = "安装未完成，请重试。";
                MessageBox.Show(this, ex.Message, "MinusOne 安装提示", MessageBoxButtons.OK, MessageBoxIcon.Warning);
                _btnInstall.Enabled = true;
                _btnBrowse.Enabled = true;
                _dirBox.ReadOnly = false;
                _chkDesktop.Enabled = true;
                _chkLaunch.Enabled = true;
            }
        }
    }
}
