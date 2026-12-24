import { t } from "./i18n.js";

const corners = {
  TopLeft: "左上角", TopRight: "右上角",
  BottomLeft: "左下角", BottomRight: "右下角"
};

export function syncNotifyPosition(position) {
  const current = Object.hasOwn(corners, position) ? position : "TopRight";
  document.getElementById("notifyPositionLabel").textContent = t(corners[current]);
  for (const button of document.querySelectorAll("#segNotifyPos button")) {
    const selected = button.dataset.pos === current;
    button.classList.toggle("on", selected);
    button.setAttribute("aria-pressed", String(selected));
    button.title = t(corners[button.dataset.pos]);
  }
}
