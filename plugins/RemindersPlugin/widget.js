const DEFAULT_ITEMS = [
  { id: "r1", text: "回顾今日核心待办事项", due: "18:00", done: false, notified: false },
  { id: "r2", text: "起身喝水与远眺休息", due: "", done: false, notified: false },
  { id: "r3", text: "整理桌面小组件布局", due: "", done: true, notified: true }
];

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function mount(el, ctx) {
  el.classList.add("w-remind");

  let saved = ctx.getPluginConfig();
  if (!saved || !Array.isArray(saved.items)) {
    // Fallback check from legacy instance config if present
    let legacy = null;
    try {
      if (ctx.instance?.config?.items) legacy = JSON.parse(ctx.instance.config.items);
    } catch {}
    saved = {
      items: Array.isArray(legacy) && legacy.length
        ? legacy.map((x, i) => ({ id: x.id || `r_${i}`, text: x.text || "", due: x.due || (/^\d{1,2}:\d{2}$/.test(x.time || "") ? x.time : ""), done: !!x.done, notified: !!x.notified }))
        : DEFAULT_ITEMS.map(x => ({ ...x }))
    };
  }

  const cfg = saved;

  const root = document.createElement("div");
  root.className = "rm-wrap";
  root.innerHTML = `
    <div class="rm-head">
      <div class="w-title"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 6h3M4 12h3M4 18h3"/><path d="M11 6h9M11 12h9M11 18h9" opacity=".5"/></svg>提醒事项</div>
      <span class="rm-count"></span>
    </div>
    <div class="rm-list"></div>
    <div class="rm-add-bar">
      <input type="text" class="rm-in-txt" placeholder="新增提醒事项..." maxlength="60" />
      <input type="time" class="rm-in-time" title="可选：到点自动弹出全局通知" />
      <button type="button" class="rm-add-btn" title="添加">+</button>
    </div>`;

  const countEl = root.querySelector(".rm-count");
  const listEl = root.querySelector(".rm-list");
  const inTxt = root.querySelector(".rm-in-txt");
  const inTime = root.querySelector(".rm-in-time");

  function persist() {
    ctx.savePluginConfig(cfg);
  }

  function render() {
    const sz = ctx.instance.size || "Medium";
    const pendingCount = cfg.items.filter(x => !x.done).length;
    countEl.textContent = pendingCount > 0 ? `${pendingCount} 项待办` : "全部完成";

    // Sort active items first in Slim/Small so users see actionable reminders
    let displayItems = cfg.items.map((item, idx) => ({ item, idx }));
    if (sz === "Slim") {
      displayItems = displayItems.filter(x => !x.item.done).slice(0, 2);
      if (!displayItems.length) displayItems = cfg.items.slice(0, 1).map((item, idx) => ({ item, idx }));
    } else if (sz === "Small") {
      displayItems = displayItems.slice(0, 3);
    }

    if (!displayItems.length) {
      listEl.innerHTML = `<div class="rm-empty">暂无提醒事项</div>`;
      return;
    }

    listEl.innerHTML = displayItems.map(({ item, idx }) => {
      const dueTxt = item.due || item.time || "";
      return `
        <div class="rm-item${item.done ? " done" : ""}" data-idx="${idx}" title="${esc(item.text)}${dueTxt ? ` (${esc(dueTxt)})` : ""}">
          <div class="box"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"><path d="M4 12.5l5 5L20 6.5"/></svg></div>
          <span class="rm-txt">${esc(item.text)}</span>
          ${dueTxt ? `<span class="time">${esc(dueTxt)}</span>` : ""}
          <button type="button" class="rm-del" data-del="${idx}" title="删除">×</button>
        </div>`;
    }).join("");
  }

  function addItem() {
    const text = inTxt.value.trim();
    if (!text) return;
    const due = inTime.value.trim();
    cfg.items.unshift({
      id: "r_" + Date.now(),
      text,
      due,
      done: false,
      notified: false
    });
    inTxt.value = "";
    inTime.value = "";
    persist();
    render();
  }

  root.querySelector(".rm-add-btn").addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    addItem();
  });

  inTxt.addEventListener("click", e => e.stopPropagation());
  inTime.addEventListener("click", e => e.stopPropagation());

  inTxt.addEventListener("keydown", e => {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    if (e.key === "Enter") addItem();
  });

  listEl.addEventListener("click", e => {
    if (ctx.isEditing?.()) return;
    const delBtn = e.target.closest("button[data-del]");
    if (delBtn) {
      e.stopPropagation();
      cfg.items.splice(Number(delBtn.dataset.del), 1);
      persist();
      render();
      return;
    }
    const row = e.target.closest(".rm-item[data-idx]");
    if (!row) return;
    e.stopPropagation();
    const item = cfg.items[Number(row.dataset.idx)];
    if (!item) return;
    item.done = !item.done;
    persist();
    render();
  });

  render();
  el.prepend(root);

  return {
    onResize() {
      render();
    },
    onConfigUpdated(newCfg) {
      if (newCfg && Array.isArray(newCfg.items)) {
        cfg.items = newCfg.items;
        render();
      }
    },
    unmount() {
      root.remove();
    }
  };
}
