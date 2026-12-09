<#
.SYNOPSIS
    签发 MinusOne 离线激活码。

.DESCRIPTION
    私钥默认从 %USERPROFILE%\.minusone\private.pem 读取，也可用 -KeyPath 指定。
    兑换截止默认「签发日 + 1 年」，用 -Exp 覆盖；-Exp 0 表示不限（码永久可兑换）。
    私钥绝不要放进仓库：.gitignore 已覆盖 *.pem / *.key，但真正的保险是不把签发机搞混。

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

    [string]$Out,

    [string]$Configuration = 'Release'
)

$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$dotnet = Join-Path $env:LOCALAPPDATA 'Microsoft\dotnet\dotnet.exe'
if (-not (Test-Path $dotnet)) { $dotnet = 'dotnet' }

$project = Join-Path $root 'tools\LicenseSigner\LicenseSigner.csproj'

$arguments = @(
    'run', '--project', $project, '-c', $Configuration, '--',
    'sign', '--sn', $Sn, '--tier', $Tier, '--term', $Term
)

if ($NotBefore) { $arguments += @('--nbf', $NotBefore) }
if ($Exp) { $arguments += @('--exp', $Exp) }
if ($KeyPath) { $arguments += @('--key', $KeyPath) }
if ($Out) { $arguments += @('--out', $Out) }

& $dotnet @arguments
if ($LASTEXITCODE -ne 0) {
    throw "签发失败（退出码 $LASTEXITCODE）"
}
