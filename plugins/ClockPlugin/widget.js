const WD_SHORT = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const pad2 = n => String(n).padStart(2, "0");

const WORLD_CITIES = [
  { id: "Asia/Tokyo",          name: "东京" },
  { id: "Europe/London",       name: "伦敦" },
  { id: "America/New_York",    name: "纽约" },
  { id: "America/Los_Angeles", name: "洛杉矶" },
  { id: "Europe/Paris",        name: "巴黎" },
  { id: "Europe/Berlin",       name: "柏林" },
  { id: "Asia/Singapore",      name: "新加坡" },
  { id: "Asia/Seoul",          name: "首尔" },
  { id: "Asia/Dubai",          name: "迪拜" },
  { id: "Australia/Sydney",    name: "悉尼" },
  { id: "America/Chicago",     name: "芝加哥" },
  { id: "Asia/Hong_Kong",      name: "香港" }
];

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

function getLunarInfo(date) {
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

  return { monthStr, dayStr, full, term, festival };
}

function getIsoWeek(d) {
  const date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return Math.ceil((((date - yearStart) / 86400000) + 1) / 7);
}

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function mountNodes(el, html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html.trim();
  const nodes = [...tpl.content.children];
  el.prepend(...nodes);
  return nodes;
}

export function mount(el, ctx) {
  el.classList.add("w-clock");
  const cfg = Object.assign(
    { cities: ["Asia/Tokyo", "Europe/London", "America/New_York", "Australia/Sydney"], showSeconds: true },
    ctx.getPluginConfig() || {}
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

  const nodes = mountNodes(el, `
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
    </div>`);

  const root = nodes[0];
  const tEl = root.querySelector(".clock-time");
  const dEl = root.querySelector(".clock-date");
  const wEl = root.querySelector(".clock-week");
  const lEl = root.querySelector(".clock-lunar");
  const hrHand = root.querySelector(".clk-hand.hr");
  const mnHand = root.querySelector(".clk-hand.mn");
  const scHand = root.querySelector(".clk-hand.sc");
  const worldsEl = root.querySelector(".clk-worlds");
  const pickerEl = root.querySelector(".clk-picker");
  const pickGrid = root.querySelector(".clk-pick-grid");
  const swValEl = root.querySelector(".clk-sw-val");
  const swToggleBtn = root.querySelector(".clk-sw-btn.toggle");
  const secToggleBtn = root.querySelector(".clk-sec-toggle");

  function syncSecondsState() {
    el.dataset.showSec = cfg.showSeconds ? "1" : "0";
    secToggleBtn.classList.toggle("on", cfg.showSeconds);
  }

  function formatWorldCity(now, tzId) {
    const meta = WORLD_CITIES.find(c => c.id === tzId) || { id: tzId, name: tzId.split("/").pop() };
    try {
      const hm = new Intl.DateTimeFormat("zh-CN", { timeZone: tzId, hour: "2-digit", minute: "2-digit", hour12: false }).format(now);
      const targetHour = Number(hm.split(":")[0]) || 0;
      const isNight = targetHour < 6 || targetHour >= 19;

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

  function tickClock() {
    const d = new Date();
    const h = d.getHours(), m = d.getMinutes(), s = d.getSeconds();
    const size = ctx.instance.size;

    const hm = `${pad2(h)}:${pad2(m)}`;
    if (tEl.firstChild.nodeValue !== hm) tEl.firstChild.nodeValue = hm;
    if (cfg.showSeconds) tEl.lastElementChild.firstChild.nodeValue = ":" + pad2(s);

    if (size === "Medium" || size === "Large") {
      const hrDeg = ((h % 12) + m / 60) * 30;
      const mnDeg = (m + s / 60) * 6;
      const scDeg = s * 6;
      hrHand.setAttribute("transform", `rotate(${hrDeg.toFixed(1)} 40 40)`);
      mnHand.setAttribute("transform", `rotate(${mnDeg.toFixed(1)} 40 40)`);
      if (cfg.showSeconds) scHand.setAttribute("transform", `rotate(${scDeg} 40 40)`);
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
            <span class="clk-w-city">${esc(wc.name)}</span>
            <em class="clk-w-diff">${esc(wc.diffStr)}</em>
          </span>
          <b class="clk-w-hm">${esc(wc.hm)}</b>
        </button>`;
      }).join("");
    }
  }

  secToggleBtn.addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing()) return;
    cfg.showSeconds = !cfg.showSeconds;
    ctx.clockChanged?.();
    ctx.savePluginConfig(cfg);
    syncSecondsState();
    tickClock();
  });
  syncSecondsState();

  root.querySelector(".clk-pick-x").addEventListener("click", e => {
    e.stopPropagation();
    pickingSlot = -1;
    pickerEl.classList.remove("open");
  });

  function openCityPicker(slotIdx) {
    if (ctx.isEditing()) return;
    pickingSlot = slotIdx;
    pickGrid.innerHTML = WORLD_CITIES.map(c =>
      `<button type="button" class="clk-city-opt${cfg.cities[slotIdx] === c.id ? " on" : ""}" data-tz="${esc(c.id)}">${esc(c.name)}</button>`
    ).join("");
    pickerEl.classList.add("open");
  }

  pickGrid.addEventListener("click", e => {
    e.stopPropagation();
    const btn = e.target.closest("button[data-tz]");
    if (!btn || pickingSlot < 0) return;
    cfg.cities[pickingSlot] = btn.dataset.tz;
    ctx.savePluginConfig(cfg);
    pickingSlot = -1;
    pickerEl.classList.remove("open");
    lastMinuteKey = "";
    tickClock();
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
    if (ctx.isEditing()) return;
    if (swRunning) {
      swAccumMs += Date.now() - swStartMs;
      swRunning = false;
      if (swTimer) { swTimer(); swTimer = null; }
    } else {
      swStartMs = Date.now();
      swRunning = true;
      swTimer = ctx.setVisibleInterval(renderStopwatch, 120);
    }
    renderStopwatch();
  });

  root.querySelector(".clk-sw-btn.reset").addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing()) return;
    swRunning = false;
    swAccumMs = 0;
    if (swTimer) { swTimer(); swTimer = null; }
    renderStopwatch();
  });

  tickClock();

  return {
    clockRate: () => cfg.showSeconds || ["Medium", "Large"].includes(ctx.instance.size) ? "second" : "minute",
    tickClock,
    onConfigUpdated(next) {
      if (typeof next.showSeconds !== "boolean") return;
      cfg.showSeconds = next.showSeconds;
      syncSecondsState();
      ctx.clockChanged?.();
      tickClock();
    },
    onResize() {
      lastMinuteKey = "";
      ctx.clockChanged?.();
      tickClock();
    },
    unmount() {
      if (swTimer) { swTimer(); swTimer = null; }
      nodes.forEach(n => n.remove());
      el.classList.remove("w-clock");
      delete el.dataset.showSec;
    }
  };
}
