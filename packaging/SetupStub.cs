using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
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
            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;

            string defaultDir = Directory.Exists(@"D:\")
                ? @"D:\Apps\MinusOne"
                : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Programs\MinusOne");

            bool silent = false;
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
            }

            if (silent)
            {
                try
                {
                    InstallerCore.Install(targetDir, true, true, null);
                    return 0;
                }
                catch
                {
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
        public static string AppVersion
        {
            get
            {
                var attr = Assembly.GetExecutingAssembly().GetName().Version;
                return attr != null ? string.Format("{0}.{1}.{2}", attr.Major, attr.Minor, attr.Build) : "0.2.0";
            }
        }

        public static bool HasDotNet8DesktopRuntime()
        {
            string[] roots = new[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"dotnet\shared\Microsoft.WindowsDesktop.App"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Microsoft\dotnet\shared\Microsoft.WindowsDesktop.App")
            };
            foreach (string root in roots)
            {
                if (!Directory.Exists(root)) continue;
                foreach (string sub in Directory.GetDirectories(root, "8.*"))
                {
                    return true;
                }
            }
            return false;
        }

        public static void Install(string installDir, bool createDesktopShortcut, bool launchNow, Action<string> reportStatus)
        {
            if (reportStatus != null) reportStatus("正在停止运行中的旧版进程...");
            foreach (var p in Process.GetProcessesByName("MinusOne"))
            {
                try { p.Kill(); p.WaitForExit(2000); } catch { }
            }

            Directory.CreateDirectory(installDir);

            if (reportStatus != null) reportStatus("正在释放程序与组件插件...");
            using (Stream payload = Assembly.GetExecutingAssembly().GetManifestResourceStream("Payload.zip"))
            {
                if (payload == null)
                    throw new InvalidOperationException("安装包内嵌资源缺失（Payload.zip）。");

                using (var archive = new ZipArchive(payload, ZipArchiveMode.Read))
                {
                    foreach (var entry in archive.Entries)
                    {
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

                        entry.ExtractToFile(fullPath, true);
                    }
                }
            }

            string exePath = Path.Combine(installDir, "MinusOne.exe");

            if (reportStatus != null) reportStatus("正在创建快捷方式...");
            string startMenuDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.StartMenu), "Programs");
            Directory.CreateDirectory(startMenuDir);
            CreateShortcut(Path.Combine(startMenuDir, "MinusOne 灵动负一屏.lnk"), exePath, installDir);

            if (createDesktopShortcut)
            {
                string desktopDir = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                CreateShortcut(Path.Combine(desktopDir, "MinusOne 灵动负一屏.lnk"), exePath, installDir);
            }

            if (launchNow && File.Exists(exePath))
            {
                if (!HasDotNet8DesktopRuntime())
                {
                    var ans = MessageBox.Show(
                        "检测到当前电脑尚未安装 Microsoft .NET 8 桌面运行库（运行 MinusOne 必需）。\n\n是否现在为您自动下载并安装官方运行库（约 55 MB）？",
                        "MinusOne 运行环境检测",
                        MessageBoxButtons.YesNo,
                        MessageBoxIcon.Information);
                    if (ans == DialogResult.Yes)
                    {
                        DownloadAndInstallDotNet8(reportStatus);
                    }
                }

                if (reportStatus != null) reportStatus("正在启动 MinusOne...");
                Process.Start(new ProcessStartInfo
                {
                    FileName = exePath,
                    WorkingDirectory = installDir,
                    UseShellExecute = true
                });
            }
        }

        private static void DownloadAndInstallDotNet8(Action<string> reportStatus)
        {
            string tempExe = Path.Combine(Path.GetTempPath(), "windowsdesktop-runtime-8-win-x64.exe");
            try
            {
                if (reportStatus != null) reportStatus("正在从微软官方下载 .NET 8 桌面运行库...");
                using (var wc = new WebClient())
                {
                    wc.DownloadFile("https://aka.ms/dotnet/8.0/windowsdesktop-runtime-win-x64.exe", tempExe);
                }
                if (reportStatus != null) reportStatus("正在静默安装 .NET 8 桌面运行库...");
                var p = Process.Start(new ProcessStartInfo
                {
                    FileName = tempExe,
                    Arguments = "/install /quiet /norestart",
                    UseShellExecute = true
                });
                if (p != null) p.WaitForExit();
            }
            catch (Exception ex)
            {
                MessageBox.Show(
                    "自动下载 .NET 8 桌面运行库失败：" + ex.Message + "\n请前往 https://dotnet.microsoft.com/zh-cn/download/dotnet/8.0 下载安装 .NET Desktop Runtime 8.0 (x64)。",
                    "提示",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning);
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
        private readonly TextBox _dirBox;
        private readonly CheckBox _chkDesktop;
        private readonly CheckBox _chkLaunch;
        private readonly Button _btnInstall;
        private readonly Button _btnBrowse;
        private readonly Label _lblStatus;

        public SetupForm(string defaultDir)
        {
            Text = "MinusOne 灵动负一屏 v" + InstallerCore.AppVersion + " 安装向导";
            FormBorderStyle = FormBorderStyle.FixedDialog;
            MaximizeBox = false;
            MinimizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            BackColor = Color.FromArgb(247, 248, 251);
            Font = new Font("Microsoft YaHei UI", 9.5F, FontStyle.Regular);
            ClientSize = new Size(470, 275);

            try
            {
                Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
            }
            catch { }

            var lblTitle = new Label
            {
                Text = "MinusOne 灵动负一屏",
                Font = new Font("Microsoft YaHei UI", 15F, FontStyle.Bold),
                ForeColor = Color.FromArgb(24, 26, 32),
                AutoSize = true,
                Location = new Point(24, 20)
            };

            var lblSub = new Label
            {
                Text = "轻量级毛玻璃桌面小组件负一屏 · 免管理员权限 · 配置保存在安装目录 Data\\",
                Font = new Font("Microsoft YaHei UI", 8.5F, FontStyle.Regular),
                ForeColor = Color.FromArgb(108, 114, 128),
                AutoSize = true,
                Location = new Point(26, 52)
            };

            var lblDir = new Label
            {
                Text = "安装位置：",
                AutoSize = true,
                ForeColor = Color.FromArgb(45, 48, 56),
                Location = new Point(26, 88)
            };

            _dirBox = new TextBox
            {
                Text = defaultDir,
                Location = new Point(26, 112),
                Size = new Size(336, 27)
            };

            _btnBrowse = new Button
            {
                Text = "浏览...",
                Location = new Point(370, 110),
                Size = new Size(74, 28),
                FlatStyle = FlatStyle.System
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

            _chkDesktop = new CheckBox
            {
                Text = "创建桌面快捷方式",
                Checked = true,
                AutoSize = true,
                Location = new Point(26, 152)
            };

            _chkLaunch = new CheckBox
            {
                Text = "安装完成后立即启动 MinusOne",
                Checked = true,
                AutoSize = true,
                Location = new Point(200, 152)
            };

            _lblStatus = new Label
            {
                Text = "点击「立即安装」即可一键完成部署（升级安装会自动保留原有配置与激活状态）。",
                Font = new Font("Microsoft YaHei UI", 8.5F),
                ForeColor = Color.FromArgb(95, 102, 118),
                AutoSize = false,
                Location = new Point(26, 186),
                Size = new Size(418, 22)
            };

            _btnInstall = new Button
            {
                Text = "立即安装",
                Font = new Font("Microsoft YaHei UI", 10F, FontStyle.Bold),
                BackColor = Color.FromArgb(10, 132, 255),
                ForeColor = Color.White,
                FlatStyle = FlatStyle.Flat,
                Location = new Point(316, 218),
                Size = new Size(128, 36),
                Cursor = Cursors.Hand
            };
            _btnInstall.FlatAppearance.BorderSize = 0;
            _btnInstall.Click += async (_, __) => await RunInstallAsync();

            Controls.AddRange(new Control[] { lblTitle, lblSub, lblDir, _dirBox, _btnBrowse, _chkDesktop, _chkLaunch, _lblStatus, _btnInstall });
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
            bool makeDesk = _chkDesktop.Checked;
            bool launch = _chkLaunch.Checked;

            try
            {
                await Task.Run(() => InstallerCore.Install(dir, makeDesk, launch, msg =>
                {
                    try { BeginInvoke((Action)(() => _lblStatus.Text = msg)); } catch { }
                }));
                Close();
            }
            catch (Exception ex)
            {
                MessageBox.Show(this, "安装失败：" + ex.Message, "错误", MessageBoxButtons.OK, MessageBoxIcon.Error);
                _btnInstall.Enabled = true;
                _btnBrowse.Enabled = true;
                _dirBox.ReadOnly = false;
                _lblStatus.Text = "安装未完成，请重试或更换目录。";
            }
        }
    }
}
