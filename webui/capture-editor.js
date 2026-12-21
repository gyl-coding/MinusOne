import { installDomTranslator, setLanguage, t } from "./i18n.js";

const initLang = new URLSearchParams(location.search).get("lang");
if (initLang) setLanguage(initLang);
document.title = t("MinusOne 截图标注");
window.__M1_SET_LANG__ = lang => {
  setLanguage(lang);
  document.title = t("MinusOne 截图标注");
};
if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => installDomTranslator(document.body), { once: true });
} else {
  installDomTranslator(document.body);
}

const canvas = document.querySelector("canvas");
const context = canvas.getContext("2d", { willReadFrequently: true });
const status = document.querySelector("#status");
const color = document.querySelector("#color");
const text = document.querySelector("#text");
const undo = document.querySelector("#undo");
const redo = document.querySelector("#redo");
const topToggle = document.querySelector("#topToggle");
const tools = [...document.querySelectorAll("[data-tool]")];
const actions = [...document.querySelectorAll("[data-action]")];
const image = new Image();
const thumbnail = document.createElement("canvas");
const marks = [];
const undone = [];
let activeTool = "box";
let draft;
let ready = false;
let busy = false;

function point(event) {
  const box = canvas.getBoundingClientRect();
  return {
    x: Math.max(0, Math.min(canvas.width, (event.clientX - box.left) * canvas.width / box.width)),
    y: Math.max(0, Math.min(canvas.height, (event.clientY - box.top) * canvas.height / box.height))
  };
}

function draw(mark) {
  const { from, to, path, tool } = mark;
  const width = Math.abs(to.x - from.x);
  const height = Math.abs(to.y - from.y);
  const left = Math.min(to.x, from.x);
  const top = Math.min(to.y, from.y);
  context.save();
  context.strokeStyle = context.fillStyle = mark.color;
  context.lineWidth = Math.max(3, Math.round(canvas.width / 450));
  context.lineCap = context.lineJoin = "round";
  context.beginPath();
  switch (tool) {
    case "box": context.rect(left, top, width, height); break;
    case "ellipse": context.ellipse(left + width / 2, top + height / 2, width / 2, height / 2, 0, 0, Math.PI * 2); break;
    case "arrow": {
      const angle = Math.atan2(to.y - from.y, to.x - from.x);
      const head = Math.min(context.lineWidth * 5, Math.hypot(width, height) / 2);
      context.moveTo(from.x, from.y);
      context.lineTo(to.x, to.y);
      for (const side of [-1, 1]) {
        context.moveTo(to.x, to.y);
        context.lineTo(to.x - head * Math.cos(angle + side * Math.PI / 6),
          to.y - head * Math.sin(angle + side * Math.PI / 6));
      }
      break;
    }
    case "eraser":
    case "pen":
      if (tool === "eraser") {
        context.globalCompositeOperation = "destination-out";
        context.lineWidth *= 5;
      }
      context.moveTo(from.x, from.y);
      for (const p of path) context.lineTo(p.x, p.y);
      break;
    case "text":
      context.font = `${Math.max(18, context.lineWidth * 6)}px "Segoe UI", "Microsoft YaHei UI", sans-serif`;
      context.textBaseline = "top";
      context.fillText(mark.text, from.x, from.y);
      break;
    case "mosaic":
      if (width >= 1 && height >= 1) {
        thumbnail.width = Math.max(1, Math.round(width / 14));
        thumbnail.height = Math.max(1, Math.round(height / 14));
        thumbnail.getContext("2d").drawImage(canvas, left, top, width, height,
          0, 0, thumbnail.width, thumbnail.height);
        context.imageSmoothingEnabled = false;
        context.drawImage(thumbnail, left, top, width, height);
      }
      break;
  }
  context.stroke();
  context.restore();
  if (tool === "eraser") {
    context.save();
    context.globalCompositeOperation = "destination-over";
    context.drawImage(image, 0, 0);
    context.restore();
  }
}

function render() {
  context.clearRect(0, 0, canvas.width, canvas.height);
  context.drawImage(image, 0, 0);
  for (const mark of marks) draw(mark);
  if (draft) draw(draft);
  undo.disabled = !marks.length;
  redo.disabled = !undone.length;
}

function keep(mark) {
  marks.push(mark);
  undone.length = 0;
  render();
}

for (const button of tools) {
  button.setAttribute("aria-pressed", String(button.dataset.tool === activeTool));
  button.onclick = () => {
    activeTool = button.dataset.tool;
    for (const control of tools) control.setAttribute("aria-pressed", String(control === button));
    text.hidden = activeTool !== "text";
    if (!text.hidden) text.focus();
  };
}
undo.onclick = () => { if (marks.length) { undone.push(marks.pop()); render(); } };
redo.onclick = () => { if (undone.length) { marks.push(undone.pop()); render(); } };

canvas.onpointerdown = event => {
  if (!ready || busy || event.button !== 0) return;
  const from = point(event);
  const mark = { tool: activeTool, color: color.value, from, to: from, path: [], text: text.value.trim() };
  if (activeTool === "text") {
    if (mark.text) keep(mark);
    else text.focus();
    return;
  }
  draft = mark;
  canvas.setPointerCapture(event.pointerId);
};
canvas.onpointermove = event => {
  if (!draft) return;
  draft.to = point(event);
  if (draft.tool === "pen" || draft.tool === "eraser") draft.path.push(draft.to);
  render();
};
canvas.onpointerup = event => {
  if (!draft) return;
  const mark = draft;
  draft = undefined;
  mark.to = point(event);
  if (mark.tool === "pen" || mark.tool === "eraser") mark.path.push(mark.to);
  keep(mark);
};
canvas.onlostpointercapture = () => {
  if (draft) { draft = undefined; render(); }
};

async function output(action) {
  if (busy || (action !== "close" && !ready)) return;
  busy = true;
  status.textContent = "";
  try {
    await window.__TAURI__.core.invoke("edited_capture", {
      action,
      png: action === "close" ? null : canvas.toDataURL("image/png").split(",")[1]
    });
  } catch (error) {
    status.textContent = String(error);
  } finally {
    busy = false;
  }
}

let isAlwaysOnTop = false;
if (topToggle) {
  topToggle.onclick = async () => {
    const next = !isAlwaysOnTop;
    try {
      await window.__TAURI__.core.invoke("edited_capture", {
        action: next ? "topOn" : "topOff",
        png: null
      });
      isAlwaysOnTop = next;
      topToggle.setAttribute("aria-pressed", String(isAlwaysOnTop));
      topToggle.title = isAlwaysOnTop ? "取消窗口置顶" : "窗口置顶";
    } catch (error) {
      status.textContent = String(error);
    }
  };
}

for (const button of actions) button.onclick = () => output(button.dataset.action);
window.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    if (event.target === text) { text.blur(); return; }
    return output("close");
  }
  if (!event.ctrlKey || event.target === text) return;
  const key = event.key.toLowerCase();
  if (key === "z" || key === "y") {
    event.preventDefault();
    (key === "y" || event.shiftKey ? redo : undo).click();
  }
  const action = { c: "copy", s: "save", t: "pin" }[key];
  if (action) { event.preventDefault(); output(action); }
});

function notifyEditorReady() {
  window.__TAURI__?.core?.invoke("edited_capture", { action: "ready", png: null }).catch(() => {});
}

image.onload = () => {
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  ready = true;
  render();
  notifyEditorReady();
};
image.onerror = () => {
  status.textContent = "无法打开截图";
  notifyEditorReady();
};
const name = new URLSearchParams(location.search).get("image") || "";
window.__TAURI__.core.invoke("capture_image_data", { name })
  .then(url => { image.src = url; })
  .catch(error => {
    status.textContent = String(error);
    notifyEditorReady();
  });
