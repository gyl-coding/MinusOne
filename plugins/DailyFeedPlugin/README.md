# 今日热榜（plugin.dailyfeed）

- **功能介绍**：聚合微博、知乎、B 站、IT 之家实时热榜，以及「每日 60 秒读懂世界」与「历史上的今天」，点击热榜条目通过系统默认浏览器打开阅读，点击 60 秒简报一键复制。
- **四档尺寸与交互**：
  - **细（Slim）**：来源徽章 + 头条单行标题，点击右侧箭头在 Top 5 之间轮换，点击标题直达原文。
  - **小（Small）**：顶部切换榜单类别，展示前三名紧凑头条。
  - **中（Medium）**：顶部频道切换 + 更新时间 + 刷新按钮，展示 4 条热榜与热度/年份标签。
  - **大（Large）**：完整 6 频道分段标签（微博 / 知乎 / B站 / IT之家 / 60秒 / 历史今天），展示 7~8 条热榜列表。
- **是否联网**：是（热榜 ≥20 分钟缓存，60 秒与历史今天 ≥6 小时缓存，隐藏休眠态零请求，断网自动回退缓存）。
- **HTTPS 数据来源**：
  - `https://uapis.cn`（微博 / 知乎 / B 站 / IT 之家热榜）
  - `https://60s.viki.moe`（每日 60 秒简报 / 历史上的今天）
  - `https://baike.baidu.com`（历史上的今天备用源）
- **配置与缓存**：默认频道存于 `Data\Plugins\plugin.dailyfeed\config.json`，榜单缓存存于 `cache\` 子目录。
- **作者**：gyl
- **作者主页**：https://gyl-coding.github.io/gyl_coding/
- **作者联系**：https://github.com/gyl-coding/MinusOne/issues
- **仓库**：https://github.com/gyl-coding/MinusOne
