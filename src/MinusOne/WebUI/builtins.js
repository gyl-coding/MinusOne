/* ============================================================
   MinusOne Built-in Widgets (Clock, SysMon, Calendar, Battery, Focus, Notes)
   - 4 responsive sizes each: Slim (148x66), Small (148x148), Medium (312x148), Large (312x312)
   - Independent per-widget config stored in Data\Widgets\<typeId>\config.json
   - Zero continuous 60fps animations / zero idle GPU usage
   ============================================================ */

const WD = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];
const WD_SHORT = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const pad2 = n => String(n).padStart(2, "0");

const WORLD_CITIES = [
  { id: "Asia/Tokyo",        name: "东京" },
  { id: "Europe/London",     name: "伦敦" },
  { id: "America/New_York",  name: "纽约" },
  { id: "America/Los_Angeles", name: "洛杉矶" },
  { id: "Europe/Paris",      name: "巴黎" },
  { id: "Europe/Berlin",     name: "柏林" },
  { id: "Asia/Singapore",    name: "新加坡" },
  { id: "Asia/Seoul",        name: "首尔" },
  { id: "Asia/Dubai",        name: "迪拜" },
  { id: "Australia/Sydney",  name: "悉尼" },
  { id: "America/Chicago",   name: "芝加哥" },
  { id: "Asia/Hong_Kong",    name: "香港" }
];

// Built-in offline statutory Chinese holidays & makeup workdays (2025-2027) + .ics subscription overlay
const BUILTIN_CN_HOLIDAYS = {
  // 2025
  "2025-01-01": { name: "元旦", badge: "rest" },
  "2025-01-26": { name: "春节补班", badge: "work" },
  "2025-01-28": { name: "除夕", badge: "rest" },
  "2025-01-29": { name: "春节", badge: "rest" },
  "2025-01-30": { name: "初二", badge: "rest" },
  "2025-01-31": { name: "初三", badge: "rest" },
  "2025-02-01": { name: "初四", badge: "rest" },
  "2025-02-02": { name: "初五", badge: "rest" },
  "2025-02-03": { name: "初六", badge: "rest" },
  "2025-02-04": { name: "初七", badge: "rest" },
  "2025-02-08": { name: "春节补班", badge: "work" },
  "2025-04-04": { name: "清明节", badge: "rest" },
  "2025-04-05": { name: "清明休", badge: "rest" },
  "2025-04-06": { name: "清明休", badge: "rest" },
  "2025-04-27": { name: "五一补班", badge: "work" },
  "2025-05-01": { name: "劳动节", badge: "rest" },
  "2025-05-02": { name: "五一休", badge: "rest" },
  "2025-05-03": { name: "五一休", badge: "rest" },
  "2025-05-04": { name: "五一休", badge: "rest" },
  "2025-05-05": { name: "五一休", badge: "rest" },
  "2025-05-31": { name: "端午节", badge: "rest" },
  "2025-06-01": { name: "端午休", badge: "rest" },
  "2025-06-02": { name: "端午休", badge: "rest" },
  "2025-09-28": { name: "国庆补班", badge: "work" },
  "2025-10-01": { name: "国庆节", badge: "rest" },
  "2025-10-02": { name: "国庆休", badge: "rest" },
  "2025-10-03": { name: "国庆休", badge: "rest" },
  "2025-10-04": { name: "国庆休", badge: "rest" },
  "2025-10-05": { name: "国庆休", badge: "rest" },
  "2025-10-06": { name: "中秋节", badge: "rest" },
  "2025-10-07": { name: "国庆休", badge: "rest" },
  "2025-10-08": { name: "国庆休", badge: "rest" },
  "2025-10-11": { name: "国庆补班", badge: "work" },
  // 2026
  "2026-01-01": { name: "元旦", badge: "rest" },
  "2026-01-02": { name: "元旦休", badge: "rest" },
  "2026-01-03": { name: "元旦休", badge: "rest" },
  "2026-01-04": { name: "元旦补班", badge: "work" },
  "2026-02-14": { name: "春节补班", badge: "work" },
  "2026-02-15": { name: "春节休", badge: "rest" },
  "2026-02-16": { name: "除夕", badge: "rest" },
  "2026-02-17": { name: "春节", badge: "rest" },
  "2026-02-18": { name: "初二", badge: "rest" },
  "2026-02-19": { name: "初三", badge: "rest" },
  "2026-02-20": { name: "初四", badge: "rest" },
  "2026-02-21": { name: "初五", badge: "rest" },
  "2026-02-22": { name: "初六", badge: "rest" },
  "2026-02-23": { name: "初七", badge: "rest" },
  "2026-02-28": { name: "春节补班", badge: "work" },
  "2026-04-04": { name: "清明休", badge: "rest" },
  "2026-04-05": { name: "清明节", badge: "rest" },
  "2026-04-06": { name: "清明休", badge: "rest" },
  "2026-05-01": { name: "劳动节", badge: "rest" },
  "2026-05-02": { name: "五一休", badge: "rest" },
  "2026-05-03": { name: "五一休", badge: "rest" },
  "2026-05-04": { name: "五一休", badge: "rest" },
  "2026-05-05": { name: "五一休", badge: "rest" },
  "2026-05-09": { name: "五一补班", badge: "work" },
  "2026-06-19": { name: "端午节", badge: "rest" },
  "2026-06-20": { name: "端午休", badge: "rest" },
  "2026-06-21": { name: "端午休", badge: "rest" },
  "2026-09-20": { name: "国庆补班", badge: "work" },
  "2026-09-25": { name: "中秋节", badge: "rest" },
  "2026-09-26": { name: "中秋休", badge: "rest" },
  "2026-09-27": { name: "中秋休", badge: "rest" },
  "2026-10-01": { name: "国庆节", badge: "rest" },
  "2026-10-02": { name: "国庆休", badge: "rest" },
  "2026-10-03": { name: "国庆休", badge: "rest" },
  "2026-10-04": { name: "国庆休", badge: "rest" },
  "2026-10-05": { name: "国庆休", badge: "rest" },
  "2026-10-06": { name: "国庆休", badge: "rest" },
  "2026-10-07": { name: "国庆休", badge: "rest" },
  "2026-10-10": { name: "国庆补班", badge: "work" },
  // 2027 Statutory Holidays & Workdays (元旦 / 春节 / 清明 / 劳动节 / 端午 / 中秋 / 国庆)
  "2027-01-01": { name: "元旦",   badge: "rest" },
  "2027-01-02": { name: "元旦休", badge: "rest" },
  "2027-01-03": { name: "元旦休", badge: "rest" },
  "2027-01-31": { name: "春节补班", badge: "work" },
  "2027-02-05": { name: "除夕",   badge: "rest" },
  "2027-02-06": { name: "春节",   badge: "rest" },
  "2027-02-07": { name: "初二",   badge: "rest" },
  "2027-02-08": { name: "初三",   badge: "rest" },
  "2027-02-09": { name: "初四",   badge: "rest" },
  "2027-02-10": { name: "初五",   badge: "rest" },
  "2027-02-11": { name: "初六",   badge: "rest" },
  "2027-02-12": { name: "初七",   badge: "rest" },
  "2027-02-13": { name: "春节补班", badge: "work" },
  "2027-04-03": { name: "清明休", badge: "rest" },
  "2027-04-04": { name: "清明休", badge: "rest" },
  "2027-04-05": { name: "清明",   badge: "rest" },
  "2027-04-25": { name: "五一补班", badge: "work" },
  "2027-05-01": { name: "劳动节", badge: "rest" },
  "2027-05-02": { name: "劳动节休", badge: "rest" },
  "2027-05-03": { name: "劳动节休", badge: "rest" },
  "2027-05-04": { name: "劳动节休", badge: "rest" },
  "2027-05-05": { name: "劳动节休", badge: "rest" },
  "2027-05-08": { name: "五一补班", badge: "work" },
  "2027-06-09": { name: "端午",   badge: "rest" },
  "2027-06-10": { name: "端午休", badge: "rest" },
  "2027-06-11": { name: "端午休", badge: "rest" },
  "2027-09-15": { name: "中秋",   badge: "rest" },
  "2027-09-16": { name: "中秋休", badge: "rest" },
  "2027-09-17": { name: "中秋休", badge: "rest" },
  "2027-09-26": { name: "国庆补班", badge: "work" },
  "2027-10-01": { name: "国庆节", badge: "rest" },
  "2027-10-02": { name: "国庆休", badge: "rest" },
  "2027-10-03": { name: "国庆休", badge: "rest" },
  "2027-10-04": { name: "国庆休", badge: "rest" },
  "2027-10-05": { name: "国庆休", badge: "rest" },
  "2027-10-06": { name: "国庆休", badge: "rest" },
  "2027-10-07": { name: "国庆休", badge: "rest" },
  "2027-10-09": { name: "国庆补班", badge: "work" }
};

const SOLAR_TERMS = [
  "小寒", "大寒", "立春", "雨水", "惊蛰", "春分",
  "清明", "谷雨", "立夏", "小满", "芒种", "夏至",
  "小暑", "大暑", "立秋", "处暑", "白露", "秋分",
  "寒露", "霜降", "立冬", "小雪", "大雪", "冬至"
];
const TERM_C_21 = [
  5.4055, 20.12, 3.87, 18.73, 5.63, 20.646,
  4.81, 20.1, 5.52, 21.04, 5.678, 21.37,
  7.108, 22.83, 7.5, 23.13, 7.646, 23.042,
  8.318, 23.438, 7.438, 22.36, 7.18, 21.94
];

function getSolarTerm(y, m1, d) {
  if (y < 2001 || y > 2099) return "";
  const yy = y % 100;
  for (let i = (m1 - 1) * 2; i <= (m1 - 1) * 2 + 1; i++) {
    let day = Math.floor(yy * 0.2422 + TERM_C_21[i]) - Math.floor((yy - 1) / 4);
    if (y === 2026 && i === 3) day -= 1;
    if (d === day) return SOLAR_TERMS[i];
  }
  return "";
}

const lunarFmt = (() => {
  try {
    return new Intl.DateTimeFormat("zh-CN-u-ca-chinese", { month: "short", day: "numeric" });
  } catch {
    return null;
  }
})();

const CN_DAYS = [
  "", "初一", "初二", "初三", "初四", "初五", "初六", "初七", "初八", "初九", "初十",
  "十一", "十二", "十三", "十四", "十五", "十六", "十七", "十八", "十九", "二十",
  "廿一", "廿二", "廿三", "廿四", "廿五", "廿六", "廿七", "廿八", "廿九", "三十"
];

export function getLunarInfo(date) {
  let monthStr = "", dayStr = "", full = "";
  if (lunarFmt) {
    const parts = lunarFmt.formatToParts(date);
    const mPart = parts.find(p => p.type === "month")?.value || "";
    const dPart = parts.find(p => p.type === "day")?.value || "";
    monthStr = mPart.replace("十一月", "冬月").replace("十二月", "腊月").replace("11月", "冬月").replace("12月", "腊月");
    const dNum = parseInt(dPart, 10);
    dayStr = !Number.isNaN(dNum) && CN_DAYS[dNum] ? CN_DAYS[dNum] : dPart;
    full = `${monthStr}${dayStr}`;
  }
  const term = getSolarTerm(date.getFullYear(), date.getMonth() + 1, date.getDate());
  let festival = "";
  if (monthStr === "正月" && dayStr === "初一") festival = "春节";
  else if (monthStr === "正月" && dayStr === "十五") festival = "元宵";
  else if (monthStr === "五月" && dayStr === "初五") festival = "端午";
  else if (monthStr === "七月" && dayStr === "初七") festival = "七夕";
  else if (monthStr === "八月" && dayStr === "十五") festival = "中秋";
  else if (monthStr === "九月" && dayStr === "初九") festival = "重阳";
  else if (monthStr === "腊月" && dayStr === "初八") festival = "腊八";

  return {
    monthStr,
    dayStr,
    full,
    term,
    festival,
    cellSub: festival || term || (dayStr === "初一" ? monthStr : dayStr)
  };
}

function getIsoWeek(d) {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return Math.ceil((((date - yearStart) / 86400000) + 1) / 7);
}

function formatYmd(y, m0, d) {
  return `${y}-${pad2(m0 + 1)}-${pad2(d)}`;
}

function escapeHtml(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/* ============================================================
   1. CLOCK WIDGET (Slim / Small / Medium / Large)
   ============================================================ */
export function mountClockWidget(el, ctrl, env) {
  el.classList.add("w-clock");
  const cfg = Object.assign(
    { cities: ["Asia/Tokyo", "Europe/London", "America/New_York", "Australia/Sydney"], showSeconds: true },
    env.getWidgetConfig("clock") || {}
  );
  if (!Array.isArray(cfg.cities) || cfg.cities.length < 4) {
    cfg.cities = ["Asia/Tokyo", "Europe/London", "America/New_York", "Australia/Sydney"];
  }
  if (typeof cfg.showSeconds !== "boolean") cfg.showSeconds = true;

  let pickingSlot = -1;
  let swRunning = false;
  let swAccumMs = 0;
  let swStartMs = 0;
  let swTimer = null;

  el.innerHTML = `
    <div class="clk-wrap">
      <button type="button" class="clk-sec-toggle${cfg.showSeconds ? " on" : ""}"><i></i><span>秒</span></button>
      <div class="clk-main">
        <div class="clk-dial-box">
          <svg class="clk-dial" viewBox="0 0 80 80">
            <circle class="clk-face" cx="40" cy="40" r="36"/>
            <g class="clk-ticks">
              ${Array.from({ length: 12 }, (_, i) => {
                const a = (i * 30 * Math.PI) / 180;
                const r1 = i % 3 === 0 ? 29.5 : 31.5;
                const r2 = 34;
                return `<line x1="${(40 + r1 * Math.sin(a)).toFixed(1)}" y1="${(40 - r1 * Math.cos(a)).toFixed(1)}" x2="${(40 + r2 * Math.sin(a)).toFixed(1)}" y2="${(40 - r2 * Math.cos(a)).toFixed(1)}" class="${i % 3 === 0 ? "maj" : ""}"/>`;
              }).join("")}
            </g>
            <line class="clk-hand hr" x1="40" y1="40" x2="40" y2="21"/>
            <line class="clk-hand mn" x1="40" y1="40" x2="40" y2="14"/>
            <line class="clk-hand sc" x1="40" y1="45" x2="40" y2="12"/>
            <circle class="clk-pivot" cx="40" cy="40" r="2.4"/>
          </svg>
        </div>
        <div class="clk-digital">
          <div class="clock-time">--:--<em class="clk-sec">:00</em></div>
          <div class="clock-date"></div>
          <div class="clock-week"></div>
          <div class="clock-lunar"></div>
        </div>
      </div>
      <div class="clk-worlds"></div>
      <div class="clk-sw">
        <span class="clk-sw-lbl">秒表</span>
        <b class="clk-sw-val">00:00.0</b>
        <div class="clk-sw-btns">
          <button type="button" class="clk-sw-btn toggle">开始</button>
          <button type="button" class="clk-sw-btn reset">清零</button>
        </div>
      </div>
      <div class="clk-picker">
        <div class="clk-pick-head"><span>选择世界时钟城市</span><button type="button" class="clk-pick-x">×</button></div>
        <div class="clk-pick-grid"></div>
      </div>
    </div>`;

  const tEl = el.querySelector(".clock-time");
  const dEl = el.querySelector(".clock-date");
  const wEl = el.querySelector(".clock-week");
  const lEl = el.querySelector(".clock-lunar");
  const hrHand = el.querySelector(".clk-hand.hr");
  const mnHand = el.querySelector(".clk-hand.mn");
  const scHand = el.querySelector(".clk-hand.sc");
  const worldsEl = el.querySelector(".clk-worlds");
  const pickerEl = el.querySelector(".clk-picker");
  const pickGrid = el.querySelector(".clk-pick-grid");
  const swValEl = el.querySelector(".clk-sw-val");
  const swToggleBtn = el.querySelector(".clk-sw-btn.toggle");
  const secToggleBtn = el.querySelector(".clk-sec-toggle");

  function syncSecondsState() {
    el.dataset.showSec = cfg.showSeconds ? "1" : "0";
    secToggleBtn.classList.toggle("on", cfg.showSeconds);
  }

  secToggleBtn.addEventListener("click", e => {
    e.stopPropagation();
    if (env.isEditing()) return;
    cfg.showSeconds = !cfg.showSeconds;
    env.saveWidgetConfig("clock", cfg);
    syncSecondsState();
    ctrl.tickClock();
  });
  syncSecondsState();

  el.querySelector(".clk-pick-x").addEventListener("click", e => {
    e.stopPropagation();
    pickingSlot = -1;
    pickerEl.classList.remove("open");
  });

  function openCityPicker(slotIdx) {
    if (env.isEditing()) return;
    pickingSlot = slotIdx;
    pickGrid.innerHTML = WORLD_CITIES.map(c =>
      `<button type="button" class="clk-city-opt${cfg.cities[slotIdx] === c.id ? " on" : ""}" data-tz="${c.id}">${c.name}</button>`
    ).join("");
    pickerEl.classList.add("open");
  }

  pickGrid.addEventListener("click", e => {
    e.stopPropagation();
    const btn = e.target.closest("button[data-tz]");
    if (!btn || pickingSlot < 0) return;
    cfg.cities[pickingSlot] = btn.dataset.tz;
    env.saveWidgetConfig("clock", cfg);
    pickingSlot = -1;
    pickerEl.classList.remove("open");
    ctrl.tickClock();
  });

  worldsEl.addEventListener("click", e => {
    const row = e.target.closest(".clk-w-item[data-slot]");
    if (!row) return;
    e.stopPropagation();
    openCityPicker(Number(row.dataset.slot));
  });

  function renderStopwatch() {
    const totalMs = swAccumMs + (swRunning ? (Date.now() - swStartMs) : 0);
    const mins = Math.floor(totalMs / 60000);
    const secs = Math.floor((totalMs % 60000) / 1000);
    const tenths = Math.floor((totalMs % 1000) / 100);
    swValEl.textContent = `${pad2(mins)}:${pad2(secs)}.${tenths}`;
    swToggleBtn.textContent = swRunning ? "暂停" : "开始";
    swToggleBtn.classList.toggle("on", swRunning);
  }

  swToggleBtn.addEventListener("click", e => {
    e.stopPropagation();
    if (swRunning) {
      swAccumMs += Date.now() - swStartMs;
      swRunning = false;
      if (swTimer) { clearInterval(swTimer); swTimer = null; }
    } else {
      swStartMs = Date.now();
      swRunning = true;
      swTimer = setInterval(() => {
        if (!document.body.classList.contains("paused")) renderStopwatch();
      }, 120);
    }
    renderStopwatch();
  });

  el.querySelector(".clk-sw-btn.reset").addEventListener("click", e => {
    e.stopPropagation();
    swRunning = false;
    swAccumMs = 0;
    if (swTimer) { clearInterval(swTimer); swTimer = null; }
    renderStopwatch();
  });

  function formatWorldCity(now, tzId) {
    const meta = WORLD_CITIES.find(c => c.id === tzId) || { id: tzId, name: tzId.split("/").pop() };
    try {
      const hm = new Intl.DateTimeFormat("zh-CN", { timeZone: tzId, hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
      const targetHour = Number(hm.split(":")[0]) || 0;
      const isNight = targetHour < 6 || targetHour >= 19;

      // Compute timezone hour offset relative to local clock
      const utcDate = new Date(now.toLocaleString("en-US", { timeZone: "UTC" }));
      const tzDate = new Date(now.toLocaleString("en-US", { timeZone: tzId }));
      const localOffsetHrs = -now.getTimezoneOffset() / 60;
      const tzOffsetHrs = (tzDate - utcDate) / 3600000;
      const diff = Math.round(tzOffsetHrs - localOffsetHrs);
      const diffStr = diff === 0 ? "同时间" : (diff > 0 ? `+${diff}h` : `${diff}h`);
      return { name: meta.name, hm, diffStr, isNight };
    } catch {
      return { name: meta.name, hm: "--:--", diffStr: "", isNight: false };
    }
  }

  let lastMinuteKey = "";

  ctrl.tickClock = () => {
    const d = new Date();
    const h = d.getHours(), m = d.getMinutes(), s = d.getSeconds();
    const size = ctrl.instance.size;

    tEl.innerHTML = `${pad2(h)}:${pad2(m)}<em class="clk-sec">:${pad2(s)}</em>`;

    if (size === "Medium" || size === "Large") {
      const hrDeg = ((h % 12) + m / 60) * 30;
      const mnDeg = (m + s / 60) * 6;
      const scDeg = s * 6;
      hrHand.setAttribute("transform", `rotate(${hrDeg.toFixed(1)} 40 40)`);
      mnHand.setAttribute("transform", `rotate(${mnDeg.toFixed(1)} 40 40)`);
      scHand.setAttribute("transform", `rotate(${scDeg} 40 40)`);
    }

    const minKey = `${size}|${d.getFullYear()}-${d.getMonth()}-${d.getDate()}-${h}:${m}|${cfg.cities.join(",")}`;
    if (minKey === lastMinuteKey) return;
    lastMinuteKey = minKey;

    const lunar = getLunarInfo(d);
    const termTag = lunar.festival || lunar.term;
    dEl.textContent = `${d.getMonth() + 1}月${d.getDate()}日`;

    if (size === "Slim") {
      wEl.textContent = WD_SHORT[d.getDay()];
      lEl.textContent = "";
    } else if (size === "Small") {
      wEl.textContent = `${WD_SHORT[d.getDay()]} · ${lunar.full}`;
      lEl.textContent = termTag ? `今日${termTag}` : `${d.getFullYear()}年`;
    } else if (size === "Medium") {
      wEl.textContent = `${d.getMonth() + 1}月${d.getDate()}日 ${WD_SHORT[d.getDay()]}`;
      lEl.textContent = `农历${lunar.full}${termTag ? ` · ${termTag}` : ""}`;
    } else {
      wEl.textContent = `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日 ${WD_SHORT[d.getDay()]}`;
      lEl.textContent = `农历${lunar.full}${termTag ? ` · ${termTag}` : ""} · 第${getIsoWeek(d)}周`;
    }

    if (size === "Medium" || size === "Large") {
      const count = size === "Medium" ? 2 : 4;
      worldsEl.innerHTML = cfg.cities.slice(0, count).map((tz, idx) => {
        const wc = formatWorldCity(d, tz);
        return `<button type="button" class="clk-w-item" data-slot="${idx}">
          <span class="clk-w-left">
            <i class="clk-dn ${wc.isNight ? "night" : "day"}"></i>
            <span class="clk-w-city">${escapeHtml(wc.name)}</span>
            <em class="clk-w-diff">${wc.diffStr}</em>
          </span>
          <b class="clk-w-hm">${wc.hm}</b>
        </button>`;
      }).join("");
    }
  };

  ctrl.onResize = () => {
    lastMinuteKey = "";
    ctrl.tickClock();
  };

  ctrl.unmount = () => {
    if (swTimer) clearInterval(swTimer);
  };

  ctrl.tickClock();
}

/* ============================================================
   2. SYSTEM MONITOR WIDGET (Zero-GPU-bloat + Perfect Ring Center + GPU/Disk)
   ============================================================ */
export function mountSysMonWidget(el, ctrl) {
  el.classList.add("w-sys");
  el.innerHTML = `
    <div class="sys-head">
      <div class="w-title"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 17h4l2-9 3 13 2.5-8 1.5 4h5"/></svg>系统占用</div>
      <span class="sys-ram-cap"></span>
    </div>
    <div class="sys-slim-row">
      <div class="sys-slim-pill">
        <div class="ring-box slim">
          <svg class="ring" viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="18"/><circle class="fg s-cpu-fg" cx="22" cy="22" r="18" style="--rc:#5ad1a5"/></svg>
        </div>
        <div class="sys-slim-meta"><span>CPU</span><b class="s-cpu-num">--%</b></div>
      </div>
      <div class="sys-slim-pill">
        <div class="ring-box slim">
          <svg class="ring" viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="18"/><circle class="fg s-ram-fg" cx="22" cy="22" r="18" style="--rc:#6ea8ff"/></svg>
        </div>
        <div class="sys-slim-meta"><span>内存</span><b class="s-ram-num">--%</b></div>
      </div>
    </div>
    <div class="sys-rings">
      <div class="ring-block">
        <div class="ring-box">
          <svg class="ring" viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="18"/><circle class="fg cpu-fg" cx="22" cy="22" r="18" style="--rc:#5ad1a5"/></svg>
          <div class="ring-num cpu-num">--%</div>
        </div>
        <div class="ring-label cpu-label">CPU</div>
      </div>
      <div class="ring-block gpu-block">
        <div class="ring-box">
          <svg class="ring" viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="18"/><circle class="fg gpu-fg" cx="22" cy="22" r="18" style="--rc:#bf5af2"/></svg>
          <div class="ring-num gpu-num">--%</div>
        </div>
        <div class="ring-label">GPU</div>
      </div>
      <div class="ring-block">
        <div class="ring-box">
          <svg class="ring" viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="18"/><circle class="fg ram-fg" cx="22" cy="22" r="18" style="--rc:#6ea8ff"/></svg>
          <div class="ring-num ram-num">--%</div>
        </div>
        <div class="ring-label">内存</div>
      </div>
      <div class="ring-block disk-block">
        <div class="ring-box">
          <svg class="ring" viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="18"/><circle class="fg disk-fg" cx="22" cy="22" r="18" style="--rc:#ff9f0a"/></svg>
          <div class="ring-num disk-num">--%</div>
        </div>
        <div class="ring-label">磁盘</div>
      </div>
      <div class="sys-bars">${"<i></i>".repeat(12)}</div>
    </div>
    <div class="sys-disks"></div>
    <div class="sys-foot">
      <div class="sys-foot-net">
        <span class="sys-io-item"><em>↓</em><b class="net-down">0 B/s</b></span>
        <span class="sys-io-item"><em>↑</em><b class="net-up">0 B/s</b></span>
      </div>
      <div class="sys-foot-disk">
        <span class="sys-io-item"><em>读</em><b class="disk-read">0 B/s</b></span>
        <span class="sys-io-item"><em>写</em><b class="disk-write">0 B/s</b></span>
      </div>
    </div>`;

  const cpuFg = el.querySelector(".cpu-fg");
  const ramFg = el.querySelector(".ram-fg");
  const gpuFg = el.querySelector(".gpu-fg");
  const diskFg = el.querySelector(".disk-fg");
  const sCpuFg = el.querySelector(".s-cpu-fg");
  const sRamFg = el.querySelector(".s-ram-fg");

  const cpuNum = el.querySelector(".cpu-num");
  const cpuLabel = el.querySelector(".cpu-label");
  const ramNum = el.querySelector(".ram-num");
  const gpuNum = el.querySelector(".gpu-num");
  const diskNum = el.querySelector(".disk-num");
  const sCpuNum = el.querySelector(".s-cpu-num");
  const sRamNum = el.querySelector(".s-ram-num");
  const ramCapEl = el.querySelector(".sys-ram-cap");

  const downEl = el.querySelector(".net-down");
  const upEl = el.querySelector(".net-up");
  const diskReadEl = el.querySelector(".disk-read");
  const diskWriteEl = el.querySelector(".disk-write");
  const disksEl = el.querySelector(".sys-disks");
  const bars = [...el.querySelectorAll(".sys-bars i")];

  const fmtRate = bps => bps >= 1048576 ? `${(bps / 1048576).toFixed(1)}M/s` : bps >= 1024 ? `${(bps / 1024).toFixed(0)}K/s` : `${Math.round(bps)}B/s`;

  let prevCpu = -1, prevRam = -1, prevGpu = -1, prevDiskPct = -1, prevDiskSig = "";

  ctrl.updateTelemetry = (t, hist) => {
    const m = t.metrics || {};
    const C = 113.1;
    const cpu = Math.round(m.cpu || 0);
    const ram = Math.round(m.ram || 0);
    const gpu = Math.round(m.gpu || 0);

    let diskPct = 0;
    if (Array.isArray(m.disks) && m.disks.length) {
      let sumUsed = 0, sumTotal = 0;
      for (const d of m.disks) {
        sumUsed += Number(d.usedGb || 0);
        sumTotal += Number(d.totalGb || 0);
      }
      diskPct = sumTotal > 0 ? Math.round((sumUsed / sumTotal) * 100) : Math.round(m.disks[0].percent || 0);
    }

    // Only mutate SVG attributes when integer percentage actually changed (eliminates redundant GPU rasterization)
    if (cpu !== prevCpu) {
      prevCpu = cpu;
      const off = (C - (C * cpu) / 100).toFixed(1);
      cpuFg.style.strokeDashoffset = off;
      sCpuFg.style.strokeDashoffset = off;
      cpuNum.textContent = `${cpu}%`;
      sCpuNum.textContent = `${cpu}%`;
    }

    if (ram !== prevRam) {
      prevRam = ram;
      const off = (C - (C * ram) / 100).toFixed(1);
      ramFg.style.strokeDashoffset = off;
      sRamFg.style.strokeDashoffset = off;
      ramNum.textContent = `${ram}%`;
      sRamNum.textContent = `${ram}%`;
    }

    if (gpu !== prevGpu) {
      prevGpu = gpu;
      gpuFg.style.strokeDashoffset = (C - (C * gpu) / 100).toFixed(1);
      gpuNum.textContent = `${gpu}%`;
    }

    if (diskPct !== prevDiskPct) {
      prevDiskPct = diskPct;
      diskFg.style.strokeDashoffset = (C - (C * diskPct) / 100).toFixed(1);
      diskNum.textContent = `${diskPct}%`;
    }

    if (m.ramTotalGb > 0) {
      const capText = `${m.ramUsedGb} / ${m.ramTotalGb} GB`;
      if (ramCapEl.textContent !== capText) ramCapEl.textContent = capText;
    }

    const dTxt = fmtRate(m.downBps || 0);
    const uTxt = fmtRate(m.upBps || 0);
    if (downEl.textContent !== dTxt) downEl.textContent = dTxt;
    if (upEl.textContent !== uTxt) upEl.textContent = uTxt;

    const rTxt = fmtRate(m.diskReadBps || 0);
    const wTxt = fmtRate(m.diskWriteBps || 0);
    if (diskReadEl.textContent !== rTxt) diskReadEl.textContent = rTxt;
    if (diskWriteEl.textContent !== wTxt) diskWriteEl.textContent = wTxt;

    const cpuLblTxt = (ctrl.instance.size === "Large" && typeof m.thermalTempC === "number")
      ? `CPU ${m.thermalTempC}°C`
      : "CPU";
    if (cpuLabel.textContent !== cpuLblTxt) cpuLabel.textContent = cpuLblTxt;

    if (ctrl.instance.size === "Large") {
      const arr = hist || [];
      bars.forEach((b, i) => {
        const val = arr[arr.length - bars.length + i] ?? arr[i % arr.length] ?? 12;
        const scale = Math.max(0.10, Math.min(1, val / 100));
        b.style.transform = `scaleY(${scale.toFixed(2)})`;
      });
    }

    if (ctrl.instance.size === "Large" && Array.isArray(m.disks) && m.disks.length) {
      const sig = m.disks.map(d => `${d.name}:${d.percent}`).join("|");
      if (sig !== prevDiskSig) {
        prevDiskSig = sig;
        disksEl.innerHTML = m.disks.slice(0, 3).map(d => `
          <div class="sys-disk-row">
            <span class="sys-disk-name">磁盘 ${escapeHtml(d.name)}</span>
            <div class="sys-disk-bar"><i style="width:${d.percent}%"></i></div>
            <span class="sys-disk-val">${d.usedGb}/${d.totalGb}G</span>
          </div>`).join("");
      }
    }
  };
}

/* ============================================================
   3. CALENDAR WIDGET (Lunar + Statutory Holidays 休/班 + .ics Subscription)
   ============================================================ */
const DEFAULT_CN_ICS_URL = "https://calendars.icloud.com/holidays/cn_zh.ics";

export function mountCalendarWidget(el, ctrl, env) {
  el.classList.add("w-cal");
  const cfg = Object.assign(
    { icsUrl: "", icsEvents: [], lastSyncMs: 0 },
    env.getWidgetConfig("calendar") || {}
  );

  let viewOffsetMonths = 0;
  let selectedYmd = "";

  el.innerHTML = `
    <div class="cal-wrap">
      <div class="cal-left">
        <div class="cal-head">
          <div class="cal-month"></div>
          <div class="cal-nav">
            <button type="button" class="cal-nav-btn prev">‹</button>
            <button type="button" class="cal-nav-btn today">今</button>
            <button type="button" class="cal-nav-btn next">›</button>
            <button type="button" class="cal-nav-btn sub" title="订阅日历">订阅</button>
          </div>
          <div class="cal-year"></div>
        </div>
        <div class="cal-slim-sub"></div>
        <div class="cal-grid"></div>
      </div>
      <div class="cal-side">
        <div class="cal-today-lunar"></div>
        <div class="cal-events"></div>
        <button type="button" class="cal-sub-open">日历订阅 (.ics)</button>
      </div>
      <div class="cal-ics-modal">
        <div class="cal-ics-top">
          <b>日历与节假日订阅 (.ics)</b>
          <button type="button" class="cal-ics-x">×</button>
        </div>
        <div class="cal-ics-presets">
          <button type="button" class="cal-preset-btn" data-url="${DEFAULT_CN_ICS_URL}">一键填入中国节假日公开源</button>
        </div>
        <div class="cal-ics-row">
          <input type="text" class="cal-ics-in" placeholder="https://... 标准 .ics 日历订阅地址" spellcheck="false" />
          <button type="button" class="cal-ics-save">同步</button>
        </div>
        <div class="cal-ics-msg">已内置国务院法定节假日（休/班）与农历；可额外订阅飞书/iCloud/Outlook 公开 .ics 日历。</div>
      </div>
    </div>`;

  const monthEl = el.querySelector(".cal-month");
  const yearEl = el.querySelector(".cal-year");
  const slimSubEl = el.querySelector(".cal-slim-sub");
  const gridEl = el.querySelector(".cal-grid");
  const todayLunarEl = el.querySelector(".cal-today-lunar");
  const eventsEl = el.querySelector(".cal-events");
  const modalEl = el.querySelector(".cal-ics-modal");
  const icsIn = el.querySelector(".cal-ics-in");
  const icsMsg = el.querySelector(".cal-ics-msg");

  function buildEventMap() {
    const map = new Map();
    for (const [k, v] of Object.entries(BUILTIN_CN_HOLIDAYS)) {
      map.set(k, { name: v.name, badge: v.badge });
    }
    if (Array.isArray(cfg.icsEvents)) {
      for (const ev of cfg.icsEvents) {
        if (!ev || !ev.date) continue;
        const existing = map.get(ev.date);
        map.set(ev.date, {
          name: ev.summary || existing?.name || "",
          badge: ev.badge || existing?.badge || "event"
        });
      }
    }
    return map;
  }

  function findUpcomingHolidays(evMap, now) {
    const todayYmd = formatYmd(now.getFullYear(), now.getMonth(), now.getDate());
    const list = [];
    const seenNames = new Set();

    const sortedKeys = [...evMap.keys()].filter(k => k >= todayYmd).sort();
    for (const k of sortedKeys) {
      const info = evMap.get(k);
      if (!info || info.badge === "work") continue;
      const baseName = info.name.replace(/休$/, "");
      if (seenNames.has(baseName)) continue;
      seenNames.add(baseName);

      const [yy, mm, dd] = k.split("-").map(Number);
      const target = new Date(yy, mm - 1, dd);
      const today0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const diffDays = Math.round((target - today0) / 86400000);
      list.push({ date: `${mm}月${dd}日`, name: baseName, diffDays });
      if (list.length >= 24) break;
    }
    return list;
  }

  function render() {
    const now = new Date();
    const viewDate = new Date(now.getFullYear(), now.getMonth() + viewOffsetMonths, 1);
    const y = viewDate.getFullYear();
    const m = viewDate.getMonth();
    const isCurrentMonth = y === now.getFullYear() && m === now.getMonth();
    const today = now.getDate();

    const evMap = buildEventMap();
    const lunarNow = getLunarInfo(now);
    const upcoming = findUpcomingHolidays(evMap, now);
    const size = ctrl.instance.size;

    if (size === "Slim") {
      monthEl.innerHTML = `${now.getMonth() + 1}月${now.getDate()}日`;
    } else {
      monthEl.innerHTML = `${m + 1}月<em>${y}</em>`;
    }
    yearEl.textContent = WD_SHORT[now.getDay()];

    const nextText = upcoming.length
      ? (upcoming[0].diffDays === 0 ? `今天 · ${upcoming[0].name}` : `${upcoming[0].name} ${upcoming[0].diffDays}天后`)
      : `农历${lunarNow.full}`;
    slimSubEl.textContent = `农历${lunarNow.full} · ${nextText}`;

    const first = new Date(y, m, 1);
    const startIdx = (first.getDay() + 6) % 7;
    const days = new Date(y, m + 1, 0).getDate();
    const rest = (7 - ((startIdx + days) % 7)) % 7;
    const totalCells = startIdx + days + rest;

    const todayWdIdx = (now.getDay() + 6) % 7;
    let cells = ["一", "二", "三", "四", "五", "六", "日"]
      .map((w, idx) => `<div class="wd${idx === todayWdIdx ? " today-wd" : ""}">${w}</div>`)
      .join("");

    for (let cellIdx = 0; cellIdx < totalCells; cellIdx++) {
      const dayOffset = cellIdx - startIdx + 1;
      const cellDate = new Date(y, m, dayOffset);
      const cy = cellDate.getFullYear();
      const cm = cellDate.getMonth();
      const cd = cellDate.getDate();
      const isMute = cm !== m;

      const ymd = formatYmd(cy, cm, cd);
      const ev = evMap.get(ymd);
      const lu = getLunarInfo(cellDate);
      const isToday = !isMute && isCurrentMonth && cd === today;
      const isWeekend = cellDate.getDay() === 0 || cellDate.getDay() === 6;

      const subLabel = ev?.name || lu.cellSub;
      const isSpecialSub = !!(ev?.name || lu.festival || lu.term);
      let badgeHtml = "";
      if (ev?.badge === "rest") badgeHtml = `<i class="cal-tag rest">休</i>`;
      else if (ev?.badge === "work") badgeHtml = `<i class="cal-tag work">班</i>`;

      const isSelected = !!selectedYmd && ymd === selectedYmd;
      const cls = [
        "d",
        isMute ? "mute" : "",
        isToday ? "today" : "",
        isSelected ? "selected" : "",
        ev?.badge === "rest" ? "is-rest" : "",
        ev?.badge === "work" ? "is-work" : "",
        isWeekend ? "is-wknd" : ""
      ].filter(Boolean).join(" ");

      cells += `<div class="${cls}" data-ymd="${ymd}" title="${ymd} 农历${lu.full}${ev ? " · " + escapeHtml(ev.name) : ""}">
        <span class="dn">${cd}</span>
        <span class="ds${isSpecialSub ? " hl" : ""}">${escapeHtml(subLabel)}</span>
        ${badgeHtml}
      </div>`;
    }
    gridEl.innerHTML = cells;

    let focusDate = now;
    let isFocusToday = true;
    if (selectedYmd) {
      const sp = selectedYmd.split("-").map(Number);
      if (sp.length === 3 && sp[0] > 0) {
        focusDate = new Date(sp[0], sp[1] - 1, sp[2]);
        isFocusToday = selectedYmd === formatYmd(now.getFullYear(), now.getMonth(), now.getDate());
      }
    }
    const focusLunar = getLunarInfo(focusDate);
    const focusEv = evMap.get(formatYmd(focusDate.getFullYear(), focusDate.getMonth(), focusDate.getDate()));
    const focusHeader = isFocusToday
      ? `农历${focusLunar.full}`
      : `${focusDate.getMonth() + 1}月${focusDate.getDate()}日 · ${focusLunar.full}`;
    const focusSub = focusEv?.name || focusLunar.festival || focusLunar.term || `${focusDate.getFullYear()}年 ${WD_SHORT[focusDate.getDay()]} · 第${getIsoWeek(focusDate)}周`;

    todayLunarEl.innerHTML = `
      <div class="cal-tl-main">${escapeHtml(focusHeader)}</div>
      <div class="cal-tl-sub">${escapeHtml(focusSub)}</div>`;

    if (upcoming.length) {
      eventsEl.innerHTML = upcoming.map(u => `
        <div class="cal-ev-item">
          <div class="cal-ev-name">${escapeHtml(u.name)}<em>${u.date}</em></div>
          <b class="cal-ev-days">${u.diffDays === 0 ? "今天" : `${u.diffDays}天`}</b>
        </div>`).join("");
    } else {
      eventsEl.innerHTML = `<div class="cal-ev-empty">近期暂无节假日日程</div>`;
    }
  }

  const openSubModal = e => {
    e.stopPropagation();
    if (env.isEditing()) return;
    icsIn.value = cfg.icsUrl || "";
    modalEl.classList.add("open");
  };

  el.querySelector(".cal-nav-btn.prev").addEventListener("click", e => { e.stopPropagation(); viewOffsetMonths--; render(); });
  el.querySelector(".cal-nav-btn.today").addEventListener("click", e => { e.stopPropagation(); viewOffsetMonths = 0; selectedYmd = ""; render(); });
  el.querySelector(".cal-nav-btn.next").addEventListener("click", e => { e.stopPropagation(); viewOffsetMonths++; render(); });
  gridEl.addEventListener("click", e => {
    const cell = e.target.closest(".d[data-ymd]");
    if (!cell || env.isEditing()) return;
    e.stopPropagation();
    const ymd = cell.dataset.ymd || "";
    if (!ymd) return;
    selectedYmd = ymd;
    const [cy, cm] = ymd.split("-").map(Number);
    const now = new Date();
    const targetOffset = (cy - now.getFullYear()) * 12 + (cm - 1 - now.getMonth());
    if (targetOffset !== viewOffsetMonths) viewOffsetMonths = targetOffset;
    render();
  });
  el.querySelector(".cal-nav-btn.sub").addEventListener("click", openSubModal);
  eventsEl.addEventListener("wheel", e => {
    if (ctrl.instance.size === "Large" && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      eventsEl.scrollLeft += e.deltaY;
      e.preventDefault();
    }
  }, { passive: false });
  el.querySelector(".cal-sub-open").addEventListener("click", openSubModal);
  el.querySelector(".cal-ics-x").addEventListener("click", e => { e.stopPropagation(); modalEl.classList.remove("open"); });

  el.querySelector(".cal-preset-btn").addEventListener("click", e => {
    e.stopPropagation();
    icsIn.value = e.currentTarget.dataset.url;
  });

  el.querySelector(".cal-ics-save").addEventListener("click", e => {
    e.stopPropagation();
    const url = icsIn.value.trim();
    if (!url) {
      cfg.icsUrl = "";
      cfg.icsEvents = [];
      env.saveWidgetConfig("calendar", cfg);
      icsMsg.textContent = "已清除外部订阅，保留内置法定节假日与农历。";
      render();
      return;
    }
    icsMsg.textContent = "正在同步 .ics 日历订阅...";
    env.syncCalendarIcs(url, true);
  });

  ctrl.onCalendarIcsResult = msg => {
    if (msg.ok) {
      cfg.icsUrl = msg.url;
      cfg.icsEvents = msg.events || [];
      cfg.lastSyncMs = Date.now();
      env.saveWidgetConfig("calendar", cfg);
      icsMsg.textContent = msg.message || "订阅同步成功";
      render();
      setTimeout(() => modalEl.classList.remove("open"), 900);
    } else {
      icsMsg.textContent = msg.message || "订阅同步失败";
    }
  };

  // Auto-refresh subscribed ICS every 7 days
  if (cfg.icsUrl && Date.now() - (cfg.lastSyncMs || 0) > 7 * 86400000) {
    env.syncCalendarIcs(cfg.icsUrl, false);
  }

  ctrl.onResize = () => render();
  render();
}

/* ============================================================
   4. BATTERY WIDGET (PC Power + Connected Bluetooth Device Batteries)
   ============================================================ */
const BT_BOLT_SVG = '<span class="bt-chg-ic" title="充电中"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L4 14h7l-1 8 10-12h-7l0-8z"/></svg></span>';

const BT_KIND_ICONS = {
  laptop:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M2 19h20"/></svg>',
  headset:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M4 13v-1a8 8 0 0 1 16 0v1"/><rect x="3" y="13" width="4" height="6" rx="2"/><rect x="17" y="13" width="4" height="6" rx="2"/></svg>',
  earbudL:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12.5 4h-3A5.5 5.5 0 0 0 4 9.5C4 12.5 6.4 15 9.5 15H12v4.8c0 1.2 1 2.2 2.2 2.2h1.3c1.2 0 2.2-1 2.2-2.2V9.2C17.7 6.3 15.4 4 12.5 4z"/><circle cx="8.6" cy="9.5" r="1.7" fill="currentColor" stroke="none"/></svg>',
  earbudR:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M11.5 4h3A5.5 5.5 0 0 1 20 9.5c0 3-2.4 5.5-5.5 5.5H12v4.8c0 1.2-1 2.2-2.2 2.2H8.5c-1.2 0-2.2-1-2.2-2.2V9.2C6.3 6.3 8.6 4 11.5 4z"/><circle cx="15.4" cy="9.5" r="1.7" fill="currentColor" stroke="none"/></svg>',
  btcase:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="3" y="4" width="18" height="16" rx="4.5"/><path d="M3 10h18"/><path d="M9.5 10v1.8a2.5 2.5 0 0 0 5 0V10"/></svg>',
  mouse:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="6" y="3" width="12" height="18" rx="6"/><path d="M12 7v4"/></svg>',
  keyboard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M8 14h8"/></svg>',
  gamepad:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="2" y="7" width="20" height="10" rx="4"/><path d="M6 12h4M8 10v4M15 11h.01M18 13h.01"/></svg>',
  pen:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M12 19l7-7 3 3-7 7-3-3z"/><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/></svg>',
  device:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7l10 10-5 4V3l5 4L7 17"/></svg>'
};

export function mountBatteryWidget(el, ctrl, env) {
  el.classList.add("w-batt");
  el.innerHTML = `<div class="bt-stage"></div>`;
  const stage = el.querySelector(".bt-stage");

  let slimIdx = 0;

  function buildDisplayEntries(m, btList) {
    const pcPct = m.hasBattery ? Math.max(0, Math.min(100, Math.round(m.battery ?? 100))) : 100;
    const pcLow = m.hasBattery && !m.isCharging && pcPct <= 20;
    let pcSub = "台式机交流电源";
    if (m.hasBattery) {
      if (m.isCharging) pcSub = pcPct >= 100 ? "已充满" : "正在充电";
      else if (m.batteryRemainingSec > 0) {
        const hrs = Math.floor(m.batteryRemainingSec / 3600);
        const mins = Math.floor((m.batteryRemainingSec % 3600) / 60);
        pcSub = `约剩 ${hrs}h ${mins}m`;
      } else pcSub = "使用电池";
    }

    const entries = [
      {
        name: m.hasBattery ? "本机" : "电源",
        fullName: m.hasBattery ? "本机电池" : "本机电源",
        pct: pcPct,
        isAcOnly: !m.hasBattery,
        isCharging: !!m.isCharging,
        isPending: false,
        sub: pcSub,
        kind: "laptop",
        low: pcLow
      }
    ];

    for (const b of btList) {
      const baseName = b.name || "蓝牙外设";
      const hasL = typeof b.leftPercent === "number";
      const hasR = typeof b.rightPercent === "number";
      const hasC = typeof b.casePercent === "number";

      if (hasL || hasR || hasC) {
        if (hasL) {
          const lp = Math.max(0, Math.min(100, Math.round(b.leftPercent)));
          entries.push({
            name: "左耳",
            fullName: `${baseName} · 左耳`,
            pct: lp,
            isAcOnly: false,
            isCharging: !!b.leftCharging,
            isPending: false,
            sub: b.leftCharging ? `${baseName} · 充电中` : baseName,
            kind: "earbudL",
            badge: "L",
            low: !b.leftCharging && lp <= 20
          });
        }
        if (hasR) {
          const rp = Math.max(0, Math.min(100, Math.round(b.rightPercent)));
          entries.push({
            name: "右耳",
            fullName: `${baseName} · 右耳`,
            pct: rp,
            isAcOnly: false,
            isCharging: !!b.rightCharging,
            isPending: false,
            sub: b.rightCharging ? `${baseName} · 充电中` : baseName,
            kind: "earbudR",
            badge: "R",
            low: !b.rightCharging && rp <= 20
          });
        }
        if (hasC) {
          const cp = Math.max(0, Math.min(100, Math.round(b.casePercent)));
          entries.push({
            name: "充电仓",
            fullName: `${baseName} · 充电仓`,
            pct: cp,
            isAcOnly: false,
            isCharging: !!b.caseCharging,
            isPending: false,
            sub: b.caseCharging ? `${baseName} · 充电中` : baseName,
            kind: "btcase",
            low: !b.caseCharging && cp <= 20
          });
        }
      } else {
        const pct = Math.max(0, Math.min(100, Math.round(b.batteryPercent ?? 0)));
        entries.push({
          name: baseName,
          fullName: baseName,
          pct,
          isAcOnly: false,
          isPending: !!b.isPending,
          isCharging: false,
          sub: b.detail || "蓝牙已连接",
          kind: b.kind || "device",
          low: !b.isPending && pct <= 20
        });
      }
    }

    return entries;
  }

  function renderRingItem(d, ringSizeClass = "") {
    const C = 100.5;
    const off = (C - (C * (d.isPending ? 35 : d.pct)) / 100).toFixed(1);
    const color = d.isPending ? "var(--accent)" : (d.low ? "#ff453a" : "#32d74b");
    const valTxt = d.isAcOnly ? "AC" : (d.isPending ? "--" : `${d.pct}%`);
    return `
      <div class="bt-ring-item ${ringSizeClass}" title="${escapeHtml(d.fullName)} · ${escapeHtml(d.sub)}">
        <div class="ring-box bt-ring-box">
          <svg class="ring" viewBox="0 0 40 40">
            <circle class="bg" cx="20" cy="20" r="16"/>
            <circle class="fg" cx="20" cy="20" r="16" style="stroke:${color};stroke-dasharray:${C};stroke-dashoffset:${off}"/>
          </svg>
          <div class="ring-num bt-ring-ic">
            ${BT_KIND_ICONS[d.kind] || BT_KIND_ICONS.device}
          </div>
        </div>
        <div class="bt-ring-val">${valTxt}${d.isCharging ? BT_BOLT_SVG : ""}</div>
        <div class="bt-ring-name">${escapeHtml(d.name)}</div>
      </div>`;
  }

  function render() {
    const m = env.getTelemetry()?.metrics || {};
    const btList = env.getBluetoothBatteries() || [];
    const size = ctrl.instance.size;
    const devices = buildDisplayEntries(m, btList);

    // 1) Slim (148x66): 单设备胶囊，多设备时右侧显示竖列两点指示器，点击可切换下一个设备
    if (size === "Slim") {
      if (slimIdx >= devices.length) slimIdx = (!m.hasBattery && devices.length > 1) ? 1 : 0;
      const hero = devices[slimIdx] || devices[0];
      const C = 100.5;
      const off = (C - (C * (hero.isPending ? 35 : hero.pct)) / 100).toFixed(1);
      const color = hero.isPending ? "var(--accent)" : (hero.low ? "#ff453a" : "#32d74b");
      const canCycle = devices.length > 1;
      stage.innerHTML = `
        <div class="bt-slim${canCycle ? " can-cycle" : ""}"${!canCycle ? ` title="${escapeHtml(hero.fullName)} · ${escapeHtml(hero.sub)}"` : ""}>
          <div class="ring-box bt-slim-ring">
            <svg class="ring" viewBox="0 0 40 40"><circle class="bg" cx="20" cy="20" r="16"/><circle class="fg" cx="20" cy="20" r="16" style="stroke:${color};stroke-dasharray:${C};stroke-dashoffset:${off}"/></svg>
            <div class="ring-num bt-ic-in">${BT_KIND_ICONS[hero.kind] || BT_KIND_ICONS.device}</div>
          </div>
          <div class="bt-slim-txt">
            <span class="bt-slim-name">${escapeHtml(hero.name)}</span>
            <b class="bt-slim-val">${hero.isAcOnly ? "AC" : (hero.isPending ? "已连接" : `${hero.pct}%${hero.isCharging ? BT_BOLT_SVG : ""}`)}</b>
          </div>
          ${canCycle ? `<button type="button" class="bt-slim-dots" title="切换下一个设备 (${slimIdx + 1}/${devices.length})"><i class="${slimIdx % 2 === 0 ? "on" : ""}"></i><i class="${slimIdx % 2 === 1 ? "on" : ""}"></i></button>` : ""}
        </div>`;
      return;
    }

    // 2) Small (148x148): 圆环显示（单设备居中大圆环；多设备/左右耳仓 2x2 精致圆环网格）
    if (size === "Small") {
      if (devices.length === 1) {
        const d0 = devices[0];
        const C = 106.8;
        const off = (C - (C * d0.pct) / 100).toFixed(1);
        const color = d0.low ? "#ff453a" : "#32d74b";
        stage.innerHTML = `
          <div class="bt-single">
            <div class="ring-box bt-big-box">
              <svg class="batt-ring" viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="17"/><circle class="fg" cx="22" cy="22" r="17" style="stroke:${color};stroke-dashoffset:${off}"/></svg>
              <div class="ring-num batt-num"><b>${d0.isAcOnly ? "AC" : d0.pct}</b><span>${d0.isAcOnly ? "" : "%"}</span></div>
            </div>
            <div class="batt-note">${escapeHtml(d0.sub)}</div>
          </div>`;
      } else {
        const shown = devices.slice(0, 4);
        stage.innerHTML = `
          <div class="bt-ring-grid small count-${shown.length}">
            ${shown.map(d => renderRingItem(d, "sm")).join("")}
          </div>`;
      }
      return;
    }

    // 3) Medium (312x148): 横向圆环显示（最多 4 个圆环，左右耳与充电仓独立成环）
    if (size === "Medium") {
      const shown = devices.slice(0, 4);
      stage.innerHTML = `
        <div class="bt-head-row">
          <div class="w-title">${BT_KIND_ICONS.device}设备电量</div>
          <span class="bt-cnt">${btList.length > 0 ? `已连接 ${btList.length} 台蓝牙设备` : "未检测到蓝牙电量设备"}</span>
        </div>
        <div class="bt-ring-grid medium">
          ${shown.map(d => renderRingItem(d, "md")).join("")}
          ${shown.length === 1 ? `<div class="bt-empty-tile">连接蓝牙耳机 / 鼠标 / 手柄后自动显示电量</div>` : ""}
        </div>`;
      return;
    }

    // 4) Large (312x312): up to 6 entries (左右耳与充电仓分别展示)
    const shownLarge = devices.slice(0, 6);
    stage.innerHTML = `
      <div class="bt-head-row">
        <div class="w-title">${BT_KIND_ICONS.device}设备电量监控</div>
        <span class="bt-cnt">${btList.length} 台蓝牙外设</span>
      </div>
      <div class="bt-rows large">
        ${shownLarge.map(d => renderBatteryRow(d, true)).join("")}
        ${btList.length === 0 ? `<div class="bt-empty-large">暂未发现报告电量的已连接蓝牙设备。<br/>支持 Apple / 小米 / 华为 / 荣耀 / OPPO / 一加 / vivo / 魅族耳机及 BLE 键鼠。</div>` : ""}
      </div>`;
  }

  function renderBatteryRow(d, showSub = false) {
    const color = d.isPending ? "var(--accent)" : (d.low ? "#ff453a" : "#32d74b");
    const valTxt = d.isAcOnly ? "AC" : (d.isPending ? "--%" : `${d.pct}%${d.isCharging ? BT_BOLT_SVG : ""}`);
    return `
      <div class="bt-row-item">
        <span class="bt-row-ic">${BT_KIND_ICONS[d.kind] || BT_KIND_ICONS.device}</span>
        <div class="bt-row-mid">
          <div class="bt-row-top">
            <span class="bt-row-name" title="${escapeHtml(d.fullName)} · ${escapeHtml(d.sub)}">${escapeHtml(d.fullName)}</span>
            <b class="bt-row-pct" style="color:${d.low ? "#ff453a" : "var(--text)"}">${valTxt}</b>
          </div>
          <div class="bt-bar"><i style="width:${d.isPending ? 35 : d.pct}%;background:${color};opacity:${d.isPending ? 0.5 : 1}"></i></div>
          ${showSub ? `<div class="bt-row-sub">${escapeHtml(d.sub)}</div>` : ""}
        </div>
      </div>`;
  }

  stage.addEventListener("click", e => {
    if (ctrl.instance.size !== "Slim" || env.isEditing?.()) return;
    const m = env.getTelemetry()?.metrics || {};
    const btList = env.getBluetoothBatteries() || [];
    const total = buildDisplayEntries(m, btList).length;
    if (total <= 1) return;
    e.stopPropagation();
    slimIdx = (slimIdx + 1) % total;
    render();
  });

  ctrl.updateTelemetry = () => render();
  ctrl.updateBluetooth = () => render();
  ctrl.onResize = () => render();
  render();
}

/* ============================================================
   5. FOCUS TIMER WIDGET (Custom Duration + Pomodoro Intervals + Global Notification)
   ============================================================ */
export function mountFocusWidget(el, ctrl, env) {
  el.classList.add("w-timer");
  const todayKey = new Date().toISOString().slice(0, 10);
  const cfg = Object.assign(
    { focusMin: 25, shortBreakMin: 5, longBreakMin: 15, rounds: 4, autoNext: false, todayDate: todayKey, todayFocusMin: 0 },
    env.getWidgetConfig("focus") || {}
  );
  if (cfg.todayDate !== todayKey) {
    cfg.todayDate = todayKey;
    cfg.todayFocusMin = 0;
  }

  let phase = "focus"; // "focus" | "short" | "long"
  let roundIdx = 1;
  let running = false;
  let totalSec = cfg.focusMin * 60;
  let remSec = totalSec;
  let endUnixMs = 0;
  let iv = null;
  let configOpen = false;

  function phaseDurationSec(p) {
    if (p === "short") return Math.max(1, cfg.shortBreakMin) * 60;
    if (p === "long") return Math.max(1, cfg.longBreakMin) * 60;
    return Math.max(1, cfg.focusMin) * 60;
  }

  function phaseLabel(p) {
    if (p === "short") return "短休息";
    if (p === "long") return "长休息";
    return `专注 ${roundIdx}/${cfg.rounds}`;
  }

  function nextDeadlineNotificationText() {
    if (phase === "focus") {
      const isLong = roundIdx >= cfg.rounds;
      const restM = isLong ? cfg.longBreakMin : cfg.shortBreakMin;
      return {
        title: `专注 ${cfg.focusMin} 分钟已完成`,
        body: `第 ${roundIdx}/${cfg.rounds} 轮专注达成，起来活动休息 ${restM} 分钟吧！`
      };
    }
    return {
      title: "休息时间结束",
      body: `准备进入第 ${roundIdx}/${cfg.rounds} 轮专注（${cfg.focusMin} 分钟）`
    };
  }

  el.innerHTML = `
    <div class="tm-wrap">
      <div class="tm-main">
        <div class="ring-box tm-ring-box">
          <svg class="tm-ring" viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="19"/><circle class="fg" cx="22" cy="22" r="19"/></svg>
          <div class="ring-num tm-inner">
            <div>
              <div class="tm-num">25:00</div>
              <div class="tm-lab">点击开始</div>
            </div>
          </div>
        </div>
        <div class="tm-side">
          <div class="tm-head-row">
            <span class="tm-phase-tag">专注 1/4</span>
            <div class="tm-dots"></div>
          </div>
          <div class="tm-presets">
            <button type="button" data-min="15">15分</button>
            <button type="button" data-min="25">25分</button>
            <button type="button" data-min="45">45分</button>
            <button type="button" class="tm-cfg-btn">设置</button>
          </div>
          <div class="tm-actions">
            <button type="button" class="tm-act primary toggle">开始专注</button>
            <button type="button" class="tm-act skip">跳过</button>
            <button type="button" class="tm-act reset">重置</button>
          </div>
        </div>
      </div>
      <div class="tm-large-cfg">
        <div class="tm-cfg-head">
          <b>番茄专注与休息设置</b>
          <button type="button" class="tm-cfg-close">完成</button>
        </div>
        <div class="tm-stepper-row">
          <span>专注时长</span>
          <div class="tm-step"><button type="button" data-k="focusMin" data-d="-5">−</button><b class="v-focus">25分</b><button type="button" data-k="focusMin" data-d="5">+</button></div>
        </div>
        <div class="tm-stepper-row">
          <span>短休 / 长休</span>
          <div class="tm-step">
            <button type="button" data-k="shortBreakMin" data-d="-1">−</button><b class="v-short">5分</b><button type="button" data-k="shortBreakMin" data-d="1">+</button>
            <em class="tm-sep">/</em>
            <button type="button" data-k="longBreakMin" data-d="-5">−</button><b class="v-long">15分</b><button type="button" data-k="longBreakMin" data-d="5">+</button>
          </div>
        </div>
        <div class="tm-stepper-row">
          <span>循环轮数</span>
          <div class="tm-step"><button type="button" data-k="rounds" data-d="-1">−</button><b class="v-rounds">4轮</b><button type="button" data-k="rounds" data-d="1">+</button></div>
        </div>
        <div class="tm-foot-bar">
          <span>今日已专注 <b class="tm-today-val">0</b> 分钟</span>
          <button type="button" class="tm-auto-btn">自动下一段：关</button>
        </div>
      </div>
    </div>`;

  const fg = el.querySelector(".fg");
  const num = el.querySelector(".tm-num");
  const lab = el.querySelector(".tm-lab");
  const phaseTag = el.querySelector(".tm-phase-tag");
  const dotsEl = el.querySelector(".tm-dots");
  const toggleBtn = el.querySelector(".tm-act.toggle");
  const autoBtn = el.querySelector(".tm-auto-btn");
  const todayValEl = el.querySelector(".tm-today-val");

  function syncHostSchedule() {
    if (running && endUnixMs > Date.now()) {
      const n = nextDeadlineNotificationText();
      env.scheduleFocusDeadline(endUnixMs, n.title, n.body);
    } else {
      env.scheduleFocusDeadline(0, "", "");
    }
  }

  function advancePhase(fromCompletedTimer) {
    if (fromCompletedTimer && phase === "focus") {
      cfg.todayFocusMin = (cfg.todayFocusMin || 0) + cfg.focusMin;
      env.saveWidgetConfig("focus", cfg);
    }

    if (phase === "focus") {
      phase = roundIdx >= cfg.rounds ? "long" : "short";
    } else {
      if (phase === "long") roundIdx = 1;
      else roundIdx = Math.min(cfg.rounds, roundIdx + 1);
      phase = "focus";
    }

    totalSec = phaseDurationSec(phase);
    remSec = totalSec;

    if (fromCompletedTimer && cfg.autoNext) {
      running = true;
      endUnixMs = Date.now() + remSec * 1000;
      ensureTicker();
    } else {
      running = false;
      endUnixMs = 0;
      stopTicker();
    }
    syncHostSchedule();
    paint();
  }

  function ensureTicker() {
    if (iv) return;
    iv = setInterval(() => {
      if (!running) return;
      const left = Math.max(0, Math.ceil((endUnixMs - Date.now()) / 1000));
      remSec = left;
      if (left <= 0) {
        // Note: C# background alarm fires the global NotificationWindow on endUnixMs!
        advancePhase(true);
        return;
      }
      if (!document.body.classList.contains("paused")) {
        paint();
      }
    }, 500);
  }

  function stopTicker() {
    if (iv) { clearInterval(iv); iv = null; }
  }

  function toggleRun() {
    if (env.isEditing()) return;
    if (remSec <= 0) remSec = totalSec;
    running = !running;
    if (running) {
      endUnixMs = Date.now() + remSec * 1000;
      ensureTicker();
    } else {
      remSec = Math.max(0, Math.ceil((endUnixMs - Date.now()) / 1000));
      endUnixMs = 0;
      stopTicker();
    }
    syncHostSchedule();
    paint();
  }

  function paint() {
    const C = 119.4;
    const ratio = totalSec > 0 ? Math.max(0, Math.min(1, remSec / totalSec)) : 0;
    fg.style.strokeDashoffset = (C - C * ratio).toFixed(1);
    fg.style.stroke = phase === "focus" ? "#ff9f0a" : "#32d74b";

    num.textContent = `${pad2(Math.floor(remSec / 60))}:${pad2(remSec % 60)}`;
    const pLab = phaseLabel(phase);
    lab.textContent = running ? pLab : (remSec < totalSec ? `已暂停` : pLab);
    phaseTag.textContent = pLab;
    toggleBtn.textContent = running ? "暂停" : (phase === "focus" ? "开始专注" : "开始休息");

    dotsEl.innerHTML = Array.from({ length: cfg.rounds }, (_, i) => {
      const idx = i + 1;
      const cls = idx < roundIdx ? "done" : (idx === roundIdx ? (phase === "focus" ? "cur" : "rest") : "");
      return `<i class="${cls}"></i>`;
    }).join("");

    el.querySelectorAll(".tm-presets button[data-min]").forEach(b => {
      b.classList.toggle("on", phase === "focus" && Number(b.dataset.min) === cfg.focusMin);
    });

    el.querySelector(".v-focus").textContent = `${cfg.focusMin}分`;
    el.querySelector(".v-short").textContent = `${cfg.shortBreakMin}分`;
    el.querySelector(".v-long").textContent = `${cfg.longBreakMin}分`;
    el.querySelector(".v-rounds").textContent = `${cfg.rounds}轮`;
    todayValEl.textContent = String(cfg.todayFocusMin || 0);
    autoBtn.textContent = `自动下一段：${cfg.autoNext ? "开" : "关"}`;
    autoBtn.classList.toggle("on", !!cfg.autoNext);
  }

  el.querySelector(".tm-ring-box").addEventListener("click", e => {
    e.stopPropagation();
    toggleRun();
  });

  el.addEventListener("click", e => {
    if (ctrl.instance.size === "Slim" || ctrl.instance.size === "Small") {
      if (!e.target.closest(".w-tools")) toggleRun();
    }
  });

  toggleBtn.addEventListener("click", e => { e.stopPropagation(); toggleRun(); });
  el.querySelector(".tm-act.skip").addEventListener("click", e => { e.stopPropagation(); advancePhase(false); });
  el.querySelector(".tm-act.reset").addEventListener("click", e => {
    e.stopPropagation();
    running = false;
    endUnixMs = 0;
    stopTicker();
    totalSec = phaseDurationSec(phase);
    remSec = totalSec;
    syncHostSchedule();
    paint();
  });

  el.querySelector(".tm-presets").addEventListener("click", e => {
    e.stopPropagation();
    const minBtn = e.target.closest("button[data-min]");
    if (minBtn) {
      cfg.focusMin = Number(minBtn.dataset.min);
      phase = "focus";
      running = false;
      endUnixMs = 0;
      stopTicker();
      totalSec = cfg.focusMin * 60;
      remSec = totalSec;
      env.saveWidgetConfig("focus", cfg);
      syncHostSchedule();
      paint();
      return;
    }
    if (e.target.closest(".tm-cfg-btn")) {
      configOpen = !configOpen;
      el.classList.toggle("show-cfg", configOpen);
    }
  });

  el.querySelector(".tm-large-cfg").addEventListener("click", e => {
    e.stopPropagation();
    const stepBtn = e.target.closest("button[data-k]");
    if (stepBtn) {
      const k = stepBtn.dataset.k;
      const d = Number(stepBtn.dataset.d);
      if (k === "focusMin") cfg.focusMin = Math.max(1, Math.min(180, cfg.focusMin + d));
      else if (k === "shortBreakMin") cfg.shortBreakMin = Math.max(1, Math.min(60, cfg.shortBreakMin + d));
      else if (k === "longBreakMin") cfg.longBreakMin = Math.max(5, Math.min(90, cfg.longBreakMin + d));
      else if (k === "rounds") {
        cfg.rounds = Math.max(1, Math.min(8, cfg.rounds + d));
        if (roundIdx > cfg.rounds) roundIdx = cfg.rounds;
      }
      if (!running) {
        totalSec = phaseDurationSec(phase);
        remSec = totalSec;
      }
      env.saveWidgetConfig("focus", cfg);
      paint();
      return;
    }
    if (e.target.closest(".tm-auto-btn")) {
      cfg.autoNext = !cfg.autoNext;
      env.saveWidgetConfig("focus", cfg);
      paint();
      return;
    }
    if (e.target.closest(".tm-cfg-close")) {
      configOpen = false;
      el.classList.remove("show-cfg");
    }
  });

  el.addEventListener("contextmenu", e => {
    e.preventDefault();
    running = false;
    endUnixMs = 0;
    stopTicker();
    totalSec = phaseDurationSec(phase);
    remSec = totalSec;
    syncHostSchedule();
    paint();
  });

  ctrl.onFocusDeadlineFired = () => {
    if (running) advancePhase(true);
  };

  ctrl.unmount = () => {
    stopTicker();
    env.scheduleFocusDeadline(0, "", "");
  };

  paint();
}

/* ============================================================
   6. NOTES WIDGET (Independent config in Data\Widgets\notes\config.json)
   ============================================================ */
export function mountNotesWidget(el, ctrl, env) {
  el.classList.add("w-note");
  const cfg = Object.assign(
    { text: ctrl.instance.config?.text || "在这里随手记录灵感、代码片段或临时备忘..." },
    env.getWidgetConfig("notes") || {}
  );

  el.innerHTML = `
    <div class="note-head"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M5 3.5h14v17H5z"/><path d="M8.5 8h7M8.5 12h7M8.5 16h4"/></svg>备忘录</div>
    <textarea class="note-input" placeholder="记点什么..."></textarea>`;
  const ta = el.querySelector(".note-input");
  ta.value = cfg.text;

  let saveTimer = null;
  const saveNow = () => {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    cfg.text = ta.value;
    env.saveWidgetConfig("notes", cfg);
  };

  ta.addEventListener("input", () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 500);
  });
  ta.addEventListener("blur", saveNow);
}
