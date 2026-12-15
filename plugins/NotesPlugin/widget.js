function mountNodes(el, html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html.trim();
  const nodes = [...tpl.content.children];
  el.prepend(...nodes);
  return nodes;
}

export function mount(el, ctx) {
  el.classList.add("w-note");
  const cfg = Object.assign(
    { text: ctx.instance?.config?.text || "在这里随手记录灵感、代码片段或临时备忘..." },
    ctx.getPluginConfig() || {}
  );

  const nodes = mountNodes(el, `
    <div class="note-head"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M5 3.5h14v17H5z"/><path d="M8.5 8h7M8.5 12h7M8.5 16h4"/></svg>备忘录</div>
    <textarea class="note-input" placeholder="记点什么..."></textarea>`);

  const ta = el.querySelector(".note-input");
  ta.value = cfg.text;

  let saveTimer = null;
  const saveNow = () => {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    cfg.text = ta.value;
    ctx.savePluginConfig(cfg);
  };

  ta.addEventListener("input", () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(saveNow, 500);
  });
  ta.addEventListener("blur", saveNow);

  return {
    onResize() {},
    unmount() {
      if (saveTimer) saveNow();
      nodes.forEach(n => n.remove());
      el.classList.remove("w-note");
    }
  };
}
