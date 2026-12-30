import { getPluginLocalizedMeta, t } from "./i18n.js";

// 只渲染清单中的字段，不导入插件脚本。两种设置入口共用相同的消息协议。
export function createPluginSettings(postHost, panelState = null, editors = []) {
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

  const search = element("input", "ps-search");
  const expanded = new Set();
  search.type = "search";
  search.placeholder = t("搜索插件设置");
  search.setAttribute("aria-label", search.placeholder);
  const toolbar = element("div", "ps-toolbar");
  const nav = element("nav", "ps-nav");
  nav.setAttribute("aria-label", t("插件分类"));
  const scroll = host.closest(".sheet-body, .st-main");
  const searchBox = element("div", "ps-search-box");
  searchBox.append(search);
  toolbar.append(searchBox, nav);
  host.before(toolbar);
  let targets = [], frame = 0;
  const offset = () => toolbar.offsetHeight + 9;
  function jump(target) {
    if (!target || !scroll) return;
    // 面板打开时带有缩放动画，滚动距离需换算成布局像素。
    const rect = scroll.getBoundingClientRect();
    if (!rect.height) return;
    const scale = rect.height / scroll.offsetHeight;
    scroll.scrollTop += (target.getBoundingClientRect().top - rect.top) / scale - offset();
    trackSection();
  }
  function trackSection() {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (!scroll || !targets.length || !toolbar.offsetHeight) return;
      const top = scroll.getBoundingClientRect().top + offset() + 3;
      let current = 0;
      targets.forEach((section, i) => {
        if (section.getBoundingClientRect().top <= top) current = i;
      });
      if (scroll.scrollHeight > scroll.clientHeight && scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 2)
        current = targets.length - 1;
      const tab = nav.children[current];
      if (!tab || tab.hasAttribute("aria-current")) return;
      nav.querySelector("[aria-current]")?.removeAttribute("aria-current");
      tab.setAttribute("aria-current", "location");
      if (tab.offsetLeft < nav.scrollLeft || tab.offsetLeft + tab.offsetWidth > nav.scrollLeft + nav.clientWidth)
        nav.scrollLeft = tab.offsetLeft - (nav.clientWidth - tab.offsetWidth) / 2;
    });
  }
  scroll?.addEventListener("scroll", trackSection, { passive:true });
  new ResizeObserver(trackSection).observe(toolbar);
  nav.addEventListener("wheel", e => {
    if (nav.scrollWidth <= nav.clientWidth || Math.abs(e.deltaX) > Math.abs(e.deltaY)) return;
    e.stopPropagation();
    e.preventDefault();
    nav.scrollLeft += e.deltaY;
  }, { passive:false });
  search.oninput = () => { render(); jump(targets[0] || host); };
  const list = () => (panelState ? panelState.pluginSettingsGroups : groups) || [];
  let pendingId, picker, lookup;
  function button(label, click) {
    const b = element("button", "ps-btn", t(label));
    b.type = "button";
    b.onclick = click;
    return b;
  }
  function input(label, value, type = "text") {
    const node = element("input", "ps-input");
    node.type = type;
    node.value = value ?? "";
    node.setAttribute("aria-label", t(label));
    node.placeholder = t(label);
    return node;
  }
  function select(options, value, label, save) {
    const el = element("select", panelState ? "sheet-lang-sel ps-select" : "st-select ps-select");
    el.setAttribute("aria-label", t(label));
    for (const [id, name] of Object.entries(options)) el.add(new Option(t(name), id));
    if (!(value in options)) el.add(new Option(String(value), value));
    el.value = value;
    el.onchange = () => save(el.value);
    return el;
  }
  // 用指针捕获代替浏览器原生拖放，兼容 WebView2 的宿主文件拖放。
  function bindGrip(grip, line, lines, index, move) {
    grip.onkeydown = event => {
      if (!["ArrowUp", "ArrowDown"].includes(event.key)) return;
      event.preventDefault();
      move(index, index + (event.key === "ArrowUp" ? -1 : 1));
    };
    grip.onpointerdown = event => {
      if (event.button !== 0 || !event.isPrimary || grip.hasPointerCapture(event.pointerId)) return;
      event.preventDefault();
      event.stopPropagation();
      const id = event.pointerId;
      const rows = [...lines.querySelectorAll(":scope > .ps-sort-row")];
      let scroller = lines.parentElement;
      while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflowY)) scroller = scroller.parentElement;
      const origin = line.getBoundingClientRect();
      const startScroll = scroller?.scrollTop || 0;
      const start = event.clientY;
      let y = start, target = index, frame = 0, active = false;
      grip.setPointerCapture(id);
      function paint() {
        if (!grip.isConnected) return;
        if (scroller) {
          const bounds = scroller.getBoundingClientRect();
          const edge = Math.min(bounds.bottom, innerHeight) - 32;
          const top = Math.max(bounds.top, 0) + 32;
          if (y > edge || y < top) scroller.scrollTop += y > edge ? 9 : -9;
        }
        const shift = (scroller?.scrollTop || 0) - startScroll;
        const dy = y - start + shift;
        line.style.transform = "translateY(" + dy + "px)";
        target = index;
        rows.forEach((other, i) => {
          if (other === line) return;
          const rect = other.getBoundingClientRect();
          const after = y > rect.top + rect.height / 2;
          if (i < index && !after) target = Math.min(i, target);
          if (i > index && after) target = i;
        });
        rows.forEach((other, i) => {
          other.classList.toggle("ps-before", i === target && target < index);
          other.classList.toggle("ps-after", i === target && target > index);
        });
        frame = requestAnimationFrame(paint);
      }
      function finish(e) {
        if (e.pointerId !== id) return;
        if (active && e.type === "pointerup") {
          y = e.clientY;
          cancelAnimationFrame(frame);
          paint();
        }
        cancelAnimationFrame(frame);
        grip.onpointermove = grip.onpointerup = grip.onpointercancel = grip.onlostpointercapture = null;
        if (grip.hasPointerCapture(id)) grip.releasePointerCapture(id);
        line.style.transform = "";
        rows.forEach(other => other.classList.remove("ps-dragging", "ps-before", "ps-after"));
        if (active && e.type === "pointerup") move(index, target);
      }
      grip.onpointermove = e => {
        if (e.pointerId !== id) return;
        y = e.clientY;
        if (!active && Math.abs(y - start) >= 3) {
          active = true;
          line.classList.add("ps-dragging");
          paint();
        }
      };
      grip.onpointerup = grip.onpointercancel = grip.onlostpointercapture = finish;
    };
  }

  function collection(row, f, data, save, action) {
    const items = [...data];
    const label = v => f.options?.[v] || v;
    const move = (from, to) => {
      if (to < 0 || to >= items.length || from === to) return;
      items.splice(to, 0, ...items.splice(from, 1));
      save(items);
    };
    const lines = element("div", "ps-list");
    row.append(lines);
    items.forEach((item, i) => {
      const line = element("div", "ps-line");
      lines.append(line);
      if (f.type !== "tags") {
        line.classList.add("ps-sort-row");
        const grip = element("button", "ps-grip");
        grip.type = "button";
        grip.title = t("拖动排序，或使用上下方向键");
        grip.setAttribute("aria-label", grip.title + " · " + (item.name || label(item)));
        bindGrip(grip, line, lines, i, move);
        line.append(grip);
      }
      if (f.columns) {
        const fields = element("div", "ps-fields");
        for (const [key, name] of Object.entries(f.columns)) {
          const node = input(name, item[key]);
          node.onchange = () => {
            if (!node.value.trim()) { node.value = item[key]; return; }
            items[i] = { ...items[i], [key]: node.value.trim() };
            save(items);
          };
          fields.append(node);
        }
        line.append(fields);
      } else line.append(element("span", "ps-grow", String(label(item))));
      if (items.length > (f.min || 0)) {
        const del = button("×", () => save(items.filter((_, j) => j !== i)));
        del.classList.add("ps-remove");
        del.title = t("移除");
        del.setAttribute("aria-label", t("移除") + " " + (i + 1));
        line.append(del);
      }
    });
    if (items.length >= f.max) return;
    if (f.options) {
      for (const [key, name] of Object.entries(f.options)) {
        if (!items.includes(key)) lines.append(button("＋ " + name, () => save([...items, key])));
      }
    } else if (f.columns) {
      const add = element("div", "ps-line");
      const fields = Object.entries(f.columns).map(([k, name]) => [k, input(name, "")]);
      add.append(...fields.map(([, el]) => el), button("添加", () => {
        if (fields.every(([, el]) => el.value.trim())) save([...items, Object.fromEntries(fields.map(([k, el]) => [k, el.value.trim()]))]);
      }));
      lines.append(add);
      if (f.picker) {
        const request = button(f.picker.label, () => {
          picker = { event: f.picker.event, request: crypto.randomUUID(), add: item => save([...items, item]) };
          action({ request: picker.request });
        });
        lines.append(request);
        for (const preset of f.presets || []) {
          if (!items.some(x => x.id === preset.id)) lines.append(button("＋ " + preset.name, () => save([...items, preset])));
        }
      }
    } else {
      const add = input(f.placeholder || f.label, "");
      const submit = () => {
        const values = add.value.split(/[,，;；]/).map(s => s.trim()).filter(Boolean);
        if (values.length) save([...new Set([...items, ...values])]);
      };
      add.onkeydown = e => { if (e.key === "Enter" && !e.isComposing) submit(); };
      const line = element("div", "ps-line");
      line.append(add, button("添加", submit));
      lines.append(line);
    }
  }

  function showPreview(url, name) {
    const dialog = element("dialog", "ps-preview");
    dialog.setAttribute("aria-label", name);
    const image = element("img", "");
    image.alt = name;
    image.src = url;
    const close = button("×", () => dialog.close());
    close.setAttribute("aria-label", t("关闭"));
    dialog.append(image, element("div", "", name), close);
    dialog.onclick = e => { if (e.target === dialog) dialog.close(); };
    dialog.onclose = () => dialog.remove();
    document.body.append(dialog);
    dialog.showModal();
  }

  function fileGrid(row, field, files, action) {
    const pick = (append, slot = -1) => action({ append, slot });
    const add = button("追加", () => pick(true));
    add.disabled = files.length >= field.max;
    row.append(button("选择照片", () => pick(false)), add);
    if (!files.length) return;
    const grid = element("div", "ps-files");
    row.append(grid);
    files.forEach((file, i) => {
      const name = String(file || "").split(/[\\/]/).pop() || "—";
      const tile = element("div", "ps-file");
      const url = field.previews?.[i];
      const thumb = button("", () => showPreview(url, name));
      thumb.className = "ps-thumb";
      thumb.setAttribute("aria-label", t("预览") + " " + name);
      const missing = () => {
        thumb.disabled = true;
        thumb.textContent = t("暂无预览");
      };
      if (typeof url === "string" && url.startsWith("http://m1asset.localhost/photos/")) {
        const image = element("img", "");
        image.alt = name;
        image.loading = "lazy";
        image.onerror = missing;
        image.src = url;
        thumb.append(image);
      } else missing();
      const caption = element("div", "ps-filename", name);
      caption.title = name;
      caption.dataset.noI18n = "";
      const replace = button("替换", () => pick(false, i));
      replace.setAttribute("aria-label", t("替换") + " " + name);
      tile.append(thumb, replace, caption);
      grid.append(tile);
    });
  }

  function control(plugin, field, value, disabled) {
    const { id } = plugin;
    const { type, key, label } = field;
    const send = (type, value) => {
      status.textContent = "";
      postHost({ type, pluginId: id, key, value });
    };
    const action = args => send("pluginAction", args);
    const save = v => send("setPluginSetting", v);
    if (type === "switch") {
      const on = !disabled && value === true;
      const row = button("", () => {
        const commit = () => send("setPluginSwitch", !on);
        if (!on && field.confirmOnEnable) confirmSwitch(plugin.name, field, row, commit);
        else commit();
      });
      row.className = panelState ? "sw-row" : "st-card st-clickable";
      row.disabled = disabled;
      row.classList.toggle("is-disabled", disabled);
      row.setAttribute("role", "switch");
      row.setAttribute("aria-checked", String(on));
      const toggle = element("span", panelState ? "sw" : "st-sw");
      toggle.classList.toggle("on", on);
      row.append(element("span", panelState ? "sw-title" : "st-card-title", t(label)), toggle);
      return row;
    }
    const row = element("div", "ps-row");
    row.inert = disabled;
    if (type !== "action") row.append(element("span", "ps-label", t(label)));
    if (type === "select") row.append(select(field.options, value, label, save));
    if (type === "number" || type === "slider") {
      const node = input(label, value, type === "slider" ? "range" : "number");
      for (const k of ["min", "max", "step"]) node[k] = field[k];
      const out = element("output", "");
      node.oninput = () => { out.textContent = (type === "slider" ? node.value + " " : "") + t(field.unit || ""); };
      node.oninput();
      node.onchange = () => {
        if (node.value && node.reportValidity()) save(node.valueAsNumber);
        else node.value = value;
      };
      row.append(node, out);
    }
    if (type === "url" || type === "text") {
      const node = input(label, value, type);
      node.placeholder = field.placeholder || "";
      const commit = () => { if (node.reportValidity()) save(node.value.trim()); };
      node.onkeydown = e => { if (e.key === "Enter") commit(); };
      const line = element("div", "ps-line");
      line.append(node, button("保存", commit));
      row.append(line);
      if (field.preset) row.append(button(field.presetLabel, () => { node.value = field.preset; commit(); }));
    }
    if (type === "action") {
      const editor = editors.find(e => e.pluginId === id && e.key === key);
      row.append(editor ? editor.mount(value, action) : button(label, () => send("pluginAction")));
    }
    if (type === "info") row.append(element("span", "", field.format === "date" ? (value ? new Date(value).toLocaleString() : "—") : String(value)));
    if (type === "slots" || type === "layouts") {
      const arr = Array.isArray(field.default);
      const current = Object.assign(arr ? [] : {}, field.default, value);
      for (const k of Object.keys(field.default).sort((a,b) => (field.order?.indexOf(a) ?? 0) - (field.order?.indexOf(b) ?? 0))) {
        const line = element("label", "ps-line");
        const title = arr ? label + " " + (+k + 1) : field.labels?.[k] || k;
        line.append(element("span", "ps-grow", t(title)), select(field.options, current[k], title, v => {
          current[k] = v;
          save(current);
        }));
        row.append(line);
      }
    }
    if (["tags", "multiSelect", "sortableList", "editableList"].includes(type)) collection(row, field, Array.isArray(value) ? value : field.default, save, action);
    if (type === "folderPicker") row.append(element("span", "ps-path", value), button("选择目录", () => action()));
    if (type === "filePicker") fileGrid(row, field, Array.isArray(value) ? value : [], action);
    if (type === "searchSelect") {
      if (field.multiple) {
        const items = Array.isArray(value) ? value : [];
        const tags = element("div", "ps-list ps-search-tags");
        for (const item of items) {
          const line = element("div", "ps-line");
          const duplicate = items.some(other => other.id !== item.id && other.name === item.name);
          const name = duplicate ? [...new Set([item.adm1, item.adm2, item.name].filter(Boolean))].join(" · ") : item.name;
          const select = button(name, () => action({ op: "activate", item }));
          select.classList.add("ps-tag-select");
          select.title = [...new Set(field.results.labels.map(k => item[k]).filter(Boolean))].join(" · ");
          select.setAttribute("aria-pressed", String(item.id === field.active));
          line.append(select);
          if (items.length > (field.min || 0)) {
            const remove = button("×", () => action({ op: "remove", item }));
            remove.classList.add("ps-remove");
            remove.setAttribute("aria-label", t("移除") + " " + name);
            line.append(remove);
          }
          tags.append(line);
        }
        row.append(tags);
      } else row.append(element("span", "", value));
      const node = input(field.placeholder, "");
      const results = element("div", "ps-list");
      const query = () => {
        const q = node.value.trim();
        if (!q) return;
        results.textContent = t("搜索中...");
        lookup = { q, results, action, spec: field.results, node, multiple: field.multiple };
        action({ op: "query", query: q });
      };
      node.onkeydown = e => { if (e.key === "Enter" && !e.isComposing) query(); };
      const line = element("div", "ps-line");
      line.append(node, button("搜索", query));
      row.append(line, results);
    }
    if (field.hint) row.append(element("small", "ps-path", t(field.hint)));
    return row;
  }
  function render(only) {
    const query = search.value.trim().toLowerCase();
    if (!only) host.replaceChildren();
    const categories = new Map();
    for (const plugin of list()) {
      if (!plugin.settings?.length || (only && plugin.id !== only)) continue;
      const { name } = getPluginLocalizedMeta(plugin.id, plugin.name);
      const category = t(plugin.category || "其他");
      const labels = plugin.settings.flatMap(f => [t(f.label), t(f.section || "")]);
      if (query && ![category, name, ...labels].join(" ").toLowerCase().includes(query)) continue;
      if (!only && !categories.has(category)) {
        const section = element("section", "ps-category");
        section.append(element("h3", "ps-category-title", category));
        categories.set(category, section);
        host.append(section);
      }
      const group = element("section", "plugin-card");
      group.dataset.plugin = plugin.id;
      group.append(element("h4", "plugin-name", name));
      const sections = new Map();
      const current = f => panelState?.pluginConfigs?.[plugin.id]?.[f.key] ?? f.value ?? f.default;
      for (const f of plugin.settings) {
        const disabled = !!f.requires && !plugin.settings.some(p => p.key === f.requires && current(p));
        const row = control(plugin, f, current(f), disabled);
        row.dataset.field = f.key;
        row.dataset.control = f.type;
        if (!f.section) {
          group.append(row);
          continue;
        }
        // 折叠分组由插件声明，重绘同步状态时保留展开状态。
        if (!sections.has(f.section)) {
          const key = plugin.id + "/" + f.section;
          const details = element("details", "ps-section");
          details.append(element("summary", "", t(f.section)));
          const body = element("div", "ps-section-body");
          details.append(body);
          details.open = expanded.has(key) || !!query;
          details.ontoggle = () => {
            if (!details.isConnected || query) return;
            if (details.open) expanded.add(key);
            else expanded.delete(key);
          };
          sections.set(f.section, body);
          group.append(details);
        }
        sections.get(f.section).append(row);
      }
      if (only) {
        const old = [...host.querySelectorAll(".plugin-card")].find(el => el.dataset.plugin === only);
        if (!old) continue;
        const focused = document.activeElement;
        const index = [...old.querySelectorAll("input,select,button")].indexOf(focused);
        old.replaceWith(group);
        if (index >= 0) group.querySelectorAll("input,select,button")[index]?.focus({ preventScroll: true });
      } else categories.get(category).append(group);
    }
    if (!only) {
      targets = [...categories.values()];
      nav.replaceChildren();
      for (const [name, section] of categories) {
        const tab = button(name, () => jump(section));
        tab.className = "ps-tab";
        nav.append(tab);
      }
      trackSection();
    }
    if (!host.childElementCount) host.append(element("div", "ps-row", t("暂无可配置的插件")));
    if (pendingId && list().length) reveal(pendingId);
  }

  function reveal(path) {
    if (!list().length) { pendingId = path; return; }
    const [id, key, ...args] = path.split("/");
    pendingId = null;
    search.value = "";
    render();
    const editor = editors.find(e => e.pluginId === id && e.key === key);
    editor?.reveal(args);
    requestAnimationFrame(() => {
      jump([...host.querySelectorAll(".plugin-card")].find(el => el.dataset.plugin === id));
      editor?.focus();
    });
  }

  function receive(msg) {
    for (const editor of editors) editor.receive(msg);
    if (msg.type === "pluginSettingError") {
      status.textContent = t("插件设置保存失败");
      render(msg.pluginId);
      return;
    }
    if (msg.type === "pluginSettings") { groups = msg.groups || []; render(); return; }
    if (picker && msg.type === picker.event && picker.request === msg.request) {
      picker.add(msg.item);
      picker = null;
    }
    if (lookup && msg.type === lookup.spec?.event && lookup.q === msg.query) {
      const { results, action, spec, node, multiple } = lookup;
      results.replaceChildren();
      for (const item of msg[spec.list] || []) {
        const label = [...new Set(spec.labels.map(k => item[k]).filter(Boolean))].join(" · ");
        results.append(button((multiple ? "＋ " : "") + label, () => {
          if (multiple) { node.value = ""; results.replaceChildren(); }
          action({ op: "select", item });
        }));
      }
      if (!results.childElementCount) results.textContent = t("未找到匹配城市");
    }
    if (msg.type === "pluginActionResult") status.textContent = msg.message || (msg.ok ? t("同步成功") : t("同步失败"));
    for (const plugin of list()) {
      let changed = false;
      for (const f of plugin.settings) {
        let next;
        const source = f.previewSource;
        if (source && source.event === msg.type && Array.isArray(msg[source.files])) {
          const paths = msg[source.files];
          f.previews = (f.value || []).map(file => msg[source.urls]?.[paths.indexOf(file)] || "");
          changed = true;
        }
        if (msg.type === "pluginConfigUpdated" && plugin.id === msg.pluginId) {
          next = msg.config[f.key] ?? f.value;
          if (f.activeKey && f.active !== msg.config[f.activeKey]) {
            f.active = msg.config[f.activeKey];
            changed = true;
          }
        }
        if (msg.type === "pluginSwitchChanged" && plugin.id === msg.pluginId && msg.key === f.key) next = msg.value;
        if (f.source && msg.type === f.source.event) {
          const v = msg[f.source.object]?.[f.source.property];
          if (v != null) next = f.source.labels?.[v] || v;
        }
        if (next !== undefined && JSON.stringify(f.value) !== JSON.stringify(next)) {
          if (source && Array.isArray(next)) {
            const old = f.value || [];
            f.previews = next.map(file => f.previews?.[old.indexOf(file)] || "");
          }
          f.value = next;
          changed = true;
        }
      }
      if (changed) { status.textContent = ""; render(plugin.id); }
    }
  }
  return { render, receive, reveal };
}
