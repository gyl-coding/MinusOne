// 屏幕取色插件：调用宿主原生取色（带放大镜），插件负责色卡展示、复制与历史。
const EYEDROPPER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M19.5 4.5a2.83 2.83 0 0 1 0 4L11 17l-4 1 1-4 8.5-8.5a2.83 2.83 0 0 1 4 0z"/><path d="M15 8l1.5 1.5"/></svg>';

export function mount(el, ctx) {
  el.classList.add("w-cp");
  el.dataset.size = ctx.instance.size;
  const cfg = ctx.getPluginConfig() || {};
  let current = typeof cfg.last === "string" && /^#[0-9A-Fa-f]{6}$/.test(cfg.last) ? cfg.last : "#0A84FF";
  let history = Array.isArray(cfg.history) ? cfg.history.slice(0, 24) : [];
  let status = "点击取色，移动放大预览";
  let pickTimer = 0;

  const wrap = document.createElement("div");
  wrap.className = "cp-wrap";
  wrap.innerHTML = `
    <div class="cp-row">
      <div class="cp-swatch" title="点击开始屏幕取色"></div>
      <div class="cp-info"><span class="cp-slim-title">取色器</span><button type="button" class="cp-hex" title="复制 HEX 色值">#0A84FF</button><span class="cp-rgb">RGB 10, 132, 255</span></div>
    </div>
    <button type="button" class="cp-pick" title="屏幕取色"><span class="cp-ic">${EYEDROPPER}</span><span class="cp-pick-txt">屏幕取色</span></button>
    <div class="cp-hist"></div>
    <div class="cp-status"></div>`;
  el.appendChild(wrap);

  const swatch = wrap.querySelector(".cp-swatch");
  const hexEl = wrap.querySelector(".cp-hex");
  const rgbEl = wrap.querySelector(".cp-rgb");
  const histEl = wrap.querySelector(".cp-hist");
  const statusEl = wrap.querySelector(".cp-status");
  const pickBtn = wrap.querySelector(".cp-pick");
  const pickTxt = wrap.querySelector(".cp-pick-txt");

  function setPickButton(text, cls) {
    pickTxt.textContent = text;
    pickBtn.title = text;
    pickBtn.classList.toggle("picking", cls === "picking");
    pickBtn.classList.toggle("done", cls === "done");
  }

  function render() {
    swatch.style.background = current;
    hexEl.textContent = current.toUpperCase();
    const h = current.replace("#", "");
    const r = parseInt(h.slice(0, 2), 16) || 0;
    const g = parseInt(h.slice(2, 4), 16) || 0;
    const b = parseInt(h.slice(4, 6), 16) || 0;
    rgbEl.textContent = `RGB ${r}, ${g}, ${b}`;
    statusEl.textContent = status;
    const size = ctx.instance.size;
    const max = size === "Large" ? 16 : size === "Medium" ? 8 : 4;
    histEl.querySelectorAll(".cp-chip").forEach(n => n.remove());
    history.slice(0, max).forEach(color => {
      const chip = document.createElement("button");
      chip.type = "button";
      chip.className = "cp-chip";
      chip.style.background = color;
      chip.title = color.toUpperCase();
      chip.addEventListener("click", e => {
        e.stopPropagation();
        current = color;
        ctx.copyText?.(color.toUpperCase());
        status = `已复制 ${color.toUpperCase()}`;
        render();
      });
      histEl.appendChild(chip);
    });
  }

  function scheduleReset() {
    clearTimeout(pickTimer);
    pickTimer = setTimeout(() => {
      setPickButton("屏幕取色", "");
    }, 2200);
  }

  function apply(msg) {
    clearTimeout(pickTimer);
    if (!msg.ok || !msg.hex) {
      setPickButton("屏幕取色", "");
      status = msg.message || "已取消取色";
      render();
      return;
    }
    const hex = msg.hex.toUpperCase();
    if (!/^#[0-9A-F]{6}$/.test(hex)) return;
    current = hex;
    history = [hex, ...history.filter(c => c.toUpperCase() !== hex)].slice(0, 24);
    ctx.savePluginConfig({ last: hex, history });
    status = msg.copied ? `已复制 ${hex}` : "剪贴板写入失败，点色值重试";
    hexEl.title = status;
    setPickButton(msg.copied ? `已复制 ${hex}` : hex, "done");
    scheduleReset();
    render();
  }

  function startPick() {
    if (ctx.isEditing?.() || !ctx.capture) return;
    clearTimeout(pickTimer);
    status = "移动鼠标选择颜色 · 单击确认 · Esc 取消";
    setPickButton("移动鼠标取色…", "picking");
    render();
    ctx.capture("color", {});
  }
  pickBtn.addEventListener("click", e => {
    e.stopPropagation();
    startPick();
  });
  swatch.addEventListener("click", e => {
    e.stopPropagation();
    startPick();
  });
  hexEl.addEventListener("click", e => {
    e.stopPropagation();
    ctx.copyText?.(current.toUpperCase());
    status = `已复制 ${current.toUpperCase()}`;
    render();
  });

  render();
  return {
    onResize() {
      el.dataset.size = ctx.instance.size;
      render();
    },
    onCaptureResult(msg) { if (msg.action === "color") apply(msg); },
    onCaptureHotkey(msg) { if (msg && msg.action === "color") startPick(); },
    unmount() {
      clearTimeout(pickTimer);
      el.classList.remove("w-cp");
      wrap.remove();
    }
  };
}
