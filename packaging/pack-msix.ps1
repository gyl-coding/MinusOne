<#
    MinusOne Microsoft Store MSIX 一键打包脚本（免外置 Windows SDK，原生调用 AppxPackaging.dll）

    前置条件：
      在 packaging\store-identity.local.json（已 .gitignore 排除，不入库）中配置 Partner Center 产品标识，
      格式可参考 packaging\store-identity.example.json。

    产物（全部输出至 dist\）：
      dist\v<主.次.修订>\MinusOne-v<主.次.修订.0>-x64.msix          可直接上传至 Microsoft Partner Center 的商店包
      dist\store-assets\StoreLogo-300x300.png        300x300 商店海报图标
      dist\store-assets\Screenshot-*-1920x1080.png   1920x1080 PNG 商店宣传截图

    用法：
      powershell -NoProfile -ExecutionPolicy Bypass -File packaging\pack-msix.ps1
#>
[CmdletBinding()]
param(
    [string]$IdentityFile = ""
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$root = Split-Path -Parent $PSScriptRoot
$tauriDir = Join-Path $root "src-tauri"
$cargoToml = Join-Path $tauriDir "Cargo.toml"
$dist = Join-Path $root "dist"

function Write-Step([string]$msg) {
    Write-Host ""
    Write-Host "==> $msg" -ForegroundColor Cyan
}

function Escape-Xml([string]$val) {
    if ($null -eq $val) { return "" }
    return [System.Security.SecurityElement]::Escape($val)
}

# ---------- 1. 加载本地 git-ignored 商店产品标识 ----------
if ([string]::IsNullOrWhiteSpace($IdentityFile)) {
    $IdentityFile = Join-Path $PSScriptRoot "store-identity.local.json"
}
if (-not (Test-Path $IdentityFile)) {
    throw "未找到本地商店标识配置文件：$IdentityFile`n请参考 packaging\store-identity.example.json 创建该文件（已由 .gitignore 排除，不会提交到 Git）。"
}

$identity = Get-Content $IdentityFile -Raw -Encoding UTF8 | ConvertFrom-Json
foreach ($field in @("identityName", "publisher", "publisherDisplayName", "displayName")) {
    if ([string]::IsNullOrWhiteSpace($identity.$field)) {
        throw "配置文件 $IdentityFile 缺少必填字段：$field"
    }
}

# ---------- 2. 自动注入本机 Cargo 与便携式 MSVC 环境 ----------
$cargoBin = Join-Path $env:USERPROFILE ".cargo\bin"
if ((Test-Path $cargoBin) -and ($env:PATH -notlike "*$cargoBin*")) {
    $env:PATH = "$cargoBin;$env:PATH"
}

$clFound = Get-Command cl.exe -ErrorAction SilentlyContinue
if (-not $clFound) {
    $msvcRoot = Join-Path $env:USERPROFILE ".msvc"
    if (Test-Path (Join-Path $msvcRoot "VC\Tools\MSVC")) {
        $vcVer = (Get-ChildItem (Join-Path $msvcRoot "VC\Tools\MSVC") | Select-Object -First 1).Name
        $sdkVer = (Get-ChildItem (Join-Path $msvcRoot "Windows Kits\10\bin") -Directory | Where-Object { $_.Name -match '^10\.' } | Select-Object -First 1).Name
        $vcBin = Join-Path $msvcRoot "VC\Tools\MSVC\$vcVer\bin\Hostx64\x64"
        $sdkBin = Join-Path $msvcRoot "Windows Kits\10\bin\$sdkVer\x64"
        $sdkUcrt = Join-Path $msvcRoot "Windows Kits\10\bin\$sdkVer\x64\ucrt"
        $env:PATH = "$vcBin;$sdkBin;$sdkUcrt;$env:PATH"
        $env:INCLUDE = "$msvcRoot\VC\Tools\MSVC\$vcVer\include;$msvcRoot\Windows Kits\10\Include\$sdkVer\ucrt;$msvcRoot\Windows Kits\10\Include\$sdkVer\shared;$msvcRoot\Windows Kits\10\Include\$sdkVer\um;$msvcRoot\Windows Kits\10\Include\$sdkVer\winrt;$msvcRoot\Windows Kits\10\Include\$sdkVer\cppwinrt"
        $env:LIB = "$msvcRoot\VC\Tools\MSVC\$vcVer\lib\x64;$msvcRoot\Windows Kits\10\Lib\$sdkVer\ucrt\x64;$msvcRoot\Windows Kits\10\Lib\$sdkVer\um\x64"
    }
}

# ---------- 3. 解析四段式 MSIX 版本号 (Major.Minor.Patch.0) ----------
$tomlText = Get-Content $cargoToml -Raw -Encoding UTF8
$version = ([regex]'(?m)^version\s*=\s*"([^"]+)"').Match($tomlText).Groups[1].Value
if (-not $version) { throw "无法从 src-tauri\Cargo.toml 解析版本号" }
$parts = $version.Split('.')
if ($parts.Length -eq 3) {
    $msixVersion = "$($parts[0]).$($parts[1]).$($parts[2]).0"
} elseif ($parts.Length -eq 4) {
    $msixVersion = "$($parts[0]).$($parts[1]).$($parts[2]).0"
} else {
    throw "不支持的版本号格式：$version"
}

Write-Host ""
$versionDir = Join-Path $dist ("v" + ($parts[0..2] -join "."))
Write-Host "MinusOne MSIX v$msixVersion (x64 / Microsoft Store) -> $versionDir" -ForegroundColor White

# ---------- 4. 编译商店版主程序（保留微信赞赏收款码与离线激活流程） ----------
$stageDir = Join-Path $env:TEMP ("minusone-msix-stage-" + [guid]::NewGuid().ToString("N"))

try {
    Write-Step "编译商店版 MinusOne.exe 与原生 msix-packer (release / win-x64)"
    Push-Location $tauriDir
    try {
        # 商店包不编译微信、钉钉消息接管插件。
        & cargo build --release --no-default-features --bin MinusOne --bin msix-packer
        if ($LASTEXITCODE -ne 0) { throw "Cargo 编译失败（退出码 $LASTEXITCODE）" }
    } finally {
        Pop-Location
    }

    $builtExe = Join-Path $tauriDir "target\release\MinusOne.exe"
    $packerExe = Join-Path $tauriDir "target\release\msix-packer.exe"
    if (-not (Test-Path $builtExe)) { throw "未找到编译产物：$builtExe" }
    if (-not (Test-Path $packerExe)) { throw "未找到编译产物：$packerExe" }

    # ---------- 5. 组装干净的 MSIX 暂存目录 ----------
    Write-Step "组装 MSIX 载荷目录（主程序 + 25 款插件 + 视觉资产）"
    New-Item -ItemType Directory -Force -Path $stageDir | Out-Null
    Copy-Item -LiteralPath $builtExe -Destination (Join-Path $stageDir "MinusOne.exe") -Force

    $pluginsRoot = Join-Path $stageDir "Plugins"
    New-Item -ItemType Directory -Force -Path $pluginsRoot | Out-Null
    $pluginCount = 0
    Get-ChildItem (Join-Path $root "plugins") -Directory | Sort-Object Name | ForEach-Object {
        $dir = $_.FullName
        $json = Join-Path $dir "plugin.json"
        if (-not (Test-Path $json)) { return }
        $manifestObj = Get-Content $json -Raw -Encoding UTF8 | ConvertFrom-Json
        if ($manifestObj.settingsOnly) { return }
        $webEntry = if ($manifestObj.webEntry) { $manifestObj.webEntry } else { "widget.js" }
        $entryFile = Join-Path $dir $webEntry
        if (-not (Test-Path $entryFile)) { return }

        $slot = $_.Name -replace "Plugin$", ""
        $target = Join-Path $pluginsRoot $slot
        New-Item -ItemType Directory -Force -Path $target | Out-Null
        Copy-Item -LiteralPath $json -Destination $target -Force
        Copy-Item -LiteralPath $entryFile -Destination $target -Force
        Get-ChildItem $dir -File | Where-Object { $_.Extension -in @(".css", ".svg", ".png", ".jpg", ".webp", ".js") -and $_.Name -ne $webEntry } | ForEach-Object {
            Copy-Item -LiteralPath $_.FullName -Destination $target -Force
        }
        $pluginCount++
    }
    Write-Host "    已收集 $pluginCount 款内置插件" -ForegroundColor Green

    # ---------- 6. 生成 MSIX 图标与 Partner Center 商店宣传图 ----------
    Write-Step "生成 MSIX 磁贴图标与商店上架素材 (dist\store-assets)"
    $msixAssetsOut = Join-Path $stageDir "Assets"
    $storeAssetsOut = Join-Path $dist "store-assets"
    $icoPath = Join-Path $tauriDir "icons\MinusOne.ico"
    $docsAssets = Join-Path $root "docs\assets"

    & $packerExe assets --ico $icoPath --docs-assets $docsAssets --msix-assets-out $msixAssetsOut --store-assets-out $storeAssetsOut
    if ($LASTEXITCODE -ne 0) { throw "msix-packer assets 执行失败（退出码 $LASTEXITCODE）" }

    # ---------- 7. 渲染 AppxManifest.xml ----------
    Write-Step "渲染 AppxManifest.xml 并打包校验 MSIX"
    $tplPath = Join-Path $PSScriptRoot "Package.appxmanifest.template"
    $manifestXml = Get-Content $tplPath -Raw -Encoding UTF8
    $manifestXml = $manifestXml.Replace("__IDENTITY_NAME__", (Escape-Xml $identity.identityName))
    $manifestXml = $manifestXml.Replace("__PUBLISHER__", (Escape-Xml $identity.publisher))
    $manifestXml = $manifestXml.Replace("__VERSION__", (Escape-Xml $msixVersion))
    $manifestXml = $manifestXml.Replace("__DISPLAY_NAME__", (Escape-Xml $identity.displayName))
    $manifestXml = $manifestXml.Replace("__PUBLISHER_DISPLAY_NAME__", (Escape-Xml $identity.publisherDisplayName))

    $manifestOut = Join-Path $stageDir "AppxManifest.xml"
    [System.IO.File]::WriteAllText($manifestOut, $manifestXml, (New-Object System.Text.UTF8Encoding($false)))

    # ---------- 8. 调用 Windows 原生 AppxPackaging.dll 打包并校验 ----------
    New-Item -ItemType Directory -Force -Path $versionDir | Out-Null
    $msixOut = Join-Path $versionDir ("MinusOne-v{0}-x64.msix" -f $msixVersion)
    if (Test-Path $msixOut) { Remove-Item -LiteralPath $msixOut -Force }

    & $packerExe pack --stage $stageDir --manifest $manifestOut --out $msixOut
    if ($LASTEXITCODE -ne 0) { throw "msix-packer pack 执行失败（退出码 $LASTEXITCODE）" }

    Write-Step "Microsoft Store MSIX 打包完成！"
    Write-Host "    商店上传包  $msixOut" -ForegroundColor Green
    Write-Host "    商店宣传图  $storeAssetsOut" -ForegroundColor Green
} finally {
    if (Test-Path $stageDir) {
        Remove-Item -LiteralPath $stageDir -Recurse -Force -ErrorAction SilentlyContinue
    }
}
