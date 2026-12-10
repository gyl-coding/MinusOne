<div align="center">
  <img src="docs/assets/logo.svg" width="92" height="92" alt="MinusOne">

  <h1>MinusOne · 灵动负一屏</h1>

  <p>Windows 桌面最右边的一块玻璃：时钟、天气、系统占用、正在播放、待办，一屏都在。<br>
  鼠标扫到屏幕右边缘就滑出来，移开就自己收起。</p>

  <p>
    <a href="https://gitee.com/gyl_coding/minus-one/releases">下载安装</a>
    ·
    <a href="https://gitee.com/gyl_coding/minus-one/raw/release/MinusOne-Setup-win-x64.exe">免登录直连 .exe</a>
    ·
    <a href="https://github.com/gyl-coding/MinusOne/releases/latest">GitHub Releases</a>
    ·
    <a href="https://github.com/gyl-coding/MinusOne/issues">反馈问题</a>
    ·
    <a href="#用户交流群">用户交流群</a>
    ·
    <a href="AGENT.md">开发文档</a>
  </p>

  <p>
    <img alt="Version" src="https://img.shields.io/github/v/release/gyl-coding/MinusOne?label=version">
    <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%2010%20%2F%2011-0078D4">
    <img alt="Tauri" src="https://img.shields.io/badge/Tauri-2.0%20(Rust)-FFC131">
    <img alt="WebView2" src="https://img.shields.io/badge/UI-WebView2%20glass-2E7DF6">
    <img alt="License" src="https://img.shields.io/badge/license-AGPL--3.0-blue">
    <img alt="Gitee" src="https://img.shields.io/badge/mirror-Gitee-C71D23">
  </p>

  <a href="docs/assets/hero.webp">
    <img src="docs/assets/hero.webp" width="820" alt="MinusOne 在 Windows 桌面右侧：时钟、天气、系统占用、正在播放、电量、回忆相册与快捷开关小组件">
  </a>

  <p>如果它帮你少按了几次 <code>Win + D</code>，欢迎点个 ⭐ <b>Star</b>。</p>
</div>

## 这是什么

MinusOne 是一条常驻在 Windows 桌面右侧的负一屏。它不抢窗口、不开一堆小面板，收起时你几乎感觉不到它在；要用的时候鼠标撞一下屏幕右边缘，玻璃面板就滑出来，移开自动缩回去。

免管理员权限、零内核驱动、零全局键鼠钩子，所有小组件跑在同一个容器里，收起后不再刷新——所以它敢一直开着。

<details>
<summary><b>为什么做它</b></summary>

桌面上真正缺的不是又一个窗口，而是一块「抬眼就能看到」的地方：几点了、今天几号、CPU 和网速怎么样、这首歌叫什么、接下来要做什么。

Windows 的桌面小组件要联网、要微软账号、还会自己弹出来；第三方工具动辄常驻几百兆。于是做了一个足够轻、数据全在本地、只在你想看的时候出现的东西——放在屏幕最右侧，用完就消失。

</details>

## 它有三个身份

同一个面板，按你当前在干什么自动切换。

| 场景 | 行为 |
| --- | --- |
| 平时用电脑 | 嵌在桌面图标层，`Win + D` 显示桌面也不会被盖住，眼睛扫一眼就够 |
| 全屏 / 最大化的软件 | 鼠标移到屏幕最右边缘滑出，移开自动收起，`Alt + Tab` 都不用按 |
| 全屏游戏 | 自动识别真实全屏游戏，静默不打扰；浏览器、IDE、播放器这类普通全屏照常唤出 |

也可以在设置里把它固定住：**浮动**（跟着鼠标）、**固定**（贴边不动）、**置顶**（盖在所有窗口上）。

## 一屏放得下的日常

七个内置组件，加上五个按需加载的插件，都能放在同一块面板上。

**内置**：时钟 · 天气 · 系统占用 · 日历 · 电量 · 专注计时 · 随手记

**插件**：快捷启动 · 回忆 · 提醒事项 · 快捷开关 · 正在播放

天气可以点城市名当场搜城，带逐时预报和未来五天的温度区间条；系统占用只读普通权限的 Win32 接口，就能画出 CPU、内存和实时上下行网速；电量环形显示余量，顺手给出还能用多久；专注计时是标准番茄钟，左键开始暂停、右键重置。

<p align="center">
  <img src="docs/assets/d-weather.webp" width="252" alt="天气组件：城市、当前温度、最高最低温">
  <img src="docs/assets/d-sys.webp" width="252" alt="系统占用组件：CPU 与内存环形、实时网速">
  <img src="docs/assets/d-music.webp" width="252" alt="正在播放组件：封面、进度、上一首下一首">
</p>

## 深色、浅色，还有透明

跟随系统，或者自己在深色 / 浅色之间切。组件用不透明实色加半透明描边，背后是系统原生的 Acrylic 与 DWM 投影；开了「透明背景」，底板会完全消失，只剩卡片贴在壁纸上。

<p align="center">
  <img src="docs/assets/panel-dark.webp" width="330" alt="深色模式下的 MinusOne 面板">
  <img src="docs/assets/panel-light.webp" width="330" alt="浅色模式下的 MinusOne 面板">
</p>

## 每个组件都能自己定尺寸

四档规格：**细**（横向胶囊）、**小**、**中**、**大**。编辑模式下拖右下角就能换档，拖面板左边缘可以按整列吸附着改宽度。

免费版最多 3 列，激活 Pro 后可以一直拉到这块屏幕能放下的最大列数。Pro 只加这一个上限，组件和插件都不做功能阉割。

<p align="center"><img src="docs/assets/settings.webp" width="330" alt="MinusOne 设置面板：主题模式、透明背景、列参考线、面板固定方式、自动隐藏、游戏模式、开机自启"></p>

## 一直开着也不心疼

插件是纯 Web 插件（`plugin.json` + 一个 `widget.js`），不编译 DLL。没放到面板上的插件只读一次清单，**不加载、不执行**；面板收起时所有组件收到 `OnDeactivated()`，定时器和轮询全部停掉——放着不动，它就是一张图。

在任务管理器里按 minusone 筛一下，就剩两行：主程序 34MB、WebView2 管理器 107MB；CPU 0.3%，闲置时磁盘读写 0MB/秒，GPU 基本不动，电源使用情况是「非常低」。

<p align="center"><img src="docs/assets/memory.webp" width="820" alt="任务管理器按 minusone 筛选：MinusOne 34.1MB、WebView2 管理器 107.5MB，CPU 均为 0.3%，磁盘 0MB/秒，电源使用情况非常低"></p>

## 下载安装

1. 国内直连：[Gitee 发行版](https://gitee.com/gyl_coding/minus-one/releases)，或直接点 [MinusOne-Setup-win-x64.exe](https://gitee.com/gyl_coding/minus-one/raw/release/MinusOne-Setup-win-x64.exe)（双击装好，自动建快捷方式并启动）。
2. 国际 / 开发者：[GitHub Releases](https://github.com/gyl-coding/MinusOne/releases/latest)，提供安装版 `.exe` 与绿色便携版 `.zip`。
3. 装好后面板就在屏幕右侧，鼠标扫到右边缘即可唤出。托盘图标左键单击开合面板，右键菜单里有编辑模式、设置与 Pro 激活、日志文件。
4. 内置更新检查（1 小时 / 12 小时 / 1 天可选）：发现新版本会静默下载，点一下装好重启即可。

开机自启默认是关的，想要的话在设置里自己勾。运行环境需要 Windows 10 (19041+) 或 Windows 11 x64；基于原生 Tauri (Rust) 构建，免安装 .NET 运行库，下载即可直接运行。

<details>
<summary><b>装不上 / 打不开怎么办</b></summary>

- **精简版系统缺少 WebView2**：Windows 10 / 11 默认自带 Microsoft Edge WebView2；若使用极端精简版系统缺失该组件，一键安装程序会自动补充（约 1.7 MB）。
- **点了没反应**：MinusOne 是单实例的，先看托盘有没有图标；托盘菜单里「打开日志文件」会直接定位到 `MinusOne.log`，最近的启动、插件加载、授权结果都在里面。
- **面板不弹出**：全屏游戏会自动静默，可以先把「游戏模式」关掉试试；另外检查设置里的固定方式是不是被改成了「固定」。
- **想彻底删掉**：卸载后数据还留在安装目录的 `Data\`、`Plugins\` 下，手动把整个目录删掉就干净了。

</details>

## 数据都在本地

配置、便签、授权文件全部放在安装目录的 `Data\`，插件放在 `Plugins\`，不往系统盘散落。Pro 激活码是离线的 ECDSA 签名令牌，只在本机用 DPAPI 加密保存并绑定机器指纹，拷到别的电脑上解不开——也因此不需要联网验证。

## 用户交流群

用久了想吐槽、碰到问题想找人问、或者想看下一版先做什么，都可以进群；不想进群也可以直接加作者微信。

<table align="center">
  <tr>
    <td align="center">
      <img src="webui/assets/qr-group.png" width="240" alt="MinusOne 微信用户交流群二维码"><br>
      <b>用户交流群</b>
    </td>
    <td align="center">
      <img src="webui/assets/qr-author.png" width="240" alt="作者微信二维码"><br>
      <b>作者微信</b>
    </td>
  </tr>
</table>

<p align="center"><sub>微信群二维码有有效期（微信的限制），失效了就在 <a href="https://github.com/gyl-coding/MinusOne/issues">Issue</a> 里说一声，我会重新贴一张。</sub></p>

也欢迎直接提 [GitHub Issue](https://github.com/gyl-coding/MinusOne/issues) 或 [Gitee Issue](https://gitee.com/gyl_coding/minus-one/issues)，能复现的问题在 issue 里跟更好追溯。

<details>
<summary><b>参与开发</b></summary>

架构红线、插件开发规范、网格布局常量、构建打包与双仓发布流程，都写在 [AGENT.md](AGENT.md) 里。

```powershell
# 调试运行（需要 Rust 工具链）
cargo run --manifest-path .\src-tauri\Cargo.toml --bin MinusOne

# 一键打包：dist\ 下的绿色包与免运行库一键安装程序
powershell -NoProfile -ExecutionPolicy Bypass -File .\packaging\pack.ps1
```

新增组件一律按 Web 插件写：在 `plugins\<Name>Plugin\` 放 `plugin.json` 和 `widget.js`，导出 `mount(el, ctx)` 即可，不需要 `.csproj`。

</details>

## 许可

[AGPL-3.0](LICENSE)。可以自由使用、修改、分发；如果你把它改成了网络服务，也需要开源你的改动。
