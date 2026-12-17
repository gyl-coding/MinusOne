/* ============================================================
   MinusOne Shared Notification Card Template
   Single source of truth for both in-window (#ntfHost) and
   standalone/fullscreen overlay (notify.html) notification cards.
   ============================================================ */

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
  system: "系统通知",
  default: "通知提醒"
};

export const NTF_CATEGORY_ICONS = {
  shortcuts: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/></svg>',
  focus: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 1.8"/></svg>',
  reminder: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7"/></svg>',
  system: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/></svg>',
  filedrop: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="M7 10l5 5 5-5"/><path d="M4 19h16"/></svg>',
  clipboard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="2" width="8" height="4" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/></svg>',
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

export function renderCollapsedGroupCardHtml(grp, showDetail = true) {
  const items = Array.isArray(grp.items) ? grp.items : [];
  const count = items.length;
  if (!count) return "";
  const latest = items[0];
  const isApp = Boolean(grp.appId);
  const timeText = isApp
    ? formatNtfTimeHm(latest.createdAt)
    : (grp.autoCloseMs === null ? "常驻" : "");
  const iconSvg = NTF_CATEGORY_ICONS[grp.category] || NTF_CATEGORY_ICONS.default;
  const hasAppIcon = typeof grp.appIcon === "string" && grp.appIcon.startsWith("data:image/");
  const badgeInner = hasAppIcon
    ? `<img class="ntf-app-ico" src="${escapeNtfHtml(grp.appIcon)}" alt="" draggable="false" />`
    : iconSvg;
  const closeTitle = count > 1 ? "关闭该组通知" : "关闭通知";

  // 统一通知五要素模板（分类 / 标题 / 正文 / 图标 / 关联进程目标），单条与折叠多条保持完全一致排版
  const catTxt = String(grp.label || "通知提醒").trim();
  const titleTxt = String(latest.title || "").trim();
  let headHtml = "";
  let bodyText = String(latest.body || "").trim();

  if (!showDetail) {
    headHtml = `<span class="ntf-cat-txt">${escapeNtfHtml(catTxt)}</span>`;
    bodyText = count > 1 ? `您有 ${count} 条新的提醒通知` : "您有一条新的提醒通知";
  } else if (catTxt && titleTxt && catTxt !== titleTxt) {
    headHtml = `<span class="ntf-cat-txt">${escapeNtfHtml(catTxt)}</span><span class="ntf-head-sep">›</span><span class="ntf-title">${escapeNtfHtml(titleTxt)}</span>`;
  } else {
    headHtml = `<span class="ntf-cat-txt">${escapeNtfHtml(catTxt || titleTxt)}</span>`;
  }

  const badgeCntHtml = count >= 2
    ? `<i class="ntf-badge-cnt">${count > 99 ? "99+" : count}</i>`
    : "";

  const itemIdAttr = escapeNtfHtml(latest.id || grp.key || "0");
  const cardTitleAttr = isApp
    ? ` title="${escapeNtfHtml(count > 1 ? `点击按时间展开 · 点击图标直接打开 ${catTxt}` : `点击打开 ${catTxt} 并清理通知`)}"`
    : "";
  return `<div class="ntf-card" data-item-id="${itemIdAttr}" data-is-app="${isApp ? "1" : "0"}"${cardTitleAttr}>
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
      <div class="ntf-body">${escapeNtfHtml(bodyText)}</div>
    </div>
  </div>`;
}

export function renderExpandedItemCardHtml(grp, item, showDetail = true) {
  const displayBody = showDetail ? (item.body || "") : "您有一条新的提醒通知";
  const isApp = Boolean(grp.appId);
  const timeText = isApp
    ? formatNtfTimeHm(item.createdAt)
    : (grp.autoCloseMs === null ? "常驻" : "");
  const iconSvg = NTF_CATEGORY_ICONS[grp.category] || NTF_CATEGORY_ICONS.default;
  const hasAppIcon = typeof grp.appIcon === "string" && grp.appIcon.startsWith("data:image/");
  const badgeInner = hasAppIcon
    ? `<img class="ntf-app-ico" src="${escapeNtfHtml(grp.appIcon)}" alt="" draggable="false" />`
    : iconSvg;
  const headTitle = String(item.title || grp.label || "通知提醒").trim();

  return `<div class="ntf-card" data-item-id="${escapeNtfHtml(item.id)}" data-is-app="${isApp ? "1" : "0"}">
    <div class="ntf-badge" data-cat="${escapeNtfHtml(grp.category || "default")}"${hasAppIcon ? ' data-has-app-ico="1"' : ""}>${badgeInner}</div>
    <div class="ntf-main">
      <div class="ntf-top">
        <div class="ntf-head"><span class="ntf-title">${escapeNtfHtml(headTitle)}</span></div>
        <div class="ntf-meta">
          ${timeText ? `<span class="ntf-time">${escapeNtfHtml(timeText)}</span>` : ""}
          <button type="button" class="ntf-x" data-ntf-x="${escapeNtfHtml(item.id)}" title="关闭通知" aria-label="关闭通知">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>
          </button>
        </div>
      </div>
      <div class="ntf-body">${escapeNtfHtml(displayBody)}</div>
    </div>
  </div>`;
}
