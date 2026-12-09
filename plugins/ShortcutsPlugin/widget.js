export function mount(el, ctx) {
  el.classList.add("w-short");
  const grid = document.createElement("div");
  grid.className = "sc-grid";
  grid.innerHTML = `
    <button type="button" class="sc sc-wifi on" title="Wi-Fi 设置"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M3 9c5-4.6 13-4.6 18 0M6 12.6c3.4-3 8.6-3 12 0M9.2 16.2c1.7-1.4 3.9-1.4 5.6 0"/><circle cx="12" cy="19.4" r="1.1" fill="currentColor" stroke="none"/></svg></button>
    <button type="button" class="sc sc-bt" title="蓝牙设置"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7l10 10-5 4V3l5 4L7 17"/></svg></button>
    <button type="button" class="sc sc-disp" title="显示与亮度"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.6v2.6M12 18.8v2.6M21.4 12h-2.6M5.2 12H2.6M18.6 5.4l-1.9 1.9M7.3 16.7l-1.9 1.9M18.6 18.6l-1.9-1.9M7.3 7.3 5.4 5.4"/></svg></button>
    <button type="button" class="sc sc-dnd" title="专注助手 / 勿扰"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5z"/></svg></button>`;

  const wifiBtn = grid.querySelector(".sc-wifi");
  wifiBtn.addEventListener("click", e => { e.stopPropagation(); ctx.launch("ms-settings:network-wifi"); });
  grid.querySelector(".sc-bt").addEventListener("click", e => { e.stopPropagation(); ctx.launch("ms-settings:bluetooth"); });
  grid.querySelector(".sc-disp").addEventListener("click", e => { e.stopPropagation(); ctx.launch("ms-settings:display"); });
  grid.querySelector(".sc-dnd").addEventListener("click", e => { e.stopPropagation(); ctx.launch("ms-settings:quiethours"); });

  el.prepend(grid);
  return {
    updateTelemetry(t) {
      wifiBtn.classList.toggle("on", !!t.wifiConnected);
    },
    unmount() {
      grid.remove();
    }
  };
}
