// 日历卡片与两种设置入口共用同一套按日筛选规则。
const pad = n => String(n).padStart(2, "0");
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const weekday = date => new Date(date + "T12:00").getDay() || 7;
const week = [1, 2, 3, 4, 5, 6, 7];

function occurrence(item, today) {
  if (item.deleted) return null;
  const match = /^(?:(\d{4}-\d\d-\d\d)[T ])?(\d{1,2}):(\d\d)(?::\d\d)?$/.exec(item.due || item.time || "");
  if (!match) return null;
  const days = item.repeatDays?.length ? item.repeatDays : null;
  // 未迁移的旧提醒只有时分，已处理的记录不应每天出现在今天。
  const history = item.doneDate || item.notifiedDate ||
    (item.completedAt ? ymd(new Date(item.completedAt)) : null);
  if (!match[1] && !days && (item.done || item.notified) && !history) return null;
  const start = days ? item.repeatFrom || today : match[1] || history || today;
  return { item, days, start, time: pad(match[2]) + ":" + match[3] };
}

const today = () => ymd(new Date());
function agendaRecords(items) {
  const now = today();
  return (Array.isArray(items) ? items : []).map(item => occurrence(item, now)).filter(Boolean);
}

function firstDate({ start, days }) {
  if (!days?.length) return start;
  const date = new Date(start + "T12:00");
  for (let i = 0; i < 7; i++, date.setDate(date.getDate() + 1)) {
    if (days.includes(date.getDay() || 7)) return ymd(date);
  }
  return start;
}

export function indexAgenda(items) {
  const records = agendaRecords(items).sort((a, b) => a.time.localeCompare(b.time));
  const forDate = day => {
    const wd = weekday(day);
    return records.filter(r => r.days ? day >= r.start && r.days.includes(wd) : day === r.start);
  };
  // 预览只列未完成日程，每组重复日程取下一次，按日详情仍保留已完成项。
  forDate.upcoming = from => {
    const list = [];
    for (const { item, days, start, time } of records) {
      if (!days && (item.done || start < from)) continue;
      let day = days ? firstDate({ start: start > from ? start : from, days }) : start;
      if (days && item.done && item.doneDate === day) {
        const next = new Date(day + "T12:00");
        next.setDate(next.getDate() + 1);
        day = firstDate({ start: ymd(next), days });
      }
      if (/^\d{4}-\d{2}-\d{2}$/.test(day)) list.push({ day, time, name: item.text });
    }
    return list.sort((a, b) => a.day.localeCompare(b.day));
  };
  return forDate;
}

// 内嵌在插件设置中。宿主刷新订阅或切换主题时复用节点，保留尚未提交的表单。
export function createAgendaEditor() {
  let filter = "", addDate = today(), items, action, pending;
  const root = document.createElement("div");
  root.className = "cal-agenda";
  function showList(savedId) {
    // 全部视图按首次发生日期排列，每组重复日程只列一次。
    const records = filter ? indexAgenda(items)(filter) : agendaRecords(items)
      .map(r => ({ ...r, first: firstDate(r) }))
      .sort((a, b) => a.first.localeCompare(b.first) || a.time.localeCompare(b.time));
    root.innerHTML = `<div class="cal-day-head">
      <strong>${filter ? "当天日程" : "全部日程"}<span>${records.length}</span></strong>
      <label class="cal-filter" title="按日期筛选">
        <span>${filter || "按日期筛选"}</span>
        <input type="date" aria-label="按日期筛选" min="1900-01-01" max="9999-12-31">
      </label>
      ${filter ? '<button type="button" class="cal-reset">全部</button>' : ""}
      <button type="button" class="primary">＋ 添加日程</button></div>`;
    const picker = root.querySelector("input");
    picker.value = filter;
    picker.onchange = () => {
      if (!picker.validity.valid) return;
      filter = picker.value;
      showList();
    };
    const reset = root.querySelector(".cal-reset");
    if (reset) reset.onclick = () => { filter = ""; showList(); };
    root.querySelector(".primary").onclick = () => edit();
    const list = document.createElement("div");
    list.className = "cal-day-list";
    let savedRow;
    for (const record of records) {
      const { item, days, time } = record;
      const date = filter || record.first;
      const [y, m, d] = date.split("-").map(Number);
      const row = document.createElement("button");
      row.className = "cal-day-row";
      row.classList.toggle("done", !!item.done && (!days || item.doneDate === date));
      row.innerHTML = "<time><small></small><b></b></time><span><b></b><small></small></span><i>›</i>";
      row.querySelector("time").dateTime = date + "T" + time;
      row.querySelector("time b").textContent = time;
      row.querySelector("time small").textContent = `${y}年${m}月${d}日`;
      row.querySelector("span b").textContent = item.text;
      row.querySelector("span small").textContent = [days && "重复", item.note || "暂无正文"].filter(Boolean).join(" · ");
      row.onclick = () => edit(record);
      list.append(row);
      if (savedId && item.id === savedId) savedRow = row;
    }
    if (!records.length) list.textContent = filter ? "当天暂无日程" : "暂无日程";
    root.append(list);
    if (savedRow) {
      const bottom = savedRow.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom;
      if (bottom > 0) list.scrollTop = bottom;
    }
  }
  function edit(record, focus = true) {
    const old = record?.item;
    const label = document.createElement("strong");
    label.textContent = old ? "编辑日程" : "添加日程";
    const form = document.createElement("form");
    form.innerHTML = `
      <label>标题<input name="subject" placeholder="日程标题" maxlength="60" required autofocus></label>
      <label>正文<textarea name="note" rows="3" placeholder="填写日程详情（可选）" maxlength="500"></textarea></label>
      <div class="cal-when">
        <label>日期<input name="day" type="date" min="1900-01-01" max="9999-12-31" required></label>
        <label>时间<input name="clock" type="time" required></label>
      </div>
      <label>重复<select name="repeat">
        <option value="once">不重复</option><option value="daily">每天</option>
        <option value="work">周一至周五</option><option value="weekly">每周当天</option>
        <option value="custom">自选星期</option>
      </select></label>
      <div class="cal-week" hidden>${[..."一二三四五六日"].map((w,i) =>
        `<button type="button" aria-label="周${w}" aria-pressed="${!!record?.days?.includes(i + 1)}">${w}</button>`).join("")}</div>
      <label>提醒<select name="advance">
        <option value="off">不提醒</option><option value="0">准时提醒</option>
        ${[5, 10, 15, 30, 60].map(m => `<option value="${m}">提前 ${m} 分钟</option>`).join("")}
      </select></label>
      <small class="cal-series"></small>
      <small role="alert"></small>
      <footer><button type="button" class="danger" ${old ? "" : "hidden"}>删除</button>
        <button type="button" class="cancel">取消</button><button type="submit" class="primary">保存</button></footer>`;
    root.replaceChildren(label, form);
    const { subject, day, clock, repeat, advance, note } = form.elements;
    const error = form.querySelector('[role="alert"]');
    const custom = form.querySelector(".cal-week");
    const remove = form.querySelector(".danger");
    const now = new Date();
    subject.value = old?.text || "";
    day.value = record?.start || filter || addDate;
    const nextHour = now.getHours() === 23 ? "23:59" : pad(now.getHours() + 1) + ":00";
    clock.value = record?.time || (day.value === today() ? nextHour : "09:00");
    note.value = old?.note || "";
    advance.value = old?.advanceMinutes === null ? "off" : String(old?.advanceMinutes ?? 0);
    const days = record?.days;
    repeat.value = !days ? "once" : days.length === 7 ? "daily" :
      days.join() === "1,2,3,4,5" ? "work" :
      days.length === 1 && days[0] === weekday(day.value) ? "weekly" : "custom";
    repeat.onchange = () => { custom.hidden = repeat.value !== "custom"; };
    repeat.onchange();
    custom.onclick = e => {
      const b = e.target.closest("button");
      if (b) b.setAttribute("aria-pressed", String(b.getAttribute("aria-pressed") !== "true"));
    };
    if (days) form.querySelector(".cal-series").textContent = "日期为首次重复日期。修改或删除将应用于整组日程。";
    form.querySelector(".cancel").onclick = () => showList(old?.id);
    // 保存前重新读取，保留编辑期间宿主写入的通知与完成状态。
    function update(change, target) {
      if (pending) return;
      const item = old ? items.find(i => old.id ? i.id === old.id :
        !i.id && i.text === old.text && (i.due || i.time) === (old.due || old.time)) : null;
      if (old && (!item || item.deleted)) {
        error.textContent = "这条日程已删除，请取消后重新选择。";
        return;
      }
      const fields = ["text", "note", "due", "time", "repeatDays", "repeatFrom", "advanceMinutes"];
      if (old && fields.some(key => JSON.stringify(old[key]) !== JSON.stringify(item[key]))) {
        error.textContent = "这条日程已变更，请取消后重新选择。";
        return;
      }
      const createdAt = Date.now();
      const result = item ? structuredClone(item) : { id: "r_" + createdAt, createdAt, done: false, notified: false };
      change(result);
      const request = crypto.randomUUID();
      form.inert = true;
      const timer = setTimeout(() => {
        pending = null;
        form.inert = false;
        error.textContent = "未收到保存结果，请取消后核对日程。";
      }, 10000);
      pending = { request, target, id: result.id, form, error, timer };
      action({ before: item, after: result, request });
    }
    remove.onclick = () => {
      if (!remove.dataset.confirm) {
        remove.dataset.confirm = "1";
        remove.textContent = days ? "确认删除整组" : "确认删除";
        return;
      }
      update(item => {
        item.deleted = true;
        item.deletedAt = Date.now();
        item.done = false;
        delete item.doneDate;
      }, addDate);
    };
    form.onsubmit = e => {
      e.preventDefault();
      const text = subject.value.trim();
      if (!text) { error.textContent = "请填写日程标题"; subject.focus(); return; }
      const start = day.value;
      const wd = weekday(start);
      const repeatDays = {
        once: [], daily: week, work: week.slice(0, 5), weekly: [wd],
        custom: week.filter(i => custom.children[i - 1].getAttribute("aria-pressed") === "true")
      }[repeat.value];
      if (repeat.value === "custom" && !repeatDays.length) {
        error.textContent = "请至少选择一个星期"; return;
      }
      const due = repeatDays.length ? clock.value : start + "T" + clock.value;
      const lead = advance.value === "off" ? null : Number(advance.value);
      update(item => {
        const moved = !record || record.time !== clock.value || record.start !== start ||
          (record.days || []).join() !== repeatDays.join();
        if (moved || (item.advanceMinutes === undefined ? 0 : item.advanceMinutes) !== lead) {
          item.notified = false;
          delete item.notifiedDate;
        }
        if (moved) {
          item.done = false;
          delete item.doneDate;
          delete item.completedAt;
        }
        Object.assign(item, { text, due, note: note.value.trim(), advanceMinutes: lead });
        delete item.time;
        if (repeatDays.length) Object.assign(item, { repeatDays, repeatFrom: start });
        else { delete item.repeatDays; delete item.repeatFrom; }
      }, firstDate({ start, days: repeatDays }));
    };
    if (focus) subject.focus({ preventScroll: true });
  }
  return {
    pluginId: "plugin.calendar",
    key: "agenda",
    focus() { root.querySelector('[name="subject"]')?.focus({ preventScroll: true }); },
    mount(value, send) {
      action = send;
      items ??= Array.isArray(value) ? value : [];
      if (!root.childElementCount) showList();
      return root;
    },
    reveal([mode, day]) {
      if (pending || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
      filter = mode === "add" ? "" : day;
      addDate = day;
      if (mode === "add") edit(null, false);
      else showList();
    },
    receive(msg) {
      if (msg.type !== "pluginConfigUpdated" || msg.pluginId !== "plugin.reminders") return;
      items = Array.isArray(msg.config?.items) ? msg.config.items : [];
      if (pending && msg.request === pending.request) {
        const { form, target, id, error } = pending;
        clearTimeout(pending.timer);
        pending = null;
        form.inert = false;
        if (!msg.ok) {
          error.textContent = "日程已变更或未能保存，请取消后重新查看。";
          return;
        }
        addDate = target;
        filter = "";
        showList(id);
      } else if (root.querySelector(".cal-day-list")) showList();
    },
  };
}
