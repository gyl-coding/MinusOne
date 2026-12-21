// 今日热榜插件：微博/知乎/B站/IT之家热榜 + 60秒简报 + 历史上的今天（HTTPS + >=20min 缓存 + 隐藏态停网）
const HOT_TTL = 20 * 60 * 1000;
const DAILY_TTL = 6 * 60 * 60 * 1000;

const TABS = [
  { key: "weibo", label: "微博", short: "微博", ttl: HOT_TTL },
  { key: "zhihu", label: "知乎", short: "知乎", ttl: HOT_TTL },
  { key: "bilibili", label: "B站", short: "B站", ttl: HOT_TTL },
  { key: "ithome", label: "IT之家", short: "科技", ttl: HOT_TTL },
  { key: "60s", label: "60秒", short: "60秒", ttl: DAILY_TTL },
  { key: "history", label: "历史今天", short: "历史", ttl: DAILY_TTL }
];

const FALLBACK_FEEDS = {
  weibo: [
    { title: "今日热点正在同步，点击刷新获取实时榜单", meta: "热", url: "" },
    { title: "AI 端侧轻量化模型成为桌面效率工具新趋势", meta: "热", url: "" },
    { title: "冬季健康作息与科学补水指南", meta: "新", url: "" }
  ],
  zhihu: [
    { title: "有哪些提升 Windows 桌面专注力的小技巧？", meta: "热议", url: "" },
    { title: "轻量原生架构为什么越来越受桌面软件欢迎？", meta: "推荐", url: "" }
  ],
  bilibili: [
    { title: "极简桌面搭建：把高频工具放进右侧负一屏", meta: "热门", url: "" },
    { title: "一分钟看懂本周科技圈高能新动态", meta: "热门", url: "" }
  ],
  ithome: [
    { title: "桌面端性能与低内存优化实战盘点", meta: "科技", url: "" },
    { title: "开源生态持续活跃，跨平台框架迎来新版本", meta: "资讯", url: "" }
  ],
  "60s": [
    { title: "每天 60 秒读懂世界：保持专注，轻装前行", meta: "简报", url: "" },
    { title: "早起一杯温水，合理规划今日三件核心要事", meta: "贴士", url: "" }
  ],
  history: [
    { title: "历史上的今天：人类探索科技与文明的重要里程碑", meta: "历史", url: "" },
    { title: "点击右上角刷新按钮同步今日历史大事件", meta: "百科", url: "" }
  ]
};

const ICON_FLAME = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2c.5 4.2-3 6.2-3 10a5 5 0 0 0 10 0c0-3.2-2-5.6-3.8-7.4-.2 1.8-1 3-2.2 3.4C13.6 5.8 13 3.6 12 2Z"/></svg>';
const ICON_REFRESH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';
const ICON_NEXT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>';

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function stripTags(html) {
  return String(html || "").replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
}

function fmtHot(v) {
  if (v == null || v === "") return "";
  const s = String(v).trim();
  const n = Number(s);
  if (Number.isFinite(n) && n >= 10000) return `${(n / 10000).toFixed(1)}w`;
  return s.slice(0, 8);
}

function fmtHm(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

export function mount(el, ctx) {
  el.classList.add("w-feed");
  el.dataset.size = ctx.instance.size;

  const isPreview = Boolean(el.closest(".lib-prev-stage")) || String(ctx.instance?.id || "").startsWith("prev");
  const saved = ctx.getPluginConfig() || {};
  const cfg = {
    tab: TABS.some(t => t.key === saved.tab) ? saved.tab : "weibo"
  };

  const cacheMap = new Map();
  let slimIdx = 0;
  let loading = false;
  let toastText = "";
  let toastTimer = null;
  let unmounted = false;
  const inflight = new Set();

  const root = document.createElement("div");
  root.className = "feed-wrap";
  el.prepend(root);

  function persist() {
    ctx.savePluginConfig({ tab: cfg.tab });
  }

  function flashToast(msg) {
    toastText = msg;
    render();
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastText = "";
      if (!unmounted) render();
    }, 1600);
  }

  async function fetchJson(url) {
    const ctrl = new AbortController();
    inflight.add(ctrl);
    const tid = setTimeout(() => ctrl.abort(), 7000);
    try {
      const resp = await fetch(url, { signal: ctrl.signal });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      return await resp.json();
    } finally {
      clearTimeout(tid);
      inflight.delete(ctrl);
    }
  }

  function currentList() {
    const entry = cacheMap.get(cfg.tab);
    if (entry?.items?.length) return entry.items;
    return FALLBACK_FEEDS[cfg.tab] || FALLBACK_FEEDS.weibo;
  }

  async function loadTab(tabKey, force = false) {
    if (isPreview) return;
    const meta = TABS.find(t => t.key === tabKey) || TABS[0];
    const cacheKey = `feed_${tabKey}.json`;

    if (!force) {
      const mem = cacheMap.get(tabKey);
      if (mem && Date.now() - mem.ts < meta.ttl) {
        render();
        return;
      }
      try {
        const raw = await ctx.readCache(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.items?.length) {
            cacheMap.set(tabKey, parsed);
            if (Date.now() - (parsed.ts || 0) < meta.ttl) {
              if (!unmounted) render();
              return;
            }
          }
        }
      } catch {}
    }

    loading = true;
    render();
    try {
      let items = [];
      if (tabKey === "60s") {
        const json = await fetchJson("https://60s.viki.moe/v2/60s");
        const arr = json?.data?.news;
        if (Array.isArray(arr) && arr.length) {
          items = arr.slice(0, 12).map((line, i) => ({
            title: String(line).replace(/^\d+[、.\s]+/, "").trim(),
            meta: `${i + 1}`,
            url: ""
          }));
        }
      } else if (tabKey === "history") {
        try {
          const json = await fetchJson("https://60s.viki.moe/v2/today_in_history");
          const arr = json?.data?.items;
          if (Array.isArray(arr) && arr.length) {
            items = arr.slice(0, 12).map(it => ({
              title: String(it.title || "").trim(),
              meta: String(it.year || ""),
              url: /^https:\/\//i.test(it.link || "") ? it.link : ""
            })).filter(x => x.title);
          }
        } catch {
          const now = new Date();
          const mm = String(now.getMonth() + 1).padStart(2, "0");
          const dd = String(now.getDate()).padStart(2, "0");
          const json = await fetchJson(`https://baike.baidu.com/cms/home/eventsOnHistory/${mm}.json`);
          const arr = json?.[mm]?.[`${mm}${dd}`];
          if (Array.isArray(arr) && arr.length) {
            items = arr.slice(0, 12).map(it => ({
              title: stripTags(it.title),
              meta: String(it.year || ""),
              url: /^https:\/\//i.test(it.link || "") ? it.link : ""
            })).filter(x => x.title);
          }
        }
      } else {
        const json = await fetchJson(`https://uapis.cn/api/v1/misc/hotboard?type=${encodeURIComponent(tabKey)}`);
        const arr = json?.list;
        if (Array.isArray(arr) && arr.length) {
          items = arr.slice(0, 12).map(it => ({
            title: String(it.title || "").trim(),
            meta: fmtHot(it.hot_value || it.hot || ""),
            url: /^https:\/\//i.test(it.url || "") ? it.url : ""
          })).filter(x => x.title);
        }
      }

      if (items.length) {
        const entry = { ts: Date.now(), items };
        cacheMap.set(tabKey, entry);
        try { ctx.writeCache(cacheKey, JSON.stringify(entry)); } catch {}
      }
    } catch {
      // Keep cache or fallback silently
    } finally {
      loading = false;
      if (!unmounted) render();
    }
  }

  function render() {
    const sz = ctx.instance.size || "Large";
    el.dataset.size = sz;
    const list = currentList();
    const tabMeta = TABS.find(t => t.key === cfg.tab) || TABS[0];
    const updatedTs = cacheMap.get(cfg.tab)?.ts || 0;

    if (sz === "Slim") {
      const idx = list.length ? (slimIdx % Math.min(5, list.length)) : 0;
      const top = list[idx] || { title: "今日热榜", url: "" };
      root.innerHTML = `
        <div class="feed-slim">
          <button type="button" class="feed-slim-badge" data-act="cycle-tab" title="点击切换榜单">${ICON_FLAME}<span>${esc(tabMeta.short)}</span></button>
          <div class="feed-slim-txt" data-open-idx="${idx}" title="${esc(top.title)}">${esc(top.title)}</div>
          <button type="button" class="feed-ico-btn" data-act="next-slim" title="下一条">${ICON_NEXT}</button>
        </div>`;
      return;
    }

    if (sz === "Small") {
      root.innerHTML = `
        <div class="feed-head">
          <button type="button" class="feed-tab-cycle" data-act="cycle-tab" title="点击切换热榜频道">${ICON_FLAME}<span>${esc(tabMeta.label)}</span></button>
          <button type="button" class="feed-ico-btn${loading ? " is-spin" : ""}" data-act="refresh" title="刷新">${ICON_REFRESH}</button>
        </div>
        <div class="feed-list sm">
          ${list.slice(0, 3).map((item, i) => `
            <button type="button" class="feed-row" data-open-idx="${i}" title="${esc(item.title)}">
              <span class="feed-rank r${i + 1}">${i + 1}</span>
              <span class="feed-title">${esc(item.title)}</span>
            </button>`).join("")}
        </div>`;
      return;
    }

    if (sz === "Medium") {
      const medTabs = TABS.filter(t => ["weibo", "zhihu", "bilibili", "ithome", "history"].includes(t.key));
      root.innerHTML = `
        <div class="feed-head">
          <div class="feed-tabs">
            ${medTabs.map(t => `<button type="button" class="feed-tab${t.key === cfg.tab ? " is-on" : ""}" data-tab="${t.key}">${esc(t.short)}</button>`).join("")}
          </div>
          <div class="feed-head-r">
            ${toastText ? `<span class="feed-time">${esc(toastText)}</span>` : (updatedTs ? `<span class="feed-time">${esc(fmtHm(updatedTs))}</span>` : "")}
            <button type="button" class="feed-ico-btn${loading ? " is-spin" : ""}" data-act="refresh" title="刷新">${ICON_REFRESH}</button>
          </div>
        </div>
        <div class="feed-list med">
          ${list.slice(0, 4).map((item, i) => `
            <button type="button" class="feed-row" data-open-idx="${i}" title="${esc(item.title)}">
              <span class="feed-rank r${i + 1}">${i + 1}</span>
              <span class="feed-title">${esc(item.title)}</span>
              ${item.meta ? `<span class="feed-meta">${esc(item.meta)}</span>` : ""}
            </button>`).join("")}
        </div>`;
      return;
    }

    // Large (312x312)
    root.innerHTML = `
      <div class="feed-head lg">
        <div class="feed-tabs">
          ${TABS.map(t => `<button type="button" class="feed-tab${t.key === cfg.tab ? " is-on" : ""}" data-tab="${t.key}">${esc(t.short)}</button>`).join("")}
        </div>
        <div class="feed-head-r">
          ${toastText ? `<span class="feed-time">${esc(toastText)}</span>` : ""}
          <button type="button" class="feed-ico-btn${loading ? " is-spin" : ""}" data-act="refresh" title="刷新榜单">${ICON_REFRESH}</button>
        </div>
      </div>
      <div class="feed-list lg">
        ${list.slice(0, 9).map((item, i) => `
          <button type="button" class="feed-row" data-open-idx="${i}" title="${esc(item.title)}">
            <span class="feed-rank r${i + 1}">${i + 1}</span>
            <span class="feed-title">${esc(item.title)}</span>
            ${item.meta ? `<span class="feed-meta">${esc(item.meta)}</span>` : ""}
          </button>`).join("")}
      </div>`;
  }

  root.addEventListener("click", e => {
    if (ctx.isEditing?.()) return;
    const tabBtn = e.target.closest("[data-tab]");
    if (tabBtn) {
      e.stopPropagation();
      cfg.tab = tabBtn.dataset.tab;
      slimIdx = 0;
      persist();
      render();
      loadTab(cfg.tab, false);
      return;
    }
    const openEl = e.target.closest("[data-open-idx]");
    if (openEl) {
      e.stopPropagation();
      const idx = Number(openEl.dataset.openIdx) || 0;
      const item = currentList()[idx];
      if (!item) return;
      if (item.url && /^https:\/\//i.test(item.url)) {
        ctx.launch?.(item.url);
      } else {
        ctx.copyText?.(item.title);
        flashToast("已复制");
      }
      return;
    }
    const actEl = e.target.closest("[data-act]");
    if (!actEl) return;
    e.stopPropagation();
    const act = actEl.dataset.act;
    if (act === "cycle-tab") {
      const idx = TABS.findIndex(t => t.key === cfg.tab);
      cfg.tab = TABS[(idx + 1) % TABS.length].key;
      slimIdx = 0;
      persist();
      render();
      loadTab(cfg.tab, false);
    } else if (act === "next-slim") {
      slimIdx = (slimIdx + 1) % Math.max(1, Math.min(5, currentList().length));
      render();
    } else if (act === "refresh") {
      loadTab(cfg.tab, true);
    }
  });

  render();
  if (!isPreview) {
    loadTab(cfg.tab, false);
  }

  const timer = isPreview ? null : setInterval(() => {
    if (document.body.classList.contains("paused")) return;
    loadTab(cfg.tab, false);
  }, HOT_TTL);

  return {
    onResize() {
      render();
    },
    unmount() {
      unmounted = true;
      if (timer) clearInterval(timer);
      if (toastTimer) clearTimeout(toastTimer);
      for (const ctrl of inflight) {
        try { ctrl.abort(); } catch {}
      }
      inflight.clear();
      el.classList.remove("w-feed");
      root.remove();
    }
  };
}
