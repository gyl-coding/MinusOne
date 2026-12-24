import { t } from "./i18n.js";

export function bindLayoutReset(postHost) {
  const button = document.getElementById("btnRestoreLayout");
  const status = document.getElementById("layoutRestoreStatus");
  const hint = button.classList.contains("upd-btn") ? "组件与列数" : "恢复默认组件、尺寸和排列，保留插件数据";
  let timer;
  button.addEventListener("click", () => {
    clearTimeout(timer);
    button.disabled = true;
    postHost({ type: "restoreDefaultLayout" });
  });
  return ok => {
    button.disabled = false;
    clearTimeout(timer);
    status.textContent = t(ok ? "已恢复默认排列" : "排列保存失败");
    timer = setTimeout(() => { status.textContent = t(hint); }, 2400);
  };
}
