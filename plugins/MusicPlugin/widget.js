export function mount(el, ctx) {
  el.classList.add("w-music");
  const content = document.createElement("div");
  content.style.cssText = "display:flex;flex-direction:column;gap:10px;height:100%;";
  content.innerHTML = `
    <div class="mu-row">
      <div class="mu-art">
        <svg viewBox="0 0 24 24" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round"><path d="M9 18V6.5l9-2v11"/><circle cx="6.6" cy="18" r="2.6"/><circle cx="15.6" cy="15.5" r="2.6"/></svg>
      </div>
      <div class="mu-meta">
        <div class="mu-song">Midnight City Lights</div>
        <div class="mu-artist">Aurora Lane</div>
      </div>
      <div class="mu-wave paused">
        <i style="height:100%;animation-delay:0s"></i>
        <i style="height:70%;animation-delay:.15s"></i>
        <i style="height:90%;animation-delay:.3s"></i>
        <i style="height:50%;animation-delay:.45s"></i>
      </div>
    </div>
    <div class="mu-progress"><i></i></div>
    <div class="mu-ctrl">
      <button type="button" class="mu-btn prev" title="上一首"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h2v14H6zM20 5v14l-10-7z"/></svg></button>
      <button type="button" class="mu-btn play" title="播放 / 暂停"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5l11 7-11 7z"/></svg></button>
      <button type="button" class="mu-btn next" title="下一首"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M16 5h2v14h-2zM4 5l10 7-10 7z"/></svg></button>
      <div class="mu-time">1:42 / 3:58</div>
    </div>`;
  el.prepend(content);

  const songEl = content.querySelector(".mu-song");
  const artistEl = content.querySelector(".mu-artist");
  const waveEl = content.querySelector(".mu-wave");
  const barEl = content.querySelector(".mu-progress i");
  const timeEl = content.querySelector(".mu-time");
  const playBtn = content.querySelector(".mu-btn.play");

  content.querySelector(".prev").addEventListener("click", e => { e.stopPropagation(); ctx.mediaControl("prev"); });
  content.querySelector(".next").addEventListener("click", e => { e.stopPropagation(); ctx.mediaControl("next"); });
  playBtn.addEventListener("click", e => { e.stopPropagation(); ctx.mediaControl("playPause"); });

  const PLAY_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5l11 7-11 7z"/></svg>';
  const PAUSE_SVG = '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 5h4v14H6zM14 5h4v14h-4z"/></svg>';

  return {
    updateTelemetry(t) {
      const m = t.media;
      if (!m) return;
      songEl.textContent = m.title || "未在播放";
      artistEl.textContent = m.artist || "系统媒体";
      waveEl.classList.toggle("paused", !m.isPlaying);
      playBtn.innerHTML = m.isPlaying ? PAUSE_SVG : PLAY_SVG;
      barEl.style.width = `${Math.round((m.progressRatio || 0) * 100)}%`;
      timeEl.textContent = `${m.positionText || "0:00"} / ${m.durationText || "0:00"}`;
    },
    unmount() {
      content.remove();
    }
  };
}
