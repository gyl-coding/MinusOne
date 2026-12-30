# AGENT.md — MinusOne 项目开发与架构规范

## 1. 项目概述
**MinusOne（灵动负一屏）** 是一款面向 Windows 11 的轻量级毛玻璃桌面小组件侧边栏应用：
- 鼠标移至屏幕右侧边缘自动滑出，也可固定在桌面底层（`Win+D` 不隐藏）或置顶固定。
- 面板宽度按最小组件边长的整数倍吸附（1~5 列），组件支持小 (`1×1`)、中 (`2×1`)、大 (`2×2`) 三种规格。
- 技术栈：**Rust / Tauri v2 原生桌面壳 + 单实例透明 WebView2（HTML/CSS iOS 液体毛玻璃渲染层）+ 原生 Win32 分层窗口（边缘触发条与通知横幅）+ MSIX 商店兼容架构**（零 `.NET` 运行库依赖，用户开箱即用）。
- 视觉参考稿：[design/preview.png](design/preview.png) 与 [design/index.html](design/index.html)。

---

## 2. 不可违背的架构与合规红线

### 2.1 纯净与低权限原则
- **免管理员权限**：`app.manifest` 必须保持 `requestedExecutionLevel level="asInvoker"`，严禁启动请求 UAC 提权。
- **零内核驱动**：系统状态监控（CPU、内存、网速、电量）仅使用普通用户权限的 Win32 API（`GetSystemTimes`、`GlobalMemoryStatusEx`、IP Helper、`SystemInformation.PowerStatus`）。**禁止**为读取硬件温度引入 WinRing0 等内核驱动。
- **无全局低级钩子**：禁止使用 `WH_MOUSE_LL` 等全局鼠标/键盘钩子。右侧贴边触发必须通过 `EdgeTriggerWindow`（边缘隐形窗口）实现。

### 2.2 数据存储与 Microsoft Store / MSIX 兼容规范
- **双模式存储策略（经由 `IStorageService` 统一管理）**：
  - **独立安装 / 便携版（非 MSIX 且安装目录可写）**：全局设置及桌面、侧栏布局存入 `Config\settings.json`，插件配置存入 `Config\<pluginId>.json`，授权存入 `Config\license.json`，设备注册和缓存保留在 `Data\`，所有插件统一放在 **`<安装目录>\Plugins\`**，不向 C 盘或系统目录散落文件。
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
- **签发**：`packaging\sign-license.ps1 -Sn <8位HEX> [-NotBefore 日期] [-Exp 日期] [-Out 文件]`（`-Exp` 省略即一年）；首次使用先 `cargo run --manifest-path src-tauri\Cargo.toml --bin license-signer -- genkey` 并离线备份私钥。

### 2.4 版权与品牌红线
- **禁止打包苹果版权资源**：严禁将 `SF Pro`、`PingFang` 等字体文件或苹果官方图标打包进项目。
- **命名与文案中性化**：代码、界面文案、商店描述中不使用 `macOS`、`Apple`、`iOS` 等商标词；字体使用 Windows 原生 `Segoe UI Variable` / `Microsoft YaHei UI` 或免费商用开源字体（如 `Inter`、`MiSans`）。

### 2.5 错误与异常日志规范（强制只记异常与风险，严禁流水账）
- 统一走 `crate::log`（仅开放 `warn` / `error`，**严禁恢复或新增 `info` 流水账接口**），不要直接手写文件追加日志。
- **按需懒落盘（正常无异常 = 0 写入）**：`log::initialize()` 仅解析可写路径，不提前写入启动横幅；仅当进程首次触发 `WARN` / `ERROR` 时才自动前置写入版本与 PID 会话头并落盘。
- 位置：优先 `<安装目录>\MinusOne.log`；安装目录不可写（MSIX `WindowsApps` / Program Files）时自动回退到 `StorageService.data_directory()` 或 `%LOCALAPPDATA%\MinusOne\`。
- 体积：单文件硬上限 **3MB**。超限时丢弃前半段、保留最近约 1.5MB（对齐行首，不会切断 UTF-8 字符），磁盘占用恒定不超过 3MB，不产生 `.1/.old` 备份文件。
- 任何写入异常都静默丢弃，日志**绝不允许影响主流程**；同理，日志只用于排障，不得作为业务状态来源。
- **严格准入范围（仅以下六类场景才允许写日志，严禁记录正常启动目录、握手、心跳、菜单点击、常规开关操作等正常流程）**：
  1. **异常与崩溃**：Rust 全局 Panic 钩子、WebUI `window.onerror` / `unhandledrejection` / 插件 `import()` 与 `mount()` 异常（经 `clientError` 回传，5 秒同错去重、单会话上限 50 条）。
  2. **功能错误**：Tauri / WebView2 启动或悬浮窗创建失败、单实例互斥量创建失败、授权文件或配置 JSON 原子落盘失败。
  3. **警告与安全拦截**：插件清单解析失败 / 缺 `id` / 缺 `webEntry` / 零插件发现、授权校验或激活失败、系统通知接管权限被拒或不可用、受限脚本启动拦截与外部目标启动失败。
  4. **资源报警**：下发 WebUI 消息体积超过 `256 KB`、主进程物理工作集内存异常飙升（如 `≥ 250 MB`，需按 10 分钟冷却期节流）。
  5. **卡顿与超时兜底**：遥测推送耗时 `> 1500ms`、单阶段采样耗时 `> 800ms`、首屏 `firstPaint` 超时（`2500ms`）兜底、全屏浮层预唤醒超时（`600ms`）兜底。
  6. **各种可能导致异常问题的风险点**：单实例唤醒事件创建或唤醒失败、系统时间回拨检测、WebUI `eval` 下发失败、剪贴板监听注册失败、局域网快传端口绑定失败或默认端口冲突回退。
- **高频检测点必须去重或冷却节流**，禁止在循环或事件风暴中重复刷屏。
- 托盘菜单「打开日志文件」直接在资源管理器中定位该文件（若尚未产生异常文件则按需生成空文件后定位），便于用户导出。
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

## 4. 插件开发与社区贡献规范（强制 Web 插件化）

**所有新增的小组件，一律按独立 Web 插件放在 `plugins\<Name>Plugin\` 目录开发。无论是官方迭代还是社区贡献，均须严格遵守以下规范：**

### 4.1 目录结构、清单与入口契约（技术基础）
1. **存放目录**：
   - 源码目录：`plugins\<Name>Plugin\`（包含 `plugin.json` + `widget.js` ES 模块及说明文档，**无需 `.csproj`、不编译 `.dll`**）。
   - 运行目录：`pack.ps1` 打包后自动部署到 `<安装目录>\Plugins\<Name>\`（便携模式下用户也可直接放入 `<安装目录>\Plugins\`，重启或刷新即生效）。
2. **必须提供 `plugin.json` 清单**（组件库列表仅解析此 JSON 元数据，绝不提前加载 JS；其中 **`author`（作者名）、`homepage`（作者主页）、`contact`（联系方式）为必填项**）：
   ```json
   {
     "id": "plugin.example",
     "name": "示例组件",
     "description": "一句话功能说明（若涉及联网需在此或 README 注明数据来源）",
     "version": "1.0.0",
     "author": "Your Name",
     "contact": "your-email@example.com（或公开联系渠道，必填，存放在仓库关联插件清单中，客户端界面暂不做展示）",
     "repository": "https://github.com/<your-id>/MinusOne",
     "homepage": "https://github.com/<your-id>（必填，作者主页/个人网站，仅限 https:// 或 http://，组件库点击作者名跳转）",
     "defaultSize": "Small",
     "isProOnly": false,
     "webEntry": "widget.js"
   }
   ```
   **插件设置开发规范**。设置项统一从插件目录的 `plugin.json` 加载。每个带设置的内置插件在自己的目录中提供独立的 `settings.rs`，实现 `PluginSettings`。两个设置入口共用清单、字段校验和保存逻辑。完整步骤见[插件设置开发指南](docs/plugin-settings.md)。

   - 在 `plugin.json` 添加 `settings` 数组。分组名取自清单的 `name`，有本地化名称时使用当前语言。没有有效字段的插件不显示，打开设置不会加载插件脚本。
   - 子开关用 `requires` 引用同组的一级开关。禁止在设置渲染器或宿主消息分支硬编码插件字段、依赖或名称。
   - 纯设置插件声明 `"settingsOnly": true`，不创建 `widget.js`，不进入组件库、布局或上新通知。微信、钉钉仅随非商店版编译和分发。

   时钟插件的示例字段如下。

   ```json
   "settings": [
     { "type": "switch", "key": "showSeconds", "label": "显示秒数", "default": true }
   ]
   ```

   - 当前支持布尔开关 `switch`。`key` 对应插件配置的顶层字段，在插件内唯一，以英文字母开头，仅含英文字母、数字或下划线，不能使用 `constructor` 和 `prototype`。`label` 是非空的显示文本，`default` 必须是布尔值。
   - 同一插件的所有实例共用设置。挂载时用 `ctx.getPluginConfig()?.showSeconds ?? true` 读取，默认值与清单保持一致。组件内保存配置时保留其他字段。
   - 在 `mount` 返回的对象中实现 `onConfigUpdated(config)`，把最新配置同步到组件状态并刷新界面。回调内无需再次保存。宿主只修改已声明的字段。字段类型冲突或配置文件损坏时保留原文件并提示保存失败。
   - 自测时分别从两个设置入口切换，检查已挂载组件即时更新、未挂载组件下次添加时生效，并验证重启后设置和其他字段保留。可参考 `plugins/ClockPlugin`。

3. **入口契约 (`widget.js`)**：
   - 导出 `export function mount(el, ctx)`，返回 `{ updateTelemetry?(t, cpuHistory), onResize?(newSize), unmount?() }`。
   - 宿主注入的 `ctx` 标准能力包括：
     - `ctx.instance`：当前组件实例（含 `id`、`size`）；
     - `ctx.getPluginConfig()` / `ctx.savePluginConfig(data)`：读写本插件专属独立配置文件 **`<安装目录>\Data\Plugins\<pluginId>\config.json`**；
     - `ctx.readCache(key)` / `ctx.writeCache(key, text)`：异步读写本插件专属缓存目录 **`<安装目录>\Data\Plugins\<pluginId>\cache\<key>`**；
     - `ctx.notify({ title, body, category, categoryLabel, appIcon?, appId? })`：调用项目全局通用通知系统弹出通知（自动复用同一套卡片模板与抽出窗口悬浮层能力，统一受全局通知开关、停留时长与隐私详情开关管控）。**凡需发送通知的插件、内置组件与系统接管服务，统一按「通知五要素」注入数据**：
       1. **分类（`category` / `categoryLabel`）**：来源组件名或系统应用名（插件默认由宿主按 `plugin.json` 的 `id`/`name` 注入，系统通知自动填入来源应用名，严禁归类到无关分组）；
       2. **标题（`title`）**：组件内具体动作/功能名或通知子标题（如 `清理内存`、`专注 25 分钟`、`待办提醒`、`收到文件`；单行系统通知无独立标题时可留空避免与应用名重复）；
       3. **正文（`body`）**：通知的具体结果消息（单行展示，超长严格 `...` 省略，绝不撑宽卡片）；
       4. **图标（`appIcon`，可选）**：来源进程/应用的 PNG DataURL 图标（系统通知自动提取，缺省自动回退至 `category` 内置矢量图标）；
       5. **关联进程 / 目标（`appId`，可选）**：点击通知时用于唤醒或打开的关联进程/应用标识（系统通知自动绑定 AUMID / 可执行路径并在点击后清理系统残留通知）。
       - 示例：`快捷开关 › 清理内存 › 释放 585 MB 内存，系统运行更加流畅`。
       - 视觉层级：字体大小由大到小严格为 **分类 (`13.5px`) → 标题 (`12.5px`) → 正文 (`11.5px`)**，且分类与标题必须使用主文本色（`var(--text)`），严禁置灰；卡片宽度、圆角（`var(--r-widget)`）与毛玻璃材质在窗口内与独立悬浮层中均与现有小组件保持 100% 一致。
     - `ctx.getTelemetry()` / `ctx.getPhotos()`：只读获取宿主已采集的系统遥测或相册列表；
     - `ctx.getLanguage()` / `ctx.t(text)`：获取当前界面语言码（默认 `"zh-CN"`，支持 `zh-CN` / `zh-TW` / `en` / `ja` / `ko` / `de` / `fr` / `es` / `ru`）及调用宿主内置文案翻译；可选实现控制器钩子 `onLanguageChanged?(newLang)` 响应用户实时切换语言；
     - `ctx.launch(target)`：由用户点击触发打开受控外部程序、路径或 URL；
     - `ctx.mediaControl(action, extra)`：系统媒体播放与音源会话切换控制。
   - 必须完整适配 `data-size="Slim|Small|Medium|Large"` 四档尺寸，并全部使用宿主深浅色 CSS 变量（`--text`、`--text-2`、`--text-3`、`--widget-bg`、`--ctl-chip`、`--accent` 等）。

### 4.2 协作与提交流程（先 Fork → 开发 → 请求合并）
1. **先 Fork 仓库**：开发者请先在 GitHub（`https://github.com/gyl-coding/MinusOne`）或 Gitee（`https://gitee.com/gyl_coding/minus-one`）**Fork** 本仓库到个人账号下，严禁直接向主分支强推。
2. **独立分支开发**：基于最新 `main` 分支创建特性分支（推荐命名：`feat/plugin-<插件英文名>`，如 `feat/plugin-pomodoro`），仅在 `plugins\<Name>Plugin\` 目录下新增或修改本插件文件；非必要不得改动宿主 C# 与主界面核心代码（若确需扩展宿主 `ctx` 桥接接口，请先提 Issue 沟通）。
3. **提交 Pull Request（PR）请求合并**：完成自测（见 §4.10）后向主仓库 `main` 发起 Pull Request，按要求附上插件介绍与演示图/视频，经维护者完成安全、体积、性能及视觉审核后合并入库并随下一小版本发布。
4. **贡献授权声明（CLA）**：向本仓库提交 Pull Request 即表示贡献者确认该贡献系本人原创或拥有合法授权，并授予项目维护者按本仓库 [LICENSE](LICENSE)（PolyForm Noncommercial License 1.0.0）及官方发行版（含 Microsoft Store 版本与商业授权版本）永久、免费集成与分发的许可；项目将永久保留贡献者在组件库与卡片上的作者署名及主页链接。

### 4.3 插件介绍、作者联系信息与视觉演示（必填）
每个插件在提交 PR 时（并同步写入 `plugins\<Name>Plugin\README.md` 与 `plugin.json`），**必须完整提供插件介绍、作者联系与主页信息，以及真实运行截图或演示视频（图 / 视频二选一必须提供，缺项不予合并）**：
- **文字介绍（必填）**：插件名称与 `id`、核心功能与适用场景、交互操作说明、是否联网及数据来源、可配置项说明。
- **作者三要素（必填，缺一不可，缺失将在日志产生清单告警且 PR 不予合并）**：
  - **作者名（`author`，必填）**：开发者署名，将在宿主「组件库」对应插件卡片右上角公开展示；
  - **作者主页（`homepage`，必填）**：作者的 GitHub / Gitee 个人主页或个人博客/网站地址（仅允许 `https://` 或 `http://`），用户在「组件库」点击 `头像 · 作者名 ↗` 即可直接跳转访问；宿主会自动从 `homepage` 解析作者头像（优先 GitHub / `*.github.io` 头像，自动回退博客网站 `favicon` 图标，也支持在 `plugin.json` 中额外填写可选的 `"avatar": "https://..."`）；同时，所有已合入插件作者的缺省头像（`64×64` PNG）会统一打包在 `webui/assets/avatars/<author>.png` 并随 `MinusOne.exe` 内嵌分发，联网可达时自动无缝刷新为实时远程头像，离线或外网受限时默认展示内嵌缺省头像；
  - **联系方式（`contact`，必填）**：存放在仓库关联插件的 `plugin.json` 中（开发者邮箱、Issues 或公开可触达渠道，便于宿主升级兼容或反馈 Bug 时第一时间协同联系；**前端界面暂不做展示，宿主亦不会下发至 WebUI**，请填写公开渠道，勿填敏感私人隐私）；
  - **插件仓库（`repository`，推荐）**：该插件对应的 Fork 仓库或独立源码维护仓库地址。
- **视觉演示（图 / 视频二选一必选）**：
  - **方案 A · 高清真实截图**：展示插件在 **深色 / 浅色** 模式及 **细 (`Slim`) / 小 (`Small`) / 中 (`Medium`) / 大 (`Large`)** 四档尺寸下的实际渲染效果（推荐 WebP 格式，单张 ≤ 150 KB）；
  - **方案 B · 演示视频 / 动图**：针对强交互或动态效果插件，提供直观的操作录屏（MP4 / WebP / GIF，建议 ≤ 5 MB；大体积视频请直接上传至 PR 描述正文，**不要把数 MB 的视频文件提交进 Git 源码目录**，参见 §4.5 体积限制）。
- **同步更新 `README.md` 组件一览（必填）**：每新增一款开放的小组件（无论官方新增或社区 PR 合入），必须在 `README.md` 下方的 `## 目前开放的组件与功能一览` 表格中追加该组件（填写组件名称、支持尺寸、默认尺寸与核心功能说明），并同步更新文档中的开放组件总数量与 §6 `plugins\` 目录列表。

### 4.4 独立配置与缓存目录规范（严禁散落，一插件一专属目录）
1. **插件个人配置和运行数据分开存放**
   - 每个插件通过 `ctx.getPluginConfig()` / `ctx.savePluginConfig(data)` 独立读写 `<安装目录>\Config\<pluginId>.json`。旧版 `Data\Plugins\<pluginId>\config.json` 在启动时迁移，已有目标文件优先。旧版 `Data\Widgets` 只用于升级读取。配置迁入 Config，缓存迁入对应的 `Data\Plugins\<pluginId>\cache`，逐文件回读一致后才移除旧文件，冲突时保留原件。
   - 缓存通过 `ctx.readCache(key)` / `ctx.writeCache(key, text)` 保存在 `Data\Plugins\<pluginId>\cache\`。剪贴板历史存入 `Data\Plugins\plugin.clipboard\history.json`，屏幕时长统计存入 `Data\Plugins\plugin.appusage\app-usage.json`，缓存目录按写入需求创建。
   - MSIX 或非便携模式下，Config 位于应用数据目录中。升级时保留 Config 和 Data。
2. **严禁写入的位置**：
   - 严禁往 `C:\` 根目录、桌面、文档、`%APPDATA%`、`%TEMP%` 或注册表散落任何私有配置或缓存文件；
   - 严禁往插件静态代码部署目录（`<安装目录>\Plugins\<Name>\`）写运行时数据（版本升级重新部署静态资源时会被清理）；
   - 严禁依赖 WebView2 的 `localStorage` / `IndexedDB` 存储不可丢失的用户核心配置或缓存。

### 4.5 插件静态资源与体积上限
MinusOne 追求极致轻量（整包仅约 7 MB），插件静态资源必须严格瘦身：
- **单插件目录总大小硬上限：≤ 500 KB**（推荐控制在 **100 KB 以内**）。
- **单文件体积上限**：
  - 脚本与样式（`widget.js` 等）：总计 **≤ 100 KB**；
  - 图标优先使用**内联 SVG 矢量路径**与 CSS 渐变；确需附带位图资源一律转为 **WebP**，单张 **≤ 100 KB**。
- **严禁放入插件目录的内容**：
  - 严禁提交 `node_modules\`、`.map` SourceMap、构建缓存或未压缩的 PNG/BMP/PSD 原图；
  - 严禁打包重型前端框架/图表库整包（如完整版 React / Vue / ECharts / Three.js / Moment.js），提倡零依赖原生 ES Module；
  - 严禁附带字体文件（`.ttf` / `.otf` / `.woff2`，统一继承宿主字体栈）、音频/视频大文件或任何二进制可执行程序/脚本（`.exe` / `.dll` / `.bat` / `.ps1` / `.vbs`）。

### 4.6 插件联网行为规范
1. **离线优先原则**：纯本地功能（时钟、待办、计时、换算、本地快捷入口等）**严禁发起任何网络请求**。
2. **透明声明与强制 HTTPS**：确需联网获取公开数据的插件，必须在 `plugin.json` 或插件 `README.md` 中**明确声明所请求的目标域名与用途**，且**仅允许使用 `https://` 加密请求**（禁止明文 `http://` 与不安全的 WebSocket `ws://`）。
3. **零遥测与隐私保护**：严禁接入任何第三方统计埋点、监控上报或广告 SDK；严禁采集或外传本机硬件指纹、用户名、文件路径、剪贴板或用户输入的私有内容。
4. **请求节流、超时控制与休眠停网**：
   - 必须做好本地缓存与请求节流（常规信息流/天气/汇率类接口刷新间隔 **≥ 15 分钟**，严禁秒级轮询压测第三方接口）；
   - 所有 `fetch` 请求必须绑定 `AbortController` 超时控制（建议 **≤ 8 秒**）；
   - **面板处于隐藏休眠态（`document.body.classList.contains("paused")`）时，严禁在后台继续定时发起网络请求**，应在面板重新滑出显示后再按缓存过期策略按需刷新。
5. **断网优雅降级与密钥规范**：无网络、请求超时或接口异常时，必须回退展示上次缓存或友好的离线提示，**严禁白屏、抛未捕获异常或死循环无限重试**；严禁在源码中硬编码作者个人的付费私有 API Key（如需个人 Token，应做成组件内用户自行填入并存于本地 `config`）。

### 4.7 非本插件关联文件的操作处理行为
插件运行在共享宿主进程中，对本插件之外的用户文件与系统资源必须保持**零侵入、零破坏**：
1. **默认禁止越界访问**：除宿主已显式提供的只读接口（如 `ctx.getPhotos()` 仅只读映射 `图片\MinusOne`）外，插件**不得扫描、遍历或读取用户磁盘上的任意其他目录与文件**。
2. **对外部用户文件严格只读，绝对禁止修改与删除**：即便用户主动将某外部文件/目录关联给插件（如展示图片、快捷方式指向某文档），插件也**仅限只读展示或调用打开**，**严禁修改、覆盖、移动、重命名或删除任何非本插件创建的外部文件**。
3. **外部程序与文件打开必须受控且由用户显式触发**：
   - 打开外部应用、文件夹或 URL 必须经由 `ctx.launch(target)`，且**只能在用户主动点击事件（`click`）中触发**；
   - 严禁在 `mount()` 初始化或定时器中自动弹窗/拉起外部进程；
   - 严禁调用或拼接 `cmd.exe`、`powershell.exe`、`wscript.exe`、`mshta.exe`、`rundll32.exe` 等命令解释器执行脚本或带参命令。

### 4.8 安全底线（一票否决红线）
触碰以下任一条安全红线的 PR 将直接关闭拒收：
1. **严禁提权、驱动与全局钩子**：遵守 §2.1 纯净原则，严禁任何请求管理员权限、加载驱动/DLL、注入进程、修改系统注册表或篡改系统开机启动项的行为。
2. **严禁动态代码执行与远程脚本**：严禁使用 `eval()`、`new Function()`、`setTimeout("code")`、`document.write()`；严禁通过 `<script src="https://...">`、动态 `import("https://远程域名/...")` 或 `<iframe src="...">` 加载并执行任何远端代码（插件所有可执行代码必须 100% 静态随包受审）。
3. **强制防 DOM XSS**：一切来自网络接口返回、外部文件名或用户输入的数据，写入 DOM 时**必须使用 `textContent` / 属性赋值或经过严格的 HTML 字符转义**，严禁原样拼接到 `innerHTML` 中（防止恶意响应在 WebView2 内触发 XSS 进而伪造宿主通信消息）。
4. **严禁越权篡改宿主与其他组件**：插件只允许操作 `mount(el, ctx)` 传入的 `el` 卡片内部节点；**严禁**访问或劫持 `window.chrome.webview`、严禁伪造宿主内部控制消息（如 `activateLicense`、`installUpdate`、`setColumns`、`saveWidgets`）、严禁修改全局 CSS 变量、`document.body` 或其他小组件的 DOM。
5. **严禁代码混淆与暗桩**：所有提交的 JS/CSS 源码必须保持清晰可读、格式规范，**严禁提交经过混淆（obfuscated）、加密或单行不可读压缩的代码**。

### 4.9 性能与静默资源占用规范
作为常驻桌面的负一屏工具，「用时丝滑、闲时零感」是核心生命线：
1. **未放置 = 0 内存 / 0 CPU**：未添加到面板时宿主仅读取 `plugin.json`；只有用户把组件放上面板时才动态 `import()` 对应 `widget.js`，移除最后一个实例后立即调用 `unmount()` 并释放模块引用。
2. **面板隐藏 = 0% 空闲 CPU（强制休眠）**：
   - 面板收起隐藏时，`document.body` 会自动标记 `.paused` 类；
   - 插件内部的 `setInterval`、动画帧（`requestAnimationFrame`）、轮询及耗时计算，**在 `document.body.classList.contains("paused")` 为 `true` 时必须立即跳过或暂停**，严禁在后台空转耗电。
3. **可见态性能约束**：
   - 严禁编写常驻 `60fps` 的 `requestAnimationFrame` 空转死循环，仅在数据变化或交互过渡期间触发必要的局部 DOM 更新；
   - 遵守 §5 铁律：**严禁在插件卡片内使用 `backdrop-filter`**（会导致合成器失效与额外 GPU 开销），避免使用超大半径 `box-shadow` / `filter: blur()` 动画；
   - 插件 CSS 选择器必须使用独立前缀（如 `.w-<pluginname> ...`）严格限定作用域，禁止写全局标签选择器（如直接写 `div {}`、`button {}`）污染宿主。
4. **彻底卸载（零内存泄漏）**：`unmount()` 必须成对清理 `mount()` 期间创建的全部 `setInterval` / `setTimeout`、中断进行中的 `AbortController`、解绑所有注册在 `window` / `document` 上的全局事件监听器，并移除挂载的根节点。

### 4.10 提交前自测清单（PR 必检）
提交 Pull Request 前，开发者必须在本地逐项完成以下自测并在 PR 描述中勾选确认：
1. **编译与完整打包自测**：
   - 运行 `powershell -NoProfile -ExecutionPolicy Bypass -File .\packaging\pack.ps1`，确认零报错生成 `dist\MinusOne\Plugins\<Name>\`，且该插件目录总体积 **≤ 500 KB**。
2. **四档尺寸 × 深浅色 × 透明度全矩阵视觉自测**：
   - 在编辑模式逐一切换 **细 (`Slim 148×66`)、小 (`Small 148×148`)、中 (`Medium 312×148`)、大 (`Large 312×312`)** 四种形态，确认均无内容溢出圆角、无文字重叠截断异常、无大片死白留空；
   - 切换设置页 **深色 / 浅色** 主题，并拖动 **「小组件透明背景」（测试 `0%` 关、`50%` 毛玻璃、`100%` 全透三档）**，确认文字、图标、边框在桌面壁纸与纯白背景窗口上方均清晰可读；
   - 可使用宿主内置离屏渲染开关一键出图核验：
     ```powershell
     .\dist\MinusOne\MinusOne.exe --render=design\plugin-check-dark.png --theme=dark --cols=3 --height=980
     .\dist\MinusOne\MinusOne.exe --render=design\plugin-check-light.png --theme=light --cols=3 --height=980
     ```
3. **生命周期与静默占用自测**：
   - 在「组件库」中连续执行 **添加 → 切换四档尺寸 → 拖拽排序 → 移除 → 重新添加** 至少 3 轮，确认功能正常、事件未重复触发；
   - 面板收起隐藏静置 1 分钟，在任务管理器中确认 `MinusOne` + `WebView2` 子进程 CPU 占用趋近 **`0%`**，内存无持续爬升。
4. **异常兜底与日志零报错自测**：
   - 模拟断网（针对联网插件）、首次空配置、超长文本输入等边界场景，确认有优雅兜底提示且不崩布局；
   - 右键系统托盘图标 →「打开日志文件」检查 `<安装目录>\MinusOne.log`，确认启动发现、挂载、交互与卸载全流程**零 `clientError`、零清单解析警告、零未捕获异常**。
5. **文档组件清单与作者元数据核验**：
   - 确认 `plugin.json` 已完整填写必填的 **`author`（作者名）、`homepage`（作者主页）、`contact`（联系方式，仓库关联留档、界面不展示）**，在「组件库」右上角可正常看到作者署名并点击跳转主页，且 `cargo test` 内置插件清单校验单测全部通过；
   - 确认已在 `README.md` 下方的 `## 目前开放的组件与功能一览` 表格中补充新组件说明并更新开放组件总数（同时同步 `AGENT.md` §6 `plugins\` 目录结构）。

### 4.11 原生桥接扩展与全局快捷键规范
1. **纯 Web 优先，严控原生宿主扩展**：纯前端可实现的小组件（如计算器、便签、倒计时、公开 HTTPS 数据卡片）必须 100% 保持在 `plugins\<Name>Plugin\` 内独立实现，不得修改 `src-tauri\`；仅当 WebView2 沙箱确实无法完成系统级图形或设备交互（如 GDI 抓屏/屏幕取色 `ctx.capture`）时，才允许在 `src-tauri\src\services\` 新增零驱动、零 UAC、零全局钩子的受控服务并通过 `ctx` 最小接口暴露。
2. **全局快捷键强制合规**：
   - **严禁使用 `WH_KEYBOARD_LL` / `SetWindowsHookExW` 全局低级键盘钩子**，也禁止使用 `PeekMessageW + sleep` 忙轮询线程；必须仅使用标准 Win32 `RegisterHotKey` + 阻塞式 `GetMessageW`（0% 空闲 CPU，退出时通过 `PostThreadMessageW(WM_QUIT)` 立即结束）。
   - **默认快捷键必须包含修饰键组合**（如 `Alt+Shift+1~5`），**严禁默认绑定无修饰键的 `F1~F12` 或单键**，以免劫持资源管理器重命名（`F2`）、浏览器刷新（`F5`）等系统与其他软件常用热键。
   - **按需注册与卸载注销**：仅当插件已被添加到面板时才注册快捷键；用户从面板移除该插件最后一个实例后必须立即注销快捷键并退出监听线程（遵守「未放置 = 0 后台占用」）。
   - **禁止流水账告警日志**：常规快捷键注册、触发或会话正常结束严禁调用 `crate::log::warn` 落盘，仅在真正注册失败或 Win32 异常时记录日志。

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
  - **伪液态玻璃（设置 →「小组件透明背景」，`0~100%` 滑动调节，`0` 即关闭，默认 `10%`）**：开启（`> 0%`）后卡片按百分比平滑过渡为毛玻璃至全透，实现方式是**在页面内复刻一层壁纸**，不是 `backdrop-filter`：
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
- **统一提示样式（「样式 B」胶囊浮层）**：整个小组件系统的所有悬停提示与操作反馈均统一使用「样式 B」（圆角毛玻璃胶囊浮层 `.m1-tip` / `.sc-toast`），严禁展示浏览器原生 `title` 白框（样式 A）；`app.js` 已全局自动接管所有 `title` 属性并转换为样式 B 浮层。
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
- **微信二维码资源（`webui/assets/`）**：`qr-pay.png` / `qr-group.png` / `qr-author.png`，尺寸 600×600、四周留白静区。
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
- **默认桌面布局**（6 卡，2 列）：第 1 行「时钟-细 + 快捷开关-细」，第 2 行「天气-中」，第 3 行「日历-中」，第 4 行「正在播放-中」，第 5 行「系统占用-中」，其余组件默认不激活（留在编辑模式组件库中）。**新增/删除默认组件只需改 `AppSettings::default_widgets()`**；已有用户的 `settings.json` 不会被覆盖（旧版内置组件 `typeId` 会自动迁移至 `plugin.*`）。

---

## 6. 目录结构
```text
~windows-minus-one\
├── AGENT.md                              # 本规范文档
├── README.md                             # 面向用户的产品与安装说明
├── design\                               # 视觉设计稿（preview.png / index.html）
├── webui\                                # 完整保留的 WebUI 渲染层（index.html / styles.css / app.js / ntf-template.js / notify.html / assets）
├── packaging\
│   ├── Package.appxmanifest.template     # MSIX 商店打包清单模板
│   ├── SetupStub.cs                      # 免运行库图形化一键安装向导
│   ├── pack.ps1                          # 一键编译与打包
│   ├── publish-release.ps1               # 双仓代码与发行版同步发布
│   └── sign-license.ps1                  # 激活码签发（私钥不入库）
├── plugins\                              # 全部 25 个独立 Web 小组件插件源码目录（按需加载，零 DLL）
│   ├── BatteryPlugin\                    # 电量（本机电源 + 蓝牙外设）
│   ├── ToolboxPlugin\                    # 工具箱（八种工具按需切换）
│   ├── CalculatorPlugin\                 # 计算器（递归下降解析，零 eval）
│   ├── CalendarPlugin\                   # 日历（农历/节气/休班/.ics 订阅）
│   ├── CapturePlugin\                    # 截图工具（全屏/选区/自动滚动无缝拼接长图/标注/固定到桌面贴图/本地 GIF 录屏）
│   ├── ClipboardPlugin\                  # 剪贴板历史
│   ├── ClockPlugin\                      # 时钟（数字/表盘/世界时钟/秒表）
│   ├── ColorPickerPlugin\                # 屏幕取色（放大镜预览 + HEX/RGB 复制）
│   ├── CountdownPlugin\                  # 倒数日（纯离线倒数/纪念日 + 每年重复 + 到期通知）
│   ├── DailyFeedPlugin\                  # 今日热榜（微博/知乎/B站/IT之家/百度热搜/历史今天）
│   ├── DailyQuotePlugin\                 # 每日一读（古诗词/一言金句/离线成语词典）
│   ├── ExpressPlugin\                    # 快递追踪（15家快递单号识别/多包裹时间轴/官网核验）
│   ├── FileDropPlugin\                   # 局域网快传（LocalSend v2 + 手机浏览器直传）
│   ├── FinancePlugin\                    # 财经速览（A股自选/实时汇率换算/分省今日油价）
│   ├── FocusPlugin\                      # 专注计时（番茄钟 + 到期通知）
│   ├── GalleryFeedPlugin\                # 随机画报（必应壁纸/精选风光/萌宠/插画相框）
│   ├── HoroscopePlugin\                  # 星座运势（十二星座五维指数/幸运色/宜忌与简评）
│   ├── MusicPlugin\                      # 正在播放（SMTC 系统媒体会话 + 同步歌词）
│   ├── NotesPlugin\                      # 备忘录（桌面便签）
│   ├── PhotosPlugin\                     # 回忆相册（缩略图缓存）
│   ├── QuickLinksPlugin\                 # 快捷启动
│   ├── QuickToolsPlugin\                 # 极客工具（强密码/纯前端SVG二维码/简繁翻译/公网IP短链）
│   ├── RemindersPlugin\                  # 提醒事项
│   ├── ShortcutsPlugin\                  # 快捷开关（系统音量/Wi-Fi/蓝牙/防休眠/内存清理等）
│   ├── SysMonPlugin\                     # 系统占用（CPU/GPU/内存/磁盘/网速）
│   └── WeatherPlugin\                    # 天气（实时天气 + 逐时/5 日预报 + 搜城）
└── src-tauri\                            # Rust + Tauri v2 原生桌面宿主
    ├── Cargo.toml                        # MinusOne 主程序 + license-signer 离线签发工具
    ├── tauri.conf.json                   # Tauri 配置（frontendDist = "../webui"）
    ├── build.rs                          # asInvoker 免提权 + PerMonitorV2 清单嵌入
    ├── icons\MinusOne.ico                # 应用图标
    └── src\
        ├── main.rs                       # 单实例互斥与唤醒入口
        ├── lib.rs                        # Tauri 初始化、系统托盘、m1asset 资源协议
        ├── bin\license_signer.rs         # 纯 Rust 离线激活码签发工具
        ├── models.rs                     # 配置模型（v1~v5 自动迁移）与全量桥接数据结构
        ├── log.rs                        # 3MB 环形截断日志 MinusOne.log
        ├── storage.rs                    # 双模式 Data\ 存储与原子写入
        ├── licensing.rs                  # Base32 + ECDSA P-256 + Win32 DPAPI 离线授权（100% 兼容旧版 license.json）
        ├── plugins.rs                    # plugin.json 零开销清单发现
        ├── win32.rs                      # DWM 透明无框合成、Progman 桌面嵌入、遮挡/全屏/游戏模式检测
        ├── edge_trigger.rs               # 原生 Win32 分层右侧贴边触发条（零全局钩子、零额外 WebView2）
        ├── notification.rs               # 原生 Win32 分层毛玻璃横幅通知栈
        ├── sidebar.rs                    # 侧边栏状态机（防闪烁预唤醒抬升）与 49 类 WebUI 消息路由
        ├── services\                     # 系统遥测、快捷控制、SMTC 媒体、蓝牙/罗技电量、剪贴板、局域网快传、天气、自动更新等
        │   └── capture.rs                # 截图原生服务：GDI 抓屏/选区/滚动拼接/固定贴图/取色/水印/GIF 录屏/快捷键

```

---

## 7. 本地构建、自动打包与运行
> **强制开发约定（每次改代码必做）**：**每次修改任何运行代码（Rust 宿主、WebUI、插件或安装器）后，必须执行 `packaging\pack.ps1` 重新生成 `dist\` 下的全部内容**（包括 `dist\MinusOne\`、`dist\v<版本>\安装-MinusOne.bat`、`dist\v<版本>\MinusOne-v<版本>-win-x64.zip` 以及独立一键安装程序 `dist\v<版本>\MinusOne-Setup-v<版本>-win-x64.exe`），严禁只改代码不更新 `dist\` 产物。若**没有修改代码、仅修改说明文档**（如 `AGENT.md`、`README.md`、`docs\` 等），则无需重新打包，详见 §8.1 第 4 条。

### 一键打包（唯一推荐入口）

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\packaging\pack.ps1
# 可选：-NoZip 不出压缩包与安装器 / -SkipBuild 只重新组装已有产物
```

脚本按顺序完成：读取 `src-tauri\Cargo.toml` 的 `version`（并同步 `tauri.conf.json`）→ 停止运行中的实例 → 备份并稍后还原 `dist\MinusOne\Data\`（本地数据不入包）→ `cargo build --release --bin MinusOne` 编译免运行库单文件原生程序 → 部署 `plugins\*` Web 插件到 `dist\MinusOne\Plugins\<槽位>\` → 清理日志 → 写入安装/卸载脚本 → 生成绿色分发包 `.zip` 与独立一键安装程序 `MinusOne-Setup-v<版本>-win-x64.exe`（基于 `packaging\SetupStub.cs` 内嵌压缩包编译，免下载 `.NET 8` 运行库、免管理员提权，小白双击秒装）。

### 产物布局（全部在 `dist\`）

```
dist\
├── MinusOne\                              # 可直接运行的免运行库原生目录
│   ├── MinusOne.exe                       # 单文件原生 Tauri/Rust 主程序（内嵌 WebUI）
│   ├── Plugins\Clipboard|FileDrop|Music|Photos|QuickLinks|Reminders|Shortcuts\
│   ├── 卸载-MinusOne.bat
│   └── Data\                              # 运行时生成，本地数据，不进 zip / exe
├── 安装-MinusOne.bat                       # 脚本版安装器（源文件在 packaging\，版本号由脚本注入）
├── MinusOne-v<版本>-win-x64.zip            # 绿色便携分发包（不含 Data\）
└── MinusOne-Setup-v<版本>-win-x64.exe      # 独立单文件图形化一键安装程序（供小白直接下载双击秒装）
```

### 日常调试命令

```powershell
cargo check --manifest-path .\src-tauri\Cargo.toml --bins
cargo run --manifest-path .\src-tauri\Cargo.toml --bin MinusOne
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

### 8.1 强制双仓同步、版本递增与更新说明规范
**每次发布新版本或对外同步到 GitHub 与 Gitee 时，必须严格遵守以下四条规则：**

1. **每次发版必须更新版本号，严禁同版本覆盖**：
   - 主程序从 `1.8.16` 升至 `1.9.0`，此后按本次发布相对上次正式版的变更内容递增版本号。
   - 主版本号（首位）和修订号（末位）可以有多位数字，次版本号（中间位）只能是 `0` 至 `9` 的一位数字。
   - **包含新增功能**（包括同时有修复或优化）时，次版本号加 1，修订号归零，例如 `2.0.3` → `2.1.0`。次版本号已是 9 时，主版本号加 1，次版本号和修订号都归零，例如 `1.9.12` → `2.0.0`。
   - **仅修复或优化**时，修订号加 1，例如 `1.9.9` → `1.9.10`。同一待发布版本反复测试打包不重复递增。
   - 在 `src-tauri/Cargo.toml` 中设置 `version`，同步核对 `Cargo.lock` 中主程序版本。`pack.ps1` 会自动同步至 `tauri.conf.json`。
   - **严禁复用已发布过的版本号强推覆盖旧 Tag 或旧 Release**（一是为了保留清晰可追溯的历史版本归档，二是为了让老版本客户端的内置自动更新功能能通过版本号比对立即检测到新版本）。`publish-release.ps1` 会自动检查远端 Tag，若检测到同版本号已存在将直接拒绝覆盖。
2. **每次发版必须说明详细的升级内容**：
   - 发版前必须结合上一个 Tag 之后的实际改动，通过 `-ReleaseNotes`（或 `-NotesFile`）编写**详细、具体的升级内容说明**，按 **新增功能 / 体验优化 / 问题修复** 清晰分条列出（说明具体改了什么功能、解决了什么问题、给用户带来什么变化），同步展示在 GitHub Releases 与 Gitee 发行版页面中。
   - **严禁使用敷衍的占位描述**（如仅写“更新版本”“修复已知问题”“日常维护”等）。
3. **双仓代码与 `.exe` 同步发布（有代码变更时）**：
   - 同时将源码与新版本标签 `v<版本>` 推送到 GitHub 与 Gitee，并将最新编译的 `MinusOne-Setup-v<版本>-win-x64.exe` 与 `MinusOne-v<版本>-win-x64.zip` 同步上传至两个仓库的发行版：

```powershell
# 1) 按上面的规则在 src-tauri/Cargo.toml 设置本次发布版本号
# 2) 一键执行：隐私审计 -> 版本防覆盖检查 -> pack.ps1 打包 -> 双仓推送代码与新 Tag -> 双仓发布 EXE 发行版与更新说明
powershell -NoProfile -ExecutionPolicy Bypass -File .\packaging\publish-release.ps1 -ReleaseNotes "### 更新内容`n- 新增 ...`n- 优化 ...`n- 修复 ..."
```

4. **仅修改说明文档时：只提交推送代码，不需要发版**：
   - 若本次仅修改说明文档或文档展示图片（如 `AGENT.md`、`README.md`、`docs\`、`LICENSE` 等），**没有修改任何主程序、WebUI、SDK、插件或打包安装器代码**，则**只做 `git commit` 并同步推送分支到 GitHub 与 Gitee，不需要执行 `pack.ps1` 打包、不需要升级版本号、也不需要发版上传 `.exe` / `.zip`**（避免无实质代码变化的空版本触发存量用户客户端无意义的自动更新下载）：

```powershell
git add AGENT.md README.md
git commit -m "📝 docs: 更新说明文档"
git push github HEAD:main
git push gitee HEAD:main
git push gitee HEAD:master
```

- **GitHub 发布通道**：推送 `main` 分支与 `v<版本>` 标签，并通过 GitHub Releases API 自动创建/更新对应 Release，上传 `MinusOne-Setup-v<版本>-win-x64.exe` 与 `MinusOne-v<版本>-win-x64.zip`。
- **Gitee 发布通道**：推送 `main` / `master` 分支与 `v<版本>` 标签，通过系统环境变量 `GITEE_TOKEN_MINUS_ONE`（脚本自动从 Machine / User / Process 环境变量读取，绝不入库）调用 Gitee OpenAPI 自动创建/更新 Gitee「发行版（Releases）」并上传 `MinusOne-Setup-v<版本>-win-x64.exe` 与 `MinusOne-v<版本>-win-x64.zip` 附件，同时更新 `release` 孤立分支提供免登录一键直连下载。
- **上新小组件通知（自动维护，无需手改）**：宿主以 v1.0.1 随包的 17 款插件（`models.rs` 中 `LEGACY_BUILTIN_PLUGIN_IDS`，严禁修改）为基线，启动时将已发现插件与 `settings.json` 的 `knownPluginIds` 比对，新增插件首次打开时一次性弹出「上新 N 款小组件」通知并并入记录；通知被关闭或全屏游戏静默时不记账、下次启动再提醒。发现新版本同理按 `notifiedUpdateVersion` 每版本只提醒一次。

### 8.2 密钥与隐私文件严禁上传红线
上传代码前必须确保以下文件被 `.gitignore` 与 `publish-release.ps1` 安全门禁严格排除，**绝对禁止提交或推送到任何远端仓库**：
- **授权签名私钥与令牌**：`%USERPROFILE%\.minusone\private.pem`、任何 `*.pem`、`*.key`、`*.pfx`、`*.p12`、`*.snk`、`*.lic`、`*.token`、`.env*`。
- **本地运行与用户隐私数据**：`Config\`、`Data\`、`settings.json`、`license.json`、`weather-cache.json`、`MinusOne.log*`。
- **个人收款码与微信二维码原图**：`webui/assets/*.png`、`*.jpg`（三张码的公开范围见 §9.3：入群码与作者码入库，赞赏码排除；改动前需作者本人确认）。
- **本地开发工具与会话缓存**：`.workbuddy\`（含浏览器缓存与会话记忆）、`.idea\`、`.vs\`、`dist\`、`bin\`、`obj\`。

---

## 9. README 与截图资源维护

### 9.1 内容分工（强制）
- **`README.md` 只写面向用户的内容**：这是什么、能干什么、怎么装、怎么用、去哪里反馈。不要在里面写构建命令、目录结构、架构红线、发布流程。
- **一切开发性内容写在本文件**：架构与合规红线（§2）、插件与布局规范（§3~§5）、目录结构（§6）、构建打包（§7）、双仓发布（§8）。README 里只保留一个指向本文件的链接。
- **「目前开放的组件与功能一览」置底与新增必更规范**：`README.md` 中的 `## 目前开放的组件与功能一览` 固定放在文档下半部分（`## 下载安装` 与 `## 数据都在本地` 之后、`## 用户交流群` 之前），防止随组件扩充拉长首屏阻塞下载与核心特性阅读；**后续每新增一款小组件，必须在此表格中同步新增对应条目并更新开放组件总数**。

### 9.2 截图资源
- 图片统一放 `docs\assets\`，格式 **WebP（quality 88~92）**，宽度按展示宽度的 2 倍导出（Retina），单张控制在 100KB 以内。
- 图片由 `design\index.html` **离屏渲染**生成（与运行态视觉一致，2x devicePixelRatio），不使用手工截图，避免 DPI 缩放出糊、壁纸和桌面图标不一致。
  **唯一例外**是 `docs\assets\memory.webp`（任务管理器实拍）：必须先在搜索框按 `minusone` 筛选、裁到只剩表头与两行进程，不要露出别的应用和无关数字。
- 渲染脚本：`tools\readme-assets\shoot.mjs`（Playwright + 本机 Chrome 截取各状态）→ `tools\readme-assets\build.py`（PIL 裁剪、缩放、转 WebP）。
  ```powershell
  cd tools\readme-assets
  npm i playwright-core
  node shoot.mjs          # 输出到 .workbuddy\tmp-assets\
  python build.py         # 输出到 docs\assets\
  ```
- 截图里**不要出现设计稿自用的示例文案**（如「输出 WinUI 3 原型」「右侧面板 = 网格容器」），裁切时避开 `提醒事项` 与 `备忘录` 两块；也不要把调试浮层（边缘提示、设计参数面板）带进图。
- 改动较大导致界面变化时，重新跑一遍上面两步覆盖 `docs\assets\` 同名文件即可，README 不需要改动。

### 9.3 二维码
- 三张码都在 `webui\assets\`：`qr-pay.png`（赞赏）、`qr-group.png`（入群）、`qr-author.png`（作者微信），600×600、带白色静区。
- **公开策略**：`qr-group.png` 与 `qr-author.png` 随源码提交，README 直接引用这两张（不再在 `docs\assets\` 存副本，一份码一个来源）；
  `qr-pay.png` 仍在 `.gitignore` 里排除，只随 `pack.ps1` 进 `dist`，不进源码分支。
- 调整公开范围时必须**同时**改 `.gitignore` 与 README 的 `<img>`，只改一边会出现「仓库里没图 → 破图」或「码已泄露还以为没公开」。
- **绝不要对码图做有损压缩**（有损 WebP / JPEG 会破坏码点导致扫不出来）；要压缩用无损 WebP（`lossless=True`）。
