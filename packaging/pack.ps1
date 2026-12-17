<#
    MinusOne 一键打包脚本（Tauri / Rust 原生版，输出全部落在 dist\）

      dist\MinusOne\                          可运行目录（单文件 MinusOne.exe + Plugins\ + 卸载-MinusOne.bat）
      dist\安装-MinusOne.bat                  脚本版安装器
      dist\MinusOne-v<版本>-win-x64.zip       绿色便携分发包（不含 Data\）
      dist\MinusOne-Setup-v<版本>-win-x64.exe 独立单文件图形化一键安装程序（免 .NET 8 运行库）

    用法：
      powershell -NoProfile -ExecutionPolicy Bypass -File packaging\pack.ps1
      powershell -NoProfile -ExecutionPolicy Bypass -File packaging\pack.ps1 -NoZip
#>
param(
    [string]$Configuration = "Release",
    [string]$Runtime = "win-x64",
    [switch]$SelfContained,
    [switch]$SkipBuild,
    [switch]$NoZip
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$root = Split-Path -Parent $PSScriptRoot
$tauriDir = Join-Path $root "src-tauri"
$cargoToml = Join-Path $tauriDir "Cargo.toml"
$dist = Join-Path $root "dist"
$appOut = Join-Path $dist "MinusOne"

function Write-Step([string]$msg) {
    Write-Host ""
    Write-Host "==> $msg" -ForegroundColor Cyan
}

# ---------- 自动注入本机 Cargo 与便携式 MSVC 环境（若当前终端未预加载） ----------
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

# ---------- 版本号取自 src-tauri\Cargo.toml ----------
$tomlText = Get-Content $cargoToml -Raw -Encoding UTF8
$version = ([regex]'(?m)^version\s*=\s*"([^"]+)"').Match($tomlText).Groups[1].Value
if (-not $version) { throw "无法从 src-tauri\Cargo.toml 解析版本号" }

# 同步 tauri.conf.json 版本号保持一致
$tauriConf = Join-Path $tauriDir "tauri.conf.json"
if (Test-Path $tauriConf) {
    $confText = Get-Content $tauriConf -Raw -Encoding UTF8
    $updatedConf = [regex]::Replace($confText, '"version"\s*:\s*"[^"]+"', "`"version`": `"$version`"", 1)
    if ($updatedConf -ne $confText) {
        [System.IO.File]::WriteAllText($tauriConf, $updatedConf, (New-Object System.Text.UTF8Encoding($false)))
    }
}

Write-Host ""
Write-Host "MinusOne v$version (Tauri / Rust)  ->  $dist" -ForegroundColor White

# ---------- 停掉 dist\MinusOne 下的旧实例（不干扰用户自用目录） ----------
$running = @(Get-Process -Name MinusOne -ErrorAction SilentlyContinue | Where-Object {
    try { $_.Path -and $_.Path.StartsWith($appOut, [System.StringComparison]::OrdinalIgnoreCase) } catch { $false }
})
if ($running.Count -gt 0) {
    Write-Host "    停止 dist\MinusOne 下运行中的实例 ..." -ForegroundColor Yellow
    $running | Stop-Process -Force
    Start-Sleep -Milliseconds 500
}

# ---------- 备份本地运行数据（不进入压缩包） ----------
$dataBackup = $null
$dataDir = Join-Path $appOut "Data"
if (Test-Path $dataDir) {
    $dataBackup = Join-Path $env:TEMP ("MinusOne-Data-" + [guid]::NewGuid().ToString("N"))
    Copy-Item $dataDir $dataBackup -Recurse -Force
    Remove-Item $dataDir -Recurse -Force
    Write-Host "    已备份 Data\（打包后还原）" -ForegroundColor DarkGray
}

# ---------- 编译 Tauri (Rust) 原生主程序 ----------
if (-not $SkipBuild) {
    $isRelease = $Configuration -notmatch '^Debug$'
    $profileName = if ($isRelease) { "release" } else { "debug" }
    Write-Step "编译 Tauri (Rust) 原生主程序 ($profileName / $Runtime / 免运行库单文件)"

    Push-Location $tauriDir
    try {
        $cargoArgs = @("build", "--bin", "MinusOne")
        if ($isRelease) { $cargoArgs += "--release" }
        & cargo @cargoArgs
        if ($LASTEXITCODE -ne 0) { throw "Cargo 编译失败（退出码 $LASTEXITCODE）" }
    } finally {
        Pop-Location
    }

    $builtExe = Join-Path $tauriDir ("target\{0}\MinusOne.exe" -f $profileName)
    if (-not (Test-Path $builtExe)) { throw "未找到编译产物：$builtExe" }

    if (Test-Path $appOut) { Remove-Item $appOut -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $appOut | Out-Null
    Copy-Item $builtExe (Join-Path $appOut "MinusOne.exe") -Force
}

$exe = Join-Path $appOut "MinusOne.exe"
if (-not (Test-Path $exe)) { throw "发布目录里没有 MinusOne.exe：$appOut" }

# ---------- 部署插件到 Plugins\ ----------
if (-not $SkipBuild) {
    Write-Step "部署 Web 小组件插件"
    $pluginsRoot = Join-Path $appOut "Plugins"
    New-Item -ItemType Directory -Force -Path $pluginsRoot | Out-Null

    $built = 0
    Get-ChildItem (Join-Path $root "plugins") -Directory | Sort-Object Name | ForEach-Object {
        $dir = $_.FullName
        $json = Join-Path $dir "plugin.json"
        if (-not (Test-Path $json)) {
            Write-Host "    跳过 $($_.Name)：缺少 plugin.json" -ForegroundColor DarkGray
            return
        }

        $manifest = Get-Content $json -Raw -Encoding UTF8 | ConvertFrom-Json
        $webEntry = if ($manifest.webEntry) { $manifest.webEntry } else { "widget.js" }
        $entryFile = Join-Path $dir $webEntry
        if (-not (Test-Path $entryFile)) {
            Write-Host "    跳过 $($_.Name)：缺少 $webEntry" -ForegroundColor DarkGray
            return
        }

        $slot = $_.Name -replace "Plugin$", ""
        $target = Join-Path $pluginsRoot $slot
        New-Item -ItemType Directory -Force -Path $target | Out-Null
        Copy-Item $json $target -Force
        Copy-Item $entryFile $target -Force

        Get-ChildItem $dir -File | Where-Object { $_.Extension -in @(".css", ".svg", ".png", ".jpg", ".webp", ".js") -and $_.Name -ne $webEntry } | ForEach-Object {
            Copy-Item $_.FullName $target -Force
        }

        Write-Host ("    + {0,-12} {1}" -f $slot, $manifest.name) -ForegroundColor Green
        $built++
    }

    if ($built -eq 0) { Write-Host "    警告：没有打到任何插件" -ForegroundColor Yellow }
}

# ---------- 清理本地日志 ----------
$logs = @(Get-ChildItem $appOut -Filter "MinusOne.log*" -ErrorAction SilentlyContinue)
foreach ($log in $logs) { Remove-Item -LiteralPath $log.FullName -Force -ErrorAction SilentlyContinue }

Write-Step "写入安装与卸载脚本"
$installSrc = Join-Path $PSScriptRoot "安装-MinusOne.bat"
$uninstallSrc = Join-Path $PSScriptRoot "卸载-MinusOne.bat"

if (Test-Path $installSrc) {
    $text = Get-Content $installSrc -Raw -Encoding UTF8
    $text = $text -replace 'v\d+\.\d+\.\d+', "v$version"
    [System.IO.File]::WriteAllText((Join-Path $dist "安装-MinusOne.bat"), $text, (New-Object System.Text.UTF8Encoding($false)))
    Write-Host "    dist\安装-MinusOne.bat" -ForegroundColor Green
}

if (Test-Path $uninstallSrc) {
    Copy-Item $uninstallSrc (Join-Path $appOut "卸载-MinusOne.bat") -Force
    Write-Host "    dist\MinusOne\卸载-MinusOne.bat" -ForegroundColor Green
}

# ---------- 压缩包与独立一键安装包 EXE（不含 Data\） ----------
if (-not $NoZip) {
    Write-Step "生成分发包与独立一键安装程序 (.exe)"
    $zip = Join-Path $dist ("MinusOne-v{0}-{1}.zip" -f $version, $Runtime)
    foreach ($old in @(Get-ChildItem $dist -Filter "MinusOne-v*-$Runtime.zip" -ErrorAction SilentlyContinue)) {
        Remove-Item -LiteralPath $old.FullName -Force
    }
    Compress-Archive -Path (Join-Path $appOut "*") -DestinationPath $zip -CompressionLevel Optimal
    $size = [math]::Round((Get-Item $zip).Length / 1MB, 1)
    Write-Host ("    {0}  ({1} MB)" -f (Split-Path $zip -Leaf), $size) -ForegroundColor Green

    $csc = "C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
    $stubCs = Join-Path $PSScriptRoot "SetupStub.cs"
    $icoPath = Join-Path $tauriDir "icons\MinusOne.ico"
    $manifestPath = Join-Path $tauriDir "app.manifest"
    $setupExe = Join-Path $dist ("MinusOne-Setup-v{0}-{1}.exe" -f $version, $Runtime)

    foreach ($oldExe in @(Get-ChildItem $dist -Filter "MinusOne-Setup-v*-$Runtime.exe" -ErrorAction SilentlyContinue)) {
        Remove-Item -LiteralPath $oldExe.FullName -Force
    }

    if ((Test-Path $csc) -and (Test-Path $stubCs)) {
        $verAsmFile = Join-Path $env:TEMP ("MinusOneSetupVer_" + [guid]::NewGuid().ToString("N") + ".cs")
        [System.IO.File]::WriteAllText($verAsmFile, "[assembly: System.Reflection.AssemblyVersion(`"$version.0`")]`r`n[assembly: System.Reflection.AssemblyFileVersion(`"$version.0`")]", [System.Text.Encoding]::UTF8)
        try {
            $cscArgs = @(
                "/nologo",
                "/target:winexe",
                "/platform:x64",
                "/optimize+",
                "/out:$setupExe",
                "/resource:$zip,Payload.zip",
                "/r:System.dll",
                "/r:System.Drawing.dll",
                "/r:System.Windows.Forms.dll",
                "/r:System.IO.Compression.dll",
                "/r:System.IO.Compression.FileSystem.dll"
            )
            if (Test-Path $icoPath) { $cscArgs += "/win32icon:$icoPath" }
            if (Test-Path $manifestPath) { $cscArgs += "/win32manifest:$manifestPath" }
            $cscArgs += @($stubCs, $verAsmFile)

            & $csc @cscArgs
            if ($LASTEXITCODE -ne 0) { throw "安装程序编译失败（退出码 $LASTEXITCODE）" }
            $exeSize = [math]::Round((Get-Item $setupExe).Length / 1MB, 1)
            Write-Host ("    {0}  ({1} MB)" -f (Split-Path $setupExe -Leaf), $exeSize) -ForegroundColor Green
        } finally {
            Remove-Item -LiteralPath $verAsmFile -Force -ErrorAction SilentlyContinue
        }
    }
}

# ---------- 还原本地 Data\ ----------
if ($dataBackup) {
    $targetData = Join-Path $appOut "Data"
    New-Item -ItemType Directory -Force -Path $targetData | Out-Null
    Copy-Item (Join-Path $dataBackup "*") $targetData -Recurse -Force
    Remove-Item $dataBackup -Recurse -Force
    Write-Host ""
    Write-Host "    已还原本地 Data\（未进入压缩包）" -ForegroundColor DarkGray
}

# ---------- 结果 ----------
Write-Step "完成"
$exeMb = [math]::Round((Get-Item $exe).Length / 1MB, 2)
Write-Host ("    主程序   {0} ({1} MB)" -f $exe, $exeMb)
$pluginCount = @(Get-ChildItem (Join-Path $appOut "Plugins") -Directory -ErrorAction SilentlyContinue).Count
Write-Host ("    插件     {0} 个" -f $pluginCount)
Get-ChildItem $dist | Sort-Object Name | ForEach-Object {
    $kind = if ($_.PSIsContainer) { "<DIR>" } else { "{0,7:N1}M" -f ($_.Length / 1MB) }
    Write-Host ("    {0,-34} {1}" -f $_.Name, $kind) -ForegroundColor DarkGray
}
Write-Host ""
