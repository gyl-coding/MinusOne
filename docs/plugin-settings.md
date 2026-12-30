# 插件设置开发指南

## 选择插件类型

| 类型 | 插件目录示例 | 加载方式 |
| --- | --- | --- |
| 带设置的小组件 | `plugins/ClockPlugin`、`plugins/MusicPlugin` | 保留小组件入口，设置可独立使用 |
| 纯设置插件 | `plugins/WeChatPlugin`、`plugins/DingTalkPlugin` | 清单声明 `settingsOnly: true`，无需小组件入口 |

## 在插件目录声明设置

在现有 `plugin.json` 中加入以下字段。保留插件的唯一 ID、名称、版本及作者信息。小组件省略 `settingsOnly`。

```json
{
  "settingsOnly": true,
  "settings": [
    { "type": "switch", "key": "enabled", "label": "开启提醒", "default": false },
    { "type": "switch", "key": "showPreview", "label": "显示预览", "default": false, "requires": "enabled" }
  ]
}
```

- 字段按数组顺序显示。键名以英文字母开头，仅含英文字母、数字或下划线，禁用 `constructor`、`prototype`。每个键只保留第一个有效定义。
- `requires` 只能引用同组内无依赖的开关。关闭父项时禁用子项并保留原值。插件执行业务时也要检查父项。无效依赖不会显示。
- 涉及隐私的开关默认关闭，可用 `confirmOnEnable` 声明开启前的提示文案。用户取消时不写入配置，关闭开关无需确认。
- 两个设置入口均使用插件发现结果，每次仅更新已声明的字段。便携版的插件配置位于程序旁的 `Config/<插件 ID>.json`，其他模式位于应用数据目录的 `Config`。天气城市同时同步到天气服务。首次启动时自动迁移旧版 `Data/Plugins/<插件 ID>/config.json`，优先使用已有的新文件。
- 迁移时先退出两端程序，再将 Config 复制到目标目录。同名文件会被替换。配置可能包含便签、提醒和本机路径，复制前注意隐私。全局设置、桌面布局和侧栏布局保存在 `Config/settings.json`，启动时自动迁移旧的 `Data/settings.json`。专业版授权保存在 `Config/license.json`，仍绑定原设备，跨设备复制时请保留目标端授权。照片原图、缓存、剪贴板历史和屏幕时长统计不随 Config 迁移。
- 日历订阅和天气缓存统一存放在 `Data/Plugins/plugin.calendar/cache` 与 `Data/Plugins/plugin.weather/cache`。升级会核对迁移内容，仅清理已验证的源文件和空目录。无法验证的旧文件会保留，下次启动重试。更早的 `Data/weather-cache.json` 与当前缓存不同时会保存在 `Data/Plugins/plugin.weather/legacy`，可用于读取回退。

## 为内置插件实现独立设置类

每个带设置的内置插件在自己的目录新建 `settings.rs`。Rust 使用一个结构体实现公共接口。以下以时钟为例。

```rust
pub(super) struct ClockSettings;

impl super::PluginSettings for ClockSettings {
    fn id(&self) -> &'static str { "plugin.clock" }
}
```

1. 在 `src-tauri/src/sidebar/plugin_settings.rs` 用 `#[path]` 引入该文件，在 `HANDLERS` 中注册实例。ID 必须与清单一致。模块和实例使用相同的功能开关。
2. 纯设置插件实现 `settings_only()` 并返回 `true`。宿主只识别内置目录中已注册的纯设置插件。启动和刷新时核对清单，插件移除后停止相关服务。
3. 需要立即调整原生服务时实现 `changed(&self, core: &super::AppCore)`。仅通过组件响应配置时使用默认实现，在组件的 `onConfigUpdated` 中同步状态。
4. 默认由设置页管理已声明的字段。卡片需要支持快捷切换时声明 `cardEditable: true`。卡片使用 `ctx.savePluginConfig` 保存业务数据，宿主只合并变化的字段，并校验可交互设置的原值。单项设置也可以调用 `ctx.setSetting(key, value)`。
5. 在 `normalize` 中实现插件特有的格式转换和校验。在 `action` 中处理操作请求并返回允许的宿主命令。`decorate` 可以提供来自原生服务的初始值，`legacy_scope` 指定旧组件配置的读取位置。
6. 同一插件的不同卡片共享一份配置。宿主持锁读取、校验并原子写入，落盘后通过 `pluginConfigUpdated` 刷新两个设置入口和已挂载的卡片。旧版时钟、日历、专注计时首次写入时继承旧组件配置，原文件保留。

## 分类和入口

在清单顶层用 `settingsCategory` 声明分类名，同名分类自动合并，缺省时归入「其他」。两个设置入口都默认展示所有字段。搜索可匹配分类、插件名或字段名。

宿主仅为有有效设置的已挂载卡片提供右上角齿轮，刷新清单时同步增删。编辑布局时，鼠标移入卡片，齿轮与移除按钮一起显示，移出或拖动时一起隐藏。在桌面或侧滑模式下，右键单击卡片可临时显示齿轮，移出卡片即隐藏。专注计时会在齿轮旁同时显示重置按钮。插件无需重复绘制设置按钮。列表通过六点手柄拖动排序，也可以聚焦手柄后按上下方向键调整。

## 控件声明

| 类型 | 声明与行为 |
| --- | --- |
| `switch` | 布尔值，支持依赖与开启确认 |
| `number`、`slider` | 数值，声明 `min`、`max`、`step` 和 `unit` |
| `select` | 单选，`options` 为值到名称的映射 |
| `slots`、`layouts` | 固定槽位或按尺寸选择，对应数组或对象 |
| `text`、`url` | 文本或地址，回车或点击保存后提交 |
| `tags` | 字符串数组，可设数量上下限 |
| `multiSelect`、`sortableList` | 可选列表，值为选中的选项标识数组 |
| `editableList` | 对象列表，`columns` 指定可编辑字段，可声明预设和原生选择器 |
| `filePicker`、`folderPicker`、`searchSelect` | 文件、目录、搜索选择，配合本插件的原生操作实现 |
| `info`、`action` | 只读信息和操作按钮，不允许作为普通字段写入 |

所有控件必须声明 `type`、`key`、`label` 和 `default`，操作按钮的默认值为 `null`。卡片调用 `ctx.openSettings?.()` 可直接打开本插件分组。不要在公共渲染器中添加插件名称或专用字段判断。

天气插件用 `searchSelect` 的 `multiple` 模式管理城市。列表项包含 `id` 和 `name`，`activeKey` 指向当前城市 ID，`min` 指定最少保留的城市数。搜索结果通过 `select` 添加并选中，点击标签发送 `activate`，点击「×」发送 `remove`。卡片上的双箭头通过 `ctx.weather.nextCity()` 按保存顺序切换。

日历卡片点击日期只在卡片内查看当天日程。中、大卡片再次点击选中日期可恢复整月，细、小卡片点击左上角返回。只有右上角「＋」通过 `ctx.openSettings("agenda/add/2026-12-30")` 打开选中日期的新增表单。两种设置模式都使用宿主内置的 `webui/agenda.js`，可以在插件设置内查看和管理日程。日程只更新提醒事项中的单条记录，订阅地址和节假日数据仍由日历插件管理。

原生实现随宿主编译，修改后需要重新构建。运行时只读取清单，不编译或执行插件目录中的 Rust 文件。外部 Web 小组件仍可只用清单和 `onConfigUpdated` 接入设置。

## 打包和验证

- `packaging/pack.ps1` 对纯设置插件只复制清单。当前 `packaging/pack-msix.ps1` 跳过纯设置插件，使用 `--no-default-features` 排除消息接管实现。新增可进商店的纯设置插件时需同步调整打包筛选和测试。
- 新增内置插件后更新 `src-tauri/src/plugins.rs` 的清单与组件数量断言。核对两个设置入口、依赖开关、重启持久化、刷新移除、组件库和上新通知。

```powershell
cargo test --manifest-path src-tauri/Cargo.toml --lib
cargo test --manifest-path src-tauri/Cargo.toml --lib --no-default-features
```
