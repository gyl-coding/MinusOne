# 财经速览（plugin.finance）

- **功能介绍**：聚合 A 股自选行情、常用外币实时汇率换算与全国 31 省汽柴油参考油价，支持自定义增删自选股代码、切换基准货币与所在省份。
- **四档尺寸与交互**：
  - **细（Slim）**：单只主选股现价与红涨绿跌胶囊，点击图标切换模式或自选股。
  - **小（Small）**：顶部切换「A股 / 汇率 / 油价」，展示单股高低开详情、汇率速算或 92/95/89/0# 油价四格。
  - **中（Medium）**：左侧主股走势区间条 / 汇率换算 / 省份油价主卡，右侧自选股列表或主要币种速览。
  - **大（Large）**：顶部「A股自选 / 汇率换算 / 今日油价」三标签页，支持卡片内增删自选代码、输入金额换算与切换省份。
- **是否联网**：是（仅在面板可见时按需刷新，隐藏休眠态零请求，断网自动回退本地缓存）。
- **HTTPS 数据来源**：
  - `https://push2.eastmoney.com` / `https://qt.gtimg.cn`（A 股行情，≥15 分钟缓存）
  - `https://open.er-api.com` / `https://api.frankfurter.dev`（实时汇率，≥60 分钟缓存）
  - `https://datacenter-web.eastmoney.com`（分省参考油价，≥6 小时缓存）
- **配置与缓存**：自选股列表、币种与省份存于 `Data\Plugins\plugin.finance\config.json`；接口缓存存于 `cache\` 子目录。
- **作者**：gyl
- **作者主页**：https://gyl-coding.github.io/gyl_coding/
- **作者联系**：https://github.com/gyl-coding/MinusOne/issues
- **仓库**：https://github.com/gyl-coding/MinusOne
