const PLAY_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5l11 7-11 7z"/></svg>';
const PAUSE_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>';
const PREV_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h2v14H6zM20 5v14l-10-7z"/></svg>';
const NEXT_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M16 5h2v14h-2zM4 5l10 7-10 7z"/></svg>';
const NOTE_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round"><path d="M9 18V6.5l9-2v11"/><circle cx="6.6" cy="18" r="2.6"/><circle cx="15.6" cy="15.5" r="2.6"/></svg>';
const VOL_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a9.5 9.5 0 0 1 0 14"/></svg>';
const LRC_SYNC_SVG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h15"/><path d="M3 11.5h8"/><path d="M3 17h6"/><circle cx="17" cy="15.5" r="4.5"/><path d="M17 13.4v2.3l1.5 1"/></svg>';
const TONEARM_SVG = '<svg class="mu-tonearm" viewBox="0 0 36 64" fill="none"><circle cx="24" cy="10" r="5.5" fill="rgba(220,224,235,.92)" stroke="rgba(0,0,0,.35)" stroke-width="1.2"/><circle cx="24" cy="10" r="2.2" fill="rgba(40,42,50,.85)"/><path d="M24 12 L21 38 L14 52" stroke="rgba(235,238,245,.94)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><rect x="10.2" y="49.5" width="5.4" height="9" rx="1.6" transform="rotate(24 13 54)" fill="rgba(230,234,242,.96)" stroke="rgba(0,0,0,.32)" stroke-width="1"/></svg>';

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
  const saved = ctx.getPluginConfig() || {};
  const cfg = Object.assign(
    { largeTab: "lyrics", vinylMode: true, history: [], globalOffsetSec: 0, trackOffsets: {} },
    saved
  );
  if (typeof saved.vinylMode !== "boolean") cfg.vinylMode = true;
  if (!Array.isArray(cfg.history)) cfg.history = [];
  if (typeof cfg.globalOffsetSec !== "number" || Number.isNaN(cfg.globalOffsetSec)) cfg.globalOffsetSec = 0;
  if (!cfg.trackOffsets || typeof cfg.trackOffsets !== "object") cfg.trackOffsets = {};

  let currentTrackKey = "";
  let currentRawTitle = "";
  let currentLyricArtist = "";
  let currentAlbum = "";
  let currentAppId = "";
  let currentSessionId = "";
  let playbackRate = 1;
  let lastSample = 0;
  const mediaTarget = () => ({ appId: currentAppId || null, sessionId: currentSessionId || undefined });
  let currentTrackId = "";
  let hasActiveSession = false;
  let lyricsLines = [];
  let lyricsSignature = "";
  let lyricsLoading = false;
  let queriedDurationSec = -1;
  let retryCount = 0;
  let retryTimer = null;
  let nextLyricTimer = null;
  let basePosSec = 0;
  let basePosAtMs = performance.now();
  let seekGuardUntilMs = 0;
  let durationSec = 0;
  let isPlaying = false;
  let isSeeking = false;
  let seekPreviewSec = 0;
  let lastActiveLyricIdx = -2;
  let lastSessions = [];
  let volOpen = false;
  let offOpen = false;
  let beatKickTimer = null;
  let streamingLyricText = "";
  const streamDetect = {
    sig: "",
    lastPos: 0,
    changes: [],
    active: false,
    anchorTitle: ""
  };

  const root = document.createElement("div");
  root.className = "mu-wrap";
  root.innerHTML = `
    <div class="mu-slim-only">
      <button type="button" class="mu-btn play slim-play">${PLAY_SVG}</button>
      <div class="mu-slim-title">未在播放</div>
    </div>

    <div class="mu-full">
      <div class="mu-row">
        <div class="mu-art-wrap">
          <div class="mu-art">${NOTE_SVG}</div>
          ${TONEARM_SVG}
        </div>
        <div class="mu-meta">
          <div class="mu-top-line">
            <span class="mu-app-tag">系统媒体</span>
            <div class="mu-tabs">
              <button type="button" data-tab="lyrics" class="on">歌词</button>
              <button type="button" data-tab="list">列表</button>
            </div>
          </div>
          <div class="mu-song">未在播放</div>
          <div class="mu-artist"></div>
          <div class="mu-large-ctrl">
            <button type="button" class="mu-btn prev">${PREV_SVG}</button>
            <button type="button" class="mu-btn play lg-play">${PLAY_SVG}</button>
            <button type="button" class="mu-btn next">${NEXT_SVG}</button>
          </div>
        </div>
        <div class="mu-inline-ctrl">
          <button type="button" class="mu-btn prev">${PREV_SVG}</button>
          <button type="button" class="mu-btn play main-play">${PLAY_SVG}</button>
          <button type="button" class="mu-btn next">${NEXT_SVG}</button>
        </div>
      </div>

      <div class="mu-bar-row">
        <div class="mu-progress" data-no-edit-hold="1"><i></i><em class="mu-prog-dot"></em></div>
        <div class="mu-time">0:00 / 0:00</div>
        <div class="mu-vol" data-no-edit-hold="1">
          <button type="button" class="mu-vol-btn">${VOL_SVG}</button>
          <div class="mu-vol-pop">
            <span class="mu-vol-val">60</span>
            <div class="mu-vol-track"><i class="mu-vol-fill"></i><em class="mu-vol-knob"></em></div>
          </div>
        </div>
        <div class="mu-off" data-no-edit-hold="1">
          <button type="button" class="mu-vol-btn mu-off-btn" title="歌词微调">${LRC_SYNC_SVG}</button>
          <div class="mu-vol-pop mu-off-pop">
            <span class="mu-vol-val mu-off-val" title="点击归零">0.0</span>
            <div class="mu-vol-track mu-off-track"><i class="mu-off-zero"></i><i class="mu-off-fill"></i><em class="mu-vol-knob mu-off-knob"></em></div>
          </div>
        </div>
      </div>

      <div class="mu-med-lrc">
        <div class="mu-med-track"></div>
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

      <div class="mu-spectrum" aria-hidden="true"><canvas class="mu-spec-canvas"></canvas></div>
    </div>`;

  const slimTitle = root.querySelector(".mu-slim-title");
  const artWrapEl = root.querySelector(".mu-art-wrap");
  const artEl = root.querySelector(".mu-art");
  const appTagEl = root.querySelector(".mu-app-tag");
  const songEl = root.querySelector(".mu-song");
  const artistEl = root.querySelector(".mu-artist");
  const medLrcEl = root.querySelector(".mu-med-lrc");
  const medTrackEl = root.querySelector(".mu-med-track");
  const progEl = root.querySelector(".mu-progress");
  const barFill = root.querySelector(".mu-progress i");
  const progDot = root.querySelector(".mu-prog-dot");
  const timeEl = root.querySelector(".mu-time");
  const volBox = root.querySelector(".mu-vol");
  const volBtn = root.querySelector(".mu-vol-btn");
  const volTrack = root.querySelector(".mu-vol-track");
  const volFill = root.querySelector(".mu-vol-fill");
  const volKnob = root.querySelector(".mu-vol-knob");
  let volValue = 60;
  const volValEl = root.querySelector(".mu-vol-val");
  const offBox = root.querySelector(".mu-off");
  const offBtn = root.querySelector(".mu-off-btn");
  const offValEl = root.querySelector(".mu-off-val");
  const offTrack = root.querySelector(".mu-off-track");
  const offFill = root.querySelector(".mu-off-fill");
  const offKnob = root.querySelector(".mu-off-knob");
  const lrcWallEl = root.querySelector(".mu-lrc-wall");
  const listPaneEl = root.querySelector(".mu-list-pane");
  const spectrumEl = root.querySelector(".mu-spectrum");
  const specCanvas = root.querySelector(".mu-spec-canvas");
  const specCtx = specCanvas ? specCanvas.getContext("2d", { alpha: true, desynchronized: false }) : null;

  const playBtns = [...root.querySelectorAll(".mu-btn.play")];
  root.querySelectorAll(".mu-btn.prev").forEach(b => b.addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    ctx.mediaControl("prev", mediaTarget());
  }));
  root.querySelectorAll(".mu-btn.next").forEach(b => b.addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    ctx.mediaControl("next", mediaTarget());
  }));
  playBtns.forEach(b => b.addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    // 图标和进度统一由系统媒体状态更新。
    ctx.mediaControl(hasActiveSession ? (isPlaying ? "pause" : "play") : "playPause", mediaTarget());
  }));

  function syncVinylState() {
    el.classList.toggle("mu-vinyl", !!cfg.vinylMode);
    el.classList.toggle("mu-playing", !!isPlaying);
    if (!cfg.vinylMode) {
      el.classList.remove("mu-spinning");
    }
    applyArtwork(latestCoverUrl);
    syncPlaybackLoop();
  }

  // 点击歌曲头像/唱片切换唱片模式与方形封面
  artWrapEl.addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    cfg.vinylMode = !cfg.vinylMode;
    ctx.savePluginConfig(cfg);
    syncVinylState();
  });

  // 进度条点击与拖拽快进
  function calcSeekFromEvent(e) {
    const rect = progEl.getBoundingClientRect();
    if (rect.width <= 0 || durationSec <= 0) return 0;
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    return ratio * durationSec;
  }

  progEl.addEventListener("pointerdown", e => {
    if (ctx.isEditing?.()) return;
    e.stopPropagation();
    e.preventDefault();
    if (durationSec <= 1) return;
    isSeeking = true;
    progEl.classList.add("seeking");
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
    progEl.classList.remove("seeking");
    progEl.releasePointerCapture?.(e.pointerId);
    const targetSec = calcSeekFromEvent(e);
    basePosSec = targetSec;
    basePosAtMs = performance.now();
    seekGuardUntilMs = performance.now() + 1800;
    renderLyricsAndProgress(true);
    ctx.mediaControl("seek", { seekSec: Number(targetSec.toFixed(2)), ...mediaTarget() });
  }
  progEl.addEventListener("pointerup", commitSeek);
  progEl.addEventListener("pointercancel", () => { isSeeking = false; progEl.classList.remove("seeking"); });

  // 点击喇叭展开/收起竖向音量条（与进度条同风格），失焦 / 移出 / 面板收起时自动隐藏
  let volDragging = false;
  let volCommitTimer = null;
  let volHideTimer = null;
  function paintVolume(v) {
    volValue = Math.max(0, Math.min(100, Math.round(v)));
    volFill.style.height = `${volValue}%`;
    volKnob.style.bottom = `${volValue}%`;
    volValEl.textContent = String(volValue);
  }
  function cancelVolHide() {
    if (volHideTimer) { clearTimeout(volHideTimer); volHideTimer = null; }
  }
  function scheduleVolHide(ms = 1200) {
    cancelVolHide();
    volHideTimer = setTimeout(() => { if (!volDragging) setVolOpen(false); }, ms);
  }
  function setVolOpen(open) {
    volOpen = !!open;
    ctx.clockChanged?.();
    volBox.classList.toggle("open", volOpen);
    if (volOpen && offOpen) setOffOpen(false);
    if (!volOpen) cancelVolHide();
  }
  volBtn.addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    setVolOpen(!volOpen);
    if (volOpen) scheduleVolHide(2500);
  });
  volBox.addEventListener("pointerenter", cancelVolHide);
  volBox.addEventListener("pointerleave", () => { if (volOpen) scheduleVolHide(); });

  let offDragging = false;
  let offHideTimer = null;
  function cancelOffHide() {
    if (offHideTimer) { clearTimeout(offHideTimer); offHideTimer = null; }
  }
  function scheduleOffHide(ms = 1400) {
    cancelOffHide();
    offHideTimer = setTimeout(() => { if (!offDragging) setOffOpen(false); }, ms);
  }
  function setOffOpen(open) {
    offOpen = !!open;
    ctx.clockChanged?.();
    offBox.classList.toggle("open", offOpen);
    if (offOpen && volOpen) setVolOpen(false);
    if (!offOpen) cancelOffHide();
  }
  offBtn.addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    setOffOpen(!offOpen);
    if (offOpen) scheduleOffHide(2600);
  });
  offBox.addEventListener("pointerenter", cancelOffHide);
  offBox.addEventListener("pointerleave", () => { if (offOpen) scheduleOffHide(); });

  const onDocPointerDown = e => {
    if (volOpen && !volBox.contains(e.target)) setVolOpen(false);
    if (offOpen && !offBox.contains(e.target)) setOffOpen(false);
  };
  const onWinBlur = () => {
    if (volOpen && !volDragging) setVolOpen(false);
    if (offOpen && !offDragging) setOffOpen(false);
  };
  document.addEventListener("pointerdown", onDocPointerDown);
  window.addEventListener("blur", onWinBlur);

  function volFromEvent(e) {
    const r = volTrack.getBoundingClientRect();
    if (r.height <= 0) return volValue;
    return ((r.bottom - e.clientY) / r.height) * 100;
  }
  function commitVolume(immediate) {
    if (volCommitTimer) clearTimeout(volCommitTimer);
    const v = volValue;
    if (immediate) {
      volCommitTimer = null;
      ctx.mediaControl("setVolume", { volume: v });
    } else {
      volCommitTimer = setTimeout(() => ctx.mediaControl("setVolume", { volume: v }), 60);
    }
  }
  volTrack.addEventListener("pointerdown", e => {
    e.stopPropagation();
    volDragging = true;
    cancelVolHide();
    volTrack.setPointerCapture?.(e.pointerId);
    volTrack.classList.add("dragging");
    paintVolume(volFromEvent(e));
    commitVolume(false);
  });
  volTrack.addEventListener("pointermove", e => {
    if (!volDragging) return;
    e.stopPropagation();
    paintVolume(volFromEvent(e));
    commitVolume(false);
  });
  const endVolDrag = e => {
    if (!volDragging) return;
    volDragging = false;
    volTrack.classList.remove("dragging");
    volTrack.releasePointerCapture?.(e.pointerId);
    commitVolume(true);
  };
  volTrack.addEventListener("pointerup", endVolDrag);
  volTrack.addEventListener("pointercancel", endVolDrag);
  volTrack.addEventListener("wheel", e => {
    e.preventDefault();
    e.stopPropagation();
    paintVolume(volValue + (e.deltaY < 0 ? 4 : -4));
    commitVolume(false);
  }, { passive: false });
  paintVolume(volValue);

  root.querySelector(".mu-tabs").addEventListener("click", e => {
    e.stopPropagation();
    const btn = e.target.closest("button[data-tab]");
    if (!btn) return;
    cfg.largeTab = btn.dataset.tab;
    ctx.savePluginConfig(cfg);
    compactLegacyConfig();
  syncTabs();
    renderLyricsAndProgress(true);
    renderListPane();
  });

  listPaneEl.addEventListener("click", e => {
    const sBtn = e.target.closest("button[data-session]");
    if (!sBtn) return;
    e.stopPropagation();
    ctx.mediaControl("selectSession", sBtn.dataset.session);
  });

  function getEffectiveOffsetSec() {
    const perTrack = currentTrackKey && typeof cfg.trackOffsets[currentTrackKey] === "number"
      ? cfg.trackOffsets[currentTrackKey]
      : 0;
    return Math.max(-10, Math.min(10, (cfg.globalOffsetSec || 0) + perTrack));
  }

  function setEffectiveOffsetSec(targetSec, persist = true) {
    const snapped = Math.max(-10, Math.min(10, Math.round(targetSec * 2) / 2));
    if (hasActiveSession && currentTrackKey && !currentTrackKey.startsWith("未在播放|")) {
      const needed = Math.round((snapped - (cfg.globalOffsetSec || 0)) * 2) / 2;
      if (Math.abs(needed) < 0.05) delete cfg.trackOffsets[currentTrackKey];
      else cfg.trackOffsets[currentTrackKey] = needed;
      const keys = Object.keys(cfg.trackOffsets);
      if (keys.length > 80) delete cfg.trackOffsets[keys[0]];
    } else {
      cfg.globalOffsetSec = snapped;
    }
    if (persist) ctx.savePluginConfig(cfg);
    syncOffsetUi();
    lastActiveLyricIdx = -2;
    renderLyricsAndProgress(true);
  }

  function syncOffsetUi() {
    if (!offValEl || !offBox) return;
    const off = getEffectiveOffsetSec();
    offValEl.textContent = Math.abs(off) >= 10
      ? `${off > 0 ? "+" : ""}${Math.round(off)}`
      : `${off > 0 ? "+" : ""}${off.toFixed(1)}`;
    offBox.classList.toggle("has-lrc", lyricsLines.length > 0 && !streamDetect.active);
    offBox.classList.toggle("non-zero", Math.abs(off) >= 0.05);
    const clamped = Math.max(-5, Math.min(5, off));
    const pct = ((clamped + 5) / 10) * 100;
    offKnob.style.bottom = `${pct}%`;
    if (pct >= 50) {
      offFill.style.bottom = "50%";
      offFill.style.height = `${pct - 50}%`;
    } else {
      offFill.style.bottom = `${pct}%`;
      offFill.style.height = `${50 - pct}%`;
    }
  }

  offValEl.addEventListener("click", e => {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    setEffectiveOffsetSec(0, true);
  });

  function offFromEvent(e) {
    const r = offTrack.getBoundingClientRect();
    if (r.height <= 0) return getEffectiveOffsetSec();
    const ratio = Math.max(0, Math.min(1, (r.bottom - e.clientY) / r.height));
    return ratio * 10 - 5;
  }

  offTrack.addEventListener("pointerdown", e => {
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    offDragging = true;
    cancelOffHide();
    offTrack.setPointerCapture?.(e.pointerId);
    offTrack.classList.add("dragging");
    setEffectiveOffsetSec(offFromEvent(e), false);
  });
  offTrack.addEventListener("pointermove", e => {
    if (!offDragging) return;
    e.stopPropagation();
    setEffectiveOffsetSec(offFromEvent(e), false);
  });
  const endOffDrag = e => {
    if (!offDragging) return;
    offDragging = false;
    offTrack.classList.remove("dragging");
    offTrack.releasePointerCapture?.(e.pointerId);
    setEffectiveOffsetSec(offFromEvent(e), true);
  };
  offTrack.addEventListener("pointerup", endOffDrag);
  offTrack.addEventListener("pointercancel", () => {
    if (!offDragging) return;
    offDragging = false;
    offTrack.classList.remove("dragging");
  });
  offBox.addEventListener("wheel", e => {
    e.preventDefault();
    e.stopPropagation();
    if (ctx.isEditing?.()) return;
    setEffectiveOffsetSec(getEffectiveOffsetSec() + (e.deltaY < 0 ? 0.5 : -0.5), true);
  }, { passive: false });
  syncOffsetUi();

  // Large 歌词墙支持点击任意歌词行直接跳转播放进度，无词时点击可强制重新匹配
  lrcWallEl.addEventListener("click", e => {
    if (ctx.isEditing?.()) return;
    if (e.target.closest(".mu-lrc-empty.can-retry")) {
      e.stopPropagation();
      retryCount = 0;
      clearRetryTimer();
      requestCurrentLyrics(true);
      renderLyricsAndProgress(true);
      return;
    }
    if (!lyricsLines.length || durationSec <= 1) return;
    const lineEl = e.target.closest(".mu-wall-line[data-idx]");
    if (!lineEl) return;
    e.stopPropagation();
    const idx = Number(lineEl.dataset.idx);
    const ln = lyricsLines[idx];
    if (!ln) return;
    const targetSec = Math.max(0, Math.min(durationSec, ln.timeSec - getEffectiveOffsetSec()));
    basePosSec = targetSec;
    basePosAtMs = performance.now();
    seekGuardUntilMs = performance.now() + 1800;
    renderLyricsAndProgress(true);
    ctx.mediaControl("seek", { seekSec: Number(targetSec.toFixed(2)), ...mediaTarget() });
  });

  medLrcEl.addEventListener("click", e => {
    if (ctx.isEditing?.()) return;
    if (e.target.closest(".mu-med-line.is-tip.can-retry")) {
      e.stopPropagation();
      retryCount = 0;
      clearRetryTimer();
      requestCurrentLyrics(true);
      renderLyricsAndProgress(true);
    }
  });

  function syncTabs() {
    const tab = cfg.largeTab === "list" ? "list" : "lyrics";
    el.dataset.muTab = tab;
    root.querySelectorAll(".mu-tabs button").forEach(b => b.classList.toggle("on", b.dataset.tab === tab));
  }

  const MAX_HISTORY_ITEMS = 8;
  const MAX_HIST_COVER_LEN = 2800;

  function shrinkHistoryCover(coverUrl, cb) {
    if (!coverUrl || typeof coverUrl !== "string") {
      cb(null);
      return;
    }
    if (coverUrl.length <= MAX_HIST_COVER_LEN) {
      cb(coverUrl);
      return;
    }
    const img = new Image();
    img.onload = () => {
      try {
        const size = 56;
        const c = document.createElement("canvas");
        c.width = size;
        c.height = size;
        const gctx = c.getContext("2d");
        if (!gctx) {
          cb(null);
          return;
        }
        const iw = img.naturalWidth || size;
        const ih = img.naturalHeight || size;
        const sc = Math.max(size / iw, size / ih);
        const dw = iw * sc;
        const dh = ih * sc;
        gctx.drawImage(img, (size - dw) * 0.5, (size - dh) * 0.5, dw, dh);
        const out = c.toDataURL("image/jpeg", 0.78);
        c.width = 0;
        c.height = 0;
        cb(out && out.length <= 8192 ? out : null);
      } catch {
        cb(null);
      } finally {
        img.onload = null;
        img.onerror = null;
        img.src = "";
      }
    };
    img.onerror = () => {
      img.onload = null;
      img.onerror = null;
      img.src = "";
      cb(null);
    };
    img.src = coverUrl;
  }

  function compactLegacyConfig() {
    let dirty = false;
    if ("boundPlayer" in cfg) {
      delete cfg.boundPlayer;
      dirty = true;
    }
    if (cfg.history.length > MAX_HISTORY_ITEMS) {
      cfg.history.length = MAX_HISTORY_ITEMS;
      dirty = true;
    }
    const oversized = [];
    for (let i = 0; i < cfg.history.length; i++) {
      const h = cfg.history[i];
      if (h && typeof h.cover === "string" && h.cover.length > MAX_HIST_COVER_LEN) {
        oversized.push({ item: h, raw: h.cover });
        h.cover = null;
        dirty = true;
      }
    }
    if (dirty) {
      ctx.savePluginConfig(cfg);
    }
    if (oversized.length) {
      let pending = oversized.length;
      for (const entry of oversized) {
        shrinkHistoryCover(entry.raw, thumb => {
          if (thumb && cfg.history.includes(entry.item)) {
            entry.item.cover = thumb;
          }
          pending--;
          if (pending === 0) {
            ctx.savePluginConfig(cfg);
            renderListPane();
          }
        });
      }
    }
  }

  function recordTrackHistory(m) {
    if (!m.hasSession || !m.title || m.title === "未在播放") return;
    const key = `${m.title}|${m.artist || ""}`;
    const assignThumb = (targetItem, rawCover) => {
      if (!rawCover) return;
      shrinkHistoryCover(rawCover, thumb => {
        if (!thumb) return;
        const cur = cfg.history.find(h => `${h.title}|${h.artist || ""}` === key);
        if (!cur || cur.cover === thumb) return;
        cur.cover = thumb;
        ctx.savePluginConfig(cfg);
        renderListPane();
      });
    };
    if (cfg.history[0] && `${cfg.history[0].title}|${cfg.history[0].artist || ""}` === key) {
      if (m.coverDataUrl && !cfg.history[0].cover) {
        assignThumb(cfg.history[0], m.coverDataUrl);
      }
      return;
    }
    cfg.history = cfg.history.filter(h => `${h.title}|${h.artist || ""}` !== key);
    const immediateCover = (m.coverDataUrl && m.coverDataUrl.length <= MAX_HIST_COVER_LEN)
      ? m.coverDataUrl
      : null;
    const item = {
      title: m.title,
      artist: m.artist || "",
      appName: m.appName || "系统媒体",
      cover: immediateCover
    };
    cfg.history.unshift(item);
    if (cfg.history.length > MAX_HISTORY_ITEMS) cfg.history.length = MAX_HISTORY_ITEMS;
    ctx.savePluginConfig(cfg);
    if (m.coverDataUrl && !immediateCover) {
      assignThumb(item, m.coverDataUrl);
    }
  }

  function getLivePosSec() {
    if (isSeeking) return seekPreviewSec;
    if (!isPlaying) return basePosSec;
    const elapsed = (performance.now() - basePosAtMs) / 1000;
    const pos = basePosSec + Math.max(0, elapsed) * playbackRate;
    return durationSec > 0 ? Math.min(durationSec, pos) : pos;
  }

  function clearNextLyricWake() {
    if (nextLyricTimer) {
      clearTimeout(nextLyricTimer);
      nextLyricTimer = null;
    }
  }

  function clearRetryTimer() {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
  }

  function findActiveLyricIndex(posSec) {
    if (!lyricsLines.length) return -1;
    const eff = posSec + getEffectiveOffsetSec() + 0.20; // 200ms 提前量抵消传输与过渡延迟
    let idx = -1;
    for (let i = 0; i < lyricsLines.length; i++) {
      if (eff >= lyricsLines[i].timeSec) idx = i;
      else break;
    }
    return idx;
  }

  // 零高频轮询：精确计算距离下一句歌词开始的毫秒数，单次 setTimeout 唤醒
  function scheduleNextLyricWake() {
    clearNextLyricWake();
    if (!isPlaying || isSeeking || streamDetect.active || !lyricsLines.length) return;
    if (isUiPausedOrHidden()) return;
    const sz = ctx.instance.size || "Medium";
    if (sz !== "Medium" && (sz !== "Large" || cfg.largeTab === "list")) return;

    const pos = getLivePosSec();
    const eff = pos + getEffectiveOffsetSec() + 0.20;
    let nextIdx = -1;
    for (let i = 0; i < lyricsLines.length; i++) {
      if (lyricsLines[i].timeSec > eff + 0.01) {
        nextIdx = i;
        break;
      }
    }
    if (nextIdx < 0) return;
    const waitMs = Math.max(35, Math.min(4500, Math.round((lyricsLines[nextIdx].timeSec - eff) * 1000) + 14));
    nextLyricTimer = setTimeout(() => {
      nextLyricTimer = null;
      if (isPlaying && !isSeeking && !isUiPausedOrHidden()) {
        renderLyricsAndProgress();
      }
    }, waitMs);
  }

  // 保持原来的行高、位移、点击索引和过渡，只挂载可见区域及动画两侧的歌词。
  function updateLyricWindow(size, index) {
    const medium = size === "Medium";
    const sig = `${size}|${currentTrackKey}|${lyricsLines.length}`;
    if (sig !== lyricsSignature) {
      lyricsSignature = sig;
      lastActiveLyricIdx = -2;
      syncOffsetUi();
      medTrackEl.replaceChildren();
      lrcWallEl.replaceChildren();
      if (!medium) {
        const wall = document.createElement("div");
        wall.className = "mu-wall-track";
        lrcWallEl.append(wall);
      }
    }
    const track = medium ? medTrackEl : lrcWallEl.firstElementChild;
    const radius = medium ? 5 : 12;
    const first = Math.max(0, index - radius);
    const last = Math.min(lyricsLines.length - 1, index + radius);
    const existing = new Map();
    for (const line of Array.from(track.children)) {
      const i = Number(line.dataset.idx);
      if (i < first || i > last) line.remove();
      else existing.set(i, line);
    }
    for (let i = first; i <= last; i++) {
      let line = existing.get(i);
      if (!line) {
        line = document.createElement("div");
        line.className = medium ? "mu-med-line" : "mu-wall-line";
        line.dataset.idx = i;
        line.dataset.noI18n = "1";
        line.textContent = lyricsLines[i].text;
        line.style.cssText = `position:absolute;left:0;right:0;top:${i * (medium ? 18 : 22)}px`;
        track.insertBefore(line, track.children[i - first] || null);
      }
      line.classList.toggle("on", i === index);
    }
    return track;
  }

  let lastNotice = "";
  function renderLyricsAndProgress(forceScroll = false) {
    const sz = ctx.instance.size || "Medium";
    const pos = getLivePosSec();
    const ratio = durationSec > 1 ? Math.max(0, Math.min(1, pos / durationSec)) : 0;
    const pctStr = `${(ratio * 100).toFixed(1)}%`;
    if (barFill.style.width !== pctStr) {
      barFill.style.width = pctStr;
      progDot.style.left = pctStr;
    }
    const timeText = `${fmtMmSs(pos)} / ${fmtMmSs(durationSec)}`;
    if (timeEl.textContent !== timeText) timeEl.textContent = timeText;

    if ((sz !== "Medium" && sz !== "Large") || (sz === "Large" && cfg.largeTab === "list")) {
      clearNextLyricWake();
      if (lyricsSignature) {
        lyricsSignature = "";
        medTrackEl.replaceChildren();
        lrcWallEl.replaceChildren();
      }
      return;
    }

    const notice = streamDetect.active && streamingLyricText
      ? `stream|${sz}|${streamingLyricText}`
      : !lyricsLines.length ? `empty|${sz}|${lyricsLoading}|${hasActiveSession}|${currentRawTitle}` : "";
    if (notice && notice === lastNotice && !forceScroll) return;
    lastNotice = notice;
    // SMTC Title 实时歌词流模式（播放器通过 Title 推送当前行歌词）
    if (streamDetect.active && streamingLyricText) {
      clearNextLyricWake();
      lyricsSignature = "";
      syncOffsetUi();
      if (sz === "Medium") {
        medLrcEl.classList.remove("is-empty");
        const medH = medLrcEl.clientHeight || 36;
        medTrackEl.style.transform = `translateY(${Math.round((medH - 18) / 2)}px)`;
        medTrackEl.innerHTML = `<div class="mu-med-line on" data-no-i18n="1">${esc(streamingLyricText)}</div>`;
      } else if (sz === "Large" && cfg.largeTab !== "list") {
        lrcWallEl.innerHTML = `<div class="mu-lrc-empty is-stream" data-no-i18n="1">${esc(streamingLyricText)}</div>`;
      }
      return;
    }

    if (!lyricsLines.length) {
      clearNextLyricWake();
      lyricsSignature = "";
      syncOffsetUi();
      const isIdleTrack = !hasActiveSession || !currentRawTitle || currentRawTitle === "未在播放";
      const canRetry = !lyricsLoading && !isIdleTrack;
      if (sz === "Medium") {
        medLrcEl.classList.remove("is-empty");
        const msg = lyricsLoading
          ? "正在匹配同步歌词..."
          : (isIdleTrack ? "等待音乐播放" : "暂无同步歌词 · 点击重新匹配");
        const medH = medLrcEl.clientHeight || 36;
        medTrackEl.style.transform = `translateY(${Math.round((medH - 18) / 2)}px)`;
        medTrackEl.innerHTML = `<div class="mu-med-line on is-tip${canRetry ? " can-retry" : ""}">${msg}</div>`;
      } else {
        medLrcEl.classList.add("is-empty");
      }
      if (sz === "Large" && cfg.largeTab !== "list") {
        lrcWallEl.innerHTML = `<div class="mu-lrc-empty${canRetry ? " can-retry" : ""}">${lyricsLoading ? "正在匹配同步歌词..." : (canRetry ? "暂无同步歌词 · 点击重新匹配" : "等待音乐播放")}</div>`;
      }
      return;
    }

    medLrcEl.classList.remove("is-empty");

    const idx = Math.max(0, findActiveLyricIndex(pos));
    scheduleNextLyricWake();

    if (idx === lastActiveLyricIdx && lyricsSignature && !forceScroll) return;
    const track = updateLyricWindow(sz, idx);
    const prevIdx = lastActiveLyricIdx;
    lastActiveLyricIdx = idx;
    const isBigJump = prevIdx >= 0 && Math.abs(idx - prevIdx) >= 3;

    // 1) Medium 严格双行歌词视口（36px = 2×18px：当前句在首行高亮，下句在次行预告；末句补齐前一句）
    if (sz === "Medium") {
      const medH = medLrcEl.clientHeight || 36;
      const medLineH = 18;
      const medOffsetY = lyricsLines.length <= 1
        ? Math.round((medH - medLineH) / 2)
        : -(Math.min(idx, lyricsLines.length - 2) * medLineH);
      if (isBigJump) {
        medTrackEl.style.transition = "none";
        medTrackEl.style.transform = `translateY(${medOffsetY}px)`;
        void medTrackEl.offsetWidth;
        medTrackEl.style.transition = "";
      } else {
        medTrackEl.style.transform = `translateY(${medOffsetY}px)`;
      }
      if (idx !== prevIdx && prevIdx >= 0 && isPlaying && performance.now() >= liveAudioUntilMs) {
        syntheticKickUntilMs = performance.now() + 180;
      }
    }

    // 2) Large 平滑滚动居中当前句（每行 22px，上移锚点缩短已播放歌词与进度条间距）
    if (sz === "Large") {
      const wallTrack = track;
      const wallH = lrcWallEl.clientHeight || 110;
      const lineH = 22;
      const offsetY = Math.round(wallH * 0.42 - (idx * lineH + lineH / 2));
      if (isBigJump) {
        wallTrack.style.transition = "none";
        wallTrack.style.transform = `translateY(${offsetY}px)`;
        void wallTrack.offsetWidth;
        wallTrack.style.transition = "";
      } else {
        wallTrack.style.transform = `translateY(${offsetY}px)`;
      }
      if (idx !== prevIdx && prevIdx >= 0 && isPlaying && performance.now() >= liveAudioUntilMs) {
        syntheticKickUntilMs = performance.now() + 180;
      }
    }
  }

  function renderListPane() {
    if (ctx.instance.size !== "Large" || cfg.largeTab !== "list") return;
    let html = "";
    if (lastSessions.length > 0) {
      html += `<div class="mu-sec-lbl">活动播放源（点击切换控制）</div>`;
      html += `<div class="mu-sess-row">` + lastSessions.map(s => `
        <button type="button" class="mu-sess-chip${s.isSelected ? " on" : ""}" data-session="${esc(s.sessionId || s.appId)}">
          <i></i><span>${esc(lastSessions.some(o => o !== s && o.appId === s.appId) ? s.appName + " · " + s.title : s.appName)}</span>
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
      paintVolume(sw.volumePercent);
    }
    volBtn.classList.toggle("muted", !!sw.isMuted);
  }

  function requestCurrentLyrics(force = false) {
    if (!hasActiveSession || !currentRawTitle || currentRawTitle === "未在播放" || currentRawTitle === "未命名曲目") {
      return;
    }
    lyricsLoading = true;
    queriedDurationSec = durationSec > 5 ? durationSec : 0;
    ctx.requestLyrics?.({
      title: currentRawTitle,
      artist: currentLyricArtist,
      album: currentAlbum,
      durationSec: Math.round(durationSec),
      appId: currentAppId || "",
      trackId: currentTrackId || "",
      force: !!force
    });
  }

  function updateFromMedia(m) {
    if (!m) return;
    if (m.sampleSeq && m.sampleSeq <= lastSample) return;
    lastSample = m.sampleSeq || 0;
    const prevSession = currentSessionId;
    currentSessionId = m.sessionId || m.appId || "";
    const prevPlaying = isPlaying;
    const prevTrackKey = currentTrackKey;

    hasActiveSession = !!m.hasSession;
    currentAppId = m.appId || "";
    currentAlbum = m.hasSession ? (m.album || "") : "";
    currentTrackId = m.hasSession ? (m.trackId || "") : "";
    const rawTitle = m.hasSession ? (m.title || "未命名曲目") : "未在播放";
    const artist = m.hasSession ? (m.artist || m.appName || "系统媒体") : "";
    const lyricArtist = m.hasSession ? (m.artist || "") : "";
    const incomingDur = (m.hasSession && typeof m.durationSec === "number" && m.durationSec > 0) ? m.durationSec : 0;
    const incomingPos = (m.hasSession && typeof m.positionSec === "number" && m.positionSec >= 0)
      ? (incomingDur > 0 ? Math.min(incomingDur, m.positionSec) : m.positionSec)
      : ((m.progressRatio || 0) * incomingDur);

    // 检测播放器是否正在用 SMTC Title 实时推送逐行歌词（同源、同歌手、同时长 >15s、进度递增但 Title 频繁变化）
    const nowMs = performance.now();
    const streamSig = `${currentAppId}|${lyricArtist}|${Math.round(incomingDur / 2)}`;
    if (m.hasSession && incomingDur > 15 && streamSig === streamDetect.sig && incomingPos >= streamDetect.lastPos - 1.5 && incomingPos > 2.5) {
      if (rawTitle !== currentRawTitle) {
        streamDetect.changes = streamDetect.changes.filter(ts => nowMs - ts < 22000);
        streamDetect.changes.push(nowMs);
        if (streamDetect.changes.length >= 3) {
          streamDetect.active = true;
        }
      }
      streamDetect.lastPos = incomingPos;
    } else if (streamSig !== streamDetect.sig || !m.hasSession || incomingPos < 1.5) {
      streamDetect.sig = streamSig;
      streamDetect.lastPos = incomingPos;
      streamDetect.changes = [];
      streamDetect.active = false;
      streamDetect.anchorTitle = rawTitle;
      streamingLyricText = "";
    }

    const displayTitle = streamDetect.active
      ? (streamDetect.anchorTitle || lyricArtist || m.appName || "正在播放")
      : rawTitle;
    if (streamDetect.active) {
      streamingLyricText = rawTitle;
    }

    const isPlaceholderTitle = !m.hasSession || displayTitle === "未在播放" || displayTitle === "未命名曲目" || displayTitle === "正在播放";
    if (isPlaceholderTitle) {
      slimTitle.removeAttribute("data-no-i18n");
      songEl.removeAttribute("data-no-i18n");
    } else {
      slimTitle.setAttribute("data-no-i18n", "1");
      songEl.setAttribute("data-no-i18n", "1");
    }
    if (!m.hasSession || !artist || artist === "系统媒体") {
      artistEl.removeAttribute("data-no-i18n");
    } else {
      artistEl.setAttribute("data-no-i18n", "1");
    }
    if (slimTitle.textContent !== displayTitle) slimTitle.textContent = displayTitle;
    if (songEl.textContent !== displayTitle) songEl.textContent = displayTitle;
    if (artistEl.textContent !== artist) artistEl.textContent = artist;
    const appName = m.appName || "系统媒体";
    if (appTagEl.textContent !== appName) appTagEl.textContent = appName;

    const trackKey = streamDetect.active
      ? `${streamDetect.anchorTitle}|${lyricArtist}`
      : `${rawTitle}|${lyricArtist}`;
    const isSameTrack = prevSession === currentSessionId && trackKey === prevTrackKey;

    const nextPlaying = !!(m.hasSession && m.isPlaying);

    if (prevPlaying && !nextPlaying) {
      // 暂停瞬间立刻冻结当前估算位置重打锚点
      basePosSec = getLivePosSec();
      basePosAtMs = nowMs;
    } else if (!prevPlaying && nextPlaying) {
      basePosAtMs = nowMs;
    }
    playbackRate = m.playbackRate > 0 ? m.playbackRate : 1;
    isPlaying = nextPlaying;
    const btnSvg = isPlaying ? PAUSE_SVG : PLAY_SVG;
    if (prevPlaying !== isPlaying) {
      playBtns.forEach(b => { b.innerHTML = btnSvg; });
    }
    if (prevPlaying !== isPlaying) {
      syncVinylState();
      ctx.clockChanged?.();
    }

    const nextCoverUrl = (m.hasSession && m.coverDataUrl) ? m.coverDataUrl : "";
    if (nextCoverUrl !== latestCoverUrl) {
      latestCoverUrl = nextCoverUrl;
      applyArtwork(nextCoverUrl);
    }

    if (!isSeeking) {
      if (!m.hasSession) {
        basePosSec = 0;
        durationSec = 0;
        basePosAtMs = nowMs;
      } else {
        if (incomingDur > 0) durationSec = incomingDur;
        else if (!isSameTrack) durationSec = 0;

        const inSeekGuard = isSameTrack && nowMs < seekGuardUntilMs;
        if (!inSeekGuard) {
          const livePos = getLivePosSec();
          const drift = Math.abs(incomingPos - livePos);
          // 稳态抗抖锚点：同曲同播放态且误差 <= 350ms 时保留本地连续计时锚点，消除轮询微抖
          if (!isSameTrack || prevPlaying !== isPlaying || drift > 0.35) {
            basePosSec = incomingPos;
            basePosAtMs = nowMs;
          }
        }
      }
    }
    const sessions = Array.isArray(m.sessions) ? m.sessions : [];
    const sessionsChanged = JSON.stringify(sessions) !== JSON.stringify(lastSessions);
    lastSessions = sessions;
    if (sessionsChanged) renderListPane();

    if (!streamDetect.active) {
      recordTrackHistory(m);
    }

    currentRawTitle = rawTitle;
    currentLyricArtist = lyricArtist;

    if (streamDetect.active) {
      clearRetryTimer();
      lyricsLoading = false;
      renderLyricsAndProgress(true);
      return;
    }

    if (!isSameTrack) {
      currentTrackKey = trackKey;
      clearRetryTimer();
      clearNextLyricWake();
      retryCount = 0;
      queriedDurationSec = -1;
      seekGuardUntilMs = 0;
      lyricsLines = [];
      lyricsSignature = "";
      lastActiveLyricIdx = -2;
      syncOffsetUi();
      if (m.hasSession && rawTitle !== "未在播放" && rawTitle !== "未命名曲目") {
        requestCurrentLyrics(false);
      } else {
        lyricsLoading = false;
      }
      renderListPane();
    } else if (
      m.hasSession &&
      durationSec > 5 &&
      !lyricsLines.length &&
      (queriedDurationSec <= 5 || Math.abs(durationSec - queriedDurationSec) > 3) &&
      rawTitle !== "未在播放" &&
      rawTitle !== "未命名曲目"
    ) {
      // 晚到/修正时长补查：切歌首帧 SMTC 未报时长或残留上一首旧时长，真实时长到达/变化 >3s 后立即重查
      clearRetryTimer();
      retryCount = 0;
      requestCurrentLyrics(false);
    }

    renderLyricsAndProgress();
  }

  // 1) 唱片中心孔一次性离屏烘焙：消除旋转帧 120Hz CSS mask-image 离屏 RenderPass，零视觉损耗
  let latestCoverUrl = "";
  let lastAppliedArtKey = "";
  let artBakeSeq = 0;
  const bakedVinylCache = new Map();
  // 封面和烘焙图都是长字符串，按最近使用顺序淘汰，限制每张卡片的缓存。
  let artworkChars = 0;
  function cacheArtwork(key, value) {
    const cost = key.length + value.length;
    if (cost > 2 * 1024 * 1024) return;
    while (bakedVinylCache.size >= 5 || artworkChars + cost > 2 * 1024 * 1024) {
      const oldest = bakedVinylCache.keys().next().value;
      artworkChars -= oldest.length + bakedVinylCache.get(oldest).length;
      bakedVinylCache.delete(oldest);
    }
    bakedVinylCache.set(key, value);
    artworkChars += cost;
  }

  function punchVinylCenterHole(ctx2d, size) {
    const cx = size * 0.5;
    const holeR = size * 0.091; // 与 Large 106px / 9.5px 中心孔比例一致
    ctx2d.save();
    ctx2d.globalCompositeOperation = "destination-out";
    const g = ctx2d.createRadialGradient(cx, cx, Math.max(1, holeR - 1.2), cx, cx, holeR + 0.9);
    g.addColorStop(0, "rgba(0,0,0,1)");
    g.addColorStop(0.7, "rgba(0,0,0,1)");
    g.addColorStop(1, "rgba(0,0,0,0)");
    ctx2d.fillStyle = g;
    ctx2d.beginPath();
    ctx2d.arc(cx, cx, holeR + 1.2, 0, Math.PI * 2);
    ctx2d.fill();
    ctx2d.restore();
  }

  function bakeDefaultVinylDataUrl(theme) {
    const size = 220;
    const c = document.createElement("canvas");
    c.width = size;
    c.height = size;
    const gctx = c.getContext("2d");
    if (!gctx) return "";
    const cx = size * 0.5;
    gctx.save();
    gctx.beginPath();
    gctx.arc(cx, cx, cx, 0, Math.PI * 2);
    gctx.clip();

    const isLight = theme === "light";
    if (typeof gctx.createConicGradient === "function") {
      const cg = gctx.createConicGradient((18 * Math.PI) / 180, cx, cx);
      const stops = isLight
        ? [
            [0.0, "#9ca4b4"], [0.072, "#bcc4d2"], [0.122, "rgba(128,216,255,.95)"],
            [0.155, "rgba(255,255,255,.98)"], [0.194, "rgba(255,154,196,.92)"],
            [0.261, "#aeb6c6"], [0.417, "#8b93a4"], [0.561, "#b5bdcc"],
            [0.617, "rgba(168,148,255,.92)"], [0.655, "rgba(255,255,255,.98)"],
            [0.694, "rgba(118,228,212,.92)"], [0.761, "#aeb6c6"], [1.0, "#9ca4b4"]
          ]
        : [
            [0.0, "#2a2d37"], [0.072, "#424756"], [0.122, "rgba(130,226,255,.92)"],
            [0.155, "rgba(255,255,255,.96)"], [0.194, "rgba(255,152,198,.88)"],
            [0.255, "#343846"], [0.411, "#22252f"], [0.561, "#3b4050"],
            [0.617, "rgba(164,142,255,.90)"], [0.655, "rgba(255,255,255,.95)"],
            [0.694, "rgba(116,232,218,.88)"], [0.761, "#343846"], [1.0, "#2a2d37"]
          ];
      for (const [p, col] of stops) cg.addColorStop(p, col);
      gctx.fillStyle = cg;
    } else {
      gctx.fillStyle = isLight ? "#aeb6c6" : "#2e313d";
    }
    gctx.fillRect(0, 0, size, size);

    gctx.strokeStyle = isLight ? "rgba(255,255,255,.20)" : "rgba(255,255,255,.07)";
    gctx.lineWidth = 1;
    for (let r = 28; r < cx - 2; r += 6) {
      gctx.beginPath();
      gctx.arc(cx, cx, r, 0, Math.PI * 2);
      gctx.stroke();
    }
    gctx.restore();
    punchVinylCenterHole(gctx, size);
    const out = c.toDataURL("image/png");
    c.width = 0;
    c.height = 0;
    return out;
  }

  function applyArtwork(coverUrl) {
    const theme = document.body.dataset.theme || "dark";
    const key = `${cfg.vinylMode ? "v" : "s"}|${theme}|${coverUrl || ""}`;
    if (key === lastAppliedArtKey) return;
    lastAppliedArtKey = key;

    if (!cfg.vinylMode) {
      artBakeSeq++;
      if (coverUrl) {
        artEl.style.backgroundImage = `url("${coverUrl}")`;
        artEl.classList.add("has-cover");
        artEl.innerHTML = "";
      } else {
        artEl.style.backgroundImage = "";
        artEl.classList.remove("has-cover");
        artEl.innerHTML = NOTE_SVG;
      }
      return;
    }

    const cacheKey = `${theme}|${coverUrl || "__default__"}`;
    const mySeq = ++artBakeSeq;
    const cached = bakedVinylCache.get(cacheKey);
    if (cached) {
      bakedVinylCache.delete(cacheKey);
      bakedVinylCache.set(cacheKey, cached);
      artEl.style.backgroundImage = `url("${cached}")`;
      artEl.classList.add("has-cover");
      artEl.innerHTML = "";
      return;
    }

    if (!coverUrl) {
      const defUrl = bakeDefaultVinylDataUrl(theme);
      if (defUrl) {
        cacheArtwork(cacheKey, defUrl);
        artEl.style.backgroundImage = `url("${defUrl}")`;
        artEl.classList.add("has-cover");
        artEl.innerHTML = "";
      } else {
        artEl.style.backgroundImage = "";
        artEl.classList.remove("has-cover");
        artEl.innerHTML = NOTE_SVG;
      }
      return;
    }

    // 先显示原图实现 0ms 切换，随后 <3ms 完成中心孔烘焙替换
    artEl.style.backgroundImage = `url("${coverUrl}")`;
    artEl.classList.add("has-cover");
    artEl.innerHTML = "";
    const img = new Image();
    img.onload = () => {
      try {
        if (mySeq !== artBakeSeq || !cfg.vinylMode) return;
        const size = 220;
        const c = document.createElement("canvas");
        c.width = size;
        c.height = size;
        const gctx = c.getContext("2d");
        if (!gctx) return;
        const iw = img.naturalWidth || size;
        const ih = img.naturalHeight || size;
        const sc = Math.max(size / iw, size / ih);
        const dw = iw * sc;
        const dh = ih * sc;
        gctx.save();
        gctx.beginPath();
        gctx.arc(size * 0.5, size * 0.5, size * 0.5, 0, Math.PI * 2);
        gctx.clip();
        gctx.drawImage(img, (size - dw) * 0.5, (size - dh) * 0.5, dw, dh);
        gctx.restore();
        punchVinylCenterHole(gctx, size);
        const dataUrl = c.toDataURL("image/png");
        c.width = 0;
        c.height = 0;
        cacheArtwork(cacheKey, dataUrl);
        if (mySeq === artBakeSeq && cfg.vinylMode) {
          artEl.style.backgroundImage = `url("${dataUrl}")`;
        }
      } finally {
        img.onload = null;
        img.onerror = null;
        img.src = "";
      }
    };
    img.onerror = () => {
      img.onload = null;
      img.onerror = null;
      img.src = "";
    };
    img.src = coverUrl;
  }

  // 2) 黑胶旋转 + 32 柱 HiDPI Canvas 频谱共帧 60Hz 渲染（120Hz+ 高刷屏锁 60fps 省一半 DWM/GPU 合成，休眠 0% 占用）
  const BAND_COUNT = 32;
  const specEnvelopes = new Float32Array(BAND_COUNT);
  const specPhases = new Float32Array(BAND_COUNT);
  const specSpeeds = new Float32Array(BAND_COUNT);
  for (let i = 0; i < BAND_COUNT; i++) {
    const pos = i / (BAND_COUNT - 1);
    const env = 0.44 + 0.56 * Math.max(
      Math.exp(-Math.pow((pos - 0.24) / 0.22, 2)),
      0.92 * Math.exp(-Math.pow((pos - 0.68) / 0.24, 2))
    );
    specEnvelopes[i] = Math.min(1, Math.max(0.50, env * (0.86 + ((i * 7) % 5) * 0.04)));
    specPhases[i] = ((i * 19 + 5) % 29) * 0.41;
    specSpeeds[i] = 5.4 + (i % 4) * 1.15 + ((i * 11) % 7) * 0.22;
  }
  const targetBands = new Float32Array(BAND_COUNT);
  const renderBands = new Float32Array(BAND_COUNT).fill(0.16);
  let disposed = false;
  let animRafId = 0;
  let lastFrameDrawMs = 0;
  let liveAudioUntilMs = 0;
  let syntheticKickUntilMs = 0;
  let liveKickActive = false;
  let specCssW = 0;
  let specCssH = 0;
  let specDpr = 0;
  let specGradTheme = "";
  let specGradNormal = null;
  let specGradKick = null;
  let specCanvasDirty = true;

  // 仅布局变化时重新测量，绘制期间不反复触发同步布局。
  let measureSpectrum = true;
  const spectrumSize = new ResizeObserver(() => {
    measureSpectrum = true;
    specCanvasDirty = true;
    if (!isUiPausedOrHidden()) syncPlaybackLoop();
  });
  if (spectrumEl) spectrumSize.observe(spectrumEl);

  function ensureSpecCanvasReady() {
    if (!specCanvas || !specCtx || !spectrumEl) return false;
    const w = measureSpectrum ? spectrumEl.clientWidth - 4 : specCssW;
    const h = measureSpectrum ? spectrumEl.clientHeight - 2 : specCssH;
    measureSpectrum = false;
    if (w <= 4 || h <= 4) { measureSpectrum = true; return false; }
    const dpr = window.devicePixelRatio || 1;
    const theme = document.body.dataset.theme || "dark";
    if (w !== specCssW || h !== specCssH || dpr !== specDpr) {
      specCssW = w;
      specCssH = h;
      specDpr = dpr;
      specCanvas.width = Math.max(1, Math.round(w * dpr));
      specCanvas.height = Math.max(1, Math.round(h * dpr));
      specGradTheme = "";
      specCanvasDirty = true;
    }
    if (specGradTheme !== theme || !specGradNormal || !specGradKick) {
      specGradTheme = theme;
      const g1 = specCtx.createLinearGradient(0, 0, 0, h);
      const g2 = specCtx.createLinearGradient(0, 0, 0, h);
      if (theme === "light") {
        g1.addColorStop(0, "#ff6b4a");
        g1.addColorStop(0.5, "#f02d6e");
        g1.addColorStop(1, "#7a49ff");
        g2.addColorStop(0, "#ff8266");
        g2.addColorStop(0.5, "#ff4d88");
        g2.addColorStop(1, "#946bff");
      } else {
        g1.addColorStop(0, "#ff7a59");
        g1.addColorStop(0.48, "#ff3d77");
        g1.addColorStop(1, "#8b5cff");
        g2.addColorStop(0, "#ff9375");
        g2.addColorStop(0.48, "#ff5c8e");
        g2.addColorStop(1, "#a47dff");
      }
      specGradNormal = g1;
      specGradKick = g2;
      specCanvasDirty = true;
    }
    return true;
  }

  function drawSpectrumCanvas(kickNow) {
    if (!ensureSpecCanvasReady()) return;
    const w = specCssW;
    const h = specCssH;
    const dpr = specDpr;
    specCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    specCtx.clearRect(0, 0, w, h);

    const gap = 3;
    const barW = Math.max(2, (w - gap * (BAND_COUNT - 1)) / BAND_COUNT);
    const radius = barW * 0.5;
    specCtx.fillStyle = kickNow ? specGradKick : specGradNormal;
    const baseRestAlpha = (document.body.dataset.theme === "light") ? 0.68 : 0.72;

    for (let i = 0; i < BAND_COUNT; i++) {
      const val = Math.max(0.10, Math.min(1, renderBands[i]));
      const barH = Math.max(barW, val * h);
      const x = i * (barW + gap);
      const y = h - barH;
      specCtx.globalAlpha = isPlaying ? (0.36 + val * 0.64) : baseRestAlpha;
      specCtx.beginPath();
      if (typeof specCtx.roundRect === "function") {
        specCtx.roundRect(x, y, barW, barH, radius);
      } else {
        specCtx.rect(x, y, barW, barH);
      }
      specCtx.fill();
    }
    specCtx.globalAlpha = 1;
    specCanvasDirty = false;
  }

  function isSpectrumVisible() {
    const sz = ctx.instance.size || "Medium";
    return sz === "Medium" || sz === "Large";
  }

  let inViewport = false;
  function isUiPausedOrHidden() {
    return disposed || !inViewport || document.hidden || document.body.classList.contains("paused") || el.classList.contains("is-stack-hidden");
  }

  function hasSpectrumSettledAtRest() {
    for (let i = 0; i < BAND_COUNT; i++) {
      if (Math.abs(renderBands[i] - 0.16) > 0.008) return false;
    }
    return true;
  }

  function stopPlaybackLoop() {
    if (animRafId) {
      cancelAnimationFrame(animRafId);
      animRafId = 0;
    }
    lastFrameDrawMs = 0;
  }

  function tickPlaybackAnim(now) {
    animRafId = 0;
    if (isUiPausedOrHidden()) {
      lastFrameDrawMs = 0;
      return;
    }
    const specVis = isSpectrumVisible();
    const needSpec = specVis && (isPlaying || !hasSpectrumSettledAtRest());
    if (!needSpec) {
      if (specVis && specCanvasDirty) drawSpectrumCanvas(false);
      lastFrameDrawMs = 0;
      return;
    }

    // 音频输入约 24 次/秒，频谱插值按约 30 帧绘制，唱片旋转交给 CSS。
    if (lastFrameDrawMs > 0 && now - lastFrameDrawMs < 31) {
      animRafId = requestAnimationFrame(tickPlaybackAnim);
      return;
    }
    const dtSec = lastFrameDrawMs > 0 ? Math.min(0.1, (now - lastFrameDrawMs) / 1000) : (1 / 30);
    lastFrameDrawMs = now;

    if (specVis) {
      const liveMode = isPlaying && now < liveAudioUntilMs;
      const tSec = now * 0.001;
      const lerpK = Math.min(1, dtSec * (liveMode ? 22 : 14));
      let maxDelta = 0;
      for (let i = 0; i < BAND_COUNT; i++) {
        let tgt = 0.16;
        if (isPlaying) {
          if (liveMode) {
            tgt = 0.10 + targetBands[i] * 0.90;
          } else {
            const wave = 0.5 + 0.5 * Math.sin(tSec * specSpeeds[i] + specPhases[i]);
            tgt = (0.18 + 0.78 * wave * wave) * specEnvelopes[i];
          }
        }
        const prev = renderBands[i];
        const next = prev + (tgt - prev) * lerpK;
        const d = Math.abs(next - prev);
        if (d > maxDelta) maxDelta = d;
        renderBands[i] = next;
      }
      const kickNow = isPlaying && (liveMode ? liveKickActive : now < syntheticKickUntilMs);
      if (maxDelta > 0.0025 || specCanvasDirty) {
        drawSpectrumCanvas(kickNow);
      }
    }

    animRafId = requestAnimationFrame(tickPlaybackAnim);
  }

  function syncPlaybackLoop() {
    const hidden = isUiPausedOrHidden();
    el.classList.toggle("mu-spinning", !!cfg.vinylMode && isPlaying && !hidden);
    if (hidden) {
      stopPlaybackLoop();
      return;
    }
    const specVis = isSpectrumVisible();
    const shouldRun = specVis && (isPlaying || !hasSpectrumSettledAtRest());
    if (shouldRun) {
      if (!animRafId) {
        lastFrameDrawMs = 0;
        animRafId = requestAnimationFrame(tickPlaybackAnim);
      }
    } else {
      stopPlaybackLoop();
      if (specVis && specCanvasDirty) drawSpectrumCanvas(false);
    }
  }

  function clearLiveSpectrum() {
    liveAudioUntilMs = 0;
    liveKickActive = false;
    targetBands.fill(0);
    syncPlaybackLoop();
  }

  function onAudioSpectrum(bands) {
    if (!specCanvas || !Array.isArray(bands) || !bands.length) return;
    if (isUiPausedOrHidden() || !isPlaying) return;
    liveAudioUntilMs = performance.now() + 1100;
    for (let i = 0; i < BAND_COUNT; i++) {
      targetBands[i] = Math.max(0, Math.min(100, Number(bands[i]) || 0)) / 100;
    }
    const lowAvg = ((Number(bands[0]) || 0) + (Number(bands[1]) || 0) + (Number(bands[2]) || 0)) / 3;
    liveKickActive = lowAvg > 66;
    if (!animRafId) syncPlaybackLoop();
  }

  // 监听面板暂停态、主题切换与堆叠显隐，实现 0ms 休眠与唤醒
  const stateObs = new MutationObserver(() => {
    applyArtwork(latestCoverUrl);
    specCanvasDirty = true;
    syncPlaybackLoop();
  });
  stateObs.observe(document.body, { attributes: true, attributeFilter: ["data-theme"] });

  compactLegacyConfig();
  syncTabs();
  syncVinylState();
  syncVolumeFromSwitches(ctx.getSwitches?.());
  el.prepend(root);
  if (isSpectrumVisible()) {
    requestAnimationFrame(() => drawSpectrumCanvas(false));
  }

  updateFromMedia(ctx.getTelemetry()?.media);

  return {
    onConfigUpdated(config) {
      if (cfg.vinylMode !== (config.vinylMode !== false)) {
        cfg.vinylMode = config.vinylMode !== false;
        syncVinylState();
      }
      if (cfg.globalOffsetSec !== (config.globalOffsetSec ?? 0)) {
        cfg.globalOffsetSec = config.globalOffsetSec ?? 0;
        renderLyricsAndProgress(true);
      }
      cfg.notifyLyrics = config.notifyLyrics === true;
      cfg.hideLyricsOnPause = config.hideLyricsOnPause !== false;
      cfg.hideDesktopLyrics = config.hideDesktopLyrics === true;
      cfg.hideSidebarLyrics = config.hideSidebarLyrics === true;
    },
    updateTelemetry(t) {
      updateFromMedia(t?.media);
      if (!isPlaying) {
        clearLiveSpectrum();
      }
      syncVolumeFromSwitches(t?.switches || ctx.getSwitches?.());
    },
    onAudioSpectrum,
    onVisibilityChanged(visible) {
      inViewport = visible;
      if (visible) measureSpectrum = specCanvasDirty = true;
      syncPlaybackLoop();
      scheduleNextLyricWake();
    },
    onSwitchesUpdated(sw) {
      syncVolumeFromSwitches(sw);
    },
    clockRate: () => (volOpen || offOpen || (isPlaying && ctx.instance.size !== "Slim")) ? "second" : null,
    tickClock() {
      if (volOpen && !volDragging && !volBox.matches(":hover")) setVolOpen(false);
      if (offOpen && !offDragging && !offBox.matches(":hover")) setOffOpen(false);
      if (isPlaying && !isSeeking && (ctx.instance.size === "Small" || ctx.instance.size === "Medium" || ctx.instance.size === "Large")) {
        renderLyricsAndProgress();
      }
    },
    onLyricsResult(msg) {
      if (!msg || streamDetect.active) return;
      if (`${msg.title}|${msg.artist}` === currentTrackKey || msg.title === currentRawTitle) {
        lyricsLoading = false;
        lyricsLines = Array.isArray(msg.lines) ? msg.lines : [];
        if (typeof msg.sourceDurationSec === "number" && msg.sourceDurationSec > 5 && durationSec <= 1) {
          durationSec = msg.sourceDurationSec;
        }
        lyricsSignature = "";
        lastActiveLyricIdx = -2;
        syncOffsetUi();
        renderLyricsAndProgress(true);

        // 瞬态失败退避重试（2.5s / 7s / 16s，最多 3 次）
        if (!lyricsLines.length && hasActiveSession && retryCount < 3) {
          const delays = [2500, 7000, 16000];
          const wait = delays[retryCount] || 16000;
          retryCount++;
          const expectedKey = currentTrackKey;
          clearRetryTimer();
          retryTimer = setTimeout(() => {
            retryTimer = null;
            if (currentTrackKey === expectedKey && !lyricsLines.length && !streamDetect.active && hasActiveSession) {
              requestCurrentLyrics(false);
            }
          }, wait);
        }
      }
    },
    onResize() {
      ctx.clockChanged?.();
      lastActiveLyricIdx = -2;
      specCanvasDirty = true;
      renderLyricsAndProgress(true);
      renderListPane();
      syncPlaybackLoop();
      requestAnimationFrame(() => {
        specCanvasDirty = true;
        if (isSpectrumVisible()) drawSpectrumCanvas(false);
        syncPlaybackLoop();
      });
    },
    unmount() {
      disposed = true;
      spectrumSize.disconnect();
      artBakeSeq++;
      bakedVinylCache.clear();
      artworkChars = 0;
      if (volCommitTimer) clearTimeout(volCommitTimer);
      if (beatKickTimer) clearTimeout(beatKickTimer);
      stopPlaybackLoop();
      stateObs.disconnect();
      clearRetryTimer();
      clearNextLyricWake();
      cancelVolHide();
      cancelOffHide();
      document.removeEventListener("pointerdown", onDocPointerDown);
      window.removeEventListener("blur", onWinBlur);
      root.remove();
    }
  };
}
