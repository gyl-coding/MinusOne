import { glassBackground } from "./glass.js";
import { installDomTranslator, setLanguage, t, translateDom } from "./i18n.js";
import {
  escapeNtfHtml,
  normalizeNotificationCategory,
  NTF_CATEGORY_ICONS,
  renderCollapsedGroupCardHtml,
  updateLyricLine,
  renderExpandedItemCardHtml
} from "./ntf-template.js";

const UNIT = 148;
const GAP = 16;
const ntfHost = document.getElementById("ntfHost");

function postHost(msg) {
  try {
    if (window.__TAURI__?.core?.invoke) {
      window.__TAURI__.core.invoke("host_message", { msg }).catch(() => {});
    }
  } catch {}
}

let wrapEl = null;
let viewportEl = null;
let thumbEl = null;
let snapTimer = null;
let snapRaf = 0;
let lastMeasuredH = 0;
let lastSyncMsg = null;
const expandedKeys = new Set();
const closingKeys = new Set();

function updateThumb() {
  if (!viewportEl || !thumbEl || !wrapEl) return;
  const scrollable = viewportEl.classList.contains("is-scrollable");
  const sh = viewportEl.scrollHeight || 0;
  const ch = viewportEl.clientHeight || 0;
  const maxScroll = Math.max(0, sh - ch);
  if (!scrollable || maxScroll <= 2) {
    wrapEl.classList.remove("has-overflow");
    return;
  }
  wrapEl.classList.add("has-overflow");
  const railH = Math.max(24, ch - 12);
  const thumbH = Math.max(18, Math.round((ch / sh) * railH));
  const travel = Math.max(0, railH - thumbH);
  const ratio = Math.min(1, Math.max(0, (viewportEl.scrollTop || 0) / maxScroll));
  thumbEl.style.height = `${thumbH}px`;
  thumbEl.style.transform = `translate3d(0, ${(travel * ratio).toFixed(1)}px, 0)`;
}

function cancelSnap() {
  if (snapRaf) {
    cancelAnimationFrame(snapRaf);
    snapRaf = 0;
  }
  if (snapTimer) {
    clearTimeout(snapTimer);
    snapTimer = null;
  }
}

function animateViewportTo(targetTop) {
  if (!viewportEl) return;
  cancelSnap();
  const startTop = viewportEl.scrollTop || 0;
  const delta = targetTop - startTop;
  if (Math.abs(delta) <= 1) {
    viewportEl.scrollTop = targetTop;
    updateThumb();
    return;
  }
  const dur = Math.min(180, Math.max(110, Math.abs(delta) * 1.4));
  const t0 = performance.now();
  const step = now => {
    if (!viewportEl) { snapRaf = 0; return; }
    const p = Math.min(1, (now - t0) / dur);
    const ease = 1 - Math.pow(1 - p, 3);
    viewportEl.scrollTop = startTop + delta * ease;
    updateThumb();
    if (p < 1) {
      snapRaf = requestAnimationFrame(step);
    } else {
      viewportEl.scrollTop = targetTop;
      snapRaf = 0;
      updateThumb();
    }
  };
  snapRaf = requestAnimationFrame(step);
}

function snapViewport() {
  if (!viewportEl || !viewportEl.classList.contains("is-scrollable")) return;
  const maxScroll = Math.max(0, viewportEl.scrollHeight - viewportEl.clientHeight);
  if (maxScroll <= 2) return;
  const cur = viewportEl.scrollTop || 0;
  if (cur <= 1 || cur >= maxScroll - 1) return;

  const stops = new Set([0, maxScroll]);
  viewportEl.querySelectorAll(".ntf-group").forEach(el => {
    const st = Math.max(0, Math.min(maxScroll, Math.round((el.offsetTop || 0) - 6)));
    stops.add(st);
  });
  const sorted = [...stops].sort((a, b) => a - b);
  let s0 = 0, s1 = maxScroll;
  for (let i = 0; i < sorted.length - 1; i++) {
    if (cur >= sorted[i] && cur <= sorted[i + 1]) {
      s0 = sorted[i];
      s1 = sorted[i + 1];
      break;
    }
  }
  const span = s1 - s0;
  if (span <= 2) return;
  const target = (cur - s0) < span * 0.5 ? s0 : s1;
  if (Math.abs(target - cur) > 1) animateViewportTo(target);
}

function ensureViewport() {
  if (!ntfHost) return null;
  if (!wrapEl) {
    wrapEl = document.createElement("div");
    wrapEl.className = "ntf-groups-wrap";
    viewportEl = document.createElement("div");
    viewportEl.className = "ntf-groups-viewport";
    const rail = document.createElement("div");
    rail.className = "ntf-scroll-rail";
    thumbEl = document.createElement("div");
    thumbEl.className = "ntf-scroll-thumb";
    rail.appendChild(thumbEl);
    wrapEl.appendChild(viewportEl);
    wrapEl.appendChild(rail);

    viewportEl.addEventListener("wheel", () => {
      if (!viewportEl.classList.contains("is-scrollable")) return;
      cancelSnap();
      snapTimer = setTimeout(() => {
        snapTimer = null;
        snapViewport();
      }, 200);
    }, { passive: true });
    viewportEl.addEventListener("scroll", updateThumb, { passive: true });
  }
  if (!wrapEl.parentNode) ntfHost.appendChild(wrapEl);
  return viewportEl;
}

function applyThemeAndGlass(theme, wtPct, overApp) {
  const isLight = String(theme || "dark").toLowerCase() === "light";
  document.body.dataset.theme = isLight ? "light" : "dark";
  document.body.dataset.overApp = overApp ? "1" : "0";
  const pct = Math.max(0, Math.min(100, Math.round(Number(wtPct) || 0)));
  if (pct <= 0) {
    document.body.dataset.widgetTransparent = "0";
    document.body.style.removeProperty("--glass-bg");
    document.body.style.removeProperty("--glass-strength");
    return;
  }
  document.body.dataset.widgetTransparent = "1";
  const t = pct / 100;
  document.body.style.setProperty("--glass-strength", String(t));
  const glassBg = glassBackground(t, isLight, overApp);
  document.body.style.setProperty("--glass-bg", glassBg);
}

function reportMeasuredHeight() {
  requestAnimationFrame(() => {
    const h = Math.max(0, Math.ceil(ntfHost?.offsetHeight || 0));
    if (h > 0 && Math.abs(h - lastMeasuredH) >= 1) {
      lastMeasuredH = h;
      postHost({ type: "overlayMeasuredHeight", heightDip: h });
    }
  });
}

function syncOverlayState(msg) {
  lastSyncMsg = msg;
  applyThemeAndGlass(msg.theme, msg.widgetTransparency, !!msg.overApp);
  document.body.dataset.leftMode = msg.left ? "1" : "0";
  document.body.dataset.bottomMode = msg.bottom ? "1" : "0";
  const cols = Math.max(2, Number(msg.columns) || 2);
  if (ntfHost) {
    ntfHost.style.width = `${cols * UNIT + (cols - 1) * GAP}px`;
  }

  const groups = Array.isArray(msg.groups) ? msg.groups : [];
  if (!groups.length) {
    closingKeys.clear();
    expandedKeys.clear();
    lastMeasuredH = 0;
    if (wrapEl) {
      wrapEl.remove();
      wrapEl = null;
      viewportEl = null;
      thumbEl = null;
    }
    return;
  }

  const liveKeys = new Set(groups.map(g => g.key));
  for (const k of [...expandedKeys]) {
    if (!liveKeys.has(k)) expandedKeys.delete(k);
  }

  const vp = ensureViewport();
  if (!vp) return;

  const showDetails = msg.showDetails !== false;
  const maxVisible = Math.max(2, Math.min(5, Number(msg.maxVisible) || 2));
  const animateKey = msg.animateKey || null;
  const prevScrollTop = vp.scrollTop || 0;

  vp.innerHTML = "";
  let anyExpanded = false;
  for (const rawGrp of groups) {
    const normCat = normalizeNotificationCategory(rawGrp.category);
    const cat = NTF_CATEGORY_ICONS[normCat] ? normCat : "default";
    const grp = {
      seconds: rawGrp.seconds,
      paused: rawGrp.paused,
      details: rawGrp.details,
      key: rawGrp.key || normCat,
      category: cat,
      label: rawGrp.label || "通知提醒",
      appId: rawGrp.appId || null,
      appIcon: rawGrp.appIcon || null,
      items: Array.isArray(rawGrp.items) ? rawGrp.items : [],
      autoCloseMs: rawGrp.autoCloseMs === null ? null : Number(rawGrp.autoCloseMs || 5000)
    };
    const isExpanded = grp.items.length > 1 && expandedKeys.has(grp.key);
    if (isExpanded) anyExpanded = true;

    const el = document.createElement("div");
    el.className = "ntf-group"
      + (animateKey && grp.key === animateKey ? " is-entering" : "")
      + (isExpanded ? " is-expanded" : "");
    el.dataset.groupKey = escapeNtfHtml(grp.key);

    let expandHtml = "";
    if (grp.items.length > 1) {
      const grpHeading = t(`${grp.label}（${grp.items.length}）`);
      const barHtml = `<div class="ntf-grp-bar">
        <span class="ntf-grp-name">${escapeNtfHtml(grpHeading)}</span>
        <div class="ntf-grp-acts">
          <button type="button" class="ntf-grp-btn" data-grp-act="collapse">${escapeNtfHtml(t("收起"))}</button>
        </div>
      </div>`;
      const cardsHtml = grp.items.map(it => renderExpandedItemCardHtml(grp, it, showDetails)).join("");
      expandHtml = `${barHtml}<div class="ntf-expand-list">${cardsHtml}</div>`;
    }

    el.innerHTML = `
      <div class="ntf-summary-box"><div class="ntf-box-inner ntf-summary-inner">${renderCollapsedGroupCardHtml(grp, showDetails)}</div></div>
      <div class="ntf-expand-box"><div class="ntf-box-inner"><div class="ntf-expand-inner">${expandHtml}</div></div></div>`;

    // 弹窗不显示浏览器悬停提示，保留卡片和关闭按钮的读屏说明。
    el.querySelectorAll("[title]").forEach(node => {
      if (!node.hasAttribute("aria-label")) node.setAttribute("aria-description", node.title);
      node.removeAttribute("title");
    });

    el.addEventListener("pointerenter", () => {
      postHost({ type: "overlayGroupHover", key: grp.key, hovered: true });
    });
    el.addEventListener("pointerleave", () => {
      postHost({ type: "overlayGroupHover", key: grp.key, hovered: false });
    });
    el.addEventListener("click", e => {
      e.stopPropagation();
      if (closingKeys.has(grp.key)) return;

      const grpAct = e.target.closest("button[data-grp-act]");
      if (grpAct) {
        if (grpAct.dataset.grpAct === "collapse") {
          expandedKeys.delete(grp.key);
          syncOverlayState(Object.assign({}, lastSyncMsg, { animateKey: null }));
        }
        return;
      }

      const clickedClose = !!e.target.closest("[data-ntf-x]");
      if (grp.key === "liveLyrics") {
        postHost({ type: "lyricsAction", close: clickedClose });
        return;
      }
      if (clickedClose) {
        dismissGroupWithAnim(el, grp, false);
        return;
      }

      if (!isExpanded && grp.items.length > 1) {
        if (grp.appId && e.target.closest(".ntf-badge")) {
          dismissGroupWithAnim(el, grp, true);
          return;
        }
        expandedKeys.clear();
        expandedKeys.add(grp.key);
        syncOverlayState(Object.assign({}, lastSyncMsg, { animateKey: null }));
        return;
      }

      dismissGroupWithAnim(el, grp, !!grp.appId);
    });

    vp.appendChild(el);
    if (animateKey && grp.key === animateKey) {
      setTimeout(() => el.classList.remove("is-entering"), 400);
    }
  }

  if (!anyExpanded && groups.length > maxVisible) {
    const groupEls = Array.from(vp.querySelectorAll(".ntf-group"));
    let exactVisibleH = Math.max(0, maxVisible - 1) * 10;
    for (let i = 0; i < maxVisible; i++) {
      const cardEl = groupEls[i]?.querySelector(".ntf-card") || groupEls[i];
      const h = cardEl?.getBoundingClientRect?.().height || cardEl?.offsetHeight || 58;
      exactVisibleH += Math.max(54, h);
    }
    vp.classList.add("is-scrollable");
    vp.style.maxHeight = `${Math.ceil(exactVisibleH) + 10}px`;
    vp.scrollTop = animateKey ? 0 : prevScrollTop;
    requestAnimationFrame(updateThumb);
  } else {
    cancelSnap();
    vp.classList.remove("is-scrollable");
    wrapEl.classList.remove("has-overflow");
    vp.style.maxHeight = "";
    vp.scrollTop = 0;
  }

  translateDom(vp);
  reportMeasuredHeight();
}

function dismissGroupWithAnim(el, grp, openApp) {
  closingKeys.add(grp.key);
  expandedKeys.delete(grp.key);
  el.classList.add("is-slide-out-right");
  setTimeout(() => {
    closingKeys.delete(grp.key);
    postHost({ type: "overlayDismissGroup", key: grp.key, openApp: !!openApp });
  }, 250);
}

window.__M1_NOTIFY_DISPATCH__ = msg => {
  if (!msg || !msg.type) return;
  if (msg.type === "leaveLyrics") {
    const el = viewportEl?.querySelector('[data-group-key="liveLyrics"]');
    el?.classList.remove("is-entering");
    el?.classList.add("is-closing");
    return;
  }
  if (msg.type === "syncLyrics" && msg.group) {
    const group = lastSyncMsg?.groups?.find(g => g.key === "liveLyrics");
    const slot = viewportEl?.querySelector('[data-group-key="liveLyrics"] .ntf-summary-inner');
    if (group && slot) {
      const updated = updateLyricLine(slot, group, msg.group, msg.group.details);
      lastSyncMsg.showDetails = group.details;
      if (updated) return;
      slot.innerHTML = renderCollapsedGroupCardHtml(group, group.details);
      slot.querySelector("[title]")?.removeAttribute("title");
    }
    return;
  }
  if (msg.type === "syncOverlayNotifications") {
    if (msg.language) setLanguage(msg.language);
    syncOverlayState(msg);
  }
};

installDomTranslator(document.body);
postHost({ type: "notifyOverlayReady" });
