using System.IO;
using System.Text;

namespace MinusOne.Services;

/// <summary>
/// 轻量调试日志。
///
/// · 位置：优先 <c>&lt;安装目录&gt;\MinusOne.log</c>；目录不可写（如 MSIX 只读 WindowsApps）时
///   自动回退到 <see cref="IStorageService.DataDirectory"/>。
/// · 体积：单文件上限 3MB，超过后丢弃前半段、保留最近内容，磁盘占用恒定不超过 3MB。
/// · 任何写入异常都被吞掉 —— 日志绝对不能影响主流程。
/// </summary>
public static class Log
{
    public const string FileName = "MinusOne.log";

    /// <summary>单文件硬上限。</summary>
    private const long MaxBytes = 3L * 1024 * 1024;

    private static readonly object Gate = new();
    private static string? _path;

    public static string? FilePath
    {
        get { lock (Gate) return _path; }
    }

    /// <summary>
    /// 初始化。可传 null —— 用于存储服务就绪前（如单实例检测、启动早期异常）的兜底路径：
    /// 依次尝试安装目录、%LOCALAPPDATA%\MinusOne。重复调用无副作用。
    /// </summary>
    public static void Initialize(IStorageService? storage = null)
    {
        bool first;

        lock (Gate)
        {
            first = _path is null;
            if (first) _path = ResolvePath(storage);
        }

        if (!first) return;

        Info($"==== 启动 MinusOne {typeof(Log).Assembly.GetName().Version}（PID {Environment.ProcessId}）====");
        Info($"安装目录 {AppContext.BaseDirectory}");
        Info($"日志文件 {FilePath}");
    }

    public static void Info(string message) => Write("INFO ", message, null);

    public static void Warn(string message) => Write("WARN ", message, null);

    public static void Error(string message, Exception? exception = null) => Write("ERROR", message, exception);

    private static void Write(string level, string message, Exception? exception)
    {
        var builder = new StringBuilder(160);
        builder.Append(DateTime.Now.ToString("MM-dd HH:mm:ss.fff"))
               .Append(' ')
               .Append(level)
               .Append(' ')
               .Append(message);

        if (exception is not null)
        {
            builder.Append(" | ").Append(exception.GetType().Name).Append(": ").Append(exception.Message);

            if (!string.IsNullOrWhiteSpace(exception.StackTrace))
            {
                builder.Append(Environment.NewLine).Append(exception.StackTrace);
            }
        }

        var line = builder.ToString() + Environment.NewLine;

        lock (Gate)
        {
            if (_path is null) return;

            try
            {
                var info = new FileInfo(_path);
                var bytes = Encoding.UTF8.GetByteCount(line);

                if (info.Exists && info.Length + bytes > MaxBytes)
                {
                    TrimTail(_path);
                }

                File.AppendAllText(_path, line, Encoding.UTF8);
            }
            catch
            {
                // 日志失败不影响主流程，静默丢弃
            }
        }
    }

    /// <summary>保留文件后半段（约 1.5MB），对齐到行首，避免 UTF-8 字符被切断。</summary>
    private static void TrimTail(string path)
    {
        var data = File.ReadAllBytes(path);
        var start = (int)Math.Max(0, data.Length - MaxBytes / 2);

        while (start < data.Length && data[start] != (byte)'\n')
        {
            start++;
        }

        if (start < data.Length) start++;   // 跳过换行本身
        if (start >= data.Length) start = 0;

        File.WriteAllBytes(path, data[start..]);
        File.AppendAllText(path, $"------ 日志超过 3MB，已丢弃较早内容 ------{Environment.NewLine}", Encoding.UTF8);
    }

    private static string ResolvePath(IStorageService? storage)
    {
        var preferred = Path.Combine(AppContext.BaseDirectory, FileName);

        try
        {
            // 用追加方式探测可写性，失败说明安装目录只读（MSIX / Program Files）
            using var probe = new FileStream(preferred, FileMode.Append, FileAccess.Write, FileShare.ReadWrite);
            return preferred;
        }
        catch
        {
            var candidates = new List<string>();

            if (storage is not null)
            {
                candidates.Add(storage.DataDirectory);
            }

            candidates.Add(Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "MinusOne"));

            foreach (var dir in candidates)
            {
                try
                {
                    Directory.CreateDirectory(dir);
                    return Path.Combine(dir, FileName);
                }
                catch
                {
                    // 换下一个候选目录
                }
            }

            return preferred;
        }
    }
}
