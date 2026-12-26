// 今日热榜插件：微博/知乎/B站/IT之家热榜 + 百度热搜 + 历史上的今天（HTTPS + >=20min 缓存 + 隐藏态停网）
const HOT_TTL = 20 * 60 * 1000;
const DAILY_TTL = 6 * 60 * 60 * 1000;

const TABS = [
  { key: "weibo", label: "微博", short: "微博", ttl: HOT_TTL },
  { key: "zhihu", label: "知乎", short: "知乎", ttl: HOT_TTL },
  { key: "bilibili", label: "B站", short: "B站", ttl: HOT_TTL },
  { key: "ithome", label: "IT之家", short: "IT之家", ttl: HOT_TTL },
  { key: "baidu", label: "百度热搜", short: "百度热搜", ttl: HOT_TTL },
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
  baidu: [
    { title: "百度热搜", meta: "", url: "https://top.baidu.com/board?tab=realtime" }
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

function formatRefreshTime(ts, lang) {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  const day = d.getDate();
  const hour = String(d.getHours()).padStart(2, "0");
  if (lang === "zh-TW" || lang === "ja") return `${day}日${hour}時`;
  if (lang === "ko") return `${day}일${hour}시`;
  if (!lang || lang.startsWith("zh")) return `${day}日${hour}时`;
  return `${day} · ${hour}:00`;
}

export function mount(el, ctx) {
  el.classList.add("w-feed");
  el.dataset.size = ctx.instance.size;

  const isPreview = Boolean(el.closest(".lib-prev-stage")) || String(ctx.instance?.id || "").startsWith("prev");
  const saved = ctx.getPluginConfig() || {};
  const normalizeTab = key => key === "60s" ? "baidu" : TABS.some(t => t.key === key) ? key : "weibo";
  const cfg = { tab: normalizeTab(saved.tab) };
  if (!isPreview && saved.tab === "60s") ctx.savePluginConfig({ tab: cfg.tab });

  const cacheMap = new Map();
  let slimIdx = 0;
  const loadingTabs = new Set();
  const failedTabs = new Set();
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
    if (!isPreview) {
      return [{ title: failedTabs.has(cfg.tab) ? "榜单加载失败，点击重试" : "加载中…", retry: true }];
    }
    return FALLBACK_FEEDS[cfg.tab] || FALLBACK_FEEDS.weibo;
  }

  async function loadTab(tabKey, force = false) {
    if (isPreview || unmounted || loadingTabs.has(tabKey)) return;
    const meta = TABS.find(t => t.key === tabKey) || TABS[0];
    const cacheKey = `feed_${tabKey}.json`;

    const official = tabKey === "baidu" || tabKey === "ithome" || tabKey === "zhihu";
    const version = official ? 4 : 3;
    const fresh = entry => entry?.version === version && Date.now() - entry.ts < meta.ttl;
    if (!force && fresh(cacheMap.get(tabKey))) {
      render();
      return;
    }
    loadingTabs.add(tabKey);
    failedTabs.delete(tabKey);
    if (!force) {
      try {
        const raw = await ctx.readCache(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed?.items) && parsed.items.length) {
            cacheMap.set(tabKey, parsed);
            if (fresh(parsed)) {
              loadingTabs.delete(tabKey);
              if (!unmounted) render();
              return;
            }
          }
        }
      } catch {}
    }

    if (unmounted) return;
    render();
    try {
      let items = [];
      if (tabKey === "history") {
        try {
          const json = await fetchJson("https://60s.b23.run/v2/today_in_history");
          const arr = json?.data?.items;
          if (Array.isArray(arr) && arr.length) {
            items = arr.map(it => ({
              title: String(it.title || "").trim(),
              meta: String(it.year || ""),
              url: /^https:\/\//i.test(it.link || "") ? it.link : ""
            })).filter(x => x.title);
          }
        } catch {}
        if (!items.length && !unmounted) {
          const now = new Date();
          const mm = String(now.getMonth() + 1).padStart(2, "0");
          const dd = String(now.getDate()).padStart(2, "0");
          const json = await fetchJson(`https://baike.baidu.com/cms/home/eventsOnHistory/${mm}.json`);
          const arr = json?.[mm]?.[`${mm}${dd}`];
          if (Array.isArray(arr) && arr.length) {
            items = arr.map(it => ({
              title: stripTags(it.title),
              meta: String(it.year || ""),
              url: /^https:\/\//i.test(it.link || "") ? it.link : ""
            })).filter(x => x.title);
          }
        }
      } else {
        // 微博沿用原有顺序，知乎在两个聚合接口之前优先请求官方榜单。
        const sources = [async () => (await fetchJson(`https://uapis.cn/api/v1/misc/hotboard?type=${encodeURIComponent(tabKey)}`))?.list];
        if (tabKey === "weibo" || tabKey === "zhihu") {
          sources.unshift(async () => (await fetchJson(`https://60s.b23.run/v2/${tabKey}`))?.data);
        }
        if (official && ctx.getOfficialHotboard) {
          sources.unshift(() => ctx.getOfficialHotboard(tabKey));
        }
        for (const loadRows of sources) {
          if (unmounted) return;
          try {
            const rows = await loadRows();
            if (unmounted) return;
            if (!Array.isArray(rows)) continue;
            items = rows.map(it => {
              const title = String(it?.title || "").trim();
              const link = it?.url || it?.link || "";
              const url = /^https:\/\//i.test(link) ? link : tabKey === "baidu"
                ? `https://www.baidu.com/s?wd=${encodeURIComponent(title)}` : "";
              return { title, meta: it?.source || fmtHot(it?.hot_value || it?.hot_value_desc || it?.hot), url };
            }).filter(it => it.title);
            if (items.length) break;
          } catch {
            // 继续尝试备用源，全部失败时保留最近成功的缓存。
          }
        }
      }

      if (items.length) {
        const entry = { version, ts: Date.now(), items };
        cacheMap.set(tabKey, entry);
        try { ctx.writeCache(cacheKey, JSON.stringify(entry)); } catch {}
      }
    } catch {
      // 读取失败时保留已有缓存。
    } finally {
      loadingTabs.delete(tabKey);
      if (!cacheMap.has(tabKey)) failedTabs.add(tabKey);
      if (!unmounted) render();
    }
  }

  function bindList(list, size, previousCount, previousTop) {
    const box = root.querySelector(".feed-list");
    const batch = size === "Small" ? 3 : size === "Medium" ? 4 : 9;
    let count = 0;

    function appendRows(amount) {
      const start = count;
      count = Math.min(list.length, start + amount);
      box.insertAdjacentHTML("beforeend", list.slice(start, count).map((item, offset) => {
        const i = start + offset;
        return `
          <button type="button" class="feed-row" data-open-idx="${i}" title="${esc(itemTitle(item))}">
            <span class="feed-rank r${i + 1}">${i + 1}</span>
            <span class="feed-title">${esc(item.title)}</span>
            ${size !== "Small" && item.meta ? `<span class="feed-meta">${esc(item.meta)}</span>` : ""}
          </button>`;
      }).join(""));
    }

    appendRows(previousCount || batch);
    // 首批不足以滚动时继续补齐，避免无法触发下一页。
    function fillViewport() {
      while (count < list.length && box.clientHeight && box.scrollHeight <= box.clientHeight + 1) {
        appendRows(batch);
      }
    }
    fillViewport();
    box.scrollTop = previousTop;
    box.addEventListener("scroll", () => {
      if (count < list.length && box.scrollHeight - box.scrollTop - box.clientHeight <= 24) {
        appendRows(batch);
      }
    }, { passive: true });
    return fillViewport;
  }

  function itemTitle(item) {
    const source = cfg.tab === "ithome" && item.meta ? (ctx.t?.(item.meta) || item.meta) : "";
    return source ? `${source} · ${item.title}` : item.title;
  }

  let renderedTab;
  let fillList;
  const resizeObserver = new ResizeObserver(() => fillList?.());
  resizeObserver.observe(root);

  function render() {
    const previous = renderedTab === cfg.tab ? root.querySelector(".feed-list") : null;
    const previousTop = previous?.scrollTop || 0;
    const previousCount = previousTop ? previous.childElementCount : 0;
    renderedTab = cfg.tab;
    fillList = null;
    const sz = ctx.instance.size || "Large";
    el.dataset.size = sz;
    const loading = loadingTabs.has(cfg.tab);
    const list = currentList();
    const tabMeta = TABS.find(t => t.key === cfg.tab) || TABS[0];
    // 各频道独立读取最近一次成功更新的时间，离线或刷新失败时不改写。
    const updated = formatRefreshTime(cacheMap.get(cfg.tab)?.ts, ctx.getLanguage?.());
    const stamp = updated ? `<span class="feed-time" data-no-i18n>${updated}</span>` : "";
    const status = toastText ? `<span class="feed-time">${esc(toastText)}</span>` : stamp;

    if (sz === "Slim") {
      const idx = list.length ? (slimIdx % list.length) : 0;
      const top = list[idx] || { title: "今日热榜", url: "" };
      root.innerHTML = `
        <div class="feed-slim${stamp ? " has-time" : ""}" data-wheel-active="1">
          <button type="button" class="feed-slim-badge" data-act="cycle-tab" title="点击切换榜单">${ICON_FLAME}<span>${esc(tabMeta.short)}</span></button>
          ${stamp}
          <div class="feed-slim-txt" data-open-idx="${idx}" title="${esc(itemTitle(top))}">${esc(top.title)}</div>
          <button type="button" class="feed-ico-btn" data-act="next-slim" title="下一条">${ICON_NEXT}</button>
        </div>`;
      return;
    }

    if (sz === "Small") {
      root.innerHTML = `
        <div class="feed-head">
          <button type="button" class="feed-tab-cycle" data-act="cycle-tab" aria-label="点击切换热榜频道">${ICON_FLAME}<span>${esc(stamp ? tabMeta.short : tabMeta.label)}</span></button>
          <div class="feed-head-r">
            ${status}
            <button type="button" class="feed-ico-btn${loading ? " is-spin" : ""}" data-act="refresh" aria-label="刷新">${ICON_REFRESH}</button>
          </div>
        </div>
        <div class="feed-list sm"></div>`;
      fillList = bindList(list, sz, previousCount, previousTop);
      return;
    }

    if (sz === "Medium") {
      root.innerHTML = `
        <div class="feed-head">
          <div class="feed-tabs">
            ${TABS.map(t => `<button type="button" class="feed-tab${t.key === cfg.tab ? " is-on" : ""}" data-tab="${t.key}">${esc(t.short)}</button>`).join("")}
          </div>
          <div class="feed-head-r">
            ${status}
            <button type="button" class="feed-ico-btn${loading ? " is-spin" : ""}" data-act="refresh" aria-label="刷新">${ICON_REFRESH}</button>
          </div>
        </div>
        <div class="feed-list med"></div>`;
      fillList = bindList(list, sz, previousCount, previousTop);
      return;
    }

    // Large (312x312)
    root.innerHTML = `
      <div class="feed-head lg">
        <div class="feed-tabs">
          ${TABS.map(t => `<button type="button" class="feed-tab${t.key === cfg.tab ? " is-on" : ""}" data-tab="${t.key}">${esc(t.short)}</button>`).join("")}
        </div>
        <div class="feed-head-r">
          ${status}
          <button type="button" class="feed-ico-btn${loading ? " is-spin" : ""}" data-act="refresh" aria-label="刷新榜单">${ICON_REFRESH}</button>
        </div>
      </div>
      <div class="feed-list lg"></div>`;
    fillList = bindList(list, sz, previousCount, previousTop);
  }

  let lastWheel = -Infinity;
  root.addEventListener("wheel", e => {
    if (!e.target.closest(".feed-slim") || ctx.isEditing?.() || !e.deltaY || e.ctrlKey) return;
    const total = currentList().length;
    if (total < 2) return;
    e.preventDefault();
    if (e.timeStamp - lastWheel < 150) return;
    lastWheel = e.timeStamp;
    slimIdx = (slimIdx + Math.sign(e.deltaY) + total) % total;
    render();
  }, { passive: false });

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
      if (item.retry) {
        loadTab(cfg.tab, true);
      } else if (item.url && /^https:\/\//i.test(item.url)) {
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
      slimIdx = (slimIdx + 1) % Math.max(1, currentList().length);
      render();
    } else if (act === "refresh") {
      loadTab(cfg.tab, true);
    }
  });

  render();
  if (!isPreview) {
    loadTab(cfg.tab, false);
  }

  const cancelRefresh = isPreview ? null : ctx.setVisibleInterval(() => {
    if (document.body.classList.contains("paused")) return;
    loadTab(cfg.tab, false);
  }, HOT_TTL);

  return {
    onConfigUpdated(next) {
      const tab = normalizeTab(next.tab);
      if (!next.tab || tab === cfg.tab) return;
      cfg.tab = tab;
      slimIdx = 0;
      render();
      loadTab(cfg.tab, false);
    },
    onLanguageChanged: render,
    onResize() {
      render();
    },
    unmount() {
      unmounted = true;
      resizeObserver.disconnect();
      cancelRefresh?.();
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
