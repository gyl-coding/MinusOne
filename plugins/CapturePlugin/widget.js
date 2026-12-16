// 截图工具：调用宿主原生截图 / 自动滚动长截图 / GIF 录屏，并负责按钮状态与结果提示。
const FULL = {
  editRegion: "截图",
  editFullscreen: "全屏",
  scroll: "滚动截图",
  record: "录屏",
  pin: "固定到桌面"
};
const SHORT = {
  editRegion: "截图",
  editFullscreen: "全屏",
  scroll: "滚动",
  record: "录屏",
  pin: "贴图"
};
const ICONS = {
  editRegion: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M6 2v14a2 2 0 0 0 2 2h14"/><path d="M18 22V8a2 2 0 0 0-2-2H2"/></svg>',
  editFullscreen: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="14" rx="2"/><path d="M8 21h8M12 18v3"/></svg>',
  scroll: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="3" width="12" height="18" rx="2"/><path d="M12 8v8M9 13l3 3 3-3"/></svg>',
  record: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="14" height="12" rx="2"/><path d="M16 10l6-3v10l-6-3z"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 17v5"/><path d="M9 3h6l-1 7 3 3v2H7v-2l3-3z"/></svg>'
};
const DESC = {
  editRegion: "框选区域并标注",
  editFullscreen: "截取整个桌面",
  scroll: "自动滚动无缝拼接",
  record: "录制本地 GIF 动图",
  pin: "固定最近截图到桌面"
};
const TITLES = {
  editRegion: "F1 · 框选区域截图，并进入标注 / 复制 / 保存 / 固定到桌面",
  editFullscreen: "F2 · 截取整个桌面，并进入标注 / 固定到桌面",
  scroll: "F3 · 框选区域后自动滚动页面并无缝拼接成长截图（Enter 提前完成 / Esc 取消）",
  record: "F4 · 框选区域录制本地 GIF 动图（不依赖系统录屏 / 截图工具）",
  pin: "F5 · 把最近一次截图固定为桌面贴图窗口"
};
const KEYS = { editRegion: "F1", editFullscreen: "F2", scroll: "F3", record: "F4", pin: "F5" };

export function mount(el, ctx) {
  el.classList.add("w-capture");
  el.dataset.size = ctx.instance.size;
  const wrap = document.createElement("div");
  wrap.className = "cap-wrap";
  wrap.innerHTML = `
    <div class="cap-grid">
      ${["editRegion", "editFullscreen", "scroll", "record", "pin"].map(action => `
        <button type="button" class="cap-btn${action === "editRegion" ? " primary" : ""}" data-action="${action}" title="${TITLES[action]}">
          <span class="cap-ic">${ICONS[action]}</span>
          <span class="cap-txt"><span class="cap-lab"><b>${FULL[action]}</b>${KEYS[action] ? `<span class="cap-k">${KEYS[action]}</span>` : ""}</span><em>${DESC[action]}</em></span>
        </button>`).join("")}
    </div>
    <div class="cap-status" role="status"></div>`;
  el.appendChild(wrap);
  const buttons = [...wrap.querySelectorAll("button")];
  const status = wrap.querySelector(".cap-status");
  function runAction(action) {
    if (!ctx.capture || !Object.prototype.hasOwnProperty.call(FULL, action)) return;
    if (ctx.isEditing?.()) return;
    buttons.forEach(control => { control.disabled = true; });
    status.textContent = "";
    ctx.capture(action, {});
  }
  for (const button of buttons) {
    button.disabled = !ctx.capture;
    button.onclick = event => {
      event.stopPropagation();
      if (button.disabled) return;
      runAction(button.dataset.action);
    };
  }
  function applySize() {
    el.dataset.size = ctx.instance.size;
    // 紧凑尺寸使用短标签（避免“固定到桌面”被截断），大尺寸显示完整名称
    const labels = ctx.instance.size === "Small" ? SHORT : FULL;
    for (const button of buttons) {
      const label = button.querySelector(".cap-txt b");
      if (label) label.textContent = labels[button.dataset.action] || FULL[button.dataset.action] || "";
    }
  }
  applySize();
  if (ctx.capture) ctx.capture("hotkeys", {});
  return {
    onResize() { applySize(); },
    onCaptureHotkey(msg) {
      if (msg && typeof msg.action === "string") runAction(msg.action === "systemRecording" ? "record" : msg.action);
    },
    onCaptureResult(result) {
      if (!Object.prototype.hasOwnProperty.call(FULL, result.action)) return;
      buttons.forEach(control => { control.disabled = !ctx.capture; });
      status.textContent = result.ok ? (result.message || "") : (result.message || "操作未完成");
    },
    unmount() {
      el.classList.remove("w-capture");
      wrap.remove();
    }
  };
}
