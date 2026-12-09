using System.Runtime.InteropServices;
using System.Security.Cryptography;

namespace MinusOne.Services;

/// <summary>
/// Windows DPAPI 封装（CryptProtectData / CryptUnprotectData）。
///
/// 为什么不引 System.Security.Cryptography.ProtectedData 包：那是额外的 NuGet 依赖，
/// 这里直接 P/Invoke 一次到位，保持项目零第三方授权相关依赖。
///
/// 附加熵（entropy）传入机器指纹，使得即便把 license.json 拷到另一台机器，
/// 解密的第二道门也过不去。
/// </summary>
internal static class DpapiProtector
{
    private const int CryptProtectUiForbidden = 0x1;

    [StructLayout(LayoutKind.Sequential)]
    private struct DataBlob
    {
        public int Size;
        public IntPtr Data;
    }

    [DllImport("crypt32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool CryptProtectData(
        ref DataBlob dataIn,
        string? description,
        ref DataBlob entropy,
        IntPtr reserved,
        IntPtr promptStruct,
        int flags,
        ref DataBlob dataOut);

    [DllImport("crypt32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool CryptUnprotectData(
        ref DataBlob dataIn,
        IntPtr description,
        ref DataBlob entropy,
        IntPtr reserved,
        IntPtr promptStruct,
        int flags,
        ref DataBlob dataOut);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern IntPtr LocalFree(IntPtr handle);

    public static byte[] Protect(byte[] plain, byte[] entropy)
    {
        var result = Transform(plain, entropy, protect: true);
        return result ?? throw new CryptographicException("DPAPI 加密失败");
    }

    public static byte[]? TryUnprotect(byte[] cipher, byte[] entropy)
    {
        try
        {
            return Transform(cipher, entropy, protect: false);
        }
        catch (CryptographicException)
        {
            return null;
        }
    }

    private static byte[]? Transform(byte[] input, byte[] entropy, bool protect)
    {
        var inHandle = GCHandle.Alloc(input, GCHandleType.Pinned);
        var entropyHandle = GCHandle.Alloc(entropy, GCHandleType.Pinned);

        try
        {
            var dataIn = new DataBlob { Size = input.Length, Data = inHandle.AddrOfPinnedObject() };
            var entropyBlob = new DataBlob { Size = entropy.Length, Data = entropyHandle.AddrOfPinnedObject() };
            var dataOut = new DataBlob();

            var ok = protect
                ? CryptProtectData(ref dataIn, null, ref entropyBlob, IntPtr.Zero, IntPtr.Zero, CryptProtectUiForbidden, ref dataOut)
                : CryptUnprotectData(ref dataIn, IntPtr.Zero, ref entropyBlob, IntPtr.Zero, IntPtr.Zero, CryptProtectUiForbidden, ref dataOut);

            if (!ok) return null;

            try
            {
                var output = new byte[dataOut.Size];
                Marshal.Copy(dataOut.Data, output, 0, dataOut.Size);
                return output;
            }
            finally
            {
                if (dataOut.Data != IntPtr.Zero) LocalFree(dataOut.Data);
            }
        }
        finally
        {
            inHandle.Free();
            entropyHandle.Free();
        }
    }
}
