<#
    MinusOne 双仓库代码同步与 EXE 发布脚本（GitHub + Gitee）

      - 国际 / 开发者仓库 (github): https://github.com/gyl-coding/MinusOne.git
      - 国内 / 小白用户仓库 (gitee): https://gitee.com/gyl_coding/minus-one.git

    功能：
      1. 严格扫描 Git 跟踪列表，拦截任何密钥、激活文件、个人二维码或本地隐私目录；
      2. 调用 packaging\pack.ps1 生成最新 dist\MinusOne-Setup-v<版本>-win-x64.exe 与 .zip；
      3. 将源码分支与版本标签 v<版本> 同步推送至 GitHub 与 Gitee；
      4. 将独立一键安装包 (.exe) 与绿色包 (.zip) 发布至：
         - GitHub Releases（REST API 自动创建 Release 并上传资产）
         - Gitee `release` 独立单提交下载分支（免登录一键直连下载 .exe，不膨胀源码历史）
         - 若配置了 $env:GITEE_TOKEN 或 %USERPROFILE%\.minusone\gitee.token，同步上传至 Gitee 发行版 (Releases)
#>
[CmdletBinding()]
param(
    [string]$ReleaseNotes = "",
    [switch]$SkipPack
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$GitHubRepoUrl = "https://github.com/gyl-coding/MinusOne.git"
$GiteeRepoUrl  = "https://gitee.com/gyl_coding/minus-one.git"

function Write-Step([string]$msg) {
    Write-Host ""
    Write-Host "==> $msg" -ForegroundColor Cyan
}

function Get-GitCredential([string]$hostName) {
    $psi = New-Object System.Diagnostics.ProcessStartInfo("git", "credential fill")
    $psi.RedirectStandardInput = $true
    $psi.RedirectStandardOutput = $true
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true
    $p = [System.Diagnostics.Process]::Start($psi)
    $p.StandardInput.Write("protocol=https`nhost=$hostName`n`n")
    $p.StandardInput.Close()
    $out = $p.StandardOutput.ReadToEnd()
    $p.WaitForExit()
    $map = @{}
    foreach ($line in ($out -split "`r?`n")) {
        if ($line -match '^([^=]+)=(.*)$') { $map[$matches[1]] = $matches[2] }
    }
    return $map
}

# ---------- 1. 读取版本号 ----------
$csprojPath = Join-Path $root "src\MinusOne\MinusOne.csproj"
$version = ([regex]'<Version>([^<]+)</Version>').Match((Get-Content $csprojPath -Raw)).Groups[1].Value
if (-not $version) { throw "无法从 MinusOne.csproj 解析版本号" }
$tag = "v$version"

if (-not $ReleaseNotes) {
    $ReleaseNotes = "MinusOne $tag Windows x64 发布包`n`n- **小白推荐**：直接下载 ``MinusOne-Setup-$tag-win-x64.exe`` 双击一键安装并启动`n- **绿色便携版**：下载 ``MinusOne-$tag-win-x64.zip`` 解压即用"
}

# ---------- 2. 密钥与隐私文件安全门禁 ----------
Write-Step "执行密钥与隐私文件安全审计"
$tracked = @(git ls-files)
$forbiddenPatterns = @(
    '\.pem$', '\.key$', '\.pfx$', '\.p12$', '\.snk$', '\.lic$', '\.token$',
    '(^|/)\.env(\.|$)',
    '(^|/)\.workbuddy(/|$)', '(^|/)\.idea(/|$)',
    '(^|/)Data(/|$)', '(^|/)settings\.json$', '(^|/)license\.json$', '(^|/)weather-cache\.json$',
    'MinusOne\.log',
    'src/MinusOne/WebUI/assets/.*\.(png|jpg|jpeg)$'
)
$violations = New-Object System.Collections.Generic.List[string]
foreach ($file in $tracked) {
    foreach ($pat in $forbiddenPatterns) {
        if ($file -match $pat) {
            $violations.Add($file)
            break
        }
    }
}
if ($violations.Count -gt 0) {
    throw ("安全门禁拦截！检测到疑似密钥或隐私文件被 Git 跟踪，已中止上传：`n  - " + ($violations -join "`n  - "))
}
Write-Host ("    通过审计（共 {0} 个受控源码文件，零密钥/隐私文件）" -f $tracked.Count) -ForegroundColor Green

# ---------- 3. 构建打包 (.exe + .zip) ----------
if (-not $SkipPack) {
    Write-Step "执行一键打包 (pack.ps1)"
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot "pack.ps1")
    if ($LASTEXITCODE -ne 0) { throw "pack.ps1 执行失败" }
}

$dist = Join-Path $root "dist"
$setupExe = Join-Path $dist "MinusOne-Setup-v$version-win-x64.exe"
$zipFile  = Join-Path $dist "MinusOne-v$version-win-x64.zip"
if (-not (Test-Path $setupExe)) { throw "缺少安装程序 EXE：$setupExe" }
if (-not (Test-Path $zipFile))  { throw "缺少绿色压缩包 ZIP：$zipFile" }

# ---------- 4. 配置双远端并同步推送源码与 Tag ----------
Write-Step "同步推送源码与标签 ($tag) 到 GitHub 与 Gitee"
$remotes = @(git remote)
if ($remotes -contains "github") { git remote set-url github $GitHubRepoUrl } else { git remote add github $GitHubRepoUrl }
if ($remotes -contains "gitee")  { git remote set-url gitee  $GiteeRepoUrl  } else { git remote add gitee  $GiteeRepoUrl  }

$existingTag = git tag -l $tag
if (-not $existingTag) {
    git tag -a $tag -m "Release $tag"
}

Write-Host "    -> 推送源码到 GitHub (main + $tag) ..."
git push github HEAD:main --force-with-lease
if ($LASTEXITCODE -ne 0) { git push github HEAD:main --force }
git push github $tag --force

Write-Host "    -> 推送源码到 Gitee (main / master + $tag) ..."
git push gitee HEAD:main --force
git push gitee HEAD:master --force
git push gitee $tag --force

# ---------- 5. 发布 EXE 与 ZIP 到 GitHub Releases ----------
Write-Step "发布 EXE 与 ZIP 到 GitHub Releases ($tag)"
$ghCred = Get-GitCredential "github.com"
if ($ghCred.password) {
    $ghHeaders = @{
        Authorization  = "Bearer $($ghCred.password)"
        "User-Agent"   = "MinusOne-Release-Publisher"
        Accept         = "application/vnd.github+json"
    }
    $relObj = $null
    try {
        $relObj = Invoke-RestMethod -Method Get -Uri "https://api.github.com/repos/gyl-coding/MinusOne/releases/tags/$tag" -Headers $ghHeaders
    } catch { }

    $bodyJson = (@{
        tag_name   = $tag
        name       = "MinusOne $tag"
        body       = $ReleaseNotes
        draft      = $false
        prerelease = $false
    } | ConvertTo-Json -Compress)
    $bodyBytes = [System.Text.Encoding]::UTF8.GetBytes($bodyJson)

    if ($relObj) {
        $relObj = Invoke-RestMethod -Method Patch -Uri "https://api.github.com/repos/gyl-coding/MinusOne/releases/$($relObj.id)" -Headers $ghHeaders -Body $bodyBytes -ContentType "application/json; charset=utf-8"
    } else {
        $relObj = Invoke-RestMethod -Method Post -Uri "https://api.github.com/repos/gyl-coding/MinusOne/releases" -Headers $ghHeaders -Body $bodyBytes -ContentType "application/json; charset=utf-8"
    }

    $uploadBase = ($relObj.upload_url -replace '\{\?name,label\}$', '')
    foreach ($assetPath in @($setupExe, $zipFile)) {
        $assetName = Split-Path $assetPath -Leaf
        foreach ($oldAsset in @($relObj.assets)) {
            if ($oldAsset.name -eq $assetName) {
                Invoke-RestMethod -Method Delete -Uri "https://api.github.com/repos/gyl-coding/MinusOne/releases/assets/$($oldAsset.id)" -Headers $ghHeaders | Out-Null
            }
        }
        $ctype = if ($assetName.EndsWith(".exe")) { "application/vnd.microsoft.portable-executable" } else { "application/zip" }
        $uploadUri = "${uploadBase}?name=$([Uri]::EscapeDataString($assetName))"
        $uploaded = Invoke-RestMethod -Method Post -Uri $uploadUri -Headers $ghHeaders -InFile $assetPath -ContentType $ctype
        Write-Host ("    + GitHub Release 资产已上传: {0}" -f $uploaded.browser_download_url) -ForegroundColor Green
    }
} else {
    Write-Host "    [警告] 未获取到 GitHub 凭据，跳过 GitHub Release 资产上传" -ForegroundColor Yellow
}

# ---------- 6. 发布 EXE 与 ZIP 到 Gitee（免登录直连 release 分支 + 可选 Gitee Releases API） ----------
Write-Step "发布 EXE 与 ZIP 到 Gitee ($tag)"
$tmpRelDir = Join-Path $env:TEMP ("minusone-gitee-rel-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $tmpRelDir | Out-Null
try {
    Copy-Item $setupExe (Join-Path $tmpRelDir "MinusOne-Setup-win-x64.exe") -Force
    Copy-Item $setupExe (Join-Path $tmpRelDir (Split-Path $setupExe -Leaf)) -Force
    Copy-Item $zipFile  (Join-Path $tmpRelDir (Split-Path $zipFile -Leaf))  -Force
    [System.IO.File]::WriteAllText((Join-Path $tmpRelDir "VERSION.txt"), "$tag`r`nUpdated: $(Get-Date -Format 'yyyy-MM-dd HH:mm:ss')`r`n", [System.Text.Encoding]::UTF8)

    Push-Location $tmpRelDir
    try {
        git init -q
        git checkout -q --orphan release
        git add -A
        git commit -q -m "Release $tag Windows x64 installer (.exe & .zip)"
        git push $GiteeRepoUrl HEAD:refs/heads/release --force
        Write-Host "    + Gitee 免登录一键直连 EXE 已发布: https://gitee.com/gyl_coding/minus-one/raw/release/MinusOne-Setup-win-x64.exe" -ForegroundColor Green
    } finally {
        Pop-Location
    }
} finally {
    Remove-Item -LiteralPath $tmpRelDir -Recurse -Force -ErrorAction SilentlyContinue
}

$giteeToken = @(
    $env:GITEE_TOKEN_MINUS_ONE,
    [Environment]::GetEnvironmentVariable("GITEE_TOKEN_MINUS_ONE", "User"),
    [Environment]::GetEnvironmentVariable("GITEE_TOKEN_MINUS_ONE", "Machine"),
    $env:GITEE_TOKEN,
    [Environment]::GetEnvironmentVariable("GITEE_TOKEN", "User"),
    [Environment]::GetEnvironmentVariable("GITEE_TOKEN", "Machine")
) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) } | Select-Object -First 1

$giteeTokenFile = Join-Path $env:USERPROFILE ".minusone\gitee.token"
if ((-not $giteeToken) -and (Test-Path $giteeTokenFile)) {
    $giteeToken = (Get-Content $giteeTokenFile -Raw).Trim()
}

if ($giteeToken) {
    $giteeToken = $giteeToken.Trim()
    try {
        $gtRelease = $null
        try {
            $gtRelease = Invoke-RestMethod -Method Get -Uri "https://gitee.com/api/v5/repos/gyl_coding/minus-one/releases/tags/$tag?access_token=$([Uri]::EscapeDataString($giteeToken))"
        } catch { }

        if ($gtRelease -and $gtRelease.id) {
            $gtPatchBytes = [System.Text.Encoding]::UTF8.GetBytes((@{
                access_token = $giteeToken
                tag_name     = $tag
                name         = "MinusOne $tag"
                body         = $ReleaseNotes
            } | ConvertTo-Json -Compress))
            $gtRelease = Invoke-RestMethod -Method Patch -Uri "https://gitee.com/api/v5/repos/gyl_coding/minus-one/releases/$($gtRelease.id)" -Body $gtPatchBytes -ContentType "application/json; charset=utf-8"
        } else {
            $gtPostBytes = [System.Text.Encoding]::UTF8.GetBytes((@{
                access_token     = $giteeToken
                tag_name         = $tag
                name             = "MinusOne $tag"
                body             = $ReleaseNotes
                target_commitish = "master"
            } | ConvertTo-Json -Compress))
            $gtRelease = Invoke-RestMethod -Method Post -Uri "https://gitee.com/api/v5/repos/gyl_coding/minus-one/releases" -Body $gtPostBytes -ContentType "application/json; charset=utf-8"
        }
        Write-Host ("    + Gitee 发行版已就绪: https://gitee.com/gyl_coding/minus-one/releases/tag/{0} (ID={1})" -f $tag, $gtRelease.id) -ForegroundColor Green

        $existingFiles = @()
        try {
            $existingFiles = @(Invoke-RestMethod -Method Get -Uri "https://gitee.com/api/v5/repos/gyl_coding/minus-one/releases/$($gtRelease.id)/attach_files?access_token=$([Uri]::EscapeDataString($giteeToken))")
        } catch { }

        Add-Type -AssemblyName System.Net.Http
        $http = New-Object System.Net.Http.HttpClient
        $http.Timeout = [TimeSpan]::FromMinutes(5)
        try {
            foreach ($assetPath in @($setupExe, $zipFile)) {
                $leaf = Split-Path $assetPath -Leaf
                foreach ($ef in $existingFiles) {
                    if ($ef.name -eq $leaf -and $ef.id) {
                        try {
                            Invoke-RestMethod -Method Delete -Uri "https://gitee.com/api/v5/repos/gyl_coding/minus-one/releases/$($gtRelease.id)/attach_files/$($ef.id)?access_token=$([Uri]::EscapeDataString($giteeToken))" | Out-Null
                        } catch { }
                    }
                }
                $form = New-Object System.Net.Http.MultipartFormDataContent
                $form.Add((New-Object System.Net.Http.StringContent($giteeToken)), "access_token")
                $fs = [System.IO.File]::OpenRead($assetPath)
                try {
                    $sc = New-Object System.Net.Http.StreamContent($fs)
                    $sc.Headers.ContentType = [System.Net.Http.Headers.MediaTypeHeaderValue]::Parse("application/octet-stream")
                    $form.Add($sc, "file", $leaf)
                    $resp = $http.PostAsync("https://gitee.com/api/v5/repos/gyl_coding/minus-one/releases/$($gtRelease.id)/attach_files", $form).GetAwaiter().GetResult()
                    $respText = $resp.Content.ReadAsStringAsync().GetAwaiter().GetResult()
                    if ($resp.IsSuccessStatusCode) {
                        Write-Host ("    + Gitee 发行版附件已上传: {0}" -f $leaf) -ForegroundColor Green
                    } else {
                        Write-Host ("    [警告] Gitee 附件上传返回 {0}: {1}" -f [int]$resp.StatusCode, $respText) -ForegroundColor Yellow
                    }
                } finally {
                    $fs.Dispose()
                    $form.Dispose()
                }
            }
        } finally {
            $http.Dispose()
        }
    } catch {
        Write-Host ("    [提示] Gitee Releases API 上传未成功（release 分支直连 EXE 已生效）：{0}" -f $_.Exception.Message) -ForegroundColor Yellow
    }
} else {
    Write-Host "    [提示] 未检测到环境变量 GITEE_TOKEN_MINUS_ONE，跳过 Gitee「发行版」附件上传" -ForegroundColor Yellow
}

Write-Step "双仓代码与 EXE 发布全部完成！"
