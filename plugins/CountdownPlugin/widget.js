// 倒数日/纪念日插件：100% 纯本地离线计算，支持每年重复、置顶切换与到期全局通知。
const ICON_CAL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="16.5" rx="3"/><path d="M8 2.5v4M16 2.5v4M3 9.5h18"/><path d="M12 13v3l2 1.5"/></svg>';
const ICON_PLUS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
const ICON_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const ICON_PIN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 4h6l1 6 2 2H6l2-2 1-6z"/></svg>';
const ICON_REPEAT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M17 2l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>';

const ACCENTS = ["#0a84ff", "#ff9f0a", "#30d158", "#bf5af2", "#ff375f"];

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

function formatYmd(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function parseYmd(str) {
  const m = String(str || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function buildDefaultItems() {
  const now = new Date();
  const y = now.getFullYear();
  const nextYear = `${y + 1}-01-01`;
  const plus30 = new Date(y, now.getMonth(), now.getDate() + 30);
  const plus90 = new Date(y, now.getMonth(), now.getDate() + 90);
  const startOfYear = `${y}-01-01`;
  return [
    { id: "cd_ny", title: `${y + 1} 年元旦`, date: nextYear, repeatYearly: true, color: "#0a84ff", createdAt: formatYmd(now), notifiedYear: 0 },
    { id: "cd_m1", title: "阶段目标冲刺", date: formatYmd(plus30), repeatYearly: false, color: "#ff9f0a", createdAt: formatYmd(now), notifiedYear: 0 },
    { id: "cd_m2", title: "年度旅行计划", date: formatYmd(plus90), repeatYearly: false, color: "#30d158", createdAt: formatYmd(now), notifiedYear: 0 },
    { id: "cd_yr", title: `${y} 年已开启`, date: startOfYear, repeatYearly: false, color: "#bf5af2", createdAt: startOfYear, notifiedYear: 0 }
  ];
}

function computeCountdown(item) {
  const now = new Date();
  const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const baseDate = parseYmd(item.date);
  if (!baseDate) {
    return { days: 0, label: "日期无效", unit: "", targetText: item.date || "", progress: 0, isPast: false, isToday: false };
  }

  let target = baseDate;
  if (item.repeatYearly) {
    target = new Date(now.getFullYear(), baseDate.getMonth(), baseDate.getDate());
    if (target < todayMid) {
      target = new Date(now.getFullYear() + 1, baseDate.getMonth(), baseDate.getDate());
    }
  }

  const diffDays = Math.round((target.getTime() - todayMid.getTime()) / 86400000);
  const targetText = formatYmd(target);

  let progress = 0;
  if (diffDays === 0) {
    progress = 100;
  } else if (diffDays > 0) {
    const start = item.repeatYearly
      ? new Date(target.getFullYear() - 1, target.getMonth(), target.getDate())
      : (parseYmd(item.createdAt) || todayMid);
    const total = Math.max(1, Math.round((target.getTime() - start.getTime()) / 86400000));
    const passed = Math.max(0, total - diffDays);
    progress = Math.max(6, Math.min(98, Math.round((passed / total) * 100)));
  } else {
    progress = 100;
  }

  if (diffDays === 0) {
    return { days: 0, absDays: 0, label: "就是今天", unit: "今天", targetText, progress: 100, isPast: false, isToday: true };
  }
  if (diffDays > 0) {
    return { days: diffDays, absDays: diffDays, label: `还剩 ${diffDays} 天`, unit: "天后", targetText, progress, isPast: false, isToday: false };
  }
  const past = Math.abs(diffDays);
  return { days: diffDays, absDays: past, label: `已过 ${past} 天`, unit: "天前", targetText, progress: 100, isPast: true, isToday: false };
}

export function mount(el, ctx) {
  el.classList.add("w-cd");
  el.dataset.size = ctx.instance.size;

  const isPreview = Boolean(el.closest(".lib-prev-stage")) || String(ctx.instance?.id || "").startsWith("prev");
  const saved = ctx.getPluginConfig() || {};
  const cfg = {
    items: Array.isArray(saved.items) && saved.items.length ? saved.items.map(x => ({ ...x })) : buildDefaultItems(),
    pinnedId: typeof saved.pinnedId === "string" ? saved.pinnedId : ""
  };
  if (!cfg.pinnedId && cfg.items.length) cfg.pinnedId = cfg.items[0].id;

  let adding = false;
  let repeatDraft = false;

  const root = document.createElement("div");
  root.className = "cd-wrap";
  el.prepend(root);

  function persist() {
    ctx.savePluginConfig({ items: cfg.items, pinnedId: cfg.pinnedId });
  }

  function getPinnedIndex() {
    if (!cfg.items.length) return -1;
    const idx = cfg.items.findIndex(x => x.id === cfg.pinnedId);
    return idx >= 0 ? idx : 0;
  }

  function checkDueNotifications() {
    if (isPreview || document.body.classList.contains("paused")) return;
    const curYear = new Date().getFullYear();
    let changed = false;
    for (const item of cfg.items) {
      const info = computeCountdown(item);
      if (info.isToday && item.notifiedYear !== curYear) {
        item.notifiedYear = curYear;
        changed = true;
        ctx.notify?.({
          title: item.title,
          body: `今天是目标日（${info.targetText}）`,
          category: "plugin.countdown",
          categoryLabel: "倒数日"
        });
      }
    }
    if (changed) persist();
  }

  function render() {
    const sz = ctx.instance.size || "Small";
    el.dataset.size = sz;

    if (!cfg.items.length) {
      cfg.items = buildDefaultItems();
      cfg.pinnedId = cfg.items[0].id;
    }
    const pinIdx = getPinnedIndex();
    const primary = cfg.items[pinIdx];
    const info = computeCountdown(primary);
    const accent = primary.color || ACCENTS[0];

    if (sz === "Slim") {
      const pillText = info.isToday ? "今天" : info.isPast ? `已过${info.absDays}天` : `剩${info.absDays}天`;
      root.innerHTML = `
        <div class="cd-slim" data-act="cycle" title="点击切换下一个倒数日">
          <div class="cd-slim-ic" style="--cd-c:${esc(accent)}">${ICON_CAL}</div>
          <div class="cd-slim-mid">
            <div class="cd-slim-title">${esc(primary.title)}</div>
            <div class="cd-slim-date">${esc(info.targetText)}</div>
          </div>
          <span class="cd-pill" style="--cd-c:${esc(accent)}">${esc(pillText)}</span>
        </div>`;
      return;
    }

    if (sz === "Small") {
      root.innerHTML = `
        <div class="cd-sm" data-act="cycle" title="点击切换下一个倒数日">
          <div class="cd-sm-head">
            <span class="cd-dot" style="background:${esc(accent)}"></span>
            <span class="cd-sm-title">${esc(primary.title)}</span>
          </div>
          <div class="cd-sm-center">
            <span class="cd-big-num" style="color:${esc(accent)}">${info.isToday ? "今" : info.absDays}</span>
            <span class="cd-big-unit">${info.isToday ? "天" : esc(info.unit)}</span>
          </div>
          <div class="cd-sm-foot">
            <span class="cd-date-tag">${esc(info.targetText)}</span>
            ${primary.repeatYearly ? `<span class="cd-rep-ic" title="每年重复">${ICON_REPEAT}</span>` : ""}
          </div>
        </div>`;
      return;
    }

    if (sz === "Medium") {
      const others = cfg.items.filter(x => x.id !== primary.id).slice(0, 2);
      root.innerHTML = `
        <div class="cd-med">
          <div class="cd-med-hero" style="--cd-c:${esc(accent)}">
            <div class="cd-sm-head">
              <span class="cd-dot" style="background:${esc(accent)}"></span>
              <span class="cd-sm-title">${esc(primary.title)}</span>
            </div>
            <div class="cd-med-num">
              <b style="color:${esc(accent)}">${info.isToday ? "今天" : info.absDays}</b>
              ${info.isToday ? "" : `<span>${esc(info.unit)}</span>`}
            </div>
            <div class="cd-bar"><i style="width:${info.progress}%;background:${esc(accent)}"></i></div>
            <div class="cd-med-date">${esc(info.targetText)}${primary.repeatYearly ? " · 每年" : ""}</div>
          </div>
          <div class="cd-med-side">
            ${others.map(item => {
              const st = computeCountdown(item);
              const c = item.color || ACCENTS[1];
              const badge = st.isToday ? "今天" : st.isPast ? `+${st.absDays}天` : `${st.absDays}天`;
              return `
                <button type="button" class="cd-side-item" data-pin="${esc(item.id)}" title="点击置顶展示">
                  <span class="cd-dot" style="background:${esc(c)}"></span>
                  <div class="cd-side-txt">
                    <b>${esc(item.title)}</b>
                    <span>${esc(st.targetText)}</span>
                  </div>
                  <em style="color:${esc(c)}">${esc(badge)}</em>
                </button>`;
            }).join("")}
          </div>
        </div>`;
      return;
    }

    // Large (312x312)
    const defaultDate = formatYmd(new Date(Date.now() + 14 * 86400000));
    root.innerHTML = `
      <div class="cd-head">
        <div class="w-title">${ICON_CAL}倒数日</div>
        <div class="cd-head-r">
          <span class="cd-count">${cfg.items.length} 项</span>
          <button type="button" class="cd-ico-btn${adding ? " is-on" : ""}" data-act="toggle-add" title="新增倒数日">${ICON_PLUS}</button>
        </div>
      </div>
      <div class="cd-list">
        ${cfg.items.map(item => {
          const st = computeCountdown(item);
          const c = item.color || ACCENTS[0];
          const isPin = item.id === primary.id;
          const badge = st.isToday ? "就是今天" : st.isPast ? `已过 ${st.absDays} 天` : `剩 ${st.absDays} 天`;
          return `
            <div class="cd-row${isPin ? " is-pin" : ""}" data-pin="${esc(item.id)}">
              <div class="cd-row-top">
                <span class="cd-dot" style="background:${esc(c)}"></span>
                <span class="cd-row-title">${esc(item.title)}</span>
                <span class="cd-row-days" style="color:${esc(c)}">${esc(badge)}</span>
                <button type="button" class="cd-mini-btn${isPin ? " is-on" : ""}" data-pin="${esc(item.id)}" title="设为主展示">${ICON_PIN}</button>
                ${cfg.items.length > 1 ? `<button type="button" class="cd-mini-btn del" data-del="${esc(item.id)}" title="删除">${ICON_X}</button>` : ""}
              </div>
              <div class="cd-row-sub">
                <span>${esc(st.targetText)}${item.repeatYearly ? " · 每年重复" : ""}</span>
                <div class="cd-bar sm"><i style="width:${st.progress}%;background:${esc(c)}"></i></div>
              </div>
            </div>`;
        }).join("")}
      </div>
      ${adding ? `
        <div class="cd-add-bar">
          <input type="text" class="cd-in-txt" data-in-title placeholder="事件名称 如 生日/发薪" maxlength="24" />
          <input type="date" class="cd-in-date" data-in-date value="${esc(defaultDate)}" />
          <button type="button" class="cd-ico-btn${repeatDraft ? " is-on" : ""}" data-act="toggle-repeat" title="每年重复">${ICON_REPEAT}</button>
          <button type="button" class="cd-add-ok" data-act="confirm-add" title="保存">${ICON_PLUS}</button>
        </div>` : ""}`;
  }

  function confirmAdd() {
    const titleEl = root.querySelector("[data-in-title]");
    const dateEl = root.querySelector("[data-in-date]");
    if (!titleEl || !dateEl) return;
    const title = titleEl.value.trim();
    const date = dateEl.value.trim();
    if (!title || !parseYmd(date)) return;
    const item = {
      id: "cd_" + Date.now().toString(36),
      title,
      date,
      repeatYearly: repeatDraft,
      color: ACCENTS[cfg.items.length % ACCENTS.length],
      createdAt: formatYmd(new Date()),
      notifiedYear: 0
    };
    cfg.items.unshift(item);
    cfg.pinnedId = item.id;
    adding = false;
    repeatDraft = false;
    persist();
    render();
    checkDueNotifications();
  }

  root.addEventListener("click", e => {
    if (ctx.isEditing?.()) return;
    if (e.target.closest("input")) {
      e.stopPropagation();
      return;
    }
    const delBtn = e.target.closest("[data-del]");
    if (delBtn) {
      e.stopPropagation();
      const id = delBtn.dataset.del;
      cfg.items = cfg.items.filter(x => x.id !== id);
      if (cfg.pinnedId === id && cfg.items.length) cfg.pinnedId = cfg.items[0].id;
      persist();
      render();
      return;
    }
    const pinEl = e.target.closest("[data-pin]");
    if (pinEl) {
      e.stopPropagation();
      cfg.pinnedId = pinEl.dataset.pin;
      persist();
      render();
      return;
    }
    const actEl = e.target.closest("[data-act]");
    if (!actEl) return;
    e.stopPropagation();
    const act = actEl.dataset.act;
    if (act === "cycle") {
      if (cfg.items.length > 1) {
        const nextIdx = (getPinnedIndex() + 1) % cfg.items.length;
        cfg.pinnedId = cfg.items[nextIdx].id;
        persist();
        render();
      }
    } else if (act === "toggle-add") {
      adding = !adding;
      render();
    } else if (act === "toggle-repeat") {
      repeatDraft = !repeatDraft;
      render();
    } else if (act === "confirm-add") {
      confirmAdd();
    }
  });

  root.addEventListener("keydown", e => {
    if (ctx.isEditing?.()) return;
    if (e.target.matches("[data-in-title], [data-in-date]")) {
      e.stopPropagation();
      if (e.key === "Enter") confirmAdd();
    }
  });

  render();
  checkDueNotifications();

  const cancelRefresh = isPreview ? null : ctx.setVisibleInterval(() => {
    if (document.body.classList.contains("paused")) return;
    checkDueNotifications();
    render();
  }, 60 * 1000);

  return {
    onResize() {
      render();
    },
    unmount() {
      cancelRefresh?.();
      el.classList.remove("w-cd");
      root.remove();
    }
  };
}
