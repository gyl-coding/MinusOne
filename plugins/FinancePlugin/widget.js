// 财经速览插件：A股自选 + 实时汇率换算 + 分省今日油价（HTTPS 公开源，>=15min 缓存，隐藏态停网）
const STOCK_TTL = 15 * 60 * 1000;
const FX_TTL = 60 * 60 * 1000;
const OIL_TTL = 6 * 60 * 60 * 1000;

const DEFAULT_SECIDS = ["1.000001", "0.399001", "0.399006", "1.600519"];
const CURRENCIES = [
  { code: "CNY", name: "人民币", sym: "¥" },
  { code: "USD", name: "美元", sym: "$" },
  { code: "EUR", name: "欧元", sym: "€" },
  { code: "JPY", name: "日元", sym: "¥" },
  { code: "HKD", name: "港币", sym: "HK$" },
  { code: "GBP", name: "英镑", sym: "£" },
  { code: "AUD", name: "澳元", sym: "A$" },
  { code: "CAD", name: "加元", sym: "C$" },
  { code: "SGD", name: "新元", sym: "S$" },
  { code: "KRW", name: "韩元", sym: "₩" }
];

const SAMPLE_STOCKS = [
  { secid: "1.000001", code: "000001", name: "上证指数", price: 3617.30, pct: 0.03, chg: 1.26, high: 3641.24, low: 3603.73, open: 3625.95, prev: 3616.04 },
  { secid: "0.399001", code: "399001", name: "深证成指", price: 10731.08, pct: -0.76, chg: -82.15, high: 10917.91, low: 10692.83, open: 10909.47, prev: 10813.23 },
  { secid: "0.399006", code: "399006", name: "创业板指", price: 2340.01, pct: -1.12, chg: -26.46, high: 2397.76, low: 2330.01, open: 2397.66, prev: 2366.47 },
  { secid: "1.600519", code: "600519", name: "贵州茅台", price: 1519.11, pct: 2.20, chg: 32.71, high: 1522.00, low: 1486.60, open: 1490.00, prev: 1486.40 }
];

const SAMPLE_FX = {
  date: "参考汇率",
  rates: { CNY: 1, USD: 0.1491, EUR: 0.1392, JPY: 22.85, HKD: 1.161, GBP: 0.1167, AUD: 0.228, CAD: 0.206, SGD: 0.198, KRW: 204.5 }
};

const SAMPLE_OIL = {
  date: "参考油价",
  list: [
    { city: "上海", v92: 7.98, v95: 8.49, v89: 7.42, v0: 7.66, d92: -0.35, d95: -0.37, d89: -0.32, d0: -0.36 },
    { city: "北京", v92: 8.01, v95: 8.53, v89: 7.49, v0: 7.72, d92: -0.35, d95: -0.37, d89: -0.32, d0: -0.36 },
    { city: "广东", v92: 8.04, v95: 8.71, v89: 7.46, v0: 7.69, d92: -0.35, d95: -0.38, d89: -0.32, d0: -0.36 },
    { city: "江苏", v92: 7.99, v95: 8.50, v89: 7.49, v0: 7.64, d92: -0.35, d95: -0.37, d89: -0.32, d0: -0.36 },
    { city: "浙江", v92: 7.99, v95: 8.50, v89: 7.41, v0: 7.66, d92: -0.35, d95: -0.37, d89: -0.32, d0: -0.36 }
  ]
};

const ICON_STOCK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/></svg>';
const ICON_FX = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 2l4 4-4 4"/><path d="M3 6h18"/><path d="M7 22l-4-4 4-4"/><path d="M21 18H3"/></svg>';
const ICON_OIL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z"/></svg>';
const ICON_REFRESH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';
const ICON_PLUS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
const ICON_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const ICON_SWAP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M7 16V4m0 0L3 8m4-4l4 4"/><path d="M17 8v12m0 0l4-4m-4 4l-4-4"/></svg>';

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function parseStockCodeInput(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return "";
  if (/^[01]\.\d{6}$/.test(s)) return s;
  const m = s.match(/^(sh|sz)?(\d{6})$/);
  if (!m) return "";
  const prefix = m[1] || "";
  const code = m[2];
  if (prefix === "sh") return `1.${code}`;
  if (prefix === "sz") return `0.${code}`;
  if (code === "000001") return "1.000001";
  if (/^[569]/.test(code)) return `1.${code}`;
  return `0.${code}`;
}

function secidToTencent(secid) {
  const [mkt, code] = String(secid || "").split(".");
  if (!code) return "";
  return (mkt === "1" ? "sh" : "sz") + code;
}

function fmtNum(v, digits = 2) {
  const n = Number(v);
  if (!Number.isFinite(n)) return "--";
  return n.toFixed(digits);
}

function fmtSigned(v, suffix = "") {
  const n = Number(v);
  if (!Number.isFinite(n)) return "--";
  const sign = n > 0 ? "+" : "";
  return `${sign}${n.toFixed(2)}${suffix}`;
}

function trendClass(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n === 0) return "flat";
  return n > 0 ? "up" : "dn";
}

export function mount(el, ctx) {
  el.classList.add("w-fin");
  el.dataset.size = ctx.instance.size;

  const isPreview = Boolean(el.closest(".lib-prev-stage")) || String(ctx.instance?.id || "").startsWith("prev");
  const saved = ctx.getPluginConfig() || {};
  const cfg = {
    tab: ["stock", "fx", "oil"].includes(saved.tab) ? saved.tab : "stock",
    activeIdx: Number.isInteger(saved.activeIdx) && saved.activeIdx >= 0 ? saved.activeIdx : 0,
    secids: Array.isArray(saved.secids) && saved.secids.length ? saved.secids.slice(0, 8) : DEFAULT_SECIDS.slice(),
    fxBase: typeof saved.fxBase === "string" ? saved.fxBase : "USD",
    fxTarget: typeof saved.fxTarget === "string" ? saved.fxTarget : "CNY",
    fxAmount: Number.isFinite(Number(saved.fxAmount)) && Number(saved.fxAmount) > 0 ? Number(saved.fxAmount) : 100,
    province: typeof saved.province === "string" && saved.province ? saved.province : "上海"
  };

  let stocks = SAMPLE_STOCKS.map(x => ({ ...x }));
  let fxData = { date: SAMPLE_FX.date, rates: { ...SAMPLE_FX.rates } };
  let oilData = { date: SAMPLE_OIL.date, list: SAMPLE_OIL.list.map(x => ({ ...x })) };
  let loading = false;
  let statusHint = "";
  let unmounted = false;
  const inflight = new Set();

  const root = document.createElement("div");
  root.className = "fin-wrap";
  el.prepend(root);

  function persist() {
    ctx.savePluginConfig({ ...cfg });
  }

  async function fetchWithTimeout(url, asText = false) {
    if (unmounted) throw new Error("组件已卸载");
    const ctrl = new AbortController();
    inflight.add(ctrl);
    const tid = setTimeout(() => ctrl.abort(), 7000);
    try {
      const resp = await fetch(url, { signal: ctrl.signal });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return asText ? await resp.text() : await resp.json();
    } finally {
      clearTimeout(tid);
      inflight.delete(ctrl);
    }
  }

  async function readCached(key) {
    try {
      const raw = await ctx.readCache(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    }
  }

  function writeCached(key, data) {
    try {
      ctx.writeCache(key, JSON.stringify({ ts: Date.now(), data }));
    } catch {}
  }

  async function fetchStocks(force = false) {
    if (isPreview) return;
    if (!force) {
      const cached = await readCached("stocks.json");
      if (cached?.data?.length) {
        stocks = cached.data;
        if (Date.now() - (cached.ts || 0) < STOCK_TTL) {
          render();
          return;
        }
      }
    }
    const listStr = cfg.secids.join(",");
    if (!listStr) return;
    loading = true;
    render();
    try {
      const url = `https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&fields=f2,f3,f4,f12,f13,f14,f15,f16,f17,f18&secids=${encodeURIComponent(listStr)}`;
      const json = await fetchWithTimeout(url);
      const diff = json?.data?.diff;
      if (Array.isArray(diff) && diff.length) {
        const mapped = diff.map(item => ({
          secid: `${item.f13}.${item.f12}`,
          code: String(item.f12 || ""),
          name: String(item.f14 || item.f12 || ""),
          price: Number(item.f2),
          pct: Number(item.f3),
          chg: Number(item.f4),
          high: Number(item.f15),
          low: Number(item.f16),
          open: Number(item.f17),
          prev: Number(item.f18)
        })).filter(x => x.code);
        if (mapped.length) {
          stocks = mapped;
          writeCached("stocks.json", stocks);
          statusHint = "";
          loading = false;
          if (!unmounted) render();
          return;
        }
      }
      throw new Error("empty");
    } catch {
      try {
        const q = cfg.secids.map(secidToTencent).filter(Boolean).join(",");
        const txt = await fetchWithTimeout(`https://qt.gtimg.cn/q=${encodeURIComponent(q)}`, true);
        const rows = [];
        for (const line of txt.split(";")) {
          const m = line.match(/v_(sh|sz)(\d{6})="([^"]+)"/);
          if (!m) continue;
          const p = m[3].split("~");
          if (p.length < 35) continue;
          rows.push({
            secid: `${m[1] === "sh" ? "1" : "0"}.${m[2]}`,
            code: m[2],
            name: p[1] || m[2],
            price: Number(p[3]),
            prev: Number(p[4]),
            open: Number(p[5]),
            chg: Number(p[31]),
            pct: Number(p[32]),
            high: Number(p[33]),
            low: Number(p[34])
          });
        }
        if (rows.length) {
          stocks = rows;
          writeCached("stocks.json", stocks);
          statusHint = "";
        } else {
          statusHint = "离线缓存";
        }
      } catch {
        statusHint = "离线缓存";
      }
    } finally {
      loading = false;
      if (!unmounted) render();
    }
  }

  async function fetchFx(force = false) {
    if (isPreview) return;
    if (!force) {
      const cached = await readCached("fx.json");
      if (unmounted) return;
      if (cached?.data?.rates) {
        fxData = cached.data;
        if (Date.now() - (cached.ts || 0) < FX_TTL) {
          render();
          return;
        }
      }
    }
    loading = true;
    render();
    try {
      const json = await fetchWithTimeout("https://open.er-api.com/v6/latest/CNY");
      if (json?.rates && typeof json.rates.USD === "number") {
        fxData = { date: String(json.time_last_update_utc || "").slice(5, 16) || "实时汇率", rates: json.rates };
        writeCached("fx.json", fxData);
        statusHint = "";
        loading = false;
        if (!unmounted) render();
        return;
      }
      throw new Error("bad fx");
    } catch {
      try {
        const json = await fetchWithTimeout("https://api.frankfurter.dev/v1/latest?base=USD&symbols=CNY,EUR,JPY,HKD,GBP,AUD,CAD,SGD,KRW");
        const r = json?.rates;
        if (r && typeof r.CNY === "number" && r.CNY > 0) {
          const cnyRates = { CNY: 1, USD: 1 / r.CNY };
          for (const [k, v] of Object.entries(r)) {
            if (k !== "CNY" && typeof v === "number") cnyRates[k] = v / r.CNY;
          }
          fxData = { date: String(json.date || "实时汇率"), rates: cnyRates };
          writeCached("fx.json", fxData);
          statusHint = "";
        } else {
          statusHint = "离线缓存";
        }
      } catch {
        statusHint = "离线缓存";
      }
    } finally {
      loading = false;
      if (!unmounted) render();
    }
  }

  async function fetchOil(force = false) {
    if (isPreview) return;
    if (!force) {
      const cached = await readCached("oil.json");
      if (cached?.data?.list?.length) {
        oilData = cached.data;
        if (Date.now() - (cached.ts || 0) < OIL_TTL) {
          render();
          return;
        }
      }
    }
    loading = true;
    render();
    try {
      const url = "https://datacenter-web.eastmoney.com/api/data/v1/get?reportName=RPTA_WEB_YJ_JH&columns=ALL&sortColumns=DIM_DATE&sortTypes=-1&pageNumber=1&pageSize=35&source=WEB";
      const json = await fetchWithTimeout(url);
      const rows = json?.result?.data;
      if (Array.isArray(rows) && rows.length) {
        const seen = new Set();
        const list = [];
        for (const row of rows) {
          const city = String(row.CITYNAME || "").trim();
          if (!city || seen.has(city)) continue;
          seen.add(city);
          list.push({
            city,
            v92: Number(row.V92),
            v95: Number(row.V95),
            v89: Number(row.V89),
            v0: Number(row.V0),
            d92: Number(row.ZDE92),
            d95: Number(row.ZDE95),
            d89: Number(row.ZDE89),
            d0: Number(row.ZDE0)
          });
        }
        if (list.length) {
          oilData = {
            date: String(rows[0].DIM_DATE || "").slice(0, 10) || "最新调价",
            list
          };
          writeCached("oil.json", oilData);
          statusHint = "";
        }
      }
    } catch {
      statusHint = "离线缓存";
    } finally {
      loading = false;
      if (!unmounted) render();
    }
  }

  function convertFx(amount, from, to) {
    const rates = fxData.rates || SAMPLE_FX.rates;
    const rf = from === "CNY" ? 1 : Number(rates[from]);
    const rt = to === "CNY" ? 1 : Number(rates[to]);
    if (!Number.isFinite(rf) || !Number.isFinite(rt) || rf <= 0) return 0;
    return (Number(amount) || 0) / rf * rt;
  }

  function getActiveStock() {
    if (!stocks.length) return SAMPLE_STOCKS[0];
    const idx = cfg.activeIdx % stocks.length;
    return stocks[idx] || stocks[0];
  }

  function getActiveOil() {
    return oilData.list.find(x => x.city === cfg.province) || oilData.list[0] || SAMPLE_OIL.list[0];
  }

  function renderRangeBar(s) {
    const lo = Number(s.low);
    const hi = Number(s.high);
    const pr = Number(s.price);
    let pos = 50;
    if (Number.isFinite(lo) && Number.isFinite(hi) && hi > lo && Number.isFinite(pr)) {
      pos = Math.max(4, Math.min(96, ((pr - lo) / (hi - lo)) * 100));
    }
    const cls = trendClass(s.pct);
    return `
      <div class="fin-range">
        <div class="fin-range-bar">
          <div class="fin-range-fill ${cls}" style="width:${pos.toFixed(1)}%"></div>
          <span class="fin-range-dot ${cls}" style="left:${pos.toFixed(1)}%"></span>
        </div>
        <div class="fin-range-lbl"><span>低 ${fmtNum(s.low)}</span><span>高 ${fmtNum(s.high)}</span></div>
      </div>`;
  }

  function render() {
    const sz = ctx.instance.size || "Medium";
    el.dataset.size = sz;
    if (ctx.fxOnly) {
      const options = code => CURRENCIES.map(c =>
        `<option value="${c.code}"${code === c.code ? " selected" : ""}>${c.code}</option>`).join("");
      root.innerHTML = `<div class="tb-fx">
        <select aria-label="原币种" data-fx-base>${options(cfg.fxBase)}</select>
        <input aria-label="金额" type="text" inputmode="decimal" autocomplete="off" data-fx-amt value="${esc(cfg.fxAmount)}">
        <select aria-label="目标币种" data-fx-target>${options(cfg.fxTarget)}</select>
        <output></output>
        <button class="fin-chip-btn" type="button" data-act="swap-fx">互换</button>
        <small>${esc(fxData.date)}</small></div>`;
      const amount = root.querySelector("[data-fx-amt]");
      const update = () => {
        const raw = amount.value.trim();
        const value = /^(?:\d+\.?\d*|\.\d+)$/.test(raw) ? Number(raw) : NaN;
        root.querySelector("output").textContent = Number.isFinite(value) && value >= 0
          ? fmtNum(convertFx(value, cfg.fxBase, cfg.fxTarget), 4) : "—";
      };
      amount.addEventListener("input", update);
      update();
      return;
    }
    const activeStock = getActiveStock();
    const activeOil = getActiveOil();
    const modeIcon = cfg.tab === "fx" ? ICON_FX : cfg.tab === "oil" ? ICON_OIL : ICON_STOCK;

    if (sz === "Slim") {
      let mainTitle = "";
      let mainVal = "";
      let pillTxt = "";
      let pillCls = "flat";
      if (cfg.tab === "stock") {
        mainTitle = activeStock.name;
        mainVal = fmtNum(activeStock.price);
        pillTxt = fmtSigned(activeStock.pct, "%");
        pillCls = trendClass(activeStock.pct);
      } else if (cfg.tab === "fx") {
        const rate = convertFx(100, cfg.fxBase, cfg.fxTarget);
        mainTitle = `${cfg.fxBase}/${cfg.fxTarget}`;
        mainVal = fmtNum(rate);
        pillTxt = `100${cfg.fxBase}`;
        pillCls = "accent";
      } else {
        mainTitle = `${activeOil.city} 92#`;
        mainVal = `¥${fmtNum(activeOil.v92)}`;
        pillTxt = fmtSigned(activeOil.d92);
        pillCls = trendClass(activeOil.d92);
      }
      root.innerHTML = `
        <div class="fin-slim">
          <button type="button" class="fin-slim-badge" data-act="cycle-tab" title="点击切换 A股 / 汇率 / 油价">${modeIcon}</button>
          <div class="fin-slim-mid" data-act="cycle-item" title="点击切换自选项目">
            <div class="fin-slim-name">${esc(mainTitle)}</div>
            <div class="fin-slim-val">${esc(mainVal)}</div>
          </div>
          <span class="fin-pill ${pillCls}">${esc(pillTxt)}</span>
        </div>`;
      return;
    }

    if (sz === "Small") {
      const modeName = cfg.tab === "fx" ? "汇率" : cfg.tab === "oil" ? `${activeOil.city}油价` : "A股";
      let bodyHtml = "";
      if (cfg.tab === "stock") {
        const cls = trendClass(activeStock.pct);
        bodyHtml = `
          <div class="fin-sm-main" data-act="cycle-item" title="点击切换下一只自选股">
            <div class="fin-sm-sym">${esc(activeStock.name)} <span>${esc(activeStock.code)}</span></div>
            <div class="fin-sm-price ${cls}">${fmtNum(activeStock.price)}</div>
            <div class="fin-sm-chg">
              <span class="fin-pill ${cls}">${fmtSigned(activeStock.pct, "%")}</span>
              <span class="fin-sm-sub">${fmtSigned(activeStock.chg)}</span>
            </div>
            <div class="fin-sm-hl"><span>开 ${fmtNum(activeStock.open)}</span><span>高 ${fmtNum(activeStock.high)}</span></div>
          </div>`;
      } else if (cfg.tab === "fx") {
        const out = convertFx(cfg.fxAmount, cfg.fxBase, cfg.fxTarget);
        const usdCny = convertFx(100, "USD", "CNY");
        const eurCny = convertFx(100, "EUR", "CNY");
        bodyHtml = `
          <div class="fin-sm-main">
            <div class="fin-sm-sym">${esc(cfg.fxAmount)} ${esc(cfg.fxBase)} → ${esc(cfg.fxTarget)}</div>
            <div class="fin-sm-price accent">${fmtNum(out)}</div>
            <div class="fin-sm-fxlist">
              <div class="fin-sm-fxrow"><span>100 USD</span><b>¥${fmtNum(usdCny)}</b></div>
              <div class="fin-sm-fxrow"><span>100 EUR</span><b>¥${fmtNum(eurCny)}</b></div>
            </div>
          </div>`;
      } else {
        const grades = [
          { k: "92#", v: activeOil.v92, d: activeOil.d92 },
          { k: "95#", v: activeOil.v95, d: activeOil.d95 },
          { k: "89#", v: activeOil.v89, d: activeOil.d89 },
          { k: "0#", v: activeOil.v0, d: activeOil.d0 }
        ];
        bodyHtml = `
          <div class="fin-oil-grid sm">
            ${grades.map(g => `<div class="fin-oil-cell"><span>${g.k}</span><b>${fmtNum(g.v)}</b><em class="${trendClass(g.d)}">${fmtSigned(g.d)}</em></div>`).join("")}
          </div>`;
      }
      root.innerHTML = `
        <div class="fin-head">
          <button type="button" class="fin-mode-btn" data-act="cycle-tab" title="切换模式">${modeIcon}<span>${esc(modeName)}</span></button>
          <button type="button" class="fin-ico-btn${loading ? " is-spin" : ""}" data-act="refresh" title="刷新数据">${ICON_REFRESH}</button>
        </div>
        ${bodyHtml}`;
      return;
    }

    if (sz === "Medium") {
      let bodyHtml = "";
      if (cfg.tab === "stock") {
        const cls = trendClass(activeStock.pct);
        bodyHtml = `
          <div class="fin-med-grid">
            <div class="fin-med-left">
              <div class="fin-sym-line"><b>${esc(activeStock.name)}</b><span>${esc(activeStock.code)}</span></div>
              <div class="fin-big-price ${cls}">${fmtNum(activeStock.price)}</div>
              <div class="fin-chg-row"><span class="fin-pill ${cls}">${fmtSigned(activeStock.pct, "%")}</span><span class="fin-muted">${fmtSigned(activeStock.chg)}</span></div>
              ${renderRangeBar(activeStock)}
            </div>
            <div class="fin-med-right">
              ${stocks.slice(0, 4).map((s, idx) => `
                <button type="button" class="fin-row${idx === (cfg.activeIdx % stocks.length) ? " is-active" : ""}" data-pick-stock="${idx}">
                  <span class="fin-row-name">${esc(s.name)}</span>
                  <span class="fin-row-val">${fmtNum(s.price)}</span>
                  <span class="fin-row-pct ${trendClass(s.pct)}">${fmtSigned(s.pct, "%")}</span>
                </button>`).join("")}
            </div>
          </div>`;
      } else if (cfg.tab === "fx") {
        const out = convertFx(cfg.fxAmount, cfg.fxBase, cfg.fxTarget);
        const pairs = ["USD", "EUR", "HKD", "JPY"];
        bodyHtml = `
          <div class="fin-med-grid">
            <div class="fin-med-left">
              <div class="fin-fx-inrow">
                <input type="number" class="fin-in-num" data-fx-amt value="${esc(cfg.fxAmount)}" min="1" step="10" />
                <button type="button" class="fin-chip-btn" data-act="swap-fx" title="互换币种">${esc(cfg.fxBase)} ⇄ ${esc(cfg.fxTarget)}</button>
              </div>
              <div class="fin-big-price accent">${fmtNum(out)} <small>${esc(cfg.fxTarget)}</small></div>
              <div class="fin-muted">1 ${esc(cfg.fxBase)} = ${fmtNum(convertFx(1, cfg.fxBase, cfg.fxTarget), 4)} ${esc(cfg.fxTarget)}</div>
            </div>
            <div class="fin-med-right">
              ${pairs.map(code => `
                <button type="button" class="fin-row${cfg.fxBase === code ? " is-active" : ""}" data-pick-fx="${code}">
                  <span class="fin-row-name">100 ${code}</span>
                  <span class="fin-row-val">¥${fmtNum(convertFx(100, code, "CNY"))}</span>
                </button>`).join("")}
            </div>
          </div>`;
      } else {
        const grades = [
          { k: "92# 汽油", v: activeOil.v92, d: activeOil.d92 },
          { k: "95# 汽油", v: activeOil.v95, d: activeOil.d95 },
          { k: "89# 汽油", v: activeOil.v89, d: activeOil.d89 },
          { k: "0# 柴油", v: activeOil.v0, d: activeOil.d0 }
        ];
        bodyHtml = `
          <div class="fin-med-oil">
            <div class="fin-med-oil-top">
              <select class="fin-sel" data-oil-prov>
                ${oilData.list.map(o => `<option value="${esc(o.city)}"${o.city === activeOil.city ? " selected" : ""}>${esc(o.city)}</option>`).join("")}
              </select>
              <span class="fin-muted">${esc(oilData.date)}</span>
            </div>
            <div class="fin-oil-grid med">
              ${grades.map(g => `<div class="fin-oil-cell"><span>${g.k}</span><b>¥${fmtNum(g.v)}</b><em class="${trendClass(g.d)}">${fmtSigned(g.d)}</em></div>`).join("")}
            </div>
          </div>`;
      }

      root.innerHTML = `
        <div class="fin-head">
          <div class="fin-tabs">
            <button type="button" class="fin-tab${cfg.tab === "stock" ? " is-on" : ""}" data-tab="stock">A股</button>
            <button type="button" class="fin-tab${cfg.tab === "fx" ? " is-on" : ""}" data-tab="fx">汇率</button>
            <button type="button" class="fin-tab${cfg.tab === "oil" ? " is-on" : ""}" data-tab="oil">油价</button>
          </div>
          <div class="fin-head-r">
            ${statusHint ? `<span class="fin-hint">${esc(statusHint)}</span>` : ""}
            <button type="button" class="fin-ico-btn${loading ? " is-spin" : ""}" data-act="refresh" title="刷新数据">${ICON_REFRESH}</button>
          </div>
        </div>
        ${bodyHtml}`;
      return;
    }

    // Large (312x312)
    let largeBody = "";
    if (cfg.tab === "stock") {
      const cls = trendClass(activeStock.pct);
      largeBody = `
        <div class="fin-lg-hero">
          <div class="fin-lg-hero-l">
            <div class="fin-sym-line"><b>${esc(activeStock.name)}</b><span>${esc(activeStock.code)}</span></div>
            <div class="fin-big-price lg ${cls}">${fmtNum(activeStock.price)}</div>
          </div>
          <div class="fin-lg-hero-r">
            <span class="fin-pill ${cls}">${fmtSigned(activeStock.pct, "%")}</span>
            <span class="fin-muted">涨跌 ${fmtSigned(activeStock.chg)}</span>
            <span class="fin-muted">今开 ${fmtNum(activeStock.open)} · 昨收 ${fmtNum(activeStock.prev)}</span>
          </div>
        </div>
        ${renderRangeBar(activeStock)}
        <div class="fin-lg-list">
          ${stocks.map((s, idx) => `
            <div class="fin-lg-row${idx === (cfg.activeIdx % stocks.length) ? " is-active" : ""}" data-pick-stock="${idx}">
              <div class="fin-lg-rn"><b>${esc(s.name)}</b><span>${esc(s.code)}</span></div>
              <span class="fin-lg-rp">${fmtNum(s.price)}</span>
              <span class="fin-pill sm ${trendClass(s.pct)}">${fmtSigned(s.pct, "%")}</span>
              ${stocks.length > 1 ? `<button type="button" class="fin-del-btn" data-del-stock="${esc(s.secid)}" title="移除自选">${ICON_X}</button>` : ""}
            </div>`).join("")}
        </div>
        <div class="fin-add-bar">
          <input type="text" class="fin-in-txt" data-add-stock placeholder="添加代码 如 600519 / 300750" maxlength="10" />
          <button type="button" class="fin-add-btn" data-act="add-stock" title="加入自选">${ICON_PLUS}</button>
        </div>`;
    } else if (cfg.tab === "fx") {
      const out = convertFx(cfg.fxAmount, cfg.fxBase, cfg.fxTarget);
      const board = ["USD", "EUR", "HKD", "JPY", "GBP", "AUD"];
      largeBody = `
        <div class="fin-fx-card">
          <div class="fin-fx-ctrl">
            <input type="number" class="fin-in-num lg" data-fx-amt value="${esc(cfg.fxAmount)}" min="1" step="10" />
            <select class="fin-sel" data-fx-base>
              ${CURRENCIES.map(c => `<option value="${c.code}"${c.code === cfg.fxBase ? " selected" : ""}>${c.code} ${c.name}</option>`).join("")}
            </select>
            <button type="button" class="fin-ico-btn" data-act="swap-fx" title="互换">${ICON_SWAP}</button>
            <select class="fin-sel" data-fx-target>
              ${CURRENCIES.map(c => `<option value="${c.code}"${c.code === cfg.fxTarget ? " selected" : ""}>${c.code} ${c.name}</option>`).join("")}
            </select>
          </div>
          <div class="fin-fx-res">
            <span class="fin-big-price lg accent">${fmtNum(out)}</span>
            <span class="fin-muted">${esc(cfg.fxTarget)} · ${esc(fxData.date)}</span>
          </div>
        </div>
        <div class="fin-fx-grid">
          ${board.map(code => {
            const meta = CURRENCIES.find(c => c.code === code) || { code, name: code };
            return `
              <button type="button" class="fin-fx-tile${cfg.fxBase === code ? " is-active" : ""}" data-pick-fx="${code}">
                <span>100 ${code} · ${meta.name}</span>
                <b>¥${fmtNum(convertFx(100, code, "CNY"))}</b>
              </button>`;
          }).join("")}
        </div>`;
    } else {
      const grades = [
        { k: "92# 汽油", sub: "常用标号", v: activeOil.v92, d: activeOil.d92 },
        { k: "95# 汽油", sub: "高压缩比", v: activeOil.v95, d: activeOil.d95 },
        { k: "89# 汽油", sub: "经济标号", v: activeOil.v89, d: activeOil.d89 },
        { k: "0# 柴油", sub: "车用柴油", v: activeOil.v0, d: activeOil.d0 }
      ];
      largeBody = `
        <div class="fin-med-oil-top lg">
          <select class="fin-sel" data-oil-prov>
            ${oilData.list.map(o => `<option value="${esc(o.city)}"${o.city === activeOil.city ? " selected" : ""}>${esc(o.city)}省/市</option>`).join("")}
          </select>
          <span class="fin-muted">调价日 ${esc(oilData.date)}</span>
        </div>
        <div class="fin-oil-grid lg">
          ${grades.map(g => `
            <div class="fin-oil-cell lg">
              <div class="fin-oil-top"><span>${g.k}</span><em class="${trendClass(g.d)}">${fmtSigned(g.d)}</em></div>
              <b>¥${fmtNum(g.v)}<small>/升</small></b>
              <div class="fin-muted">${g.sub}</div>
            </div>`).join("")}
        </div>`;
    }

    root.innerHTML = `
      <div class="fin-head">
        <div class="fin-tabs">
          <button type="button" class="fin-tab${cfg.tab === "stock" ? " is-on" : ""}" data-tab="stock">A股自选</button>
          <button type="button" class="fin-tab${cfg.tab === "fx" ? " is-on" : ""}" data-tab="fx">汇率换算</button>
          <button type="button" class="fin-tab${cfg.tab === "oil" ? " is-on" : ""}" data-tab="oil">今日油价</button>
        </div>
        <div class="fin-head-r">
          ${statusHint ? `<span class="fin-hint">${esc(statusHint)}</span>` : ""}
          <button type="button" class="fin-ico-btn${loading ? " is-spin" : ""}" data-act="refresh" title="立即刷新">${ICON_REFRESH}</button>
        </div>
      </div>
      <div class="fin-body">${largeBody}</div>`;
  }

  function refreshActive(force = false) {
    if (cfg.tab === "stock") fetchStocks(force);
    else if (cfg.tab === "fx") fetchFx(force);
    else fetchOil(force);
  }

  function addStockFromInput() {
    const input = root.querySelector("input[data-add-stock]");
    if (!input) return;
    const secid = parseStockCodeInput(input.value);
    if (!secid) {
      statusHint = "代码格式 6 位数字";
      render();
      return;
    }
    if (!cfg.secids.includes(secid)) {
      cfg.secids.push(secid);
      if (cfg.secids.length > 8) cfg.secids = cfg.secids.slice(-8);
      cfg.activeIdx = cfg.secids.length - 1;
      persist();
    }
    input.value = "";
    fetchStocks(true);
  }

  root.addEventListener("click", e => {
    if (ctx.isEditing?.()) return;
    if (e.target.closest("input, select")) {
      e.stopPropagation();
      return;
    }
    const tabBtn = e.target.closest("[data-tab]");
    if (tabBtn) {
      e.stopPropagation();
      cfg.tab = tabBtn.dataset.tab;
      persist();
      render();
      refreshActive(false);
      return;
    }
    const delBtn = e.target.closest("[data-del-stock]");
    if (delBtn) {
      e.stopPropagation();
      const target = delBtn.dataset.delStock;
      cfg.secids = cfg.secids.filter(x => x !== target);
      stocks = stocks.filter(x => x.secid !== target);
      if (!cfg.secids.length) cfg.secids = DEFAULT_SECIDS.slice(0, 1);
      cfg.activeIdx = 0;
      persist();
      render();
      return;
    }
    const pickStock = e.target.closest("[data-pick-stock]");
    if (pickStock) {
      e.stopPropagation();
      cfg.activeIdx = Number(pickStock.dataset.pickStock) || 0;
      persist();
      render();
      return;
    }
    const pickFx = e.target.closest("[data-pick-fx]");
    if (pickFx) {
      e.stopPropagation();
      cfg.fxBase = pickFx.dataset.pickFx;
      cfg.fxTarget = "CNY";
      persist();
      render();
      return;
    }
    const actEl = e.target.closest("[data-act]");
    if (!actEl) return;
    e.stopPropagation();
    const act = actEl.dataset.act;
    if (act === "cycle-tab") {
      const order = ["stock", "fx", "oil"];
      cfg.tab = order[(order.indexOf(cfg.tab) + 1) % order.length];
      persist();
      render();
      refreshActive(false);
    } else if (act === "cycle-item") {
      if (cfg.tab === "stock" && stocks.length > 1) {
        cfg.activeIdx = (cfg.activeIdx + 1) % stocks.length;
        persist();
        render();
      } else if (cfg.tab === "fx") {
        const tmp = cfg.fxBase;
        cfg.fxBase = cfg.fxTarget;
        cfg.fxTarget = tmp;
        persist();
        render();
      } else if (cfg.tab === "oil" && oilData.list.length > 1) {
        const idx = oilData.list.findIndex(x => x.city === cfg.province);
        cfg.province = oilData.list[(idx + 1) % oilData.list.length].city;
        persist();
        render();
      }
    } else if (act === "refresh") {
      refreshActive(true);
    } else if (act === "swap-fx") {
      const tmp = cfg.fxBase;
      cfg.fxBase = cfg.fxTarget;
      cfg.fxTarget = tmp;
      persist();
      render();
    } else if (act === "add-stock") {
      addStockFromInput();
    }
  });

  root.addEventListener("change", e => {
    if (ctx.isEditing?.()) return;
    if (e.target.matches("[data-oil-prov]")) {
      cfg.province = e.target.value;
      persist();
      render();
    } else if (e.target.matches("[data-fx-base]")) {
      cfg.fxBase = e.target.value;
      persist();
      render();
    } else if (e.target.matches("[data-fx-target]")) {
      cfg.fxTarget = e.target.value;
      persist();
      render();
    } else if (e.target.matches("[data-fx-amt]")) {
      const v = Number(e.target.value);
      if (Number.isFinite(v) && v > 0) {
        cfg.fxAmount = v;
        persist();
        if (!ctx.fxOnly) render();
      }
    }
  });

  root.addEventListener("keydown", e => {
    if (ctx.isEditing?.()) return;
    if (e.target.matches("[data-add-stock]")) {
      e.stopPropagation();
      if (e.key === "Enter") addStockFromInput();
    }
  });

  render();
  if (!isPreview) {
    refreshActive(false);
  }

  const cancelRefresh = isPreview ? null : ctx.setVisibleInterval(() => {
    if (document.body.classList.contains("paused")) return;
    refreshActive(false);
  }, STOCK_TTL);

  return {
    onResize() {
      render();
    },
    unmount() {
      unmounted = true;
      cancelRefresh?.();
      for (const ctrl of inflight) {
        try { ctrl.abort(); } catch {}
      }
      inflight.clear();
      el.classList.remove("w-fin");
      root.remove();
    }
  };
}
