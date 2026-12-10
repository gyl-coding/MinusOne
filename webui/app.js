import {
  mountClockWidget,
  mountSysMonWidget,
  mountCalendarWidget,
  mountBatteryWidget,
  mountFocusWidget,
  mountNotesWidget
} from "./builtins.js";

const UNIT = 148;
const GAP = 16;
const HALF_ROW = (UNIT - GAP) / 2; // 66px -> 2 Slim capsules = 1 Small (148px)
const PAD = 22;
const ACT_H = 40;
const ACT_GAP = 14;
const MIN_COLS = 2;
const FREE_MAX_COLS = 3;
const HARD_MAX_COLS = 64;

const SIZE_SPANS = {
  Slim:   [1, 1],
  Small:  [1, 2],
  Medium: [2, 2],
  Large:  [2, 4]
};
const SIZE_LABELS = { Slim: "细", Small: "小", Medium: "中", Large: "大" };

// 内置组件按真实开发完成时间先后顺序排列（先开发的排最上）
const BUILTIN_DEFS = [
  { typeId: "clock",    name: "时钟",     desc: "实时数字时钟与日期星期", defaultSize: "Small",  createdUnixMs: 1765097139000 },
  { typeId: "weather",  name: "天气",     desc: "简洁渐变天气卡片与温差", defaultSize: "Medium", createdUnixMs: 1765097139001 },
  { typeId: "sysmon",   name: "系统占用", desc: "零驱动 CPU、内存环形表与实时网速", defaultSize: "Medium", createdUnixMs: 1765097191000 },
  { typeId: "calendar", name: "日历",     desc: "当月迷你日历与今日高亮", defaultSize: "Small",  createdUnixMs: 1765097191001 },
  { typeId: "battery",  name: "电量",     desc: "电池余量环与预计续航时间", defaultSize: "Small",  createdUnixMs: 1765097191002 },
  { typeId: "focus",    name: "专注计时", desc: "交互式番茄钟（左键开始/暂停，右键重置）", defaultSize: "Small",  createdUnixMs: 1765097191003 },
  { typeId: "notes",    name: "随手记",   desc: "桌面便签，自动保存到本地", defaultSize: "Medium", createdUnixMs: 1765097191004 }
];

const state = {
  settings: {
    columns: 3,
    theme: "System",
    desktopAlwaysVisible: true,
    rightEdgeFloatEnabled: true,
    transparentBackground: true,
    autoHideOnMouseLeave: true,
    gameModeEnabled: true,
    widgetTransparent: false,
    widgetTransparency: 0,
    weatherLocationId: "101020100",
    weatherCityName: "上海",
    weatherParentCity: "上海",
    updateCheckIntervalHours: 1,
    notificationsEnabled: true,
    notificationPosition: "TopRight",
    notificationDurationSeconds: 5,
    notificationShowDetails: true,
    widgets: []
  },
  pluginConfigs: {},
  widgetConfigs: {},
  switches: {
    isMuted: false,
    keepAwake: false,
    bluetoothOn: true,
    bluetoothAvailable: true,
    wifiOn: true,
    wifiAvailable: true,
    systemDarkMode: true,
    hibernateAvailable: true,
    lastActionMessage: ""
  },
  bluetoothBatteries: [],
  clipboardItems: [],
  fileDrop: null,
  photoFiles: [],
  weather: null,
  update: {
    isSupported: true,
    currentVersion: "0.2.0",
    status: "idle",
    hasUpdate: false,
    latestVersion: null,
    sourceRepo: null,
    progressPercent: 0,
    downloadedBytes: 0,
    totalBytes: 0,
    message: "当前已是最新版本"
  },
  effectiveTheme: "dark",
  maxScreenColumns: 0,
  startupEnabled: false,
  license: { isPro: false, planName: "免费版" },
  licenseMessage: null,
  plugins: [],
  photos: [],
  editing: false,
  settingsOpen: false,
  licenseOpen: false,
  visible: true,
  telemetry: {
    metrics: { cpu: 12, ram: 48, downBps: 0, upBps: 0, battery: 100, isCharging: true, hasBattery: false, batteryRemainingSec: -1 },
    media: { hasSession: false, title: "Midnight City Lights", artist: "Aurora Lane", isPlaying: false, progressRatio: 0.42, positionText: "1:42", durationText: "3:58" },
    wifiConnected: true
  },
  cpuHistory: [18, 26, 22, 34, 28, 30, 24, 32]
};

// Mounted widget controllers: instanceId -> { el, instance, typeId, updateTelemetry?, tickClock?, unmount? }
const mounted = new Map();
// Cached ES modules for lazy-loaded web plugins: pluginId -> module
const loadedPluginModules = new Map();
// Pending cache read promises: reqId -> resolve(content)
const pendingCacheResolvers = new Map();
function requestScopedCache(isPlugin, scopeId, key) {
  return new Promise(resolve => {
    const reqId = `c_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    pendingCacheResolvers.set(reqId, resolve);
    postHost({ type: "readScopedCache", reqId, isPlugin: !!isPlugin, scopeId, key });
    setTimeout(() => {
      if (pendingCacheResolvers.has(reqId)) {
        pendingCacheResolvers.delete(reqId);
        resolve(null);
      }
    }, 3000);
  });
}
// Active layout placements for drag squeeze-away
let lastPlacements = [];

const panel        = document.getElementById("panel");
const panelBody    = document.getElementById("panelBody");
const gridWrap     = document.getElementById("gridWrap");
const boardActions = document.getElementById("boardActions");
const wlibGrid     = document.getElementById("wlibGrid");
const resizeGrip   = document.getElementById("resizeGrip");
const resizeTip    = document.getElementById("resizeTip");
const sheet        = document.getElementById("sheet");
const licenseSheet = document.getElementById("licenseSheet");

const panelWidth = cols => cols * UNIT + (cols - 1) * GAP + PAD * 2;
const postHost = msg => {
  if (window.__TAURI_INTERNALS__?.invoke) {
    window.__TAURI_INTERNALS__.invoke("host_message", { msg }).catch(() => {});
  } else {
    window.chrome?.webview?.postMessage(msg);
  }
};

/* 把 WebUI 侧异常回传宿主写日志。做去重 + 上限，避免同一错误每帧刷屏把日志撑爆。 */
const reportedErrors = new Map();
let errorReportCount = 0;
function reportClientError(source, message, stack) {
  const key = `${source}|${message}`;
  const now = Date.now();
  if (now - (reportedErrors.get(key) || 0) < 5000 || errorReportCount >= 50) return;

  reportedErrors.set(key, now);
  errorReportCount++;

  try {
    postHost({ type: "clientError", source: String(source || "webui"), message: String(message || ""), stack: String(stack || "") });
  } catch { /* 上报失败不影响页面 */ }
}

window.addEventListener("error", e => {
  reportClientError(`${e.filename || "webui"}:${e.lineno || 0}`, e.message, e.error?.stack);
});

window.addEventListener("unhandledrejection", e => {
  const reason = e.reason;
  reportClientError("unhandledrejection", reason?.message || String(reason), reason?.stack);
});

const pad2 = n => String(n).padStart(2, "0");
const WD = ["星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"];

let slideAnimSeq = 0;
let slideOutTimer = null;
let slideInCleanupTimer = null;
let wallpaperCache = null;

function clearSlideTimers() {
  if (slideOutTimer) { clearTimeout(slideOutTimer); slideOutTimer = null; }
  if (slideInCleanupTimer) { clearTimeout(slideInCleanupTimer); slideInCleanupTimer = null; }
}

function runSlideIn() {
  const seq = ++slideAnimSeq;
  clearSlideTimers();
  state.visible = true;
  document.body.classList.remove("paused");

  if (!panel.classList.contains("slide-hidden")) {
    panel.classList.remove("slide-anim");
    return;
  }

  // HWND 移回屏幕内后立即在下一帧启动 GPU 平滑滑入动画（透明 slide-hidden 首帧已在屏幕外预提交）
  requestAnimationFrame(() => {
    if (seq !== slideAnimSeq) return;
    panel.classList.add("slide-anim");
    panel.classList.remove("slide-hidden");
    slideInCleanupTimer = setTimeout(() => {
      if (seq === slideAnimSeq && state.visible) {
        panel.classList.remove("slide-anim");
      }
    }, 340);
  });
}

function runSlideOut() {
  const seq = ++slideAnimSeq;
  clearSlideTimers();
  state.visible = false;
  setEditing(false);
  setSettingsOpen(false);
  setLicenseOpen(false);

  const finish = () => {
    if (seq !== slideAnimSeq || state.visible) return;
    clearSlideTimers();
    panel.classList.remove("slide-anim");
    document.body.classList.add("paused");
    postHost({ type: "slideOutDone" });
  };

  panel.classList.add("slide-anim");
  void panel.offsetWidth;
  panel.classList.add("slide-hidden");

  const onEnd = e => {
    if (e.target === panel && e.propertyName === "transform") {
      panel.removeEventListener("transitionend", onEnd);
      finish();
    }
  };
  panel.addEventListener("transitionend", onEnd);
  slideOutTimer = setTimeout(() => {
    panel.removeEventListener("transitionend", onEnd);
    finish();
  }, 240);
}

/* ============================================================
   Host Bridge
   ============================================================ */
function handleHostMessage(msg) {
  if (!msg || !msg.type) return;

  switch (msg.type) {
    case "init": {
      state.settings = Object.assign(state.settings, msg.settings || {});
      state.effectiveTheme = msg.effectiveTheme || "dark";
      state.license = msg.license || state.license;
      if (typeof msg.maxScreenColumns === "number" && msg.maxScreenColumns >= MIN_COLS) {
        state.maxScreenColumns = msg.maxScreenColumns;
      }
      state.startupEnabled = !!msg.startupEnabled;
      state.plugins = msg.plugins || [];
      state.pluginConfigs = Object.assign({}, msg.pluginConfigs || {});
      state.widgetConfigs = Object.assign({}, msg.widgetConfigs || {});
      if (msg.switches) state.switches = Object.assign({}, state.switches, msg.switches);
      state.switches.notificationsEnabled = state.settings.notificationsEnabled !== false;
      if (Array.isArray(msg.bluetoothBatteries)) state.bluetoothBatteries = msg.bluetoothBatteries;
      if (Array.isArray(msg.clipboardItems)) state.clipboardItems = msg.clipboardItems;
      if (msg.fileDrop) state.fileDrop = msg.fileDrop;
      state.photos = msg.photos || [];
      state.photoFiles = Array.isArray(msg.photoFiles) ? msg.photoFiles : [];
      if (msg.weather) state.weather = msg.weather;
      if (msg.update) state.update = Object.assign({}, state.update, msg.update);
      document.body.dataset.overApp = msg.overApp ? "1" : "0";
      document.body.dataset.desktopResting = msg.desktopResting ? "1" : "0";
      if (msg.startHidden) {
        state.visible = false;
        panel.classList.add("slide-hidden");
      }
      syncAppearanceAndControls();
      const wallReady = Promise.race([
        applyWallpaper(msg.wallpaper),
        new Promise(r => setTimeout(r, 600))
      ]);
      Promise.all([rebuildAllWidgets(), wallReady]).then(() => {
        requestAnimationFrame(() => requestAnimationFrame(() => {
          document.body.classList.add("ui-ready");
          postHost({ type: "firstPaint" });
        }));
      });
      break;
    }

    case "wallpaper":
      applyWallpaper(msg.wallpaper);
      break;

    case "overApp":
      document.body.dataset.overApp = msg.overApp ? "1" : "0";
      break;

    case "desktopResting":
      document.body.dataset.desktopResting = msg.resting ? "1" : "0";
      break;

    case "prepareElevateSlideIn": {
      const seq = ++slideAnimSeq;
      const elevateSeq = msg.seq;
      clearSlideTimers();

      // 冻结一切过渡动画，瞬时重置为右侧屏外纯透明隐藏态，杜绝旧桌面态材质渐变或残留弹层闪现
      document.body.classList.add("elevating-prep");
      if (state.editing) setEditing(false);
      if (state.settingsOpen) setSettingsOpen(false);
      if (state.licenseOpen) setLicenseOpen(false);
      if (typeof msg.overApp === "boolean") {
        document.body.dataset.overApp = msg.overApp ? "1" : "0";
      }
      document.body.dataset.desktopResting = "0";
      document.body.classList.remove("paused");
      panel.classList.remove("slide-anim");
      panel.classList.add("slide-hidden");
      void panel.offsetWidth;
      document.body.classList.remove("elevating-prep");
      void panel.offsetWidth;

      // 此时 HWND 已通过 6×6 透明圆角区置顶以触发 Chromium NativeWindowOcclusionTrackerWin 解除遮挡；
      // 必须等真正退出遮挡并从首个真实渲染帧（firstFrameTime）起连续跑满 >= 3 个 rAF 且 >= 24ms（兼容 120~240Hz 高刷屏），
      // 确保 Blink -> Viz GPU SwapBuffers -> DirectComposition Commit 已彻底将旧桌面常驻帧替换为纯透明帧。
      let pumping = false;
      let visHandler = null;
      const cleanupVis = () => {
        if (visHandler) {
          document.removeEventListener("visibilitychange", visHandler);
          visHandler = null;
        }
      };
      const startFramePump = () => {
        if (pumping || seq !== slideAnimSeq) return;
        pumping = true;
        cleanupVis();
        let firstFrameTime = 0;
        let frames = 0;
        const step = now => {
          if (seq !== slideAnimSeq) return;
          if (frames === 0) {
            firstFrameTime = now;
          }
          frames++;
          if (frames >= 3 && now - firstFrameTime >= 24) {
            postHost({ type: "readyToElevate", seq: elevateSeq });
          } else {
            requestAnimationFrame(step);
          }
        };
        requestAnimationFrame(step);
      };

      if (document.hidden) {
        visHandler = () => {
          if (seq !== slideAnimSeq) {
            cleanupVis();
            return;
          }
          if (!document.hidden) {
            startFramePump();
          }
        };
        document.addEventListener("visibilitychange", visHandler);
        requestAnimationFrame(() => {
          if (seq === slideAnimSeq && !pumping) {
            startFramePump();
          }
        });
      } else {
        startFramePump();
      }
      break;
    }

    case "restoreDesktop":
      ++slideAnimSeq;
      clearSlideTimers();
      state.visible = true;
      document.body.classList.remove("paused");
      document.body.dataset.desktopResting = "1";
      panel.classList.remove("slide-anim", "slide-hidden");
      break;

    case "slideIn":
      runSlideIn();
      break;

    case "slideOut":
      runSlideOut();
      break;

    case "telemetry":
      if (msg.metrics) {
        state.telemetry.metrics = msg.metrics;
        if (state.cpuHistory.length >= 16) state.cpuHistory.shift();
        state.cpuHistory.push(Math.max(8, Math.min(100, msg.metrics.cpu || 8)));
      }
      if (msg.media) state.telemetry.media = msg.media;
      if (msg.switches) state.switches = Object.assign({}, state.switches, msg.switches);
      if (Array.isArray(msg.bluetoothBatteries)) state.bluetoothBatteries = msg.bluetoothBatteries;
      if (typeof msg.wifiConnected === "boolean") state.telemetry.wifiConnected = msg.wifiConnected;
      mounted.forEach(ctrl => ctrl.updateTelemetry?.(state.telemetry, state.cpuHistory));
      break;

    case "themeChanged":
      state.effectiveTheme = msg.effectiveTheme || "dark";
      if (msg.selectedMode) state.settings.theme = msg.selectedMode;
      syncAppearanceAndControls();
      break;

    case "visibility":
      state.visible = !!msg.visible;
      document.body.classList.toggle("paused", !state.visible);
      if (!state.visible) {
        setEditing(false);
        setSettingsOpen(false);
      }
      break;

    case "toggleEdit":
      setEditing(!state.editing);
      break;

    case "openSettings":
      setSettingsOpen(true);
      break;

    case "closeSettings":
      if (state.settingsOpen) setSettingsOpen(false);
      if (state.licenseOpen) setLicenseOpen(false);
      break;

    case "startupState":
      state.startupEnabled = !!msg.enabled;
      syncAppearanceAndControls();
      break;

    case "pluginsUpdated":
      state.plugins = msg.plugins || [];
      renderLibrary();
      break;

    case "licenseResult":
      state.license = msg.status || state.license;
      state.licenseMessage = { text: msg.message || "", ok: !!msg.ok };
      if (msg.ok) document.querySelectorAll(".lic-input").forEach(i => { i.value = ""; });
      syncAppearanceAndControls();
      break;

    case "weatherUpdated":
      if (msg.weather) {
        state.weather = msg.weather;
        mounted.forEach(ctrl => ctrl.updateWeather?.(state.weather));
      }
      break;

    case "weatherCities":
      mounted.forEach(ctrl => ctrl.onCityResults?.(msg.query || "", msg.cities || []));
      break;

    case "screenMetrics":
      if (typeof msg.maxScreenColumns === "number" && msg.maxScreenColumns >= MIN_COLS) {
        state.maxScreenColumns = msg.maxScreenColumns;
        syncAppearanceAndControls();
      }
      break;

    case "updateState":
      if (msg.update) {
        state.update = Object.assign({}, state.update, msg.update);
        syncUpdateControls();
      }
      break;

    case "bluetoothBatteriesUpdated":
      if (Array.isArray(msg.devices)) {
        state.bluetoothBatteries = msg.devices;
        mounted.forEach(ctrl => ctrl.updateBluetooth?.(state.bluetoothBatteries));
      }
      break;

    case "systemSwitchesUpdated":
      if (msg.switches) state.switches = Object.assign({}, state.switches, msg.switches);
      if (typeof msg.notificationsEnabled === "boolean") {
        state.settings.notificationsEnabled = msg.notificationsEnabled;
        state.switches.notificationsEnabled = msg.notificationsEnabled;
        syncAppearanceAndControls();
      }
      mounted.forEach(ctrl => ctrl.onSwitchesUpdated?.(state.switches, msg));
      break;

    case "lyricsResult":
      mounted.forEach(ctrl => ctrl.onLyricsResult?.(msg));
      break;

    case "quickLinkPicked":
      if (msg.item) mounted.forEach(ctrl => ctrl.onQuickLinkPicked?.(msg.item));
      break;

    case "photoFilesPicked":
      state.photoFiles = Array.isArray(msg.files) ? msg.files : [];
      if (Array.isArray(msg.photos)) state.photos = msg.photos;
      mounted.forEach(ctrl => ctrl.onPhotoFilesPicked?.(state.photoFiles, state.photos));
      break;

    case "clipboardUpdated":
      if (Array.isArray(msg.items)) {
        state.clipboardItems = msg.items;
        mounted.forEach(ctrl => ctrl.onClipboardUpdated?.(state.clipboardItems));
      }
      break;

    case "fileDropUpdated":
      if (msg.fileDrop) {
        state.fileDrop = msg.fileDrop;
        mounted.forEach(ctrl => ctrl.onFileDropUpdated?.(state.fileDrop));
      }
      break;

    case "calendarIcsResult":
      mounted.forEach(ctrl => ctrl.onCalendarIcsResult?.(msg));
      break;

    case "pluginConfigUpdated":
      if (msg.pluginId && msg.config) {
        state.pluginConfigs[msg.pluginId] = msg.config;
        mounted.forEach(ctrl => {
          if (ctrl.typeId === msg.pluginId) ctrl.onConfigUpdated?.(msg.config);
        });
      }
      break;

    case "focusDeadlineFired":
      mounted.forEach(ctrl => ctrl.onFocusDeadlineFired?.());
      break;

    case "scopedCacheResult":
      if (msg.reqId && pendingCacheResolvers.has(msg.reqId)) {
        const resolve = pendingCacheResolvers.get(msg.reqId);
        pendingCacheResolvers.delete(msg.reqId);
        resolve(msg.content ?? null);
      }
      break;
  }
}

window.__M1_DISPATCH__ = handleHostMessage;
window.chrome?.webview?.addEventListener("message", ev => handleHostMessage(ev.data));

// Mouse enter/leave forwarding for host right-edge keep-open & auto-hide
document.addEventListener("mouseenter", () => postHost({ type: "mouseEnter" }));
document.addEventListener("mouseleave", () => postHost({ type: "mouseLeave" }));

// 滚动时同步卡片内嵌壁纸模糊层的纵向采样偏移，卡片圆角背景随卡片滚动且壁纸对齐真实桌面位置
panelBody?.addEventListener("scroll", () => {
  panelBody.style.setProperty("--scroll-y", `${panelBody.scrollTop}px`);
}, { passive: true });

/* ============================================================
   Layout Engine (Half-row occupancy grid: 2 Slim = 1 Small)
   ============================================================ */
function getScreenMaxCols() {
  if (state.maxScreenColumns >= MIN_COLS) return state.maxScreenColumns;
  const screenW = Math.max(window.screen?.availWidth || 1920, window.innerWidth || 0);
  const usable = Math.max(0, screenW - 24 - PAD * 2 + GAP);
  return Math.max(MIN_COLS, Math.min(HARD_MAX_COLS, Math.floor(usable / (UNIT + GAP))));
}

function getMaxAllowedCols() {
  const screenMax = getScreenMaxCols();
  return state.license?.isPro ? screenMax : Math.min(FREE_MAX_COLS, screenMax);
}

function computeLayout(widgets, cols) {
  cols = Math.max(MIN_COLS, Math.min(getMaxAllowedCols(), cols));
  const ordered = [...widgets].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const occ = new Set();
  const placements = [];
  let maxHalfRow = 0;

  const isFree = (col, hr, cw, hrSpan) => {
    for (let r = hr; r < hr + hrSpan; r++)
      for (let c = col; c < col + cw; c++)
        if (occ.has(`${c},${r}`)) return false;
    return true;
  };

  for (const w of ordered) {
    const [rawCw, hrSpan] = SIZE_SPANS[w.size] || SIZE_SPANS.Small;
    const cw = Math.min(rawCw, cols);
    let col = 0, hr = 0, found = false;
    for (let r = 0; r < 400 && !found; r++) {
      for (let c = 0; c <= cols - cw; c++) {
        if (isFree(c, r, cw, hrSpan)) { col = c; hr = r; found = true; break; }
      }
    }
    for (let r = hr; r < hr + hrSpan; r++)
      for (let c = col; c < col + cw; c++)
        occ.add(`${c},${r}`);

    const left = col * (UNIT + GAP);
    const top = hr * (HALF_ROW + GAP);
    const width = cw * UNIT + (cw - 1) * GAP;
    const height = hrSpan * HALF_ROW + (hrSpan - 1) * GAP;
    placements.push({ inst: w, col, hr, cw, hrSpan, left, top, width, height });
    maxHalfRow = Math.max(maxHalfRow, hr + hrSpan);
  }

  const contentH = maxHalfRow === 0 ? UNIT : maxHalfRow * HALF_ROW + (maxHalfRow - 1) * GAP;
  return { placements, contentH, maxHalfRow };
}

function layout(skipInstanceId = null) {
  const cols = state.settings.columns;
  const { placements, contentH, maxHalfRow } = computeLayout(state.settings.widgets, cols);
  lastPlacements = placements;

  for (const p of placements) {
    const ctrl = mounted.get(p.inst.id);
    if (!ctrl) continue;
    const el = ctrl.el;
    el.dataset.size = p.inst.size;
    el.classList.toggle("bottom-row", p.hr + p.hrSpan === maxHalfRow);
    if (p.inst.id === skipInstanceId) continue;
    el.style.left = `${p.left}px`;
    el.style.top = `${p.top}px`;
    el.style.width = `${p.width}px`;
    el.style.height = `${p.height}px`;
    el.style.setProperty("--wx", `${PAD + p.left}px`);
    el.style.setProperty("--wy", `${PAD + p.top}px`);
  }

  boardActions.style.top = `${contentH + ACT_GAP}px`;
  gridWrap.style.height = `${contentH + ACT_GAP + ACT_H}px`;
}

/* ============================================================
   Card Shell + Edit Hover Size Pill ([细][小][中][大] | [×])
   ============================================================ */
function buildEditTools(inst) {
  const bar = document.createElement("div");
  bar.className = "w-tools";

  for (const sz of ["Slim", "Small", "Medium", "Large"]) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "sz" + (inst.size === sz ? " on" : "");
    btn.dataset.sz = sz;
    btn.title = SIZE_LABELS[sz];
    btn.innerHTML = "<b></b>";
    btn.addEventListener("click", e => {
      e.stopPropagation();
      if (inst.size === sz) return;
      inst.size = sz;
      bar.querySelectorAll(".sz").forEach(b => b.classList.toggle("on", b.dataset.sz === sz));
      layout();
      mounted.get(inst.id)?.onResize?.(sz);
      persistWidgets();
    });
    bar.appendChild(btn);
  }

  const sep = document.createElement("div");
  sep.className = "w-sep";
  bar.appendChild(sep);

  const rm = document.createElement("button");
  rm.type = "button";
  rm.className = "w-rm";
  rm.title = "移除组件";
  rm.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  rm.addEventListener("click", e => {
    e.stopPropagation();
    removeWidgetInstance(inst.id);
  });
  bar.appendChild(rm);

  return bar;
}

/* ============================================================
   Drag-and-Drop Squeeze-Away Reordering (Edit Mode)
   ============================================================ */
let dragState = null;

function attachCardDrag(el, inst) {
  el.addEventListener("pointerdown", e => {
    if (!state.editing) return;
    if (e.target.closest(".w-tools")) return;
    if (e.button !== 0) return;

    dragState = {
      el,
      inst,
      startX: e.clientX,
      startY: e.clientY,
      startLeft: parseFloat(el.style.left) || 0,
      startTop: parseFloat(el.style.top) || 0,
      active: false,
      pointerId: e.pointerId
    };
    try { el.setPointerCapture(e.pointerId); } catch {}
    e.preventDefault();
  });
}

window.addEventListener("pointermove", e => {
  if (!dragState) return;
  const dx = e.clientX - dragState.startX;
  const dy = e.clientY - dragState.startY;
  if (!dragState.active) {
    if (Math.abs(dx) < 5 && Math.abs(dy) < 5) return;
    dragState.active = true;
    dragState.el.classList.add("dragging-card");
  }

  const newLeft = dragState.startLeft + dx;
  const newTop = dragState.startTop + dy;
  dragState.el.style.left = `${newLeft}px`;
  dragState.el.style.top = `${newTop}px`;
  dragState.el.style.setProperty("--wx", `${PAD + newLeft}px`);
  dragState.el.style.setProperty("--wy", `${PAD + newTop}px`);

  const cx = newLeft + dragState.el.offsetWidth / 2;
  const cy = newTop + dragState.el.offsetHeight / 2;

  let nearest = null;
  let bestDist = Infinity;
  for (const p of lastPlacements) {
    const px = p.left + p.width / 2;
    const py = p.top + p.height / 2;
    const d = (cx - px) ** 2 + (cy - py) ** 2;
    if (d < bestDist) { bestDist = d; nearest = p; }
  }

  if (nearest && nearest.inst.id !== dragState.inst.id) {
    const ordered = [...state.settings.widgets].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const fromIdx = ordered.findIndex(w => w.id === dragState.inst.id);
    const toIdx = ordered.findIndex(w => w.id === nearest.inst.id);
    if (fromIdx >= 0 && toIdx >= 0 && fromIdx !== toIdx) {
      const [moved] = ordered.splice(fromIdx, 1);
      ordered.splice(toIdx, 0, moved);
      ordered.forEach((w, idx) => { w.order = idx; });
      layout(dragState.inst.id);
    }
  }
});

window.addEventListener("pointerup", () => {
  if (!dragState) return;
  const { el, active, pointerId } = dragState;
  try { el.releasePointerCapture(pointerId); } catch {}
  el.classList.remove("dragging-card");
  dragState = null;
  if (active) {
    layout();
    persistWidgets();
  }
});

/* ============================================================
   Weather Icon & Data Helpers (weatheroffer.com / QWeather codes)
   ============================================================ */
const WD_SHORT = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function getDefaultWeather() {
  const nowH = new Date().getHours();
  const hourly = [];
  const temps = [24, 24, 23, 23, 22, 21];
  for (let i = 0; i < 6; i++) {
    const h = (nowH + i) % 24;
    hourly.push({
      fxTime: `2026-12-09T${pad2(h)}:00+08:00`,
      temp: temps[i],
      icon: i >= 4 && (h >= 18 || h < 6) ? "150" : "100",
      text: "晴",
      pop: 0,
      humidity: 62,
      windDir: "东南风",
      windScale: "1-3"
    });
  }
  const today = new Date();
  const dailyRanges = [[26, 17, "100", "晴"], [24, 16, "101", "多云"], [21, 14, "305", "小雨"], [22, 15, "101", "多云"], [25, 16, "100", "晴"]];
  const daily = dailyRanges.map((r, idx) => {
    const dt = new Date(today.getTime() + idx * 86400000);
    return {
      fxDate: `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`,
      tempMax: r[0],
      tempMin: r[1],
      iconDay: r[2],
      textDay: r[3],
      iconNight: "150",
      textNight: "晴",
      windDirDay: "东南风",
      windScaleDay: "1-3",
      humidity: 62,
      uvIndex: 3,
      sunrise: "06:45",
      sunset: "17:38",
      precip: 0,
      vis: 22
    };
  });
  return {
    locationId: state.settings.weatherLocationId || "101020100",
    cityName: state.settings.weatherCityName || "上海",
    adm2: state.settings.weatherParentCity || "",
    current: { temp: 24, icon: "100", text: "晴", pop: 0, humidity: 62, windDir: "东南风", windScale: "1-3" },
    hourly,
    daily
  };
}

function getWeatherMood(codeStr) {
  const c = parseInt(codeStr, 10) || 100;
  if (c === 150 || (c >= 151 && c <= 153)) return "night";
  if (c >= 300 && c < 500) return "rain";
  if (c === 104 || (c >= 500 && c < 600)) return "cloudy";
  if (c >= 101 && c <= 103) return "cloudy";
  return "sunny";
}

function renderWeatherSvg(codeStr, uid) {
  const c = parseInt(codeStr, 10) || 100;
  const sunId = `wxsun_${uid}`;
  const cldId = `wxcld_${uid}`;

  // 150: 晴夜（弯月 + 星点）
  if (c === 150) {
    return `<svg viewBox="0 0 64 64">
      <defs><linearGradient id="${sunId}" x1="20%" y1="15%" x2="80%" y2="85%"><stop offset="0" stop-color="#fff4b8"/><stop offset="1" stop-color="#f7b955"/></linearGradient></defs>
      <path d="M40.5 13.5a19 19 0 1 0 10 34.5 16.5 16.5 0 0 1-10-34.5Z" fill="url(#${sunId})"/>
      <circle cx="47" cy="18" r="1.8" fill="#ffe89e" opacity=".9"/>
      <circle cx="52" cy="27" r="1.3" fill="#ffe89e" opacity=".7"/>
    </svg>`;
  }

  // 151~153: 夜间多云
  if (c >= 151 && c <= 153) {
    return `<svg viewBox="0 0 64 64">
      <path d="M35 12a13 13 0 1 0 8 22.5A11.5 11.5 0 0 1 35 12Z" fill="#f9c862"/>
      <defs><linearGradient id="${cldId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--wx-cld-hi)"/><stop offset="1" style="stop-color:var(--wx-cld-lo)"/></linearGradient></defs>
      <path d="M21 49h24a10 10 0 0 0 1.2-19.9A13.5 13.5 0 0 0 20 26.5a11 11 0 0 0 1 22.5Z" fill="url(#${cldId})" opacity=".95"/>
    </svg>`;
  }

  // 101~103: 白天多云 / 晴间多云
  if (c >= 101 && c <= 103) {
    return `<svg viewBox="0 0 64 64">
      <defs>
        <radialGradient id="${sunId}" cx="35%" cy="30%"><stop offset="0" stop-color="#ffe98a"/><stop offset="1" stop-color="#ff9f0a"/></radialGradient>
        <linearGradient id="${cldId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--wx-cld-hi)"/><stop offset="1" style="stop-color:var(--wx-cld-lo)"/></linearGradient>
      </defs>
      <circle cx="24" cy="23" r="10.5" fill="url(#${sunId})"/>
      <g stroke="#ffb319" stroke-width="2.4" stroke-linecap="round"><path d="M24 7.5v3.5"/><path d="M8.5 23H12"/><path d="M13 12l2.5 2.5"/><path d="M35 12l-2.5 2.5"/></g>
      <path d="M21 50h25a9.8 9.8 0 0 0 1.1-19.5A13.2 13.2 0 0 0 21.4 28a11 11 0 0 0-.4 22Z" fill="url(#${cldId})"/>
    </svg>`;
  }

  // 104: 阴
  if (c === 104) {
    return `<svg viewBox="0 0 64 64">
      <defs><linearGradient id="${cldId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--wx-cld-hi)"/><stop offset="1" style="stop-color:var(--wx-cld-lo)"/></linearGradient></defs>
      <path d="M26 39h21a8 8 0 0 0 .8-15.9A10.8 10.8 0 0 0 27 21a8.8 8.8 0 0 0-1 18Z" style="fill:var(--wx-cld-back)" opacity=".75"/>
      <path d="M18 49h26a10 10 0 0 0 1.1-19.9A13.5 13.5 0 0 0 19 26.5 11.2 11.2 0 0 0 18 49Z" fill="url(#${cldId})"/>
    </svg>`;
  }

  // 302~304: 雷阵雨
  if (c >= 302 && c <= 304) {
    return `<svg viewBox="0 0 64 64">
      <defs><linearGradient id="${cldId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--wx-cld-hi)"/><stop offset="1" style="stop-color:var(--wx-cld-lo)"/></linearGradient></defs>
      <path d="M18 42h27a9.5 9.5 0 0 0 1-19A13 13 0 0 0 19.5 20.5 10.8 10.8 0 0 0 18 42Z" fill="url(#${cldId})"/>
      <path d="M33 38l-5.5 9.5h5.2L30 57l9.5-11.5h-5.3L37 38Z" fill="#ffb800"/>
      <g stroke="#4aa8ff" stroke-width="2.6" stroke-linecap="round"><path d="M21 47l-2 6"/><path d="M44 47l-2 6"/></g>
    </svg>`;
  }

  // 300~399: 雨（小雨 / 中雨 / 大雨 / 暴雨）
  if (c >= 300 && c < 400) {
    const heavy = c >= 306 && c !== 309;
    return `<svg viewBox="0 0 64 64">
      <defs><linearGradient id="${cldId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--wx-cld-hi)"/><stop offset="1" style="stop-color:var(--wx-cld-lo)"/></linearGradient></defs>
      <path d="M18 42h27a9.5 9.5 0 0 0 1-19A13 13 0 0 0 19.5 20.5 10.8 10.8 0 0 0 18 42Z" fill="url(#${cldId})"/>
      <g stroke="#3da2ff" stroke-width="${heavy ? 2.9 : 2.5}" stroke-linecap="round">
        <path d="M23 47l-2.5 7"/>
        <path d="M32.5 47l-2.5 8.5"/>
        ${heavy ? '<path d="M42 47l-2.5 7"/>' : '<circle cx="41.5" cy="49.5" r="1.5" fill="#3da2ff" stroke="none"/>'}
      </g>
    </svg>`;
  }

  // 400~499: 雪
  if (c >= 400 && c < 500) {
    return `<svg viewBox="0 0 64 64">
      <defs><linearGradient id="${cldId}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" style="stop-color:var(--wx-cld-hi)"/><stop offset="1" style="stop-color:var(--wx-cld-lo)"/></linearGradient></defs>
      <path d="M18 42h27a9.5 9.5 0 0 0 1-19A13 13 0 0 0 19.5 20.5 10.8 10.8 0 0 0 18 42Z" fill="url(#${cldId})"/>
      <g fill="#7cc4ff"><circle cx="23" cy="49" r="2.3"/><circle cx="32" cy="53" r="2.3"/><circle cx="41" cy="49" r="2.3"/></g>
    </svg>`;
  }

  // 500~599: 雾 / 霾
  if (c >= 500 && c < 600) {
    return `<svg viewBox="0 0 64 64">
      <g stroke="#b7c4d8" stroke-width="3.6" stroke-linecap="round">
        <path d="M14 23h36"/><path d="M10 32h40"/><path d="M16 41h34"/><path d="M20 50h24" opacity=".7"/>
      </g>
    </svg>`;
  }

  // 默认 100: 晴
  return `<svg viewBox="0 0 64 64">
    <defs><radialGradient id="${sunId}" cx="35%" cy="30%"><stop offset="0" stop-color="#ffe885"/><stop offset="1" stop-color="#ff9f0a"/></radialGradient></defs>
    <circle cx="32" cy="32" r="13.5" fill="url(#${sunId})"/>
    <g stroke="#ffb319" stroke-width="3.2" stroke-linecap="round" opacity=".95">
      <path d="M32 6.5v7"/><path d="M32 50.5v7"/><path d="M6.5 32h7"/><path d="M50.5 32h7"/>
      <path d="M14.4 14.4l5 5"/><path d="M44.6 44.6l5 5"/><path d="M49.6 14.4l-5 5"/><path d="M19.4 44.6l-5 5"/>
    </g>
  </svg>`;
}

function formatHourSlot(fxTime, idx) {
  if (idx === 0) return "现在";
  const m = /T(\d{2}):/.exec(fxTime || "");
  if (m) return `${parseInt(m[1], 10)}时`;
  return `${(new Date().getHours() + idx) % 24}时`;
}

function formatDaySlot(fxDate, idx) {
  if (idx === 0) return "今天";
  const parts = String(fxDate || "").split("-").map(Number);
  if (parts.length === 3 && parts[0] > 2000) {
    const dt = new Date(parts[0], parts[1] - 1, parts[2]);
    return WD_SHORT[dt.getDay()];
  }
  return WD_SHORT[(new Date().getDay() + idx) % 7];
}

/* ============================================================
   Built-in Widget Renderers (1:1 with design/index.html)
   ============================================================ */
function createBuiltInWidget(inst) {
  const el = document.createElement("article");
  el.className = "widget";
  el.dataset.size = inst.size;
  el.dataset.id = inst.id;

  const ctrl = { el, instance: inst, typeId: inst.typeId };

  const builtinEnv = {
    isEditing: () => state.editing,
    getTelemetry: () => state.telemetry,
    getBluetoothBatteries: () => state.bluetoothBatteries,
    getWidgetConfig: typeId => state.widgetConfigs[typeId] || null,
    saveWidgetConfig: (typeId, data) => {
      state.widgetConfigs[typeId] = data;
      postHost({ type: "saveWidgetConfig", widgetType: typeId, config: data });
    },
    notify: ({ title, body, category }) => postHost({ type: "notify", title, body, category: category || "default" }),
    scheduleFocusDeadline: (endUnixMs, title, body) => postHost({ type: "scheduleFocusDeadline", endUnixMs, title, body }),
    syncCalendarIcs: (url, force) => postHost({ type: "syncCalendarIcs", url, force: !!force })
  };

  if (inst.typeId === "clock") {
    mountClockWidget(el, ctrl, builtinEnv);
  } else if (inst.typeId === "weather") {
    el.classList.add("w-weather");
    el.innerHTML = `
      <div class="wx-main">
        <div class="wx-head">
          <div class="wx-head-l">
            <button type="button" class="wx-city-btn" title="切换城市">
              <span class="wx-city-txt">上海</span>
              <svg class="wx-pin" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8 14s4.5-4.2 4.5-7.8A4.5 4.5 0 0 0 3.5 6.2C3.5 9.8 8 14 8 14Z"/><circle cx="8" cy="6.2" r="1.5"/></svg>
            </button>
            <div class="wx-temp-row">
              <span class="wx-temp">--°</span>
              <span class="wx-slim-cond">--</span>
            </div>
          </div>
          <div class="wx-head-r">
            <div class="wx-meta-r">
              <div class="wx-cond-r">--</div>
              <div class="wx-hl-r">最高 --° 最低 --°</div>
            </div>
            <div class="wx-icon-box"></div>
          </div>
        </div>
        <div class="wx-small-foot">
          <div class="wx-small-line1"></div>
          <div class="wx-small-line2"></div>
        </div>
        <div class="wx-hourly"></div>
        <div class="wx-daily"></div>
        <div class="wx-pills"></div>
      </div>
      <div class="wx-search" aria-hidden="true">
        <div class="wx-search-bar">
          <input type="text" class="wx-search-in" placeholder="输入城市名或经纬度..." autocomplete="off" spellcheck="false" />
          <button type="button" class="wx-search-x" title="关闭">×</button>
        </div>
        <div class="wx-search-list"><div class="wx-search-msg">输入城市名称（如 龙岗）或经纬度搜索</div></div>
      </div>`;

    const cityBtn = el.querySelector(".wx-city-btn");
    const cityTxt = el.querySelector(".wx-city-txt");
    const tempEl = el.querySelector(".wx-temp");
    const slimCondEl = el.querySelector(".wx-slim-cond");
    const condREl = el.querySelector(".wx-cond-r");
    const hlREl = el.querySelector(".wx-hl-r");
    const iconBox = el.querySelector(".wx-icon-box");
    const smallL1 = el.querySelector(".wx-small-line1");
    const smallL2 = el.querySelector(".wx-small-line2");
    const hourlyEl = el.querySelector(".wx-hourly");
    const dailyEl = el.querySelector(".wx-daily");
    const pillsEl = el.querySelector(".wx-pills");
    const searchIn = el.querySelector(".wx-search-in");
    const searchX = el.querySelector(".wx-search-x");
    const searchList = el.querySelector(".wx-search-list");

    let searchTimer = null;
    let lastQuery = "";

    const closeSearch = () => {
      el.classList.remove("searching");
      if (searchTimer) { clearTimeout(searchTimer); searchTimer = null; }
    };
    ctrl.closeSearch = closeSearch;

    cityBtn.addEventListener("click", e => {
      e.stopPropagation();
      if (state.editing) return;
      el.classList.add("searching");
      searchIn.value = "";
      searchList.innerHTML = `<div class="wx-search-msg">输入城市名称（如 龙岗）或经纬度搜索</div>`;
      setTimeout(() => searchIn.focus(), 20);
    });

    searchX.addEventListener("click", e => {
      e.stopPropagation();
      closeSearch();
    });

    searchIn.addEventListener("keydown", e => {
      e.stopPropagation();
      if (e.key === "Escape") closeSearch();
    });

    searchIn.addEventListener("input", () => {
      const q = searchIn.value.trim();
      lastQuery = q;
      if (searchTimer) clearTimeout(searchTimer);
      if (!q) {
        searchList.innerHTML = `<div class="wx-search-msg">输入城市名称（如 龙岗）或经纬度搜索</div>`;
        return;
      }
      searchList.innerHTML = `<div class="wx-search-msg">搜索中...</div>`;
      searchTimer = setTimeout(() => {
        postHost({ type: "searchWeatherCity", query: q });
      }, 250);
    });

    ctrl.onCityResults = (q, cities) => {
      if (!el.classList.contains("searching")) return;
      if (lastQuery && q && q.trim() !== lastQuery) return;
      searchList.innerHTML = "";
      if (!cities || !cities.length) {
        searchList.innerHTML = `<div class="wx-search-msg">未找到匹配城市</div>`;
        return;
      }
      for (const c of cities) {
        const opt = document.createElement("button");
        opt.type = "button";
        opt.className = "wx-city-opt";
        const subParts = [c.adm2, c.adm1].filter(s => s && s !== c.name);
        const dedupSub = [...new Set(subParts)].join(" · ");
        opt.innerHTML = `<b>${c.name}</b><span>${dedupSub || c.country || ""}</span>`;
        opt.addEventListener("click", ev => {
          ev.stopPropagation();
          state.settings.weatherLocationId = c.id;
          state.settings.weatherCityName = c.name;
          state.settings.weatherParentCity = c.adm2 || "";
          closeSearch();
          cityTxt.textContent = (inst.size === "Large" && c.adm2 && c.adm2 !== c.name) ? `${c.adm2} · ${c.name}` : c.name;
          postHost({ type: "selectWeatherCity", id: c.id, name: c.name, adm2: c.adm2 || "" });
        });
        searchList.appendChild(opt);
      }
    };

    const renderData = wx => {
      const data = wx || state.weather || getDefaultWeather();
      const cur = data.current || { temp: 24, icon: "100", text: "晴", pop: 0, humidity: 60, windDir: "微风", windScale: "1-3" };
      const d0 = (data.daily && data.daily[0]) || { tempMax: cur.temp + 2, tempMin: cur.temp - 5, humidity: cur.humidity, windDirDay: cur.windDir, windScaleDay: cur.windScale, sunrise: "06:45", sunset: "17:40", uvIndex: 2 };
      const cName = data.cityName || state.settings.weatherCityName || "上海";
      const pName = data.adm2 ?? state.settings.weatherParentCity ?? "";

      el.dataset.wxMood = getWeatherMood(cur.icon);
      cityTxt.textContent = (inst.size === "Large" && pName && pName !== cName) ? `${pName} · ${cName}` : cName;
      tempEl.textContent = `${cur.temp}°`;

      const popNum = Number(cur.pop || 0);
      slimCondEl.innerHTML = popNum >= 30
        ? `${cur.text} <em class="wx-pop-em">${popNum}%</em>`
        : cur.text;

      condREl.innerHTML = popNum >= 30
        ? `${cur.text} · <em class="wx-pop-em">${popNum}%</em>`
        : cur.text;
      hlREl.textContent = `最高 ${d0.tempMax}° 最低 ${d0.tempMin}°`;
      iconBox.innerHTML = renderWeatherSvg(cur.icon, `main_${inst.id}`);

      // Small 两行底栏
      const extraInfo = popNum >= 30 ? `<em class="wx-pop-em">降水 ${popNum}%</em>` : `湿度 ${cur.humidity ?? d0.humidity}%`;
      smallL1.innerHTML = `<b>${cur.text}</b> · ${extraInfo}`;
      smallL2.textContent = `最高 ${d0.tempMax}° · 最低 ${d0.tempMin}°`;

      // Medium：前 5 列逐时天气 + 最后 1 列明日天气；Large：6 列逐时天气（下方已有 5 日列表）
      const allHours = data.hourly && data.hourly.length ? data.hourly : getDefaultWeather().hourly;
      const days = (data.daily && data.daily.length ? data.daily : getDefaultWeather().daily).slice(0, 5);
      const isMed = inst.size === "Medium";
      hourlyEl.classList.toggle("with-tmr", isMed);

      if (isMed) {
        const hours5 = allHours.slice(0, 5);
        const tmr = days[1] || d0;
        const hoursHtml = hours5.map((h, i) => {
          const hp = Number(h.pop || 0);
          const showPop = hp >= 30;
          return `<div class="wxh-col">
            <span class="wxh-t">${formatHourSlot(h.fxTime, i)}</span>
            <span class="wxh-ic${showPop ? " has-pop" : ""}">${renderWeatherSvg(h.icon, `h_${inst.id}_${i}`)}${showPop ? `<em class="wxh-pop">${hp}%</em>` : ""}</span>
            <span class="wxh-v">${h.temp}°</span>
          </div>`;
        }).join("");
        const tmrHtml = `<div class="wxh-col wxh-tmr" title="明天：${tmr.textDay || ""}">
          <span class="wxh-t">明天</span>
          <span class="wxh-ic">${renderWeatherSvg(tmr.iconDay, `tmr_${inst.id}`)}</span>
          <span class="wxh-v">${tmr.tempMin}°/${tmr.tempMax}°</span>
        </div>`;
        hourlyEl.innerHTML = hoursHtml + tmrHtml;
      } else {
        const hours6 = allHours.slice(0, 6);
        hourlyEl.innerHTML = hours6.map((h, i) => {
          const hp = Number(h.pop || 0);
          const showPop = hp >= 30;
          return `<div class="wxh-col">
            <span class="wxh-t">${formatHourSlot(h.fxTime, i)}</span>
            <span class="wxh-ic${showPop ? " has-pop" : ""}">${renderWeatherSvg(h.icon, `h_${inst.id}_${i}`)}${showPop ? `<em class="wxh-pop">${hp}%</em>` : ""}</span>
            <span class="wxh-v">${h.temp}°</span>
          </div>`;
        }).join("");
      }

      // Large 未来 5 天温度区间渐变条
      let gMin = Infinity, gMax = -Infinity;
      for (const d of days) {
        if (d.tempMin < gMin) gMin = d.tempMin;
        if (d.tempMax > gMax) gMax = d.tempMax;
      }
      const span = Math.max(1, gMax - gMin);
      dailyEl.innerHTML = days.map((d, i) => {
        const leftPct = Math.max(0, Math.min(92, ((d.tempMin - gMin) / span) * 100));
        const rightPct = Math.max(leftPct + 10, Math.min(100, ((d.tempMax - gMin) / span) * 100));
        const widthPct = Math.max(10, rightPct - leftPct);
        let dotHtml = "";
        if (i === 0) {
          const curClamped = Math.max(gMin, Math.min(gMax, Number(cur.temp)));
          const dotPct = ((curClamped - gMin) / span) * 100;
          dotHtml = `<i class="wxd-dot" style="left:${dotPct.toFixed(1)}%"></i>`;
        }
        return `<div class="wxd-row">
          <span class="wxd-day">${formatDaySlot(d.fxDate, i)}</span>
          <span class="wxd-ic">${renderWeatherSvg(d.iconDay, `d_${inst.id}_${i}`)}</span>
          <span class="wxd-min">${d.tempMin}°</span>
          <span class="wxd-bar"><i class="wxd-fill" style="left:${leftPct.toFixed(1)}%;width:${widthPct.toFixed(1)}%"></i>${dotHtml}</span>
          <span class="wxd-max">${d.tempMax}°</span>
        </div>`;
      }).join("");

      // Large 底部 3 个环境指标胶囊
      const nowHm = `${pad2(new Date().getHours())}:${pad2(new Date().getMinutes())}`;
      const sunset = d0.sunset || "17:45";
      const nextSunrise = (days[1] && days[1].sunrise) || d0.sunrise || "06:45";
      const sunLabel = nowHm > sunset ? `日出 <b>${nextSunrise}</b>` : `日落 <b>${sunset}</b>`;
      const windDir = cur.windDir || d0.windDirDay || "微风";
      const windScale = cur.windScale || d0.windScaleDay || "1-3";
      pillsEl.innerHTML = `
        <div class="wx-pill">湿度 <b>${d0.humidity ?? cur.humidity}%</b></div>
        <div class="wx-pill">${windDir} <b>${windScale}级</b></div>
        <div class="wx-pill">${sunLabel}</div>`;
    };

    ctrl.updateWeather = renderData;
    ctrl.onResize = () => renderData(state.weather);
    renderData(state.weather);
  } else if (inst.typeId === "sysmon") {
    mountSysMonWidget(el, ctrl, builtinEnv);
    ctrl.updateTelemetry?.(state.telemetry, state.cpuHistory);
  } else if (inst.typeId === "calendar") {
    mountCalendarWidget(el, ctrl, builtinEnv);
  } else if (inst.typeId === "battery") {
    mountBatteryWidget(el, ctrl, builtinEnv);
  } else if (inst.typeId === "focus") {
    mountFocusWidget(el, ctrl, builtinEnv);
  } else if (inst.typeId === "notes") {
    mountNotesWidget(el, ctrl, builtinEnv);
  }

  el.appendChild(buildEditTools(inst));
  attachCardDrag(el, inst);
  return ctrl;
}

/* ============================================================
   Lazy-Loading Web Plugin Mounting (ONLY loaded when placed!)
   ============================================================ */
async function mountPluginWidget(inst, pluginDesc) {
  const el = document.createElement("article");
  el.className = "widget";
  el.dataset.size = inst.size;
  el.dataset.id = inst.id;
  el.appendChild(buildEditTools(inst));
  attachCardDrag(el, inst);

  const ctrl = { el, instance: inst, typeId: inst.typeId };
  mounted.set(inst.id, ctrl);
  gridWrap.insertBefore(el, boardActions);
  layout();

  try {
    let mod = loadedPluginModules.get(pluginDesc.id);
    if (!mod) {
      mod = await import(pluginDesc.entryUrl);
      loadedPluginModules.set(pluginDesc.id, mod);
    }

    const hostCtx = {
      instance: inst,
      isEditing: () => state.editing,
      getTelemetry: () => state.telemetry,
      getPhotos: () => state.photos,
      getPhotoFiles: () => state.photoFiles,
      getSwitches: () => state.switches,
      clipboard: {
        getItems: () => state.clipboardItems,
        copy: id => postHost({ type: "copyClipboardItem", id }),
        pin: id => postHost({ type: "pinClipboardItem", id }),
        remove: id => postHost({ type: "deleteClipboardItem", id }),
        clear: () => postHost({ type: "clearClipboardHistory" })
      },
      fileDrop: {
        getState: () => state.fileDrop,
        toggle: enable => postHost({ type: "fileDropToggle", enable: !!enable }),
        refresh: () => postHost({ type: "fileDropRefresh" }),
        pickDir: () => postHost({ type: "fileDropPickDir" }),
        openDir: () => postHost({ type: "fileDropOpenDir" }),
        sendToPeer: fingerprint => postHost({ type: "fileDropSendToPeer", fingerprint })
      },
      getPluginConfig: () => state.pluginConfigs[pluginDesc.id] || null,
      savePluginConfig: data => {
        state.pluginConfigs[pluginDesc.id] = data;
        postHost({ type: "savePluginConfig", pluginId: pluginDesc.id, config: data });
      },
      readCache: key => requestScopedCache(true, pluginDesc.id, key),
      writeCache: (key, content) => postHost({ type: "writeScopedCache", isPlugin: true, scopeId: pluginDesc.id, key, content }),
      notify: ({ title, body, category }) => postHost({ type: "notify", title, body, category: category || "default" }),
      saveConfig: () => persistWidgets(),
      launch: target => postHost({ type: "launch", target }),
      mediaControl: (action, extra) => {
        if (typeof extra === "object" && extra !== null) {
          postHost(Object.assign({ type: "mediaControl", action }, extra));
        } else {
          postHost({ type: "mediaControl", action, appId: extra || null });
        }
      },
      execSystemSwitch: action => postHost({ type: "execSystemSwitch", action }),
      requestLyrics: (title, artist, durationSec) => postHost({ type: "requestLyrics", title, artist, durationSec }),
      pickQuickLink: () => postHost({ type: "pickQuickLink" }),
      pickPhotoFiles: (append, slot) => postHost({ type: "pickPhotoFiles", append: !!append, slot: typeof slot === "number" ? slot : -1 })
    };

    const handle = mod.mount(el, hostCtx);
    if (handle) {
      ctrl.updateTelemetry = handle.updateTelemetry;
      ctrl.onResize = handle.onResize;
      ctrl.onSwitchesUpdated = handle.onSwitchesUpdated;
      ctrl.onLyricsResult = handle.onLyricsResult;
      ctrl.onQuickLinkPicked = handle.onQuickLinkPicked;
      ctrl.onPhotoFilesPicked = handle.onPhotoFilesPicked;
      ctrl.onClipboardUpdated = handle.onClipboardUpdated;
      ctrl.onFileDropUpdated = handle.onFileDropUpdated;
      ctrl.onConfigUpdated = handle.onConfigUpdated;
      ctrl.tickClock = handle.tickClock;
      ctrl.unmount = handle.unmount;
      ctrl.updateTelemetry?.(state.telemetry, state.cpuHistory);
    }
    renderLibrary();
  } catch (err) {
    reportClientError(`plugin:${pluginDesc.id}`, err?.message || String(err), err?.stack);
    el.innerHTML = `<div class="w-title">${pluginDesc.name}</div><div style="margin-top:8px;font-size:11px;color:var(--text-3)">插件加载失败</div>`;
    el.appendChild(buildEditTools(inst));
  }
}

async function rebuildAllWidgets() {
  mounted.forEach(ctrl => {
    try { ctrl.unmount?.(); } catch {}
    ctrl.el.remove();
  });
  mounted.clear();

  const pluginMap = new Map(state.plugins.map(p => [p.id, p]));
  const ordered = [...state.settings.widgets].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  for (const inst of ordered) {
    if (pluginMap.has(inst.typeId)) {
      await mountPluginWidget(inst, pluginMap.get(inst.typeId));
    } else if (BUILTIN_DEFS.some(b => b.typeId === inst.typeId)) {
      const ctrl = createBuiltInWidget(inst);
      mounted.set(inst.id, ctrl);
      gridWrap.insertBefore(ctrl.el, boardActions);
    }
  }

  layout();
  renderLibrary();
}

function addWidgetFromCatalog(def, chosenSize) {
  const inst = {
    id: "w-" + Math.random().toString(36).slice(2, 9),
    typeId: def.typeId,
    size: chosenSize || def.defaultSize || "Small",
    order: state.settings.widgets.length,
    config: {}
  };
  state.settings.widgets.push(inst);

  const pluginDesc = state.plugins.find(p => p.id === def.typeId);
  if (pluginDesc) {
    mountPluginWidget(inst, pluginDesc);
  } else {
    const ctrl = createBuiltInWidget(inst);
    mounted.set(inst.id, ctrl);
    gridWrap.insertBefore(ctrl.el, boardActions);
    layout();
  }
  persistWidgets();
  renderLibrary();
}

function removeWidgetInstance(id) {
  const ctrl = mounted.get(id);
  if (ctrl) {
    try { ctrl.unmount?.(); } catch {}
    ctrl.el.remove();
    mounted.delete(id);
  }
  state.settings.widgets = state.settings.widgets.filter(w => w.id !== id);
  state.settings.widgets.forEach((w, idx) => { w.order = idx; });

  // Clean up plugin module reference if 0 instances remain on the sidebar
  for (const pid of [...loadedPluginModules.keys()]) {
    if (!state.settings.widgets.some(w => w.typeId === pid)) {
      loadedPluginModules.delete(pid);
    }
  }

  layout();
  persistWidgets();
  renderLibrary();
}

function persistWidgets() {
  postHost({ type: "saveWidgets", widgets: state.settings.widgets });
}

/* ============================================================
   Widget Library Renderer (Sorted by dev time, 4 sizes each, hides added)
   ============================================================ */
const FALLBACK_PLUGIN_DEV_TS = {
  "plugin.quicklinks": 1765099207000,
  "plugin.photos":     1765101694000,
  "plugin.shortcuts":  1765101725000,
  "plugin.reminders":  1765101771000,
  "plugin.music":      1765101799000,
  "plugin.clipboard":  1796865300000
};

function renderLibrary() {
  wlibGrid.innerHTML = "";
  const activeTypeIds = new Set(state.settings.widgets.map(w => w.typeId));

  const allDefs = [
    ...BUILTIN_DEFS.map(d => ({ ...d, isPlugin: false })),
    ...state.plugins.map((p, idx) => ({
      typeId: p.id,
      name: p.name,
      desc: p.description,
      defaultSize: p.defaultSize || "Small",
      createdUnixMs: p.createdUnixMs || FALLBACK_PLUGIN_DEV_TS[p.id] || (1800000000000 + idx),
      isPlugin: true
    }))
  ]
    .filter(def => !activeTypeIds.has(def.typeId))
    .sort((a, b) => a.createdUnixMs - b.createdUnixMs);

  if (!allDefs.length) {
    const empty = document.createElement("div");
    empty.className = "lib-empty";
    empty.textContent = "全部组件均已添加";
    wlibGrid.appendChild(empty);
    return;
  }

  for (const def of allDefs) {
    const group = document.createElement("div");
    group.className = "lib-group";

    const title = document.createElement("div");
    title.className = "lib-group-title";
    title.textContent = def.name;
    group.appendChild(title);

    const row = document.createElement("div");
    row.className = "lib-sizes";

    for (const sz of ["Slim", "Small", "Medium", "Large"]) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "lib-sz-btn";
      btn.dataset.sz = sz;
      btn.title = `添加「${def.name}」（${SIZE_LABELS[sz]}）`;
      btn.innerHTML = `<i></i><span>${SIZE_LABELS[sz]}</span>`;
      btn.addEventListener("click", () => addWidgetFromCatalog(def, sz));
      row.appendChild(btn);
    }

    group.appendChild(row);
    wlibGrid.appendChild(group);
  }
}

/* ============================================================
   Edit Mode, Left Resize Grip, Settings Sheet & Sync
   ============================================================ */
/* 编辑态 / 设置弹层时才让窗口浮出底板（透明背景模式下尤其重要） */
function syncPlate() {
  panel.classList.toggle("plate", state.editing || state.settingsOpen || state.licenseOpen);
}

function pushUiState() {
  postHost({ type: "uiState", editing: state.editing, settingsOpen: !!(state.settingsOpen || state.licenseOpen) });
}

function setEditing(on) {
  if (state.editing === on) return;
  state.editing = on;
  panel.classList.toggle("editing", on);
  document.getElementById("btnEdit")?.classList.toggle("on", on);
  syncPlate();
  if (on) {
    setSettingsOpen(false);
    setLicenseOpen(false);
    mounted.forEach(ctrl => ctrl.closeSearch?.());
    postHost({ type: "refreshPlugins" });
    renderLibrary();
  }
  pushUiState();
}

function setSettingsOpen(on) {
  state.settingsOpen = on;
  sheet.classList.toggle("open", on);
  document.getElementById("btnSettings")?.classList.toggle("on", on);
  if (on) setEditing(false);
  if (on && state.licenseOpen) setLicenseOpen(false);
  syncPlate();
  pushUiState();
}

/* 未激活弹层：底部「未激活」入口打开，内含激活输入与三个二维码 */
function setLicenseOpen(on) {
  if (state.licenseOpen === on) return;
  state.licenseOpen = on;
  licenseSheet?.classList.toggle("open", on);
  document.getElementById("btnUnlicensed")?.classList.toggle("on", on);
  if (on) {
    setEditing(false);
    if (state.settingsOpen) setSettingsOpen(false);
    syncLicenseCards();
  }
  syncPlate();
  pushUiState();
}

/* 伪液态玻璃的模糊底：把壁纸按「屏幕尺寸 + 填充方式 + 窗口偏移」画在窗口底下，
   卡片再对它做 backdrop-filter —— 这才是真正的毛玻璃，而不是"透明到看不清字"。 */
function applyWallpaperVars(w, iw, ih) {
  const sw = w.screenW, sh = w.screenH;
  const nw = iw || sw, nh = ih || sh;

  let bw = sw, bh = sh, offX = 0, offY = 0, repeat = "no-repeat";

  if (w.tile) {
    bw = nw; bh = nh; repeat = "repeat";
  } else if (w.style === 2) {
    /* 拉伸：直接铺满屏幕 */
  } else if (w.style === 6) {
    /* 适应：完整显示，居中留边 */
    const k = Math.min(sw / nw, sh / nh);
    bw = nw * k; bh = nh * k;
    offX = (sw - bw) / 2; offY = (sh - bh) / 2;
  } else if (w.style === 0) {
    /* 居中：原始尺寸 */
    bw = nw; bh = nh;
    offX = (sw - bw) / 2; offY = (sh - bh) / 2;
  } else {
    /* 填充（默认）/ 跨区：等比放大到覆盖屏幕，居中裁切 */
    const k = Math.max(sw / nw, sh / nh);
    bw = nw * k; bh = nh * k;
    offX = (sw - bw) / 2; offY = (sh - bh) / 2;
  }

  const s = document.documentElement.style;
  s.setProperty("--wallpaper", `url("${w.url}")`);
  s.setProperty("--wall-w", `${bw}px`);
  s.setProperty("--wall-h", `${bh}px`);
  s.setProperty("--wall-x", `${-(w.x + offX)}px`);
  s.setProperty("--wall-y", `${-(w.y + offY)}px`);
  s.setProperty("--wall-repeat", repeat);
  document.body.dataset.wallpaper = "1";
}

function applyWallpaper(w) {
  const body = document.body;
  if (!w || !w.url) {
    wallpaperCache = null;
    body.dataset.wallpaper = "0";
    return Promise.resolve();
  }

  // 同一张壁纸已解码缓存时同步更新偏移（0ms 无闪屏）
  if (wallpaperCache && wallpaperCache.url === w.url) {
    applyWallpaperVars(w, wallpaperCache.w, wallpaperCache.h);
    return Promise.resolve();
  }

  return new Promise(resolve => {
    let settled = false;
    const done = (ok, img) => {
      if (settled) return;
      settled = true;
      if (ok) {
        wallpaperCache = { url: w.url, w: img.naturalWidth, h: img.naturalHeight };
        applyWallpaperVars(w, img.naturalWidth, img.naturalHeight);
      } else {
        body.dataset.wallpaper = "0";
      }
      resolve();
    };
    const img = new Image();
    img.onload = () => {
      if (img.decode) {
        img.decode().then(() => done(true, img)).catch(() => done(true, img));
      } else {
        done(true, img);
      }
    };
    img.onerror = () => done(false, img);
    img.src = w.url;
  });
}

let colHintTimer = null;

function showColProPrompt(targetCols) {
  const hint = document.getElementById("colProHint");
  if (hint) {
    hint.textContent = `${targetCols} 列需开通 Pro 专业版`;
    hint.classList.add("show");
    if (colHintTimer) clearTimeout(colHintTimer);
    colHintTimer = setTimeout(() => hint.classList.remove("show"), 3200);
  }
  document.getElementById("settingsLicHost")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function resolveWidgetTransparencyPct() {
  if (typeof state.settings.widgetTransparency === "number" && Number.isFinite(state.settings.widgetTransparency)) {
    return Math.max(0, Math.min(100, Math.round(state.settings.widgetTransparency)));
  }
  return state.settings.widgetTransparent ? 50 : 0;
}

function applyWidgetTransparency(rawPct) {
  const pct = Math.max(0, Math.min(100, Math.round(Number(rawPct) || 0)));
  const body = document.body;
  const lbl = document.getElementById("lblWidgetTransVal");
  const rng = document.getElementById("rngWidgetTrans");

  if (lbl) lbl.textContent = pct === 0 ? "关" : `${pct}%`;
  if (rng) {
    if (Number(rng.value) !== pct) rng.value = String(pct);
    rng.style.setProperty("--pct", `${pct}%`);
  }

  if (pct <= 0) {
    body.dataset.widgetTransparent = "0";
    body.style.removeProperty("--glass-bg");
    body.style.removeProperty("--glass-sheen");
    body.style.removeProperty("--wall-blur-op");
    return;
  }

  body.dataset.widgetTransparent = "1";
  const t = pct / 100;
  const bgAlpha = +(1 - t).toFixed(3);
  const isLight = state.effectiveTheme === "light";
  const glassBg = isLight
    ? `rgba(255, 255, 255, ${bgAlpha})`
    : `rgba(30, 31, 37, ${bgAlpha})`;
  const sheenScale = Math.sin(t * Math.PI) * 0.88 + t * 0.12;
  const glassSheen = isLight
    ? `linear-gradient(135deg, rgba(255,255,255,${+(0.58 * sheenScale).toFixed(3)}) 0%, rgba(255,255,255,${+(0.20 * sheenScale).toFixed(3)}) 30%, rgba(255,255,255,${+(0.08 * sheenScale).toFixed(3)}) 55%, rgba(255,255,255,${+(0.28 * sheenScale).toFixed(3)}) 100%)`
    : `linear-gradient(135deg, rgba(255,255,255,${+(0.20 * sheenScale).toFixed(3)}) 0%, rgba(255,255,255,${+(0.05 * sheenScale).toFixed(3)}) 24%, rgba(255,255,255,0) 46%, rgba(255,255,255,0) 62%, rgba(255,255,255,${+(0.07 * sheenScale).toFixed(3)}) 86%, rgba(255,255,255,${+(0.14 * sheenScale).toFixed(3)}) 100%)`;
  const blurOp = +(Math.sin(t * Math.PI) * (isLight ? 0.22 : 0.46)).toFixed(3);

  body.style.setProperty("--glass-bg", glassBg);
  body.style.setProperty("--glass-sheen", glassSheen);
  body.style.setProperty("--wall-blur-op", String(blurOp));
}

function syncColumnSlider() {
  const rngCols = document.getElementById("rngCols");
  const lblVal = document.getElementById("lblColsVal");
  const marksEl = document.getElementById("colsMarks");
  const isPro = !!state.license?.isPro;
  const maxScreen = Math.max(4, getScreenMaxCols());
  const curCols = Math.max(MIN_COLS, Math.min(getMaxAllowedCols(), Number(state.settings.columns) || 3));

  if (lblVal) lblVal.textContent = `${curCols} 列`;

  if (rngCols) {
    rngCols.min = String(MIN_COLS);
    rngCols.max = String(maxScreen);
    rngCols.value = String(curCols);
    const span = Math.max(1, maxScreen - MIN_COLS);
    const pct = ((curCols - MIN_COLS) / span) * 100;
    const freePct = ((Math.min(FREE_MAX_COLS, maxScreen) - MIN_COLS) / span) * 100;
    rngCols.style.setProperty("--pct", `${pct.toFixed(1)}%`);
    rngCols.style.setProperty("--free-pct", `${freePct.toFixed(1)}%`);
    rngCols.classList.toggle("has-lock", !isPro && maxScreen > FREE_MAX_COLS);
  }

  if (marksEl) {
    marksEl.innerHTML = "";
    for (let c = MIN_COLS; c <= maxScreen; c++) {
      const sp = document.createElement("span");
      sp.dataset.cols = String(c);
      sp.textContent = String(c);
      const locked = !isPro && c > FREE_MAX_COLS;
      if (c === curCols) sp.classList.add("on");
      if (locked) {
        sp.classList.add("locked");
        sp.title = `${c} 列需开通 Pro 专业版`;
      } else {
        sp.title = `切换为 ${c} 列`;
      }
      marksEl.appendChild(sp);
    }
  }
}

function formatBytesMB(bytes) {
  if (!bytes || bytes <= 0) return "";
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

function syncUpdateControls() {
  const u = state.update || {};
  const sec = document.getElementById("secUpdate");
  if (sec) {
    sec.classList.toggle("is-gone", u.isSupported === false);
  }

  const hasUpd = !!(u.isSupported !== false && u.hasUpdate);
  document.body.dataset.hasUpdate = hasUpd ? "1" : "0";

  const btnSettings = document.getElementById("btnSettings");
  if (btnSettings) {
    btnSettings.title = hasUpd && u.latestVersion
      ? `面板设置 · 发现新版本 v${u.latestVersion}`
      : "面板设置";
  }

  const freq = [1, 12, 24].includes(Number(state.settings.updateCheckIntervalHours))
    ? Number(state.settings.updateCheckIntervalHours)
    : 1;
  document.querySelectorAll("#segUpdateFreq button").forEach(b =>
    b.classList.toggle("on", Number(b.dataset.hours) === freq));

  const curVerEl = document.getElementById("updCurVer");
  if (curVerEl && u.currentVersion) {
    curVerEl.textContent = `当前 v${u.currentVersion}`;
  }

  const box = document.getElementById("updBox");
  const msgEl = document.getElementById("updMsg");
  const actBtn = document.getElementById("btnUpdAction");
  const fillEl = document.getElementById("updFill");
  const pctEl = document.getElementById("updPct");
  const bytesEl = document.getElementById("updBytes");
  if (!box || !msgEl || !actBtn) return;

  const st = u.status || "idle";
  box.dataset.status = st;

  if (st === "checking") {
    msgEl.textContent = u.message || "正在从 Gitee 与 GitHub 检查更新...";
    actBtn.classList.add("is-hidden");
    actBtn.classList.remove("primary");
  } else if (st === "downloading") {
    const pct = Math.max(0, Math.min(100, Number(u.progressPercent || 0)));
    const verTxt = u.latestVersion ? `v${u.latestVersion}` : "新版本";
    const srcTxt = u.sourceRepo ? `（${u.sourceRepo}）` : "";
    msgEl.textContent = `发现 ${verTxt}，正在自动下载${srcTxt}...`;
    actBtn.classList.add("is-hidden");
    actBtn.classList.remove("primary");
    if (fillEl) fillEl.style.width = `${pct}%`;
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (bytesEl) {
      bytesEl.textContent = u.totalBytes > 0
        ? `${formatBytesMB(u.downloadedBytes)} / ${formatBytesMB(u.totalBytes)}`
        : formatBytesMB(u.downloadedBytes);
    }
  } else if (st === "ready") {
    const verTxt = u.latestVersion ? `v${u.latestVersion}` : "新版本";
    msgEl.textContent = `${verTxt} 已下载完成`;
    actBtn.textContent = "立即更新";
    actBtn.dataset.mode = "install";
    actBtn.classList.remove("is-hidden");
    actBtn.classList.add("primary");
  } else if (st === "error") {
    msgEl.textContent = u.message || "检查或下载更新失败";
    actBtn.textContent = "重试";
    actBtn.dataset.mode = "check";
    actBtn.classList.remove("is-hidden", "primary");
  } else {
    msgEl.textContent = u.message || `当前已是最新版本 v${u.currentVersion || "0.2.0"}`;
    actBtn.textContent = "检查更新";
    actBtn.dataset.mode = "check";
    actBtn.classList.remove("is-hidden", "primary");
  }
}

function syncAppearanceAndControls() {
  document.body.dataset.theme = state.effectiveTheme;
  document.body.dataset.transparent = state.settings.transparentBackground ? "1" : "0";
  const wtPct = resolveWidgetTransparencyPct();
  state.settings.widgetTransparency = wtPct;
  state.settings.widgetTransparent = wtPct > 0;
  applyWidgetTransparency(wtPct);

  document.querySelectorAll("#segTheme button").forEach(b =>
    b.classList.toggle("on", b.dataset.themeMode.toLowerCase() === String(state.settings.theme).toLowerCase()));

  document.getElementById("swDesktopAlways")?.classList.toggle("on", !!state.settings.desktopAlwaysVisible);
  document.getElementById("swRightFloat")?.classList.toggle("on", !!state.settings.rightEdgeFloatEnabled);
  document.getElementById("swTransparent")?.classList.toggle("on", !!state.settings.transparentBackground);
  document.getElementById("swAutoHide")?.classList.toggle("on", !!state.settings.autoHideOnMouseLeave);
  document.getElementById("swGameMode")?.classList.toggle("on", !!state.settings.gameModeEnabled);
  document.getElementById("swStartup")?.classList.toggle("on", !!state.startupEnabled);
  syncNotificationControls();

  const isPro = !!state.license?.isPro;
  // 未激活入口只在免费版出现；CSS 依赖 body[data-license] 控制显隐
  document.body.dataset.license = isPro ? "pro" : "free";
  if (resizeGrip) {
    resizeGrip.title = isPro
      ? "左右拖动调整列数（按小组件整数倍扩展）"
      : `左右拖动调整列数（非 Pro 最多 ${FREE_MAX_COLS} 列）`;
  }
  const maxCols = getMaxAllowedCols();
  if (state.settings.columns > maxCols) {
    state.settings.columns = maxCols;
    postHost({ type: "setColumns", cols: maxCols });
    layout();
  }

  syncColumnSlider();
  if (isPro) {
    document.getElementById("colProHint")?.classList.remove("show");
  }
  syncUpdateControls();
  syncLicenseCards();
}

/* Pro 卡片：同一份模板挂到「设置页底部」与「未激活弹层」两处，共用一套状态刷新 */
function mountLicenseCards() {
  const tpl = document.getElementById("licCardTemplate");
  if (!tpl) return;

  ["settingsLicHost", "licenseHost"].forEach(id => {
    const host = document.getElementById(id);
    if (!host || host.dataset.mounted === "1") return;
    host.appendChild(tpl.content.cloneNode(true));
    host.dataset.mounted = "1";
  });
}

function syncLicenseCards() {
  const isPro = !!state.license?.isPro;
  const serial = state.license?.serial;
  const term = state.license?.termDays;
  const msg = state.licenseMessage;

  const badgeTitle = [serial, term === 0 ? "永久有效" : (term ? `激活后 ${term} 天` : "")]
    .filter(Boolean).join(" · ");

  document.querySelectorAll(".lic-card").forEach(card => {
    const badge = card.querySelector(".lic-badge");
    if (badge) {
      badge.textContent = isPro ? "已激活" : "未激活";
      badge.classList.toggle("pro", isPro);
      badge.title = isPro ? badgeTitle : "尚未激活 Pro 专业版";
    }

    const desc = card.querySelector(".lic-desc");
    if (desc) {
      desc.textContent = isPro
        ? "已激活，感谢支持。可扫码赞赏、加入群聊或直接联系作者。"
        : "微信扫码赞赏后联系作者获取激活码，把整串粘贴到下面即可。激活一次永久有效，绑定本机。";
    }

    // 已激活后隐去输入行，只留三个二维码
    card.querySelector(".lic-input-row")?.classList.toggle("is-gone", isPro);

    const msgEl = card.querySelector(".lic-msg");
    if (msgEl) {
      msgEl.textContent = msg?.text || "";
      msgEl.classList.toggle("err", msg ? !msg.ok : false);
    }
  });
}

// Left-edge column resize grip (Edit mode only: free 2..4 cols, Pro unlimited integer multiples fitting screen)
let colDrag = null;
resizeGrip.addEventListener("pointerdown", e => {
  if (!state.editing) return;
  colDrag = { startScreenX: e.screenX, startCols: state.settings.columns };
  panel.classList.add("col-resizing");
  resizeTip.textContent = `${state.settings.columns} 列`;
  try { resizeGrip.setPointerCapture(e.pointerId); } catch {}
  e.preventDefault();
});

window.addEventListener("pointermove", e => {
  if (!colDrag) return;
  const dx = colDrag.startScreenX - e.screenX;
  const candidateW = panelWidth(colDrag.startCols) + dx;
  const rawCols = Math.round((candidateW - PAD * 2 + GAP) / (UNIT + GAP));
  const maxCols = getMaxAllowedCols();
  const snapped = Math.max(MIN_COLS, Math.min(maxCols, rawCols));
  const hitFreeCap = !state.license?.isPro && rawCols > FREE_MAX_COLS;
  resizeTip.textContent = hitFreeCap ? `${snapped} 列 · 开通 Pro 可继续扩展` : `${snapped} 列`;
  if (snapped !== state.settings.columns) {
    state.settings.columns = snapped;
    syncColumnSlider();
    postHost({ type: "setColumns", cols: snapped });
    layout();
  }
});

window.addEventListener("pointerup", () => {
  if (!colDrag) return;
  colDrag = null;
  panel.classList.remove("col-resizing");
});

// Bottom dock actions
document.getElementById("btnEdit").addEventListener("click", () => setEditing(true));
document.getElementById("btnDone").addEventListener("click", () => setEditing(false));
document.getElementById("btnSettings").addEventListener("click", () => setSettingsOpen(true));
document.getElementById("btnUnlicensed").addEventListener("click", () => setLicenseOpen(true));

// License sheet bindings
document.getElementById("licenseClose").addEventListener("click", () => setLicenseOpen(false));
document.getElementById("licenseBackdrop").addEventListener("click", () => setLicenseOpen(false));

// Settings sheet bindings
document.getElementById("sheetClose").addEventListener("click", () => setSettingsOpen(false));
document.getElementById("sheetBackdrop").addEventListener("click", () => setSettingsOpen(false));

document.getElementById("segTheme").addEventListener("click", e => {
  const btn = e.target.closest("button[data-theme-mode]");
  if (!btn) return;
  state.settings.theme = btn.dataset.themeMode;
  postHost({ type: "setTheme", mode: state.settings.theme });
  syncAppearanceAndControls();
});

function trySelectColumns(cols) {
  if (!Number.isFinite(cols) || cols < MIN_COLS) return;
  if (!state.license?.isPro && cols > FREE_MAX_COLS) {
    syncColumnSlider();
    showColProPrompt(cols);
    return;
  }
  document.getElementById("colProHint")?.classList.remove("show");
  if (state.settings.columns !== cols) {
    state.settings.columns = cols;
    postHost({ type: "setColumns", cols });
    layout();
  }
  syncColumnSlider();
}

document.getElementById("rngCols")?.addEventListener("input", e => {
  trySelectColumns(Number(e.currentTarget.value));
});

document.getElementById("colsMarks")?.addEventListener("click", e => {
  const sp = e.target.closest("span[data-cols]");
  if (!sp) return;
  trySelectColumns(Number(sp.dataset.cols));
});

let wtPostTimer = null;
document.getElementById("rngWidgetTrans")?.addEventListener("input", e => {
  const val = Math.max(0, Math.min(100, Math.round(Number(e.currentTarget.value) || 0)));
  state.settings.widgetTransparency = val;
  state.settings.widgetTransparent = val > 0;
  applyWidgetTransparency(val);
  if (wtPostTimer) clearTimeout(wtPostTimer);
  wtPostTimer = setTimeout(() => {
    wtPostTimer = null;
    postHost({ type: "setWidgetTransparency", value: val });
  }, 60);
});

document.getElementById("rngWidgetTrans")?.addEventListener("change", e => {
  if (wtPostTimer) { clearTimeout(wtPostTimer); wtPostTimer = null; }
  const val = Math.max(0, Math.min(100, Math.round(Number(e.currentTarget.value) || 0)));
  postHost({ type: "setWidgetTransparency", value: val });
});

document.querySelectorAll(".sw-row[data-bool]").forEach(row => {
  row.addEventListener("click", e => {
    if (e.target.closest(".help-tip")) {
      e.stopPropagation();
      return;
    }
    const key = row.dataset.bool;
    state.settings[key] = !state.settings[key];
    postHost({ type: "setBool", key, value: state.settings[key] });
    syncAppearanceAndControls();
  });
});

function syncNotificationControls() {
  const enabled = state.settings.notificationsEnabled !== false;
  document.getElementById("swNotifyEnabled")?.classList.toggle("on", enabled);
  document.getElementById("ntfOpts")?.classList.toggle("is-disabled", !enabled);

  const pos = String(state.settings.notificationPosition || "TopRight").toLowerCase() === "bottomright"
    ? "BottomRight"
    : "TopRight";
  document.querySelectorAll("#segNotifyPos button").forEach(b =>
    b.classList.toggle("on", b.dataset.pos === pos));

  const dur = Math.max(0, Math.min(31, Math.round(Number(state.settings.notificationDurationSeconds ?? 5))));
  const lblDur = document.getElementById("lblNotifyDurVal");
  if (lblDur) lblDur.textContent = dur >= 31 ? "手动关闭" : `${dur} 秒`;
  const rngDur = document.getElementById("rngNotifyDur");
  if (rngDur) {
    if (Number(rngDur.value) !== dur) rngDur.value = String(dur);
    rngDur.style.setProperty("--pct", `${((dur / 31) * 100).toFixed(1)}%`);
  }

  document.getElementById("swNotifyDetail")?.classList.toggle("on", state.settings.notificationShowDetails !== false);
}

document.getElementById("segNotifyPos")?.addEventListener("click", e => {
  const btn = e.target.closest("button[data-pos]");
  if (!btn) return;
  state.settings.notificationPosition = btn.dataset.pos;
  postHost({ type: "setNotificationPosition", position: btn.dataset.pos });
  syncNotificationControls();
});

let ntfDurTimer = null;
document.getElementById("rngNotifyDur")?.addEventListener("input", e => {
  const sec = Math.max(0, Math.min(31, Math.round(Number(e.currentTarget.value) || 0)));
  state.settings.notificationDurationSeconds = sec;
  syncNotificationControls();
  if (ntfDurTimer) clearTimeout(ntfDurTimer);
  ntfDurTimer = setTimeout(() => {
    ntfDurTimer = null;
    postHost({ type: "setNotificationDuration", seconds: sec });
  }, 60);
});

document.getElementById("rngNotifyDur")?.addEventListener("change", e => {
  if (ntfDurTimer) { clearTimeout(ntfDurTimer); ntfDurTimer = null; }
  const sec = Math.max(0, Math.min(31, Math.round(Number(e.currentTarget.value) || 0)));
  postHost({ type: "setNotificationDuration", seconds: sec });
});

document.getElementById("btnTestNotify")?.addEventListener("click", e => {
  e.stopPropagation();
  postHost({
    type: "notify",
    title: "MinusOne 通知预览",
    body: "专注计时与提醒事项到点后将以此样式弹出，不会打断当前输入焦点。",
    category: "focus",
    preview: true
  });
});

document.getElementById("rowStartup").addEventListener("click", () => {
  postHost({ type: "setStartup", enabled: !state.startupEnabled });
});

document.getElementById("segUpdateFreq")?.addEventListener("click", e => {
  const btn = e.target.closest("button[data-hours]");
  if (!btn) return;
  const hours = Number(btn.dataset.hours);
  if (![1, 12, 24].includes(hours)) return;
  state.settings.updateCheckIntervalHours = hours;
  postHost({ type: "setUpdateInterval", hours });
  syncUpdateControls();
});

document.getElementById("btnUpdAction")?.addEventListener("click", e => {
  const mode = e.currentTarget.dataset.mode || "check";
  if (mode === "install") {
    postHost({ type: "installUpdate" });
  } else {
    postHost({ type: "checkUpdateNow" });
  }
});

let fbResetTimer = null;
document.getElementById("btnFeedback")?.addEventListener("click", () => {
  postHost({ type: "openFeedback" });
  const sub = document.getElementById("fbSub");
  if (sub) {
    sub.textContent = "已复制环境与运行日志，正在打开 Gitee Issues...";
    sub.classList.add("copied");
    if (fbResetTimer) clearTimeout(fbResetTimer);
    fbResetTimer = setTimeout(() => {
      fbResetTimer = null;
      sub.textContent = "自动复制环境与运行日志，跳转至 Gitee Issues";
      sub.classList.remove("copied");
    }, 3200);
  }
});

// Pro 卡片有两份实例（设置页内嵌 + 弹层），用事件委托统一处理激活动作
document.addEventListener("click", e => {
  const btn = e.target.closest?.(".lic-activate");
  if (!btn) return;

  const card = btn.closest(".lic-card");
  const code = (card?.querySelector(".lic-input")?.value || "").trim();
  state.licenseMessage = null;
  postHost({ type: "activateLicense", code });
});

document.addEventListener("keydown", e => {
  if (e.key !== "Enter") return;
  const input = e.target.closest?.(".lic-input");
  if (!input) return;
  e.preventDefault();
  input.closest(".lic-card")?.querySelector(".lic-activate")?.click();
});

document.addEventListener("keydown", e => {
  if (e.key === "Escape") {
    if (state.licenseOpen) setLicenseOpen(false);
    else if (state.settingsOpen) setSettingsOpen(false);
    else if (state.editing) setEditing(false);
    else postHost({ type: "close" });
  }
});

// 1s clock ticker (skips work when panel is hidden)
setInterval(() => {
  if (!state.visible) return;
  mounted.forEach(ctrl => ctrl.tickClock?.());
}, 1000);

// 全局统一「样式 B」胶囊浮层提示（拦截并替代所有浏览器原生 title 样式 A）
(function installGlobalStyleBTooltip() {
  const tipEl = document.createElement("div");
  tipEl.className = "m1-tip";
  document.body.appendChild(tipEl);

  let activeTarget = null;
  let showTimer = null;

  function hideTip() {
    if (showTimer) { clearTimeout(showTimer); showTimer = null; }
    activeTarget = null;
    tipEl.classList.remove("show");
  }

  function resolveTipHost(node) {
    let cur = node;
    while (cur && cur !== document.body) {
      if (cur.nodeType === 1) {
        if (cur.hasAttribute("title")) {
          const val = cur.getAttribute("title");
          if (val) cur.dataset.m1Tip = val;
          cur.removeAttribute("title");
        }
        if (cur.dataset && cur.dataset.m1Tip) return cur;
      }
      cur = cur.parentNode;
    }
    return null;
  }

  function positionTip(el) {
    const rect = el.getBoundingClientRect();
    const tw = tipEl.offsetWidth || 120;
    const th = tipEl.offsetHeight || 26;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = rect.left + rect.width / 2 - tw / 2;
    left = Math.max(8, Math.min(vw - tw - 8, left));

    let top = rect.top - th - 6;
    if (top < 8) top = Math.min(vh - th - 8, rect.bottom + 6);

    tipEl.style.left = `${Math.round(left)}px`;
    tipEl.style.top = `${Math.round(top)}px`;
  }

  document.addEventListener("pointerover", e => {
    const host = resolveTipHost(e.target);
    if (!host) {
      hideTip();
      return;
    }
    if (host === activeTarget) return;
    hideTip();
    activeTarget = host;
    const text = host.dataset.m1Tip;
    if (!text) return;

    showTimer = setTimeout(() => {
      if (activeTarget !== host || !host.isConnected) return;
      tipEl.textContent = host.dataset.m1Tip || "";
      if (!tipEl.textContent) return;
      tipEl.classList.add("show");
      positionTip(host);
    }, 300);
  }, true);

  document.addEventListener("pointerout", e => {
    if (!activeTarget) return;
    if (!activeTarget.contains(e.relatedTarget)) hideTip();
  }, true);

  document.addEventListener("pointerdown", hideTip, true);
  window.addEventListener("blur", hideTip);
  window.addEventListener("scroll", hideTip, true);
})();

// Notify C# host that WebUI is ready
mountLicenseCards();
postHost({ type: "ready" });
