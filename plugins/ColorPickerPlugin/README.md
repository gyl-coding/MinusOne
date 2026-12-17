# 取色器（plugin.colorpicker）

- **功能介绍**：屏幕像素取色，采样时显示 11×11 放大镜与十字光标；取色后弹出确认卡片显示色块与 HEX / RGB，同时自动复制到系统剪贴板并同步回组件卡片，保留最近 24 个色卡，点击色卡可回填复制。
- **交互**：点击「屏幕取色」进入取色态，移动鼠标预览，左键确认，`Esc` 取消。
- **是否联网**：否。取色由原生 GDI 抓屏采样完成。
- **数据来源**：仅读取当前屏幕像素；最近颜色保存在 `<安装目录>\Data\Plugins\plugin.colorpicker\config.json`。
- **作者**：sk
- **作者联系**：https://gitee.com/yuanlinyan/minus-one/issues
- **仓库**：https://gitee.com/yuanlinyan/minus-one
- **主页**：https://gitee.com/yuanlinyan
- **视觉演示**：随主仓库发行版内置，可在编辑模式组件库中查看深色 / 浅色及四档尺寸实际渲染。
