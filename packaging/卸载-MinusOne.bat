@echo off
chcp 65001 >nul
title 卸载 MinusOne 灵动负一屏
setlocal

echo ==================================================
echo        卸载 MinusOne 灵动负一屏
echo ==================================================
echo.
echo 将执行：停止程序、移除开机自启、删除桌面与开始菜单快捷方式。
echo 个人数据（Config\、Data\ 与 Plugins\）不会被删除。
echo.
set /p "CONFIRM=确认继续？(Y/N): "
if /i not "%CONFIRM%"=="Y" (
    echo 已取消。
    pause
    exit /b 0
)

powershell -NoProfile -ExecutionPolicy Bypass -Command ^
  "Get-Process -Name MinusOne -ErrorAction SilentlyContinue | Stop-Process -Force;" ^
  "Start-Sleep -Milliseconds 300;" ^
  "Remove-ItemProperty -Path 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run' -Name 'MinusOne' -ErrorAction SilentlyContinue;" ^
  "Remove-Item (Join-Path ([Environment]::GetFolderPath('Desktop')) 'MinusOne 灵动负一屏.lnk') -ErrorAction SilentlyContinue;" ^
  "Remove-Item (Join-Path ([Environment]::GetFolderPath('StartMenu')) 'Programs\MinusOne 灵动负一屏.lnk') -ErrorAction SilentlyContinue;"

echo.
echo 已停止程序、清除自启与快捷方式。
echo.
echo 你的数据仍在: %~dp0
echo 如需彻底卸载，直接删除整个安装目录即可。
echo.
pause
