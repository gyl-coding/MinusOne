const PLAY_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5l11 7-11 7z"/></svg>';
const PAUSE_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>';
const PREV_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h2v14H6zM20 5v14l-10-7z"/></svg>';
const NEXT_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M16 5h2v14h-2zM4 5l10 7-10 7z"/></svg>';
const NOTE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round"><path d="M9 18V6.5l9-2v11"/><circle cx="6.6" cy="18" r="2.6"/><circle cx="15.6" cy="15.5" r="2.6"/></svg>';
const VOL_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a9.5 9.5 0 0 1 0 14"/></svg>';

function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtMmSs(sec) {
  if (!sec || sec <= 0 || Number.isNaN(sec)) return "0:00";
  const s = Math.floor(sec);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function mount(el, ctx) {
  el.classList.add("w-music");
  const cfg = Object.assign(
    { largeTab: "lyrics", vinylMode: false, history: [] },
    ctx.getPluginConfig() || {}
  );
  if (!Array.isArray(cfg.history)) cfg.history = [];

  let currentTrackKey = "";
  let lyricsLines = [];
  let lyricsLoading = false;
  let basePosSec = 0;
  let basePosAtMs = Date.now();
  let durationSec = 0;
  let isPlaying = false;
  let isSeeking = false;
  let seekPreviewSec = 0;
  let lastActiveLyricIdx = -2;
  let lastSessions = [];

  const root = document.createElement("div");
  root.className = "mu-wrap";
  root.innerHTML = `
    <div class="mu-slim-only">
      <button type="button" class="mu-btn play slim-play">${PLAY_SVG}</button>
      <div class="mu-slim-title">未在播放</div>
    </div>

    <div class="mu-full">
      <div class="mu-row">
        <div class="mu-art">${NOTE_SVG}</div>
        <div class="mu-meta">
          <div class="mu-top-line">
            <span class="mu-app-tag">系统媒体</span>
            <div class="mu-top-acts">
              <button type="button" class="mu-vinyl-btn${cfg.vinylMode ? " on" : ""}">唱片</button>
              <div class="mu-tabs">
                <button type="button" data-tab="lyrics" class="on">歌词</button>
                <button type="button" data-tab="list">列表</button>
              </div>
            </div>
          </div>
          <div class="mu-song">未在播放</div>
          <div class="mu-artist">打开音乐播放器即可联动</div>
        </div>
        <div class="mu-inline-ctrl">
          <button type="button" class="mu-btn prev">${PREV_SVG}</button>
          <button type="button" class="mu-btn play main-play">${PLAY_SVG}</button>
          <button type="button" class="mu-btn next">${NEXT_SVG}</button>
        </div>
      </div>

      <div class="mu-med-lrc">
        <div class="mu-lrc-cur"></div>
        <div class="mu-lrc-next"></div>
      </div>

      <div class="mu-bar-row">
        <div class="mu-progress"><i></i><em class="mu-prog-dot"></em></div>
        <div class="mu-time">0:00 / 0:00</div>
        <div class="mu-vol">
          <button type="button" class="mu-vol-btn">${VOL_SVG}</button>
          <input type="range" class="mu-vol-range" min="0" max="100" value="60"/>
        </div>
      </div>

      <div class="mu-small-ctrl">
        <button type="button" class="mu-btn prev">${PREV_SVG}</button>
        <button type="button" class="mu-btn play sm-play">${PLAY_SVG}</button>
        <button type="button" class="mu-btn next">${NEXT_SVG}</button>
      </div>

      <div class="mu-large-pane">
        <div class="mu-lrc-wall"></div>
        <div class="mu-list-pane"></div>
      </div>
    </div>`;

  const slimTitle = root.querySelector(".mu-slim-title");
  const artEl = root.querySelector(".mu-art");
  const appTagEl = root.querySelector(".mu-app-tag");
  const vinylBtn = root.querySelector(".mu-vinyl-btn");
  const songEl = root.querySelector(".mu-song");
  const artistEl = root.querySelector(".mu-artist");
  const medLrcEl = root.querySelector(".mu-med-lrc");
  const lrcCurEl = root.querySelector(".mu-lrc-cur");
  const lrcNextEl = root.querySelector(".mu-lrc-next");
  const progEl = root.querySelector(".mu-progress");
  const barFill = root.querySelector(".mu-progress i");
  const timeEl = root.querySelector(".mu-time");
  const volBtn = root.querySelector(".mu-vol-btn");
  const volRange = root.querySelector(".mu-vol-range");
  const lrcWallEl = root.querySelector(".mu-lrc-wall");
  const listPaneEl = root.querySelector(".mu-list-pane");

  const playBtns = [...root.querySelectorAll(".mu-btn.play")];
  root.querySelectorAll(".mu-btn.prev").forEach(b => b.addEventListener("click", e => { e.stopPropagation(); ctx.mediaControl("prev"); }));
  root.querySelectorAll(".mu-btn.next").forEach(b => b.addEventListener("click", e => { e.stopPropagation(); ctx.mediaControl("next"); }));
  playBtns.forEach(b => b.addEventListener("click", e => { e.stopPropagation(); ctx.mediaControl("playPause"); }));

  function syncVinylState() {
    el.classList.toggle("mu-vinyl", !!cfg.vinylMode);
    el.classList.toggle("mu-playing", !!isPlaying);
    vinylBtn.classList.toggle("on", !!cfg.vinylMode);
  }

  function toggleVinyl(e) {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    cfg.vinylMode = !cfg.vinylMode;
    ctx.savePluginConfig(cfg);
    syncVinylState();
  }
  vinylBtn.addEventListener("click", toggleVinyl);
  artEl.addEventListener("click", toggleVinyl);

  // 进度条点击/拖拽快进
  function calcSeekFromEvent(e) {
    const rect = progEl.getBoundingClientRect();
    if (rect.width <= 0 || durationSec <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    return ratio * durationSec;
  }

  progEl.addEventListener("pointerdown", e => {
    if (ctx.isEditing?.() || durationSec <= 1) return;
    e.stopPropagation();
    isSeeking = true;
    progEl.setPointerCapture?.(e.pointerId);
    seekPreviewSec = calcSeekFromEvent(e);
    renderLyricsAndProgress();
  });

  progEl.addEventListener("pointermove", e => {
    if (!isSeeking) return;
    e.stopPropagation();
    seekPreviewSec = calcSeekFromEvent(e);
    renderLyricsAndProgress();
  });

  function commitSeek(e) {
    if (!isSeeking) return;
    e.stopPropagation();
    isSeeking = false;
    progEl.releasePointerCapture?.(e.pointerId);
    const targetSec = calcSeekFromEvent(e);
    basePosSec = targetSec;
    basePosAtMs = Date.now();
    renderLyricsAndProgress();
    ctx.mediaControl("seek", { seekSec: Number(targetSec.toFixed(2)) });
  }
  progEl.addEventListener("pointerup", commitSeek);
  progEl.addEventListener("pointercancel", () => { isSeeking = false; });

  // 音量调节
  let volDragging = false;
  let volCommitTimer = null;
  volBtn.addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    ctx.execSystemSwitch?.("mute");
  });
  volRange.addEventListener("pointerdown", e => { e.stopPropagation(); volDragging = true; });
  volRange.addEventListener("input", e => {
    e.stopPropagation();
    const val = Number(volRange.value);
    if (volCommitTimer) clearTimeout(volCommitTimer);
    volCommitTimer = setTimeout(() => {
      ctx.mediaControl("setVolume", { volume: val });
    }, 60);
  });
  volRange.addEventListener("change", e => {
    e.stopPropagation();
    volDragging = false;
    ctx.mediaControl("setVolume", { volume: Number(volRange.value) });
  });
  volRange.addEventListener("pointerup", () => { volDragging = false; });

  root.querySelector(".mu-tabs").addEventListener("click", e => {
    e.stopPropagation();
    const btn = e.target.closest("button[data-tab]");
    if (!btn) return;
    cfg.largeTab = btn.dataset.tab;
    ctx.savePluginConfig(cfg);
    syncTabs();
    renderLyricsAndProgress();
    renderListPane();
  });

  listPaneEl.addEventListener("click", e => {
    const sBtn = e.target.closest("button[data-session]");
    if (!sBtn) return;
    e.stopPropagation();
    ctx.mediaControl("selectSession", sBtn.dataset.session);
  });

  function syncTabs() {
    const tab = cfg.largeTab === "list" ? "list" : "lyrics";
    el.dataset.muTab = tab;
    root.querySelectorAll(".mu-tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === tab));
  }

  function recordTrackHistory(m) {
    if (!m.hasSession || !m.title || m.title === "未在播放") return;
    const key = `${m.title}|${m.artist || ""}`;
    if (cfg.history[0] && `${cfg.history[0].title}|${cfg.history[0].artist || ""}` === key) {
      if (m.coverDataUrl && !cfg.history[0].cover) {
        cfg.history[0].cover = m.coverDataUrl;
        ctx.savePluginConfig(cfg);
      }
      return;
    }
    cfg.history = cfg.history.filter(h => `${h.title}|${h.artist || ""}` !== key);
    cfg.history.unshift({
      title: m.title,
      artist: m.artist || "",
      appName: m.appName || "系统媒体",
      cover: m.coverDataUrl || null
    });
    if (cfg.history.length > 20) cfg.history.length = 20;
    ctx.savePluginConfig(cfg);
  }

  function getLivePosSec() {
    if (isSeeking) return seekPreviewSec;
    if (!isPlaying) return basePosSec;
    const elapsed = (Date.now() - basePosAtMs) / 1000;
    const pos = basePosSec + Math.max(0, elapsed);
    return durationSec > 0 ? Math.min(durationSec, pos) : pos;
  }

  function findActiveLyricIndex(posSec) {
    if (!lyricsLines.length) return -1;
    let idx = -1;
    for (let i = 0; i < lyricsLines.length; i++) {
      if (posSec + 0.25 >= lyricsLines[i].timeSec) idx = i;
      else break;
    }
    return idx;
  }

  function renderLyricsAndProgress() {
    const sz = ctx.instance.size || "Medium";
    const pos = getLivePosSec();
    const ratio = durationSec > 1 ? Math.max(0, Math.min(1, pos / durationSec)) : 0;
    barFill.style.width = `${(ratio * 100).toFixed(1)}%`;
    timeEl.textContent = `${fmtMmSs(pos)} / ${fmtMmSs(durationSec)}`;

    if (sz !== "Medium" && sz !== "Large") return;

    if (!lyricsLines.length) {
      if (sz === "Medium") {
        medLrcEl.classList.remove("is-empty");
        lrcCurEl.textContent = lyricsLoading ? "正在匹配同步歌词..." : (songEl.textContent === "未在播放" ? "等待音乐播放" : "暂无同步歌词");
        lrcNextEl.textContent = "";
      } else {
        medLrcEl.classList.add("is-empty");
      }
      if (sz === "Large" && cfg.largeTab !== "list") {
        lrcWallEl.innerHTML = `<div class="mu-lrc-empty">${lyricsLoading ? "正在匹配同步歌词..." : "暂无同步歌词 · 尽情聆听旋律"}</div>`;
      }
      return;
    }

    medLrcEl.classList.remove("is-empty");
    const idx = findActiveLyricIndex(pos);
    const curLine = idx >= 0 ? lyricsLines[idx].text : lyricsLines[0].text;
    const nextLine = (idx + 1 < lyricsLines.length) ? lyricsLines[idx + 1].text : "";
    lrcCurEl.textContent = curLine;
    lrcNextEl.textContent = nextLine;

    if (sz === "Large" && cfg.largeTab !== "list" && idx !== lastActiveLyricIdx) {
      lastActiveLyricIdx = idx;
      const center = Math.max(0, idx);
      const start = Math.max(0, Math.min(lyricsLines.length - 5, center - 2));
      const slice = lyricsLines.slice(start, start + 5);
      lrcWallEl.innerHTML = slice.map((ln, i) => {
        const realIdx = start + i;
        return `<div class="mu-wall-line${realIdx === idx ? " on" : ""}">${esc(ln.text)}</div>`;
      }).join("");
    }
  }

  function renderListPane() {
    if (ctx.instance.size !== "Large" || cfg.largeTab !== "list") return;
    let html = "";
    if (lastSessions.length > 0) {
      html += `<div class="mu-sec-lbl">活动播放源（点击切换控制）</div>`;
      html += `<div class="mu-sess-row">` + lastSessions.map(s => `
        <button type="button" class="mu-sess-chip${s.isSelected ? " on" : ""}" data-session="${esc(s.appId)}">
          <i></i><span>${esc(s.appName)}</span>
        </button>`).join("") + `</div>`;
    }

    html += `<div class="mu-sec-lbl">最近播放记录</div>`;
    if (!cfg.history.length) {
      html += `<div class="mu-lrc-empty">播放歌曲后将在此自动记录播放列表</div>`;
    } else {
      html += `<div class="mu-hist-list">` + cfg.history.slice(0, 8).map((h, idx) => `
        <div class="mu-hist-row${idx === 0 ? " cur" : ""}">
          <div class="mu-hist-art" style="${h.cover ? `background-image:url('${esc(h.cover)}')` : ""}">${h.cover ? "" : "♪"}</div>
          <div class="mu-hist-meta">
            <b>${esc(h.title)}</b>
            <span>${esc(h.artist || h.appName)}</span>
          </div>
          <em class="mu-hist-app">${esc(h.appName || "")}</em>
        </div>`).join("") + `</div>`;
    }
    listPaneEl.innerHTML = html;
  }

  function syncVolumeFromSwitches(sw) {
    if (!sw || volDragging) return;
    if (typeof sw.volumePercent === "number") {
      volRange.value = String(Math.max(0, Math.min(100, Math.round(sw.volumePercent))));
    }
    volBtn.classList.toggle("muted", !!sw.isMuted);
  }

  function updateFromMedia(m) {
    if (!m) return;
    const title = m.title || "未在播放";
    const artist = m.artist || "系统媒体";

    slimTitle.textContent = title;
    songEl.textContent = title;
    artistEl.textContent = artist;
    appTagEl.textContent = m.appName || "系统媒体";

    isPlaying = !!m.isPlaying;
    const btnSvg = isPlaying ? PAUSE_SVG : PLAY_SVG;
    playBtns.forEach(b => { b.innerHTML = btnSvg; });
    syncVinylState();

    if (m.coverDataUrl) {
      artEl.style.backgroundImage = `url("${m.coverDataUrl}")`;
      artEl.classList.add("has-cover");
      artEl.innerHTML = "";
    } else {
      artEl.style.backgroundImage = "";
      artEl.classList.remove("has-cover");
      artEl.innerHTML = NOTE_SVG;
    }

    if (!isSeeking) {
      if (typeof m.positionSec === "number" && typeof m.durationSec === "number" && m.durationSec > 0) {
        basePosSec = m.positionSec;
        durationSec = m.durationSec;
      } else {
        durationSec = 238;
        basePosSec = (m.progressRatio || 0) * durationSec;
      }
      basePosAtMs = Date.now();
    }
    lastSessions = Array.isArray(m.sessions) ? m.sessions : [];

    recordTrackHistory(m);

    const trackKey = `${title}|${artist}`;
    if (trackKey !== currentTrackKey) {
      currentTrackKey = trackKey;
      lyricsLines = [];
      lastActiveLyricIdx = -2;
      if (m.hasSession && title !== "未在播放") {
        lyricsLoading = true;
        ctx.requestLyrics?.(title, artist, Math.round(durationSec));
      } else {
        lyricsLoading = false;
      }
      renderListPane();
    }

    renderLyricsAndProgress();
  }

  syncTabs();
  syncVinylState();
  syncVolumeFromSwitches(ctx.getSwitches?.());
  el.prepend(root);
  updateFromMedia(ctx.getTelemetry()?.media);

  return {
    updateTelemetry(t) {
      updateFromMedia(t?.media);
      syncVolumeFromSwitches(t?.switches || ctx.getSwitches?.());
    },
    onSwitchesUpdated(sw) {
      syncVolumeFromSwitches(sw);
    },
    tickClock() {
      if (isPlaying && !isSeeking && (ctx.instance.size === "Medium" || ctx.instance.size === "Large")) {
        renderLyricsAndProgress();
      }
    },
    onLyricsResult(msg) {
      if (!msg) return;
      if (`${msg.title}|${msg.artist}` === currentTrackKey || msg.title === songEl.textContent) {
        lyricsLoading = false;
        lyricsLines = Array.isArray(msg.lines) ? msg.lines : [];
        lastActiveLyricIdx = -2;
        renderLyricsAndProgress();
      }
    },
    onResize() {
      lastActiveLyricIdx = -2;
      renderLyricsAndProgress();
      renderListPane();
    },
    unmount() {
      if (volCommitTimer) clearTimeout(volCommitTimer);
      root.remove();
    }
  };
}
