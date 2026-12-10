<#
    MinusOne 一键打包脚本（输出全部落在 dist\）

      dist\MinusOne\                        可运行目录（主程序 + Plugins\ + 卸载-MinusOne.bat）
      dist\安装-MinusOne.bat                安装器
      dist\MinusOne-v<版本>-win-x64.zip     分发包（不含 Data\）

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
$ProgressPreference = "SilentlyContinue"   # Compress-Archive 的进度条会把输出刷乱

$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root "dist"
$appOut = Join-Path $dist "MinusOne"

$dotnet = Join-Path $env:LOCALAPPDATA "Microsoft\dotnet\dotnet.exe"
if (-not (Test-Path $dotnet)) { $dotnet = "dotnet" }

function Write-Step([string]$msg) {
    Write-Host ""
    Write-Host "==> $msg" -ForegroundColor Cyan
}

# ---------- 版本号取自 csproj ----------
$csprojPath = Join-Path $root "src\MinusOne\MinusOne.csproj"
$version = ([regex]'<Version>([^<]+)</Version>').Match((Get-Content $csprojPath -Raw)).Groups[1].Value
if (-not $version) { $version = "0.0.0" }

Write-Host ""
Write-Host "MinusOne $version  ->  $dist" -ForegroundColor White

# ---------- 停掉正在运行的实例（文件占用会让 publish 失败） ----------
$running = Get-Process -Name MinusOne -ErrorAction SilentlyContinue
if ($running) {
    Write-Host "    停止正在运行的 MinusOne ..." -ForegroundColor Yellow
    $running | Stop-Process -Force
    Start-Sleep -Milliseconds 500
}

# ---------- 备份本地运行数据（不进入压缩包） ----------
$dataBackup = $null
$dataDir = Join-Path $appOut "Data"
if (Test-Path $dataDir) {
    $dataBackup = Join-Path $env:TEMP ("MinusOne-Data-" + [guid]::NewGuid().ToString("N"))
    Copy-Item $dataDir $dataBackup -Recurse -Force
    Write-Host "    已备份 Data\（打包后还原）" -ForegroundColor DarkGray
}

# ---------- 发布主程序 ----------
if (-not $SkipBuild) {
    $scArg = if ($SelfContained) { "true" } else { "false" }
    $modeLabel = if ($SelfContained) { "Self-Contained 自包含" } else { "Framework-Dependent 轻量版" }
    Write-Step "发布主程序（$Configuration / $Runtime / $modeLabel）"
    if (Test-Path $appOut) { Remove-Item $appOut -Recurse -Force }
    & $dotnet publish $csprojPath -c $Configuration -r $Runtime --self-contained $scArg -o $appOut --nologo -v q
    if ($LASTEXITCODE -ne 0) { throw "主程序发布失败（退出码 $LASTEXITCODE）" }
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

        # 目录名沿用宿主约定：MusicPlugin -> Music
        $slot = $_.Name -replace "Plugin$", ""
        $target = Join-Path $pluginsRoot $slot
        New-Item -ItemType Directory -Force -Path $target | Out-Null
        Copy-Item $json $target -Force
        Copy-Item $entryFile $target -Force

        # 复制插件内附带的其他静态资源（css / svg / png 等）
        Get-ChildItem $dir -File | Where-Object { $_.Extension -in @(".css", ".svg", ".png", ".jpg", ".webp", ".js") -and $_.Name -ne $webEntry } | ForEach-Object {
            Copy-Item $_.FullName $target -Force
        }

        Write-Host ("    + {0,-10} {1}" -f $slot, $manifest.name) -ForegroundColor Green
        $built++
    }

    if ($built -eq 0) { Write-Host "    警告：没有打到任何插件" -ForegroundColor Yellow }
}

# ---------- 安装 / 卸载脚本 ----------
Write-Step "清理调试符号"
$pdbs = @(Get-ChildItem $appOut -Recurse -Filter *.pdb -ErrorAction SilentlyContinue)
foreach ($pdb in $pdbs) { Remove-Item -LiteralPath $pdb.FullName -Force -ErrorAction SilentlyContinue }
Write-Host ("    移除 {0} 个 .pdb" -f $pdbs.Count) -ForegroundColor DarkGray

# 运行时日志属于本机数据，不进分发包
$logs = @(Get-ChildItem $appOut -Filter "MinusOne.log*" -ErrorAction SilentlyContinue)
foreach ($log in $logs) { Remove-Item -LiteralPath $log.FullName -Force -ErrorAction SilentlyContinue }
if ($logs.Count -gt 0) { Write-Host ("    移除 {0} 个日志文件" -f $logs.Count) -ForegroundColor DarkGray }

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
    $icoPath = Join-Path $root "src\MinusOne\Assets\MinusOne.ico"
    $manifestPath = Join-Path $root "src\MinusOne\app.manifest"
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
Write-Host ("    主程序   {0}" -f $exe)
$pluginCount = @(Get-ChildItem (Join-Path $appOut "Plugins") -Directory -ErrorAction SilentlyContinue).Count
Write-Host ("    插件     {0} 个" -f $pluginCount)
Get-ChildItem $dist | Sort-Object Name | ForEach-Object {
    $kind = if ($_.PSIsContainer) { "<DIR>" } else { "{0,7:N1}M" -f ($_.Length / 1MB) }
    Write-Host ("    {0,-32} {1}" -f $_.Name, $kind) -ForegroundColor DarkGray
}
Write-Host ""
