# 剪切板（ClipboardPlugin · `plugin.clipboard`）

- **功能介绍**：采用 Windows 原生事件通知 `AddClipboardFormatListener`（零全局钩子、零后台轮询、0% 空闲 CPU）记录系统剪切板历史，支持文本、截图图片与复制的文件列表；最多保留最近 **50 条记录**，支持关键词搜索、重要内容置顶固定（不被淘汰）、单条删除、一键清空及点击回填系统剪切板。
- **独立数据与缓存存储**：
  - 历史记录配置文件：`<安装目录>\Data\Plugins\plugin.clipboard\config.json`
  - 图片截图缩略与原图缓存：`<安装目录>\Data\Plugins\plugin.clipboard\cache\`（淘汰或清空时自动同步清理图片文件）
- **联网说明**：纯本地离线运行，零网络请求。
- **作者与主页**：[gyl](https://gyl-coding.github.io/gyl_coding/) · 仓库：https://github.com/gyl-coding/MinusOne · https://gitee.com/gyl_coding/minus-one
