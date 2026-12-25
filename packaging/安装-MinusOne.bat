@echo off
chcp 65001 >nul
title MinusOne 灵动负一屏 安装程序
setlocal enabledelayedexpansion

echo ==================================================
echo        MinusOne 灵动负一屏 (v0.1.0) 安装程序
echo ==================================================
echo.
echo 所有配置、便签、授权与插件数据都保存在安装目录内：
echo   - 全局设置、组件布局、插件配置和授权: ^<安装目录^>\Config\
echo   - 数据目录: ^<安装目录^>\Data\
echo   - 插件目录: ^<安装目录^>\Plugins\
echo.

if not exist "%~dp0MinusOne-v0.1.0-win-x64.zip" (
    echo [错误] 找不到 %~dp0MinusOne-v0.1.0-win-x64.zip
    echo        请把本文件与对应版本的 ZIP 放在同一目录下。
    echo.
    pause
    exit /b 1
)

set "DEFAULT_DIR=D:\Apps\MinusOne"
set "INSTALL_DIR="
set /p "INSTALL_DIR=请输入安装目录 (直接回车默认 !DEFAULT_DIR!): "
if "!INSTALL_DIR!"=="" set "INSTALL_DIR=!DEFAULT_DIR!"

echo.
echo 正在安装到: !INSTALL_DIR! ...
echo.

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "$ErrorActionPreference='Stop';" ^
  "$src = Join-Path '%~dp0' 'MinusOne-v0.1.0-win-x64.zip';" ^
  "$dst = '!INSTALL_DIR!';" ^
  "Get-Process -Name MinusOne -ErrorAction SilentlyContinue | Stop-Process -Force;" ^
  "Start-Sleep -Milliseconds 400;" ^
  "New-Item -ItemType Directory -Force -Path $dst | Out-Null;" ^
  "Expand-Archive -LiteralPath $src -DestinationPath $dst -Force;" ^
  "$exe = Join-Path $dst 'MinusOne.exe';" ^
  "$ws = New-Object -ComObject WScript.Shell;" ^
  "$lnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'MinusOne 灵动负一屏.lnk';" ^
  "$sc = $ws.CreateShortcut($lnk); $sc.TargetPath = $exe; $sc.WorkingDirectory = $dst; $sc.IconLocation = $exe; $sc.Save();" ^
  "$sm = Join-Path ([Environment]::GetFolderPath('StartMenu')) 'Programs\MinusOne 灵动负一屏.lnk';" ^
  "$sc2 = $ws.CreateShortcut($sm); $sc2.TargetPath = $exe; $sc2.WorkingDirectory = $dst; $sc2.IconLocation = $exe; $sc2.Save();"

if errorlevel 1 (
    echo.
    echo [错误] 安装失败，请检查上面的提示信息。
    echo.
    pause
    exit /b 1
)

start "" "!INSTALL_DIR!\MinusOne.exe"

echo.
echo 安装完成并已启动 MinusOne！
echo 已在桌面与开始菜单创建快捷方式。
echo.
echo 提示：Windows 11 首次运行如出现「Windows 已保护你的电脑」，
echo       点「更多信息」→「仍要运行」即可，本程序未购买代码签名证书。
echo.
pause
