# MinusOne · 灵动负一屏

面向 Windows 10 / 11 的轻量级毛玻璃桌面小组件负一屏应用。免管理员权限、零内核驱动、零全局钩子，常驻桌面低占用，全屏办公/娱乐时鼠标移至屏幕右边缘即可丝滑唤出。

---

## 一键下载安装（Windows x64）

- **国内用户 / 小白一键安装（Gitee 发行版 & 免登录直连）**：
  - [前往 Gitee 发行版（Releases）下载 `.exe` 安装版或 `.zip` 便携版](https://gitee.com/gyl_coding/minus-one/releases)
  - [免登录直连下载 `MinusOne-Setup-win-x64.exe`](https://gitee.com/gyl_coding/minus-one/raw/release/MinusOne-Setup-win-x64.exe)（双击即可自动完成安装、创建快捷方式并启动）
  - Gitee 仓库主页：<https://gitee.com/gyl_coding/minus-one>
- **国际用户 / 开发者（GitHub Releases）**：
  - [前往 GitHub Releases 下载 `.exe` 安装版或 `.zip` 绿色便携版](https://github.com/gyl-coding/MinusOne/releases/latest)
  - GitHub 仓库主页：<https://github.com/gyl-coding/MinusOne>

> 运行环境：Windows 10 (19041+) / Windows 11 x64。若电脑尚未安装 Microsoft .NET 8 桌面运行库，安装程序会自动提示并一键代为下载安装。

---

## 核心特性

- **双模式同窗灵动切换**：
  - **桌面始终显示**：嵌入桌面图标层（`Win + D` 显示桌面不隐藏），非全屏时稳固常驻桌面；
  - **全屏右侧滑动**：使用全屏/最大化应用时，鼠标轻触屏幕最右侧边缘即可丝滑滑出，移开自动收起；
  - **游戏模式**：自动识别真实全屏游戏并静默免打扰，普通全屏软件（浏览器、IDE、播放器）正常唤出。
- **精细毛玻璃与深浅色自适应**：支持跟随系统深色/浅色主题、透明底板与小组件毛玻璃卡片，在纯白背景应用上方自动切换高对比度珍珠白材质。
- **丰富内置组件与按需 Web 插件**：
  - 内置：**时钟**、**天气**（支持点击城市名实时搜城、逐时预报、5 日温度区间条）、**系统占用**（CPU / 内存 / 实时上下行网速）、**日历**、**电量**、**专注计时**、**随手记**；
  - 插件（未放置零后台内存/CPU 占用）：**快捷启动**、**回忆相册**、**快捷开关**、**提醒事项**、**正在播放**（联动 Windows 系统媒体控制）。
- **四档尺寸与自由列宽扩展**：每个组件均支持 **细 / 小 / 中 / 大** 四种规格；支持在设置页或编辑模式左侧拉条按小组件整数倍调整列宽（非 Pro 支持 2~3 列，激活 Pro 后可根据屏幕尺寸自由扩展至 4~N 列）。
- **纯净便携存储**：配置、便签与插件默认全部保存在 `<安装目录>\Data\` 与 `<安装目录>\Plugins\`，不向系统盘散落垃圾文件。

---

## 本地构建与打包

需要安装 [.NET 8 SDK](https://dotnet.microsoft.com/download/dotnet/8.0)：

```powershell
# 调试运行
dotnet run --project .\src\MinusOne\MinusOne.csproj

# 一键发布打包（输出 dist\MinusOne\、绿色包 .zip 与独立一键安装程序 .exe）
powershell -NoProfile -ExecutionPolicy Bypass -File .\packaging\pack.ps1
```

插件开发与完整架构规范请参见 [AGENT.md](AGENT.md)。
