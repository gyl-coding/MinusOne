<div align="center">
  <img src="docs/assets/logo.svg" width="92" height="92" alt="MinusOne">

  <h1>MinusOne · 灵动负一屏</h1>

  <p>Windows 桌面最右侧的一块轻盈毛玻璃负一屏：时钟、天气、日历、系统占用、正在播放、剪切板、局域网快传，一屏尽收眼底。<br>
  鼠标轻扫屏幕右边缘即滑出，移开自动收起，也可以贴合桌面底层常驻。</p>

  <p>
    <a href="https://gitee.com/gyl_coding/minus-one/releases">国内下载 (Gitee)</a>
    ·
    <a href="https://gitee.com/gyl_coding/minus-one/raw/release/MinusOne-Setup-win-x64.exe">免登录直连 .exe</a>
    ·
    <a href="https://github.com/gyl-coding/MinusOne/releases/latest">GitHub Releases</a>
    ·
    <a href="#目前开放的组件与功能一览">17 款组件一览</a>
    ·
    <a href="#用户交流群">用户交流群</a>
    ·
    <a href="AGENT.md">开发文档</a>
  </p>

  <p>
    <img alt="Version" src="https://img.shields.io/github/v/release/gyl-coding/MinusOne?label=version">
    <img alt="Platform" src="https://img.shields.io/badge/platform-Windows%2010%20%2F%2011-0078D4">
    <img alt="Tauri" src="https://img.shields.io/badge/Tauri-2.0%20(Rust)-FFC131">
    <img alt="Zero Runtime" src="https://img.shields.io/badge/.NET-免运行库单文件-22C55E">
    <img alt="License" src="https://img.shields.io/badge/license-PolyForm--Noncommercial--1.0.0-blue">
    <img alt="Gitee" src="https://img.shields.io/badge/mirror-Gitee-C71D23">
  </p>

  <a href="docs/assets/hero.webp">
    <img src="docs/assets/hero.webp" width="840" alt="MinusOne 灵动负一屏在 Windows 桌面右侧展示：时钟、快捷开关、电量、天气堆叠、专注计时、正在播放黑胶歌词频谱、日历与系统占用">
  </a>

  <p>如果它帮你少按了几次 <code>Win + D</code>，欢迎点个 ⭐ <b>Star</b>。</p>
</div>

## 这是什么

MinusOne 是一款面向 Windows 10 / 11 的轻量级桌面负一屏。采用原生 Rust + Tauri v2 单文件架构，**免管理员权限、免安装 `.NET` 运行库、零内核驱动、零全局键鼠钩子**；所有小组件运行在同一容器内，面板收起后自动休眠停表——常驻桌面对续航和性能几乎零感知。

<details>
<summary><b>为什么做它</b></summary>

桌面上真正缺的不是又一个弹窗，而是一块「抬眼就能看到」的地方：几点了、今天农历和节假日、天气变化、CPU 与网速、正在播放的歌词、刚复制的剪贴板记录、手机传过来的文件。

系统自带小组件需要联网和账号且常驻广告，第三方工具动辄占用数百 MB 内存。MinusOne 把全部数据留在本地，做成免运行库、按需加载的纯净负一屏——放在屏幕最右侧，用时滑出、用完即收。

</details>

## 三种使用场景自动切换

| 场景 | 表现 |
| --- | --- |
| 平时在桌面 | 贴合桌面图标层常驻，`Win + D` 返回桌面也不会被隐藏，抬眼即看 |
| 使用全屏 / 最大化软件 | 鼠标移到屏幕最右边缘丝滑滑出，移开自动收起，无需频繁 `Alt + Tab` |
| 全屏游戏 | 自动识别真实全屏游戏并静默不打扰；浏览器、IDE、播放器等普通全屏照常唤出 |

## 堆叠、通知接管与自由定制

- **同尺寸自由堆叠**：编辑模式下将同尺寸小组件拖到一起即可合并堆叠，鼠标悬停滚轮单步平滑淡出切换，兼顾信息密度与桌面整洁。
- **Windows 系统通知接管**：可将系统通知统一收拢至负一屏与屏幕边缘毛玻璃悬浮卡片，**自动提取来源 App 原生图标**，按应用分组折叠展开，点击通知直达对应应用。
- **深浅色与微透毛玻璃**：支持深色、浅色、跟随系统三模式，以及 `0% ~ 100%` 小组件透明背景调节（默认 `10%` 轻盈微透毛玻璃），开启「透明背景」可完全隐藏底板让卡片直接悬浮于壁纸之上。
- **四档尺寸与多列扩展**：组件支持按钮换档或右下角拖拽缩放；免费版支持 2~3 列，激活 Pro 可解锁多列扩展、组件堆叠、通知分组自定义等进阶体验。

<p align="center">
  <img src="docs/assets/panel-dark.webp" width="320" alt="深色模式下的 MinusOne 负一屏">
  <img src="docs/assets/panel-light.webp" width="320" alt="浅色模式下的 MinusOne 负一屏">
</p>

<p align="center">
  <img src="docs/assets/settings.webp" width="360" alt="MinusOne 设置面板：主题、列数滑块、透明背景、组件堆叠与系统通知接管">
</p>

## 一直开着也不心疼

所有 17 款组件均为纯 Web 按需插件（`plugin.json` + `widget.js`）。未添加到面板的组件**不加载、不执行、零内存占用**；面板收起隐藏后自动暂停一切轮询与动画，日志系统仅在异常或风险点懒落盘，日常使用对磁盘与 CPU 几乎零负担。

<p align="center"><img src="docs/assets/memory.webp" width="820" alt="任务管理器低资源占用参考：空闲 CPU 趋近 0%，电源使用情况非常低"></p>

## 下载安装

1. **国内直连（推荐）**：前往 [Gitee 发行版](https://gitee.com/gyl_coding/minus-one/releases)，或直接下载一键安装程序 [MinusOne-Setup-win-x64.exe](https://gitee.com/gyl_coding/minus-one/raw/release/MinusOne-Setup-win-x64.exe)（仅约 3.8 MB，双击即装，升级自动保留配置与激活状态）。
2. **GitHub 渠道**：前往 [GitHub Releases](https://github.com/gyl-coding/MinusOne/releases/latest)，提供安装版 `.exe` 与绿色便携版 `.zip`。
3. **快速上手**：安装完成后，鼠标滑至屏幕最右边缘即可呼出；托盘左键单击开合面板，右键菜单可随时进入编辑模式、设置、查看异常日志。
4. **内置自动更新**：支持按 1 小时 / 12 小时 / 1 天自动检查新版本并静默下载，一键点击完成升级。

> 运行环境：Windows 10 (19041+) / Windows 11 x64，免安装 `.NET` 运行库，开箱即用；开机自启默认关闭，可按需在设置中开启。

<details>
<summary><b>常见问题排查</b></summary>

- **精简版系统缺少 WebView2**：Windows 10 / 11 默认内置 Edge WebView2；若极简系统缺失，安装程序会提示补充安装。
- **重复点击图标没反应**：MinusOne 为单实例应用，请查看系统托盘图标；右键「打开日志文件」可快速定位 `MinusOne.log`（仅在出现异常或警告时才会生成记录）。
- **全屏时不弹出**：全屏游戏会自动静默防打扰，可在设置中关闭「游戏模式」测试。
- **彻底卸载**：运行安装目录下的 `卸载-MinusOne.bat`，如需清空个人配置再删除目录内的 `Data\` 与 `Plugins\` 即可。

</details>

## 数据都在本地

个人设置、便签、剪贴板历史、歌词缓存与离线授权文件全部保存在安装目录的 `Data\` 下，不向系统盘散落隐私文件；Pro 授权采用纯离线 ECDSA 签名与本机 DPAPI 加密，无需联网验证。

## 目前开放的组件与功能一览

目前已全部开放 **17 款独立按需加载的小组件**，每款组件均完整适配 **细 (`148×66`) / 小 (`148×148`) / 中 (`312×148`) / 大 (`312×312`)** 四档尺寸，可自由组合摆放或同尺寸堆叠：

| 组件名称 | 支持尺寸 | 默认尺寸 | 提供的核心功能 |
| --- | --- | --- | --- |
| **时钟** | 细 / 小 / 中 / 大 | 细 | 数字与拟真表盘双模式切换，内置农历、二十四节气、多时区世界时钟与秒表 |
| **天气** | 细 / 小 / 中 / 大 | 中 | 实时温度与随天气变化的光晕渐变、逐小时预报与降水概率、未来 5 日温度区间条；支持卡片内搜城切换与点击刷新动效 |
| **日历** | 细 / 小 / 中 / 大 | 中 | 月历视图与今日高亮，内置农历、节气、法定节假日「休 / 班」角标与节假日倒计时，支持外部标准 `.ics` 日历订阅 |
| **正在播放** | 细 / 小 / 中 / 大 | 中 | 联动系统媒体会话（汽水 / 酷狗 / QQ / 网易云 / 洛雪 / Spotify / 浏览器等），支持黑胶唱片唱臂动画、底部动态音频律动频谱、本地缓存直读 + 四源在线同步歌词匹配、进度条拖拽定位与多音源历史切换 |
| **系统占用** | 细 / 小 / 中 / 大 | 中 | 零内核驱动实时监控 CPU、GPU、内存、磁盘占用及实时上下行网速与磁盘读写速率 |
| **快捷开关** | 细 / 小 / 中 / 大 | 细 | 一键切换 Wi-Fi、蓝牙、静音/音量、防休眠常亮、专注勿扰，支持一键清理内存与常用系统快捷动作 |
| **电量** | 细 / 小 / 中 / 大 | 小 | 环形展示本机电池余量、充电状态与预计续航，自动发现并翻页查看已连接蓝牙耳机、鼠标、键盘等外设电量 |
| **剪切板** | 细 / 小 / 中 / 大 | 中 | 零钩子监听系统剪切板历史（文本、图片缩略图、文件），本地保存最近 50 条记录，支持置顶与一键复制回填 |
| **局域网快传** | 细 / 小 / 中 / 大 | 中 | 兼容 LocalSend v2 协议自动发现局域网设备互传，内置手机浏览器免安装直传网页，纯局域网通信零外网上传 |
| **专注计时** | 细 / 小 / 中 / 大 | 小 | 交互式番茄专注计时器（左键开始 / 暂停、右键重置），支持自定义时长、循环轮次统计与到期通知提醒 |
| **提醒事项** | 细 / 小 / 中 / 大 | 中 | 轻量待办清单，支持快速添加、定时提醒、点击勾选完成与本地自动持久化 |
| **备忘录** | 细 / 小 / 中 / 大 | 中 | 桌面快速便签本，输入内容防抖自动落盘到本地独立配置，小尺寸自动切换清爽预览 |
| **回忆** | 细 / 小 / 中 / 大 | 大 | 读取本地「图片\MinusOne」或自定义精选照片生成圆角回忆墙，定时柔和轮播并生成本地缩略图缓存 |
| **快捷启动** | 细 / 小 / 中 / 大 | 小 | 常用应用、文件夹、网址桌面宫格入口，自动提取高清原生应用图标，点击一键直达 |
| **截图工具** | 细 / 小 / 中 / 大 | 中 | 区域与全屏截图、自动滚动无缝长截图拼接、标注、复制、保存，以及固定到桌面贴图与本地 GIF 录屏 |
| **计算器** | 细 / 小 / 中 / 大 | 小 | 四则运算、括号、百分号、键盘输入、历史记录，递归下降解析零 eval |
| **取色器** | 细 / 小 / 中 / 大 | 小 | 屏幕像素放大镜取色，HEX/RGB 一键复制与最近色卡 |

<p align="center">
  <img src="docs/assets/d-weather.webp" width="265" alt="天气组件：逐小时预报、降水概率与明天概览">
  <img src="docs/assets/d-sys.webp" width="265" alt="系统占用组件：CPU/内存环形与实时网速">
  <img src="docs/assets/d-music.webp" width="265" alt="正在播放大组件：黑胶唱臂、同步歌词与动态音频频谱">
</p>

## 用户交流群

欢迎进群反馈问题、分享桌面搭配或提出新组件想法，也可以直接加作者微信或提交 Issue。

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

<p align="center"><sub>微信群二维码存在有效期限制，若过期请在 <a href="https://github.com/gyl-coding/MinusOne/issues">GitHub Issues</a> 或 <a href="https://gitee.com/gyl_coding/minus-one/issues">Gitee Issues</a> 留言更新。</sub></p>

## 参与贡献与许可

- 想开发自定义小组件或参与项目共建，请查阅 [开发与插件架构规范（AGENT.md）](AGENT.md)。
- 本项目基于 [PolyForm Noncommercial License 1.0.0](LICENSE) 非商用源码公开协议发布：允许个人免费使用、学习研究与提交社区插件 PR；严禁未经作者书面授权的任何商业使用、收费分发、倒卖安装包或移除授权校验二次分发。
