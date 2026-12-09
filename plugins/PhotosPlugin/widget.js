const LAYOUTS_BY_SIZE = {
  Small:  ["single", "duo"],
  Medium: ["single", "duo", "trio-left", "trio-right"],
  Large:  ["single", "trio-left", "trio-right", "trio-top", "quad"]
};

const LAYOUT_NAMES = {
  "single":     "单图满幅",
  "duo":        "双图并列",
  "trio-left":  "左主三图",
  "trio-right": "右主三图",
  "trio-top":   "上主三图",
  "quad":       "四宫格"
};

const FALLBACK_GRADIENTS = [
  { bg: "linear-gradient(155deg, #ffc46b, #ff7a5e 46%, #c9457d)", cap: "西湖 · 黄昏" },
  { bg: "linear-gradient(150deg, #7fd8ff, #3f7bff 60%, #5b3bd6)", cap: "海岸 · 蓝调" },
  { bg: "linear-gradient(150deg, #c8f5d3, #46c08a 58%, #1f8a6b)", cap: "山野 · 晨雾" },
  { bg: "linear-gradient(145deg, #f8b4d9, #9b6bff 58%, #3c2a85)", cap: "暮色 · 晚风" }
];

function esc(s) {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function mount(el, ctx) {
  el.classList.add("w-photos");
  const cfg = Object.assign(
    {
      layoutBySize: { Small: "single", Medium: "trio-left", Large: "trio-left" },
      offset: 0,
      orderMap: [],
      folder: ctx.getPhotosFolder?.() || ""
    },
    ctx.getPluginConfig() || {}
  );
  if (!cfg.layoutBySize || typeof cfg.layoutBySize !== "object") {
    cfg.layoutBySize = { Small: "single", Medium: "trio-left", Large: "trio-left" };
  }

  const root = document.createElement("div");
  root.className = "ph-wrap";
  root.innerHTML = `
    <div class="ph-head">
      <div class="ph-title">回忆</div>
      <div class="ph-sub"></div>
    </div>
    <div class="ph-toolbar">
      <button type="button" class="ph-tbtn layout" title="切换照片布局">单图</button>
      <button type="button" class="ph-tbtn swap" title="切换下一组 / 调换照片位置">换位</button>
      <button type="button" class="ph-tbtn dir" title="选择本地相册文件夹">目录</button>
    </div>
    <div class="ph-grid"></div>`;

  const subEl = root.querySelector(".ph-sub");
  const gridEl = root.querySelector(".ph-grid");
  const btnLayout = root.querySelector(".ph-tbtn.layout");

  function persist() {
    ctx.savePluginConfig(cfg);
  }

  function currentLayout() {
    const sz = ctx.instance.size || "Large";
    const allowed = LAYOUTS_BY_SIZE[sz] || ["single"];
    const saved = cfg.layoutBySize[sz];
    return allowed.includes(saved) ? saved : allowed[0];
  }

  function getOrderedItems() {
    const photos = ctx.getPhotos() || [];
    const base = photos.length > 0
      ? photos.map((url, idx) => ({ url, cap: idx === 0 ? "" : "", isPhoto: true }))
      : FALLBACK_GRADIENTS.map(g => ({ bg: g.bg, cap: g.cap, isPhoto: false }));

    const n = base.length;
    if (n === 0) return [];
    const shift = ((cfg.offset % n) + n) % n;
    const rotated = [...base.slice(shift), ...base.slice(0, shift)];
    return rotated;
  }

  function cellCountForLayout(lay) {
    if (lay === "single") return 1;
    if (lay === "duo") return 2;
    if (lay === "quad") return 4;
    return 3;
  }

  function render() {
    const sz = ctx.instance.size || "Large";
    const photos = ctx.getPhotos() || [];
    const folderName = (cfg.folder || ctx.getPhotosFolder?.() || "").split(/[\\/]/).filter(Boolean).pop();

    subEl.textContent = photos.length > 0
      ? `${folderName || "相册"} · ${photos.length} 张`
      : "示例画报 · 可选相册目录";

    if (sz === "Slim") {
      gridEl.innerHTML = "";
      return;
    }

    const lay = currentLayout();
    el.dataset.phLayout = lay;
    gridEl.dataset.layout = lay;
    btnLayout.textContent = LAYOUT_NAMES[lay] || "布局";

    const items = getOrderedItems();
    const count = cellCountForLayout(lay);

    gridEl.innerHTML = Array.from({ length: count }, (_, idx) => {
      const item = items[idx % items.length];
      const style = item.isPhoto
        ? `background-image:url("${esc(item.url)}")`
        : `background-image:${item.bg}`;
      const capHtml = (!item.isPhoto && idx === 0 && item.cap)
        ? `<div class="ph-cap">${esc(item.cap)}</div>`
        : "";
      const tip = count > 1 && idx > 0 ? "点击此图与主图互换位置" : "点击切换下一张";
      return `<div class="ph-cell" data-cell="${idx}" style="${style}" title="${tip}">${capHtml}</div>`;
    }).join("");
  }

  btnLayout.addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    const sz = ctx.instance.size || "Large";
    const allowed = LAYOUTS_BY_SIZE[sz] || ["single"];
    const cur = currentLayout();
    const next = allowed[(allowed.indexOf(cur) + 1) % allowed.length];
    cfg.layoutBySize[sz] = next;
    persist();
    render();
  });

  root.querySelector(".ph-tbtn.swap").addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    cfg.offset = (cfg.offset || 0) + 1;
    persist();
    render();
  });

  root.querySelector(".ph-tbtn.dir").addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    ctx.pickPhotosFolder?.();
  });

  gridEl.addEventListener("click", e => {
    const cell = e.target.closest(".ph-cell[data-cell]");
    if (!cell || ctx.isEditing?.()) return;
    e.stopPropagation();
    const idx = Number(cell.dataset.cell);
    cfg.offset = (cfg.offset || 0) + (idx > 0 ? idx : 1);
    persist();
    render();
  });

  render();
  el.prepend(root);

  return {
    onResize() {
      render();
    },
    onPhotosFolderPicked(folder) {
      cfg.folder = folder;
      cfg.offset = 0;
      persist();
      render();
    },
    unmount() {
      root.remove();
    }
  };
}
