const pad2 = n => String(n).padStart(2, "0");

function mountNodes(el, html) {
  const tpl = document.createElement("template");
  tpl.innerHTML = html.trim();
  const nodes = [...tpl.content.children];
  el.prepend(...nodes);
  return nodes;
}

export function mount(el, ctx) {
  el.classList.add("w-timer");
  function localDay() {
    const now = new Date();
    return [now.getFullYear(), pad2(now.getMonth() + 1), pad2(now.getDate())].join("-");
  }
  const todayKey = localDay();
  const cfg = Object.assign(
    { focusMin: 25, shortBreakMin: 5, longBreakMin: 15, rounds: 4, autoNext: false, todayDate: todayKey, todayFocusMin: 0 },
    ctx.getPluginConfig() || {}
  );
  function refreshDay() {
    const today = localDay();
    if (cfg.todayDate === today) return false;
    cfg.todayDate = today;
    cfg.todayFocusMin = 0;
    return true;
  }
  refreshDay();

  let phase = "focus"; // "focus" | "short" | "long"
  let roundIdx = 1;
  let running = false;
  let totalSec = cfg.focusMin * 60;
  let remSec = totalSec;
  let endUnixMs = 0;
  let iv = null;

  function phaseDurationSec(p) {
    if (p === "short") return Math.max(1, cfg.shortBreakMin) * 60;
    if (p === "long") return Math.max(1, cfg.longBreakMin) * 60;
    return Math.max(1, cfg.focusMin) * 60;
  }

  function phaseLabel(p) {
    if (p === "short") return "短休息";
    if (p === "long") return "长休息";
    return `专注 ${roundIdx}/${cfg.rounds}`;
  }

  function nextDeadlineNotificationText() {
    if (phase === "focus") {
      const isLong = roundIdx >= cfg.rounds;
      const restM = isLong ? cfg.longBreakMin : cfg.shortBreakMin;
      return {
        title: `专注 ${cfg.focusMin} 分钟`,
        body: `第 ${roundIdx}/${cfg.rounds} 轮专注达成，起来活动休息 ${restM} 分钟吧！`
      };
    }
    return {
      title: phase === "long" ? "长休息" : "短休息",
      body: `休息时间结束，准备进入第 ${roundIdx}/${cfg.rounds} 轮专注（${cfg.focusMin} 分钟）`
    };
  }

  const nodes = mountNodes(el, `
    <div class="tm-wrap">
      <div class="tm-main">
        <div class="ring-box tm-ring-box">
          <svg class="tm-ring" viewBox="0 0 44 44"><circle class="bg" cx="22" cy="22" r="19"/><circle class="fg" cx="22" cy="22" r="19"/></svg>
          <div class="ring-num tm-inner">
            <div>
              <div class="tm-num">25:00</div>
              <div class="tm-lab">点击开始</div>
            </div>
          </div>
        </div>
        <div class="tm-side">
          <div class="tm-head-row">
            <span class="tm-phase-tag">专注 1/4</span>
            <div class="tm-dots"></div>
          </div>
          <div class="tm-presets">
            <button type="button" data-min="15">15分</button>
            <button type="button" data-min="25">25分</button>
            <button type="button" data-min="45">45分</button>
          </div>
          <div class="tm-actions">
            <button type="button" class="tm-act primary toggle">开始专注</button>
            <button type="button" class="tm-act skip">跳过</button>
            <button type="button" class="tm-act reset">重置</button>
          </div>
        </div>
      </div>
      <div class="tm-summary"><span>今日已专注 <b class="tm-today-val">0</b> 分钟</span><span class="tm-next"></span></div>
    </div>
    <button type="button" class="tm-quick-reset" data-no-edit-hold>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M3 4v6h6M3.5 10a9 9 0 1 1 1.6 7.5"/>
      </svg>
    </button>`);

  const [root, quickReset] = nodes;
  const fg = root.querySelector(".fg");
  const num = root.querySelector(".tm-num");
  const lab = root.querySelector(".tm-lab");
  const phaseTag = root.querySelector(".tm-phase-tag");
  const dotsEl = root.querySelector(".tm-dots");
  const toggleBtn = root.querySelector(".tm-act.toggle");

  function syncHostSchedule() {
    if (running && endUnixMs > Date.now()) {
      const n = nextDeadlineNotificationText();
      ctx.scheduleFocusDeadline?.(endUnixMs, n.title, n.body);
    } else {
      ctx.scheduleFocusDeadline?.(0, "", "");
    }
  }

  function advancePhase(fromCompletedTimer) {
    refreshDay();
    if (fromCompletedTimer && phase === "focus") {
      // 配置修改作用于下一轮，结算本轮启动时设定的分钟数。
      cfg.todayFocusMin = (cfg.todayFocusMin || 0) + totalSec / 60;
      ctx.savePluginConfig({ todayDate: cfg.todayDate, todayFocusMin: cfg.todayFocusMin });
    }

    if (phase === "focus") {
      phase = roundIdx >= cfg.rounds ? "long" : "short";
    } else {
      if (phase === "long") roundIdx = 1;
      else roundIdx = Math.min(cfg.rounds, roundIdx + 1);
      phase = "focus";
    }

    totalSec = phaseDurationSec(phase);
    remSec = totalSec;

    if (fromCompletedTimer && cfg.autoNext) {
      running = true;
      endUnixMs = Date.now() + remSec * 1000;
      ensureTicker();
    } else {
      running = false;
      endUnixMs = 0;
      stopTicker();
    }
    syncHostSchedule();
    paint();
  }

  // 宿主负责到期提醒。这里仅保留一次到期回调，兼容多个专注实例。
  function ensureTicker() {
    stopTicker();
    iv = setTimeout(() => {
      if (!running) return;
      if (Date.now() < endUnixMs) return ensureTicker();
      const n = nextDeadlineNotificationText();
      ctx.completeFocusDeadline?.(endUnixMs, n.title, n.body);
      advancePhase(true);
    }, Math.max(0, endUnixMs - Date.now()));
  }

  function stopTicker() {
    clearTimeout(iv);
    iv = null;
  }

  function toggleRun() {
    if (ctx.isEditing()) return;
    if (remSec <= 0) remSec = totalSec;
    running = !running;
    if (running) {
      endUnixMs = Date.now() + remSec * 1000;
      ensureTicker();
    } else {
      remSec = Math.max(0, Math.ceil((endUnixMs - Date.now()) / 1000));
      endUnixMs = 0;
      stopTicker();
    }
    syncHostSchedule();
    paint();
  }

  let lastRunning = false;
  function paint() {
    if (lastRunning !== running) {
      lastRunning = running;
      ctx.clockChanged?.();
    }
    const C = 119.4;
    const ratio = totalSec > 0 ? Math.max(0, Math.min(1, remSec / totalSec)) : 0;
    fg.style.strokeDashoffset = (C - C * ratio).toFixed(1);
    fg.style.stroke = phase === "focus" ? "#ff9f0a" : "#32d74b";

    num.textContent = `${pad2(Math.floor(remSec / 60))}:${pad2(remSec % 60)}`;
    const pLab = phaseLabel(phase);
    lab.textContent = running ? pLab : (remSec < totalSec ? "已暂停" : pLab);
    phaseTag.textContent = pLab;
    toggleBtn.textContent = running ? "暂停" : (phase === "focus" ? "开始专注" : "开始休息");

    dotsEl.innerHTML = Array.from({ length: cfg.rounds }, (_, i) => {
      const idx = i + 1;
      const cls = idx < roundIdx ? "done" : (idx === roundIdx ? (phase === "focus" ? "cur" : "rest") : "");
      return `<i class="${cls}"></i>`;
    }).join("");

    root.querySelector(".tm-today-val").textContent = String(cfg.todayFocusMin);
    root.querySelector(".tm-next").textContent = cfg.autoNext ? "自动下一段" : "手动下一段";
    root.querySelectorAll(".tm-presets button[data-min]").forEach(b => {
      b.classList.toggle("on", phase === "focus" && Number(b.dataset.min) === cfg.focusMin);
    });

  }

  root.querySelector(".tm-ring-box").addEventListener("click", e => {
    e.stopPropagation();
    toggleRun();
  });

  const onElClick = e => {
    if (ctx.instance.size === "Slim" || ctx.instance.size === "Small") {
      if (!e.target.closest(".w-tools")) toggleRun();
    }
  };
  el.addEventListener("click", onElClick);

  toggleBtn.addEventListener("click", e => { e.stopPropagation(); toggleRun(); });
  root.querySelector(".tm-act.skip").addEventListener("click", e => { e.stopPropagation(); if (ctx.isEditing()) return; advancePhase(false); });
  quickReset.title = ctx.t?.("重置") || "重置";
  quickReset.setAttribute("aria-label", quickReset.title);
  quickReset.addEventListener("click", resetTimer);
  root.querySelector(".tm-act.reset").addEventListener("click", resetTimer);

  root.querySelector(".tm-presets").addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing()) return;
    const minBtn = e.target.closest("button[data-min]");
    if (minBtn) {
      ctx.setSetting?.("focusMin", Number(minBtn.dataset.min));
      cfg.focusMin = Number(minBtn.dataset.min);
      phase = "focus";
      running = false;
      endUnixMs = 0;
      stopTicker();
      totalSec = cfg.focusMin * 60;
      remSec = totalSec;
      syncHostSchedule();
      paint();
      return;
    }
  });

  function resetTimer(event) {
    event.stopPropagation();
    if (ctx.isEditing()) return;
    running = false;
    endUnixMs = 0;
    stopTicker();
    totalSec = phaseDurationSec(phase);
    remSec = totalSec;
    syncHostSchedule();
    paint();
  }

  paint();

  return {
    onConfigUpdated(next) {
      const idle = !running && remSec === totalSec;
      Object.assign(cfg, next);
      roundIdx = Math.min(roundIdx, cfg.rounds);
      if (idle) remSec = totalSec = phaseDurationSec(phase);
      paint();
    },
    clockRate: () => running ? "second" : "day",
    tickClock() {
      if (refreshDay()) paint();
      if (running) {
        remSec = Math.max(0, Math.ceil((endUnixMs - Date.now()) / 1000));
        paint();
      }
    },
    onFocusDeadlineFired(msg) {
      if (!running) return;
      if (msg?.endUnixMs && endUnixMs > 0 && Math.abs(msg.endUnixMs - endUnixMs) > 2500) {
        return;
      }
      advancePhase(true);
    },
    onResize: () => paint(),
    unmount() {
      stopTicker();
      ctx.scheduleFocusDeadline?.(0, "", "");
      el.removeEventListener("click", onElClick);
      nodes.forEach(n => n.remove());
      el.classList.remove("w-timer");
    }
  };
}
