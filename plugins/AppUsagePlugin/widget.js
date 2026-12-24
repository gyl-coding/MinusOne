const colors = ["#528bff", "#21bcac", "#a78aff", "#ffa453", "#ed709e", "#82a3bf"];
const names = { msedge: "Edge", chrome: "Chrome", code: "VS Code",
  weixin: "微信", wechat: "微信", winword: "Word", powerpnt: "PowerPoint", excel: "Excel",
  idea64: "IntelliJ IDEA", firefox: "Firefox",
  chatgpt: "ChatGPT", codex: "Codex", qq: "QQ", "qq 音乐": "QQ 音乐",
  windowsterminal: "Windows Terminal", powershell: "PowerShell", pwsh: "PowerShell",
  devenv: "Visual Studio", pycharm64: "PyCharm", webstorm64: "WebStorm", onedrive: "OneDrive",
  outlook: "Outlook", wps: "WPS Office", dingtalk: "钉钉", feishu: "飞书", wework: "企业微信",
  wemeetapp: "腾讯会议", "ms-teams": "Microsoft Teams", vlc: "VLC", potplayer: "PotPlayer" };

// 列顺序与宿主支持的语言一致，组件自行翻译，避免二次翻译应用名。
const locales = ["zh-CN", "zh-TW", "en", "ja", "ko", "de", "fr", "es", "ru"];
const labels = {
  today: ["应用使用", "App 使用", "App usage", "アプリ使用", "앱 사용", "App-Nutzung", "Utilisation", "Uso de apps", "Приложения"],
  use: ["应用使用", "App 使用", "Apps", "アプリ", "앱 사용", "Apps", "Applis", "Apps", "Прил."],
  screen: ["亮屏时长", "亮屏時長", "Screen on", "画面点灯", "화면 켜짐", "Display an", "Écran actif", "Pantalla", "Экран"],
  screenOn: ["亮屏时长", "亮屏時長", "Screen on", "画面点灯時間", "화면 켜짐", "Display an", "Écran allumé", "Pantalla activa", "Экран включён"],
  gap: ["未归属时间", "未歸屬時間", "Unassigned time", "未分類の時間", "미분류 시간", "Nicht zugeordnet", "Temps non attribué", "Sin asignar", "Без категории"],
  desktop: ["桌面与任务栏", "桌面與工作列", "Desktop & taskbar", "デスクトップなど", "바탕 화면 및 작업 표시줄", "Desktop und Taskleiste", "Bureau et barre des tâches", "Escritorio y barra de tareas", "Рабочий стол и панель задач"],
  excluded: ["已忽略应用", "已忽略的 App", "Ignored apps", "除外アプリ", "제외된 앱", "Ignorierte Apps", "Apps exclues", "Apps excluidas", "Исключённые приложения"],
  other: ["其他或未识别", "其他或未辨識", "Other or unknown", "その他・不明", "기타 또는 알 수 없음", "Sonstiges oder unbekannt", "Autre ou inconnu", "Otros o sin identificar", "Другое или неизвестно"],
  prior: ["升级前未分类", "升級前未分類", "Before update", "更新前の未分類", "업데이트 전 미분류", "Vor dem Update", "Avant la mise à jour", "Antes de actualizar", "До обновления"],
  ranking: ["应用排行", "App 排名", "Top apps", "アプリ別", "앱 순위", "Top-Apps", "Top des apps", "Apps más usadas", "Топ приложений"],
  empty: ["暂无使用记录", "暫無使用紀錄", "No usage yet", "使用記録なし", "사용 기록 없음", "Noch keine Nutzung", "Aucune activité", "Sin actividad", "Нет данных"],
  settings: ["计时设置", "計時設定", "Tracking", "計測設定", "측정 설정", "Erfassung", "Suivi", "Registro", "Учёт"],
  done: ["完成", "完成", "Done", "完了", "완료", "Fertig", "OK", "Listo", "Готово"],
  media: ["后台媒体播放", "背景媒體播放", "Media playback", "バックグラウンド再生", "백그라운드 재생", "Medienwiedergabe", "Lecture multimédia", "Reproducción", "Воспроизведение"],
  calls: ["语音通话估算", "語音通話估算", "Estimate calls", "通話時間の推定", "통화 시간 추정", "Anrufe schätzen", "Estimer les appels", "Estimar llamadas", "Оценка звонков"],
  ignore: ["忽略应用", "忽略 App", "Ignore apps", "除外するアプリ", "제외할 앱", "Apps ausschließen", "Apps exclues", "Excluir apps", "Исключения"],
  hint: ["各应用累计时长占比 · 点击设置", "各 App 使用時間占比 · 點選設定", "Usage by app · Tracking settings", "アプリ別の割合 · 計測設定", "앱별 비율 · 측정 설정", "Nutzungsanteile · Einstellungen", "Utilisation par app · Réglages", "Uso por app · Ajustes", "Доли приложений · Настройки"],
  playing: ["播放中", "播放中", "Playing", "再生中", "재생 중", "Wiedergabe", "Lecture en cours", "En reproducción", "Воспроизведение"],
  inCall: ["通话中", "通話中", "In call", "通話中", "통화 중", "Im Gespräch", "En appel", "En llamada", "Идёт звонок"],
  h: ["时", "時", "h", "時間", "시간", "h", "h", "h", "ч"],
  m: ["分", "分", "m", "分", "분", "min", "min", "min", "м"],
  s: ["秒", "秒", "s", "秒", "초", "s", "s", "s", "с"],
};
const systemNames = {
  taskmgr: ["任务管理器", "工作管理員", "Task Manager", "タスク マネージャー", "작업 관리자", "Task-Manager", "Gestionnaire des tâches", "Administrador de tareas", "Диспетчер задач"],
  explorer: ["文件资源管理器", "檔案總管", "File Explorer", "エクスプローラー", "파일 탐색기", "Datei-Explorer", "Explorateur de fichiers", "Explorador de archivos", "Проводник"],
  notepad: ["记事本", "記事本", "Notepad", "メモ帳", "메모장", "Editor", "Bloc-notes", "Bloc de notas", "Блокнот"],
  cmd: ["命令提示符", "命令提示字元", "Command Prompt", "コマンド プロンプト", "명령 프롬프트", "Eingabeaufforderung", "Invite de commandes", "Símbolo del sistema", "Командная строка"],
  systemsettings: ["设置", "設定", "Settings", "設定", "설정", "Einstellungen", "Paramètres", "Configuración", "Параметры"],
  applicationframehost: ["应用程序框架主机", "應用程式框架主機", "Application Frame Host", "アプリケーション フレーム ホスト", "응용 프로그램 프레임 호스트", "Anwendungsframehost", "Hôte de cadre d’application", "Host de marco de aplicación", "Узел фрейма приложения"]
};

function appCount(n, lang) {
  const forms = {
    "zh-CN": ["个应用"], "zh-TW": ["個 App"], en: ["app", "apps"], ja: ["アプリ"],
    ko: ["개 앱"], de: ["App", "Apps"], fr: ["app", "apps"], es: ["app", "apps"],
    ru: ["приложение", "приложения", "приложений"]
  }[lang];
  const index = lang === "ru" ? (n % 100 >= 11 && n % 100 <= 14 ? 2
    : n % 10 === 1 ? 0 : n % 10 >= 2 && n % 10 <= 4 ? 1 : 2)
    : n === 1 || (n === 0 && lang === "fr") ? 0 : 1;
  return n + " " + (forms[index] || forms[0]);
}

function formatDuration(seconds, t) {
  const minutes = Math.floor(seconds / 60);
  const pad = n => String(n).padStart(2, "0");
  if (minutes >= 60) return Math.floor(minutes / 60) + t.h + pad(minutes % 60) + t.m;
  return minutes ? minutes + t.m + pad(seconds % 60) + t.s : seconds + t.s;
}

function displayName(key, lang) {
  const raw = key.replace(/\.exe$/i, "");
  const id = raw.toLowerCase();
  if (Object.hasOwn(systemNames, id)) return systemNames[id][locales.indexOf(lang)];
  if (!lang.startsWith("zh")) {
    const brands = { weixin: "WeChat", wechat: "WeChat", dingtalk: "DingTalk", feishu: "Feishu",
      wework: "WeCom", wemeetapp: "Tencent Meeting", "qq 音乐": "QQ Music" };
    if (Object.hasOwn(brands, id)) return brands[id];
  }
  if (Object.hasOwn(names, id)) return names[id];
  return raw.replace(/[_-]+/g, " ").replace(/(^|\s)[a-z]/g, s => s.toUpperCase());
}

// 仅在组件库展示示例，实际实例始终读取本机数据。
const example = {
  apps: { code: 6080, chrome: 4030, 汽水音乐: 3020, weixin: 2220, Figma: 1580, explorer: 820, notepad: 430 },
  used: 15160, screen: 16640, playing: ["汽水音乐"],
  hours: [0,0,0,0,0,0,0,0,410,2280,2930,1790,240,1530,2620,2150,1210,0,0,0,0,0,0,0]
};


function escapeText(text) {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
}

// 有记录时至少显示六个刻度，优先填补相邻时段之间的空缺，不跨越当天边界。
function chartHours(hours) {
  const used = [];
  for (let h = 0; h < 24; h++) if (hours[h] > 0) used.push(h);
  if (!used.length || used.length >= 6) return used;
  const first = used[0], last = used[used.length - 1];
  if (last - first < 6) {
    const start = Math.max(0, Math.min(18, Math.floor((first + last - 4) / 2)));
    return Array.from({ length: 6 }, (_, i) => start + i);
  }
  // 分散使用时，保留每一个真实钟点，并从各段附近均衡补齐。
  const slots = new Set(used);
  for (let distance = 1; slots.size < 6; distance++) {
    for (const offset of [distance, -distance]) {
      for (const h of used) {
        const next = h + offset;
        if (next >= 0 && next < 24) slots.add(next);
        if (slots.size === 6) return [...slots].sort((a, b) => a - b);
      }
    }
  }
  return used;
}

function updateHours(view, hours, duration) {
  const active = chartHours(hours);
  const signature = active.join(",");
  if (signature !== view.hourKey) {
    view.hourKey = signature;
    view.hours = [];
    const full = active.length === 24;
    const slots = active.map((h, i) => {
      const gap = i && h > active[i - 1] + 1;
      return `<div class="au-slot${gap ? " au-gap" : ""}"><i></i></div>`;
    }).join("");
    const ticks = (full ? [0, 6, 12, 18, 24] : active)
      .map(h => `<span>${String(h).padStart(2, "0")}</span>`).join("");
    const mode = full ? " full" : active.length > 16 ? " dense" : "";
    view.chart.innerHTML = active.length
      ? `<div class="au-chart">${slots}</div><div class="au-axis${mode}">${ticks}</div>` : "";
    view.bars = view.chart.querySelectorAll(".au-chart i");
  }
  active.forEach((h, i) => {
    const sec = hours[h] || 0;
    if (view.hours[h] === sec) return;
    const bar = view.bars[i];
    bar.dataset.m1Tip = `${String(h).padStart(2, "0")}:00 · ${duration(sec)}`;
    bar.style.height = sec ? Math.max(5, Math.min(100, sec / 36)) + "%" : "0%";
    view.hours[h] = sec;
  });
}

export function mount(el, ctx) {
  const preview = !!el.closest(".lib-prev-stage") || ctx.instance.id?.startsWith("libprev_");
  const root = document.createElement("div");
  el.classList.add("w-usage");
  el.prepend(root);
  let last = "";
  let view;
  let gapText = "";
  let editing = false;
  root.setAttribute("data-no-i18n", "");
  let lang, t;
  function translate(next) {
    lang = locales.includes(next) ? next : "zh-CN";
    const i = locales.indexOf(lang);
    t = Object.fromEntries(Object.entries(labels).map(([key, values]) => [key, values[i]]));
  }
  translate(ctx.getLanguage?.());

  function updateBreakdown(data) {
    const total = Math.max(0, (data?.screen || 0) - (data?.used || 0));
    const entries = [["gap", total]];
    let sum = 0;
    // 按累计毫秒取整，让分项之和与界面上两个时长的秒数之差一致。
    for (const key of ["desktop", "excluded", "other", "prior"]) {
      const ms = data?.gaps?.[key] || 0;
      if (!ms) continue;
      entries.push([key, Math.floor((sum + ms) / 1000) - Math.floor(sum / 1000)]);
      sum += ms;
    }
    if (entries.length > 1) entries[entries.length - 1][1] += total - Math.floor(sum / 1000);
    const html = entries.filter(([key, sec]) => key === "gap" || sec > 0)
      .map(([key, sec]) => `<div><span>${t[key]}</span><time>${formatDuration(sec, t)}</time></div>`).join("");
    if (gapText !== html) {
      root.querySelector(".au-breakdown").innerHTML = html;
      gapText = html;
    }
  }

  function settings(cfg = ctx.getPluginConfig?.() || {}) {
    editing = true;
    view = null;
    gapText = "";
    root.innerHTML = `<div class="au-settings">
      <header>${t.settings}<button type="button" data-save>${t.done}</button></header>
      <div class="au-breakdown"></div>
      <label><input type="checkbox" name="media" ${cfg.media === false ? "" : "checked"}>${t.media}</label>
      <label><input type="checkbox" name="calls" ${cfg.calls === false ? "" : "checked"}>${t.calls}</label>
      <label>${t.ignore}<input type="text" name="ignored" placeholder="${lang === "zh-CN" ? "进程名，逗号分隔" : "chrome, code"}"></label>
    </div>`;
    updateBreakdown(ctx.getAppUsage?.());
    root.querySelector("[name=ignored]").value = (cfg.ignored || []).join(", ");
  }

  const read = name => root.querySelector("[name=" + name + "]");
  root.addEventListener("click", e => {
    if (preview || ctx.isEditing?.()) return;
    if (e.target.closest(".au-ring")) {
      e.stopPropagation();
      settings();
    } else if (e.target.closest("[data-save]")) {
      e.stopPropagation();
      ctx.savePluginConfig({
        media: read("media").checked, calls: read("calls").checked,
        ignored: read("ignored").value.split(/[,，;；]/).map(s => s.trim()).filter(Boolean)
      });
      editing = false;
      last = "";
      render();
    }
  });

  function render() {
    const size = ctx.instance.size;
    if (editing) {
      if (root.className !== "au-body au-" + size) root.className = "au-body au-" + size;
      updateBreakdown(ctx.getAppUsage?.());
      return;
    }
    const data = preview ? example : ctx.getAppUsage?.();
    const duration = seconds => formatDuration(seconds, t);
    const decimal = ["de", "es", "fr", "ru"].includes(lang) ? "," : ".";
    const rows = Object.entries(data?.apps || {}).sort((a, b) => b[1] - a[1]);
    const total = rows.reduce((n, [, s]) => n + s, 0);
    const slim = size === "Slim", small = size === "Small", large = size === "Large";
    const structure = JSON.stringify([size, lang, slim ? [] : rows.map(([key]) => key)]);
    let end = 0;
    const slices = rows.slice(0, colors.length).map(([, s], i) => {
      const start = end;
      end = i === colors.length - 1 ? 100 : end + s * 100 / total;
      return colors[i] + " " + start + "% " + end + "%";
    });
    const bg = total ? "conic-gradient(" + slices.join(",") + ")" : "var(--ctl-chip)";
    const used = duration(data?.used ?? total);
    const screen = duration(data?.screen ?? 0);
    const hours = data?.hours || Array(24).fill(0);
    const rowInfo = (key, s) => {
      const status = data?.playing?.includes(key) ? " · " + t.playing
        : data?.calls?.includes(key) ? " · " + t.inCall : "";
      const name = displayName(key, lang);
      const percent = total ? s / total * 100 : 0;
      const time = duration(s);
      return { name: name + status, percent, time, share: percent.toFixed(1).replace(".", decimal) + "%" };
    };
    // 排名和尺寸不变时复用节点，保留滚动位置、键盘焦点和悬停状态。
    if (view && last === structure) {
      const write = (el, value) => { if (el.textContent !== value) el.textContent = value; };
      write(view.used, slim ? t.use + " " + used : used);
      write(view.screen, large ? screen : t.screen + " " + screen);
      if (bg !== view.bg) { view.ring.style.background = bg; view.bg = bg; }
      view.rows.forEach(({ label, clock, share, bar }, i) => {
        const info = rowInfo(...rows[i]);
        write(label, info.name);
        write(clock, info.time);
        write(share, info.share);
        if (bar) {
          const width = info.percent.toFixed(3) + "%";
          if (bar.dataset.width !== width) { bar.style.width = width; bar.dataset.width = width; }
        }
      });
      if (large) updateHours(view, hours, duration);
      return;
    }
    last = structure;
    const scroll = view?.list?.scrollTop || 0;
    el.dataset.size = size;
    root.className = "au-body au-" + size;
    const ring = `<button type="button" class="au-ring" aria-label="${t.settings}" title="${t.hint}" style="background:${bg}"></button>`;
    const label = `<div class="au-label">${t.today}</div><strong>${used}</strong>`;
    const lit = `<div class="au-lit">${t.screen} ${screen}</div>`;
    const list = slim ? "" : rows.map(([key, s], i) => {
      const { name, percent, time, share } = rowInfo(key, s);
      return `<div class="au-row" style="--ink:${colors[Math.min(i, colors.length - 1)]}">
        <i></i><span>${escapeText(name)}</span>${large ? `<b><i style="width:${percent}%"></i></b>` : ""}<small>${share}</small><time>${time}</time>
      </div>`;
    }).join("");
    const ranking = `<div class="au-list">${list || `<div class="au-empty">${t.empty}</div>`}</div>`;
    if (slim) {
      root.innerHTML = ring + `<div><strong>${t.use} ${used}</strong>${lit}</div>`;
    } else if (small) {
      root.innerHTML = `<header><div>${label}${lit}</div>${ring}</header>${ranking}`;
    } else if (large) {
      root.innerHTML = `<header><div>${label}</div><div class="au-screen"><div class="au-label">${t.screenOn}</div><strong>${screen}</strong></div>${ring}</header><div class="au-hours"></div>
        <div class="au-caption">${t.ranking}<span>${appCount(rows.length, lang)}</span></div>${ranking}`;
    } else {
      root.innerHTML = `<section>${ring}${label}${lit}</section>${ranking}`;
    }
    const box = root.querySelector(".au-list");
    if (box) box.scrollTop = scroll;
    view = {
      list: box, ring: root.querySelector(".au-ring"), bg,
      used: root.querySelector("strong"), screen: root.querySelector(large ? ".au-screen strong" : ".au-lit"),
      rows: Array.from(root.querySelectorAll(".au-row"), el => ({
        label: el.querySelector("span"), share: el.querySelector("small"),
        clock: el.querySelector("time"), bar: el.querySelector("b i")
      })),
      chart: root.querySelector(".au-hours")
    };
    if (large) updateHours(view, hours, duration);
  }

  render();
  return {
    updateTelemetry: render,
    onLanguageChanged(next) {
      translate(next || ctx.getLanguage?.());
      if (editing) {
        settings({ media: read("media").checked, calls: read("calls").checked, ignored: [read("ignored").value] });
      } else render();
    },
    onResize: render,
    unmount() {
      root.remove();
      el.classList.remove("w-usage");
    }
  };
}
