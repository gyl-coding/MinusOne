import { getPluginLocalizedMeta, t } from "./i18n.js";

// 只渲染清单中的字段，不导入插件脚本。两种设置入口共用相同的消息协议。
export function createPluginSettings(postHost, panelState = null) {
  const host = document.getElementById("pluginSettings");
  const status = document.getElementById("pluginSettingsStatus");
  let groups = [];
  const element = (tag, cls, text) => {
    const node = document.createElement(tag);
    node.className = cls;
    if (text) node.textContent = text;
    return node;
  };

  function confirmSwitch(name, field, row, save) {
    const dialog = element("dialog", "plugin-confirm");
    const title = element("h3", "", name + " · " + t(field.label));
    title.id = "plugin-confirm-title";
    const description = element("p", "", t(field.confirmOnEnable));
    description.id = "plugin-confirm-text";
    dialog.setAttribute("aria-labelledby", title.id);
    dialog.setAttribute("aria-describedby", description.id);
    const actions = element("div", "plugin-confirm-actions");
    const cancel = element("button", "", t("取消"));
    const accept = element("button", "plugin-confirm-accept", t("开启"));
    actions.append(cancel, accept);
    dialog.append(title, description, actions);
    document.body.append(dialog);
    cancel.onclick = () => dialog.close();
    accept.onclick = () => dialog.close("enable");
    dialog.addEventListener("click", event => {
      if (event.target !== dialog) return;
      const r = dialog.getBoundingClientRect();
      if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close();
    });
    dialog.addEventListener("close", () => {
      dialog.remove();
      if (!row.isConnected) return;
      row.focus({ preventScroll: true });
      if (dialog.returnValue === "enable") save();
    }, { once: true });
    dialog.showModal();
  }

  function render() {
    const active = document.activeElement;
    const focusIndex = [...host.querySelectorAll("button")].indexOf(active);
    host.replaceChildren();
    const plugins = panelState ? panelState.pluginSettingsGroups : groups;
    for (const plugin of plugins || []) {
      if (!plugin.settings?.length) continue;
      const group = element("section", "plugin-card");
      group.dataset.plugin = plugin.id;
      const { name } = getPluginLocalizedMeta(plugin.id, plugin.name);
      group.setAttribute("aria-label", name);
      group.append(element("h3", "plugin-name", name));
      const valueOf = field => {
        const current = panelState ? panelState.pluginConfigs[plugin.id]?.[field.key] : field.value;
        return typeof current === "boolean" ? current : !!field.default;
      };
      for (const field of plugin.settings) {
        // 只改变子开关的显示和可用状态，保留用户设置。
        const disabled = !!field.requires && !plugin.settings.some(f => f.key === field.requires && valueOf(f));
        const on = !disabled && valueOf(field);
        const row = element("button", panelState ? "sw-row" : "st-card st-clickable");
        row.disabled = disabled;
        row.classList.toggle("is-disabled", disabled);
        row.type = "button";
        row.setAttribute("role", "switch");
        row.setAttribute("aria-checked", String(on));
        row.setAttribute("aria-label", name + " · " + t(field.label));
        row.append(element("span", panelState ? "sw-title" : "st-card-title", t(field.label)));
        const toggle = element("span", panelState ? "sw" : "st-sw");
        toggle.classList.toggle("on", on);
        row.append(toggle);
        const save = () => {
          status.textContent = "";
          postHost({ type: "setPluginSwitch", pluginId: plugin.id, key: field.key, value: !on });
        };
        row.addEventListener("click", () => {
          if (!on && field.confirmOnEnable) confirmSwitch(name, field, row, save);
          else save();
        });
        group.append(row);
      }
      host.append(group);
    }
    if (!host.childElementCount) host.append(element("div", panelState ? "sw-sub" : "st-card-sub", t("暂无可配置的插件")));
    if (focusIndex >= 0) host.querySelectorAll("button")[focusIndex]?.focus({ preventScroll: true });
  }

  function receive(msg) {
    if (msg.type === "pluginSettingError") {
      status.textContent = t("插件设置保存失败");
      return;
    }
    if (msg.type === "pluginSettings") groups = msg.groups || [];
    if (msg.type === "pluginSwitchChanged") {
      const field = groups.find(p => p.id === msg.pluginId)?.settings.find(f => f.key === msg.key);
      if (field) field.value = msg.value;
      status.textContent = "";
    }
    render();
  }
  return { render, receive };
}
