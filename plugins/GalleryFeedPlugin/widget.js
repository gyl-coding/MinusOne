// 随机画报插件：必应壁纸 / 精选风光 / 治愈猫咪 / 元气萌犬 / 插画集（合规 HTTPS 源 + 预加载防闪 + 隐藏态停播）
const LIST_TTL = 6 * 60 * 60 * 1000;
const AUTO_ROTATE_MS = 15 * 60 * 1000;

const CATEGORIES = [
  { key: "bing", label: "必应壁纸", bg: "linear-gradient(150deg, #4f8cff, #2c5be0 52%, #19295c)", cap: "今日必应 · 视界风景" },
  { key: "scenic", label: "精选风光", bg: "linear-gradient(148deg, #3ec9a7, #1f8a70 54%, #133b42)", cap: "山海风光 · 摄影精选" },
  { key: "cat", label: "治愈猫咪", bg: "linear-gradient(148deg, #ffb36b, #e86f51 54%, #7a2e46)", cap: "治愈系 · 每日萌猫" },
  { key: "dog", label: "元气萌犬", bg: "linear-gradient(148deg, #f6c86e, #d97b29 54%, #5e341c)", cap: "元气满满 · 每日萌犬" },
  { key: "acg", label: "插画集", bg: "linear-gradient(148deg, #b884ff, #6b4ce6 52%, #241954)", cap: "光影绘卷 · 精选插画" }
];

const ICON_REFRESH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';
const ICON_EXT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14L21 3"/></svg>';
const ICON_LAYERS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/></svg>';

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isHttpsUrl(u) {
  return typeof u === "string" && /^https:\/\//i.test(u.trim());
}

export function mount(el, ctx) {
  el.classList.add("w-gal");
  el.dataset.size = ctx.instance.size;

  const isPreview = Boolean(el.closest(".lib-prev-stage")) || String(ctx.instance?.id || "").startsWith("prev");
  const saved = ctx.getPluginConfig() || {};
  const cfg = {
    cat: CATEGORIES.some(c => c.key === saved.cat) ? saved.cat : "bing"
  };

  let curItem = {
    url: "",
    openUrl: "",
    title: CATEGORIES.find(c => c.key === cfg.cat)?.cap || "随机画报",
    sub: CATEGORIES.find(c => c.key === cfg.cat)?.label || "必应壁纸"
  };
  const poolCache = new Map();
  let poolIndex = 0;
  let loading = false;
  let loadGen = 0;
  let unmounted = false;
  const inflight = new Set();

  const root = document.createElement("div");
  root.className = "gal-wrap";
  el.prepend(root);

  function persist() {
    ctx.savePluginConfig({ cat: cfg.cat });
  }

  function catMeta(key = cfg.cat) {
    return CATEGORIES.find(c => c.key === key) || CATEGORIES[0];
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

  function preloadImage(url) {
    return new Promise(resolve => {
      if (!isHttpsUrl(url)) {
        resolve(false);
        return;
      }
      const img = new Image();
      img.decoding = "async";
      let done = false;
      const finish = ok => {
        if (done) return;
        done = true;
        clearTimeout(tid);
        img.onload = null;
        img.onerror = null;
        resolve(ok);
      };
      const tid = setTimeout(() => finish(false), 7000);
      img.onload = () => finish(img.naturalWidth > 0);
      img.onerror = () => finish(false);
      img.src = url;
    });
  }

  async function fetchItemForCategory(catKey, advance = false) {
    const meta = catMeta(catKey);
    const cacheKey = `gal_${catKey}.json`;

    if (catKey === "bing" || catKey === "scenic") {
      let list = poolCache.get(catKey)?.items || null;
      if (!list) {
        try {
          const raw = await ctx.readCache(cacheKey);
          if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed?.items?.length && Date.now() - (parsed.ts || 0) < LIST_TTL) {
              list = parsed.items;
              poolCache.set(catKey, parsed);
            }
          }
        } catch {}
      }
      if (!list) {
        if (catKey === "bing") {
          try {
            const json = await fetchJson("https://uapis.cn/api/v1/image/bing-daily/history?page=1&page_size=7");
            const arr = json?.items;
            if (Array.isArray(arr) && arr.length) {
              list = arr.map(it => {
                const imgUrl = it.url || it.cover || it.image_url || "";
                return {
                  url: imgUrl,
                  openUrl: imgUrl,
                  title: String(it.headline || it.title || meta.cap).trim(),
                  sub: String(it.title || meta.label).trim()
                };
              }).filter(x => isHttpsUrl(x.url));
            }
          } catch {}
          if (!list || !list.length) {
            const j2 = await fetchJson("https://bing.biturl.top/?resolution=1920&format=json&index=0&mkt=zh-CN");
            if (isHttpsUrl(j2?.url)) {
              list = [{
                url: j2.url,
                openUrl: j2.url,
                title: String(j2.copyright || meta.cap).split("(")[0].trim(),
                sub: meta.label
              }];
            }
          }
        } else {
          const page = 1 + (new Date().getDate() % 8);
          const arr = await fetchJson(`https://picsum.photos/v2/list?page=${page}&limit=12`);
          if (Array.isArray(arr) && arr.length) {
            list = arr.map(it => ({
              url: `https://picsum.photos/id/${encodeURIComponent(it.id)}/640/640`,
              openUrl: isHttpsUrl(it.download_url) ? it.download_url : `https://picsum.photos/id/${encodeURIComponent(it.id)}/1920/1080`,
              title: it.author ? `摄影 · ${it.author}` : meta.cap,
              sub: meta.label
            }));
          }
        }
        if (list && list.length) {
          const entry = { ts: Date.now(), items: list };
          poolCache.set(catKey, entry);
          try { ctx.writeCache(cacheKey, JSON.stringify(entry)); } catch {}
        }
      }
      if (list && list.length) {
        if (advance) poolIndex = (poolIndex + 1) % list.length;
        else poolIndex = poolIndex % list.length;
        return list[poolIndex];
      }
      return null;
    }

    if (!advance) {
      try {
        const raw = await ctx.readCache(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (isHttpsUrl(parsed?.item?.url) && Date.now() - (parsed.ts || 0) < AUTO_ROTATE_MS) {
            return parsed.item;
          }
        }
      } catch {}
    }

    let item = null;
    if (catKey === "cat") {
      const arr = await fetchJson("https://api.thecatapi.com/v1/images/search");
      const u = arr?.[0]?.url;
      if (isHttpsUrl(u)) item = { url: u, openUrl: u, title: "治愈猫咪 · 随机邂逅", sub: meta.label };
    } else if (catKey === "dog") {
      const json = await fetchJson("https://dog.ceo/api/breeds/image/random");
      const u = json?.message;
      if (isHttpsUrl(u)) item = { url: u, openUrl: u, title: "元气萌犬 · 随机邂逅", sub: meta.label };
    } else if (catKey === "acg") {
      const json = await fetchJson("https://v2.xxapi.cn/api/randomAcgPic?type=pc&return=json");
      const u = json?.data;
      if (isHttpsUrl(u)) item = { url: u, openUrl: u, title: "精选插画 · 随机绘卷", sub: meta.label };
    }
    if (item) {
      try { ctx.writeCache(cacheKey, JSON.stringify({ ts: Date.now(), item })); } catch {}
    }
    return item;
  }

  async function refreshImage(advance = false) {
    if (isPreview) return;
    const gen = ++loadGen;
    const catKey = cfg.cat;
    const meta = catMeta(catKey);
    loading = true;
    render();
    try {
      const item = await fetchItemForCategory(catKey, advance);
      if (unmounted || gen !== loadGen) return;
      if (item && isHttpsUrl(item.url)) {
        const ok = await preloadImage(item.url);
        if (unmounted || gen !== loadGen) return;
        if (ok) {
          curItem = item;
        }
      }
    } catch {
      if (!curItem.url) {
        curItem = { url: "", openUrl: "", title: meta.cap, sub: meta.label };
      }
    } finally {
      if (!unmounted && gen === loadGen) {
        loading = false;
        render();
      }
    }
  }

  function render() {
    const sz = ctx.instance.size || "Large";
    el.dataset.size = sz;
    const meta = catMeta();
    const bgStyle = isHttpsUrl(curItem.url)
      ? `background-image:url('${esc(curItem.url)}')`
      : `background-image:${meta.bg}`;

    if (sz === "Slim") {
      root.innerHTML = `
        <div class="gal-slim">
          <div class="gal-slim-thumb" style="${bgStyle}" data-act="next" title="点击换一张"></div>
          <div class="gal-slim-mid" data-act="cycle-cat" title="点击切换画报主题">
            <div class="gal-slim-cat">${esc(meta.label)}</div>
            <div class="gal-slim-title">${esc(curItem.title || meta.cap)}</div>
          </div>
          <button type="button" class="gal-ico-btn${loading ? " is-spin" : ""}" data-act="next" title="换一张">${ICON_REFRESH}</button>
        </div>`;
      return;
    }

    root.innerHTML = `
      <div class="gal-stage" style="${bgStyle}">
        <div class="gal-bar">
          <button type="button" class="gal-cat-pill" data-act="cycle-cat" title="切换画报频道">${ICON_LAYERS}<span>${esc(meta.label)}</span></button>
          <div class="gal-acts">
            <button type="button" class="gal-btn${loading ? " is-spin" : ""}" data-act="next" title="换一张">${ICON_REFRESH}</button>
            ${isHttpsUrl(curItem.openUrl) ? `<button type="button" class="gal-btn" data-act="open" title="浏览器打开高清原图">${ICON_EXT}</button>` : ""}
          </div>
        </div>
        <div class="gal-scrim">
          <div class="gal-cap-title">${esc(curItem.title || meta.cap)}</div>
          <div class="gal-cap-sub">${esc(curItem.sub || meta.label)}</div>
        </div>
      </div>`;
  }

  root.addEventListener("click", e => {
    if (ctx.isEditing?.()) return;
    const actEl = e.target.closest("[data-act]");
    if (!actEl) return;
    e.stopPropagation();
    const act = actEl.dataset.act;
    if (act === "cycle-cat") {
      const idx = CATEGORIES.findIndex(c => c.key === cfg.cat);
      cfg.cat = CATEGORIES[(idx + 1) % CATEGORIES.length].key;
      poolIndex = 0;
      const m = catMeta();
      curItem = { url: "", openUrl: "", title: m.cap, sub: m.label };
      persist();
      render();
      refreshImage(false);
    } else if (act === "next") {
      refreshImage(true);
    } else if (act === "open") {
      if (isHttpsUrl(curItem.openUrl)) {
        ctx.launch?.(curItem.openUrl);
      }
    }
  });

  render();
  if (!isPreview) {
    refreshImage(false);
  }

  const cancelRefresh = isPreview ? null : ctx.setVisibleInterval(() => {
    if (document.body.classList.contains("paused")) return;
    refreshImage(true);
  }, AUTO_ROTATE_MS);

  return {
    onConfigUpdated(next) {
      if (!next.cat || next.cat === cfg.cat) return;
      cfg.cat = next.cat;
      poolIndex = 0; refreshImage(false); render();
    },
    onResize() {
      render();
    },
    unmount() {
      unmounted = true;
      loadGen++;
      cancelRefresh?.();
      for (const ctrl of inflight) {
        try { ctrl.abort(); } catch {}
      }
      inflight.clear();
      el.classList.remove("w-gal");
      root.remove();
    }
  };
}
