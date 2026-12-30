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
export function indexAgenda(items) {
  const now = today();
  const records = (Array.isArray(items) ? items : []).map(item => occurrence(item, now))
    .filter(Boolean).sort((a, b) => a.time.localeCompare(b.time));
  return day => {
    const wd = weekday(day);
    return records.filter(r => r.days ? day >= r.start && r.days.includes(wd) : day === r.start);
  };
}

// 内嵌在插件设置中。宿主刷新订阅或切换主题时复用节点，保留尚未提交的表单。
export function createAgendaEditor() {
  let date = today(), items, action, pending;
  const root = document.createElement("div");
  root.className = "cal-agenda";
  function showDay() {
    root.innerHTML = `<div class="cal-day-head"><strong>日程</strong>
      <input type="date" aria-label="查看日期" min="1900-01-01" max="9999-12-31">
      <button type="button" class="primary">＋ 添加日程</button></div>`;
    const picker = root.querySelector("input");
    picker.value = date;
    picker.onchange = () => {
      if (picker.value && picker.validity.valid) date = picker.value;
      showDay();
    };
    root.querySelector("button").onclick = () => edit();
    const list = document.createElement("div");
    list.className = "cal-day-list";
    for (const record of indexAgenda(items)(date)) {
      const { item, days, time } = record;
      const row = document.createElement("button");
      row.className = "cal-day-row";
      row.classList.toggle("done", !!item.done && (!days || item.doneDate === date));
      row.innerHTML = "<time></time><span></span><i>›</i>";
      row.querySelector("time").textContent = time;
      const content = row.querySelector("span");
      content.textContent = item.text;
      const detail = [days && "重复", item.note].filter(Boolean).join(" · ");
      if (detail) {
        const note = document.createElement("small");
        note.textContent = detail;
        content.append(note);
      }
      row.onclick = () => edit(record);
      list.append(row);
    }
    if (!list.childElementCount) list.textContent = "当天暂无日程";
    root.append(list);
  }
  function edit(record, focus = true) {
    const old = record?.item;
    const label = document.createElement("strong");
    label.textContent = old ? "编辑日程" : "添加日程";
    const form = document.createElement("form");
    form.innerHTML = `
      <input name="subject" placeholder="日程标题" aria-label="日程标题" maxlength="60" required autofocus>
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
      <textarea name="note" rows="2" placeholder="备注（可选）" aria-label="备注" maxlength="500"></textarea>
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
    day.value = record?.start || date;
    const nextHour = now.getHours() === 23 ? "23:59" : pad(now.getHours() + 1) + ":00";
    clock.value = record?.time || (date === today() ? nextHour : "09:00");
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
    form.querySelector(".cancel").onclick = showDay;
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
      pending = { request, target, form, error, timer };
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
      }, date);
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
      const first = new Date(start + "T12:00");
      while (repeatDays.length && !repeatDays.includes(first.getDay() || 7)) first.setDate(first.getDate() + 1);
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
      }, ymd(first));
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
      if (!root.childElementCount) showDay();
      return root;
    },
    reveal([mode, day]) {
      if (pending || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
      date = day;
      if (mode === "add" || !indexAgenda(items)(date).length) edit(null, false);
      else showDay();
    },
    receive(msg) {
      if (msg.type !== "pluginConfigUpdated" || msg.pluginId !== "plugin.reminders") return;
      items = Array.isArray(msg.config?.items) ? msg.config.items : [];
      if (pending && msg.request === pending.request) {
        const { form, target, error } = pending;
        clearTimeout(pending.timer);
        pending = null;
        form.inert = false;
        if (!msg.ok) {
          error.textContent = "日程已变更或未能保存，请取消后重新查看。";
          return;
        }
        date = target;
        showDay();
      } else if (root.querySelector(".cal-day-list")) showDay();
    },
  };
}
