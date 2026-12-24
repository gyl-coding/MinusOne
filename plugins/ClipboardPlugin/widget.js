function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtRelativeTime(ms) {
  if (!ms) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 45) return "刚刚";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}小时前`;
  return `${Math.floor(diffSec / 86400)}天前`;
}

const CLIP_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="4" rx="1"/><path d="M9 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-3"/></svg>';
const PIN_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 17v5"/><path d="M8 3h8l-1.5 6 3.5 3v2H6v-2l3.5-3L8 3z"/></svg>';

export function mount(el, ctx) {
  el.classList.add("w-clip");

  let query = "";
  let copiedId = "";
  let copiedTimer = null;

  const root = document.createElement("div");
  root.className = "cb-wrap";
  root.innerHTML = `
    <div class="cb-head">
      <div class="w-title">${CLIP_SVG}<span>剪切板</span></div>
      <div class="cb-head-r">
        <span class="cb-cnt">0/50</span>
        <button type="button" class="cb-clear">清空</button>
      </div>
    </div>
    <div class="cb-search-row">
      <input type="text" class="cb-search-in" placeholder="搜索最近 50 条剪切板记录..." spellcheck="false" />
    </div>
    <div class="cb-list"></div>`;

  const cntEl = root.querySelector(".cb-cnt");
  const clearBtn = root.querySelector(".cb-clear");
  const searchIn = root.querySelector(".cb-search-in");
  const listEl = root.querySelector(".cb-list");

  // 工具箱已有标题，合并计数与清空按钮，避免重复占一行。
  const actions = root.querySelector(".cb-head-r");
  if (ctx.toolNav) {
    ctx.toolNav.append(actions);
    actions.style.marginLeft = "auto";
    root.querySelector(".cb-head").remove();
  }

  function getItems() {
    return ctx.clipboard?.getItems() || [];
  }

  function render() {
    const sz = ctx.instance.size || "Medium";
    if (ctx.toolNav) actions.style.display = sz === "Slim" || sz === "Small" ? "none" : "";
    const all = getItems();
    cntEl.textContent = `${all.length}/50`;
    clearBtn.style.display = all.some(x => !x.pinned) ? "" : "none";

    const q = sz === "Large" ? query.trim().toLowerCase() : "";
    let filtered = q
      ? all.filter(x => String(x.text || x.preview || "").toLowerCase().includes(q))
      : all;

    if (sz === "Slim") filtered = filtered.slice(0, 2);
    else if (sz === "Small") filtered = filtered.slice(0, 3);

    if (!filtered.length) {
      listEl.innerHTML = `<div class="cb-empty">${q ? "无匹配记录" : "复制文本、图片或文件后自动记录（最多 50 条）"}</div>`;
      return;
    }

    listEl.innerHTML = filtered.map(item => {
      const isCopied = copiedId === item.id;
      const preview = item.preview || item.text || "";
      const thumbHtml = (item.kind === "image" && item.thumbDataUrl && (sz === "Medium" || sz === "Large"))
        ? `<img class="cb-thumb" src="${esc(item.thumbDataUrl)}" alt="" />`
        : "";
      const timeTxt = isCopied ? "已复制" : fmtRelativeTime(item.timeMs);

      return `
        <div class="cb-item${item.pinned ? " pinned" : ""}${isCopied ? " copied" : ""}" data-id="${esc(item.id)}" title="${esc((item.text || preview).slice(0, 260))}">
          ${thumbHtml}
          <div class="cb-body">
            <div class="cb-txt">${esc(preview)}</div>
          </div>
          <span class="cb-time">${esc(timeTxt)}</span>
          <div class="cb-ops">
            <button type="button" class="cb-op pin${item.pinned ? " on" : ""}" data-pin="${esc(item.id)}"${item.pinned ? "" : ` title="置顶（不被淘汰）"`}>${PIN_SVG}</button>
            <button type="button" class="cb-op del" data-del="${esc(item.id)}">×</button>
          </div>
        </div>`;
    }).join("");
  }

  clearBtn.addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    ctx.clipboard?.clear();
  });

  searchIn.addEventListener("input", () => {
    query = searchIn.value;
    render();
  });

  searchIn.addEventListener("click", e => e.stopPropagation());
  searchIn.addEventListener("keydown", e => e.stopPropagation());

  listEl.addEventListener("click", e => {
    if (ctx.isEditing?.()) return;
    const pinBtn = e.target.closest("button[data-pin]");
    if (pinBtn) {
      e.stopPropagation();
      ctx.clipboard?.pin(pinBtn.dataset.pin);
      return;
    }
    const delBtn = e.target.closest("button[data-del]");
    if (delBtn) {
      e.stopPropagation();
      ctx.clipboard?.remove(delBtn.dataset.del);
      return;
    }
    const row = e.target.closest(".cb-item[data-id]");
    if (!row) return;
    e.stopPropagation();
    const id = row.dataset.id;
    ctx.clipboard?.copy(id);
    copiedId = id;
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      copiedId = "";
      render();
    }, 1300);
    render();
  });

  render();
  el.prepend(root);

  return {
    onClipboardUpdated() {
      render();
    },
    onClipboardCopied(msg) {
      if (msg && msg.id === copiedId && msg.ok === false) {
        copiedId = "";
        if (copiedTimer) { clearTimeout(copiedTimer); copiedTimer = null; }
        render();
      }
    },
    onResize() {
      render();
    },
    clockRate: () => "minute",
    tickClock: render,
    unmount() {
      if (copiedTimer) clearTimeout(copiedTimer);
      if (ctx.toolNav) actions.remove();
      root.remove();
    }
  };
}
