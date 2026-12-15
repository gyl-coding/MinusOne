const PRESET_TOOLS = [
  { id: "wt",       name: "终端",     target: "wt.exe",           color: "#0a84ff", iconKey: "term" },
  { id: "explorer", name: "文件",     target: "explorer.exe",     color: "#32d74b", iconKey: "folder" },
  { id: "calc",     name: "计算器",   target: "calc.exe",         color: "#ff9f0a", iconKey: "calc" },
  { id: "notepad",  name: "记事本",   target: "notepad.exe",      color: "#bf5af2", iconKey: "note" },
  { id: "snip",     name: "截图",     target: "snippingtool.exe", color: "#ff375f", iconKey: "snip" },
  { id: "taskmgr",  name: "任务管理", target: "taskmgr.exe",      color: "#64d2ff", iconKey: "cpu" },
  { id: "mspaint",  name: "画图",     target: "mspaint.exe",      color: "#ffd60a", iconKey: "paint" },
  { id: "mstsc",    name: "远程桌面", target: "mstsc.exe",        color: "#5e5ce6", iconKey: "pc" },
  { id: "control",  name: "控制面板", target: "control.exe",      color: "#30d158", iconKey: "sliders" },
  { id: "cmd",      name: "命令行",   target: "cmd.exe",          color: "#8e8e93", iconKey: "term" },
  { id: "cleanmgr", name: "磁盘清理", target: "cleanmgr.exe",     color: "#ff9f0a", iconKey: "disk" },
  { id: "msinfo",   name: "系统信息", target: "msinfo32.exe",     color: "#0a84ff", iconKey: "info" }
];

const ICONS = {
  term:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17l6-5-6-5M12 19h8"/></svg>',
  folder:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>',
  calc:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="4" y="3" width="16" height="18" rx="2.5"/><path d="M8 7h8M8 12h2M14 12h2M8 16h2M14 16h2"/></svg>',
  note:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 4h14v16H5zM8 9h8M8 13h8M8 17h5"/></svg>',
  snip:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><path d="M20 4L8.12 15.88M14.47 14.48L20 20M8.12 8.12L12 12"/></svg>',
  cpu:     '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 9h6v6H9zM9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/></svg>',
  paint:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3a9 9 0 0 0 0 18 1.5 1.5 0 0 0 1.5-1.5v-.4a1.5 1.5 0 0 1 1.5-1.5h1.8a4.2 4.2 0 0 0 4.2-4.2C21 7.8 16.97 3 12 3z"/><circle cx="8" cy="10" r="1"/><circle cx="12" cy="7.5" r="1"/><circle cx="16" cy="10" r="1"/></svg>',
  pc:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>',
  sliders: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/></svg>',
  disk:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.66 3.58 3 8 3s8-1.34 8-3V6"/><path d="M4 12v6c0 1.66 3.58 3 8 3s8-1.34 8-3v-6"/></svg>',
  info:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/></svg>',
  app:     '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="3" width="7" height="7" rx="1.8"/><rect x="14" y="3" width="7" height="7" rx="1.8"/><rect x="14" y="14" width="7" height="7" rx="1.8"/><rect x="3" y="14" width="7" height="7" rx="1.8"/></svg>'
};

const CAPACITY_BY_SIZE = { Slim: 4, Small: 4, Medium: 8, Large: 16 };

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function mount(el, ctx) {
  el.classList.add("w-qlinks");
  const saved = ctx.getPluginConfig();
  const cfg = (saved && Array.isArray(saved.items) && saved.items.length)
    ? saved
    : { items: PRESET_TOOLS.slice(0, 8).map(x => ({ ...x })) };

  let managing = false;

  const root = document.createElement("div");
  root.className = "ql-wrap";
  root.innerHTML = `
    <button type="button" class="w-mini-gear ql-gear">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
    </button>
    <div class="ql-grid"></div>
    <div class="ql-mgr" data-no-edit-hold="1">
      <div class="ql-mgr-head">
        <b>自定义</b>
        <div class="ql-mgr-acts">
          <button type="button" class="ql-pick-btn">选择</button>
          <button type="button" class="ql-close-btn">完成</button>
        </div>
      </div>
      <div class="ql-url-row">
        <input type="text" class="ql-in-name" placeholder="名称" maxlength="14" />
        <input type="text" class="ql-in-url" placeholder="网址 https://... 或程序命令" />
        <button type="button" class="ql-add-url">添加</button>
      </div>
      <div class="ql-mgr-list"></div>
      <div class="ql-presets"></div>
    </div>`;

  const grid = root.querySelector(".ql-grid");
  const mgrEl = root.querySelector(".ql-mgr");
  const mgrList = root.querySelector(".ql-mgr-list");
  const presetsEl = root.querySelector(".ql-presets");
  const inName = root.querySelector(".ql-in-name");
  const inUrl = root.querySelector(".ql-in-url");

  function persist() {
    ctx.savePluginConfig(cfg);
  }

  function renderIcon(item) {
    if (item.iconDataUrl) {
      return `<img class="ql-ico-img" src="${esc(item.iconDataUrl)}" alt="" />`;
    }
    return ICONS[item.iconKey] || ICONS.app;
  }

  function render() {
    const sz = ctx.instance.size || "Small";
    const cap = CAPACITY_BY_SIZE[sz] || 4;
    const visibleItems = cfg.items.slice(0, cap);

    grid.innerHTML = visibleItems.map((item, idx) => `
      <button type="button" class="ql-tile" data-idx="${idx}" style="--ql-c:${esc(item.color || "#0a84ff")}"${sz === "Slim" ? ` title="${esc(item.name)}"` : ""}>
        ${renderIcon(item)}
        <span>${esc(item.name)}</span>
      </button>`).join("");

    // In Medium/Large, if user has fewer items than capacity, offer a subtle '+' tile
    if ((sz === "Medium" || sz === "Large") && visibleItems.length < cap) {
      grid.innerHTML += `
        <button type="button" class="ql-tile ql-add-tile">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
          <span>添加</span>
        </button>`;
    }

    if (managing) {
      mgrList.innerHTML = cfg.items.map((item, i) => `
        <div class="ql-m-card" data-idx="${i}" data-no-edit-hold="1" style="--ql-c:${esc(item.color || "#0a84ff")}">
          <button type="button" class="ql-m-del" data-del="${i}" aria-label="删除">
            <svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M3.8 3.8l6.4 6.4M10.2 3.8l-6.4 6.4"/></svg>
          </button>
          <div class="ql-m-ico">${renderIcon(item)}</div>
          <span class="ql-m-name">${esc(item.name)}</span>
        </div>`).join("");

      const activeTargets = new Set(cfg.items.map(x => String(x.target).toLowerCase()));
      presetsEl.innerHTML = PRESET_TOOLS
        .filter(p => !activeTargets.has(p.target.toLowerCase()))
        .map(p => `<button type="button" class="ql-pre-chip" data-pre="${p.id}">+ ${esc(p.name)}</button>`)
        .join("");
    }
  }

  grid.addEventListener("click", e => {
    const addTile = e.target.closest(".ql-add-tile");
    if (addTile) {
      e.stopPropagation();
      if (ctx.isEditing?.()) return;
      managing = true;
      mgrEl.classList.add("open");
      render();
      return;
    }
    const tile = e.target.closest(".ql-tile[data-idx]");
    if (!tile) return;
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    const item = cfg.items[Number(tile.dataset.idx)];
    if (item?.target) ctx.launch(item.target);
  });

  root.querySelector(".ql-gear").addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    managing = !managing;
    mgrEl.classList.toggle("open", managing);
    render();
  });

  root.querySelector(".ql-close-btn").addEventListener("click", e => {
    e.stopPropagation();
    managing = false;
    mgrEl.classList.remove("open");
  });

  root.querySelector(".ql-pick-btn").addEventListener("click", e => {
    e.stopPropagation();
    ctx.pickQuickLink?.();
  });

  root.querySelector(".ql-add-url").addEventListener("click", e => {
    e.stopPropagation();
    const name = inName.value.trim();
    const target = inUrl.value.trim();
    if (!name || !target) return;
    cfg.items.push({ id: "u_" + Date.now(), name, target, color: "#0a84ff", iconKey: "app" });
    inName.value = "";
    inUrl.value = "";
    persist();
    render();
  });

  let drag = null;

  function reindexMgrCards() {
    const cards = mgrList.querySelectorAll(".ql-m-card");
    cards.forEach((c, idx) => {
      c.dataset.idx = String(idx);
      const del = c.querySelector("button[data-del]");
      if (del) del.dataset.del = String(idx);
    });
  }

  function onDragMove(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved) {
      if (Math.hypot(dx, dy) < 4) return;
      drag.moved = true;
      drag.cardEl.classList.add("is-dragging");
      const ghost = drag.cardEl.cloneNode(true);
      ghost.classList.remove("is-dragging");
      ghost.classList.add("is-drag-ghost");
      ghost.style.width = `${drag.cardW}px`;
      ghost.style.height = `${drag.cardH}px`;
      mgrEl.appendChild(ghost);
      drag.ghostEl = ghost;
    }

    const mgrRect = mgrEl.getBoundingClientRect();
    drag.ghostEl.style.left = `${e.clientX - mgrRect.left - drag.offsetX}px`;
    drag.ghostEl.style.top = `${e.clientY - mgrRect.top - drag.offsetY}px`;

    const listRect = mgrList.getBoundingClientRect();
    if (e.clientY < listRect.top + 14) mgrList.scrollTop -= 6;
    else if (e.clientY > listRect.bottom - 14) mgrList.scrollTop += 6;

    const cards = [...mgrList.querySelectorAll(".ql-m-card")];
    let overIdx = -1;
    for (let i = 0; i < cards.length; i++) {
      const r = cards[i].getBoundingClientRect();
      if (e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
        overIdx = i;
        break;
      }
    }
    if (overIdx !== -1 && overIdx !== drag.curIdx) {
      const [movedItem] = cfg.items.splice(drag.curIdx, 1);
      cfg.items.splice(overIdx, 0, movedItem);
      const refNode = overIdx > drag.curIdx ? cards[overIdx].nextSibling : cards[overIdx];
      mgrList.insertBefore(drag.cardEl, refNode);
      drag.curIdx = overIdx;
      drag.changed = true;
      reindexMgrCards();
    }
  }

  function finishDrag(e) {
    if (!drag || (e && e.pointerId !== drag.pointerId)) return;
    window.removeEventListener("pointermove", onDragMove);
    window.removeEventListener("pointerup", finishDrag);
    window.removeEventListener("pointercancel", finishDrag);
    if (drag.ghostEl) drag.ghostEl.remove();
    drag.cardEl?.classList.remove("is-dragging");
    const changed = drag.changed;
    drag = null;
    if (changed) {
      persist();
      render();
    }
  }

  mgrList.addEventListener("pointerdown", e => {
    if (e.button !== 0) return;
    if (e.target.closest("button[data-del]")) return;
    const cardEl = e.target.closest(".ql-m-card[data-idx]");
    if (!cardEl) return;
    e.stopPropagation();
    e.preventDefault();
    const r = cardEl.getBoundingClientRect();
    drag = {
      pointerId: e.pointerId,
      curIdx: Number(cardEl.dataset.idx),
      startX: e.clientX,
      startY: e.clientY,
      offsetX: e.clientX - r.left,
      offsetY: e.clientY - r.top,
      cardW: r.width,
      cardH: r.height,
      cardEl,
      ghostEl: null,
      moved: false,
      changed: false
    };
    window.addEventListener("pointermove", onDragMove);
    window.addEventListener("pointerup", finishDrag);
    window.addEventListener("pointercancel", finishDrag);
  });

  mgrList.addEventListener("click", e => {
    e.stopPropagation();
    const delBtn = e.target.closest("button[data-del]");
    if (delBtn) {
      cfg.items.splice(Number(delBtn.dataset.del), 1);
      persist();
      render();
    }
  });

  presetsEl.addEventListener("click", e => {
    e.stopPropagation();
    const chip = e.target.closest("button[data-pre]");
    if (!chip) return;
    const found = PRESET_TOOLS.find(p => p.id === chip.dataset.pre);
    if (found && cfg.items.length < 16) {
      cfg.items.push({ ...found });
      persist();
      render();
    }
  });

  render();
  el.prepend(root);

  return {
    onResize() {
      render();
    },
    onQuickLinkPicked(picked) {
      if (!picked || !picked.target) return;
      cfg.items.push({
        id: "app_" + Date.now(),
        name: picked.name || "应用",
        target: picked.target,
        iconDataUrl: picked.iconDataUrl || null,
        color: "#0a84ff",
        iconKey: "app"
      });
      persist();
      render();
    },
    unmount() {
      finishDrag();
      root.remove();
    }
  };
}
