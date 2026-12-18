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
const SUMMARY = {
  editRegion: "框选区域截图",
  editFullscreen: "截取全屏画面",
  scroll: "自动滚动拼接长图",
  record: "框选录制 GIF",
  pin: "固定最近截图"
};
const KEYS = {
  editRegion: "Alt+Shift+1",
  editFullscreen: "Alt+Shift+2",
  scroll: "Alt+Shift+3",
  record: "Alt+Shift+4",
  pin: "Alt+Shift+5"
};

export function mount(el, ctx) {
  el.classList.add("w-capture");
  el.dataset.size = ctx.instance.size;
  const wrap = document.createElement("div");
  wrap.className = "cap-wrap";
  wrap.innerHTML = `
    <div class="cap-grid">
      ${["editRegion", "editFullscreen", "scroll", "record", "pin"].map(action => `
        <button type="button" class="cap-btn${action === "editRegion" ? " primary" : ""}" data-action="${action}">
          <span class="cap-head"><span class="cap-ic">${ICONS[action]}</span><b class="cap-name">${FULL[action]}</b></span>
          ${KEYS[action] ? `<span class="cap-k">${KEYS[action]}</span>` : ""}
          <em class="cap-desc">${DESC[action]}</em>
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
  const isPreview = !!el.closest(".lib-prev-card");
  for (const button of buttons) {
    button.disabled = !isPreview && !ctx.capture;
    button.onclick = event => {
      event.stopPropagation();
      if (button.disabled) return;
      runAction(button.dataset.action);
    };
  }
  function applySize() {
    el.dataset.size = ctx.instance.size;
    // 紧凑尺寸使用短标签（避免“固定到桌面”被截断），大尺寸显示完整名称
    const isSlim = ctx.instance.size === "Slim";
    const labels = ctx.instance.size === "Small" ? SHORT : FULL;
    for (const button of buttons) {
      const act = button.dataset.action;
      const label = button.querySelector(".cap-name");
      if (label) label.textContent = labels[act] || FULL[act] || "";
      // 细尺寸看不到快捷键时补充提示快捷键；小/中/大界面已直接展示快捷键，悬停只显示简短概要
      button.removeAttribute("title");
      const summary = SUMMARY[act] || FULL[act] || "";
      button.dataset.m1Tip = isSlim && KEYS[act] ? `${summary} · ${KEYS[act]}` : summary;
    }
  }
  applySize();
  if (ctx.capture && !isPreview) ctx.capture("hotkeys", {});
  return {
    onResize() { applySize(); },
    onCaptureHotkey(msg) {
      if (msg && typeof msg.action === "string") runAction(msg.action === "systemRecording" ? "record" : msg.action);
    },
    onCaptureResult(result) {
      if (!Object.prototype.hasOwnProperty.call(FULL, result.action)) return;
      buttons.forEach(control => { control.disabled = !isPreview && !ctx.capture; });
      status.textContent = result.ok ? (result.message || "") : (result.message || "操作未完成");
    },
    unmount() {
      if (ctx.capture && !isPreview) ctx.capture("unmountHotkeys", {});
      el.classList.remove("w-capture");
      wrap.remove();
    }
  };
}
