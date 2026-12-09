export function mount(el, ctx) {
  el.classList.add("w-qlinks");
  const grid = document.createElement("div");
  grid.className = "ql-grid";

  const items = [
    { name: "终端", exe: "wt.exe", color: "#0a84ff", svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 17l6-5-6-5M12 19h8"/></svg>' },
    { name: "文件", exe: "explorer.exe", color: "#32d74b", svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>' },
    { name: "计算器", exe: "calc.exe", color: "#ff9f0a", svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="4" y="3" width="16" height="18" rx="2.5"/><path d="M8 7h8M8 12h2M14 12h2M8 16h2M14 16h2"/></svg>' },
    { name: "记事本", exe: "notepad.exe", color: "#bf5af2", svg: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 4h14v16H5zM8 9h8M8 13h8M8 17h5"/></svg>' }
  ];

  items.forEach(item => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "ql-tile";
    btn.style.setProperty("--ql-c", item.color);
    btn.title = `打开 ${item.name}`;
    btn.innerHTML = `${item.svg}<span>${item.name}</span>`;
    btn.addEventListener("click", e => {
      e.stopPropagation();
      ctx.launch(item.exe);
    });
    grid.appendChild(btn);
  });

  el.prepend(grid);
  return {
    unmount() {
      grid.remove();
    }
  };
}
