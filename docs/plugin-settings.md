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

- 字段按数组顺序显示。当前支持布尔开关，键名以英文字母开头，仅含英文字母、数字或下划线，禁用 `constructor`、`prototype`。每个键只保留第一个有效定义。
- `requires` 只能引用同组内无依赖的开关。关闭父项时禁用子项并保留原值。插件执行业务时也要检查父项。无效依赖不会显示。
- 涉及隐私的开关默认关闭，可用 `confirmOnEnable` 声明开启前的提示文案。用户取消时不写入配置，关闭开关无需确认。
- 两个设置入口都使用插件发现结果。刷新插件可重新读取清单。设置写入数据目录下的 `Plugins/<插件 ID>/config.json`，每次仅更新已声明的单个开关。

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
4. 如果组件会异步回写整个配置且设置开关只允许在设置页修改，覆盖 `preserve_switches()` 并返回 `true`，参考正在播放插件。允许组件自行切换的字段保留默认行为。

原生实现随宿主编译，修改后需要重新构建。运行时只读取清单，不编译或执行插件目录中的 Rust 文件。外部 Web 小组件仍可只用清单和 `onConfigUpdated` 接入设置。

## 打包和验证

- `packaging/pack.ps1` 对纯设置插件只复制清单。当前 `packaging/pack-msix.ps1` 跳过纯设置插件，使用 `--no-default-features` 排除消息接管实现。新增可进商店的纯设置插件时需同步调整打包筛选和测试。
- 新增内置插件后更新 `src-tauri/src/plugins.rs` 的清单与组件数量断言。核对两个设置入口、依赖开关、重启持久化、刷新移除、组件库和上新通知。

```powershell
cargo test --manifest-path src-tauri/Cargo.toml --lib
cargo test --manifest-path src-tauri/Cargo.toml --lib --no-default-features
```
