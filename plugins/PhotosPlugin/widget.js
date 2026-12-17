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

  let configuring = false;

  const root = document.createElement("div");
  root.className = "ph-wrap";
  root.innerHTML = `
    <div class="ph-head">
      <div class="ph-title">回忆</div>
      <div class="ph-sub"></div>
    </div>
    <button type="button" class="w-mini-gear ph-gear">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
    </button>
    <div class="ph-toolbar">
      <button type="button" class="ph-tbtn layout">单图</button>
      <button type="button" class="ph-tbtn swap">换位</button>
      <button type="button" class="ph-tbtn done">完成</button>
    </div>
    <div class="ph-grid"></div>`;

  const subEl = root.querySelector(".ph-sub");
  const gridEl = root.querySelector(".ph-grid");
  const btnLayout = root.querySelector(".ph-tbtn.layout");

  function persist() {
    ctx.savePluginConfig({
      layoutBySize: cfg.layoutBySize,
      offset: cfg.offset,
      files: cfg.files
    });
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

    el.classList.toggle("is-cfg", configuring);
    subEl.textContent = configuring ? "点击格子右上角「选择」换图" : "";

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
    btnLayout.textContent = LAYOUT_NAMES[lay] || "单图";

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
      const capHtml = (!photoUrl && idx === 0 && !configuring)
        ? `<div class="ph-cap">${esc(fallback.cap)}</div>`
        : "";
      const pickBtn = configuring
        ? `<button type="button" class="ph-cell-pick" data-pick-slot="${slotIdx}">选择</button>`
        : "";
      return `<div class="ph-cell" data-cell="${idx}" data-slot="${slotIdx}" style="${style}">${pickBtn}${capHtml}</div>`;
    }).join("");
  }

  root.querySelector(".ph-gear").addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    configuring = true;
    render();
  });

  root.querySelector(".ph-tbtn.done").addEventListener("click", e => {
    e.stopPropagation();
    configuring = false;
    render();
  });

  btnLayout.addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    const sz = ctx.instance.size || "Large";
    const allowed = LAYOUTS_BY_SIZE[sz] || ["single", "trio-left", "quad"];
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

  gridEl.addEventListener("click", e => {
    if (ctx.isEditing?.()) return;
    const pickBtn = e.target.closest("button[data-pick-slot]");
    if (pickBtn) {
      e.stopPropagation();
      const slotIdx = Number(pickBtn.dataset.pickSlot);
      if (!Number.isNaN(slotIdx) && slotIdx >= 0) {
        ctx.pickPhotoFiles?.(false, slotIdx);
      }
      return;
    }

    const slimThumb = e.target.closest(".ph-slim-thumb");
    if (slimThumb && !configuring) {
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
    if (!cell || configuring) return;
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
    onResize() {
      render();
    },
    onPhotoFilesPicked(files) {
      if (Array.isArray(files)) {
        cfg.files = files;
        persist();
      }
      render();
    },
    unmount() {
      root.remove();
    }
  };
}
