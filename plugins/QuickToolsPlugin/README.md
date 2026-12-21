# 极客工具（plugin.quicktools）

- **功能介绍**：集合桌面高频开发者与效率微工具——CSPRNG 强密码生成器、零依赖本地 ISO QR 二维码 SVG 渲染、简繁转换 / Base64 / URL 编解码 / 中英互译，以及按需触发的公网 IP 归属与短链接生成。
- **四档尺寸与交互**：
  - **细（Slim）**：一键生成并复制强密码胶囊（点击右侧刷新生成新密码，点击中间复制）。
  - **小（Small）**：顶部切换「密码 / 二维码」，支持密码长度滑杆与即扫即用的 SVG 二维码展示。
  - **中（Medium）**：左侧 4 图标工具栏，右侧迷你工作台（即时预览二维码、密码、文本转换或 IP/短链）。
  - **大（Large）**：顶部「二维码 / 强密码 / 文本翻译 / IP·短链」四标签完整工作台，所有结果均支持一键复制。
- **是否联网**：密码生成、SVG 二维码、简繁转换、Base64 / URL 编解码 100% 本地离线；仅在用户主动点击「翻译」「查询公网 IP」「生成短链」按钮时按需发起 HTTPS 请求。
- **HTTPS 数据来源**：
  - `https://api.mymemory.translated.net`（按需中英互译）
  - `https://api.ip.sb/geoip` / `https://api.ipify.org`（按需查询本机公网 IP）
  - `https://is.gd/create.php`（按需生成短链接）
- **配置与缓存**：默认工具与密码偏好存于 `Data\Plugins\plugin.quicktools\config.json`，IP 查询缓存存于 `cache\ip.json`。
- **作者**：gyl
- **作者主页**：https://gyl-coding.github.io/gyl_coding/
- **作者联系**：https://github.com/gyl-coding/MinusOne/issues
- **仓库**：https://github.com/gyl-coding/MinusOne
