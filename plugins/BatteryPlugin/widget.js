const pad2 = n => String(n).padStart(2, "0");

const BT_BOLT_SVG = '<span class="bt-chg-ic" title="充电中"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L4 14h7l-1 8 10-12h-7l0-8z"/></svg></span>';

const BT_KIND_ICONS = {
  laptop:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4.5" width="18" height="11.5" rx="2"/><path d="M2 19h20"/></svg>',
  headset:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 13v-1a7.5 7.5 0 0 1 15 0v1"/><rect x="3.5" y="13" width="3.8" height="5.5" rx="1.9"/><rect x="16.7" y="13" width="3.8" height="5.5" rx="1.9"/></svg>',
  earbudL:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12.5 4.5H10a5 5 0 0 0-5 5c0 2.7 2.2 5 5 5h2v3.5a1.8 1.8 0 0 0 3.6 0V9.2c0-2.6-1.4-4.7-3.1-4.7z"/><path d="M8.8 9.5h1.6"/></svg>',
  earbudR:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M11.5 4.5H14a5 5 0 0 1 5 5c0 2.7-2.2 5-5 5h-2v3.5a1.8 1.8 0 0 1-3.6 0V9.2c0-2.6 1.4-4.7 3.1-4.7z"/><path d="M13.6 9.5h1.6"/></svg>',
  btcase:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="5" width="17" height="14" rx="4.5"/><path d="M3.5 10.5h17"/><path d="M10 10.5h4"/></svg>',
  mouse:    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="6.5" y="4.5" width="11" height="15" rx="5.5"/><path d="M12 8v3"/></svg>',
  keyboard: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6.5 10h.01M10.2 10h.01M13.8 10h.01M17.5 10h.01M8.5 14h7"/></svg>',
  gamepad:  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="7" width="19" height="10" rx="4"/><path d="M6.5 12h3.5M8.25 10.25v3.5M15 11h.01M17.5 13h.01"/></svg>',
  pen:      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19l7-7 3 3-7 7-3-3z"/><path d="M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5z"/></svg>',
  device:   '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7l10 10-5 4V3l5 4L7 17"/></svg>'
};

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatYmd(y, m0, d) {
  return `${y}-${pad2(m0 + 1)}-${pad2(d)}`;
}

function mountNodes(el, html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html.trim();
  const nodes = [...tpl.content.children];
  el.prepend(...nodes);
  return nodes;
}

export function mount(el, ctx) {
  el.classList.add("w-batt");
  const nodes = mountNodes(el, `<div class="bt-stage"></div>`);
  const stage = nodes[0];

  let slimIdx = 0;
  let pageOffset = 0;

  function capForSize(size) {
    if (size === "Large") return 6;
    if (size === "Medium" || size === "Small") return 4;
    return 1;
  }

  function renderPagerDots(total, cap) {
    const maxOff = Math.max(0, total - cap);
    if (maxOff <= 0) return "";
    const steps = maxOff + 1;
    const cur = Math.min(pageOffset, maxOff);
    const dots = Array.from({ length: Math.min(steps, 5) }, (_, i) =>
      `<i class="${i === (cur % Math.min(steps, 5)) ? "on" : ""}"></i>`
    ).join("");
    return `<button type="button" class="bt-pager" title="滚轮或点击切换设备 (${cur + 1}/${steps})">${dots}</button>`;
  }

  function buildDisplayEntries(m, btList) {
    const pcPct = m.hasBattery ? Math.max(0, Math.min(100, Math.round(m.battery ?? 100))) : 100;
    const pcLow = m.hasBattery && !m.isCharging && pcPct <= 20;
    let pcSub = "台式机交流电源";
    if (m.hasBattery) {
      if (m.isCharging) pcSub = pcPct >= 100 ? "已充满" : "正在充电";
      else if (m.batteryRemainingSec > 0) {
        const hrs = Math.floor(m.batteryRemainingSec / 3600);
        const mins = Math.floor((m.batteryRemainingSec % 3600) / 60);
        pcSub = `约剩 ${hrs}h ${mins}m`;
      } else pcSub = "使用电池";
    }

    const pcEntry = {
      name: m.hasBattery ? "本机" : "电源",
      fullName: m.hasBattery ? "本机电池" : "本机电源",
      pct: pcPct,
      isAcOnly: !m.hasBattery,
      isCharging: !!m.isCharging,
      isPending: false,
      sub: pcSub,
      kind: "laptop",
      low: pcLow
    };

    const entries = [];
    for (const b of btList) {
      const baseName = b.name || "蓝牙外设";
      const hasL = typeof b.leftPercent === "number";
      const hasR = typeof b.rightPercent === "number";
      const hasC = typeof b.casePercent === "number";

      if (hasL || hasR || hasC) {
        if (hasL) {
          const lp = Math.max(0, Math.min(100, Math.round(b.leftPercent)));
          entries.push({
            name: "左耳",
            fullName: `${baseName} · 左耳`,
            pct: lp,
            isAcOnly: false,
            isCharging: !!b.leftCharging,
            isPending: false,
            sub: b.leftCharging ? `${baseName} · 充电中` : baseName,
            kind: "earbudL",
            badge: "L",
            low: !b.leftCharging && lp <= 20
          });
        }
        if (hasR) {
          const rp = Math.max(0, Math.min(100, Math.round(b.rightPercent)));
          entries.push({
            name: "右耳",
            fullName: `${baseName} · 右耳`,
            pct: rp,
            isAcOnly: false,
            isCharging: !!b.rightCharging,
            isPending: false,
            sub: b.rightCharging ? `${baseName} · 充电中` : baseName,
            kind: "earbudR",
            badge: "R",
            low: !b.rightCharging && rp <= 20
          });
        }
        if (hasC) {
          const cp = Math.max(0, Math.min(100, Math.round(b.casePercent)));
          entries.push({
            name: "充电仓",
            fullName: `${baseName} · 充电仓`,
            pct: cp,
            isAcOnly: false,
            isCharging: !!b.caseCharging,
            isPending: false,
            sub: b.caseCharging ? `${baseName} · 充电中` : baseName,
            kind: "btcase",
            low: !b.caseCharging && cp <= 20
          });
        }
      } else {
        const pct = Math.max(0, Math.min(100, Math.round(b.batteryPercent ?? 0)));
        entries.push({
          name: baseName,
          fullName: baseName,
          pct,
          isAcOnly: false,
          isPending: !!b.isPending,
          isCharging: false,
          sub: b.detail || "蓝牙已连接",
          kind: b.kind || "device",
          low: !b.isPending && pct <= 20
        });
      }
    }

    entries.push(pcEntry);
    return entries;
  }

  function renderRingItem(d, ringSizeClass = "") {
    const C = 100.5;
    const off = (C - (C * (d.isPending ? 35 : d.pct)) / 100).toFixed(1);
    const color = d.isPending ? "var(--accent)" : (d.low ? "#ff453a" : "#32d74b");
    const valTxt = d.isAcOnly ? "AC" : (d.isPending ? "--" : `${d.pct}%`);
    return `
      <div class="bt-ring-item ${ringSizeClass}" title="${esc(d.fullName)} · ${esc(d.sub)}">
        <div class="ring-box bt-ring-box">
          <svg class="ring" viewBox="0 0 40 40">
            <circle class="bg" cx="20" cy="20" r="16"/>
            <circle class="fg" cx="20" cy="20" r="16" style="stroke:${color};stroke-dasharray:${C};stroke-dashoffset:${off}"/>
          </svg>
          <div class="ring-num bt-ring-ic">
            ${BT_KIND_ICONS[d.kind] || BT_KIND_ICONS.device}
          </div>
        </div>
        <div class="bt-ring-val">${valTxt}${d.isCharging ? BT_BOLT_SVG : ""}</div>
        <div class="bt-ring-name">${esc(d.name)}</div>
      </div>`;
  }

  function renderBatteryRow(d, showSub = false) {
    const color = d.isPending ? "var(--accent)" : (d.low ? "#ff453a" : "#32d74b");
    const valTxt = d.isAcOnly ? "AC" : (d.isPending ? "--%" : `${d.pct}%${d.isCharging ? BT_BOLT_SVG : ""}`);
    return `
      <div class="bt-row-item">
        <span class="bt-row-ic">${BT_KIND_ICONS[d.kind] || BT_KIND_ICONS.device}</span>
        <div class="bt-row-mid">
          <div class="bt-row-top">
            <span class="bt-row-name" title="${esc(d.fullName)} · ${esc(d.sub)}">${esc(d.fullName)}</span>
            <b class="bt-row-pct" style="color:${d.low ? "#ff453a" : "var(--text)"}">${valTxt}</b>
          </div>
          <div class="bt-bar"><i style="width:${d.isPending ? 35 : d.pct}%;background:${color};opacity:${d.isPending ? 0.5 : 1}"></i></div>
          ${showSub ? `<div class="bt-row-sub">${esc(d.sub)}</div>` : ""}
        </div>
      </div>`;
  }

  function render() {
    const m = ctx.getTelemetry()?.metrics || {};
    const btList = ctx.getBluetoothBatteries?.() || [];
    const size = ctx.instance.size;
    const devices = buildDisplayEntries(m, btList);
    stage.dataset.wheelActive = (size !== "Slim" && devices.length > capForSize(size)) ? "1" : "0";

    if (size === "Slim") {
      if (slimIdx >= devices.length) slimIdx = (!m.hasBattery && devices.length > 1) ? 1 : 0;
      const hero = devices[slimIdx] || devices[0];
      const C = 100.5;
      const off = (C - (C * (hero.isPending ? 35 : hero.pct)) / 100).toFixed(1);
      const color = hero.isPending ? "var(--accent)" : (hero.low ? "#ff453a" : "#32d74b");
      const canCycle = devices.length > 1;
      stage.innerHTML = `
        <div class="bt-slim${canCycle ? " can-cycle" : ""}"${!canCycle ? ` title="${esc(hero.fullName)} · ${esc(hero.sub)}"` : ""}>
          <div class="ring-box bt-slim-ring">
            <svg class="ring" viewBox="0 0 40 40"><circle class="bg" cx="20" cy="20" r="16"/><circle class="fg" cx="20" cy="20" r="16" style="stroke:${color};stroke-dasharray:${C};stroke-dashoffset:${off}"/></svg>
            <div class="ring-num bt-ic-in">${BT_KIND_ICONS[hero.kind] || BT_KIND_ICONS.device}</div>
          </div>
          <div class="bt-slim-txt">
            <span class="bt-slim-name">${esc(hero.name)}</span>
            <b class="bt-slim-val">${hero.isAcOnly ? "AC" : (hero.isPending ? "已连接" : `${hero.pct}%${hero.isCharging ? BT_BOLT_SVG : ""}`)}</b>
          </div>
          ${canCycle ? `<button type="button" class="bt-slim-dots" title="切换下一个设备 (${slimIdx + 1}/${devices.length})"><i class="${slimIdx % 2 === 0 ? "on" : ""}"></i><i class="${slimIdx % 2 === 1 ? "on" : ""}"></i></button>` : ""}
        </div>`;
      return;
    }

    if (size === "Small") {
      if (devices.length === 1) {
        const d0 = devices[0];
        const C = 106.8;
        const off = (C - (C * d0.pct) / 100).toFixed(1);
        const color = d0.low ? "#ff453a" : "#32d74b";
        stage.innerHTML = `
          <div class="bt-single">
            <div class="ring-box bt-big-box">
              <svg class="batt-ring" viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="17"/><circle class="fg" cx="22" cy="22" r="17" style="stroke:${color};stroke-dashoffset:${off}"/></svg>
              <div class="ring-num bt-single-ic">${BT_KIND_ICONS[d0.kind] || BT_KIND_ICONS.device}</div>
            </div>
            <div class="bt-single-val">${d0.isAcOnly ? "AC" : `${d0.pct}%`}${d0.isCharging ? BT_BOLT_SVG : ""}</div>
            <div class="batt-note">${esc(d0.sub)}</div>
          </div>`;
      } else {
        const cap = 4;
        const maxOff = Math.max(0, devices.length - cap);
        if (pageOffset > maxOff) pageOffset = maxOff;
        const shown = devices.slice(pageOffset, pageOffset + cap);
        stage.innerHTML = `
          <div class="bt-ring-grid small count-${shown.length}">
            ${shown.map(d => renderRingItem(d, "sm")).join("")}
          </div>
          ${renderPagerDots(devices.length, cap)}`;
      }
      return;
    }

    if (size === "Medium") {
      const cap = 4;
      const maxOff = Math.max(0, devices.length - cap);
      if (pageOffset > maxOff) pageOffset = maxOff;
      const shown = devices.slice(pageOffset, pageOffset + cap);
      stage.innerHTML = `
        <div class="bt-head-row">
          <div class="w-title">${BT_KIND_ICONS.device}电量</div>
          ${renderPagerDots(devices.length, cap)}
        </div>
        <div class="bt-ring-grid medium">
          ${shown.map(d => renderRingItem(d, "md")).join("")}
        </div>`;
      return;
    }

    const cap = 6;
    const maxOff = Math.max(0, devices.length - cap);
    if (pageOffset > maxOff) pageOffset = maxOff;
    const shownLarge = devices.slice(pageOffset, pageOffset + cap);
    stage.innerHTML = `
      <div class="bt-head-row">
        <div class="w-title">${BT_KIND_ICONS.device}电量</div>
        ${renderPagerDots(devices.length, cap)}
      </div>
      <div class="bt-rows large">
        ${shownLarge.map(d => renderBatteryRow(d, true)).join("")}
      </div>`;
  }

  stage.addEventListener("click", e => {
    if (ctx.isEditing?.()) return;
    const m = ctx.getTelemetry()?.metrics || {};
    const btList = ctx.getBluetoothBatteries?.() || [];
    const total = buildDisplayEntries(m, btList).length;
    const size = ctx.instance.size;

    if (size === "Slim") {
      if (total <= 1) return;
      e.stopPropagation();
      slimIdx = (slimIdx + 1) % total;
      render();
      return;
    }

    const cap = capForSize(size);
    const maxOff = Math.max(0, total - cap);
    if (maxOff <= 0) return;
    if (e.target.closest(".bt-pager") || size === "Small") {
      e.stopPropagation();
      pageOffset = (pageOffset + 1) % (maxOff + 1);
      render();
    }
  });

  stage.addEventListener("wheel", e => {
    if (ctx.isEditing?.()) return;
    const size = ctx.instance.size;
    if (size === "Slim") return;
    const m = ctx.getTelemetry()?.metrics || {};
    const btList = ctx.getBluetoothBatteries?.() || [];
    const total = buildDisplayEntries(m, btList).length;
    const cap = capForSize(size);
    const maxOff = Math.max(0, total - cap);
    if (maxOff <= 0) return;
    e.preventDefault();
    e.stopPropagation();
    const next = pageOffset + (e.deltaY > 0 ? 1 : -1);
    pageOffset = Math.max(0, Math.min(maxOff, next));
    render();
  }, { passive: false });

  let lastDayKey = "";
  function tickClock() {
    const now = new Date();
    const dayKey = formatYmd(now.getFullYear(), now.getMonth(), now.getDate());
    if (lastDayKey && dayKey !== lastDayKey) {
      lastDayKey = dayKey;
      render();
    } else if (!lastDayKey) {
      lastDayKey = dayKey;
    }
  }

  render();

  return {
    updateTelemetry: () => render(),
    updateBluetooth: () => render(),
    tickClock,
    onResize: () => render(),
    unmount() {
      nodes.forEach(n => n.remove());
      el.classList.remove("w-batt");
    }
  };
}
