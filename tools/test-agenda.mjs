import assert from "node:assert/strict";
import { indexAgenda } from "../webui/agenda.js";

// 跨年时保留今天未完成的日程；同一天按时间排列，重复日程只预览下一次。
const today = "2026-12-31";
const byDay = indexAgenda([
  { text: "聚餐", due: "2027-01-01T18:00" },
  { text: "复盘", due: "2026-12-31T09:00" },
  { text: "已完成", due: "2026-12-31T08:00", done: true },
  { text: "已删除", due: "2026-12-31T10:00", deleted: true },
  { text: "昨天", due: "2026-12-30T18:00" },
  { text: "未定时待办" },
  { text: "晨读", due: "07:30", repeatDays: [4, 5], repeatFrom: "2026-01-01", done: true, doneDate: today },
  { text: "周会", due: "10:00", repeatDays: [1], repeatFrom: "2027-01-02" },
]);

assert.deepEqual(byDay.upcoming(today), [
  { name: "复盘", day: today, time: "09:00" },
  { name: "晨读", day: "2027-01-01", time: "07:30" },
  { name: "聚餐", day: "2027-01-01", time: "18:00" },
  { name: "周会", day: "2027-01-04", time: "10:00" },
]);
assert.deepEqual(byDay(today).map(r => r.item.text), ["晨读", "已完成", "复盘"]);
assert.deepEqual(byDay("2027-01-01").map(r => r.item.text), ["晨读", "聚餐"]);
assert.deepEqual(indexAgenda([]).upcoming(today), []);
console.log("日程预览与按日详情校验通过");
