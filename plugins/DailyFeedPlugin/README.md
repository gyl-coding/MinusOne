# 今日热榜（plugin.dailyfeed）

- **功能介绍**：聚合微博、知乎、B 站、IT 之家实时热榜，以及百度热搜与「历史上的今天」，点击热榜条目通过系统默认浏览器打开阅读。
- **四档尺寸与交互**：
  - **细（Slim）** 单行展示，滚轮可前后切换，右侧箭头切换下一条，循环浏览整榜。
  - **小（Small）** 顶部切换榜单，紧凑列表每批加载 3 条。
  - **中（Medium）** 顶部切换频道，显示更新时间和热度或年份，每批加载 4 条。
  - **大（Large）** 支持全部 6 个频道，每批加载 9 条。
- 小、中、大列表会自动补到可滚动，接近底部时继续追加，直到显示完本次接口返回的全部条目。各平台榜单长度不同，不拼接往期内容。
- **是否联网**：是（热榜 ≥20 分钟缓存，历史今天 ≥6 小时缓存，隐藏休眠态零请求，断网自动回退缓存）。
- **HTTPS 数据来源**：
  - `https://uapis.cn`（百度热搜、B 站、IT 之家及微博、知乎备用源）
  - `https://60s.b23.run`（微博、知乎、历史上的今天）
  - `https://baike.baidu.com`（历史上的今天备用源）
- **配置与缓存**：默认频道存于 `Data\Plugins\plugin.dailyfeed\config.json`，榜单缓存存于 `cache\` 子目录。
- **作者**：gyl
- **作者主页**：https://gyl-coding.github.io/gyl_coding/
- **作者联系**：https://github.com/gyl-coding/MinusOne/issues
- **仓库**：https://github.com/gyl-coding/MinusOne
