export function mount(el, ctx) {
  el.classList.add("w-photos");
  const photos = ctx.getPhotos() || [];

  const content = document.createElement("div");
  content.style.cssText = "display:flex;flex-direction:column;gap:10px;height:100%;";
  content.innerHTML = `
    <div class="ph-head">
      <div class="ph-title">回忆</div>
      <div class="ph-sub">${photos.length > 0 ? `图片 · ${photos.length} 张` : "一年前 · 杭州"}</div>
    </div>
    <div class="ph-grid">
      <div class="ph-cell">${photos.length === 0 ? '<div class="ph-cap">西湖 · 黄昏</div>' : ""}</div>
      <div class="ph-cell"></div>
      <div class="ph-cell"></div>
    </div>`;

  const cells = content.querySelectorAll(".ph-cell");
  photos.slice(0, 3).forEach((url, idx) => {
    if (cells[idx]) {
      cells[idx].style.backgroundImage = `url("${url}")`;
    }
  });

  el.prepend(content);
  return {
    unmount() {
      content.remove();
    }
  };
}
