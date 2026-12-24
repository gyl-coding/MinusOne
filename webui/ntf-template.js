/* ============================================================
   MinusOne Shared Notification Card Template
   Single source of truth for both in-window (#ntfHost) and
   standalone/fullscreen overlay (notify.html) notification cards.
   ============================================================ */

import { t } from "./i18n.js";

export const NTF_CATEGORY_LABELS = {
  shortcuts: "快捷开关",
  focus: "专注计时",
  reminder: "提醒事项",
  filedrop: "局域网快传",
  clipboard: "剪切板",
  music: "正在播放",
  weather: "天气",
  clock: "时钟",
  calendar: "日历",
  sysmon: "系统占用",
  battery: "电量",
  notes: "备忘录",
  photos: "回忆",
  quicklinks: "快捷启动",
  capture: "截图工具",
  calculator: "计算器",
  colorpicker: "取色器",
  finance: "财经速览",
  countdown: "倒数日",
  express: "快递追踪",
  dailyfeed: "今日热榜",
  appusage: "屏幕时长",
  dailyquote: "每日一读",
  quicktools: "极客工具",
  galleryfeed: "随机画报",
  horoscope: "星座运势",
  update: "版本更新",
  system: "系统通知",
  default: "通知提醒"
};

export const NTF_CATEGORY_ICONS = {
  music: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 17V6l11-3v11M9 10l11-3"/><ellipse cx="6" cy="18" rx="3" ry="2.5"/><ellipse cx="17" cy="15" rx="3" ry="2.5"/></svg>',
  shortcuts: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/></svg>',
  focus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 1.8"/></svg>',
  reminder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7"/></svg>',
  system: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/></svg>',
  filedrop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M4 19h16"/></svg>',
  clipboard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/></svg>',
  finance: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/></svg>',
  countdown: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="16.5" rx="3"/><path d="M8 2.5v4M16 2.5v4M3 9.5h18"/></svg>',
  express: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="M3.3 7l8.7 5 8.7-5"/><path d="M12 22V12"/></svg>',
  dailyfeed: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2c.5 4.2-3 6.2-3 10a5 5 0 0 0 10 0c0-3.2-2-5.6-3.8-7.4-.2 1.8-1 3-2.2 3.4C13.6 5.8 13 3.6 12 2Z"/></svg>',
  dailyquote: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>',
  quicktools: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="4.5"/><path d="M21 2l-9.6 9.6"/><path d="M15.5 7.5l3 3L22 7l-3-3"/></svg>',
  galleryfeed: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>',
  horoscope: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2.5l2.6 5.9 6.4.6-4.8 4.2 1.4 6.3L12 16.3l-5.6 3.2 1.4-6.3L3 9l6.4-.6L12 2.5Z"/></svg>',
  update: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7.5v8"/><path d="M8.5 12.5L12 16l3.5-3.5"/></svg>',
  default: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>'
};

export function normalizeNotificationCategory(rawCat) {
  const s = String(rawCat || "default").trim().toLowerCase();
  if (!s) return "default";
  if (s === "plugin.reminders") return "reminder";
  if (s.startsWith("plugin.")) return s.slice(7);
  return s;
}

export function escapeNtfHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function formatNtfTimeHm(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return "";
  const d = new Date(n);
  if (Number.isNaN(d.getTime())) return "";
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

// 换句时保留已有封面、标题和关闭按钮，避免重新解码封面造成闪烁。
export function updateLyricLine(slot, group, patch, showDetail) {
  const line = slot?.querySelector(".ntf-lyric");
  const previous = group.items[0];
  Object.assign(group, patch);
  if (!line || !showDetail || !group.details) return false;
  if (previous.title !== group.items[0].title) {
    const title = slot.querySelector(".ntf-title");
    if (!title) return false;
    title.textContent = group.items[0].title;
  }
  if ("appIcon" in patch) {
    const badge = slot.querySelector(".ntf-badge");
    if (group.appIcon?.startsWith("data:image/")) {
      const img = badge.querySelector("img") || new Image();
      img.className = "ntf-app-ico";
      img.draggable = false;
      img.alt = "";
      img.src = group.appIcon;
      if (!img.parentNode) badge.replaceChildren(img);
      badge.dataset.hasAppIco = "1";
    } else {
      delete badge.dataset.hasAppIco;
      badge.innerHTML = NTF_CATEGORY_ICONS.music;
    }
  }
  if (previous.body !== group.items[0].body) {
    const next = line.cloneNode(false);
    next.textContent = group.items[0].body;
    next.style.animationDuration = (Number(group.seconds) || 6) + "s";
    next.classList.toggle("is-paused", group.paused);
    line.replaceWith(next);
  } else {
    line.classList.toggle("is-paused", group.paused);
  }
  return true;
}

export function renderCollapsedGroupCardHtml(grp, showDetail = true) {
  const items = Array.isArray(grp.items) ? grp.items : [];
  const count = items.length;
  if (!count) return "";
  const latest = items[0];
  const isApp = Boolean(grp.appId);
  const timeText = isApp
    ? formatNtfTimeHm(latest.createdAt)
    : (grp.autoCloseMs === null ? t("常驻") : "");
  const iconSvg = NTF_CATEGORY_ICONS[grp.category] || NTF_CATEGORY_ICONS.default;
  const live = grp.key === "liveLyrics";
  if (live) showDetail = grp.details !== false && showDetail;
  const hasAppIcon = (!live || showDetail) && typeof grp.appIcon === "string" && grp.appIcon.startsWith("data:image/");
  const badgeInner = hasAppIcon
    ? `<img class="ntf-app-ico" src="${escapeNtfHtml(grp.appIcon)}" alt="" draggable="false" />`
    : iconSvg;
  const closeTitle = t(count > 1 ? "关闭该组通知" : "关闭通知");

  // 统一通知五要素模板（分类 / 标题 / 正文 / 图标 / 关联进程目标），单条与折叠多条保持完全一致排版
  const catTxt = t(String(grp.label || "通知提醒").trim());
  const titleTxt = live ? latest.title : t(String(latest.title || "").trim());
  let headHtml = "";
  let bodyText = live ? latest.body : t(String(latest.body || "").trim());

  if (!showDetail) {
    headHtml = `<span class="ntf-cat-txt">${escapeNtfHtml(catTxt)}</span>`;
    bodyText = count > 1 ? t("收到一条新通知") + ` (${count})` : t("收到一条新通知");
  } else if (catTxt && titleTxt && (live || catTxt !== titleTxt)) {
    headHtml = `<span class="ntf-cat-txt">${escapeNtfHtml(catTxt)}</span><span class="ntf-head-sep">›</span><span class="ntf-title">${escapeNtfHtml(titleTxt)}</span>`;
  } else {
    headHtml = `<span class="ntf-cat-txt">${escapeNtfHtml(catTxt || titleTxt)}</span>`;
  }

  const badgeCntHtml = count >= 2
    ? `<i class="ntf-badge-cnt">${count > 99 ? "99+" : count}</i>`
    : "";

  const itemIdAttr = escapeNtfHtml(latest.id || grp.key || "0");
  const cardTitleText = count > 1
    ? t(`点击按时间展开 · 点击图标直接打开 ${catTxt}`)
    : t(`点击打开 ${catTxt} 并清理通知`);
  const cardTitleAttr = isApp
    ? ` title="${escapeNtfHtml(cardTitleText)}"`
    : "";
  const bodyHtml = live && showDetail
    ? `<span class="ntf-lyric${grp.paused ? " is-paused" : ""}" style="animation-duration:${Number(grp.seconds) || 7}s">${escapeNtfHtml(bodyText)}</span>`
    : escapeNtfHtml(bodyText);
  return `<div class="ntf-card" data-item-id="${itemIdAttr}" data-is-app="${isApp ? "1" : "0"}"${cardTitleAttr}${live ? ' data-no-i18n="1"' : ""}>
    <div class="ntf-badge" data-cat="${escapeNtfHtml(grp.category || "default")}"${hasAppIcon ? ' data-has-app-ico="1"' : ""}>${badgeInner}${badgeCntHtml}</div>
    <div class="ntf-main">
      <div class="ntf-top">
        <div class="ntf-head">${headHtml}</div>
        <div class="ntf-meta">
          ${timeText ? `<span class="ntf-time">${escapeNtfHtml(timeText)}</span>` : ""}
          <button type="button" class="ntf-x" data-ntf-x="${itemIdAttr}" title="${closeTitle}" aria-label="${closeTitle}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
          </button>
        </div>
      </div>
      <div class="ntf-body">${bodyHtml}</div>
    </div>
  </div>`;
}

export function renderExpandedItemCardHtml(grp, item, showDetail = true) {
  const displayBody = showDetail ? t(item.body || "") : t("您有一条新的提醒通知");
  const isApp = Boolean(grp.appId);
  const timeText = isApp
    ? formatNtfTimeHm(item.createdAt)
    : (grp.autoCloseMs === null ? t("常驻") : "");
  const iconSvg = NTF_CATEGORY_ICONS[grp.category] || NTF_CATEGORY_ICONS.default;
  const hasAppIcon = typeof grp.appIcon === "string" && grp.appIcon.startsWith("data:image/");
  const badgeInner = hasAppIcon
    ? `<img class="ntf-app-ico" src="${escapeNtfHtml(grp.appIcon)}" alt="" draggable="false" />`
    : iconSvg;
  const headTitle = t(String(item.title || grp.label || "通知提醒").trim());
  const closeTitle = escapeNtfHtml(t("关闭通知"));

  return `<div class="ntf-card" data-item-id="${escapeNtfHtml(item.id)}" data-is-app="${isApp ? "1" : "0"}">
    <div class="ntf-badge" data-cat="${escapeNtfHtml(grp.category || "default")}"${hasAppIcon ? ' data-has-app-ico="1"' : ""}>${badgeInner}</div>
    <div class="ntf-main">
      <div class="ntf-top">
        <div class="ntf-head"><span class="ntf-title">${escapeNtfHtml(headTitle)}</span></div>
        <div class="ntf-meta">
          ${timeText ? `<span class="ntf-time">${escapeNtfHtml(timeText)}</span>` : ""}
          <button type="button" class="ntf-x" data-ntf-x="${escapeNtfHtml(item.id)}" title="${closeTitle}" aria-label="${closeTitle}">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
          </button>
        </div>
      </div>
      <div class="ntf-body">${escapeNtfHtml(displayBody)}</div>
    </div>
  </div>`;
}
