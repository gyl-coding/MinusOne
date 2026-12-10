using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Win32;
using Windows.Devices.Radios;

namespace MinusOne.Services;

public sealed record SystemSwitchesState(
    bool IsMuted,
    int VolumePercent,
    bool KeepAwake,
    bool BluetoothOn,
    bool BluetoothAvailable,
    bool WifiOn,
    bool WifiAvailable,
    bool SystemDarkMode,
    bool HibernateAvailable,
    string? LastActionMessage);

/// <summary>
/// 100% pure user-mode (asInvoker, zero UAC, zero ms-settings redirects) system toggles &amp; actions:
/// 1. mute         (CoreAudio IAudioEndpointVolume)
/// 2. keepAwake    (SetThreadExecutionState prevent sleep/display off)
/// 3. bluetooth    (WinRT Windows.Devices.Radios)
/// 4. wifi         (WinRT Windows.Devices.Radios)
/// 5. systemDark   (HKCU Personalize + WM_SETTINGCHANGE broadcast)
/// 6. cleanMemory  (psapi EmptyWorkingSet on accessible user processes)
/// 7. lockScreen   (user32 LockWorkStation)
/// 8. sleep        (powrprof SetSuspendState)
/// 9. hibernate    (powrprof SetSuspendState hibernate)
/// 10. shutdown    (shutdown.exe /s /t 0)
/// </summary>
public sealed class SystemControlService : IDisposable
{
    private const uint ES_CONTINUOUS = 0x80000000;
    private const uint ES_SYSTEM_REQUIRED = 0x00000001;
    private const uint ES_DISPLAY_REQUIRED = 0x00000002;
    private const uint WM_SETTINGCHANGE = 0x001A;
    private static readonly IntPtr HWND_BROADCAST = new(0xffff);

    private bool _keepAwake;
    private string? _lastActionMessage;
    private DateTimeOffset _lastRadioQueryUtc = DateTimeOffset.MinValue;
    private bool _btOn;
    private bool _btAvail;
    private bool _wifiOn = true;
    private bool _wifiAvail = true;

    public async Task<SystemSwitchesState> GetStateAsync(bool forceRadios = false)
    {
        bool muted = GetMasterMute();
        int volPct = GetMasterVolumePercent();
        bool sysDark = IsWindowsDarkMode();
        bool hibAvail = IsHibernateAvailable();

        var now = DateTimeOffset.UtcNow;
        if (forceRadios || (now - _lastRadioQueryUtc).TotalSeconds >= 12)
        {
            _lastRadioQueryUtc = now;
            await RefreshRadiosAsync();
        }

        return new SystemSwitchesState(
            IsMuted: muted,
            VolumePercent: volPct,
            KeepAwake: _keepAwake,
            BluetoothOn: _btOn,
            BluetoothAvailable: _btAvail,
            WifiOn: _wifiOn,
            WifiAvailable: _wifiAvail,
            SystemDarkMode: sysDark,
            HibernateAvailable: hibAvail,
            LastActionMessage: _lastActionMessage);
    }

    /// <summary>
    /// Executes a toggle or instant action on the UI thread (required for SetThreadExecutionState persistence).
    /// </summary>
    public async Task<(bool Ok, string Message, SystemSwitchesState State)> ExecuteAsync(string actionId)
    {
        string msg = string.Empty;
        bool ok = true;

        try
        {
            switch (actionId)
            {
                case "mute":
                {
                    bool target = !GetMasterMute();
                    ok = SetMasterMute(target);
                    msg = ok ? string.Empty : "未检测到音频硬件";
                    break;
                }

                case "keepAwake":
                {
                    _keepAwake = !_keepAwake;
                    uint flags = _keepAwake
                        ? (ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED)
                        : ES_CONTINUOUS;
                    SetThreadExecutionState(flags);
                    msg = string.Empty;
                    break;
                }

                case "bluetooth":
                {
                    var (rOk, newOn, rMsg) = await ToggleRadioAsync(RadioKind.Bluetooth);
                    ok = rOk;
                    msg = rMsg;
                    if (rOk) _btOn = newOn;
                    break;
                }

                case "wifi":
                {
                    var (rOk, newOn, rMsg) = await ToggleRadioAsync(RadioKind.WiFi);
                    ok = rOk;
                    msg = rMsg;
                    if (rOk) _wifiOn = newOn;
                    break;
                }

                case "systemDark":
                {
                    bool targetDark = !IsWindowsDarkMode();
                    ok = SetWindowsDarkMode(targetDark);
                    msg = ok ? string.Empty : "系统深色系统不支持";
                    break;
                }

                case "cleanMemory":
                {
                    long freedMb = CleanUserWorkingSets();
                    msg = $"释放 {freedMb} MB 内存";
                    break;
                }

                case "lockScreen":
                {
                    msg = string.Empty;
                    LockWorkStation();
                    break;
                }

                case "sleep":
                {
                    msg = "正在进入睡眠...";
                    _ = Task.Run(async () =>
                    {
                        await Task.Delay(150);
                        SetSuspendState(false, false, false);
                    });
                    break;
                }

                case "hibernate":
                {
                    if (!IsHibernateAvailable())
                    {
                        ok = false;
                        msg = "本机尚未开启 Windows 休眠功能";
                    }
                    else
                    {
                        msg = "正在进入休眠...";
                        _ = Task.Run(async () =>
                        {
                            await Task.Delay(150);
                            SetSuspendState(true, false, false);
                        });
                    }
                    break;
                }

                case "shutdown":
                {
                    msg = "正在关闭电脑...";
                    Process.Start(new ProcessStartInfo("shutdown.exe", "/s /t 0")
                    {
                        CreateNoWindow = true,
                        UseShellExecute = false
                    });
                    break;
                }

                default:
                    ok = false;
                    msg = "未知快捷操作";
                    break;
            }
        }
        catch (Exception ex)
        {
            ok = false;
            msg = $"操作失败：{ex.Message}";
            Log.Warn($"快捷开关执行异常 ({actionId}): {ex.Message}");
        }

        _lastActionMessage = msg;
        var snapshot = await GetStateAsync(forceRadios: actionId is "bluetooth" or "wifi");
        return (ok, msg, snapshot);
    }

    private async Task RefreshRadiosAsync()
    {
        try
        {
            var radios = await Radio.GetRadiosAsync();
            var bt = radios.FirstOrDefault(r => r.Kind == RadioKind.Bluetooth);
            _btAvail = bt is not null;
            _btOn = bt?.State == RadioState.On;

            var wifi = radios.FirstOrDefault(r => r.Kind == RadioKind.WiFi);
            _wifiAvail = wifi is not null;
            _wifiOn = wifi is not null ? wifi.State == RadioState.On : NativeDataService.IsWifiConnected();
        }
        catch
        {
            _wifiOn = NativeDataService.IsWifiConnected();
        }
    }

    private static async Task<(bool Ok, bool IsOn, string Msg)> ToggleRadioAsync(RadioKind kind)
    {
        string label = kind == RadioKind.Bluetooth ? "蓝牙" : "Wi-Fi";
        try
        {
            var access = await Radio.RequestAccessAsync();
            if (access != RadioAccessStatus.Allowed)
                return (false, false, $"{label}被系统拒绝");

            var radios = await Radio.GetRadiosAsync();
            var radio = radios.FirstOrDefault(r => r.Kind == kind);
            if (radio is null)
                return (false, false, $"未检测到{label}硬件");

            bool turnOn = radio.State != RadioState.On;
            var res = await radio.SetStateAsync(turnOn ? RadioState.On : RadioState.Off);
            if (res == RadioAccessStatus.Allowed)
                return (true, turnOn, string.Empty);

            return (false, radio.State == RadioState.On, $"{label}被系统拒绝");
        }
        catch
        {
            return (false, false, $"{label}系统不支持");
        }
    }

    private static bool IsWindowsDarkMode()
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize");
            var val = key?.GetValue("AppsUseLightTheme");
            return val is int i && i == 0;
        }
        catch
        {
            return true;
        }
    }

    private static bool SetWindowsDarkMode(bool dark)
    {
        try
        {
            using var key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Themes\Personalize", writable: true);
            if (key is null) return false;
            int lightVal = dark ? 0 : 1;
            key.SetValue("AppsUseLightTheme", lightVal, RegistryValueKind.DWord);
            key.SetValue("SystemUsesLightTheme", lightVal, RegistryValueKind.DWord);
            SendNotifyMessageW(HWND_BROADCAST, WM_SETTINGCHANGE, IntPtr.Zero, "ImmersiveColorSet");
            return true;
        }
        catch
        {
            return false;
        }
    }

    private static long CleanUserWorkingSets()
    {
        ulong beforeAvail = GetAvailablePhysicalBytes();
        try
        {
            GC.Collect();
            GC.WaitForPendingFinalizers();
            foreach (var proc in Process.GetProcesses())
            {
                try
                {
                    if (proc.Id <= 4) continue;
                    EmptyWorkingSet(proc.Handle);
                }
                catch
                {
                    // Skip system/elevated processes silently (zero admin required)
                }
                finally
                {
                    proc.Dispose();
                }
            }
        }
        catch { }

        ulong afterAvail = GetAvailablePhysicalBytes();
        long deltaMb = afterAvail > beforeAvail ? (long)((afterAvail - beforeAvail) / (1024 * 1024)) : 0;
        return deltaMb;
    }

    private static ulong GetAvailablePhysicalBytes()
    {
        var mem = new MEMORYSTATUSEX { dwLength = (uint)Marshal.SizeOf<MEMORYSTATUSEX>() };
        return GlobalMemoryStatusEx(ref mem) ? mem.ullAvailPhys : 0;
    }

    private static bool IsHibernateAvailable()
    {
        try
        {
            string sysRoot = Path.GetPathRoot(Environment.SystemDirectory) ?? @"C:\";
            return File.Exists(Path.Combine(sysRoot, "hiberfil.sys"));
        }
        catch
        {
            return false;
        }
    }

    #region CoreAudio Master Mute COM Interop

    public int GetMasterVolumePercent()
    {
        var ep = GetDefaultAudioEndpointVolume();
        if (ep is null) return 60;
        try
        {
            return ep.GetMasterVolumeLevelScalar(out float level) == 0
                ? Math.Clamp((int)Math.Round(level * 100f), 0, 100)
                : 60;
        }
        catch { return 60; }
        finally { Marshal.ReleaseComObject(ep); }
    }

    public bool SetMasterVolumePercent(int percent)
    {
        var ep = GetDefaultAudioEndpointVolume();
        if (ep is null) return false;
        try
        {
            Guid ctx = Guid.Empty;
            float scalar = Math.Clamp(percent, 0, 100) / 100f;
            if (scalar > 0f) ep.SetMute(false, ref ctx);
            return ep.SetMasterVolumeLevelScalar(scalar, ref ctx) == 0;
        }
        catch { return false; }
        finally { Marshal.ReleaseComObject(ep); }
    }

    private static bool GetMasterMute()
    {
        IAudioEndpointVolume? vol = null;
        try
        {
            vol = GetDefaultAudioEndpointVolume();
            if (vol is null) return false;
            vol.GetMute(out bool muted);
            return muted;
        }
        catch
        {
            return false;
        }
        finally
        {
            if (vol is not null) Marshal.ReleaseComObject(vol);
        }
    }

    private static bool SetMasterMute(bool mute)
    {
        IAudioEndpointVolume? vol = null;
        try
        {
            vol = GetDefaultAudioEndpointVolume();
            if (vol is null) return false;
            Guid ctx = Guid.Empty;
            int hr = vol.SetMute(mute, ref ctx);
            return hr >= 0;
        }
        catch
        {
            return false;
        }
        finally
        {
            if (vol is not null) Marshal.ReleaseComObject(vol);
        }
    }

    private static IAudioEndpointVolume? GetDefaultAudioEndpointVolume()
    {
        IMMDeviceEnumerator? enumerator = null;
        IMMDevice? device = null;
        try
        {
            var type = Type.GetTypeFromCLSID(new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E"));
            if (type is null) return null;
            enumerator = (IMMDeviceEnumerator?)Activator.CreateInstance(type);
            if (enumerator is null) return null;

            // eRender = 0, eMultimedia = 1
            if (enumerator.GetDefaultAudioEndpoint(0, 1, out device) != 0 || device is null)
                return null;

            Guid iid = typeof(IAudioEndpointVolume).GUID;
            if (device.Activate(ref iid, 23, IntPtr.Zero, out object? obj) != 0)
                return null;

            return obj as IAudioEndpointVolume;
        }
        catch
        {
            return null;
        }
        finally
        {
            if (device is not null) Marshal.ReleaseComObject(device);
            if (enumerator is not null) Marshal.ReleaseComObject(enumerator);
        }
    }

    [ComImport]
    [Guid("A95664D2-9614-4F35-A746-DE8DB63617E6")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDeviceEnumerator
    {
        int EnumAudioEndpoints(int dataFlow, int dwStateMask, out IntPtr ppDevices);
        [PreserveSig]
        int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice? ppEndpoint);
    }

    [ComImport]
    [Guid("D666063F-1587-4E43-81F1-B948E807363F")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IMMDevice
    {
        [PreserveSig]
        int Activate(ref Guid iid, int dwClsCtx, IntPtr pActivationParams, [MarshalAs(UnmanagedType.IUnknown)] out object? ppInterface);
    }

    [ComImport]
    [Guid("5CDF2C82-841E-4546-9722-0CF74078229A")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IAudioEndpointVolume
    {
        int RegisterControlChangeNotify(IntPtr pNotify);
        int UnregisterControlChangeNotify(IntPtr pNotify);
        int GetChannelCount(out uint pnChannelCount);
        int SetMasterVolumeLevel(float fLevelDB, ref Guid pguidEventContext);
        int SetMasterVolumeLevelScalar(float fLevel, ref Guid pguidEventContext);
        int GetMasterVolumeLevel(out float pfLevelDB);
        int GetMasterVolumeLevelScalar(out float pfLevel);
        int SetChannelVolumeLevel(uint nChannel, float fLevelDB, ref Guid pguidEventContext);
        int SetChannelVolumeLevelScalar(uint nChannel, float fLevel, ref Guid pguidEventContext);
        int GetChannelVolumeLevel(uint nChannel, out float pfLevelDB);
        int GetChannelVolumeLevelScalar(uint nChannel, out float pfLevel);
        [PreserveSig]
        int SetMute([MarshalAs(UnmanagedType.Bool)] bool bMute, ref Guid pguidEventContext);
        [PreserveSig]
        int GetMute([MarshalAs(UnmanagedType.Bool)] out bool pbMute);
    }

    #endregion

    public void Dispose()
    {
        if (_keepAwake)
        {
            try { SetThreadExecutionState(ES_CONTINUOUS); } catch { }
            _keepAwake = false;
        }
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Auto)]
    private struct MEMORYSTATUSEX
    {
        public uint dwLength;
        public uint dwMemoryLoad;
        public ulong ullTotalPhys;
        public ulong ullAvailPhys;
        public ulong ullTotalPageFile;
        public ulong ullAvailPageFile;
        public ulong ullTotalVirtual;
        public ulong ullAvailVirtual;
        public ulong ullAvailExtendedVirtual;
    }

    [DllImport("kernel32.dll")]
    private static extern uint SetThreadExecutionState(uint esFlags);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool GlobalMemoryStatusEx(ref MEMORYSTATUSEX lpBuffer);

    [DllImport("psapi.dll")]
    private static extern bool EmptyWorkingSet(IntPtr hProcess);

    [DllImport("user32.dll")]
    private static extern bool LockWorkStation();

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern bool SendNotifyMessageW(IntPtr hWnd, uint Msg, IntPtr wParam, string lParam);

    [DllImport("powrprof.dll", SetLastError = true)]
    private static extern bool SetSuspendState(bool hibernate, bool forceCritical, bool disableWakeEvent);
}
