// 10 100%-native user-mode Windows switches & actions (zero ms-settings redirects, zero UAC!)
const ALL_SWITCHES = [
  {
    id: "mute",
    name: "系统静音",
    short: "静音",
    isToggle: true,
    isOn: sw => !!sw.isMuted,
    sub: sw => (sw.isMuted ? "已静音" : "正常发声"),
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M11 5L6 9H2v6h4l5 4V5z"/><path d="M22 9l-6 6M16 9l6 6"/></svg>'
  },
  {
    id: "keepAwake",
    name: "防休眠常亮",
    short: "防休眠",
    isToggle: true,
    isOn: sw => !!sw.keepAwake,
    sub: sw => (sw.keepAwake ? "保持常亮" : "默认策略"),
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M17 8h1a4 4 0 1 1 0 8h-1"/><path d="M3 8h14v9a4 4 0 0 1-4 4H7a4 4 0 0 1-4-4V8z"/><path d="M6 2v3M10 2v3M14 2v3"/></svg>'
  },
  {
    id: "wifi",
    name: "Wi-Fi",
    short: "Wi-Fi",
    isToggle: true,
    isOn: sw => !!sw.wifiOn,
    sub: sw => (sw.wifiOn ? "已开启" : "已关闭"),
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M3 9c5-4.6 13-4.6 18 0M6 12.6c3.4-3 8.6-3 12 0M9.2 16.2c1.7-1.4 3.9-1.4 5.6 0"/><circle cx="12" cy="19.4" r="1.1" fill="currentColor" stroke="none"/></svg>'
  },
  {
    id: "bluetooth",
    name: "蓝牙",
    short: "蓝牙",
    isToggle: true,
    isOn: sw => !!sw.bluetoothOn,
    sub: sw => (sw.bluetoothOn ? "已开启" : "已关闭"),
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7l10 10-5 4V3l5 4L7 17"/></svg>'
  },
  {
    id: "systemDark",
    name: "系统深色",
    short: "深色",
    isToggle: true,
    isOn: sw => !!sw.systemDarkMode,
    sub: sw => (sw.systemDarkMode ? "深色模式" : "浅色模式"),
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z"/></svg>'
  },
  {
    id: "cleanMemory",
    name: "清理内存",
    short: "清内存",
    isToggle: false,
    isOn: () => false,
    sub: () => "一键释放",
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M13 3L4 14h8l-1 7 9-11h-8l1-7z"/></svg>'
  },
  {
    id: "lockScreen",
    name: "一键锁屏",
    short: "锁屏",
    isToggle: false,
    isOn: () => false,
    sub: () => "立即锁定",
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>'
  },
  {
    id: "sleep",
    name: "电脑睡眠",
    short: "睡眠",
    isToggle: false,
    needsConfirm: true,
    isOn: () => false,
    sub: () => "双击确认",
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M12 3v3M12 18v3M4.93 4.93l2.12 2.12M16.95 16.95l2.12 2.12M3 12h3M18 12h3"/><circle cx="12" cy="12" r="4"/></svg>'
  },
  {
    id: "hibernate",
    name: "电脑休眠",
    short: "休眠",
    isToggle: false,
    needsConfirm: true,
    isOn: () => false,
    sub: sw => (sw.hibernateAvailable === false ? "系统未启用" : "存盘休眠"),
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M9 10h6l-6 4h6"/></svg>'
  },
  {
    id: "shutdown",
    name: "关闭电脑",
    short: "关机",
    isToggle: false,
    needsConfirm: true,
    danger: true,
    isOn: () => false,
    sub: () => "需二次确认",
    svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M12 2v10"/><path d="M18.36 6.64a9 9 0 1 1-12.73 0"/></svg>'
  }
];

const DEFAULT_ENABLED_IDS = [
  "mute", "keepAwake", "wifi", "bluetooth",
  "systemDark", "cleanMemory", "lockScreen", "sleep",
  "hibernate", "shutdown"
];

const CAP_BY_SIZE = { Slim: 4, Small: 4, Medium: 8, Large: 10 };

export function mount(el, ctx) {
  el.classList.add("w-short");
  const saved = ctx.getPluginConfig();
  const cfg = (saved && Array.isArray(saved.enabledIds) && saved.enabledIds.length)
    ? saved
    : { enabledIds: [...DEFAULT_ENABLED_IDS] };

  let managing = false;
  let pendingConfirmId = "";
  let confirmTimer = null;
  let statusText = "";
  let statusTimer = null;

  const root = document.createElement("div");
  root.className = "sc-wrap";
  root.innerHTML = `
    <button type="button" class="w-mini-gear sc-gear" title="选择与排序要显示的快捷开关">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
    </button>
    <div class="sc-grid"></div>
    <div class="sc-toast"></div>
    <div class="sc-mgr">
      <div class="sc-mgr-head">
        <b>选择快捷开关（点击勾选 / ↑前移）</b>
        <button type="button" class="sc-mgr-done">完成</button>
      </div>
      <div class="sc-mgr-list"></div>
    </div>`;

  const grid = root.querySelector(".sc-grid");
  const toastEl = root.querySelector(".sc-toast");
  const mgrEl = root.querySelector(".sc-mgr");
  const mgrList = root.querySelector(".sc-mgr-list");

  function showToast(msg) {
    statusText = msg || "";
    toastEl.textContent = statusText;
    toastEl.classList.toggle("show", !!statusText);
    if (statusTimer) clearTimeout(statusTimer);
    if (statusText) {
      statusTimer = setTimeout(() => {
        toastEl.classList.remove("show");
      }, 2500);
    }
  }

  function render() {
    const sw = ctx.getSwitches?.() || {};
    const sz = ctx.instance.size || "Small";
    const cap = CAP_BY_SIZE[sz] || 4;

    const ordered = cfg.enabledIds
      .map(id => ALL_SWITCHES.find(s => s.id === id))
      .filter(Boolean)
      .slice(0, cap);

    grid.innerHTML = ordered.map(def => {
      const on = def.isOn(sw);
      const confirming = pendingConfirmId === def.id;
      const cls = [
        "sc",
        on ? "on" : "",
        def.danger ? "danger" : "",
        confirming ? "confirm" : ""
      ].filter(Boolean).join(" ");
      const label = confirming ? "再点确认" : (sz === "Large" ? def.name : def.short);
      const sub = confirming ? "3秒后取消" : def.sub(sw);
      return `<button type="button" class="${cls}" data-act="${def.id}" title="${def.name}（${sub}）">
        <span class="sc-ic">${def.svg}</span>
        <span class="sc-txt">
          <b>${label}</b>
          <em>${sub}</em>
        </span>
      </button>`;
    }).join("");

    if (managing) {
      const enabledSet = new Set(cfg.enabledIds);
      const allOrdered = [
        ...cfg.enabledIds.map(id => ALL_SWITCHES.find(s => s.id === id)).filter(Boolean),
        ...ALL_SWITCHES.filter(s => !enabledSet.has(s.id))
      ];
      mgrList.innerHTML = allOrdered.map(def => {
        const idx = cfg.enabledIds.indexOf(def.id);
        const checked = idx >= 0;
        return `<div class="sc-m-row${checked ? " on" : ""}">
          <button type="button" class="sc-m-chk" data-toggle="${def.id}">
            <i>${checked ? "✓" : ""}</i><span>${def.name}</span>
          </button>
          ${checked && idx > 0 ? `<button type="button" class="sc-m-up" data-up="${idx}" title="前移">↑</button>` : ""}
        </div>`;
      }).join("");
    }
  }

  grid.addEventListener("click", e => {
    const btn = e.target.closest("button[data-act]");
    if (!btn || ctx.isEditing?.()) return;
    e.stopPropagation();
    const actId = btn.dataset.act;
    const def = ALL_SWITCHES.find(s => s.id === actId);
    if (!def) return;

    if (def.needsConfirm && pendingConfirmId !== actId) {
      pendingConfirmId = actId;
      if (confirmTimer) clearTimeout(confirmTimer);
      confirmTimer = setTimeout(() => {
        pendingConfirmId = "";
        render();
      }, 3000);
      render();
      return;
    }

    pendingConfirmId = "";
    if (confirmTimer) { clearTimeout(confirmTimer); confirmTimer = null; }
    ctx.execSystemSwitch?.(actId);
  });

  root.querySelector(".sc-gear").addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    managing = !managing;
    mgrEl.classList.toggle("open", managing);
    render();
  });

  root.querySelector(".sc-mgr-done").addEventListener("click", e => {
    e.stopPropagation();
    managing = false;
    mgrEl.classList.remove("open");
  });

  mgrList.addEventListener("click", e => {
    e.stopPropagation();
    const tog = e.target.closest("button[data-toggle]");
    if (tog) {
      const id = tog.dataset.toggle;
      const idx = cfg.enabledIds.indexOf(id);
      if (idx >= 0) {
        if (cfg.enabledIds.length > 1) cfg.enabledIds.splice(idx, 1);
      } else {
        cfg.enabledIds.push(id);
      }
      ctx.savePluginConfig(cfg);
      render();
      return;
    }
    const up = e.target.closest("button[data-up]");
    if (up) {
      const idx = Number(up.dataset.up);
      if (idx > 0) {
        const tmp = cfg.enabledIds[idx - 1];
        cfg.enabledIds[idx - 1] = cfg.enabledIds[idx];
        cfg.enabledIds[idx] = tmp;
        ctx.savePluginConfig(cfg);
        render();
      }
    }
  });

  render();
  el.prepend(root);

  return {
    updateTelemetry() {
      render();
    },
    onSwitchesUpdated(_sw, msg) {
      if (msg?.message) showToast(msg.message);
      render();
    },
    onResize() {
      render();
    },
    unmount() {
      if (confirmTimer) clearTimeout(confirmTimer);
      if (statusTimer) clearTimeout(statusTimer);
      root.remove();
    }
  };
}
