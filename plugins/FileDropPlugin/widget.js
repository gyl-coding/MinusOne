// 局域网快传插件（兼容 LocalSend v2 开放协议 + 任意手机浏览器免安装直传 + 自定义接收目录）
function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtSize(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1073741824) return `${(n / 1073741824).toFixed(1)} GB`;
  if (n >= 1048576) return `${(n / 1048576).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

function shortDir(dir) {
  if (!dir) return "Downloads\\MinusOne";
  const parts = dir.replace(/\/+$/, "").replace(/\\+$/, "").split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return dir;
  return `…\\${parts[parts.length - 2]}\\${parts[parts.length - 1]}`;
}

export function mount(el, ctx) {
  el.classList.add("w-fdrop");

  const root = document.createElement("div");
  root.className = "fd-wrap";
  el.prepend(root);

  function render() {
    const fd = ctx.fileDrop?.getState?.() || {
      isRunning: false,
      alias: "MinusOne PC",
      lanIp: "127.0.0.1",
      port: 53317,
      shareUrl: "",
      receiveDirectory: "",
      peers: [],
      recentFiles: [],
      lastMessage: ""
    };
    const sz = ctx.instance.size || "Medium";
    const on = !!fd.isRunning;
    const peers = Array.isArray(fd.peers) ? fd.peers : [];
    const files = Array.isArray(fd.recentFiles) ? fd.recentFiles : [];

    // 1) Slim (148x66)
    if (sz === "Slim") {
      root.innerHTML = `
        <div class="fd-slim">
          <button type="button" class="fd-power${on ? " on" : ""}" data-act="toggle">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="M7 8l5-5 5 5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>
          </button>
          <div class="fd-slim-meta">
            <b>局域网快传</b>
            <span>${on ? esc(`${fd.lanIp}:${fd.port}`) : "点击开启接收"}</span>
          </div>
        </div>`;
      return;
    }

    // 2) Small (148x148)
    if (sz === "Small") {
      root.innerHTML = `
        <div class="fd-head">
          <div class="w-title">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="M7 8l5-5 5 5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>
            局域网快传
          </div>
          <button type="button" class="fd-pill${on ? " on" : ""}" data-act="toggle">${on ? "运行中" : "开启"}</button>
        </div>
        <div class="fd-sm-body">
          <div class="fd-addr" data-copy="${on ? esc(fd.shareUrl) : ""}">${on ? esc(fd.shareUrl) : "未开启接收"}</div>
          <div class="fd-sm-sub">${on ? `在线设备 ${peers.length} 台 · 已收 ${files.length} 个` : "兼容 LocalSend / 手机浏览器"}</div>
        </div>
        <div class="fd-sm-foot">
          <button type="button" class="fd-mini-btn" data-act="pickDir">目录</button>
          <button type="button" class="fd-mini-btn" data-act="openDir">打开</button>
        </div>`;
      return;
    }

    // 3) Medium (312x148)
    if (sz === "Medium") {
      root.innerHTML = `
        <div class="fd-head">
          <div class="w-title">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="M7 8l5-5 5 5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>
            局域网快传
          </div>
          <div class="fd-head-acts">
            <button type="button" class="fd-mini-btn" data-act="pickDir">设目录</button>
            <button type="button" class="fd-mini-btn" data-act="openDir">打开</button>
            <button type="button" class="fd-pill${on ? " on" : ""}" data-act="toggle">${on ? "接收中" : "开启"}</button>
          </div>
        </div>
        <div class="fd-med-main">
          <div class="fd-info-card">
            <div class="fd-addr" data-copy="${on ? esc(fd.shareUrl) : ""}">${on ? esc(fd.shareUrl) : "点击右上角「开启」启动服务"}</div>
            <div class="fd-dir-line">保存至：${esc(shortDir(fd.receiveDirectory))}</div>
          </div>
          <div class="fd-med-list">
            ${peers.length > 0
              ? peers.slice(0, 2).map(p => `
                  <button type="button" class="fd-peer-chip" data-send="${esc(p.fingerprint)}">
                    <span>${esc(p.alias)}</span><em>发文件</em>
                  </button>`).join("")
              : (files.length > 0
                  ? files.slice(0, 2).map(f => `
                      <button type="button" class="fd-file-chip" data-open="${esc(f.fullPath)}">
                        <span>${esc(f.fileName)}</span><em>${fmtSize(f.sizeBytes)}</em>
                      </button>`).join("")
                  : `<div class="fd-empty">支持 LocalSend（小米/OPPO/vivo/荣耀/iOS）及手机浏览器访问上方地址直传</div>`)}
          </div>
        </div>`;
      return;
    }

    // 4) Large (312x312)
    root.innerHTML = `
      <div class="fd-head">
        <div class="w-title">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="M7 8l5-5 5 5"/><path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/></svg>
          局域网快传
        </div>
        <div class="fd-head-acts">
          ${on ? `<button type="button" class="fd-mini-btn" data-act="refresh">刷新</button>` : ""}
          <button type="button" class="fd-pill${on ? " on" : ""}" data-act="toggle">${on ? "接收中" : "开启接收"}</button>
        </div>
      </div>
      <div class="fd-info-card large">
        <div class="fd-addr-row">
          <span class="fd-addr" data-copy="${on ? esc(fd.shareUrl) : ""}">${on ? esc(fd.shareUrl) : "服务未启动（开启后零流量局域网互传）"}</span>
          ${on ? `<span class="fd-badge">LocalSend 兼容</span>` : ""}
        </div>
        <div class="fd-dir-bar">
          <span class="fd-dir-line">接收目录：${esc(shortDir(fd.receiveDirectory))}</span>
          <div class="fd-dir-btns">
            <button type="button" class="fd-mini-btn" data-act="pickDir">更改</button>
            <button type="button" class="fd-mini-btn" data-act="openDir">打开</button>
          </div>
        </div>
      </div>
      <div class="fd-sec">
        <div class="fd-sec-hd">局域网设备（LocalSend · ${peers.length}）</div>
        <div class="fd-list">
          ${peers.length > 0
            ? peers.slice(0, 3).map(p => `
                <button type="button" class="fd-peer-chip" data-send="${esc(p.fingerprint)}">
                  <span>${esc(p.alias)} <small>${esc(p.ip)}</small></span><em>发送</em>
                </button>`).join("")
            : `<div class="fd-empty">${on ? "同一 Wi-Fi 下打开手机 LocalSend 或浏览器访问上方地址" : "开启后自动发现局域网内 LocalSend 设备"}</div>`}
        </div>
      </div>
      <div class="fd-sec grow">
        <div class="fd-sec-hd">最近接收（${files.length}）</div>
        <div class="fd-list">
          ${files.length > 0
            ? files.slice(0, 4).map(f => `
                <button type="button" class="fd-file-chip" data-open="${esc(f.fullPath)}">
                  <span>${esc(f.fileName)}</span><em>${fmtSize(f.sizeBytes)} · ${esc(f.receivedAt)}</em>
                </button>`).join("")
            : `<div class="fd-empty">暂无接收记录</div>`}
        </div>
      </div>`;
  }

  root.addEventListener("click", e => {
    if (ctx.isEditing?.()) return;
    const actBtn = e.target.closest("button[data-act]");
    if (actBtn) {
      e.stopPropagation();
      const act = actBtn.dataset.act;
      const fd = ctx.fileDrop?.getState?.();
      if (act === "toggle") ctx.fileDrop?.toggle?.(!(fd?.isRunning));
      else if (act === "refresh") ctx.fileDrop?.refresh?.();
      else if (act === "pickDir") ctx.fileDrop?.pickDir?.();
      else if (act === "openDir") ctx.fileDrop?.openDir?.();
      return;
    }

    const sendBtn = e.target.closest("button[data-send]");
    if (sendBtn) {
      e.stopPropagation();
      ctx.fileDrop?.sendToPeer?.(sendBtn.dataset.send);
      return;
    }

    const copyEl = e.target.closest("[data-copy]");
    if (copyEl && copyEl.dataset.copy) {
      e.stopPropagation();
      const urlToCopy = copyEl.dataset.copy;
      if (ctx.copyText) {
        ctx.copyText(urlToCopy);
      } else {
        navigator.clipboard?.writeText(urlToCopy).catch(() => {});
      }
      if (copyEl.dataset.flashing !== "1") {
        const orig = copyEl.textContent;
        copyEl.dataset.flashing = "1";
        copyEl.textContent = "已复制局域网地址";
        setTimeout(() => {
          if (copyEl.isConnected) {
            copyEl.textContent = orig;
            delete copyEl.dataset.flashing;
          }
        }, 1200);
      }
      return;
    }

    const openBtn = e.target.closest("button[data-open]");
    if (openBtn) {
      e.stopPropagation();
      ctx.launch?.(openBtn.dataset.open);
    }
  });

  render();

  return {
    onFileDropUpdated() {
      render();
    },
    onResize() {
      render();
    },
    unmount() {
      root.remove();
    }
  };
}
