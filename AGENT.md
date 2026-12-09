# AGENT.md — MinusOne 项目开发与架构规范

## 1. 项目概述
**MinusOne（灵动负一屏）** 是一款面向 Windows 11 的轻量级毛玻璃桌面小组件侧边栏应用：
- 鼠标移至屏幕右侧边缘自动滑出，也可固定在桌面底层（`Win+D` 不隐藏）或置顶固定。
- 面板宽度按最小组件边长的整数倍吸附（1~5 列），组件支持小 (`1×1`)、中 (`2×1`)、大 (`2×2`) 三种规格。
- 技术栈：**C# / .NET 8 原生桌面壳 + 单实例透明 WebView2（HTML/CSS iOS 液体毛玻璃渲染层）+ Win11 原生 DWM Acrylic + MSIX 商店兼容架构**。
- 视觉参考稿：[design/preview.png](design/preview.png) 与 [design/index.html](design/index.html)。

---

## 2. 不可违背的架构与合规红线

### 2.1 纯净与低权限原则
- **免管理员权限**：`app.manifest` 必须保持 `requestedExecutionLevel level="asInvoker"`，严禁启动请求 UAC 提权。
- **零内核驱动**：系统状态监控（CPU、内存、网速、电量）仅使用普通用户权限的 Win32 API（`GetSystemTimes`、`GlobalMemoryStatusEx`、IP Helper、`SystemInformation.PowerStatus`）。**禁止**为读取硬件温度引入 WinRing0 等内核驱动。
- **无全局低级钩子**：禁止使用 `WH_MOUSE_LL` 等全局鼠标/键盘钩子。右侧贴边触发必须通过 `EdgeTriggerWindow`（边缘隐形窗口）实现。

### 2.2 数据存储与 Microsoft Store / MSIX 兼容规范
- **双模式存储策略（经由 `IStorageService` 统一管理）**：
  - **独立安装 / 便携版（非 MSIX 且安装目录可写）**：所有用户数据（`settings.json`、`license.json`、便签）统一放在 **`<安装目录>\Data\`**，所有插件统一放在 **`<安装目录>\Plugins\`**，不向 C 盘或系统目录散落文件。
  - **MSIX 商店版 / 只读目录**：MSIX 安装在只读的 `WindowsApps` 目录时，`StorageService` 自动切换至 `ApplicationData.Current.LocalFolder`，用户插件目录切换至 `LocalFolder\Plugins\`。
- **合规开机自启**：所有自启逻辑必须经由 `IStartupService`（MSIX 下使用 `StartupTask`，任务 ID 为 `MinusOneStartupTask`；非打包回退 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`）。**严禁默认开启开机自启**，必须由用户主动勾选。
- **禁止商店版自更新**：后期构建商店版时需屏蔽任何内置下载 EXE 覆盖更新的功能（更新统一走商店渠道）。
- **打包模板**：MSIX 清单模板位于 `packaging/Package.appxmanifest.template`（已声明 `runFullTrust` 与 `windows.startupTask`）。

### 2.3 商业化与授权（微信二维码 + 离线签名激活码）
- 商业化不绑定微软商店内购，统一通过 `ILicenseService` 实现**微信扫码支付 → 激活码激活**流程。
- **授权为纯离线 ECDSA P-256 签名令牌**（`src/MinusOne.Licensing`）：
  - 载荷 16 字节（版本 / 权限位 / 生效时间 / 兑换截止 / 序列号 / 有效期天数）+ 64 字节签名，Base32 编码为 **128 字符**，字母表剔除 `I O 0 1` 防抄错。
  - 客户端**只内置公钥**（`LicenseKeys.PublicKeyBase64`），私钥只在签发机 `%USERPROFILE%\.minusone\private.pem`。**私钥严禁入库、严禁进构建产物、严禁进 CI 日志**。
  - 公钥与 `alg` 必须写死：**绝不允许从激活码里读取公钥或算法**（否则等于攻击者自带钥匙）。
  - 签名用固定长度格式：`SignData(..., DSASignatureFormat.IeeeP1363FixedFieldConcatenation)`，64 字节，不要用默认 DER。
- **有效期语义**：`exp` = **兑换截止时间**（默认「签发日 + 1 年」，可用 `-Exp` 覆盖、`-Exp 0` 表示不限；超过后无法再激活，报"激活码已过期"），激活成功后许可**永久有效**（`TermDays = 0`）。`term` 字段已预留，将来改订阅制（激活后 N 天失效）不必换格式。
- **存储与绑定**：`license.json` 只存 DPAPI 密文（`DpapiProtector`，附加熵 = 机器指纹），并绑定 `HKLM\SOFTWARE\Microsoft\Cryptography\MachineGuid`（`MachineIdentity`）。拷贝到其它机器解密即失败。
- **时间回拨防护**：密文内记录 `LastSeenUtc`，若系统时间早于该值 5 分钟以上，以记录时间为准再验签，防止改表复活过期码。
- **序列号吊销**：`LicenseKeys.RevokedSerials` 按版本更新下发，用于回收泄露或退款的码。
- **已知边界（勿误解为 bug）**：开源 + 纯离线 + 码可分享，意味着①任何人可删掉客户端校验行并重编译，②码本身可转发。签名只保证"无法凭空伪造有效码"，不保证"无法破解"。真要防分享需联网激活，属后续可选增强。
- **暂不做闭源二进制分发**：插件体系已统一为 Web 插件，把 Pro 组件改成 DLL 需要重建程序集宿主链路、放弃现有 Web 视觉体系、并冻结 SDK 契约，成本远高于收益。当前商业保护定位为"防君子不防小人"：正版用户不折腾，盗版用户有摩擦即可。因此**本期不为闭源目的恢复 DLL 通道**；若后续确有需要，按上述代价重新评估。
- **签发**：`packaging\sign-license.ps1 -Sn <8位HEX> [-NotBefore 日期] [-Exp 日期] [-Out 文件]`（`-Exp` 省略即一年）；首次使用先 `dotnet run --project tools\LicenseSigner -- genkey` 并离线备份私钥。

### 2.4 版权与品牌红线
- **禁止打包苹果版权资源**：严禁将 `SF Pro`、`PingFang` 等字体文件或苹果官方图标打包进项目。
- **命名与文案中性化**：代码、界面文案、商店描述中不使用 `macOS`、`Apple`、`iOS` 等商标词；字体使用 Windows 原生 `Segoe UI Variable` / `Microsoft YaHei UI` 或免费商用开源字体（如 `Inter`、`MiSans`）。

### 2.5 调试日志
- 统一走 `MinusOne.Services.Log`，**不要直接用 `File.AppendAllText` 写日志**。
- 位置：优先 `<安装目录>\MinusOne.log`；安装目录不可写（MSIX `WindowsApps` / Program Files）时自动回退到 `IStorageService.DataDirectory`。
- 体积：单文件硬上限 **3MB**。超限时丢弃前半段、保留最近约 1.5MB（对齐行首，不会切断 UTF-8 字符），磁盘占用恒定不超过 3MB，不产生 `.1/.old` 备份文件。
- 任何写入异常都静默丢弃，日志**绝不允许影响主流程**；同理，日志只用于排障，不得作为业务状态来源。
- 已接入（面向排障，不是流水账）：
  - 启动/退出、PID、命令行参数、安装目录与数据目录
  - **单实例拦截**（第二个进程也会写日志 —— 否则"点了没反应"完全无从查起）与唤醒失败原因
  - 插件发现：总数、清单解析失败、缺 `id`、`webEntry` 文件缺失
  - 授权加载结果与失败原因、激活成功/失败
  - WebView2 初始化失败、壁纸目录挂载失败、启动外部目标失败
  - `OnWebMessageReceived` 处理失败（"某功能点了没反应"的常见根因）
  - 三处全局异常兜底：UI 线程 / 应用域 / 未观察任务
- **WebUI 侧异常也要落日志**：`app.js` 的 `window.onerror` 与 `unhandledrejection` 通过
  `postHost({type:"clientError"})` 回传，C# 侧 `LogClientError()` 统一写入；插件 `import()` 失败也会带上插件 id 上报。
  上报做去重（同一条 5 秒内只报一次）并限制总条数（50），避免报错刷屏把日志撑爆。
- 托盘菜单「打开日志文件」直接在资源管理器中定位该文件，便于让用户导出。
- `MinusOne.log*` 已在 `.gitignore` 中，`pack.ps1` 打包前也会从产物里删除。

---

## 3. 低资源占用与插件按需加载规范（常驻桌面核心）
- **单进程单容器**：所有小组件必须在同一个 `SidebarWindow` 内作为子控件渲染，禁止为每个小组件创建独立进程或独立窗口。
- **新增组件一律采用插件化架构（当前仅 Web 插件，无 DLL 通道）**：
  - 源码统一放在仓库根目录 `plugins\<PluginName>\`，只包含 `plugin.json` + `widget.js` ES 模块，**不需要 `.csproj`、不编译 `.dll`**。
  - 运行期扫描两个插件目录：内置随包目录 `<AppDir>\Plugins\` 与用户可写目录 `%LOCALAPPDATA%\MinusOne\Plugins\`（MSIX 兼容）。
  - **未放置不加载（零后台占用）**：`WidgetPluginManager` 仅解析 `plugin.json` 元数据，用于在选择列表展示全部组件，**绝不执行任何 JS**。
  - **按需加载与即时卸载**：仅当用户将某插件放置到负一屏时，`app.js` 才按需 `import()` 其 `widget.js` 并调用 `mount()`；该插件在负一屏的所有实例被移除后立即调用 `unmount()` 并释放模块引用。
  - **`MinusOne.Sdk` 中的 `IWidgetPlugin` / `IWidgetContent` 与 `plugin.json` 的 `assembly` / `entryType` 字段是历史遗留**：主程序已无任何代码发现或加载程序集（`AssemblyLoadContext` 零引用）。新增组件不要按 DLL 方式写，写了也不会被加载。若要恢复二进制插件通道需重新实现宿主链路，见 §2.3 末尾关于闭源边界的说明。
- **可见性驱动休眠（0% 空闲 CPU）**：
  - 每个小组件必须实现 `IWidgetContent`（`OnActivated()` / `OnDeactivated()`）。
  - 面板收起隐藏时，必须调用所有组件的 `OnDeactivated()` 停止一切定时器与数据轮询；滑出时再调用 `OnActivated()` 立即刷新。
- **杜绝常驻 60fps 循环**：仅在数据变化或播放交互动画时触发重绘，环形图表等优先使用轻量化 `DrawingContext` 自绘（如 `RingGauge`）。

---

## 4. 新增小组件开发规范（强制 Web 插件化）
**所有后续新增的小组件，一律按独立 Web 插件放在 `plugins\<Name>Plugin\` 目录：**

1. **存放目录**：
   - 源码目录：`plugins\<Name>Plugin\`（只需 `plugin.json` + `widget.js` ES 模块，无需 `.csproj` 编译）。
   - 运行目录：打包后部署到 `<AppDir>\Plugins\<Name>\`（便携模式下用户也可直接放进 `<安装目录>\Plugins\`，热刷新即生效）。
2. **必须提供 `plugin.json` 清单**（选择列表只读此文件，不加载 JS）：
   ```json
   {
     "id": "plugin.example",
     "name": "示例组件",
     "description": "一句话功能说明",
     "version": "1.0.0",
     "author": "MinusOne Studio",
     "defaultSize": "Small",
     "isProOnly": false,
     "webEntry": "widget.js"
   }
   ```
3. **入口契约 (`widget.js`) 与零后台占用铁律**：
   - 导出 `export function mount(el, ctx)`，返回 `{ updateTelemetry?(t, cpuHistory), unmount?() }`。
   - **未放置到负一屏时**：仅读取 `plugin.json` 在组件库展示「插件 · 未加载」，**不动态 `import()` 也不执行任何代码（0 内存 / 0 CPU）**。
   - **放置到负一屏时**：`app.js` 按需 `import("https://plugins.minusone.local/<Slot>/widget.js")` 并调用 `mount(el, ctx)`；移除最后一个实例时立即调用 `unmount()` 并释放模块引用。
   - 必须适配 `data-size="Slim|Small|Medium|Large"` 四档形态与深浅色 CSS 变量（`--text`, `--text-2`, `--widget-bg` 等）。

---

## 5. 视觉与网格布局规范
- **网格常量（DIP 设备无关像素，严禁硬编码物理像素）**：
  - 最小单元 `Unit = 148`，半行单元 `HalfRowUnit = 66`
  - 组件间距 `Gap = 16`
  - 面板内边距 `Pad = 22`（与 `design/index.html` 的 `--pad` 一致）
  - 支持列数：最小 `2` 列（设置页「组件列」采用滑动条调节）；**非 Pro 用户仅 `2, 3` 列可选（滑向或点击 `4~N` 列自动回弹至 `3` 列并提示需开通 Pro）**，**激活 Pro 后支持 `2~N` 列自由滑动选择或按小组件整数倍向左拖动扩展**（`N` 根据当前屏幕分辨率与缩放尺寸自动计算最大可显示列数）
  - 宽度公式：`Width = Cols × 148 + (Cols - 1) × 16 + 2 × 22`（2列356 / 3列520 / 4列684 / 5列848 / ...）
- **组件尺寸**：`Slim`（横向胶囊 `148×66`，两个胶囊垂直堆叠 = 1 个 `Small`）、`Small (148×148)`、`Medium (312×148)`、`Large (312×312)`。
- **材质与主题（不透明实色 + 系统 Acrylic 外壳）**：
  - 卡片背景为**不透明实色**（深 `#1e1f25` / 浅 `#ffffff`），圆角 `22px`（`Slim` 胶囊 `26px`），`.5px` 描边（深 `rgba(255,255,255,.07)` / 浅 `rgba(0,0,0,.05)`）+ `inset 0 .5px` 顶部高光；**两种背景模式下卡片完全一致，任何模式都不得让卡片变半透明**。
  - 面板底板（窗口背景）：非透明模式为不透明实色（深 `#15161a` / 浅 `#f2f3f7`）+ 系统 Acrylic + DWM 投影；透明模式底板完全不存在。
  - 深色 / 浅色 / 跟随系统三模式通过 `IThemeService` 切换；设置中支持「透明背景」与「游戏模式」（全屏游戏时不弹出，普通全屏应用正常弹出）。
  - **「透明背景」边界（不得回退）**：只影响**窗口底板**（面板填充透明、描边 0、DWM backdrop 关闭、边框色 none），即"组件之间"以及"组件与面板边框之间"的缝隙直接透出桌面；**严禁**改变卡片自身背景，卡片在两种模式下必须完全一致。**默认开启**（与 `design/index.html` 一致：无底板、卡片直接浮在桌面）。底板只在**编辑态 / 设置弹层**时由 `.panel.plate` 浮出（浅色底板 + 投影），日常态不绘制。窗口与组件背景是两件事，不要混为一谈。
  - **伪液态玻璃（设置 →「小组件透明背景」，`0~100%` 滑动调节，`0` 即关闭，默认 `0`）**：开启（`> 0%`）后卡片按百分比平滑过渡为毛玻璃至全透，实现方式是**在页面内复刻一层壁纸**，不是 `backdrop-filter`：
    1. `Win32Interop.GetWallpaperPath()`（`SPI_GETDESKWALLPAPER`）取壁纸路径，`SetVirtualHostNameToFolderMapping("wallpaper.minusone.local", 壁纸目录)` 挂给页面；
    2. `SidebarWindow.BuildWallpaperInfo()` 下发 `{ url, screenW, screenH, x, y, style, tile }`（`x/y` 为停靠后的窗口屏幕坐标，`style` 读注册表 `WallpaperStyle`：10 填充 / 6 适应 / 2 拉伸 / 0 居中）；
    3. `app.js` 按 `cover` 语义算出实际铺图尺寸与居中偏移，写入 `--wall-*`；`.glass-layer`（`inset: -80px` 给模糊留余量）用 `filter: blur(26px) saturate(1.75) brightness(.92)` 整层模糊一次，再用 `mask` 只保留卡片矩形 → 缝隙仍是真透明（浮动/置顶时不会盖住后面的窗口）；
    4. 卡片只叠着色玻璃（深 `rgba(18,18,23,.46)` / 浅 `rgba(255,255,255,.52)`）+ `--glass-sheen` 对角高光 + 上缘 `inset 0 1px` 强高光 + 左右 1px 色散（红/蓝各 .07）做厚度感。
    - **禁止用 `backdrop-filter`**：本项目的层级组合下它会被合成器丢弃（`getComputedStyle().backdropFilter` 为空串），卡片的模糊必须来自 `.glass-layer` 自身。`mask` 的坐标以 `.glass-layer` 自身 rect 为原点（含 -80px 溢出），在 `layout()` 末尾由 `syncGlassMask()` 重算。
    - 取不到壁纸（纯色桌面 / 幻灯片）时 `data-wallpaper="0"`，着色加重到 `.76/.84` 保证可读；非透明模式 / 编辑态 / 设置态壁纸层一律 `opacity: 0`。
  - **窗口边距**：`EdgeMarginRight = 12`、`EdgeMarginTop = 20`、`EdgeMarginBottom = 12`（相对 `SystemParameters.WorkArea`），失效区域仅覆盖最右侧，最大化窗口的关闭按钮位于顶部 40px 内，顶部不要再低于 20。
  - **底部裁剪规则**：滚动区视口内**只显示能完整显示的卡片**。`SidebarWindow.ApplyViewportClipping()` 用 `TransformToAncestor` 换算卡片在视口中的位置，任何超出视口的卡片置 `Visibility.Hidden`（保留布局位），滚动/尺寸变化时重算。禁止再出现"最下面只露一条线的卡片"。
  - 顶部无标题栏；操作栏位于最底部（编辑 / 设置 / 未激活），仅鼠标位于 MinusOne 区域时滑出显示，离开自动隐藏。
  - 「未激活」按钮用 `body:not([data-license="pro"])` 控制显隐 —— **不要改成 `body[data-license="free"]`**：
    宿主若没能及时下发状态，按钮会整块消失（真实踩过）。编辑态隐藏；桌面常驻态**不再隐藏**（与编辑/设置一致）。
    **按钮背景、边框及悬停/选中样式与「编辑」「设置」按钮保持完全一致**（统一使用 `--dock-solid` / `--dock-bd`，选中态仅文字变强调色）。
  - 点击「未激活」打开独立的激活弹层（`#licenseSheet`），内含激活码输入与三个二维码（收款 / 入群 / 作者微信）。
  - **Pro 卡片只有一份模板**：`<template id="licCardTemplate">` + `mountLicenseCards()` 克隆挂载到两处 ——
    设置页底部（`#settingsLicHost`）与激活弹层（`#licenseHost`）。两处外观一致、状态同源（`syncLicenseCards()`），
    新增字段或改文案只改模板与这一个函数，不要再复制一份 HTML。
  - 已激活态（`body[data-license="pro"]`）：两处都隐去输入行，只留标题、徽章、描述、三个二维码。
  - 面板没有独立的「收起」按钮，收起依赖自动隐藏 / 失焦 / Esc。
- **窗口固定模式（`PinMode`）**：
  - `Floating`：贴边滑出，失焦自动收起。
  - `DesktopLayer`：挂接桌面底层（`Progman` + `HWND_BOTTOM`），普通窗口在其上方，按 `Win+D` 不被隐藏。
  - `AlwaysOnTop`：置顶常驻屏幕右侧。

### 5.1 UI 实现约定（对齐 design/index.html，禁止视觉回退）
- **图标**：一律用 `src/MinusOne/UI/Icons.cs` 的 24×24 描边几何，经 `Icons.Create(...)` 生成 `Viewbox`；颜色只允许通过主题资源键驱动（`TextSecondaryBrush` / `AccentBrush` / `Icons.CreateWhite`）。**严禁**在按钮或标题里用 emoji 与字体符号（✎ 📌 ⚙ × 📂 ✨ 💎 ⚡ 📝）——它们在 WPF 里字号、基线、颜色都不可控。
- **按钮样式**：标题栏图标按钮 `IconButtonStyle`，抽屉次级按钮 `SoftButtonStyle`，主按钮 `AccentButtonStyle`，分段选择 `SegButtonStyle`，开关 `SwitchCheckBoxStyle`；全部定义在 `Themes/Controls.xaml`。不要在 code-behind 里手搓 `ControlTemplate`。
- **外壳**：面板圆角 `ShellRadius = 28`（`WindowChrome.CornerRadius` 同步），卡片 22；shell 必须用 `RectangleGeometry` 做圆角裁剪，并叠一层在 34% 处淡出的白色 sheen。
- **卡片**：背景用 `WidgetBackgroundBrush`（纵向渐变），顶部 1px `CardHighlightBrush` 高光；`DropShadowEffect` 只在 hover 时挂载（`WidgetCard.SetHoverLift`），常态零 GPU 开销。
- **滚动区**：`ScrollViewer` 挂底部 6% 的 `OpacityMask` 渐隐，暗示列表可继续滚动。
- **UI 自检（无需真机截图）**：
  ```powershell
  MinusOne.exe --render=design/render.png --theme=dark --cols=3 [--edit] [--settings] [--scale=2] [--height=520]
  # 形态矩阵：--forceSize=slim|small|medium|large   --only=clock,weather（逗号分隔）  --probe（导出布局盒模型到同名 .txt）
  ```
  该开关只在带 `--render=` 时生效，离屏渲染面板为 PNG 后进程立即退出，不影响正常启动。`--render --theme=light` 会铺浅色壁纸，用来判断浅色主题半透明卡片是否发死白。`--height` 小于内容高度时，落在视口外的卡片会被 `ApplyViewportClipping()` 整体隐藏（只显示能完整显示的卡），这不代表组件溢出。
- **微信二维码资源（`WebUI/assets/`）**：`qr-pay.png` / `qr-group.png` / `qr-author.png`，尺寸 600×600、四周留白静区。
  这三个文件**已被 `.gitignore` 排除**（含个人微信与收款码，仓库公开即泄露），只在本地存在并随 `pack.ps1` 进入 `dist`；
  新克隆仓库需自行补图，缺图时界面回落到占位卡片，不会报错。

### 5.2 组件四形态（`ApplySize` 必须写全）

`IWidgetSize` 四档：`Slim 148×66`（胶囊，圆角 26）、`Small 148×148`、`Medium 312×148`、`Large 312×312`。**每个组件都必须在 `ApplySize` 里给出四个分支**，缺一个就会出现"拉伸即崩"。

| 形态 | 布局策略 | 内边距 | 主字号 | 说明 |
|---|---|---|---|---|
| Slim | 单行横向：图标/环 + 一到两段文字 | 12~14 × 6~9 | 11~13 | 隐藏进度条、页脚、时间轴；文字必须 `TextTrimming` |
| Small | 竖向紧凑：标题 + 主体（+ 可选 1 行） | 14 | 11~12 | 隐藏辅助信息，环 ≤ 48 |
| Medium | 横向铺开：左主体 + 右辅图 | 16 | 11~13 | 保留页脚/次要行 |
| Large | 撑满：主体放大 + 追加信息 | 18~22 | 13~16 | 允许居中留白，但不能有整块空白；可加环形尺寸、额外的行、页脚 |

必须遵守的三条：

1. **容器与内容同步缩放**：只改 `Ring.Width` 而让外层 `Grid` 保持旧尺寸，是最常见的溢出源。统一走 `SetRing(dim, stroke, font)` 这类辅助方法，同时改外层 `Host` 的 `Width/Height`。
2. **不再用"线性缩放"凑 Large**：留白要靠增加信息（时区、逐小时预报、健康度、完成进度）或整体居中，不要单纯放大字号。
3. **文字永不溢出**：一律 `TextTrimming = CharacterEllipsis`；可编辑的 `TextBox` 在 Slim/Small 下切换为只读 `TextBlock` 预览（`TextBox` 只会被裁，不会省略）。

- **组件内文排版**：标题 11~12px + 次要色，正文 12px，辅助信息 9~10px；组件内边距 12~16；`1×1` 卡片可用高度约 120 DIP，任何内容不得溢出卡片圆角。
- **视觉基准**：所有尺寸/字号/圆角/配色以 `design/index.html` 为唯一来源（面板 28、卡片 22、时钟 40、天气温度 46、系统环 46、电量环 74、专注环 82 + 3px 描边、日历 12.5/10.5/8.5/9.5）。改样式前先对照该文件，不要凭手感调。
- **默认桌面布局**（11 卡，3 列）与设计稿一致：时钟 → 天气 → 系统占用 → 日历 → 正在播放 → 电量 → 回忆 → 专注计时 → 快捷开关 → 提醒事项 → 备忘录（后四个为插件）。**新增/删除组件只需改 `AppSettings.CreateDefault()`**；已有用户的 `settings.json` 不会被覆盖。

---

## 6. 目录结构
```text
~windows-minus-one\
├── AGENT.md                              # 本规范文档
├── MinusOne.sln                          # 解决方案
├── design\                               # 视觉设计稿（preview.png / index.html）
├── packaging\
│   ├── Package.appxmanifest.template     # MSIX 商店打包清单模板
│   ├── pack.ps1                          # 一键打包
│   └── sign-license.ps1                  # 激活码签发（私钥不入库）
├── tools\
│   └── LicenseSigner\                    # 离线签发工具（不随客户端发布）
├── plugins\                              # 新增独立小组件插件源码目录（按需加载）
│   ├── QuickLinksPlugin\                 # 示例插件：快捷启动（含 plugin.json）
│   ├── MusicPlugin\                      # 正在播放（SMTC 系统媒体会话，真实数据）
│   ├── PhotosPlugin\                     # 回忆（读取「图片\MinusOne」，空目录用渐变占位）
│   ├── RemindersPlugin\                  # 提醒事项（可勾选清单，状态存 config）
│   └── ShortcutsPlugin\                  # 快捷开关（系统设置深链，Wi-Fi 状态真实高亮）
└── src\
    ├── MinusOne.Licensing\               # 授权令牌编解码 + ECDSA P-256 验签（客户端与签发工具共用）
    ├── MinusOne.Sdk\                     # 插件契约 SDK（IWidgetPlugin, IWidgetContent, PluginManifest, WidgetSize）
    └── MinusOne\
        ├── MinusOne.csproj               # net8.0-windows10.0.19041.0 (WPF + WinForms NotifyIcon)
        ├── app.manifest                  # asInvoker 免提权声明
        ├── App.xaml / App.xaml.cs        # 单实例互斥、服务初始化、系统托盘
        ├── Models\                       # AppSettings, WidgetInstance, LicenseStatus
        ├── Plugins\                      # WidgetPluginManager (plugin.json 发现 + 可回收 AssemblyLoadContext)
        ├── Services\                     # StorageService, StartupService, LicenseService, ThemeService, SystemMetricsService
        ├── Native\                       # Win32Interop (DWM Acrylic / ToolWindow / DesktopLayer Pin)
        ├── Layout\                       # WidgetGridEngine (2D 占用网格 + 列宽吸附)
        ├── Themes\                       # DarkTheme.xaml / LightTheme.xaml
        ├── Widgets\                      # WidgetCatalog, WidgetCard, RingGauge 及内置组件
        └── Windows\                      # EdgeTriggerWindow, SidebarWindow, ActivationDialog
```

---

## 7. 本地构建、自动打包与运行
> **强制开发约定（每次改代码必做）**：**每次修改任何代码（主程序、SDK 或插件）后，必须执行 `packaging\pack.ps1` 重新生成 `dist\` 下的全部内容**（包括 `dist\MinusOne\`、`dist\安装-MinusOne.bat`、`dist\MinusOne-v<版本>-win-x64.zip` 以及独立一键安装程序 `dist\MinusOne-Setup-v<版本>-win-x64.exe`），严禁只改代码不更新 `dist\` 产物。

本机 `.NET 8 SDK` 安装在用户目录 `%LOCALAPPDATA%\Microsoft\dotnet`（已加入用户 `PATH`）。

### 一键打包（唯一推荐入口）

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\packaging\pack.ps1
# 可选：-NoZip 不出压缩包与安装器 / -SkipBuild 只重新组装已有产物
```

脚本按顺序完成：读取 `MinusOne.csproj` 的 `<Version>` → 停止运行中的实例 → 备份并稍后还原 `dist\MinusOne\Data\`（本地数据不入包）→ `dotnet publish` 主程序 → 部署 `plugins\*` Web 插件到 `dist\MinusOne\Plugins\<槽位>\` → 删除 `.pdb` 与日志 → 写入安装/卸载脚本 → 生成绿色分发包 `.zip` 与独立一键安装程序 `MinusOne-Setup-v<版本>-win-x64.exe`（基于 `packaging\SetupStub.cs` 内嵌压缩包编译，带图标与免提权清单，小白双击即可安装）。

### 产物布局（全部在 `dist\`）

```
dist\
├── MinusOne\                              # 可直接运行的目录（框架依赖，需 .NET 8 桌面运行时）
│   ├── MinusOne.exe
│   ├── Plugins\Music|Photos|QuickLinks|Reminders|Shortcuts\
│   ├── 卸载-MinusOne.bat
│   └── Data\                              # 运行时生成，本地数据，不进 zip / exe
├── 安装-MinusOne.bat                       # 脚本版安装器（源文件在 packaging\，版本号由脚本注入）
├── MinusOne-v<版本>-win-x64.zip            # 绿色便携分发包（不含 Data\ 与 .pdb）
└── MinusOne-Setup-v<版本>-win-x64.exe      # 独立单文件图形化一键安装程序（供小白直接下载双击安装）
```

### 日常调试命令

```powershell
dotnet build .\MinusOne.sln -c Debug
dotnet run --project .\src\MinusOne\MinusOne.csproj
```

### 发布前自检

```powershell
.\dist\MinusOne\MinusOne.exe --render=design\release-check.png --theme=dark --cols=3 --height=980
```

`--render` 是离屏渲染开关（不弹窗、独立互斥量），用于确认发布版能正常加载全部插件。

---

## 8. 双代码仓库同步与 EXE 发布规范（每次发布必做）

项目同时维护两个公开仓库，分别服务不同用户群体：
1. **GitHub（面向专业开发者 / 国际用户）**：`https://github.com/gyl-coding/MinusOne.git`
2. **Gitee（面向国内用户 / 小白一键下载使用）**：`https://gitee.com/gyl_coding/minus-one.git`

### 8.1 强制双仓同步、递增小版本与更新说明规范
**每次发布新版本或对外同步到 GitHub 与 Gitee 时，必须严格遵守以下三条铁律：**

1. **必须升级一个小版本号，严禁同版本覆盖**：
   - 发版前必须先递增 `src/MinusOne/MinusOne.csproj` 中的 `<Version>` 小版本号（Patch 号 +1，例如 `0.2.0` → `0.2.1` → `0.2.2`）。
   - **严禁复用已发布过的版本号强推覆盖旧 Tag 或旧 Release**（一是为了保留清晰可追溯的历史版本归档，二是为了让老版本客户端的内置自动更新功能能通过版本号比对立即检测到新版本）。`publish-release.ps1` 会自动检查远端 Tag，若检测到同版本号已存在将直接拒绝覆盖。
2. **必须附带清晰的更新内容介绍**：
   - 每次执行 `publish-release.ps1` 发布时，必须通过 `-ReleaseNotes`（或 `-NotesFile`）明确编写本次版本的更新内容（按新增功能 / 体验优化 / 问题修复清晰分条说明），同步展示在 GitHub Releases 与 Gitee 发行版页面中。
3. **双仓代码与 `.exe` 同步发布**：
   - 同时将源码与新版本标签 `v<版本>` 推送到 GitHub 与 Gitee，并将最新编译的 `MinusOne-Setup-v<版本>-win-x64.exe` 与 `MinusOne-v<版本>-win-x64.zip` 同步上传至两个仓库的发行版：

```powershell
# 1) 先在 src/MinusOne/MinusOne.csproj 升级一个小版本号（如 0.2.0 -> 0.2.1）
# 2) 一键执行：隐私审计 -> 版本防覆盖检查 -> pack.ps1 打包 -> 双仓推送代码与新 Tag -> 双仓发布 EXE 发行版与更新说明
powershell -NoProfile -ExecutionPolicy Bypass -File .\packaging\publish-release.ps1 -ReleaseNotes "### 更新内容`n- 新增 ...`n- 优化 ...`n- 修复 ..."
```

- **GitHub 发布通道**：推送 `main` 分支与 `v<版本>` 标签，并通过 GitHub Releases API 自动创建/更新对应 Release，上传 `MinusOne-Setup-v<版本>-win-x64.exe` 与 `MinusOne-v<版本>-win-x64.zip`。
- **Gitee 发布通道**：推送 `main` / `master` 分支与 `v<版本>` 标签，通过系统环境变量 `GITEE_TOKEN_MINUS_ONE`（脚本自动从 Machine / User / Process 环境变量读取，绝不入库）调用 Gitee OpenAPI 自动创建/更新 Gitee「发行版（Releases）」并上传 `MinusOne-Setup-v<版本>-win-x64.exe` 与 `MinusOne-v<版本>-win-x64.zip` 附件，同时更新 `release` 孤立分支提供免登录一键直连下载。

### 8.2 密钥与隐私文件严禁上传红线
上传代码前必须确保以下文件被 `.gitignore` 与 `publish-release.ps1` 安全门禁严格排除，**绝对禁止提交或推送到任何远端仓库**：
- **授权签名私钥与令牌**：`%USERPROFILE%\.minusone\private.pem`、任何 `*.pem`、`*.key`、`*.pfx`、`*.p12`、`*.snk`、`*.lic`、`*.token`、`.env*`。
- **本地运行与用户隐私数据**：`Data\`、`settings.json`、`license.json`、`weather-cache.json`、`MinusOne.log*`。
- **个人收款码与微信二维码原图**：`src/MinusOne/WebUI/assets/*.png`、`*.jpg`（仅允许本地 `pack.ps1` 打入编译产物，禁止提交到源码分支）。
- **本地开发工具与会话缓存**：`.workbuddy\`（含浏览器缓存与会话记忆）、`.idea\`、`.vs\`、`dist\`、`bin\`、`obj\`。

---

## 9. README 与截图资源维护

### 9.1 内容分工（强制）
- **`README.md` 只写面向用户的内容**：这是什么、能干什么、怎么装、怎么用、去哪里反馈。不要在里面写构建命令、目录结构、架构红线、发布流程。
- **一切开发性内容写在本文件**：架构与合规红线（§2）、插件与布局规范（§3~§5）、目录结构（§6）、构建打包（§7）、双仓发布（§8）。README 里只保留一个指向本文件的链接。

### 9.2 截图资源
- 图片统一放 `docs\assets\`，格式 **WebP（quality 88~92）**，宽度按展示宽度的 2 倍导出（Retina），单张控制在 100KB 以内。
- 图片由 `design\index.html` **离屏渲染**生成（与运行态视觉一致，2x devicePixelRatio），不使用手工截图，避免 DPI 缩放出糊、壁纸和桌面图标不一致。
- 渲染脚本：`tools\readme-assets\shoot.mjs`（Playwright + 本机 Chrome 截取各状态）→ `tools\readme-assets\build.py`（PIL 裁剪、缩放、转 WebP）。
  ```powershell
  cd tools\readme-assets
  npm i playwright-core
  node shoot.mjs          # 输出到 .workbuddy\tmp-assets\
  python build.py         # 输出到 docs\assets\
  ```
- 截图里**不要出现设计稿自用的示例文案**（如「输出 WinUI 3 原型」「右侧面板 = 网格容器」），裁切时避开 `提醒事项` 与 `备忘录` 两块；也不要把调试浮层（边缘提示、设计参数面板）带进图。
- 改动较大导致界面变化时，重新跑一遍上面两步覆盖 `docs\assets\` 同名文件即可，README 不需要改动。
