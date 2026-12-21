# 星座运势（plugin.horoscope）

- **功能介绍**：支持十二星座自由切换，每日展示综合、事业、财运、爱情、健康五维运势指数，以及幸运色、幸运数字、速配星座、今日宜忌与详细简评；每个星座每天仅拉取一次并缓存全天，离线自动回退确定性每日简评。
- **四档尺寸与交互**：
  - **细（Slim）**：星座矢量徽标 + 星座名（点击轮换）+ 今日综合运势百分比胶囊。
  - **小（Small）**：顶部切换星座与综合评分，中间综合/事业/财运三条迷你进度条，底部一句话简评。
  - **中（Medium）**：左侧星座徽标、切换与幸运色/幸运数字，右侧四维运势进度条与简评。
  - **大（Large）**：顶部十二星座下拉与前后切换，完整五维指数、幸运三标签、宜/忌卡片及分维度详细运势解析。
- **是否联网**：是（每日每个星座仅拉取一次 HTTPS 公开源并全天缓存，隐藏休眠态零请求，断网无缝回退离线每日数据）。
- **HTTPS 数据来源**：`https://v2.xxapi.cn/api/horoscope`
- **配置与缓存**：所选星座存于 `Data\Plugins\plugin.horoscope\config.json`，每日运势缓存存于 `cache\horo_<sign>.json`。
- **作者**：gyl
- **作者主页**：https://gyl-coding.github.io/gyl_coding/
- **作者联系**：https://github.com/gyl-coding/MinusOne/issues
- **仓库**：https://github.com/gyl-coding/MinusOne
