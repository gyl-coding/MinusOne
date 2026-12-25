const LAYOUTS_BY_SIZE = {
  Small:  ["single", "trio-left", "quad"],
  Medium: ["single", "trio-left", "quad"],
  Large:  ["single", "trio-left", "quad"]
};

const LAYOUT_NAMES = {
  "single":    "单图",
  "trio-left": "一大两小",
  "quad":      "四宫格"
};

const FALLBACK_GRADIENTS = [
  { bg: "linear-gradient(155deg, #ffc46b, #ff7a5e 46%, #c9457d)", cap: "西湖 · 黄昏" },
  { bg: "linear-gradient(150deg, #7fd8ff, #3f7bff 60%, #5b3bd6)", cap: "海岸 · 蓝调" },
  { bg: "linear-gradient(150deg, #c8f5d3, #46c08a 58%, #1f8a6b)", cap: "山野 · 晨雾" },
  { bg: "linear-gradient(145deg, #f8b4d9, #9b6bff 58%, #3c2a85)", cap: "暮色 · 晚风" }
];

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function mount(el, ctx) {
  el.classList.add("w-photos");
  const saved = ctx.getPluginConfig() || {};
  const cfg = {
    layoutBySize: (saved.layoutBySize && typeof saved.layoutBySize === "object")
      ? saved.layoutBySize
      : { Small: "single", Medium: "trio-left", Large: "trio-left" },
    offset: Number(saved.offset) || 0,
    files: Array.isArray(saved.files) ? saved.files : (ctx.getPhotoFiles?.() || [])
  };


  const root = document.createElement("div");
  root.className = "ph-wrap";
  root.innerHTML = `
    <div class="ph-head">
      <div class="ph-title">回忆</div>
      <div class="ph-sub"></div>
    </div>
    <div class="ph-grid"></div>`;

  const gridEl = root.querySelector(".ph-grid");

  function persist() {
    ctx.savePluginConfig({ offset: cfg.offset });
  }

  function currentLayout() {
    const sz = ctx.instance.size || "Large";
    const allowed = LAYOUTS_BY_SIZE[sz] || ["single"];
    const cur = cfg.layoutBySize[sz];
    return allowed.includes(cur) ? cur : allowed[0];
  }

  function cellCountForLayout(lay) {
    if (lay === "single") return 1;
    if (lay === "quad") return 4;
    return 3; // trio-left: 一大两小
  }

  function render() {
    const sz = ctx.instance.size || "Large";
    const photos = ctx.getPhotos() || [];
    const validCount = photos.filter(Boolean).length;


    if (sz === "Slim") {
      const validPhotos = photos.filter(Boolean);
      const pickPhoto = validPhotos.length
        ? validPhotos[((cfg.offset % validPhotos.length) + validPhotos.length) % validPhotos.length]
        : "";
      const fallback = FALLBACK_GRADIENTS[((cfg.offset % FALLBACK_GRADIENTS.length) + FALLBACK_GRADIENTS.length) % FALLBACK_GRADIENTS.length];
      const thumbStyle = pickPhoto
        ? `background-image:url('${esc(pickPhoto)}')`
        : `background-image:${fallback.bg}`;
      gridEl.innerHTML = `<div class="ph-slim-thumb" style="${thumbStyle}"></div>`;
      return;
    }

    const lay = currentLayout();
    el.dataset.phLayout = lay;
    gridEl.dataset.layout = lay;

    const renderCount = cellCountForLayout(lay);
    const totalSlots = Math.max(renderCount, photos.length, 4);
    const shift = ((cfg.offset % totalSlots) + totalSlots) % totalSlots;

    gridEl.innerHTML = Array.from({ length: renderCount }, (_, idx) => {
      const slotIdx = (idx + shift) % totalSlots;
      const photoUrl = photos[slotIdx] || "";
      const fallback = FALLBACK_GRADIENTS[slotIdx % FALLBACK_GRADIENTS.length];
      const style = photoUrl
        ? `background-image:url('${esc(photoUrl)}')`
        : `background-image:${fallback.bg}`;
      const capHtml = (!photoUrl && idx === 0)
        ? `<div class="ph-cap">${esc(fallback.cap)}</div>`
        : "";
      return `<div class="ph-cell" data-cell="${idx}" data-slot="${slotIdx}" style="${style}">${capHtml}</div>`;
    }).join("");
  }

  gridEl.addEventListener("click", e => {
    if (ctx.isEditing?.()) return;
    const slimThumb = e.target.closest(".ph-slim-thumb");
    if (slimThumb) {
      e.stopPropagation();
      const photos = ctx.getPhotos() || [];
      if (photos.filter(Boolean).length > 1) {
        cfg.offset = (cfg.offset || 0) + 1;
        persist();
        render();
      }
      return;
    }

    const cell = e.target.closest(".ph-cell[data-cell]");
    if (!cell) return;
    e.stopPropagation();
    const photos = ctx.getPhotos() || [];
    if (photos.filter(Boolean).length > 1) {
      const idx = Number(cell.dataset.cell);
      cfg.offset = (cfg.offset || 0) + (idx > 0 ? idx : 1);
      persist();
      render();
    }
  });

  render();
  el.prepend(root);

  return {
    onConfigUpdated(next) {
      Object.assign(cfg, next);
      render();
    },
    onResize() {
      render();
    },
    onPhotoFilesPicked(files) {
      render();
    },
    unmount() {
      root.remove();
    }
  };
}
