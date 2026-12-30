const DEFAULT_ITEMS = [
  { id: "r1", text: "回顾今日核心待办事项", due: "18:00", done: false, notified: false },
  { id: "r2", text: "起身喝水与远眺休息", due: "", done: false, notified: false },
  { id: "r3", text: "整理桌面小组件布局", due: "", done: true, notified: true }
];

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

const weekdays = [..."一二三四五六日"];
const pad = n => String(n).padStart(2, "0");
const localDate = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
function repeatLabel(days) {
  if (!days?.length) return "";
  if (days.length === 7) return "每天";
  if (days.join() === "1,2,3,4,5") return "工作日";
  return "周" + days.map(day => weekdays[day-1]).join("、");
}

// 旧版新增时将毫秒时间写入 ID，只有重复提醒可能记录了完成日期。
function orderedItems(items) {
  return items.map((item, idx) => {
    const group = item.deleted ? 2 : item.done ? 1 : 0;
    const stamp = group === 2 ? item.deletedAt
      : group === 1 ? item.completedAt ?? Date.parse(item.doneDate || "")
      : item.createdAt ?? Number(/^r_(\d{13})$/.exec(item.id)?.[1]);
    return { item, idx, group, stamp: Number.isFinite(stamp) ? stamp : 0 };
  }).sort((a, b) => a.group - b.group || b.stamp - a.stamp || a.idx - b.idx);
}

export function mount(el, ctx) {
  el.classList.add("w-remind");

  let saved = ctx.getPluginConfig();
  if (!saved || !Array.isArray(saved.items)) {
    // Fallback check from legacy instance config if present
    let legacy = null;
    try {
      if (ctx.instance?.config?.items) legacy = JSON.parse(ctx.instance.config.items);
    } catch {}
    saved = {
      items: Array.isArray(legacy) && legacy.length
        ? legacy.map((x, i) => ({ ...x, id: x.id || `r_${i}`, text: x.text || "", due: x.due || (/^\d{1,2}:\d{2}$/.test(x.time || "") ? x.time : ""), done: !!x.done, notified: !!x.notified }))
        : DEFAULT_ITEMS.map(x => ({ ...x }))
    };
  }

  const cfg = saved;

  const root = document.createElement("div");
  root.className = "rm-wrap";
  root.innerHTML = `
    <div class="rm-head">
      <div class="w-title"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 6h3M4 12h3M4 18h3"/><path d="M11 6h9M11 12h9M11 18h9" opacity=".5"/></svg>提醒事项</div>
      <span class="rm-count"></span>
    </div>
    <div class="rm-list"></div>
    <div class="rm-add-bar">
      <input type="text" class="rm-in-txt" placeholder="新增提醒事项..." maxlength="60" />
      <button type="button" class="rm-tool rm-time" aria-label="选择时间" aria-expanded="false">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 6v6l4 2"/></svg>
      </button>
      <button type="button" class="rm-tool rm-repeat" aria-label="选择重复星期" aria-expanded="false">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m16 2 4 4-4 4M20 6H8a5 5 0 0 0-5 5m5 11-4-4 4-4M4 18h12a5 5 0 0 0 5-5"/></svg>
      </button>
      <button type="button" class="rm-add-btn" title="添加">+</button>
    </div>
    <div class="rm-picker" role="dialog" hidden data-no-stack-wheel="1"></div>`;

  const countEl = root.querySelector(".rm-count");
  const listEl = root.querySelector(".rm-list");
  const inTxt = root.querySelector(".rm-in-txt");
  const timeBtn = root.querySelector(".rm-time");
  const repeatBtn = root.querySelector(".rm-repeat");
  const picker = root.querySelector(".rm-picker");
  let due = "", repeatDays = [], opener = null;

  function updateTools() {
    timeBtn.classList.toggle("active", !!due);
    repeatBtn.classList.toggle("active", !!repeatDays.length);
    timeBtn.querySelector("span")?.remove();
    if (due) {
      const label = document.createElement("span");
      label.textContent = due;
      timeBtn.prepend(label);
    }
    timeBtn.setAttribute("aria-label", due || "选择时间");
    repeatBtn.setAttribute("aria-label", repeatLabel(repeatDays) || "选择重复星期");
  }

  function outside(e) {
    if (!picker.contains(e.target)) closePicker();
  }
  function closePicker(focus = false) {
    document.removeEventListener("pointerdown", outside, true);
    picker.hidden = true;
    opener?.setAttribute("aria-expanded", "false");
    if (focus) opener?.focus({ preventScroll: true });
    opener = null;
  }
  function openPicker(button) {
    if (ctx.isEditing?.()) return;
    closePicker();
    opener = button;
    opener.setAttribute("aria-expanded", "true");
    const clock = button === timeBtn;
    picker.setAttribute("aria-label", clock ? "选择时间" : "每周重复");
    const now = new Date(Date.now() + 60000);
    const values = due ? due.split(":") : [pad(now.getHours()), pad(now.getMinutes())];
    const spin = i => {
      const name = i ? "分钟" : "小时";
      const arrow = step => `<button type="button" aria-label="${step > 0 ? "增加" : "减少"}${name}" data-step="${step}"><svg viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="${step > 0 ? "M2 8l4-4 4 4" : "M2 4l4 4 4-4"}"/></svg></button>`;
      return `<div class="rm-spin">${arrow(1)}<input aria-label="${name}" inputmode="numeric" maxlength="2" value="${values[i]}"/>${arrow(-1)}</div>`;
    };
    picker.innerHTML = (clock
      ? `<div class="rm-clock">${spin(0)}:${spin(1)}</div>`
      : `<div class="rm-days">${weekdays.map((day,i) => `<button type="button" data-day="${i+1}" aria-label="周${day}" aria-pressed="${repeatDays.includes(i+1)}">${day}</button>`).join("")}</div>`) +
      '<div class="rm-pick-actions"><button type="button" class="rm-clear">清除</button><button type="button" class="rm-confirm">确定</button></div>';
    picker.hidden = false;
    document.addEventListener("pointerdown", outside, true);
    const fields = [...picker.querySelectorAll("input")];
    fields.forEach((field, i) => {
      const limit = i ? 60 : 24;
      function adjust(step) {
        const value = Math.min(limit-1, Number(field.value) || 0);
        field.value = pad((value + step + limit) % limit);
      }
      field.onfocus = () => field.select();
      field.oninput = () => { field.value = field.value.replace(/\D/g, ""); };
      field.onblur = () => adjust(0);
      field.onkeydown = e => {
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          e.preventDefault();
          adjust(e.key === "ArrowUp" ? 1 : -1);
        }
      };
      field.parentElement.querySelectorAll("button").forEach(btn => {
        btn.onclick = () => adjust(Number(btn.dataset.step));
      });
    });
    picker.querySelectorAll("[data-day]").forEach(btn => {
      btn.onclick = () => btn.setAttribute("aria-pressed", String(btn.getAttribute("aria-pressed") !== "true"));
    });
    function finish(clear) {
      if (clock) {
        fields.forEach(f => f.blur());
        due = clear ? "" : fields.map(f => f.value).join(":");
        if (clear) repeatDays = [];
      } else {
        repeatDays = clear ? [] : [...picker.querySelectorAll('[data-day][aria-pressed="true"]')].map(b => Number(b.dataset.day));
      }
      updateTools();
      closePicker(true);
      if (repeatDays.length && !due) openPicker(timeBtn);
    }
    picker.querySelector(".rm-clear").onclick = () => finish(true);
    picker.querySelector(".rm-confirm").onclick = () => finish(false);
    (fields[0] || picker.querySelector("button")).focus({ preventScroll: true });
  }
  picker.onkeydown = e => {
    e.stopPropagation();
    if (e.key === "Escape") closePicker(true);
    if (e.key === "Enter" && e.target.matches("input")) {
      e.preventDefault();
      picker.querySelector(".rm-confirm").click();
    }
  };
  picker.onclick = e => e.stopPropagation();
  timeBtn.onclick = e => { e.stopPropagation(); openPicker(timeBtn); };
  repeatBtn.onclick = e => { e.stopPropagation(); openPicker(repeatBtn); };

  function persist() {
    ctx.savePluginConfig(cfg);
  }

  function render() {
    const displayItems = orderedItems(cfg.items);
    const pendingCount = displayItems.filter(x => x.group === 0).length;
    countEl.textContent = pendingCount ? `${pendingCount} 项待办`
      : displayItems.some(x => x.group === 1) ? "全部完成" : "暂无待办";

    if (!displayItems.length) {
      listEl.innerHTML = `<div class="rm-empty">暂无提醒事项</div>`;
      return;
    }

    listEl.innerHTML = displayItems.map(({ item, idx }) => {
      if (item.deleted) {
        return `<div class="rm-item deleted" title="已删除：${esc(item.text)}">
          <span class="rm-txt">${esc(item.text)}</span><span class="rm-deleted-label">已删除</span>
        </div>`;
      }
      const due = (item.due || item.time || "").replace(/^(\d{4})-(\d\d)-(\d\d)[T ]/, (_, y, m, d) =>
        (Number(y) === new Date().getFullYear() ? "" : y + "/") + m + "/" + d + " ");
      const dueTxt = [repeatLabel(item.repeatDays), due].filter(Boolean).join(" ");
      const advance = item.advanceMinutes === null ? "不提醒" : item.advanceMinutes ? `提前${item.advanceMinutes}分钟提醒` : "";
      const tip = [item.text, dueTxt, advance, item.note].filter(Boolean).join(" · ");
      return `
        <div class="rm-item${item.done ? " done" : ""}" data-idx="${idx}" title="${esc(tip)}">
          <div class="box"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round"><path d="M4 12.5l5 5L20 6.5"/></svg></div>
          <span class="rm-txt">${esc(item.text)}</span>
          ${dueTxt ? `<span class="time">${esc(dueTxt)}</span>` : ""}
          <button type="button" class="rm-del" data-del="${idx}" title="删除">×</button>
        </div>`;
    }).join("");
  }

  function addItem() {
    const text = inTxt.value.trim();
    if (!text) return;
    if (repeatDays.length && !due) return openPicker(timeBtn);
    const createdAt = Date.now();
    const start = new Date(createdAt);
    // 已过的时刻从明天开始，避免刚保存就补发。普通待办不指定日期。
    if (due && due < pad(start.getHours()) + ":" + pad(start.getMinutes())) start.setDate(start.getDate()+1);
    cfg.items.unshift({
      id: "r_" + createdAt,
      createdAt,
      text,
      due: due && !repeatDays.length ? localDate(start) + "T" + due : due,
      ...(repeatDays.length ? { repeatDays, repeatFrom: localDate(start) } : {}),
      done: false,
      notified: false
    });
    inTxt.value = "";
    due = "";
    repeatDays = [];
    updateTools();
    persist();
    render();
    listEl.scrollTop = 0;
  }

  root.querySelector(".rm-add-btn").addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    addItem();
  });

  inTxt.addEventListener("click", e => e.stopPropagation());

  inTxt.addEventListener("keydown", e => {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    if (e.key === "Enter") addItem();
  });

  listEl.addEventListener("click", e => {
    if (ctx.isEditing?.()) return;
    const delBtn = e.target.closest("button[data-del]");
    if (delBtn) {
      e.stopPropagation();
      const item = cfg.items[Number(delBtn.dataset.del)];
      if (!item || item.deleted) return;
      item.deleted = true;
      item.deletedAt = Date.now();
      item.done = false;
      delete item.doneDate;
      persist();
      render();
      return;
    }
    const row = e.target.closest(".rm-item[data-idx]");
    if (!row) return;
    e.stopPropagation();
    const item = cfg.items[Number(row.dataset.idx)];
    if (!item || item.deleted) return;
    item.done = !item.done;
    if (item.done) item.completedAt = Date.now();
    else delete item.completedAt;
    if (item.repeatDays?.length) {
      if (item.done) item.doneDate = localDate(new Date());
      else delete item.doneDate;
    }
    persist();
    render();
  });

  render();
  el.prepend(root);

  return {
    onResize() {
      closePicker();
      render();
    },
    onConfigUpdated(newCfg) {
      if (newCfg && Array.isArray(newCfg.items)) {
        cfg.items = newCfg.items;
        render();
      }
    },
    unmount() {
      closePicker();
      root.remove();
    }
  };
}
