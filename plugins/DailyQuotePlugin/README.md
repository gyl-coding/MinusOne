# 每日一读（plugin.dailyquote）

- **功能介绍**：聚合「今日古诗词」「一言金句」与内置离线「成语词典」，内置精选古典诗词与名言离线兜底库，支持一键复制到剪贴板与成语检索。
- **四档尺寸与交互**：
  - **细（Slim）**：单行精选诗句 / 金句 / 成语，点击直接复制并弹出反馈提示。
  - **小（Small）**：顶部切换模式与换一条按钮，居中展示 2~3 行诗句或成语及出处。
  - **中（Medium）**：横向书签排版，左侧竖线点缀 + 正文与作者朝代，右上角支持切换模式、复制与换一条。
  - **大（Large）**：顶部「古诗词 / 一言 / 成语词典」分段切换，支持展示完整诗文或成语拼音/释义/出处/例句，成语模式支持关键词搜索。
- **是否联网**：诗词与一言按需联网并缓存 ≥30 分钟（断网无缝回退离线精选库），成语词典 100% 离线。
- **HTTPS 数据来源**：
  - `https://v2.jinrishici.com/one.json`（今日诗词）
  - `https://v1.hitokoto.cn` / `https://60s.viki.moe/v2/hitokoto`（一言金句）
- **配置与缓存**：默认阅读频道存于 `Data\Plugins\plugin.dailyquote\config.json`，内容缓存存于 `cache\` 子目录。
- **作者**：gyl
- **作者主页**：https://gyl-coding.github.io/gyl_coding/
- **作者联系**：https://github.com/gyl-coding/MinusOne/issues
- **仓库**：https://github.com/gyl-coding/MinusOne
