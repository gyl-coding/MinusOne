<#
.SYNOPSIS
    签发 MinusOne 离线激活码（Tauri / Rust 原生签发工具）。

.DESCRIPTION
    私钥默认从 %USERPROFILE%\.minusone\private.pem 读取，也可用 -KeyPath 指定。
    兑换截止默认「签发日 + 1 年」，用 -Exp 覆盖；-Exp 0 表示不限（码永久可兑换）。
    私钥绝不要放进仓库：.gitignore 已覆盖 *.pem / *.key。

.EXAMPLE
    .\packaging\sign-license.ps1 -Sn 1A2B3C4D
    # 兑换截止 = 今天 + 1 年，激活后永久有效

.EXAMPLE
    # 限时活动码：2027-01-01 才生效，2027-01-31 前必须激活
    .\packaging\sign-license.ps1 -Sn 7F3E9A21 -NotBefore 2027-01-01 -Exp 2027-01-31 -Out .\out\spring-2027.lic
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidatePattern('^[0-9A-Fa-f]{8}$')]
    [string]$Sn,

    [string]$NotBefore = '',

    # 留空 = 签发日 + 1 年；写 0 = 不限
    [string]$Exp = '',

    [ValidateRange(0, 65535)]
    [int]$Term = 0,

    [ValidateSet('pro', 'free')]
    [string]$Tier = 'pro',

    [string]$KeyPath,

    [string]$Out
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$manifest = Join-Path $root 'src-tauri\Cargo.toml'

$cargoBin = Join-Path $env:USERPROFILE ".cargo\bin"
if ((Test-Path $cargoBin) -and ($env:PATH -notlike "*$cargoBin*")) {
    $env:PATH = "$cargoBin;$env:PATH"
}
if (-not (Get-Command cl.exe -ErrorAction SilentlyContinue)) {
    $msvcRoot = Join-Path $env:USERPROFILE ".msvc"
    if (Test-Path (Join-Path $msvcRoot "VC\Tools\MSVC")) {
        $vcVer = (Get-ChildItem (Join-Path $msvcRoot "VC\Tools\MSVC") | Select-Object -First 1).Name
        $sdkVer = (Get-ChildItem (Join-Path $msvcRoot "Windows Kits\10\bin") -Directory | Where-Object { $_.Name -match '^10\.' } | Select-Object -First 1).Name
        $env:PATH = "$msvcRoot\VC\Tools\MSVC\$vcVer\bin\Hostx64\x64;$msvcRoot\Windows Kits\10\bin\$sdkVer\x64;$msvcRoot\Windows Kits\10\bin\$sdkVer\x64\ucrt;$env:PATH"
        $env:INCLUDE = "$msvcRoot\VC\Tools\MSVC\$vcVer\include;$msvcRoot\Windows Kits\10\Include\$sdkVer\ucrt;$msvcRoot\Windows Kits\10\Include\$sdkVer\shared;$msvcRoot\Windows Kits\10\Include\$sdkVer\um;$msvcRoot\Windows Kits\10\Include\$sdkVer\winrt;$msvcRoot\Windows Kits\10\Include\$sdkVer\cppwinrt"
        $env:LIB = "$msvcRoot\VC\Tools\MSVC\$vcVer\lib\x64;$msvcRoot\Windows Kits\10\Lib\$sdkVer\ucrt\x64;$msvcRoot\Windows Kits\10\Lib\$sdkVer\um\x64"
    }
}

$arguments = @(
    'run', '--release', '--quiet', '--manifest-path', $manifest, '--bin', 'license-signer', '--',
    'sign', '--sn', $Sn, '--tier', $Tier, '--term', "$Term"
)

if ($NotBefore) { $arguments += @('--nbf', $NotBefore) }
if ($Exp) { $arguments += @('--exp', $Exp) }
if ($KeyPath) { $arguments += @('--key', $KeyPath) }
if ($Out) { $arguments += @('--out', $Out) }

& cargo @arguments
if ($LASTEXITCODE -ne 0) {
    throw "签发失败（退出码 $LASTEXITCODE）"
}
