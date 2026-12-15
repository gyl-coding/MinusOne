const WD_SHORT = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const pad2 = n => String(n).padStart(2, "0");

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

function getDefaultWeather(cityMeta) {
  const nowH = new Date().getHours();
  const hourly = [];
  const temps = [24, 24, 23, 23, 22, 21];
  for (let i = 0; i < 6; i++) {
    const h = (nowH + i) % 24;
    hourly.push({
      fxTime: `2026-12-09T${pad2(h)}:00+08:00`,
      temp: temps[i],
      icon: i >= 4 && (h >= 18 || h < 6) ? "150" : "100",
      text: "晴",
      pop: 0,
      humidity: 62,
      windDir: "东南风",
      windScale: "1-3"
    });
  }
  const today = new Date();
  const dailyRanges = [
    [26, 17, "100", "晴"],
    [24, 16, "101", "多云"],
    [21, 14, "305", "小雨"],
    [22, 15, "101", "多云"],
    [25, 16, "100", "晴"]
  ];
  const daily = dailyRanges.map((r, idx) => {
    const dt = new Date(today.getTime() + idx * 86400000);
    return {
      fxDate: `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`,
      tempMax: r[0],
      tempMin: r[1],
      iconDay: r[2],
      textDay: r[3],
      iconNight: "150",
      textNight: "晴",
      windDirDay: "东南风",
      windScaleDay: "1-3",
      humidity: 62,
      uvIndex: 3,
      sunrise: "06:45",
      sunset: "17:38",
      precip: 0,
      vis: 22
    };
  });
  return {
    locationId: cityMeta?.locationId || "101020100",
    cityName: cityMeta?.cityName || "上海",
    adm2: cityMeta?.parentCity || "",
    current: { temp: 24, icon: "100", text: "晴", pop: 0, humidity: 62, windDir: "东南风", windScale: "1-3" },
    hourly,
    daily
  };
}

function getWeatherMood(codeStr) {
  const c = parseInt(codeStr, 10) || 100;
  if (c === 150 || (c >= 151 && c <= 153)) return "night";
  if (c >= 300 && c < 500) return "rain";
  if (c === 104 || (c >= 500 && c < 600)) return "cloudy";
  if (c >= 101 && c <= 103) return "cloudy";
  return "sunny";
}

function renderWeatherSvg(codeStr, uid) {
  const c = parseInt(codeStr, 10) || 100;
  const sunId = `wxsun_${uid}`;
  const cldId = `wxcld_${uid}`;

  if (c === 150) {
    return `<svg viewBox="0 0 64 64">
      <defs><linearGradient id="${sunId}" x1="20%" y1="15%" x2="80%" y2="85%"><stop offset="0" stop-color="#fff4b8"/><stop offset="1" stop-color="#f7b955"/></linearGradient></defs>
      <path d="M40.5 13.5a19 19 0 1 0 10 34.5 16.5 16.5 0 0 1-10-34.5Z" fill="url(#${sunId})"/>
      <circle cx="47" cy="18" r="1.8" fill="#ffe89e" opacity=".9"/>
      <circle cx="52" cy="27" r="1.3" fill="#ffe89e" opacity=".7"/>
    </svg>`;
  }

  if (c >= 151 && c <= 153) {
    return `<svg viewBox="0 0 64 64">
      <path d="M35 12a13 13 0 1 0 8 22.5A11.5 11.5 0 0 1 35 12Z" fill="#f9c862"/>
      <defs><linearGradient id="${cldId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--wx-cld-hi)"/><stop offset="1" style="stop-color:var(--wx-cld-lo)"/></linearGradient></defs>
      <path d="M21 49h24a10 10 0 0 0 1.2-19.9A13.5 13.5 0 0 0 20 26.5a11 11 0 0 0 1 22.5Z" fill="url(#${cldId})" opacity=".95"/>
    </svg>`;
  }

  if (c >= 101 && c <= 103) {
    return `<svg viewBox="0 0 64 64">
      <defs>
        <radialGradient id="${sunId}" cx="35%" cy="30%"><stop offset="0" stop-color="#ffe98a"/><stop offset="1" stop-color="#ff9f0a"/></radialGradient>
        <linearGradient id="${cldId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--wx-cld-hi)"/><stop offset="1" style="stop-color:var(--wx-cld-lo)"/></linearGradient>
      </defs>
      <circle cx="24" cy="23" r="10.5" fill="url(#${sunId})"/>
      <g stroke="#ffb319" stroke-width="2.4" stroke-linecap="round"><path d="M24 7.5v3.5"/><path d="M8.5 23H12"/><path d="M13 12l2.5 2.5"/><path d="M35 12l-2.5 2.5"/></g>
      <path d="M21 50h25a9.8 9.8 0 0 0 1.1-19.5A13.2 13.2 0 0 0 21.4 28a11 11 0 0 0-.4 22Z" fill="url(#${cldId})"/>
    </svg>`;
  }

  if (c === 104) {
    return `<svg viewBox="0 0 64 64">
      <defs><linearGradient id="${cldId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--wx-cld-hi)"/><stop offset="1" style="stop-color:var(--wx-cld-lo)"/></linearGradient></defs>
      <path d="M26 39h21a8 8 0 0 0 .8-15.9A10.8 10.8 0 0 0 27 21a8.8 8.8 0 0 0-1 18Z" style="fill:var(--wx-cld-back)" opacity=".75"/>
      <path d="M18 49h26a10 10 0 0 0 1.1-19.9A13.5 13.5 0 0 0 19 26.5 11.2 11.2 0 0 0 18 49Z" fill="url(#${cldId})"/>
    </svg>`;
  }

  if (c >= 302 && c <= 304) {
    return `<svg viewBox="0 0 64 64">
      <defs><linearGradient id="${cldId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--wx-cld-hi)"/><stop offset="1" style="stop-color:var(--wx-cld-lo)"/></linearGradient></defs>
      <path d="M18 42h27a9.5 9.5 0 0 0 1-19A13 13 0 0 0 19.5 20.5 10.8 10.8 0 0 0 18 42Z" fill="url(#${cldId})"/>
      <path d="M33 38l-5.5 9.5h5.2L30 57l9.5-11.5h-5.3L37 38Z" fill="#ffb800"/>
      <g stroke="#4aa8ff" stroke-width="2.6" stroke-linecap="round"><path d="M21 47l-2 6"/><path d="M44 47l-2 6"/></g>
    </svg>`;
  }

  if (c >= 300 && c < 400) {
    const heavy = c >= 306 && c !== 309;
    return `<svg viewBox="0 0 64 64">
      <defs><linearGradient id="${cldId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--wx-cld-hi)"/><stop offset="1" style="stop-color:var(--wx-cld-lo)"/></linearGradient></defs>
      <path d="M18 42h27a9.5 9.5 0 0 0 1-19A13 13 0 0 0 19.5 20.5 10.8 10.8 0 0 0 18 42Z" fill="url(#${cldId})"/>
      <g stroke="#3da2ff" stroke-width="${heavy ? 2.9 : 2.5}" stroke-linecap="round">
        <path d="M23 47l-2.5 7"/>
        <path d="M32.5 47l-2.5 8.5"/>
        ${heavy ? '<path d="M42 47l-2.5 7"/>' : '<circle cx="41.5" cy="49.5" r="1.5" fill="#3da2ff" stroke="none"/>'}
      </g>
    </svg>`;
  }

  if (c >= 400 && c < 500) {
    return `<svg viewBox="0 0 64 64">
      <defs><linearGradient id="${cldId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--wx-cld-hi)"/><stop offset="1" style="stop-color:var(--wx-cld-lo)"/></linearGradient></defs>
      <path d="M18 42h27a9.5 9.5 0 0 0 1-19A13 13 0 0 0 19.5 20.5 10.8 10.8 0 0 0 18 42Z" fill="url(#${cldId})"/>
      <g fill="#7cc4ff"><circle cx="23" cy="49" r="2.3"/><circle cx="32" cy="53" r="2.3"/><circle cx="41" cy="49" r="2.3"/></g>
    </svg>`;
  }

  if (c >= 500 && c < 600) {
    return `<svg viewBox="0 0 64 64">
      <g stroke="#b7c4d8" stroke-width="3.6" stroke-linecap="round">
        <path d="M14 23h36"/><path d="M10 32h40"/><path d="M16 41h34"/><path d="M20 50h24" opacity=".7"/>
      </g>
    </svg>`;
  }

  return `<svg viewBox="0 0 64 64">
    <defs><radialGradient id="${sunId}" cx="35%" cy="30%"><stop offset="0" stop-color="#ffe885"/><stop offset="1" stop-color="#ff9f0a"/></radialGradient></defs>
    <circle cx="32" cy="32" r="13.5" fill="url(#${sunId})"/>
    <g stroke="#ffb319" stroke-width="3.2" stroke-linecap="round" opacity=".95">
      <path d="M32 6.5v7"/><path d="M32 50.5v7"/><path d="M6.5 32h7"/><path d="M50.5 32h7"/>
      <path d="M14.4 14.4l5 5"/><path d="M44.6 44.6l5 5"/><path d="M49.6 14.4l-5 5"/><path d="M19.4 44.6l-5 5"/>
    </g>
  </svg>`;
}

function formatHourSlot(fxTime, idx) {
  if (idx === 0) return "现在";
  const m = /T(\d{2}):/.exec(fxTime || "");
  if (m) return `${parseInt(m[1], 10)}时`;
  return `${(new Date().getHours() + idx) % 24}时`;
}

function formatDaySlot(fxDate, idx) {
  if (idx === 0) return "今天";
  const parts = String(fxDate || "").split("-").map(Number);
  if (parts.length === 3 && parts[0] > 2000) {
    const dt = new Date(parts[0], parts[1] - 1, parts[2]);
    return WD_SHORT[dt.getDay()];
  }
  return WD_SHORT[(new Date().getDay() + idx) % 7];
}

export function mount(el, ctx) {
  el.classList.add("w-weather");
  const nodes = mountNodes(el, `
    <div class="wx-main">
      <div class="wx-refresh-tip" aria-live="polite"></div>
      <div class="wx-head">
        <div class="wx-head-l">
          <button type="button" class="wx-city-btn" title="切换城市">
            <span class="wx-city-txt">上海</span>
            <svg class="wx-pin" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 14s4.5-4.2 4.5-7.8A4.5 4.5 0 0 0 3.5 6.2C3.5 9.8 8 14 8 14Z"/><circle cx="8" cy="6.2" r="1.5"/></svg>
          </button>
          <div class="wx-temp-row">
            <span class="wx-temp">--°</span>
            <span class="wx-slim-cond">--</span>
          </div>
        </div>
        <div class="wx-head-r">
          <div class="wx-meta-r">
            <div class="wx-cond-r">--</div>
            <div class="wx-hl-r">最高 --° 最低 --°</div>
          </div>
          <div class="wx-icon-box" title="点击刷新天气">
            <span class="wx-ico-svg"></span>
            <span class="wx-ico-spin" aria-hidden="true">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M21 12a9 9 0 0 0-15.3-6.4L3 8"/>
                <path d="M3 3v5h5"/>
                <path d="M3 12a9 9 0 0 0 15.3 6.4L21 16"/>
                <path d="M21 21v-5h-5"/>
              </svg>
            </span>
          </div>
        </div>
      </div>
      <div class="wx-small-foot">
        <div class="wx-small-line1"></div>
        <div class="wx-small-line2"></div>
      </div>
      <div class="wx-hourly"></div>
      <div class="wx-daily"></div>
      <div class="wx-pills"></div>
    </div>
    <div class="wx-search" aria-hidden="true">
      <div class="wx-search-bar">
        <input type="text" class="wx-search-in" placeholder="输入城市名或经纬度..." autocomplete="off" spellcheck="false" />
        <button type="button" class="wx-search-x" title="关闭">×</button>
      </div>
      <div class="wx-search-list"><div class="wx-search-msg">输入城市名称（如 龙岗）或经纬度搜索</div></div>
    </div>`);

  const cityBtn = el.querySelector(".wx-city-btn");
  const cityTxt = el.querySelector(".wx-city-txt");
  const tempEl = el.querySelector(".wx-temp");
  const slimCondEl = el.querySelector(".wx-slim-cond");
  const condREl = el.querySelector(".wx-cond-r");
  const hlREl = el.querySelector(".wx-hl-r");
  const iconBox = el.querySelector(".wx-icon-box");
  const icoSvgEl = el.querySelector(".wx-ico-svg");
  const refreshTipEl = el.querySelector(".wx-refresh-tip");
  const smallL1 = el.querySelector(".wx-small-line1");
  const smallL2 = el.querySelector(".wx-small-line2");
  const hourlyEl = el.querySelector(".wx-hourly");
  const dailyEl = el.querySelector(".wx-daily");
  const pillsEl = el.querySelector(".wx-pills");
  const searchIn = el.querySelector(".wx-search-in");
  const searchX = el.querySelector(".wx-search-x");
  const searchList = el.querySelector(".wx-search-list");

  let searchTimer = null;
  let lastQuery = "";
  let refreshing = false;
  let refreshStartMs = 0;
  let finishTimer = null;
  let tipTimer = null;
  let popTimer = null;
  let safetyTimer = null;

  function showRefreshTip(text, isErr) {
    if (tipTimer) { clearTimeout(tipTimer); tipTimer = null; }
    const ico = isErr
      ? `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="6"/><path d="M8 5v3.4"/><circle cx="8" cy="11.2" r=".7" fill="currentColor" stroke="none"/></svg>`
      : `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-6.5"/></svg>`;
    refreshTipEl.innerHTML = `${ico}<span>${esc(text)}</span>`;
    refreshTipEl.classList.toggle("is-err", !!isErr);
    refreshTipEl.classList.add("show");
    tipTimer = setTimeout(() => {
      refreshTipEl.classList.remove("show");
      tipTimer = null;
    }, 1600);
  }

  function startRefreshing() {
    if (finishTimer) { clearTimeout(finishTimer); finishTimer = null; }
    if (safetyTimer) { clearTimeout(safetyTimer); safetyTimer = null; }
    if (popTimer) { clearTimeout(popTimer); popTimer = null; }
    refreshing = true;
    refreshStartMs = Date.now();
    el.classList.add("is-refreshing");
    el.classList.remove("is-refreshed");
    refreshTipEl.classList.remove("show");
    safetyTimer = setTimeout(() => {
      safetyTimer = null;
      if (refreshing) stopRefreshing(false, true);
    }, 9500);
  }

  function stopRefreshing(ok, showFeedback) {
    if (finishTimer) { clearTimeout(finishTimer); finishTimer = null; }
    if (safetyTimer) { clearTimeout(safetyTimer); safetyTimer = null; }
    refreshing = false;
    el.classList.remove("is-refreshing");
    if (popTimer) clearTimeout(popTimer);
    el.classList.remove("is-refreshed");
    void el.offsetWidth;
    el.classList.add("is-refreshed");
    popTimer = setTimeout(() => {
      el.classList.remove("is-refreshed");
      popTimer = null;
    }, 380);
    if (showFeedback) {
      showRefreshTip(ok ? "天气已更新" : "刷新失败", !ok);
    }
  }

  const closeSearch = () => {
    el.classList.remove("searching");
    if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
  };

  cityBtn.addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing()) return;
    el.classList.add("searching");
    searchIn.value = "";
    searchList.innerHTML = `<div class="wx-search-msg">输入城市名称（如 龙岗）或经纬度搜索</div>`;
    setTimeout(() => searchIn.focus(), 20);
  });

  iconBox.addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing() || refreshing) return;
    startRefreshing();
    ctx.weather?.refresh?.();
  });

  searchX.addEventListener("click", e => {
    e.stopPropagation();
    closeSearch();
  });

  searchIn.addEventListener("keydown", e => {
    e.stopPropagation();
    if (e.key === "Escape") closeSearch();
  });

  searchIn.addEventListener("input", () => {
    const q = searchIn.value.trim();
    lastQuery = q;
    if (searchTimer) clearTimeout(searchTimer);
    if (!q) {
      searchList.innerHTML = `<div class="wx-search-msg">输入城市名称（如 龙岗）或经纬度搜索</div>`;
      return;
    }
    searchList.innerHTML = `<div class="wx-search-msg">搜索中...</div>`;
    searchTimer = setTimeout(() => {
      ctx.weather?.searchCity?.(q);
    }, 250);
  });

  function onCityResults(q, cities) {
    if (!el.classList.contains("searching")) return;
    if (lastQuery && q && q.trim() !== lastQuery) return;
    searchList.innerHTML = "";
    if (!cities || !cities.length) {
      searchList.innerHTML = `<div class="wx-search-msg">未找到匹配城市</div>`;
      return;
    }
    for (const c of cities) {
      const opt = document.createElement("button");
      opt.type = "button";
      opt.className = "wx-city-opt";
      const subParts = [c.adm2, c.adm1].filter(s => s && s !== c.name);
      const dedupSub = [...new Set(subParts)].join(" · ");
      opt.innerHTML = `<b>${esc(c.name)}</b><span>${esc(dedupSub || c.country || "")}</span>`;
      opt.addEventListener("click", ev => {
        ev.stopPropagation();
        closeSearch();
        cityTxt.textContent = (ctx.instance.size === "Large" && c.adm2 && c.adm2 !== c.name) ? `${c.adm2} · ${c.name}` : c.name;
        startRefreshing();
        ctx.weather?.selectCity?.({ id: c.id, name: c.name, adm2: c.adm2 || "" });
      });
      searchList.appendChild(opt);
    }
  }

  function renderData(wx, meta) {
    const cityMeta = ctx.weather?.getCityMeta?.() || {};
    const fallback = getDefaultWeather(cityMeta);
    const data = wx || ctx.weather?.getData?.() || fallback;
    const cur = data.current || { temp: 24, icon: "100", text: "晴", pop: 0, humidity: 60, windDir: "微风", windScale: "1-3" };
    const d0 = (data.daily && data.daily[0]) || { tempMax: cur.temp + 2, tempMin: cur.temp - 5, humidity: cur.humidity, windDirDay: cur.windDir, windScaleDay: cur.windScale, sunrise: "06:45", sunset: "17:40", uvIndex: 2 };
    const cName = data.cityName || cityMeta.cityName || "上海";
    const pName = data.adm2 ?? cityMeta.parentCity ?? "";
    const instId = ctx.instance.id;

    el.dataset.wxMood = getWeatherMood(cur.icon);
    cityTxt.textContent = (ctx.instance.size === "Large" && pName && pName !== cName) ? `${pName} · ${cName}` : cName;
    tempEl.textContent = `${cur.temp}°`;

    const popNum = Number(cur.pop || 0);
    const safeText = esc(cur.text || "晴");
    slimCondEl.innerHTML = popNum >= 30
      ? `${safeText} <em class="wx-pop-em">${popNum}%</em>`
      : safeText;

    condREl.innerHTML = popNum >= 30
      ? `${safeText} · <em class="wx-pop-em">${popNum}%</em>`
      : safeText;
    hlREl.textContent = `最高 ${d0.tempMax}° 最低 ${d0.tempMin}°`;
    icoSvgEl.innerHTML = renderWeatherSvg(cur.icon, `main_${instId}`);

    const extraInfo = popNum >= 30 ? `<em class="wx-pop-em">降水 ${popNum}%</em>` : `湿度 ${esc(cur.humidity ?? d0.humidity)}%`;
    smallL1.innerHTML = `<b>${safeText}</b> · ${extraInfo}`;
    smallL2.textContent = `最高 ${d0.tempMax}° · 最低 ${d0.tempMin}°`;

    const allHours = data.hourly && data.hourly.length ? data.hourly : fallback.hourly;
    const days = (data.daily && data.daily.length ? data.daily : fallback.daily).slice(0, 5);
    const isMed = ctx.instance.size === "Medium";
    hourlyEl.classList.toggle("with-tmr", isMed);

    if (isMed) {
      const hours5 = allHours.slice(0, 5);
      const tmr = days[1] || d0;
      const hoursHtml = hours5.map((h, i) => {
        const hp = Number(h.pop || 0);
        const showPop = hp >= 30;
        return `<div class="wxh-col">
          <span class="wxh-t">${esc(formatHourSlot(h.fxTime, i))}</span>
          <span class="wxh-ic${showPop ? " has-pop" : ""}">${renderWeatherSvg(h.icon, `h_${instId}_${i}`)}${showPop ? `<em class="wxh-pop">${hp}%</em>` : ""}</span>
          <span class="wxh-v">${esc(h.temp)}°</span>
        </div>`;
      }).join("");
      const tmrHtml = `<div class="wxh-col wxh-tmr" title="明天：${esc(tmr.textDay || "")}">
        <span class="wxh-t">明天</span>
        <span class="wxh-ic">${renderWeatherSvg(tmr.iconDay, `tmr_${instId}`)}</span>
        <span class="wxh-v">${esc(tmr.tempMin)}°/${esc(tmr.tempMax)}°</span>
      </div>`;
      hourlyEl.innerHTML = hoursHtml + tmrHtml;
    } else {
      const hours6 = allHours.slice(0, 6);
      hourlyEl.innerHTML = hours6.map((h, i) => {
        const hp = Number(h.pop || 0);
        const showPop = hp >= 30;
        return `<div class="wxh-col">
          <span class="wxh-t">${esc(formatHourSlot(h.fxTime, i))}</span>
          <span class="wxh-ic${showPop ? " has-pop" : ""}">${renderWeatherSvg(h.icon, `h_${instId}_${i}`)}${showPop ? `<em class="wxh-pop">${hp}%</em>` : ""}</span>
          <span class="wxh-v">${esc(h.temp)}°</span>
        </div>`;
      }).join("");
    }

    let gMin = Infinity, gMax = -Infinity;
    for (const d of days) {
      if (d.tempMin < gMin) gMin = d.tempMin;
      if (d.tempMax > gMax) gMax = d.tempMax;
    }
    const span = Math.max(1, gMax - gMin);
    dailyEl.innerHTML = days.map((d, i) => {
      const leftPct = Math.max(0, Math.min(92, ((d.tempMin - gMin) / span) * 100));
      const rightPct = Math.max(leftPct + 10, Math.min(100, ((d.tempMax - gMin) / span) * 100));
      const widthPct = Math.max(10, rightPct - leftPct);
      let dotHtml = "";
      if (i === 0) {
        const curClamped = Math.max(gMin, Math.min(gMax, Number(cur.temp)));
        const dotPct = ((curClamped - gMin) / span) * 100;
        dotHtml = `<i class="wxd-dot" style="left:${dotPct.toFixed(1)}%"></i>`;
      }
      return `<div class="wxd-row">
        <span class="wxd-day">${esc(formatDaySlot(d.fxDate, i))}</span>
        <span class="wxd-ic">${renderWeatherSvg(d.iconDay, `d_${instId}_${i}`)}</span>
        <span class="wxd-min">${esc(d.tempMin)}°</span>
        <span class="wxd-bar"><i class="wxd-fill" style="left:${leftPct.toFixed(1)}%;width:${widthPct.toFixed(1)}%"></i>${dotHtml}</span>
        <span class="wxd-max">${esc(d.tempMax)}°</span>
      </div>`;
    }).join("");

    const nowHm = `${pad2(new Date().getHours())}:${pad2(new Date().getMinutes())}`;
    const sunset = d0.sunset || "17:45";
    const nextSunrise = (days[1] && days[1].sunrise) || d0.sunrise || "06:45";
    const sunLabel = nowHm > sunset ? `日出 <b>${esc(nextSunrise)}</b>` : `日落 <b>${esc(sunset)}</b>`;
    const windDir = esc(cur.windDir || d0.windDirDay || "微风");
    const windScale = esc(cur.windScale || d0.windScaleDay || "1-3");
    pillsEl.innerHTML = `
      <div class="wx-pill">湿度 <b>${esc(d0.humidity ?? cur.humidity)}%</b></div>
      <div class="wx-pill">${windDir} <b>${windScale}级</b></div>
      <div class="wx-pill">${sunLabel}</div>`;

    if (refreshing || meta?.manual) {
      const wait = refreshing ? Math.max(0, 620 - (Date.now() - refreshStartMs)) : 0;
      const ok = meta?.ok !== false;
      if (finishTimer) clearTimeout(finishTimer);
      finishTimer = setTimeout(() => {
        finishTimer = null;
        stopRefreshing(ok, true);
      }, wait);
    }
  }

  renderData(ctx.weather?.getData?.());

  return {
    updateWeather: renderData,
    onCityResults,
    closeSearch,
    onResize() {
      renderData(ctx.weather?.getData?.());
    },
    unmount() {
      closeSearch();
      if (finishTimer) { clearTimeout(finishTimer); finishTimer = null; }
      if (tipTimer) { clearTimeout(tipTimer); tipTimer = null; }
      if (popTimer) { clearTimeout(popTimer); popTimer = null; }
      if (safetyTimer) { clearTimeout(safetyTimer); safetyTimer = null; }
      nodes.forEach(n => n.remove());
      el.classList.remove("w-weather", "searching", "is-refreshing", "is-refreshed");
      delete el.dataset.wxMood;
    }
  };
}
