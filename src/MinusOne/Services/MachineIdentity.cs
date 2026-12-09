using System.Security.Cryptography;
using System.Text;
using Microsoft.Win32;

namespace MinusOne.Services;

/// <summary>
/// 设备指纹：读取 HKLM 的 MachineGuid，重装应用不变、换机器必变。
/// 刻意不掺入 OS 版本号 —— 系统小版本升级不应导致授权失效。
/// </summary>
internal static class MachineIdentity
{
    public static string Current { get; } = Compute();

    /// <summary>DPAPI 的附加熵，拷贝 license.json 到别的机器时解密会失败。</summary>
    public static byte[] Entropy { get; } =
        SHA256.HashData(Encoding.UTF8.GetBytes("MinusOne.License.v1|" + Current));

    private static string Compute()
    {
        var material = ReadMachineGuid() ?? Environment.MachineName;
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes("MinusOne|" + material));
        return Convert.ToHexString(hash)[..32];
    }

    private static string? ReadMachineGuid()
    {
        try
        {
            using var key = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64)
                .OpenSubKey(@"SOFTWARE\Microsoft\Cryptography");
            return key?.GetValue("MachineGuid") as string;
        }
        catch
        {
            return null;
        }
    }
}
