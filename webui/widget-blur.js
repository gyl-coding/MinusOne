// 两个设置页共用滑块，松手时立即保存最终值。
export function bindWidgetBlur(state, postHost, schedule) {
  const slider = document.getElementById("rngWidgetBlur");
  const transparency = document.getElementById("rngWidgetTrans");
  const label = document.getElementById("lblWidgetBlur");
  let timer, pending;
  function sync() {
    // 拖动时忽略较早的设置回传，避免滑块跳回旧值。
    const level = pending ?? Math.max(0, Math.min(100, Math.round(Number(state.settings.widgetBackgroundBlur) || 0)));
    for (const control of [slider, transparency]) {
      control.disabled = !state.settings.transparentBackground;
      control.closest(".st-card, .ctl-row")?.classList.toggle("is-disabled", control.disabled);
    }
    slider.value = String(level);
    label.textContent = level + "%";
    slider.style.setProperty("--pct", level + "%");
    schedule?.(level);
  }
  function save() {
    clearTimeout(timer);
    const value = pending ?? slider.valueAsNumber;
    pending = undefined;
    postHost({ type: "setWidgetBackgroundBlur", value });
  }
  slider.addEventListener("input", () => {
    pending = state.settings.widgetBackgroundBlur = slider.valueAsNumber;
    sync();
    clearTimeout(timer);
    timer = setTimeout(save, 60);
  });
  slider.addEventListener("change", save);
  return sync;
}

// 只向系统合成器传递可见卡片和按钮的物理像素坐标。静止时不轮询。
export function trackBlurRegions(panel, viewport, grid, postHost) {
  const groupPills = ".ntf-group.is-expanded:not(.is-closing) .ntf-grp-bar:not(.is-fading) :is(.ntf-grp-name, .ntf-grp-btn)";
  const surfaces = `:scope > .widget:not(.is-stack-hidden), .board-actions .ba-btn:not(.primary), .ntf-clear-all-btn, ${groupPills}`;
  const tracked = ".widget, .board-actions, .ba-btn, .ntf-host, .ntf-clear-bar, .ntf-clear-all-btn, .ntf-groups-viewport, .ntf-group, .ntf-expand-box, .ntf-expand-inner, .ntf-grp-bar, .ntf-grp-btn";
  let level = 0, frame = 0, last = "", animateUntil = 0;
  let scrollRange = null, offsetY = 0;
  function draw(force = false) {
    frame = 0;
    // 全屏遮挡不是关闭侧栏。保留最后一帧，避免切回桌面时先露出清晰背景。
    if (document.hidden && !force) return;
    const scrollTop = viewport.scrollTop;
    if (scrollRange && devicePixelRatio === scrollRange.scale) {
      const dy = scrollRange.top - scrollTop;
      if (dy > scrollRange.min && dy < scrollRange.max) {
        const next = Math.round(dy * devicePixelRatio);
        if (next !== offsetY) {
          offsetY = next;
          postHost({ type: "widgetBlurScroll", offsetY });
        }
        return;
      }
    }
    scrollRange = null;
    const rects = [];
    if (level && document.body.dataset.widgetTransparent === "1") {
      // 桌面卡片由自身绘制模糊壁纸，侧滑以及无壁纸时继续走原生背景画刷。
      const cachedDesktop = document.body.dataset.desktopResting === "1" &&
        document.body.dataset.desktopTexture === "1";
      const clip = viewport.getBoundingClientRect();
      // 下一张卡片进入或离开视口前，所有普通卡片共享同一个垂直位移。
      let min = -Infinity, max = Infinity;
      let movable = performance.now() >= animateUntil;
      for (const el of grid.querySelectorAll(surfaces)) {
        if ((cachedDesktop || document.body.dataset.widgetGlass === "0") && el.classList.contains("widget")) continue;
        // 自动隐藏和清除通知时，透明度动画施加在按钮的父容器上。
        if (el.matches("button") && getComputedStyle(el.parentElement).opacity === "0") continue;
        const b = el.getBoundingClientRect();
        if (!b.width || !b.height || b.right <= 0 || b.left >= innerWidth) continue;
        // 吸顶标题和悬浮底栏独立定位，仍需逐帧跟踪。
        if (el.closest(".ntf-grp-bar") || (panel.dataset.dockFloat === "1" && el.matches(".ba-btn"))) movable = false;
        if (b.bottom <= clip.top) {
          max = Math.min(max, clip.top - b.bottom);
          continue;
        }
        if (b.top >= clip.bottom) {
          min = Math.max(min, clip.bottom - b.top);
          continue;
        }
        min = Math.max(min, clip.top - b.bottom);
        max = Math.min(max, clip.bottom - b.top);
        // 展开标题可能被通知列表单独裁剪，不让模糊残留在列表外。
        const list = el.closest(".ntf-groups-viewport.is-scrollable");
        if (list) {
          const bounds = list.getBoundingClientRect();
          if (b.top < bounds.top || b.bottom > bounds.bottom) continue;
        }
        const style = getComputedStyle(el);
        if (style.visibility === "hidden" || style.opacity === "0") continue;
        const radius = Math.min(parseFloat(style.borderTopLeftRadius) || 0, b.width / 2, b.height / 2);
        rects.push([b.x, b.y, b.width, b.height, radius].map(v => Math.round(v * devicePixelRatio)));
      }
      if (movable && rects.length) scrollRange = { top: scrollTop, min, max, scale: devicePixelRatio };
    }
    const key = JSON.stringify([level, rects]);
    if (key !== last || offsetY !== 0) {
      offsetY = 0;
      last = key;
      postHost({ type: "widgetBlurRegions", level, rects });
    }
    if (performance.now() < animateUntil) schedule();
  }
  function schedule() {
    if (!frame && !document.hidden && (level || last)) frame = requestAnimationFrame(() => draw());
  }
  function invalidate() {
    scrollRange = null;
    schedule();
  }
  function animate(e) {
    if (e.propertyName === "box-shadow" || e.propertyName.startsWith("background") || e.propertyName === "color") return;
    if (!level || (e.target !== panel && e.target !== grid && !e.target.matches(tracked))) return;
    animateUntil = performance.now() + 550;
    invalidate();
  }
  panel.addEventListener("transitionrun", animate);
  panel.addEventListener("transitionend", invalidate);
  viewport.addEventListener("scroll", e => {
    if (e.target === viewport) schedule();
    else if (e.target.matches(".ntf-groups-viewport")) invalidate();
  }, { passive: true, capture: true });
  window.addEventListener("resize", () => {
    // 两列切回四列时，原生窗口尺寸通知可能晚于恢复消息。
    if (document.hidden && document.body.dataset.desktopResting === "1") flush();
    else invalidate();
  });
  // 桌面被全屏应用盖住时，WebView 会暂停动画帧。恢复布局不能等到下次可见再提交。
  function flush() {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    scrollRange = null;
    if (level || last) draw(true);
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) flush();
  });
  const observer = new MutationObserver(records => {
    if (level && records.some(({ target }) => target === document.body || target === grid || target === panel || target.matches(tracked))) invalidate();
  });
  const attrs = { attributes: true, attributeFilter: ["style", "class"] };
  observer.observe(panel, { attributes: true, attributeFilter: ["style", "class", "data-dock-float"] });
  observer.observe(document.body, { attributes: true, attributeFilter: ["data-bottom-bar", "data-edit-trigger", "data-license", "data-widget-transparent", "data-widget-glass", "data-desktop-resting", "data-desktop-texture"] });
  observer.observe(grid, { ...attrs, childList: true, subtree: true });
  return {
    setLevel(value) {
      level = value;
      document.body.style.setProperty("--desktop-blur-mix", String(level / 100));
      document.body.dataset.desktopBlur = level > 0 ? "1" : "0";
      invalidate();
    },
    flush
  };
}
