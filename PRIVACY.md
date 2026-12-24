# 隐私政策 / Privacy Policy — MinusOne（灵动负一屏）

**生效日期 / Effective Date:** 2026-12-21

---

## 中文说明

MinusOne（灵动负一屏）尊重并保护您的个人隐私。本隐私政策说明本软件如何处理与您设备相关的数据。

### 1. 本地优先存储
- 您的个人偏好设置、组件布局、备忘录、提醒事项、剪贴板历史、本地截图与局域网快传文件均**仅存储在您的本地设备**中（Microsoft Store 商店版位于 `%LOCALAPPDATA%\MinusOne\`，独立便携版位于安装目录 `Data\`）。
- 上述任何个人数据、文件内容、剪贴板记录或截图**绝不会上传至开发者服务器或任何第三方服务器**。
- 「局域网快传」仅在您的本地局域网内进行设备间点对点传输，不经过公网中转服务器。
- 添加「屏幕时长」后，应用在本机识别前台应用，并按设置识别后台媒体播放和估算通话。当天应用名称、累计时长、分时统计和未归属时间汇总保存在本机，不上传。面板收起时继续统计，息屏或移除该组件后暂停。

### 2. 系统通知接管与媒体控制
- 非商店版可单独开启微信、钉钉、Telegram、QQ、飞书和企业微信消息接管。插件根据任务栏闪烁、Windows 通知来源或钉钉通知小窗的出现提示“有新消息”，不读取会话列表、发送人或正文，不截图。飞书、企业微信仅接收 Windows 系统通知。点击提醒时尝试激活对应应用，QQ 通过对应进程的托盘图标唤起。
- 当您启用「接管系统通知」或使用「正在播放」组件时，软件通过 Windows 官方系统接口在本地内存中读取通知展示文本、来源应用图标与系统媒体会话（SMTC）状态，用于桌面侧边栏展示与快捷控制。
- 这些数据仅驻留于本机内存并在退出时释放，不会落盘外传。

### 3. 可选联网小组件
- 仅当您将需要联网的小组件（如天气、今日热榜、每日一读、财经速览、随机画报、星座运势、极客工具的公网 IP / 短链查询）添加到面板并处于可见状态时，对应组件才会通过 HTTPS 向公开数据源获取展示信息，并在本地缓存以减少请求频率。
- 未放置到面板的小组件不会加载，也不会发起任何网络请求。

### 4. 版本与兼容性统计
- 首次安装时，软件会通过 HTTPS 发送一次匿名的版本与系统兼容性登记（包含不可逆的 SHA-256 硬件配置摘要、应用版本号、Windows 系统版本及首次安装时间），仅用于统计活跃安装与系统适配情况，**不包含任何个人身份信息、用户名、文件路径、使用行为或用户内容**。

### 5. 授权激活（离线签名与本地加密）
- 本软件免费下载与使用基础功能；若需解锁可选 Pro 进阶特性，仅在客户端本地校验离线 ECDSA P-256 签名激活码，并通过 Windows DPAPI 绑定本机加密保存于本地 `license.json`。
- **本软件不收集、不传输任何个人支付账号、银行卡号或账单记录**。

### 6. 联系我们
如对本隐私政策有任何疑问或建议，请通过以下公开仓库反馈：
- GitHub Issues: https://github.com/gyl-coding/MinusOne/issues
- Gitee Issues: https://gitee.com/gyl_coding/minus-one/issues

---

## English Version

MinusOne ("MinusOne Desktop Widgets") respects and protects your privacy. This Privacy Policy explains how the application handles data on your Windows device.

### 1. Local-First Data Storage
- Your preferences, widget layout, notes, reminders, clipboard history, screenshots, and LAN FileDrop transfers are stored **strictly locally on your device** (in `%LOCALAPPDATA%\MinusOne\` for the Microsoft Store edition, or `<InstallDir>\Data\` for the portable edition).
- None of your personal notes, files, clipboard entries, or screenshots are ever uploaded to developer servers or third-party cloud services.
- LAN FileDrop operates strictly peer-to-peer over your local area network without any cloud relay.
- When you add Screen Time, MinusOne identifies foreground apps locally and can include media playback and estimated call time. Daily app names, durations, hourly totals and unassigned time stay on your device. Tracking continues while the panel is hidden and pauses when the display is off or you remove the widget.

### 2. System Notifications & Media Control
- When you enable System Notification Takeover or use the Now Playing widget, MinusOne reads Windows notification display metadata, app icons, and System Media Transport Controls (SMTC) state locally in memory for sidebar rendering and quick controls.
- This data remains exclusively in local memory and is cleared on exit.

### 3. Optional Networked Widgets
- Only when you actively place networked widgets on your panel (such as Weather, Daily Feed, Daily Quote, Finance, Gallery Feed, Horoscope, or on-demand Public IP / URL Shortener in Quick Tools) do those widgets make HTTPS requests directly to public data sources while visible, with local caching.
- Unused widgets are never loaded and make zero network requests.

### 4. Anonymous Compatibility Registration
- On first install, the application sends a single anonymous compatibility check-in over HTTPS containing a one-way SHA-256 hardware summary, app version, Windows OS version, and initial install timestamp. It contains **no personally identifiable information (PII), usernames, file paths, behavioral telemetry, or user content**.

### 5. Licensing & Offline Activation
- MinusOne is free to download and use for core widgets. Optional Pro features are unlocked via purely offline ECDSA P-256 activation keys verified locally and protected on-device with Windows DPAPI in `license.json`.
- **MinusOne never collects, processes, or transmits any payment card details, billing records, or personal financial data.**

### 6. Contact
If you have questions regarding this Privacy Policy, please reach out via:
- GitHub Issues: https://github.com/gyl-coding/MinusOne/issues
- Gitee Issues: https://gitee.com/gyl_coding/minus-one/issues
