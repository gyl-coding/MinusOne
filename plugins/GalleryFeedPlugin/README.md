# 随机画报（plugin.galleryfeed）

- **功能介绍**：圆角满幅桌面画报相框，内置「必应壁纸」「精选风光」「治愈猫咪」「元气萌犬」「插画集」五个合规主题频道，支持预加载无闪切换、悬停换图与浏览器打开高清原图。
- **四档尺寸与交互**：
  - **细（Slim）**：左侧圆角缩略图 + 当前画报主题标题 + 右侧换一张按钮。
  - **小（Small） / 中（Medium） / 大（Large）**：满幅圆角相框卡片，底部轻盈渐隐展示作品标题与频道名，悬停或点击顶部操作胶囊即可切换频道、换下一张或打开高清原图。
- **是否联网**：是（必应壁纸与风光列表缓存 ≥6 小时，隐藏休眠态自动停止轮播，断网无缝回退渐变艺术画布）。
- **HTTPS 数据来源**：
  - `https://uapis.cn/api/v1/image/bing-daily/history` / `https://bing.biturl.top`（必应每日壁纸）
  - `https://picsum.photos/v2/list`（精选风光摄影）
  - `https://api.thecatapi.com/v1/images/search`（治愈猫咪）
  - `https://dog.ceo/api/breeds/image/random`（元气萌犬）
  - `https://v2.xxapi.cn/api/randomAcgPic`（插画集）
- **配置与缓存**：默认频道存于 `Data\Plugins\plugin.galleryfeed\config.json`，最新画报 URL 缓存于 `cache\` 子目录。
- **作者**：gyl
- **作者主页**：https://gyl-coding.github.io/gyl_coding/
- **作者联系**：https://github.com/gyl-coding/MinusOne/issues
- **仓库**：https://github.com/gyl-coding/MinusOne
