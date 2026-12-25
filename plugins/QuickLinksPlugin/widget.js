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


  const root = document.createElement("div");
  root.className = "ql-wrap";
  root.innerHTML = `
    <div class="ql-grid"></div>
    `;

  const grid = root.querySelector(".ql-grid");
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

  }

  grid.addEventListener("click", e => {
    const addTile = e.target.closest(".ql-add-tile");
    if (addTile) {
      e.stopPropagation();
      if (ctx.isEditing?.()) return;
      ctx.openSettings?.();
      return;
    }
    const tile = e.target.closest(".ql-tile[data-idx]");
    if (!tile) return;
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    const item = cfg.items[Number(tile.dataset.idx)];
    if (item?.target) ctx.launch(item.target);
  });

  render();
  el.prepend(root);

  return {
    onConfigUpdated(next) {
      if (Array.isArray(next.items)) cfg.items = next.items;
      render();
    },
    onResize() {
      render();
    },
    unmount() {
      root.remove();
    }
  };
}
