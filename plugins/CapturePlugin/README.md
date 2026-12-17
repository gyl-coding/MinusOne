# 截图工具（plugin.capture）

- **功能介绍**：区域与全屏截图，截图后进入标注窗口，支持矩形、椭圆、箭头、画笔、文字、马赛克标注以及橡皮擦、撤销、重做。
- **滚动截图**：点击「滚动截图」框选目标区域后，程序会自动、平滑地向下滚动页面，实时识别相邻画面的像素级位移并无缝拼接为一张长图（固定顶栏 / 侧栏不会重复出现），到达页面底部自动停止；过程中可按 `Enter` 提前完成、`Esc` 取消，完成后进入标注窗口。
- **录屏**：点击「录屏」框选区域后自动录制为本地 GIF 动图（最长约 16 秒），点击「停止并保存」或按 `Enter` 结束，`Esc` 取消。
- **固定到桌面**：在标注窗口点击「固定到桌面」（或按 `Ctrl+T`）会把图片固定为可拖动的桌面贴图窗口，滚轮缩放、双击或 `Esc` 关闭，标题栏可切换置顶 / 留在桌面。
- **其他动作**：标注窗口支持复制图片（`Ctrl+C`）与另存 PNG（`Ctrl+S`）；组件面板的「固定到桌面」可再次固定最近一次截图。
- **交互**：框选区域时左键拖拽确认、`Esc` 取消；标注窗口 `Ctrl+Z` / `Ctrl+Y` 撤销重做；全局快捷键默认 `Alt+Shift+1` 区域截图、`Alt+Shift+2` 全屏截图、`Alt+Shift+3` 滚动截图、`Alt+Shift+4` 录屏、`Alt+Shift+5` 贴图（可在 `plugin.capture` 配置中用 `hk_editRegion` / `hk_editFullscreen` / `hk_scroll` / `hk_record` / `hk_pin` 自定义或留空禁用；仅在插件放置在面板时生效，移除插件后自动注销）。
- **是否联网**：否，也不依赖任何第三方工具或 Windows 截图工具。抓屏、滚动检测、拼接、标注、贴图、取色、GIF 录屏全部由应用内置的 Rust + Win32 GDI 原生实现，仅使用系统基础图形接口，临时图片保存在 `<安装目录>\Data\Plugins\plugin.capture\cache\`。
- **数据来源**：仅读取当前屏幕画面。
- **作者**：sk
- **作者联系**：https://gitee.com/yuanlinyan/minus-one/issues
- **仓库**：https://gitee.com/yuanlinyan/minus-one
- **主页**：https://gitee.com/yuanlinyan
