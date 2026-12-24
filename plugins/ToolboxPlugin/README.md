# 工具箱（plugin.toolbox）

从组件库添加工具箱，默认使用中号。点击入口打开工具，点击「工具箱」宫格按钮返回。细号仅显示图标，计算器使用键盘输入。支持细、小、中、大四种尺寸。

- 计算器、截图工具、取色器、剪贴板按需调用对应内置插件，计算器聚焦时按 Esc 清零。计算历史和取色记录保存在工具箱自己的配置中。
- JSON 支持本地格式化、压缩和复制。数字使用 JavaScript 数值精度。
- 时间戳支持秒、毫秒与本地日期时间互转。编辑日期时间会生成毫秒时间戳。
- 汇率转换复用财经速览，打开时从 open.er-api.com 或 api.frankfurter.dev 获取汇率，缓存一小时。金额留在本地。显示「参考汇率」时为离线示例值。
- 大写表展示零到玖，点击复制单个汉字。

作者 [gyl](https://gyl-coding.github.io/gyl_coding/)，可通过 [Issues](https://github.com/gyl-coding/MinusOne/issues) 反馈。

![浅色工具箱](light.webp)
![深色工具箱](dark.webp)
