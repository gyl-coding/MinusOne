const DEFAULT_ITEMS = [
  { text: "确定组件尺寸规格", time: "今天", done: true },
  { text: "打磨液体毛玻璃动效", time: "16:00", done: false },
  { text: "整理新插件清单", time: "明天", done: false }
];

export function mount(el, ctx) {
  el.classList.add("w-remind");
  const cfg = ctx.instance.config || (ctx.instance.config = {});
  let items;
  try {
    items = cfg.items ? JSON.parse(cfg.items) : DEFAULT_ITEMS.map(x => ({ ...x }));
  } catch {
    items = DEFAULT_ITEMS.map(x => ({ ...x }));
  }

  const content = document.createElement("div");
  content.style.cssText = "display:flex;flex-direction:column;gap:8px;height:100%;";

  function render() {
    content.innerHTML = `<div class="w-title"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 6h3M4 12h3M4 18h3"/><path d="M11 6h9M11 12h9M11 18h9" opacity=".5"/></svg>提醒事项</div>`;
    items.forEach((item, idx) => {
      const row = document.createElement("div");
      row.className = "rm-item" + (item.done ? " done" : "");
      row.innerHTML = `<div class="box"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"><path d="M4 12.5l5 5L20 6.5"/></svg></div><span>${item.text}</span><div class="time">${item.time}</div>`;
      row.addEventListener("click", e => {
        e.stopPropagation();
        items[idx].done = !items[idx].done;
        cfg.items = JSON.stringify(items);
        ctx.saveConfig();
        render();
      });
      content.appendChild(row);
    });
  }

  render();
  el.prepend(content);
  return {
    unmount() {
      content.remove();
    }
  };
}
