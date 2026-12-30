const WD_SHORT = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const pad2 = n => String(n).padStart(2, "0");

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
  // 2027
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
  el.classList.add("w-cal");
  const cfg = Object.assign(
    { icsUrl: "", icsEvents: [], lastSyncMs: 0 },
    ctx.getPluginConfig() || {}
  );

  let viewOffsetMonths = 0;
  let selectedYmd = "";
  let viewingDay = false;

  function selectDate(ymd) {
    selectedYmd = ymd;
    viewingDay = true;
    dayList.scrollTop = 0;
    const [y, m] = ymd.split("-").map(Number);
    const now = new Date();
    viewOffsetMonths = (y - now.getFullYear()) * 12 + m - 1 - now.getMonth();
    render();
  }

  const nodes = mountNodes(el, `
    <div class="cal-wrap">
      <div class="cal-left">
        <div class="cal-head">
          <button type="button" class="cal-nav-btn cal-back" aria-label="返回日历">‹</button>
          <div class="cal-month"></div>
          <div class="cal-nav">
            <button type="button" class="cal-nav-btn prev">‹</button>
            <button type="button" class="cal-nav-btn today">今</button>
            <button type="button" class="cal-nav-btn next">›</button>
          </div>
          <div class="cal-year"></div>
          <button type="button" class="cal-nav-btn cal-add" aria-label="添加日程" title="添加日程">＋</button>
        </div>
        <div class="cal-day-view" role="region" aria-label="当天日程"></div>
        <div class="cal-slim-sub"></div>
        <div class="cal-grid"></div>
      </div>
      <div class="cal-side">
        <div class="cal-today-lunar"></div>
        <div class="cal-events"></div>
      </div>
    </div>`);

  const root = nodes[0];
  const monthEl = root.querySelector(".cal-month");
  const yearEl = root.querySelector(".cal-year");
  const slimSubEl = root.querySelector(".cal-slim-sub");
  const gridEl = root.querySelector(".cal-grid");
  const todayLunarEl = root.querySelector(".cal-today-lunar");
  const eventsEl = root.querySelector(".cal-events");
  const dayList = root.querySelector(".cal-day-view");

  function renderDay(day, records) {
    const [, month, date] = day.split("-").map(Number);
    monthEl.textContent = `${month}月${date}日`;
    dayList.innerHTML = records.length ? records.map(({ item, time, days }) => {
      const done = item.done && (!days || item.doneDate === day);
      return `<div class="cal-entry${done ? " done" : ""}">
        <time>${esc(time)}</time>
        <div><span>${esc(item.text)}</span>${item.note ? `<small>${esc(item.note)}</small>` : ""}</div>
      </div>`;
    }).join("") : '<div class="cal-day-empty">当天暂无日程</div>';
  }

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

    const size = ctx.instance.size;
    const todayKey = formatYmd(now.getFullYear(), now.getMonth(), today);
    const forDate = ctx.getAgenda?.() || (() => []);
    addBtn.dataset.day = size === "Slim" ? todayKey : selectedYmd || (isCurrentMonth ? todayKey : formatYmd(y, m, 1));
    root.classList.toggle("viewing-day", viewingDay);
    if (viewingDay) {
      renderDay(addBtn.dataset.day, forDate(addBtn.dataset.day));
      return;
    }

    const evMap = buildEventMap();
    const lunarNow = getLunarInfo(now);
    const upcoming = findUpcomingHolidays(evMap, now);
    const daily = forDate(todayKey);

    if (size === "Slim") {
      monthEl.innerHTML = `${now.getMonth() + 1}月${now.getDate()}日`;
    } else {
      monthEl.innerHTML = `${m + 1}月<em>${y}</em>`;
    }
    yearEl.textContent = WD_SHORT[now.getDay()];

    const nextText = upcoming.length
      ? (upcoming[0].diffDays === 0 ? `今天 · ${upcoming[0].name}` : `${upcoming[0].name} ${upcoming[0].diffDays}天后`)
      : `农历${lunarNow.full}`;
    slimSubEl.textContent = daily.length ? `${daily[0].time} ${daily[0].item.text}` : `农历${lunarNow.full} · ${nextText}`;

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
      const hasEvents = forDate(ymd).length > 0;
      const cls = [
        "d",
        isMute ? "mute" : "",
        isToday ? "today" : "",
        isSelected ? "selected" : "",
        hasEvents ? "has-agenda" : "",
        ev?.badge === "rest" ? "is-rest" : "",
        ev?.badge === "work" ? "is-work" : "",
        isWeekend ? "is-wknd" : ""
      ].filter(Boolean).join(" ");

      cells += `<div class="${cls}" data-ymd="${ymd}">
        <span class="dn">${cd}</span>
        <span class="ds${isSpecialSub ? " hl" : ""}">${esc(subLabel)}</span>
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
      <div class="cal-tl-main">${esc(focusHeader)}</div>
      <div class="cal-tl-sub">${esc(focusSub)}</div>`;

    if (upcoming.length) {
      eventsEl.innerHTML = upcoming.map(u => `
        <div class="cal-ev-item">
          <div class="cal-ev-name">${esc(u.name)}<em>${esc(u.date)}</em></div>
          <b class="cal-ev-days">${u.diffDays === 0 ? "今天" : `${u.diffDays}天`}</b>
        </div>`).join("");
    } else {
      eventsEl.innerHTML = `<div class="cal-ev-empty">近期暂无节假日日程</div>`;
    }
  }


  const addBtn = root.querySelector(".cal-add");
  addBtn.onclick = e => {
    e.stopPropagation();
    if (!ctx.isEditing()) ctx.openSettings?.(`agenda/add/${addBtn.dataset.day}`);
  };
  root.querySelector(".cal-back").onclick = e => {
    e.stopPropagation();
    if (ctx.isEditing()) return;
    viewingDay = false;
    render();
  };
  root.querySelector(".cal-left").addEventListener("click", e => {
    if (ctx.instance.size !== "Slim" || viewingDay || ctx.isEditing()) return;
    e.stopPropagation();
    selectDate(addBtn.dataset.day);
  });
  root.querySelector(".cal-nav-btn.prev").addEventListener("click", e => { e.stopPropagation(); if (ctx.isEditing()) return; selectedYmd = ""; viewOffsetMonths--; render(); });
  root.querySelector(".cal-nav-btn.today").addEventListener("click", e => { e.stopPropagation(); if (ctx.isEditing()) return; viewOffsetMonths = 0; selectedYmd = ""; render(); });
  root.querySelector(".cal-nav-btn.next").addEventListener("click", e => { e.stopPropagation(); if (ctx.isEditing()) return; selectedYmd = ""; viewOffsetMonths++; render(); });
  gridEl.addEventListener("click", e => {
    const cell = e.target.closest(".d[data-ymd]");
    if (!cell || ctx.isEditing()) return;
    e.stopPropagation();
    const ymd = cell.dataset.ymd || "";
    if (!ymd) return;
    selectDate(ymd);
  });
  eventsEl.addEventListener("wheel", e => {
    if (ctx.instance.size === "Large" && eventsEl.scrollWidth > eventsEl.clientWidth + 1) {
      let dy = e.deltaY;
      let dx = e.deltaX;
      if (e.deltaMode === 1) { dy *= 32; dx *= 32; }
      else if (e.deltaMode === 2) { dy *= 240; dx *= 240; }
      const delta = Math.abs(dx) > Math.abs(dy) ? dx : dy;
      if (Math.abs(delta) > 0.1) {
        eventsEl.scrollLeft += delta;
        e.preventDefault();
        e.stopPropagation();
      }
    }
  }, { passive: false });
  if (cfg.icsUrl && Date.now() - (cfg.lastSyncMs || 0) > 7 * 86400000) {
    ctx.syncCalendarIcs?.(cfg.icsUrl, false);
  }

  let lastCalDayKey = "";
  function tickClock() {
    const now = new Date();
    const dayKey = formatYmd(now.getFullYear(), now.getMonth(), now.getDate());
    if (lastCalDayKey && dayKey !== lastCalDayKey) {
      lastCalDayKey = dayKey;
      render();
    } else if (!lastCalDayKey) {
      lastCalDayKey = dayKey;
    }
  }

  render();

  return {
    onRemindersUpdated: render,
    onConfigUpdated(next) {
      Object.assign(cfg, next);
      render();
    },
    clockRate: () => "day",
    tickClock,
    onResize() {
      if (ctx.instance.size === "Slim") {
        viewOffsetMonths = 0;
        selectedYmd = "";
        viewingDay = false;
      }
      render();
    },
    unmount() {
      nodes.forEach(n => n.remove());
      el.classList.remove("w-cal");
    }
  };
}
