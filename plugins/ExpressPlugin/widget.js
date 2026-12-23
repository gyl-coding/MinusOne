// 快递追踪插件：离线识别 15+ 主流快递前缀 + 多包裹时间轴管理 + 官网一键核验 + 可选自定义 HTTPS 同步。
const SYNC_TTL = 15 * 60 * 1000;

const CARRIERS = [
  { code: "shunfeng", name: "顺丰速运", short: "顺丰", color: "#2c2c2e", re: /^SF\d{10,15}$/i },
  { code: "jd", name: "京东物流", short: "京东", color: "#e1251b", re: /^(JD|JDVA|JDV|JDX)\w{8,16}$/i },
  { code: "yuantong", name: "圆通速递", short: "圆通", color: "#5e5ce6", re: /^YT\d{11,15}$/i },
  { code: "shentong", name: "申通快递", short: "申通", color: "#ff9500", re: /^(773|777|ST)\d{10,14}$/i },
  { code: "zhongtong", name: "中通快递", short: "中通", color: "#0a84ff", re: /^(73|75|78|ZT)\d{10,14}$/i },
  { code: "yunda", name: "韵达快递", short: "韵达", color: "#ff9f0a", re: /^(31|43|46|YD)\d{10,14}$/i },
  { code: "jtexpress", name: "极兔速递", short: "极兔", color: "#ff3b30", re: /^JT\d{11,15}$/i },
  { code: "ems", name: "中国邮政", short: "邮政", color: "#30d158", re: /^(10|11|97|98|E[A-Z])\d{9,13}/i },
  { code: "debang", name: "德邦快递", short: "德邦", color: "#3b82f6", re: /^DPK\d{10,14}$/i },
  { code: "cainiao", name: "菜鸟速递", short: "菜鸟", color: "#007aff", re: /^(61|CN|LP)\d{10,16}$/i },
  { code: "tiantian", name: "天天快递", short: "天天", color: "#64d2ff", re: /^(TT|66)\d{10,14}$/i },
  { code: "baishi", name: "百世快递", short: "百世", color: "#ff6b35", re: /^(55|BS)\d{10,14}$/i },
  { code: "zjs", name: "宅急送", short: "宅急", color: "#5856d6", re: /^ZJS\d{8,14}$/i },
  { code: "dhl", name: "DHL 国际", short: "DHL", color: "#eab308", re: /^JD\d{16,}$/i },
  { code: "ups", name: "UPS 国际", short: "UPS", color: "#92400e", re: /^1Z[0-9A-Z]{16}$/i }
];

const STATUS_META = [
  { key: "pending", label: "待揽收", cls: "st-pending" },
  { key: "shipping", label: "运输中", cls: "st-shipping" },
  { key: "delivering", label: "派送中", cls: "st-delivering" },
  { key: "signed", label: "已签收", cls: "st-signed" }
];

const ICON_BOX = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="M3.3 7l8.7 5 8.7-5"/><path d="M12 22V12"/></svg>';
const ICON_EXT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><path d="M15 3h6v6"/><path d="M10 14L21 3"/></svg>';
const ICON_COPY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
const ICON_PLUS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>';
const ICON_X = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
const ICON_GEAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
const ICON_REFRESH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>';

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function detectCarrier(num) {
  const clean = String(num || "").trim().toUpperCase();
  for (const c of CARRIERS) {
    if (c.re.test(clean)) return c;
  }
  return { code: "auto", name: "标准快递", short: "快递", color: "#0a84ff" };
}

function formatNowHm() {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mi = String(d.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${mi}`;
}

function defaultPackages() {
  return [
    {
      id: "exp_demo_1",
      num: "SF1420987654321",
      carrier: "shunfeng",
      carrierName: "顺丰速运",
      short: "顺丰",
      color: "#2c2c2e",
      note: "机械键盘（示例）",
      status: "delivering",
      tracks: [
        { time: "今天 09:42", text: "快件已到达所在营业点，快递员正在派送中" },
        { time: "昨天 22:18", text: "快件已从区域分拨中心发车" },
        { time: "昨天 14:05", text: "顺丰速运已收取快件" }
      ],
      updatedAt: Date.now()
    },
    {
      id: "exp_demo_2",
      num: "JDVA29384756102",
      carrier: "jd",
      carrierName: "京东物流",
      short: "京东",
      color: "#e1251b",
      note: "桌面支架（示例）",
      status: "shipping",
      tracks: [
        { time: "今天 06:15", text: "快件已发往同城分拣中心" },
        { time: "昨天 19:30", text: "仓库已完成出库打包" }
      ],
      updatedAt: Date.now()
    }
  ];
}

function statusInfo(key) {
  return STATUS_META.find(s => s.key === key) || STATUS_META[1];
}

function statusIndex(key) {
  const idx = STATUS_META.findIndex(s => s.key === key);
  return idx >= 0 ? idx : 1;
}

function tailNum(num) {
  const s = String(num || "").trim();
  if (s.length <= 8) return s;
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

export function mount(el, ctx) {
  el.classList.add("w-exp");
  el.dataset.size = ctx.instance.size;

  const isPreview = Boolean(el.closest(".lib-prev-stage")) || String(ctx.instance?.id || "").startsWith("prev");
  const saved = ctx.getPluginConfig() || {};
  const cfg = {
    items: Array.isArray(saved.items) && saved.items.length ? saved.items.map(x => ({ ...x, tracks: Array.isArray(x.tracks) ? x.tracks.slice(0, 8) : [] })) : defaultPackages(),
    activeId: typeof saved.activeId === "string" ? saved.activeId : "",
    apiTemplate: typeof saved.apiTemplate === "string" ? saved.apiTemplate : ""
  };
  if (!cfg.activeId && cfg.items.length) cfg.activeId = cfg.items[0].id;

  let showSettings = false;
  let toastText = "";
  let toastTimer = null;
  let syncing = false;
  let unmounted = false;
  const inflight = new Set();

  const root = document.createElement("div");
  root.className = "exp-wrap";
  el.prepend(root);

  function persist() {
    ctx.savePluginConfig(cfg);
  }

  function flashToast(msg) {
    toastText = msg;
    render();
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastText = "";
      if (!unmounted) render();
    }, 1800);
  }

  function getActive() {
    if (!cfg.items.length) return null;
    return cfg.items.find(x => x.id === cfg.activeId) || cfg.items[0];
  }

  async function syncCustomApi(force = false) {
    if (isPreview || !cfg.apiTemplate || !/^https:\/\//i.test(cfg.apiTemplate.trim())) return;
    if (!force && document.body.classList.contains("paused")) return;
    const active = getActive();
    if (!active || active.status === "signed") return;
    syncing = true;
    render();
    try {
      const url = cfg.apiTemplate.trim().replace(/\{num\}/gi, encodeURIComponent(active.num));
      if (!/^https:\/\//i.test(url)) return;
      const ctrl = new AbortController();
      inflight.add(ctrl);
      const tid = setTimeout(() => ctrl.abort(), 7000);
      const resp = await fetch(url, { signal: ctrl.signal });
      clearTimeout(tid);
      inflight.delete(ctrl);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      const rawTracks = json?.tracks || json?.data?.list || json?.data || [];
      if (Array.isArray(rawTracks) && rawTracks.length) {
        const mapped = rawTracks.slice(0, 8).map(t => ({
          time: String(t.time || t.ftime || t.AcceptTime || formatNowHm()),
          text: String(t.context || t.text || t.AcceptStation || t.desc || "")
        })).filter(t => t.text);
        if (mapped.length) {
          const prevTop = active.tracks[0]?.text || "";
          active.tracks = mapped;
          active.updatedAt = Date.now();
          if (/签收/.test(mapped[0].text)) active.status = "signed";
          else if (/派送|派件/.test(mapped[0].text)) active.status = "delivering";
          else active.status = "shipping";
          persist();
          if (prevTop && prevTop !== mapped[0].text) {
            ctx.notify?.({
              title: active.note || active.carrierName,
              body: mapped[0].text,
              category: "plugin.express",
              categoryLabel: "快递追踪"
            });
          }
          flashToast("已同步物流");
        }
      }
    } catch {
      if (force) flashToast("接口同步失败");
    } finally {
      syncing = false;
      if (!unmounted) render();
    }
  }

  function render() {
    const sz = ctx.instance.size || "Medium";
    el.dataset.size = sz;
    const active = getActive();

    if (!active) {
      root.innerHTML = `<div class="exp-empty">${ICON_BOX}<span>暂无包裹</span></div>`;
      return;
    }

    const st = statusInfo(active.status);
    const stIdx = statusIndex(active.status);
    const latest = active.tracks[0] || { time: formatNowHm(), text: "点击右侧按钮跳转官网查询实时轨迹" };

    if (sz === "Slim") {
      root.innerHTML = `
        <div class="exp-slim" data-act="cycle-pkg" title="点击切换下一个包裹">
          <span class="exp-badge" style="background:${esc(active.color)}">${esc(active.short)}</span>
          <div class="exp-slim-mid">
            <div class="exp-slim-note">${esc(active.note || active.carrierName)}</div>
            <div class="exp-slim-sub">${esc(tailNum(active.num))}</div>
          </div>
          <span class="exp-st ${st.cls}">${esc(st.label)}</span>
        </div>`;
      return;
    }

    if (sz === "Small") {
      root.innerHTML = `
        <div class="exp-sm">
          <div class="exp-sm-top">
            <span class="exp-badge sm" style="background:${esc(active.color)}">${esc(active.short)}</span>
            <button type="button" class="exp-st ${st.cls}" data-act="cycle-status" title="点击切换包裹状态">${esc(st.label)}</button>
          </div>
          <div class="exp-sm-mid" data-act="copy-num" title="点击复制完整单号">
            <div class="exp-sm-note">${esc(active.note || active.carrierName)}</div>
            <div class="exp-sm-num">${esc(toastText || tailNum(active.num))}</div>
          </div>
          <div class="exp-sm-foot">
            <span class="exp-sm-track">${esc(latest.text)}</span>
            <button type="button" class="exp-ico-btn" data-act="open-web" title="打开官网实时核验">${ICON_EXT}</button>
          </div>
        </div>`;
      return;
    }

    if (sz === "Medium") {
      root.innerHTML = `
        <div class="exp-med">
          <div class="exp-med-left">
            <div class="exp-med-head">${ICON_BOX}<span>快递 (${cfg.items.length})</span></div>
            <div class="exp-pkg-list">
              ${cfg.items.slice(0, 3).map(pkg => {
                const pst = statusInfo(pkg.status);
                return `
                  <button type="button" class="exp-pkg-item${pkg.id === active.id ? " is-on" : ""}" data-pick="${esc(pkg.id)}">
                    <span class="exp-dot ${pst.cls}"></span>
                    <span class="exp-pkg-name">${esc(pkg.note || pkg.carrierName)}</span>
                  </button>`;
              }).join("")}
            </div>
          </div>
          <div class="exp-med-right">
            <div class="exp-detail-top">
              <span class="exp-badge sm" style="background:${esc(active.color)}">${esc(active.short)}</span>
              <span class="exp-detail-num" data-act="copy-num" title="点击复制单号">${esc(toastText || tailNum(active.num))}</span>
              <button type="button" class="exp-ico-btn" data-act="copy-num" title="复制单号">${ICON_COPY}</button>
              <button type="button" class="exp-ico-btn" data-act="open-web" title="官网实时查询">${ICON_EXT}</button>
            </div>
            <div class="exp-timeline med">
              ${active.tracks.slice(0, 2).map((t, i) => `
                <div class="exp-tl-row${i === 0 ? " is-first" : ""}">
                  <i class="exp-tl-dot"></i>
                  <div class="exp-tl-body">
                    <div class="exp-tl-txt">${esc(t.text)}</div>
                    <div class="exp-tl-time">${esc(t.time)}</div>
                  </div>
                </div>`).join("")}
            </div>
          </div>
        </div>`;
      return;
    }

    // Large (312x312)
    root.innerHTML = `
      <div class="exp-head">
        <div class="w-title">${ICON_BOX}快递追踪</div>
        <div class="exp-head-r">
          ${toastText ? `<span class="exp-toast">${esc(toastText)}</span>` : ""}
          ${cfg.apiTemplate ? `<button type="button" class="exp-ico-btn${syncing ? " is-spin" : ""}" data-act="sync" title="同步接口">${ICON_REFRESH}</button>` : ""}
          <button type="button" class="exp-ico-btn" data-act="open-web" title="打开官网核验">${ICON_EXT}</button>
          <button type="button" class="exp-ico-btn${showSettings ? " is-on" : ""}" data-act="toggle-set" title="自定义 HTTPS 查询接口">${ICON_GEAR}</button>
        </div>
      </div>
      ${showSettings ? `
        <div class="exp-set-box">
          <div class="exp-set-lbl">可选：个人 HTTPS 查询接口模板（使用 {num} 占位单号）</div>
          <div class="exp-set-row">
            <input type="text" class="exp-in" data-in-api value="${esc(cfg.apiTemplate)}" placeholder="https://example.com/track?num={num}" />
            <button type="button" class="exp-save-btn" data-act="save-api">保存</button>
          </div>
        </div>` : `
        <div class="exp-chips">
          ${cfg.items.map(pkg => `
            <div class="exp-chip${pkg.id === active.id ? " is-on" : ""}" data-pick="${esc(pkg.id)}">
              <span class="exp-chip-txt">${esc(pkg.note || pkg.carrierName)}</span>
              ${cfg.items.length > 1 ? `<button type="button" class="exp-chip-del" data-del="${esc(pkg.id)}" title="删除包裹">${ICON_X}</button>` : ""}
            </div>`).join("")}
        </div>
        <div class="exp-meta-bar">
          <span class="exp-badge sm" style="background:${esc(active.color)}">${esc(active.carrierName)}</span>
          <button type="button" class="exp-num-btn" data-act="copy-num" title="点击复制单号">${esc(active.num)} ${ICON_COPY}</button>
        </div>
        <div class="exp-steps">
          ${STATUS_META.map((m, idx) => `
            <button type="button" class="exp-step${idx <= stIdx ? " is-done" : ""}${idx === stIdx ? " is-cur" : ""}" data-set-st="${m.key}">
              <i></i><span>${m.label}</span>
            </button>`).join("")}
        </div>
        <div class="exp-timeline lg">
          ${active.tracks.slice(0, 5).map((t, i) => `
            <div class="exp-tl-row${i === 0 ? " is-first" : ""}">
              <i class="exp-tl-dot"></i>
              <div class="exp-tl-body">
                <div class="exp-tl-txt">${esc(t.text)}</div>
                <div class="exp-tl-time">${esc(t.time)}</div>
              </div>
            </div>`).join("")}
        </div>
        <div class="exp-add-bar">
          <input type="text" class="exp-in num" data-in-num placeholder="输入单号(自动识别)" maxlength="32" />
          <input type="text" class="exp-in note" data-in-note placeholder="备注" maxlength="16" />
          <button type="button" class="exp-add-btn" data-act="add-pkg" title="添加包裹">${ICON_PLUS}</button>
        </div>`}`;
  }

  function addPackage() {
    const numEl = root.querySelector("[data-in-num]");
    const noteEl = root.querySelector("[data-in-note]");
    if (!numEl) return;
    const num = numEl.value.trim().toUpperCase().replace(/\s+/g, "");
    if (num.length < 6) {
      flashToast("请输入有效单号");
      return;
    }
    const carrier = detectCarrier(num);
    const note = (noteEl?.value || "").trim() || `${carrier.short}包裹`;
    const pkg = {
      id: "exp_" + Date.now().toString(36),
      num,
      carrier: carrier.code,
      carrierName: carrier.name,
      short: carrier.short,
      color: carrier.color,
      note,
      status: "shipping",
      tracks: [
        { time: formatNowHm(), text: `已添加 ${carrier.name} 单号，点击右上角可直达官网查询` }
      ],
      updatedAt: Date.now()
    };
    cfg.items.unshift(pkg);
    if (cfg.items.length > 8) cfg.items = cfg.items.slice(0, 8);
    cfg.activeId = pkg.id;
    persist();
    render();
    if (cfg.apiTemplate) syncCustomApi(true);
  }

  root.addEventListener("click", e => {
    if (ctx.isEditing?.()) return;
    if (e.target.closest("input")) {
      e.stopPropagation();
      return;
    }
    const delBtn = e.target.closest("[data-del]");
    if (delBtn) {
      e.stopPropagation();
      const id = delBtn.dataset.del;
      cfg.items = cfg.items.filter(x => x.id !== id);
      if (cfg.activeId === id && cfg.items.length) cfg.activeId = cfg.items[0].id;
      persist();
      render();
      return;
    }
    const pickEl = e.target.closest("[data-pick]");
    if (pickEl) {
      e.stopPropagation();
      cfg.activeId = pickEl.dataset.pick;
      persist();
      render();
      return;
    }
    const stBtn = e.target.closest("[data-set-st]");
    if (stBtn) {
      e.stopPropagation();
      const active = getActive();
      if (!active) return;
      const nextSt = stBtn.dataset.setSt;
      if (active.status !== nextSt) {
        active.status = nextSt;
        const meta = statusInfo(nextSt);
        active.tracks.unshift({ time: formatNowHm(), text: `状态已更新为「${meta.label}」` });
        active.tracks = active.tracks.slice(0, 8);
        active.updatedAt = Date.now();
        persist();
        render();
      }
      return;
    }
    const actEl = e.target.closest("[data-act]");
    if (!actEl) return;
    e.stopPropagation();
    const act = actEl.dataset.act;
    const active = getActive();
    if (act === "cycle-pkg" && cfg.items.length > 1) {
      const idx = cfg.items.findIndex(x => x.id === active?.id);
      cfg.activeId = cfg.items[(idx + 1) % cfg.items.length].id;
      persist();
      render();
    } else if (act === "cycle-status" && active) {
      const next = STATUS_META[(statusIndex(active.status) + 1) % STATUS_META.length];
      active.status = next.key;
      active.tracks.unshift({ time: formatNowHm(), text: `状态已更新为「${next.label}」` });
      active.tracks = active.tracks.slice(0, 8);
      persist();
      render();
    } else if (act === "copy-num" && active) {
      ctx.copyText?.(active.num);
      flashToast("已复制单号");
    } else if (act === "open-web" && active) {
      const url = `https://www.kuaidi100.com/?nu=${encodeURIComponent(active.num)}`;
      ctx.launch?.(url);
    } else if (act === "add-pkg") {
      addPackage();
    } else if (act === "toggle-set") {
      showSettings = !showSettings;
      render();
    } else if (act === "save-api") {
      const val = (root.querySelector("[data-in-api]")?.value || "").trim();
      if (val && !/^https:\/\//i.test(val)) {
        flashToast("仅支持 https:// 接口");
        return;
      }
      cfg.apiTemplate = val;
      showSettings = false;
      persist();
      flashToast(val ? "接口已保存" : "已清除接口");
    } else if (act === "sync") {
      syncCustomApi(true);
    }
  });

  root.addEventListener("keydown", e => {
    if (ctx.isEditing?.()) return;
    if (e.target.matches("[data-in-num], [data-in-note]")) {
      e.stopPropagation();
      if (e.key === "Enter") addPackage();
    }
  });

  render();

  const cancelRefresh = isPreview ? null : ctx.setVisibleInterval(() => {
    if (document.body.classList.contains("paused")) return;
    if (cfg.apiTemplate) syncCustomApi(false);
  }, SYNC_TTL);

  return {
    onResize() {
      render();
    },
    unmount() {
      unmounted = true;
      cancelRefresh?.();
      if (toastTimer) clearTimeout(toastTimer);
      for (const ctrl of inflight) {
        try { ctrl.abort(); } catch {}
      }
      inflight.clear();
      el.classList.remove("w-exp");
      root.remove();
    }
  };
}
