function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function mountNodes(el, html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html.trim();
  const nodes = [...tpl.content.children];
  el.prepend(...nodes);
  return nodes;
}

export function mount(el, ctx) {
  el.classList.add("w-sys");
  const nodes = mountNodes(el, `
    <div class="sys-head">
      <div class="w-title"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 17h4l2-9 3 13 2.5-8 1.5 4h5"/></svg>系统占用</div>
      <span class="sys-ram-cap"></span>
    </div>
    <div class="sys-slim-row">
      <div class="sys-slim-pill">
        <div class="ring-box slim">
          <svg class="ring" viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="18"/><circle class="fg s-cpu-fg" cx="22" cy="22" r="18" style="--rc:#5ad1a5"/></svg>
        </div>
        <div class="sys-slim-meta"><span>CPU</span><b class="s-cpu-num">--%</b></div>
      </div>
      <div class="sys-slim-pill">
        <div class="ring-box slim">
          <svg class="ring" viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="18"/><circle class="fg s-ram-fg" cx="22" cy="22" r="18" style="--rc:#6ea8ff"/></svg>
        </div>
        <div class="sys-slim-meta"><span>内存</span><b class="s-ram-num">--%</b></div>
      </div>
    </div>
    <div class="sys-rings">
      <div class="ring-block">
        <div class="ring-box">
          <svg class="ring" viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="18"/><circle class="fg cpu-fg" cx="22" cy="22" r="18" style="--rc:#5ad1a5"/></svg>
          <div class="ring-num cpu-num">--%</div>
        </div>
        <div class="ring-label cpu-label">CPU</div>
      </div>
      <div class="ring-block gpu-block">
        <div class="ring-box">
          <svg class="ring" viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="18"/><circle class="fg gpu-fg" cx="22" cy="22" r="18" style="--rc:#bf5af2"/></svg>
          <div class="ring-num gpu-num">--%</div>
        </div>
        <div class="ring-label">GPU</div>
      </div>
      <div class="ring-block">
        <div class="ring-box">
          <svg class="ring" viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="18"/><circle class="fg ram-fg" cx="22" cy="22" r="18" style="--rc:#6ea8ff"/></svg>
          <div class="ring-num ram-num">--%</div>
        </div>
        <div class="ring-label">内存</div>
      </div>
      <div class="ring-block disk-block">
        <div class="ring-box">
          <svg class="ring" viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="18"/><circle class="fg disk-fg" cx="22" cy="22" r="18" style="--rc:#ff9f0a"/></svg>
          <div class="ring-num disk-num">--%</div>
        </div>
        <div class="ring-label">磁盘</div>
      </div>
      <div class="sys-bars">${"<i></i>".repeat(12)}</div>
    </div>
    <div class="sys-disks"></div>
    <div class="sys-foot">
      <div class="sys-foot-net">
        <span class="sys-io-item"><em>↓</em><b class="net-down">0 B/s</b></span>
        <span class="sys-io-item"><em>↑</em><b class="net-up">0 B/s</b></span>
      </div>
      <div class="sys-foot-disk">
        <span class="sys-io-item"><em>读</em><b class="disk-read">0 B/s</b></span>
        <span class="sys-io-item"><em>写</em><b class="disk-write">0 B/s</b></span>
      </div>
    </div>`);

  const cpuFg = el.querySelector(".cpu-fg");
  const ramFg = el.querySelector(".ram-fg");
  const gpuFg = el.querySelector(".gpu-fg");
  const diskFg = el.querySelector(".disk-fg");
  const sCpuFg = el.querySelector(".s-cpu-fg");
  const sRamFg = el.querySelector(".s-ram-fg");

  const cpuNum = el.querySelector(".cpu-num");
  const cpuLabel = el.querySelector(".cpu-label");
  const ramNum = el.querySelector(".ram-num");
  const gpuNum = el.querySelector(".gpu-num");
  const diskNum = el.querySelector(".disk-num");
  const sCpuNum = el.querySelector(".s-cpu-num");
  const sRamNum = el.querySelector(".s-ram-num");
  const ramCapEl = el.querySelector(".sys-ram-cap");

  const downEl = el.querySelector(".net-down");
  const upEl = el.querySelector(".net-up");
  const diskReadEl = el.querySelector(".disk-read");
  const diskWriteEl = el.querySelector(".disk-write");
  const disksEl = el.querySelector(".sys-disks");
  const bars = [...el.querySelectorAll(".sys-bars i")];

  const fmtRate = bps => bps >= 1048576 ? `${(bps / 1048576).toFixed(1)}M/s` : bps >= 1024 ? `${(bps / 1024).toFixed(0)}K/s` : `${Math.round(bps)}B/s`;

  let prevCpu = -1, prevRam = -1, prevGpu = -1, prevDiskPct = -1, prevDiskSig = "";
  let prevCpuOff = -1, prevRamOff = -1, prevGpuOff = -1, prevDiskOff = -1;
  let lastTelemetry = null, lastHist = null;

  function updateTelemetry(t, hist) {
    lastTelemetry = t;
    lastHist = hist;
    const m = t?.metrics || {};
    const C = 113.1;
    const clampPct = v => Math.max(0, Math.min(100, Number(v) || 0));
    const cpuRaw = clampPct(m.cpu);
    const ramRaw = clampPct(m.ram);
    const gpuRaw = clampPct(m.gpu);
    const cpu = Math.round(cpuRaw);
    const ram = Math.round(ramRaw);
    const gpu = Math.round(gpuRaw);

    let diskRaw = 0;
    if (Array.isArray(m.disks) && m.disks.length) {
      let sumUsed = 0, sumTotal = 0;
      for (const d of m.disks) {
        sumUsed += Number(d.usedGb || 0);
        sumTotal += Number(d.totalGb || 0);
      }
      diskRaw = sumTotal > 0 ? clampPct((sumUsed / sumTotal) * 100) : clampPct(m.disks[0].percent);
    }
    const diskPct = Math.round(diskRaw);

    const cpuOff = +(C - (C * cpuRaw) / 100).toFixed(2);
    if (Math.abs(cpuOff - prevCpuOff) >= 0.15) {
      prevCpuOff = cpuOff;
      const offStr = cpuOff.toFixed(2);
      cpuFg.style.strokeDashoffset = offStr;
      sCpuFg.style.strokeDashoffset = offStr;
    }
    if (cpu !== prevCpu) {
      prevCpu = cpu;
      cpuNum.textContent = `${cpu}%`;
      sCpuNum.textContent = `${cpu}%`;
    }

    const ramOff = +(C - (C * ramRaw) / 100).toFixed(2);
    if (Math.abs(ramOff - prevRamOff) >= 0.15) {
      prevRamOff = ramOff;
      const offStr = ramOff.toFixed(2);
      ramFg.style.strokeDashoffset = offStr;
      sRamFg.style.strokeDashoffset = offStr;
    }
    if (ram !== prevRam) {
      prevRam = ram;
      ramNum.textContent = `${ram}%`;
      sRamNum.textContent = `${ram}%`;
    }

    const gpuOff = +(C - (C * gpuRaw) / 100).toFixed(2);
    if (Math.abs(gpuOff - prevGpuOff) >= 0.15) {
      prevGpuOff = gpuOff;
      gpuFg.style.strokeDashoffset = gpuOff.toFixed(2);
    }
    if (gpu !== prevGpu) {
      prevGpu = gpu;
      gpuNum.textContent = `${gpu}%`;
    }

    const diskOff = +(C - (C * diskRaw) / 100).toFixed(2);
    if (Math.abs(diskOff - prevDiskOff) >= 0.15) {
      prevDiskOff = diskOff;
      diskFg.style.strokeDashoffset = diskOff.toFixed(2);
    }
    if (diskPct !== prevDiskPct) {
      prevDiskPct = diskPct;
      diskNum.textContent = `${diskPct}%`;
    }

    if (m.ramTotalGb > 0) {
      const capText = `${m.ramUsedGb} / ${m.ramTotalGb} GB`;
      if (ramCapEl.textContent !== capText) ramCapEl.textContent = capText;
    }

    const dTxt = fmtRate(m.downBps || 0);
    const uTxt = fmtRate(m.upBps || 0);
    if (downEl.textContent !== dTxt) downEl.textContent = dTxt;
    if (upEl.textContent !== uTxt) upEl.textContent = uTxt;

    const rTxt = fmtRate(m.diskReadBps || 0);
    const wTxt = fmtRate(m.diskWriteBps || 0);
    if (diskReadEl.textContent !== rTxt) diskReadEl.textContent = rTxt;
    if (diskWriteEl.textContent !== wTxt) diskWriteEl.textContent = wTxt;

    const cpuLblTxt = (ctx.instance.size === "Large" && typeof m.thermalTempC === "number")
      ? `CPU ${m.thermalTempC}°C`
      : "CPU";
    if (cpuLabel.textContent !== cpuLblTxt) cpuLabel.textContent = cpuLblTxt;

    if (ctx.instance.size === "Large") {
      const arr = hist || [];
      bars.forEach((b, i) => {
        const val = arr[arr.length - bars.length + i] ?? arr[i % arr.length] ?? 12;
        const scale = Math.max(0.10, Math.min(1, val / 100));
        b.style.transform = `scaleY(${scale.toFixed(2)})`;
      });
    }

    if (ctx.instance.size === "Large" && Array.isArray(m.disks) && m.disks.length) {
      const sig = m.disks.map(d => `${d.name}:${d.percent}`).join("|");
      if (sig !== prevDiskSig) {
        prevDiskSig = sig;
        disksEl.innerHTML = m.disks.slice(0, 3).map(d => `
          <div class="sys-disk-row">
            <span class="sys-disk-name">磁盘 ${esc(d.name)}</span>
            <div class="sys-disk-bar"><i style="width:${Number(d.percent) || 0}%"></i></div>
            <span class="sys-disk-val">${esc(d.usedGb)}/${esc(d.totalGb)}G</span>
          </div>`).join("");
      }
    }
  }

  updateTelemetry(ctx.getTelemetry(), []);

  return {
    updateTelemetry,
    onResize() {
      if (lastTelemetry) updateTelemetry(lastTelemetry, lastHist);
    },
    unmount() {
      nodes.forEach(n => n.remove());
      el.classList.remove("w-sys");
    }
  };
}
