import assert from "node:assert/strict";
import { amountInWords } from "../plugins/ToolboxPlugin/widget.js";

// 金额边界、跨组补零、千位分隔和精度校验。
const cases = [
  ["0", "零元整"], ["0.01", "壹分"], ["0.50", "伍角"],
  ["10", "壹拾元整"], ["00100.50", "壹佰元伍角"],
  ["1001.01", "壹仟零壹元零壹分"], ["10001", "壹万零壹元整"],
  ["100000000", "壹亿元整"], ["100010001", "壹亿零壹万零壹元整"],
  ["1000000000000", "壹万亿元整"],
  ["9999999.92", "玖佰玖拾玖万玖仟玖佰玖拾玖元玖角贰分"],
  ["9999999.99￥", "玖佰玖拾玖万玖仟玖佰玖拾玖元玖角玖分"],
  ["9,999,999.99 ¥", "玖佰玖拾玖万玖仟玖佰玖拾玖元玖角玖分"],
  ["￥ 9,999,999.92", "玖佰玖拾玖万玖仟玖佰玖拾玖元玖角贰分"],
  ["9007199254740993.01", "玖仟零柒万亿壹仟玖佰玖拾贰亿伍仟肆佰柒拾肆万零玖佰玖拾叁元零壹分"]
];
for (const [input, expected] of cases) assert.equal(amountInWords(input), expected, input);
const invalid = ["", "-1", "1e7", "12,34", "1.001", "1.2.3", "10000000000000000"];
for (const input of invalid) assert.equal(amountInWords(input), "", input);
console.log("金额大写校验通过", cases.length + invalid.length);
