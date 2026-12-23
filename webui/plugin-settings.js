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

  function render() {
    const active = document.activeElement;
    const focusIndex = [...host.querySelectorAll("button")].indexOf(active);
    host.replaceChildren();
    const plugins = panelState ? panelState.plugins : groups;
    for (const plugin of plugins || []) {
      if (!plugin.settings?.length) continue;
      const group = element("div", panelState ? "ctl-row" : "st-group");
      const { name } = getPluginLocalizedMeta(plugin.id, plugin.name);
      group.append(element("div", panelState ? "ctl-label" : "st-group-title", name));
      for (const field of plugin.settings) {
        const current = panelState ? panelState.pluginConfigs[plugin.id]?.[field.key] : field.value;
        const on = typeof current === "boolean" ? current : field.default;
        const row = element("button", panelState ? "sw-row" : "st-card st-clickable");
        row.type = "button";
        row.setAttribute("role", "switch");
        row.setAttribute("aria-checked", String(on));
        row.setAttribute("aria-label", name + " · " + t(field.label));
        row.append(element("span", panelState ? "sw-title" : "st-card-title", t(field.label)));
        const toggle = element("span", panelState ? "sw" : "st-sw");
        toggle.classList.toggle("on", on);
        row.append(toggle);
        row.addEventListener("click", () => {
          status.textContent = "";
          postHost({ type: "setPluginSwitch", pluginId: plugin.id, key: field.key, value: !on });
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
