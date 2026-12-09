using Microsoft.Win32;
using Windows.ApplicationModel;

namespace MinusOne.Services;

public sealed class StartupService : IStartupService
{
    private const string StartupTaskId = "MinusOneStartupTask";
    private const string RunRegistryPath = @"Software\Microsoft\Windows\CurrentVersion\Run";
    private const string RegistryValueName = "MinusOne";

    public bool IsPackaged { get; }

    public StartupService()
    {
        IsPackaged = DetectPackaged();
    }

    private static bool DetectPackaged()
    {
        try
        {
            _ = Package.Current.Id;
            return true;
        }
        catch
        {
            return false;
        }
    }

    public async Task<bool> IsEnabledAsync()
    {
        if (IsPackaged)
        {
            try
            {
                var task = await StartupTask.GetAsync(StartupTaskId);
                return task.State is StartupTaskState.Enabled or StartupTaskState.EnabledByPolicy;
            }
            catch
            {
                return false;
            }
        }

        using var key = Registry.CurrentUser.OpenSubKey(RunRegistryPath, writable: false);
        var val = key?.GetValue(RegistryValueName) as string;
        return !string.IsNullOrWhiteSpace(val);
    }

    public async Task<(bool Success, string Message)> SetEnabledAsync(bool enabled)
    {
        if (IsPackaged)
        {
            try
            {
                var task = await StartupTask.GetAsync(StartupTaskId);
                if (enabled)
                {
                    var state = await task.RequestEnableAsync();
                    return state switch
                    {
                        StartupTaskState.Enabled or StartupTaskState.EnabledByPolicy => (true, "已开启开机自启"),
                        StartupTaskState.DisabledByUser => (false, "系统任务管理器中已禁用该自启项，请在“启动应用”中重新启用"),
                        StartupTaskState.DisabledByPolicy => (false, "受系统策略限制，无法开启开机自启"),
                        _ => (false, $"无法开启开机自启 ({state})")
                    };
                }
                else
                {
                    task.Disable();
                    return (true, "已关闭开机自启");
                }
            }
            catch (Exception ex)
            {
                return (false, $"MSIX 自启配置失败: {ex.Message}");
            }
        }

        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(RunRegistryPath, writable: true)
                            ?? Registry.CurrentUser.CreateSubKey(RunRegistryPath);

            if (enabled)
            {
                var exePath = Environment.ProcessPath;
                if (string.IsNullOrWhiteSpace(exePath))
                    return (false, "无法定位当前程序路径");

                key.SetValue(RegistryValueName, $"\"{exePath}\" --minimized");
                return (true, "已开启开机自启");
            }
            else
            {
                key.DeleteValue(RegistryValueName, throwOnMissingValue: false);
                return (true, "已关闭开机自启");
            }
        }
        catch (Exception ex)
        {
            return (false, $"写入自启项失败: {ex.Message}");
        }
    }
}
