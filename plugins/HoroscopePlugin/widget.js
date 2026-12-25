// 今日星座运势插件：十二星座五维指数 + 幸运色/数字/速配 + 宜忌与简评（按天缓存，离线确定性兜底）
const SIGNS = [
  { key: "aries", name: "白羊座", date: "3.21-4.19", color: "#ff453a" },
  { key: "taurus", name: "金牛座", date: "4.20-5.20", color: "#30d158" },
  { key: "gemini", name: "双子座", date: "5.21-6.21", color: "#ffd60a" },
  { key: "cancer", name: "巨蟹座", date: "6.22-7.22", color: "#64d2ff" },
  { key: "leo", name: "狮子座", date: "7.23-8.22", color: "#ff9f0a" },
  { key: "virgo", name: "处女座", date: "8.23-9.22", color: "#32ade6" },
  { key: "libra", name: "天秤座", date: "9.23-10.23", color: "#bf5af2" },
  { key: "scorpio", name: "天蝎座", date: "10.24-11.22", color: "#ff375f" },
  { key: "sagittarius", name: "射手座", date: "11.23-12.21", color: "#5e5ce6" },
  { key: "capricorn", name: "摩羯座", date: "12.22-1.19", color: "#0a84ff" },
  { key: "aquarius", name: "水瓶座", date: "1.20-2.18", color: "#40c8e0" },
  { key: "pisces", name: "双鱼座", date: "2.19-3.20", color: "#ac8e68" }
];

const LUCKY_COLORS = ["湖蓝", "暖橘", "月白", "松绿", "丁香紫", "琥珀金", "雾灰", "珊瑚红"];
const SHORT_TIPS = [
  "思路清晰，适合推进关键计划",
  "人际顺畅，主动沟通易获助力",
  "稳扎稳打，细节决定今日成效",
  "灵感充沛，适合复盘与创意输出",
  "保持松弛感，好消息在路上",
  "专注当下要事，避免精力分散"
];
const YI_LIST = ["宜整理待办清单", "宜主动协作沟通", "宜午后小憩补能", "宜复盘阶段成果", "宜轻装出行散步", "宜专注攻克难点"];
const JI_LIST = ["忌拖延重要事项", "忌冲动非理性消费", "忌熬夜过度透支", "忌纠结细枝末节", "忌同时开启过多任务", "忌情绪化下决定"];

const ICON_STAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.5l2.6 5.9 6.4.6-4.8 4.2 1.4 6.3L12 16.3l-5.6 3.2 1.4-6.3L3 9l6.4-.6L12 2.5Z"/></svg>';
const ICON_PREV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>';
const ICON_NEXT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>';

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function todayStr() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function hashSeed(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h >>> 0);
}

function parsePct(v, fallback) {
  const n = Number(String(v ?? "").replace(/[^\d.]/g, ""));
  if (Number.isFinite(n) && n > 0) return Math.max(10, Math.min(100, Math.round(n)));
  return fallback;
}

function buildFallbackFortune(signKey) {
  const seed = hashSeed(`${todayStr()}:${signKey}`);
  const score = shift => 58 + ((seed >> shift) % 38);
  const all = score(0);
  const work = score(3);
  const money = score(6);
  const love = score(9);
  const health = score(12);
  const matchSign = SIGNS[(seed + 4) % SIGNS.length].name;
  const short = SHORT_TIPS[seed % SHORT_TIPS.length];
  return {
    day: todayStr(),
    index: { all, work, money, love, health },
    luckyColor: LUCKY_COLORS[seed % LUCKY_COLORS.length],
    luckyNumber: String(1 + (seed % 36)),
    luckyMatch: matchSign,
    shortComment: short,
    yi: YI_LIST[seed % YI_LIST.length],
    ji: JI_LIST[(seed >> 2) % JI_LIST.length],
    text: {
      all: `今日整体节奏平稳向上，${short}。前期积累的投入开始显现正向回馈，按既定计划推进即可收获满意进展。`,
      work: "工作与学习状态在线，处理核心任务时思路清晰，适合集中精力完成高优先级事项。",
      money: "财务收支总体平稳，日常消费保持理性规划，避免因一时兴起产生不必要支出。",
      love: "情感与人际互动温和顺畅，多一份耐心倾听与真诚表达，更容易拉近彼此距离。"
    }
  };
}

function cleanText(s) {
  return String(s || "").replace(/星I座I屋/g, "").trim();
}

export function mount(el, ctx) {
  el.classList.add("w-horo");
  el.dataset.size = ctx.instance.size;

  const isPreview = Boolean(el.closest(".lib-prev-stage")) || String(ctx.instance?.id || "").startsWith("prev");
  const saved = ctx.getPluginConfig() || {};
  const cfg = {
    sign: SIGNS.some(s => s.key === saved.sign) ? saved.sign : "aries"
  };

  let detailTab = "all";
  let data = buildFallbackFortune(cfg.sign);
  let unmounted = false;
  const inflight = new Set();

  const root = document.createElement("div");
  root.className = "hr-wrap";
  el.prepend(root);

  function persist() {
    ctx.savePluginConfig({ sign: cfg.sign });
  }

  function signMeta(key = cfg.sign) {
    return SIGNS.find(s => s.key === key) || SIGNS[0];
  }

  async function loadSign(signKey) {
    const day = todayStr();
    const fallback = buildFallbackFortune(signKey);
    data = fallback;
    render();
    if (isPreview) return;

    const cacheKey = `horo_${signKey}.json`;
    try {
      const raw = await ctx.readCache(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed?.day === day && parsed?.data?.index) {
          data = parsed.data;
          if (!unmounted) render();
          return;
        }
      }
    } catch {}

    const ctrl = new AbortController();
    inflight.add(ctrl);
    const tid = setTimeout(() => ctrl.abort(), 7000);
    try {
      const url = `https://v2.xxapi.cn/api/horoscope?type=${encodeURIComponent(signKey)}&time=today`;
      const resp = await fetch(url, { signal: ctrl.signal });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      const d = json?.data;
      if (d && (d.index || d.fortunetext)) {
        const normalized = {
          day,
          index: {
            all: parsePct(d.index?.all, fallback.index.all),
            work: parsePct(d.index?.work, fallback.index.work),
            money: parsePct(d.index?.money, fallback.index.money),
            love: parsePct(d.index?.love, fallback.index.love),
            health: parsePct(d.index?.health, fallback.index.health)
          },
          luckyColor: String(d.luckycolor || fallback.luckyColor),
          luckyNumber: String(d.luckynumber || fallback.luckyNumber),
          luckyMatch: String(d.luckyconstellation || fallback.luckyMatch),
          shortComment: cleanText(d.shortcomment) || fallback.shortComment,
          yi: cleanText(d.todo?.yi) || fallback.yi,
          ji: cleanText(d.todo?.ji) || fallback.ji,
          text: {
            all: cleanText(d.fortunetext?.all) || fallback.text.all,
            work: cleanText(d.fortunetext?.work) || fallback.text.work,
            money: cleanText(d.fortunetext?.money) || fallback.text.money,
            love: cleanText(d.fortunetext?.love) || fallback.text.love
          }
        };
        if (!unmounted && cfg.sign === signKey) {
          data = normalized;
          render();
        }
        try { ctx.writeCache(cacheKey, JSON.stringify({ day, data: normalized })); } catch {}
      }
    } catch {
      // Offline deterministic fallback already displayed
    } finally {
      clearTimeout(tid);
      inflight.delete(ctrl);
    }
  }

  function renderBars(keys, accent) {
    const names = { all: "综合", work: "事业", money: "财运", love: "爱情", health: "健康" };
    return keys.map(k => {
      const val = data.index[k] ?? 70;
      return `
        <div class="hr-bar-row">
          <span class="hr-bar-lbl">${names[k]}</span>
          <div class="hr-bar-track"><i style="width:${val}%;background:${esc(accent)}"></i></div>
          <span class="hr-bar-val">${val}%</span>
        </div>`;
    }).join("");
  }

  function render() {
    const sz = ctx.instance.size || "Medium";
    el.dataset.size = sz;
    const meta = signMeta();
    const accent = meta.color;

    if (sz === "Slim") {
      root.innerHTML = `
        <div class="hr-slim" data-act="next-sign" title="点击切换星座">
          <div class="hr-emblem" style="--hr-c:${esc(accent)}">${ICON_STAR}</div>
          <div class="hr-slim-mid">
            <div class="hr-slim-name">${esc(meta.name)}</div>
            <div class="hr-slim-tip">${esc(data.shortComment)}</div>
          </div>
          <span class="hr-score-pill" style="--hr-c:${esc(accent)}">${data.index.all}%</span>
        </div>`;
      return;
    }

    if (sz === "Small") {
      root.innerHTML = `
        <div class="hr-sm">
          <div class="hr-sm-top">
            <button type="button" class="hr-sign-btn" data-act="next-sign" title="点击切换星座">
              <span class="hr-dot" style="background:${esc(accent)}"></span>
              <b>${esc(meta.name)}</b>
            </button>
            <span class="hr-score-pill" style="--hr-c:${esc(accent)}">${data.index.all}%</span>
          </div>
          <div class="hr-bars sm">${renderBars(["all", "work", "money"], accent)}</div>
          <div class="hr-sm-tip">${esc(data.shortComment)}</div>
        </div>`;
      return;
    }

    if (sz === "Medium") {
      root.innerHTML = `
        <div class="hr-med">
          <div class="hr-med-left">
            <div class="hr-med-top">
              <div class="hr-emblem sm" style="--hr-c:${esc(accent)}">${ICON_STAR}</div>
              <div class="hr-med-id">
                <button type="button" class="hr-sign-btn" data-act="next-sign" title="点击切换星座"><b>${esc(meta.name)}</b></button>
                <span>${esc(meta.date)}</span>
              </div>
            </div>
            <div class="hr-lucky-row">
              <span>幸运色 <b>${esc(data.luckyColor)}</b></span>
              <span>数字 <b>${esc(data.luckyNumber)}</b></span>
            </div>
            <div class="hr-med-tip">${esc(data.shortComment)}</div>
          </div>
          <div class="hr-med-right">
            ${renderBars(["all", "work", "money", "love"], accent)}
          </div>
        </div>`;
      return;
    }

    // Large (312x312)
    const detailText = data.text[detailTab] || data.text.all;
    root.innerHTML = `
      <div class="hr-head">
        <div class="hr-sel-grp">
          <button type="button" class="hr-ico-btn" data-act="prev-sign" title="上一个星座">${ICON_PREV}</button>
          <select class="hr-sel" data-pick-sign>
            ${SIGNS.map(s => `<option value="${s.key}"${s.key === cfg.sign ? " selected" : ""}>${s.name} (${s.date})</option>`).join("")}
          </select>
          <button type="button" class="hr-ico-btn" data-act="next-sign" title="下一个星座">${ICON_NEXT}</button>
        </div>
        <span class="hr-score-pill" style="--hr-c:${esc(accent)}">综合 ${data.index.all}%</span>
      </div>
      <div class="hr-bars lg">${renderBars(["all", "work", "money", "love", "health"], accent)}</div>
      <div class="hr-chips">
        <div class="hr-chip"><span>幸运色</span><b>${esc(data.luckyColor)}</b></div>
        <div class="hr-chip"><span>幸运数字</span><b>${esc(data.luckyNumber)}</b></div>
        <div class="hr-chip"><span>速配星座</span><b>${esc(data.luckyMatch)}</b></div>
      </div>
      <div class="hr-todo">
        <span class="hr-yi">${esc(data.yi)}</span>
        <span class="hr-ji">${esc(data.ji)}</span>
      </div>
      <div class="hr-detail">
        <div class="hr-dtabs">
          <button type="button" class="hr-dtab${detailTab === "all" ? " is-on" : ""}" data-dtab="all">综合</button>
          <button type="button" class="hr-dtab${detailTab === "work" ? " is-on" : ""}" data-dtab="work">事业</button>
          <button type="button" class="hr-dtab${detailTab === "money" ? " is-on" : ""}" data-dtab="money">财运</button>
          <button type="button" class="hr-dtab${detailTab === "love" ? " is-on" : ""}" data-dtab="love">爱情</button>
        </div>
        <div class="hr-dtxt">${esc(detailText)}</div>
      </div>`;
  }

  function stepSign(delta) {
    const idx = SIGNS.findIndex(s => s.key === cfg.sign);
    cfg.sign = SIGNS[(idx + delta + SIGNS.length) % SIGNS.length].key;
    persist();
    loadSign(cfg.sign);
  }

  root.addEventListener("click", e => {
    if (ctx.isEditing?.()) return;
    if (e.target.closest("select")) {
      e.stopPropagation();
      return;
    }
    const dtab = e.target.closest("[data-dtab]");
    if (dtab) {
      e.stopPropagation();
      detailTab = dtab.dataset.dtab;
      render();
      return;
    }
    const actEl = e.target.closest("[data-act]");
    if (!actEl) return;
    e.stopPropagation();
    const act = actEl.dataset.act;
    if (act === "next-sign") stepSign(1);
    else if (act === "prev-sign") stepSign(-1);
  });

  root.addEventListener("change", e => {
    if (ctx.isEditing?.()) return;
    if (e.target.matches("[data-pick-sign]")) {
      cfg.sign = e.target.value;
      persist();
      loadSign(cfg.sign);
    }
  });

  loadSign(cfg.sign);

  return {
    onConfigUpdated(next) {
      if (!next.sign || next.sign === cfg.sign) return;
      cfg.sign = next.sign;
      loadSign(cfg.sign);
    },
    onResize() {
      render();
    },
    unmount() {
      unmounted = true;
      for (const ctrl of inflight) {
        try { ctrl.abort(); } catch {}
      }
      inflight.clear();
      el.classList.remove("w-horo");
      root.remove();
    }
  };
}
