import { installDomTranslator, setLanguage, t } from "./i18n.js";

// MinusOne 固定贴图窗口：仅通过 host_message 与原生宿主通信，无 eval、无远端脚本。
const params = new URLSearchParams(location.search);
const initLang = params.get("lang");
if (initLang) setLanguage(initLang);
document.title = t("MinusOne 截图固定");
window.__M1_SET_LANG__ = lang => {
  setLanguage(lang);
  document.title = t("MinusOne 截图固定");
};
installDomTranslator(document.body);
const label = params.get("label") || "";
const name = params.get("image") || "";
const img = document.getElementById("img");
window.__TAURI__.core.invoke("capture_image_data", { name })
  .then(url => { img.src = url; })
  .catch(error => { img.alt = String(error); });

function post(msg) {
  const invoke = window.__TAURI__?.core?.invoke || window.__TAURI_INTERNALS__?.invoke;
  if (invoke) invoke("host_message", { msg }).catch(() => {});
}

document.getElementById("close").addEventListener("click", () => {
  post({ type: "captureAction", action: "pinClose", path: label });
});

let onTop = true;
const topButton = document.getElementById("top");
function renderTop() {
  topButton.textContent = onTop ? "取消置顶" : "置顶";
  topButton.title = onTop ? "取消置顶，让贴图留在桌面上" : "置顶显示在其它窗口之上";
}
renderTop();
topButton.addEventListener("click", () => {
  onTop = !onTop;
  renderTop();
  post({ type: "captureAction", action: "pinToggle", path: label, top: onTop });
});

document.getElementById("bar").addEventListener("pointerdown", event => {
  if (event.button === 0 && !event.target.closest("button")) {
    post({ type: "captureAction", action: "pinDrag", path: label });
  }
});
img.draggable = false;
img.addEventListener("dblclick", () => post({ type: "captureAction", action: "pinClose", path: label }));
img.parentElement.addEventListener("wheel", event => {
  if (!event.deltaY) return;
  event.preventDefault();
  post({ type: "captureAction", action: event.deltaY < 0 ? "pinZoomIn" : "pinZoomOut", path: label });
}, { passive: false });
window.addEventListener("keydown", event => {
  if (event.key === "Escape") post({ type: "captureAction", action: "pinClose", path: label });
});