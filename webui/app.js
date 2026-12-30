import { bindLayoutReset } from "./layout-reset.js";
import { syncNotifyPosition } from "./notify-position.js";
import { glassBackground } from "./glass.js";
import { bindWidgetBackground, trackBlurRegions } from "./widget-blur.js";
import { createPluginSettings } from "./plugin-settings.js";
import { createAgendaEditor, indexAgenda } from "./agenda.js";
import {
  getLanguage,
  setLanguage,
  onLanguageChange,
  t,
  getPluginLocalizedMeta,
  installDomTranslator,
  translateDom,
  populateLanguageSelect,
  getOriginalAttr,
  setTranslatableAttr
} from "./i18n.js";
import {
  NTF_CATEGORY_LABELS,
  NTF_CATEGORY_ICONS,
  normalizeNotificationCategory,
  escapeNtfHtml,
  formatNtfTimeHm,
  renderCollapsedGroupCardHtml as renderSharedCollapsedCardHtml,
  updateLyricLine,
  renderExpandedItemCardHtml as renderSharedExpandedItemCardHtml
} from "./ntf-template.js";

const UNIT = 148;
const GAP = 16;
const HALF_ROW = (UNIT - GAP) / 2; // 66px -> 2 Slim capsules = 1 Small (148px)
const PAD = 22;
const PAD_TOP = 12;
const PAD_BOTTOM = 12;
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

// 兼容旧版 settings.json 中未带 plugin. 前缀的内置组件 ID
const LEGACY_WIDGET_TYPE_MAP = {
  clock:    "plugin.clock",
  weather:  "plugin.weather",
  sysmon:   "plugin.sysmon",
  calendar: "plugin.calendar",
  battery:  "plugin.battery",
  focus:    "plugin.focus",
  notes:    "plugin.notes"
};

function normalizeWidgetTypeId(typeId) {
  return LEGACY_WIDGET_TYPE_MAP[typeId] || typeId;
}

const state = {
  settings: {
    columns: 4,
    independentSidebar: true,
    sidebarColumns: 2,
    sidebarWidgets: [],
    theme: "System",
    language: "zh-CN",
    desktopAlwaysVisible: true,
    rightEdgeFloatEnabled: true,
    hideEdgeIndicator: false,
    transparentBackground: true,
    autoHideOnMouseLeave: true,
    autoHideDelayMs: 400,
    metricsRefreshIntervalSec: 2,
    bottomBarMode: "always",
    editTriggerMode: "longPress",
    widgetResizeMode: "drag",
    widgetStackingEnabled: false,
    settingsSectionMode: "always",
    settingsOpenMode: "window",
    gameModeEnabled: true,
    widgetTransparent: true,
    widgetTransparency: 10,
    weatherLocationId: "101020100",
    weatherCityName: "上海",
    weatherParentCity: "上海",
    updateCheckIntervalHours: 1,
    autoUpdateEnabled: true,
    notificationsEnabled: true,
    takeoverSystemNotifications: true,
    notificationPosition: "TopRight",
    notificationDurationSeconds: 5,
    notificationMaxStackGroups: 2,
    notificationExpandMode: "single",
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
    media: { hasSession: false, title: "未在播放", artist: "", isPlaying: false, progressRatio: 0, positionSec: 0, durationSec: 0, positionText: "0:00", durationText: "0:00" },
    wifiConnected: true
  },
  cpuHistory: [14, 18, 16, 22, 20, 26, 22, 30, 26, 28, 24, 26]
};

// 逐个组件安全调用：单个组件抛异常不会中断其余组件刷新，并上报日志
function eachCtrl(cb) {
  mounted.forEach(ctrl => {
    try { cb(ctrl); } catch (err) {
      reportClientError(`widget:${ctrl?.typeId || "?"}`, err?.message || String(err), err?.stack);
    }
  });
}
function isCtrlHiddenInStack(ctrl) {
  if (state.editing || !isWidgetStackingEnabled()) return false;
  if (ctrl?.el?.classList?.contains("is-stack-leaving")) return false;
  if (ctrl?.el?.classList?.contains("is-stack-hidden")) return true;
  const inst = ctrl?.instance;
  if (!inst?.stackId) return false;
  return !inst.stackActive;
}
function eachActiveCtrl(cb) {
  mounted.forEach(ctrl => {
    try {
      if (isCtrlHiddenInStack(ctrl)) return;
      cb(ctrl);
    } catch (err) {
      reportClientError(`widget:${ctrl?.typeId || "?"}`, err?.message || String(err), err?.stack);
    }
  });
}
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
let lastContentH = UNIT;

const panel        = document.getElementById("panel");
const panelBody    = document.getElementById("panelBody");
const gridWrap     = document.getElementById("gridWrap");
const ntfHost      = document.getElementById("ntfHost");
const boardActions = document.getElementById("boardActions");
const wlibGrid     = document.getElementById("wlibGrid");
const resizeGrip   = document.getElementById("resizeGrip");
const resizeTip    = document.getElementById("resizeTip");
const sheet        = document.getElementById("sheet");
const licenseSheet = document.getElementById("licenseSheet");

const panelWidth = cols => cols * UNIT + (cols - 1) * GAP + PAD * 2;
const postHost = msg => {
  const invoke = window.__TAURI__?.core?.invoke || window.__TAURI_INTERNALS__?.invoke;
  if (invoke) {
    invoke("host_message", { msg }).catch(err => {
      if (msg?.type !== "clientError") {
        reportClientError("ipc:host_message", err?.message || String(err), err?.stack);
      }
    });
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
let wallpaperGeneration = 0;

function clearSlideTimers() {
  if (slideOutTimer) { clearTimeout(slideOutTimer); slideOutTimer = null; }
  if (slideInCleanupTimer) { clearTimeout(slideInCleanupTimer); slideInCleanupTimer = null; }
}

function runSlideIn() {
  resetPanelScrollIntent();
  const seq = ++slideAnimSeq;
  clearSlideTimers();
  state.visible = true;
  document.body.classList.remove("paused");
  syncObservedWidgets();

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
  hideQuickSettings();
  resetPanelScrollIntent();
  const seq = ++slideAnimSeq;
  clearSlideTimers();
  state.visible = false;
  setBottomBarPeek(false);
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
// 控制回执和定时刷新可能乱序到达，按采集顺序接受媒体状态。
function isCurrentMedia(media) {
  return !!media && (media.sampleSeq ?? 0) >= (state.telemetry.media?.sampleSeq ?? 0);
}

// 日历只访问提醒列表，日历订阅配置仍由原来的插件设置单独维护。
function saveReminders(config) {
  const pluginId = "plugin.reminders";
  if (!Array.isArray(config?.items)) return;
  postHost({ type: "savePluginConfig", pluginId, config, baseItems: state.pluginConfigs[pluginId]?.items ?? null });
  handleHostMessage({ type: "pluginConfigUpdated", pluginId, config: structuredClone(config) });
}

function handleHostMessage(msg) {
  if (!msg || !msg.type) return;

  switch (msg.type) {
    case "init": {
      state.settings = Object.assign(state.settings, msg.settings || {});
      state.effectiveTheme = msg.effectiveTheme || "dark";
      state.license = msg.license || state.license;
      usingSidebar = !msg.desktopResting && hasIndependentLayout();
      if (typeof msg.maxScreenColumns === "number" && msg.maxScreenColumns >= MIN_COLS) {
        state.maxScreenColumns = msg.maxScreenColumns;
      }
      state.startupEnabled = !!msg.startupEnabled;
      state.plugins = msg.plugins || [];
      state.pluginConfigs = Object.assign({}, msg.pluginConfigs || {});
      state.pluginSettingsGroups = msg.pluginSettingsGroups || [];
      state.widgetConfigs = Object.assign({}, msg.widgetConfigs || {});
      if (Array.isArray(state.settings[widgetKey()])) {
        state.settings[widgetKey()].forEach(w => {
          if (w && w.typeId) w.typeId = normalizeWidgetTypeId(w.typeId);
        });
      }
      for (const [legacyKey, pluginId] of Object.entries(LEGACY_WIDGET_TYPE_MAP)) {
        if (!state.pluginConfigs[pluginId] && state.widgetConfigs[legacyKey]) {
          state.pluginConfigs[pluginId] = state.widgetConfigs[legacyKey];
        }
      }
      if (msg.switches) state.switches = Object.assign({}, state.switches, msg.switches);
      state.switches.notificationsEnabled = state.settings.notificationsEnabled !== false;
      if (isCurrentMedia(msg.media)) state.telemetry.media = msg.media;
      if (Array.isArray(msg.bluetoothBatteries)) state.bluetoothBatteries = msg.bluetoothBatteries;
      if (Array.isArray(msg.clipboardItems)) state.clipboardItems = msg.clipboardItems;
      if (msg.fileDrop) state.fileDrop = msg.fileDrop;
      state.photos = msg.photos || [];
      state.photoFiles = Array.isArray(msg.photoFiles) ? msg.photoFiles : [];
      if (msg.weather) state.weather = msg.weather;
      if (msg.update) state.update = Object.assign({}, state.update, msg.update);
      state.sysNotifyAccessStatus = msg.sysNotifyAccessStatus || "unknown";
      document.body.dataset.overApp = msg.overApp ? "1" : "0";
      document.body.dataset.desktopResting = msg.desktopResting ? "1" : "0";
      if (msg.startHidden) {
        state.visible = false;
        document.body.classList.add("paused");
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
      if (!msg.overApp && panelBody) panelBody.style.setProperty("--scroll-y", `${panelBody.scrollTop}px`);
      break;

    case "clockChanged":
      runClock(true);
      break;

    case "occluded": {
      const pause = !!msg.occluded || !state.visible;
      document.body.classList.toggle("paused", pause);
      syncObservedWidgets();
      break;
    }

    case "desktopResting":
      document.body.dataset.desktopResting = msg.resting ? "1" : "0";
      syncActiveLayout();
      syncPanelLyrics();
      break;

    case "prepareElevateSlideIn": {
      resetPanelScrollIntent();
      const seq = ++slideAnimSeq;
      const elevateSeq = msg.seq;
      clearSlideTimers();

      // 冻结一切过渡动画，瞬时重置为右侧屏外纯透明隐藏态，杜绝旧桌面态材质渐变或残留弹层闪现
      document.body.classList.add("elevating-prep");
      setBottomBarPeek(false);
      if (state.editing) setEditing(false);
      if (state.settingsOpen) setSettingsOpen(false);
      if (state.licenseOpen) setLicenseOpen(false);
      if (typeof msg.overApp === "boolean") {
        document.body.dataset.overApp = msg.overApp ? "1" : "0";
      }
      document.body.dataset.desktopResting = "0";
      syncActiveLayout();
      syncPanelLyrics();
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
      // 在同一轮布局中撤掉侧滑位移、恢复桌面列数与材质，再读取卡片坐标。
      document.body.classList.add("elevating-prep");
      document.body.classList.remove("paused");
      document.body.dataset.desktopResting = "1";
      document.body.dataset.overApp = "0";
      panel.classList.remove("slide-anim", "slide-hidden");
      syncActiveLayout();
      syncPanelLyrics();
      panelBody.style.setProperty("--scroll-y", `${panelBody.scrollTop}px`);
      syncObservedWidgets();
      void panel.offsetWidth;
      widgetBlurRegions.flush();
      document.body.classList.remove("elevating-prep");
      break;

    case "slideIn":
      document.body.dataset.desktopResting = "0";
      syncActiveLayout();
      syncPanelLyrics();
      runSlideIn();
      break;

    case "slideOut":
      runSlideOut();
      break;

    case "appUsage":
      state.appUsage = msg.data;
      for (const ctrl of visibleUsageWidgets) ctrl.updateTelemetry?.();
      break;

    case "telemetry":
      if (msg.battery) Object.assign(state.telemetry.metrics ??= {}, msg.battery);
      if (msg.metrics) {
        state.telemetry.metrics = msg.metrics;
        if (state.cpuHistory.length >= 16) state.cpuHistory.shift();
        state.cpuHistory.push(Math.max(8, Math.min(100, msg.metrics.cpu || 8)));
      }
      if (isCurrentMedia(msg.media)) {
        const prevCover = state.telemetry.media?.coverDataUrl || null;
        const nextMedia = Object.assign({}, msg.media);
        if (nextMedia.coverUnchanged && !nextMedia.coverDataUrl && prevCover) {
          nextMedia.coverDataUrl = prevCover;
        }
        state.telemetry.media = nextMedia;
      }
      if (msg.switches) {
        state.switches = Object.assign({}, state.switches, msg.switches);
        state.switches.notificationsEnabled = state.settings.notificationsEnabled !== false;
        eachCtrl(ctrl => { if (ctrl.visible) ctrl.onSwitchesUpdated?.(state.switches); });
      }
      if (Array.isArray(msg.bluetoothBatteries)) state.bluetoothBatteries = msg.bluetoothBatteries;
      if (typeof msg.wifiConnected === "boolean") state.telemetry.wifiConnected = msg.wifiConnected;
      eachActiveCtrl(ctrl => {
        if (!ctrl.visible || ctrl.typeId === "plugin.appusage") return;
        if (ctrl.typeId === "plugin.shortcuts") return;
        if (ctrl.onAudioSpectrum ? !msg.media : !msg.metrics && !msg.bluetoothBatteries) return;
        ctrl.updateTelemetry?.(state.telemetry, state.cpuHistory);
      });
      break;

    case "themeChanged":
      state.effectiveTheme = msg.effectiveTheme || "dark";
      if (msg.selectedMode) state.settings.theme = msg.selectedMode;
      syncAppearanceAndControls();
      break;

    case "visibility":
      if (state.visible !== !!msg.visible) resetPanelScrollIntent();
      state.visible = !!msg.visible;
      document.body.classList.toggle("paused", !state.visible);
      if (!state.visible) {
        setEditing(false);
        setSettingsOpen(false);
      }
      syncObservedWidgets();
      break;

    case "toggleEdit":
      setEditing(!state.editing);
      break;

    case "openSettings":
      if (!msg.forcePanel && String(state.settings.settingsOpenMode || "window").toLowerCase() === "window") {
        openStandaloneSettings();
      } else {
        setSettingsOpen(true);
      }
      break;

    case "layoutRestoreFailed":
      layoutResetResult(false);
      break;
    case "settingsPatched":
      pluginSettings.receive(msg);
      if (msg.layoutRestored) layoutResetResult(true);
      if (msg.settings) {
        const prevStacking = !!state.settings.widgetStackingEnabled;
        // 只有显式恢复时才替换组件实例，普通设置变更保留编辑器对象。
        const { widgets, sidebarWidgets } = state.settings;
        state.settings = msg.layoutRestored
          ? { ...state.settings, ...msg.settings }
          : { ...state.settings, ...msg.settings, widgets, sidebarWidgets };
        syncActiveLayout(!!msg.layoutRestored);
        if (prevStacking && !state.settings.widgetStackingEnabled) {
          expandedStackId = null;
          state.settings[widgetKey()].forEach(w => {
            delete w.stackId;
            w.stackOrder = 0;
            w.stackActive = false;
          });
          persistWidgets();
        }
        syncAppearanceAndControls();
        syncNotificationGroupsViewportCap();
        refreshNotificationLayout();
      }
      break;

    case "closeSettings":
      if (state.settingsOpen) setSettingsOpen(false);
      if (state.licenseOpen) setLicenseOpen(false);
      break;

    case "startupState":
      state.startupEnabled = !!msg.enabled;
      syncAppearanceAndControls();
      break;

    case "pluginsUpdated": {
      const prevSig = (state.plugins || []).map(p => `${p.id}@${p.version}`).join("|");
      state.plugins = msg.plugins || [];
      state.pluginSettingsGroups = msg.pluginSettingsGroups || [];
      eachCtrl(syncSettingsGear);
      pluginSettings.render();
      const nextSig = state.plugins.map(p => `${p.id}@${p.version}`).join("|");
      if (state.editing && prevSig !== nextSig) {
        renderLibrary();
      }
      break;
    }

    case "licenseResult":
      state.license = msg.status || state.license;
      state.licenseMessage = { text: msg.message || "", ok: !!msg.ok };
      if (msg.ok) document.querySelectorAll(".lic-input").forEach(i => { i.value = ""; });
      syncAppearanceAndControls();
      break;

    case "weatherUpdated": {
      const active = state.pluginConfigs["plugin.weather"]?.locationId || state.settings.weatherLocationId;
      const location = msg.locationId || msg.weather?.locationId;
      if (location && location !== active) break;
      if (msg.weather) {
        state.weather = msg.weather;
      }
      eachCtrl(ctrl => ctrl.updateWeather?.(state.weather, {
        ok: msg.ok !== false,
        manual: !!msg.manual
      }));
      break;
    }

    case "weatherCities":
      pluginSettings.receive(msg);
      eachCtrl(ctrl => ctrl.onCityResults?.(msg.query || "", msg.cities || []));
      break;

    case "screenMetrics":
      if (typeof msg.maxScreenColumns === "number" && msg.maxScreenColumns >= MIN_COLS &&
          msg.maxScreenColumns !== state.maxScreenColumns) {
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
        eachCtrl(ctrl => { if (ctrl.visible) ctrl.updateBluetooth?.(state.bluetoothBatteries); });
      }
      break;

    case "systemSwitchesUpdated":
      if (msg.switches) state.switches = Object.assign({}, state.switches, msg.switches);
      if (typeof msg.notificationsEnabled === "boolean") {
        state.settings.notificationsEnabled = msg.notificationsEnabled;
        state.switches.notificationsEnabled = msg.notificationsEnabled;
        syncAppearanceAndControls();
      }
      eachCtrl(ctrl => ctrl.onSwitchesUpdated?.(state.switches, msg));
      break;

    case "lyricsResult":
      eachCtrl(ctrl => ctrl.onLyricsResult?.(msg));
      break;

    case "captureResult":
      eachCtrl(ctrl => {
        if (msg.instanceId && ctrl.instance.id !== msg.instanceId) return;
        ctrl.onCaptureResult?.(msg);
      });
      break;

    case "captureHotkey":
      eachCtrl(ctrl => ctrl.onCaptureHotkey?.(msg));
      break;

    case "audioSpectrum":
      if (Array.isArray(msg.bands)) {
        for (const ctrl of visibleMusic) ctrl.onAudioSpectrum(msg.bands);
      }
      break;

    case "quickLinkPicked":
      pluginSettings.receive(msg);
      if (!msg.request && msg.item) eachCtrl(ctrl => ctrl.onQuickLinkPicked?.(msg.item));
      break;

    case "photoFilesPicked":
      pluginSettings.receive(msg);
      state.photoFiles = Array.isArray(msg.files) ? msg.files : [];
      if (Array.isArray(msg.photos)) state.photos = msg.photos;
      eachCtrl(ctrl => ctrl.onPhotoFilesPicked?.(state.photoFiles, state.photos));
      break;

    case "clipboardUpdated":
      if (Array.isArray(msg.items)) {
        state.clipboardItems = msg.items;
        eachCtrl(ctrl => ctrl.onClipboardUpdated?.(state.clipboardItems));
      }
      break;

    case "clipboardCopied":
      eachCtrl(ctrl => ctrl.onClipboardCopied?.(msg));
      break;

    case "fileDropUpdated":
      pluginSettings.receive(msg);
      if (msg.fileDrop) {
        state.fileDrop = msg.fileDrop;
        eachCtrl(ctrl => ctrl.onFileDropUpdated?.(state.fileDrop));
      }
      break;

    case "pluginActionResult":
      pluginSettings.receive(msg);
      break;
    case "calendarIcsResult":
      eachCtrl(ctrl => ctrl.onCalendarIcsResult?.(msg));
      break;

    case "pluginSettingError":
      pluginSettings.receive(msg);
      break;
    case "pluginSwitchChanged":
    case "pluginConfigUpdated": {
      const id = msg.pluginId;
      const config = msg.type === "pluginSwitchChanged"
        ? { ...state.pluginConfigs[id], [msg.key]: msg.value }
        : msg.config;
      if (id && config) {
        state.pluginConfigs[id] = config;
        if (id === "plugin.music") syncPanelLyrics();
        pluginSettings.receive(msg);
        eachCtrl(ctrl => {
          if (ctrl.typeId === id) ctrl.onConfigUpdated?.(structuredClone(config));
          if (id === "plugin.reminders" && ctrl.typeId === "plugin.calendar") ctrl.onRemindersUpdated?.();
        });
      }
      break;
    }

    case "focusDeadlineFired":
      eachCtrl(ctrl => ctrl.onFocusDeadlineFired?.(msg));
      break;

    case "syncLyrics":
      panelLyrics = msg.group ? { ...panelLyrics, ...msg.group } : null;
      syncPanelLyrics(msg.group);
      break;
    case "pushNotification":
      enqueueInWindowNotification(msg);
      break;

    case "clearNotificationGroup":
      if (msg.key) dismissNotificationGroup(msg.key);
      break;

    case "systemNotifyAccessStatus":
      state.sysNotifyAccessStatus = msg.status || "unknown";
      syncTakeoverSysNtfSub();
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

let diagTelemetryCount = 0;
let diagLastTelemetryAt = 0;
window.__M1_DISPATCH__ = msg => {
  if (msg?.type === "telemetry" && msg.metrics) { diagTelemetryCount++; diagLastTelemetryAt = Date.now(); }
  try {
    handleHostMessage(msg);
  } catch (err) {
    reportClientError(`dispatch:${msg?.type || "?"}`, err?.message || String(err), err?.stack);
  }
};

window.chrome?.webview?.addEventListener("message", ev => handleHostMessage(ev.data));

// Mouse enter/leave forwarding for host right-edge keep-open & auto-hide
document.addEventListener("mouseenter", () => postHost({ type: "mouseEnter" }));
document.addEventListener("mouseleave", () => {
  isInsidePanelPointer = false;
  setBottomBarPeek(false);
  postHost({ type: "mouseLeave" });
});

/* ============================================================
   Pro 底部操作栏自动隐藏（浮现时底部小组件平滑上推避让，移走自动回落，零遮挡）
   ============================================================ */
let bottomBarPeekShown = false;
let dockAvoidShiftPx = 0;
let shouldDockFloatFixed = false;
let dockFloatSyncTimer = null;
let lastPointerClientX = null;
let lastPointerClientY = null;
let isInsidePanelPointer = false;

function clearDockFloatSyncTimer() {
  if (dockFloatSyncTimer) {
    clearTimeout(dockFloatSyncTimer);
    dockFloatSyncTimer = null;
  }
}

function flushPendingDockFloat() {
  if (!dockFloatSyncTimer) return;
  clearDockFloatSyncTimer();
  if (!bottomBarPeekShown && shouldDockFloatFixed && isBottomBarAutoHideActive() && !state.editing) {
    panel.dataset.dockFloat = "1";
    boardActions?.style.removeProperty("top");
  }
}

function isBottomBarAutoHideActive() {
  return !!state.license?.isPro && String(state.settings.bottomBarMode || "always") === "autoHide";
}

function getLogicalVisibleWidgetRects(pbRect) {
  if (!gridWrap || !lastPlacements.length) return [];
  const gwRect = gridWrap.getBoundingClientRect();
  const topOffset = getNotificationTopOffset();
  const visRects = [];
  for (const p of lastPlacements) {
    const ctrl = mounted.get(p.inst.id);
    if (!ctrl?.el) continue;
    const uTop = gwRect.top + topOffset + p.top;
    const uBottom = uTop + p.height;
    if (uBottom > pbRect.top + 8 && uTop < pbRect.bottom - 8) {
      visRects.push({ el: ctrl.el, uTop, uBottom });
    }
  }
  return visRects;
}

function computeNeededDockAvoidShiftPx() {
  if (!bottomBarPeekShown || !isBottomBarAutoHideActive() || state.editing || panel?.dataset.dockFloat !== "1" || !panelBody || !gridWrap) {
    return 0;
  }
  const pbRect = panelBody.getBoundingClientRect();
  const visRects = getLogicalVisibleWidgetRects(pbRect);
  let maxUnshiftedBottom = -Infinity;
  for (const r of visRects) {
    if (r.uBottom > maxUnshiftedBottom) maxUnshiftedBottom = r.uBottom;
  }
  if (!Number.isFinite(maxUnshiftedBottom)) return 0;
  const safeBottom = pbRect.bottom - 56;
  return maxUnshiftedBottom > safeBottom
    ? Math.min(360, Math.ceil(maxUnshiftedBottom - safeBottom))
    : 0;
}

function syncDockAvoidOffset() {
  const nextShift = computeNeededDockAvoidShiftPx();
  if (nextShift > 0 && panelBody && gridWrap) {
    const pbRect = panelBody.getBoundingClientRect();
    const gwRect = gridWrap.getBoundingClientRect();
    const topOffset = getNotificationTopOffset();
    const holdThreshold = pbRect.bottom - 8;
    for (const p of lastPlacements) {
      const uTop = gwRect.top + topOffset + p.top;
      const shouldHold = uTop >= holdThreshold;
      const el = mounted.get(p.inst.id)?.el;
      if (el) el.classList.toggle("dock-avoid-hold", shouldHold);
      if (p.stackId) {
        const pair = stackDecks.get(p.stackId);
        if (pair) {
          pair.deckEl.classList.toggle("dock-avoid-hold", shouldHold);
          pair.hudEl.classList.toggle("dock-avoid-hold", shouldHold);
        }
      }
    }
  } else {
    mounted.forEach(ctrl => ctrl?.el?.classList.remove("dock-avoid-hold"));
    stackDecks.forEach(pair => {
      pair.deckEl.classList.remove("dock-avoid-hold");
      pair.hudEl.classList.remove("dock-avoid-hold");
    });
  }
  dockAvoidShiftPx = nextShift;
  panel?.style.setProperty("--dock-avoid-y", nextShift > 0 ? `-${nextShift}px` : "0px");
}

function setBottomBarPeek(show) {
  const next = !!show;
  if (bottomBarPeekShown === next) return;
  clearDockFloatSyncTimer();
  bottomBarPeekShown = next;
  if (next && shouldDockFloatFixed && isBottomBarAutoHideActive() && !state.editing) {
    panel.dataset.dockFloat = "1";
    boardActions?.style.removeProperty("top");
  }
  boardActions?.classList.toggle("peek-show", next);
  syncDockAvoidOffset();
}

function updateBoardActionsPosition() {
  if (!boardActions) return;
  clearDockFloatSyncTimer();
  const totalTopH = getEffectiveContentBottomH();
  if (!isBottomBarAutoHideActive() || state.editing) {
    shouldDockFloatFixed = false;
    panel.dataset.dockFloat = "0";
    boardActions.style.top = `${totalTopH + ACT_GAP}px`;
    syncDockAvoidOffset();
    return;
  }

  const viewH = Math.max(UNIT, (panelBody?.clientHeight || window.innerHeight || 800) - PAD_TOP - PAD_BOTTOM);
  shouldDockFloatFixed = totalTopH + ACT_H + 18 > viewH;

  if (!shouldDockFloatFixed) {
    panel.dataset.dockFloat = "0";
    boardActions.style.top = `${totalTopH + 10}px`;
    syncDockAvoidOffset();
    if (isInsidePanelPointer && lastPointerClientX !== null && lastPointerClientY !== null) {
      evaluateBottomBarHover(lastPointerClientX, lastPointerClientY);
    }
  } else {
    const wasPeekShown = bottomBarPeekShown;
    const wasDockFloatZero = panel.dataset.dockFloat !== "1";
    if (isInsidePanelPointer && lastPointerClientX !== null && lastPointerClientY !== null) {
      evaluateBottomBarHover(lastPointerClientX, lastPointerClientY);
    }
    if (bottomBarPeekShown) {
      panel.dataset.dockFloat = "1";
      boardActions.style.removeProperty("top");
    } else if (wasPeekShown && wasDockFloatZero) {
      // 刚从底部流式可见态被新通知下推收起：让按钮栏跟随小组件同步下推淡出，淡出结束后立即切回 fixed，绝不撑高滚动区预留空白
      panel.dataset.dockFloat = "0";
      boardActions.style.top = `${totalTopH + 10}px`;
      dockFloatSyncTimer = setTimeout(() => {
        dockFloatSyncTimer = null;
        if (!bottomBarPeekShown && shouldDockFloatFixed && isBottomBarAutoHideActive() && !state.editing) {
          panel.dataset.dockFloat = "1";
          boardActions?.style.removeProperty("top");
        }
      }, 190);
    } else {
      panel.dataset.dockFloat = "1";
      boardActions.style.removeProperty("top");
    }
    syncDockAvoidOffset();
  }
}

function evaluateBottomBarHover(clientX, clientY) {
  if (!isBottomBarAutoHideActive() || state.editing || state.settingsOpen || state.licenseOpen) {
    if (state.settingsOpen || state.licenseOpen) setBottomBarPeek(false);
    return;
  }
  if (!panelBody || !gridWrap || !Number.isFinite(clientX) || !Number.isFinite(clientY)) return;
  const pbRect = panelBody.getBoundingClientRect();
  if (clientX < pbRect.left || clientX > pbRect.right || clientY < pbRect.top || clientY > pbRect.bottom) {
    setBottomBarPeek(false);
    return;
  }

  // 按目标逻辑布局坐标找出当前窗口可视区内最底部的那一行小组件区域（不受 .44s top 过渡动画滞后影响）
  const visRects = getLogicalVisibleWidgetRects(pbRect);
  let maxUnshiftedBottom = -Infinity;
  for (const r of visRects) {
    if (r.uBottom > maxUnshiftedBottom) maxUnshiftedBottom = r.uBottom;
  }

  if (!visRects.length || !Number.isFinite(maxUnshiftedBottom)) {
    setBottomBarPeek(false);
    return;
  }

  let minUnshiftedTop = Infinity;
  for (const r of visRects) {
    if (r.uBottom >= maxUnshiftedBottom - 22 && r.uTop < minUnshiftedTop) {
      minUnshiftedTop = r.uTop;
    }
  }
  const gwRect = gridWrap.getBoundingClientRect();
  const activeTop = bottomBarPeekShown ? Math.max(pbRect.top, minUnshiftedTop - dockAvoidShiftPx) : minUnshiftedTop;
  const activeBottom = bottomBarPeekShown
    ? (panel?.dataset.dockFloat === "1" ? pbRect.bottom : Math.min(pbRect.bottom, maxUnshiftedBottom + 10 + ACT_H + 12))
    : Math.min(pbRect.bottom, maxUnshiftedBottom + 12);
  const inBottomWidgetBand = Number.isFinite(minUnshiftedTop)
    && clientX >= gwRect.left
    && clientX <= gwRect.right
    && clientY >= activeTop
    && clientY <= activeBottom;
  setBottomBarPeek(inBottomWidgetBand);
}

panel?.addEventListener("pointermove", e => {
  isInsidePanelPointer = true;
  lastPointerClientX = e.clientX;
  lastPointerClientY = e.clientY;
  evaluateBottomBarHover(e.clientX, e.clientY);
}, { passive: true });

panel?.addEventListener("pointerdown", e => {
  isInsidePanelPointer = true;
  lastPointerClientX = e.clientX;
  lastPointerClientY = e.clientY;
}, { passive: true });

panel?.addEventListener("pointerleave", () => {
  isInsidePanelPointer = false;
  setBottomBarPeek(false);
}, { passive: true });

/* ============================================================
   零冲突滚动与静置后 1/2 轻柔磁吸（绝不与鼠标滚轮连续刻度抢占引发上下抖动）
   ============================================================ */
let scrollIdleTimer = null;
let scrollSettleSnapTimer = null;
let snapAnimRaf = 0;
let isSnapAnimating = false;
let isPanelPointerDown = false;
let lastUserWheelOrTouchAt = 0;
let lastPanelScrollAt = 0;
let needsUserScrollSnap = false;
let programmaticScrollGuardUntil = 0;
let lastClampedSnapTarget = -1;

function cancelSnapAnimation() {
  if (snapAnimRaf) {
    cancelAnimationFrame(snapAnimRaf);
    snapAnimRaf = 0;
  }
  isSnapAnimating = false;
  if (scrollSettleSnapTimer) {
    clearTimeout(scrollSettleSnapTimer);
    scrollSettleSnapTimer = null;
  }
}

// 窗口隐藏期间计时器和动画帧可能挂起，重新显示时保留当前位置。
function resetPanelScrollIntent() {
  cancelSnapAnimation();
  needsUserScrollSnap = false;
  isPanelPointerDown = false;
  lastClampedSnapTarget = -1;
  programmaticScrollGuardUntil = 0;
  clearTimeout(scrollIdleTimer);
  scrollIdleTimer = null;
  panel.classList.remove("is-scrolling");
}

function scheduleSettledRowSnap(delayMs = 360) {
  if (scrollSettleSnapTimer) clearTimeout(scrollSettleSnapTimer);
  scrollSettleSnapTimer = setTimeout(() => {
    scrollSettleSnapTimer = null;
    performGentleRowSnap();
  }, delayMs);
}

function inspectInnerWidgetWheel(e) {
  if (state.editing || state.settingsOpen || state.licenseOpen) return "none";
  const target = e.target;
  if (!target || typeof target.closest !== "function") return "none";
  if (target.closest(".stk-hud, .stk-deck")) return "none";
  const widgetEl = target.closest(".widget");
  if (!widgetEl) return "none";

  if (target.closest(
    '[data-no-stack-wheel="1"], [data-wheel-active="1"], .mu-vol.open, .mu-off, .cal-ics-modal.open, .wx-search.open, input[type="range"]'
  )) {
    return "delegate";
  }

  let dy = e.deltaY;
  let dx = e.deltaX;
  if (e.deltaMode === 1) { dy *= 32; dx *= 32; }
  else if (e.deltaMode === 2) { dy *= 240; dx *= 240; }

  let node = target instanceof Element ? target : target.parentElement;
  while (node && node !== widgetEl && node !== document.body) {
    if (node.clientWidth > 0 && node.clientHeight > 0) {
      const cs = window.getComputedStyle(node);
      const oy = cs.overflowY;
      const ox = cs.overflowX;
      const canScrollY = (oy === "auto" || oy === "scroll" || node.tagName === "TEXTAREA") &&
        (node.scrollHeight > node.clientHeight + 1);
      const canScrollX = (ox === "auto" || ox === "scroll") &&
        (node.scrollWidth > node.clientWidth + 1);

      if (canScrollY) {
        const atTop = node.scrollTop <= 0.5;
        const atBottom = node.scrollTop + node.clientHeight >= node.scrollHeight - 1;
        if ((dy < -0.1 && atTop) || (dy > 0.1 && atBottom)) {
          return "boundary-lock";
        }
        return "delegate";
      }
      if (canScrollX) {
        const delta = Math.abs(dx) > Math.abs(dy) ? dx : dy;
        const atLeft = node.scrollLeft <= 0.5;
        const atRight = node.scrollLeft + node.clientWidth >= node.scrollWidth - 1;
        if ((delta < -0.1 && atLeft) || (delta > 0.1 && atRight)) {
          return "boundary-lock";
        }
        return "delegate";
      }
    }
    node = node.parentElement;
  }
  return "none";
}

const delegatedWheels = new WeakSet();
panelBody?.addEventListener("wheel", e => {
  const innerWheel = inspectInnerWidgetWheel(e);
  if (innerWheel === "boundary-lock") {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    cancelLongPressEdit();
    return;
  }
  if (innerWheel === "delegate") {
    delegatedWheels.add(e);
    cancelLongPressEdit();
    return;
  }
  const hitStackId = resolveWheelStackId(e);
  if (!hitStackId) return;
  e.preventDefault();
  e.stopPropagation();
  e.stopImmediatePropagation();
  cancelLongPressEdit();
  handleStackWheelEvent(e, hitStackId);
}, { capture: true, passive: false });

panelBody?.addEventListener("wheel", e => {
  flushPendingDockFloat();
  if (bottomBarPeekShown) setBottomBarPeek(false);
  // 捕获阶段已检查内层滚动区，避免重复读取布局和样式。
  if (delegatedWheels.has(e)) return;
  lastUserWheelOrTouchAt = performance.now();
  cancelSnapAnimation();
  if (!state.editing) {
    needsUserScrollSnap = true;
    lastClampedSnapTarget = -1;
    scheduleSettledRowSnap(380);
  }
}, { passive: true });

panelBody?.addEventListener("pointerdown", () => {
  isPanelPointerDown = true;
  lastUserWheelOrTouchAt = performance.now();
  lastClampedSnapTarget = -1;
  cancelSnapAnimation();
}, { passive: true });

window.addEventListener("pointerup", () => {
  if (!isPanelPointerDown) return;
  isPanelPointerDown = false;
  if (!state.editing && needsUserScrollSnap) scheduleSettledRowSnap(280);
}, { passive: true });

window.addEventListener("pointercancel", () => {
  isPanelPointerDown = false;
}, { passive: true });

panelBody?.addEventListener("touchmove", () => {
  lastUserWheelOrTouchAt = performance.now();
  cancelSnapAnimation();
  if (!state.editing) {
    needsUserScrollSnap = true;
    lastClampedSnapTarget = -1;
  }
}, { passive: true });

function animateSnapTo(targetTop) {
  if (!panelBody) return;
  cancelSnapAnimation();
  const dpr = window.devicePixelRatio || 1;
  const roundPx = v => Math.round(v * dpr) / dpr;
  const startTop = panelBody.scrollTop;
  const delta = targetTop - startTop;
  if (Math.abs(delta) <= 2.2) {
    needsUserScrollSnap = false;
    programmaticScrollGuardUntil = performance.now() + 200;
    if (Math.abs(delta) > 0.5) {
      panelBody.scrollTop = roundPx(targetTop);
    }
    return;
  }
  isSnapAnimating = true;
  needsUserScrollSnap = false;
  const dur = Math.min(210, Math.max(125, Math.abs(delta) * 1.1));
  const t0 = performance.now();

  const step = now => {
    if (!isSnapAnimating || !panelBody) return;
    const p = Math.min(1, (now - t0) / dur);
    const ease = 1 - Math.pow(1 - p, 3);
    panelBody.scrollTop = roundPx(startTop + delta * ease);
    if (p < 1) {
      snapAnimRaf = requestAnimationFrame(step);
    } else {
      const snappedTarget = roundPx(targetTop);
      panelBody.scrollTop = snappedTarget;
      snapAnimRaf = 0;
      programmaticScrollGuardUntil = performance.now() + 260;
      const actualTop = panelBody.scrollTop;
      if (Math.abs(actualTop - snappedTarget) > 0.75) {
        lastClampedSnapTarget = Math.round(snappedTarget);
      } else {
        lastClampedSnapTarget = -1;
      }
      requestAnimationFrame(() => {
        isSnapAnimating = false;
        updateExpandedNotificationStickyAndFade();
      });
    }
  };
  snapAnimRaf = requestAnimationFrame(step);
}

function hasExpandedNotificationGroup() {
  return !state.editing && ntfGroups.some(g => !g.closing && g.expanded && g.items.length > 1);
}

function collectNotificationSnapStops(maxScroll) {
  const stopSet = new Set([0]);
  if (!ntfHost) return [0];
  const hostTop = ntfHost.offsetTop || 0;
  for (const g of ntfGroups) {
    if (g.closing || !g.el) continue;
    const groupTop = hostTop + getGroupOffsetInHost(g);
    if (groupTop >= 0 && groupTop <= maxScroll) {
      stopSet.add(Math.round(groupTop));
    }
    if (g.expanded && g.items.length > 1) {
      const cards = g.el.querySelectorAll(".ntf-expand-list .ntf-card");
      for (const card of cards) {
        const stop = Math.round(groupTop + (card.offsetTop || 0));
        if (stop >= 0 && stop <= maxScroll) {
          stopSet.add(stop);
        }
      }
    }
  }
  const topOffset = getNotificationTopOffset();
  if (topOffset > 0 && topOffset <= maxScroll) {
    stopSet.add(Math.round(topOffset));
  }
  return [...stopSet].sort((a, b) => a - b);
}

function performGentleRowSnap() {
  if (!panelBody || state.editing || isSnapAnimating || isPanelPointerDown || !needsUserScrollSnap) return;
  const now = performance.now();
  if (now < programmaticScrollGuardUntil) {
    needsUserScrollSnap = false;
    return;
  }
  const sinceInput = now - lastUserWheelOrTouchAt;
  const sinceScroll = now - lastPanelScrollAt;
  // 必须等滚轮输入与浏览器惯性滚动彻底静止后再轻柔磁吸，杜绝滚动途中抢占抖动
  if (sinceInput < 340 || sinceScroll < 220) {
    const wait = Math.max(80, 350 - sinceInput, 230 - sinceScroll);
    scheduleSettledRowSnap(wait);
    return;
  }

  const maxScroll = Math.max(0, panelBody.scrollHeight - panelBody.clientHeight);
  if (maxScroll <= 2.5) {
    needsUserScrollSnap = false;
    return;
  }
  const cur = panelBody.scrollTop;
  if (cur <= 2.5 || cur >= maxScroll - 2.5) {
    needsUserScrollSnap = false;
    return;
  }

  // 有展开通知时，窗口内吸附不再按小组件行高，而是按顶部单条通知消息对齐吸附
  if (hasExpandedNotificationGroup()) {
    const ntfStops = collectNotificationSnapStops(maxScroll);
    const lastNtfStop = ntfStops[ntfStops.length - 1] ?? 0;
    if (cur > lastNtfStop + 1) {
      needsUserScrollSnap = false;
      return;
    }

    let s0 = 0;
    let s1 = lastNtfStop;
    for (let i = 0; i < ntfStops.length - 1; i++) {
      if (cur >= ntfStops[i] && cur <= ntfStops[i + 1]) {
        s0 = ntfStops[i];
        s1 = ntfStops[i + 1];
        break;
      }
    }
    const span = s1 - s0;
    if (span <= 2.5) {
      needsUserScrollSnap = false;
      return;
    }
    const cardGap = 8;
    const halfThreshold = span > cardGap * 2 ? (span - cardGap) * 0.5 : span * 0.5;
    const target = (cur - s0) < halfThreshold ? s0 : s1;
    if (
      Math.abs(target - cur) > 2 &&
      !(lastClampedSnapTarget >= 0 && Math.abs(target - lastClampedSnapTarget) <= 3)
    ) {
      animateSnapTo(target);
    } else {
      needsUserScrollSnap = false;
    }
    return;
  }

  const stopSet = new Set([0, maxScroll]);
  const topOffset = getNotificationTopOffset();
  for (const p of lastPlacements) {
    const actualTop = p.top + topOffset;
    if (actualTop >= 0 && actualTop <= maxScroll) stopSet.add(actualTop);
  }
  const sorted = [...stopSet].sort((a, b) => a - b);

  let s0 = 0;
  let s1 = maxScroll;
  for (let i = 0; i < sorted.length - 1; i++) {
    if (cur >= sorted[i] && cur <= sorted[i + 1]) {
      s0 = sorted[i];
      s1 = sorted[i + 1];
      break;
    }
  }
  const span = s1 - s0;
  if (span <= 2.5) {
    needsUserScrollSnap = false;
    return;
  }

  // 以顶部正在隐藏的小组件本体高度（扣除行间距 GAP）的严格 1/2 为分界：无中间死区
  const halfThreshold = span > GAP * 2 ? (span - GAP) * 0.5 : span * 0.5;
  const target = (cur - s0) < halfThreshold ? s0 : s1;

  if (
    Math.abs(target - cur) > 2 &&
    !(lastClampedSnapTarget >= 0 && Math.abs(target - lastClampedSnapTarget) <= 3)
  ) {
    animateSnapTo(target);
  } else {
    needsUserScrollSnap = false;
  }
}

panelBody?.addEventListener("scroll", () => {
  const now = performance.now();
  const inProgrammaticGuard = isSnapAnimating || now < programmaticScrollGuardUntil;
  if (!inProgrammaticGuard) {
    lastPanelScrollAt = now;
  }
  if (!panel.classList.contains("is-scrolling")) panel.classList.add("is-scrolling");
  if (scrollIdleTimer) clearTimeout(scrollIdleTimer);
  scrollIdleTimer = setTimeout(() => {
    scrollIdleTimer = null;
    if (!isSnapAnimating) {
      panel.classList.remove("is-scrolling");
      updateExpandedNotificationStickyAndFade();
    }
  }, 240);

  updateExpandedNotificationStickyAndFade();
  if (bottomBarPeekShown) syncDockAvoidOffset();
  // 侧滑浮在其他应用上方时也要保持壁纸与滚动位置对齐。
  if (document.body.dataset.widgetGlass === "1" || (document.body.dataset.overApp !== "1" && state.settings.widgetTransparency > 0)) {
    panelBody.style.setProperty("--scroll-y", `${panelBody.scrollTop}px`);
  }

  if (!inProgrammaticGuard && !state.editing && needsUserScrollSnap) {
    scheduleSettledRowSnap(340);
  }
}, { passive: true });

// 全局统一点击按下微交互（快捷开关、快捷启动等所有可点击磁贴/按钮共享）
document.addEventListener("pointerdown", e => {
  const btn = e.target?.closest?.(".sc, .ql-tile, .m1-pressable");
  if (!btn || state.editing) return;
  btn.classList.remove("m1-pressed");
  void btn.offsetWidth;
  btn.classList.add("m1-pressed");
  clearTimeout(btn._m1PressTimer);
  btn._m1PressTimer = setTimeout(() => btn.classList.remove("m1-pressed"), 180);
}, true);

window.addEventListener("resize", () => {
  layout();
});

/* ============================================================
   In-Window Grouped Stacked Notifications (Pushes Widgets Down)
   ============================================================ */
const MAX_RETAINED_NTF_GROUPS = 48;
const ntfGroups = []; // [{ key, category, label, items: [{ id, title, body, createdAt }], expanded, hovered, elapsedMs, autoCloseMs, closing, el, summaryInner, expandInner }]
let ntfSeq = 0;
let ntfTickTimer = null;
let ntfMeasuredH = 0;
let ntfGroupsWrapEl = null;
let ntfGroupsViewportEl = null;
let ntfScrollThumbEl = null;
let ntfViewportSnapTimer = null;
let ntfViewportSnapRaf = 0;
let ntfClearBarEl = null;
let ntfBatchClearing = false;
let ntfAnimSyncTimer = null;

function resolveNotificationCategoryLabel(normCat, rawCat, customLabel) {
  const custom = String(customLabel || "").trim();
  if (custom) return custom;
  if (NTF_CATEGORY_LABELS[normCat]) return NTF_CATEGORY_LABELS[normCat];
  const pluginHit = (state.plugins || []).find(p => p.id === rawCat || p.id === normCat || p.id === `plugin.${normCat}`);
  if (pluginHit?.name) return pluginHit.name;
  return NTF_CATEGORY_LABELS.default;
}

function getAllowedNotificationDurationSec(rawSec) {
  const isPro = !!state.license?.isPro;
  const maxSec = isPro ? 31 : 5;
  const num = Number(rawSec);
  const base = Number.isFinite(num) ? Math.round(num) : 5;
  return Math.max(0, Math.min(maxSec, base));
}

function getAllowedMaxStackGroups(rawCnt) {
  if (!state.license?.isPro) return 2;
  const num = Number(rawCnt);
  const base = Number.isFinite(num) ? Math.round(num) : 2;
  return Math.max(2, Math.min(5, base));
}

function measureActiveNotificationsHeight() {
  if (!ntfHost || state.editing) return 0;
  const activeCount = ntfGroups.filter(g => !g.closing).length;
  if (!activeCount) return 0;
  return Math.max(0, Math.ceil(ntfHost.offsetHeight || 0));
}

function getNotificationTopOffset() {
  if (state.editing) return 0;
  return ntfMeasuredH > 0 ? ntfMeasuredH + GAP : 0;
}

function getEffectiveContentBottomH() {
  return getNotificationTopOffset() + lastContentH;
}

function getGroupOffsetInHost(grp) {
  if (!grp?.el || !ntfHost) return 0;
  const wrapTop = ntfGroupsWrapEl ? (ntfGroupsWrapEl.offsetTop || 0) : 0;
  const vpTop = ntfGroupsViewportEl ? (ntfGroupsViewportEl.offsetTop || 0) : 0;
  const vpScroll = ntfGroupsViewportEl ? (ntfGroupsViewportEl.scrollTop || 0) : 0;
  return wrapTop + vpTop + (grp.el.offsetTop || 0) - vpScroll;
}

function updateNotificationScrollThumb() {
  if (!ntfGroupsViewportEl || !ntfScrollThumbEl || !ntfGroupsWrapEl) return;
  const scrollable = ntfGroupsViewportEl.classList.contains("is-scrollable");
  const sh = ntfGroupsViewportEl.scrollHeight || 0;
  const ch = ntfGroupsViewportEl.clientHeight || 0;
  const maxScroll = Math.max(0, sh - ch);
  if (!scrollable || maxScroll <= 2) {
    ntfGroupsWrapEl.classList.remove("has-overflow");
    return;
  }
  ntfGroupsWrapEl.classList.add("has-overflow");
  const railH = Math.max(24, ch - 12);
  const thumbH = Math.max(18, Math.round((ch / sh) * railH));
  const travel = Math.max(0, railH - thumbH);
  const ratio = Math.min(1, Math.max(0, (ntfGroupsViewportEl.scrollTop || 0) / maxScroll));
  ntfScrollThumbEl.style.height = `${thumbH}px`;
  ntfScrollThumbEl.style.transform = `translate3d(0, ${(travel * ratio).toFixed(1)}px, 0)`;
}

function cancelNotificationViewportSnap() {
  if (ntfViewportSnapRaf) {
    cancelAnimationFrame(ntfViewportSnapRaf);
    ntfViewportSnapRaf = 0;
  }
  if (ntfViewportSnapTimer) {
    clearTimeout(ntfViewportSnapTimer);
    ntfViewportSnapTimer = null;
  }
}

function animateNotificationViewportTo(targetTop) {
  if (!ntfGroupsViewportEl) return;
  cancelNotificationViewportSnap();
  const startTop = ntfGroupsViewportEl.scrollTop || 0;
  const delta = targetTop - startTop;
  if (Math.abs(delta) <= 1) {
    ntfGroupsViewportEl.scrollTop = targetTop;
    updateNotificationScrollThumb();
    return;
  }
  const dur = Math.min(180, Math.max(110, Math.abs(delta) * 1.4));
  const t0 = performance.now();
  const step = now => {
    if (!ntfGroupsViewportEl) {
      ntfViewportSnapRaf = 0;
      return;
    }
    const p = Math.min(1, (now - t0) / dur);
    const ease = 1 - Math.pow(1 - p, 3);
    ntfGroupsViewportEl.scrollTop = startTop + delta * ease;
    updateNotificationScrollThumb();
    if (p < 1) {
      ntfViewportSnapRaf = requestAnimationFrame(step);
    } else {
      ntfGroupsViewportEl.scrollTop = targetTop;
      ntfViewportSnapRaf = 0;
      updateNotificationScrollThumb();
    }
  };
  ntfViewportSnapRaf = requestAnimationFrame(step);
}

function snapNotificationGroupsViewport() {
  if (!ntfGroupsViewportEl || !ntfGroupsViewportEl.classList.contains("is-scrollable")) return;
  const maxScroll = Math.max(0, ntfGroupsViewportEl.scrollHeight - ntfGroupsViewportEl.clientHeight);
  if (maxScroll <= 2) return;
  const cur = ntfGroupsViewportEl.scrollTop || 0;
  if (cur <= 1 || cur >= maxScroll - 1) return;

  const padTop = 6;
  const stops = new Set([0, maxScroll]);
  for (const g of ntfGroups) {
    if (g.closing || !g.el) continue;
    const st = Math.max(0, Math.min(maxScroll, Math.round((g.el.offsetTop || 0) - padTop)));
    stops.add(st);
  }
  const sorted = [...stops].sort((a, b) => a - b);
  let s0 = 0;
  let s1 = maxScroll;
  for (let i = 0; i < sorted.length - 1; i++) {
    if (cur >= sorted[i] && cur <= sorted[i + 1]) {
      s0 = sorted[i];
      s1 = sorted[i + 1];
      break;
    }
  }
  const span = s1 - s0;
  if (span <= 2) return;
  const target = (cur - s0) < span * 0.5 ? s0 : s1;
  if (Math.abs(target - cur) > 1) {
    animateNotificationViewportTo(target);
  }
}

function ensureNotificationGroupsViewport() {
  if (!ntfHost) return null;
  if (!ntfGroupsWrapEl) {
    ntfGroupsWrapEl = document.createElement("div");
    ntfGroupsWrapEl.id = "ntfGroupsWrap";
    ntfGroupsWrapEl.className = "ntf-groups-wrap";

    ntfGroupsViewportEl = document.createElement("div");
    ntfGroupsViewportEl.id = "ntfGroupsViewport";
    ntfGroupsViewportEl.className = "ntf-groups-viewport";

    const rail = document.createElement("div");
    rail.className = "ntf-scroll-rail";
    ntfScrollThumbEl = document.createElement("div");
    ntfScrollThumbEl.className = "ntf-scroll-thumb";
    rail.appendChild(ntfScrollThumbEl);

    ntfGroupsWrapEl.appendChild(ntfGroupsViewportEl);
    ntfGroupsWrapEl.appendChild(rail);

    ntfGroupsViewportEl.addEventListener("wheel", e => {
      if (!ntfGroupsViewportEl.classList.contains("is-scrollable")) return;
      e.stopPropagation();
      cancelNotificationViewportSnap();
      ntfViewportSnapTimer = setTimeout(() => {
        ntfViewportSnapTimer = null;
        snapNotificationGroupsViewport();
      }, 200);
    }, { passive: true });

    ntfGroupsViewportEl.addEventListener("scroll", () => {
      updateNotificationScrollThumb();
      if ((state.settings.widgetTransparency || 0) > 0 && ntfHost) {
        for (const g of ntfGroups) {
          if (!g.el) continue;
          const gOff = getGroupOffsetInHost(g);
          g.el.querySelectorAll(".ntf-card").forEach(card => {
            card.style.setProperty("--wx", `${PAD}px`);
            card.style.setProperty("--wy", `${PAD_TOP + gOff + (card.offsetTop || 0)}px`);
          });
        }
      }
    }, { passive: true });
  }
  if (!ntfGroupsWrapEl.parentNode) {
    ntfHost.prepend(ntfGroupsWrapEl);
  }
  return ntfGroupsViewportEl;
}

function syncNotificationGroupsViewportCap(forExpandedOverride = null) {
  if (!ntfGroupsViewportEl || !ntfGroupsWrapEl) return;
  const anyExpanded = typeof forExpandedOverride === "boolean"
    ? forExpandedOverride
    : hasExpandedNotificationGroup();
  const activeGroups = ntfGroups.filter(g => !g.closing && g.el);
  const visibleCap = getAllowedMaxStackGroups(state.settings.notificationMaxStackGroups);

  if (!anyExpanded && activeGroups.length > visibleCap) {
    let exactVisibleH = Math.max(0, visibleCap - 1) * 10;
    for (let i = 0; i < visibleCap; i++) {
      const g = activeGroups[i];
      const cardEl = g?.summaryInner?.querySelector(".ntf-card") || g?.el;
      const h = cardEl?.getBoundingClientRect?.().height || cardEl?.offsetHeight || 58;
      exactVisibleH += Math.max(54, h);
    }
    ntfGroupsViewportEl.classList.add("is-scrollable");
    ntfGroupsViewportEl.style.maxHeight = `${Math.ceil(exactVisibleH) + 10}px`;
    requestAnimationFrame(updateNotificationScrollThumb);
  } else {
    cancelNotificationViewportSnap();
    ntfGroupsViewportEl.classList.remove("is-scrollable");
    ntfGroupsWrapEl.classList.remove("has-overflow");
    ntfGroupsViewportEl.style.maxHeight = "";
    ntfGroupsViewportEl.scrollTop = 0;
  }
}

function syncNotificationClearBar() {
  if (!ntfHost) return;
  const hasActive = ntfGroups.some(g => !g.closing);
  if (!hasActive) {
    if (ntfClearBarEl) {
      ntfClearBarEl.remove();
      ntfClearBarEl = null;
    }
    if (ntfGroupsWrapEl && (!ntfGroupsViewportEl || !ntfGroupsViewportEl.children.length)) {
      ntfGroupsWrapEl.remove();
      ntfGroupsWrapEl = null;
      ntfGroupsViewportEl = null;
      ntfScrollThumbEl = null;
    }
    return;
  }
  ensureNotificationGroupsViewport();
  if (!ntfClearBarEl) {
    ntfClearBarEl = document.createElement("div");
    ntfClearBarEl.id = "ntfClearBar";
    ntfClearBarEl.className = "ntf-clear-bar";
    ntfClearBarEl.innerHTML = `<button type="button" class="ntf-clear-all-btn" id="btnNtfClearAll">一键清除</button>`;
    ntfClearBarEl.querySelector("#btnNtfClearAll").addEventListener("click", e => {
      e.stopPropagation();
      handleClearAllNotifications();
    });
  }
  ntfClearBarEl.classList.remove("is-fading");
  if (ntfHost.lastElementChild !== ntfClearBarEl) {
    ntfHost.appendChild(ntfClearBarEl);
  }
}

function updateExpandedNotificationStickyAndFade() {
  if (!ntfHost || !panelBody || state.editing) return;
  const scrollTop = panelBody.scrollTop || 0;
  const hostTop = ntfHost.offsetTop || 0;

  for (const grp of ntfGroups) {
    if (!grp.el) continue;
    const barEl = grp.el.querySelector(".ntf-grp-bar");
    const listEl = grp.el.querySelector(".ntf-expand-list");
    if (!barEl || !listEl) continue;

    if (grp.closing || !grp.expanded || grp.items.length <= 1) {
      barEl.classList.remove("is-stuck");
      listEl.style.webkitMaskImage = "";
      listEl.style.maskImage = "";
      continue;
    }

    const groupTop = hostTop + getGroupOffsetInHost(grp);
    const barH = barEl.offsetHeight || 26;
    const listOffsetInGroup = listEl.offsetTop || (barH + 8);
    const relScroll = scrollTop - groupTop;
    const barBottomInList = relScroll - (listOffsetInGroup - barH);

    barEl.classList.toggle("is-stuck", relScroll > 0.5);

    if (relScroll <= 0.5 || barBottomInList <= -6) {
      listEl.style.webkitMaskImage = "";
      listEl.style.maskImage = "";
      continue;
    }

    // 仅遮挡已滚入吸顶标题后方的区域，并在标题底边下方 6px 间隙内完成羽化，标题下方的卡片保持 100% 完整显示
    const p0 = Math.max(0, barBottomInList).toFixed(1);
    const p1 = Math.max(0, barBottomInList + 6).toFixed(1);
    const mask = p0 === p1
      ? ""
      : `linear-gradient(to bottom, transparent 0px, transparent ${p0}px, #000 ${p1}px, #000 100%)`;
    listEl.style.webkitMaskImage = mask;
    listEl.style.maskImage = mask;
  }
}

function refreshNotificationLayout(forcedNtfHeight = null) {
  syncNotificationGroupsViewportCap();
  ntfMeasuredH = typeof forcedNtfHeight === "number"
    ? Math.max(0, Math.ceil(forcedNtfHeight))
    : measureActiveNotificationsHeight();
  if (ntfHost) {
    ntfHost.style.top = "0px";
    for (const g of ntfGroups) {
      if (!g.el) continue;
      const gOff = getGroupOffsetInHost(g);
      g.el.querySelectorAll(".ntf-card").forEach(card => {
        card.style.setProperty("--wx", `${PAD}px`);
        card.style.setProperty("--wy", `${PAD_TOP + gOff + (card.offsetTop || 0)}px`);
      });
    }
  }
  layout(null, typeof forcedNtfHeight === "number" ? ntfMeasuredH : null);
  updateExpandedNotificationStickyAndFade();
  updateNotificationScrollThumb();
}

function ensureNotificationTicker() {
  // 窗口内通知数据常驻内存：不随悬停倒计时自动销毁，也不受「清理内存」影响，仅在用户手动关闭、点击打开对应应用或退出程序时释放。
  if (ntfTickTimer) {
    clearInterval(ntfTickTimer);
    ntfTickTimer = null;
  }
}

function trimExcessNotificationGroups(maxGroups = MAX_RETAINED_NTF_GROUPS) {
  // 仅保留安全上限防无限堆积；设置中的 2~5 组仅控制可见高度，绝不丢弃已有分组消息
  const ceiling = Math.max(MAX_RETAINED_NTF_GROUPS, Number(maxGroups) || MAX_RETAINED_NTF_GROUPS);
  const active = ntfGroups.filter(g => !g.closing && g.key !== "liveLyrics");
  while (active.length > ceiling) {
    const oldest = active.pop();
    if (oldest) dismissNotificationGroup(oldest.key);
  }
}

function dismissNotificationGroup(groupKey) {
  const grp = ntfGroups.find(g => g.key === groupKey && !g.closing);
  if (!grp) return;
  grp.closing = true;
  grp.el?.classList.add("is-closing");
  syncNotificationClearBar();
  refreshNotificationLayout();
  setTimeout(() => {
    grp.el?.remove();
    const idx = ntfGroups.indexOf(grp);
    if (idx >= 0) ntfGroups.splice(idx, 1);
    syncNotificationClearBar();
    refreshNotificationLayout();
  }, 260);
}

function dismissSingleNotificationItem(groupKey, itemId) {
  const grp = ntfGroups.find(g => g.key === groupKey && !g.closing);
  if (!grp) return;
  if (grp.items.length <= 1) {
    dismissNotificationGroup(groupKey);
    return;
  }
  // 精准定位当前可见容器内的卡片（避免命中折叠态 .ntf-summary-box 里的同 ID 卡片）
  const scope = (grp.expanded && grp.items.length > 1)
    ? (grp.expandInner || grp.el)
    : (grp.summaryInner || grp.el);
  const cardEl = scope?.querySelector(`.ntf-card[data-item-id="${itemId}"]`);
  if (cardEl?.classList.contains("is-slide-out-right")) return;
  if (cardEl) cardEl.classList.add("is-slide-out-right");
  // 若展开态仅剩 2 条，删掉 1 条后将自动收起为单条卡片，提前让顶部分类栏平滑淡出
  if (grp.expanded && grp.items.length === 2) {
    const barEl = grp.expandInner?.querySelector(".ntf-grp-bar");
    if (barEl) barEl.classList.add("is-fading");
  }
  setTimeout(() => {
    if (grp.closing) return;
    // FLIP First：记录所有留存卡片在删除重排前的屏幕纵向位置
    const prevCardTops = new Map();
    if (grp.expanded && grp.expandInner) {
      grp.expandInner.querySelectorAll(".ntf-card").forEach(c => {
        const cid = c.dataset.itemId;
        if (cid && cid !== itemId) {
          prevCardTops.set(cid, c.getBoundingClientRect().top);
        }
      });
    }

    grp.items = grp.items.filter(it => it.id !== itemId);
    if (!grp.items.length) {
      dismissNotificationGroup(groupKey);
      return;
    }

    if (grp.items.length === 1) {
      const survivor = grp.items[0];
      const prevTop = prevCardTops.get(survivor.id);
      grp.expanded = false;

      // 瞬间切至单条折叠态 DOM（跳过 0fr->1fr 顶部展开，避免空白闪烁和从上掉下）
      ntfHost.classList.add("ntf-no-anim");
      renderNotificationGroupDom(grp, true);
      void ntfHost.offsetHeight;
      ntfHost.classList.remove("ntf-no-anim");

      refreshNotificationLayout();

      // FLIP Invert & Play：将留存卡片从原位置自然平滑上移至顶部
      const newCard = grp.summaryInner?.querySelector(".ntf-card");
      if (newCard && typeof prevTop === "number") {
        const newTop = newCard.getBoundingClientRect().top;
        const deltaY = prevTop - newTop;
        if (Math.abs(deltaY) > 1) {
          grp.el.classList.add("is-flip-gliding");
          newCard.style.transition = "none";
          newCard.style.transform = `translate3d(0, ${deltaY.toFixed(1)}px, 0)`;
          void newCard.offsetHeight;
          newCard.style.transition = "transform .28s cubic-bezier(.22, 1, .36, 1)";
          newCard.style.transform = "translate3d(0, 0, 0)";
          setTimeout(() => {
            newCard.style.transition = "";
            newCard.style.transform = "";
            grp.el?.classList.remove("is-flip-gliding");
          }, 300);
        }
      }
    } else {
      renderNotificationGroupDom(grp);
      refreshNotificationLayout();

      // 展开态 3+ -> 2+：对下方留存卡片同样执行平滑上移 FLIP
      if (grp.expanded && grp.expandInner && prevCardTops.size) {
        const gliding = [];
        grp.expandInner.querySelectorAll(".ntf-card").forEach(c => {
          const prevTop = prevCardTops.get(c.dataset.itemId);
          if (typeof prevTop !== "number") return;
          const deltaY = prevTop - c.getBoundingClientRect().top;
          if (Math.abs(deltaY) > 1) {
            c.style.transition = "none";
            c.style.transform = `translate3d(0, ${deltaY.toFixed(1)}px, 0)`;
            gliding.push(c);
          }
        });
        if (gliding.length) {
          grp.el.classList.add("is-flip-gliding");
          void grp.expandInner.offsetHeight;
          for (const c of gliding) {
            c.style.transition = "transform .26s cubic-bezier(.22, 1, .36, 1)";
            c.style.transform = "translate3d(0, 0, 0)";
          }
          setTimeout(() => {
            for (const c of gliding) {
              c.style.transition = "";
              c.style.transform = "";
            }
            grp.el?.classList.remove("is-flip-gliding");
          }, 280);
        }
      }
    }
  }, 260);
}

function isMultiNotificationExpandAllowed() {
  return !!state.license?.isPro && String(state.settings.notificationExpandMode || "single").toLowerCase() === "multi";
}

function setNotificationGroupsExpandedState(updatesFn) {
  if (!ntfHost) return;
  const activeGroups = ntfGroups.filter(g => !g.closing && g.el);
  const prevStates = new Map(activeGroups.map(g => [g, g.el.classList.contains("is-expanded")]));

  updatesFn();

  // 先刷新内部内容，暂不改动 .is-expanded
  for (const g of activeGroups) {
    renderNotificationGroupDom(g, false);
  }

  // 借助 .ntf-no-anim 瞬间测得目标总高度，再恢复原态并触发平滑过渡
  const savedScrollTop = panelBody ? panelBody.scrollTop : 0;
  const prevAnyExpanded = activeGroups.some(g => !!prevStates.get(g));
  const nextAnyExpanded = activeGroups.some(g => g.expanded && g.items.length > 1);
  ntfHost.classList.add("ntf-no-anim");
  for (const g of activeGroups) {
    const nextExp = g.expanded && g.items.length > 1;
    g.el.classList.toggle("is-expanded", nextExp);
  }
  syncNotificationGroupsViewportCap(nextAnyExpanded);
  const targetH = measureActiveNotificationsHeight();
  for (const g of activeGroups) {
    g.el.classList.toggle("is-expanded", !!prevStates.get(g));
  }
  syncNotificationGroupsViewportCap(prevAnyExpanded);
  void ntfHost.offsetHeight;
  ntfHost.classList.remove("ntf-no-anim");
  void ntfHost.offsetHeight;

  for (const g of activeGroups) {
    const nextExp = g.expanded && g.items.length > 1;
    g.el.classList.add("is-grid-anim");
    g.el.classList.toggle("is-expanded", nextExp);
  }
  syncNotificationGroupsViewportCap(nextAnyExpanded);

  refreshNotificationLayout(targetH);
  if (panelBody && Math.abs(panelBody.scrollTop - savedScrollTop) > 1) {
    panelBody.scrollTop = savedScrollTop;
  }

  if (ntfAnimSyncTimer) clearTimeout(ntfAnimSyncTimer);
  ntfAnimSyncTimer = setTimeout(() => {
    ntfAnimSyncTimer = null;
    for (const g of ntfGroups) g.el?.classList.remove("is-grid-anim");
    refreshNotificationLayout();
  }, 360);
}

function collapseOtherNotificationGroups(exceptKey) {
  setNotificationGroupsExpandedState(() => {
    for (const g of ntfGroups) {
      if (g.key !== exceptKey && g.expanded && !g.closing) {
        g.expanded = false;
      }
    }
  });
}

function handleClearAllNotifications() {
  if (ntfBatchClearing) return;
  const active = ntfGroups.filter(g => !g.closing);
  if (!active.length) return;
  ntfBatchClearing = true;

  const expandedGroups = active.filter(g => g.expanded && g.items.length > 1);
  if (expandedGroups.length > 0) {
    // 有展开分组：仅清理展开的分组，从下到上挨个从左到右滑动消失
    const allCards = [];
    const groupMeta = [];
    for (const g of expandedGroups) {
      g.closing = true;
      const cards = Array.from(g.el?.querySelectorAll(".ntf-expand-box .ntf-card") || []);
      const bar = g.el?.querySelector(".ntf-grp-bar");
      groupMeta.push({ grp: g, bar, topCard: cards[0] || null });
      for (const c of cards) allCards.push(c);
    }

    const clearAllRemaining = expandedGroups.length === active.length;
    if (clearAllRemaining && ntfClearBarEl) {
      ntfClearBarEl.classList.add("is-fading");
    }

    const reversedCards = allCards.reverse();
    const stepMs = 55;
    reversedCards.forEach((card, idx) => {
      setTimeout(() => {
        card.classList.add("is-slide-out-right");
        for (const gm of groupMeta) {
          if (gm.topCard === card && gm.bar) {
            gm.bar.classList.add("is-fading");
          }
        }
      }, idx * stepMs);
    });

    const totalDelay = Math.max(0, reversedCards.length - 1) * stepMs + 270;
    setTimeout(() => {
      for (const g of expandedGroups) {
        g.el?.remove();
        const idx = ntfGroups.indexOf(g);
        if (idx >= 0) ntfGroups.splice(idx, 1);
      }
      ntfBatchClearing = false;
      syncNotificationClearBar();
      refreshNotificationLayout();
    }, totalDelay);
  } else {
    // 无展开分组：清理所有收起的分组，从下到上挨个从左到右滑动消失
    const targets = [...active];
    if (targets.some(g => g.key === "liveLyrics")) postHost({ type: "lyricsAction", close: true });
    for (const g of targets) g.closing = true;
    if (ntfClearBarEl) ntfClearBarEl.classList.add("is-fading");

    const reversedGroups = targets.slice().reverse();
    const stepMs = 65;
    reversedGroups.forEach((g, idx) => {
      setTimeout(() => {
        g.el?.classList.add("is-slide-out-right");
      }, idx * stepMs);
    });

    const totalDelay = Math.max(0, reversedGroups.length - 1) * stepMs + 270;
    setTimeout(() => {
      for (const g of targets) {
        g.el?.remove();
        const idx = ntfGroups.indexOf(g);
        if (idx >= 0) ntfGroups.splice(idx, 1);
      }
      ntfBatchClearing = false;
      syncNotificationClearBar();
      refreshNotificationLayout();
    }, totalDelay);
  }
}

function openAndClearAppGroup(grp) {
  if (!grp || !grp.appId) return;
  postHost({
    type: "openNotificationApp",
    appId: grp.appId,
    appName: grp.label || "",
    groupKey: grp.key
  });
  dismissNotificationGroup(grp.key);
}

function renderExpandedItemCardHtml(grp, item) {
  return renderSharedExpandedItemCardHtml(grp, item, state.settings.notificationShowDetails !== false);
}

function renderCollapsedGroupCardHtml(grp) {
  return renderSharedCollapsedCardHtml(grp, state.settings.notificationShowDetails !== false);
}

function ensureNotificationGroupStructure(grp) {
  if (grp.summaryInner && grp.expandInner) return;
  grp.el.innerHTML = `
    <div class="ntf-summary-box"><div class="ntf-box-inner ntf-summary-inner"></div></div>
    <div class="ntf-expand-box"><div class="ntf-box-inner"><div class="ntf-expand-inner"></div></div></div>`;
  grp.summaryInner = grp.el.querySelector(".ntf-summary-inner");
  grp.expandInner = grp.el.querySelector(".ntf-expand-inner");
}

function renderNotificationGroupDom(grp, applyExpandedClass = true) {
  if (!grp.el || !grp.items.length) return;
  ensureNotificationGroupStructure(grp);
  const count = grp.items.length;
  const expanded = grp.expanded && count > 1;

  grp.summaryInner.innerHTML = renderCollapsedGroupCardHtml(grp);

  if (count > 1) {
    const barHtml = `<div class="ntf-grp-bar">
      <span class="ntf-grp-name">${escapeNtfHtml(grp.label)}（${count}）</span>
      <div class="ntf-grp-acts">
        <button type="button" class="ntf-grp-btn" data-grp-act="collapse">收起</button>
      </div>
    </div>`;
    const cardsHtml = grp.items.map(it => renderExpandedItemCardHtml(grp, it)).join("");
    grp.expandInner.innerHTML = `${barHtml}<div class="ntf-expand-list">${cardsHtml}</div>`;
  } else if (applyExpandedClass || !grp.el.classList.contains("is-expanded")) {
    grp.expandInner.innerHTML = "";
  }

  if (applyExpandedClass) {
    grp.el.classList.toggle("is-expanded", expanded);
  }
}

function bindNotificationGroupEvents(grp) {
  const el = grp.el;
  if (!el) return;

  el.addEventListener("pointerenter", () => {
    grp.hovered = true;
  });
  el.addEventListener("pointerleave", () => {
    grp.hovered = false;
  });

  el.addEventListener("click", e => {
    e.stopPropagation();
    const grpAct = e.target.closest("button[data-grp-act]");
    if (grpAct) {
      if (grpAct.dataset.grpAct === "collapse") {
        setNotificationGroupsExpandedState(() => {
          grp.expanded = false;
        });
      }
      return;
    }

    const closeBtn = e.target.closest("button[data-ntf-x]");
    if (grp.key === "liveLyrics") {
      postHost({ type: "lyricsAction", close: !!closeBtn });
      return;
    }
    if (closeBtn) {
      if (!grp.expanded && grp.items.length > 1) {
        dismissNotificationGroup(grp.key);
      } else {
        dismissSingleNotificationItem(grp.key, closeBtn.dataset.ntfX);
      }
      return;
    }

    const card = e.target.closest(".ntf-card");
    if (!card) return;
    if (!grp.expanded && grp.items.length > 1) {
      if (grp.appId && e.target.closest(".ntf-badge")) {
        openAndClearAppGroup(grp);
        return;
      }
      setNotificationGroupsExpandedState(() => {
        if (!isMultiNotificationExpandAllowed()) {
          for (const g of ntfGroups) {
            if (g.key !== grp.key && g.expanded && !g.closing) {
              g.expanded = false;
            }
          }
        }
        grp.expanded = true;
        grp.elapsedMs = 0;
      });
    } else if (grp.appId) {
      openAndClearAppGroup(grp);
    } else {
      dismissSingleNotificationItem(grp.key, card.dataset.itemId);
    }
  });
}

// 面板隐藏时继续接收歌词增量和封面，切换模式无需等待换句，也不关闭独立横幅。
let panelLyrics = null;
function syncPanelLyrics(patch) {
  const live = ntfGroups.find(g => g.key === "liveLyrics" && !g.closing);
  const config = state.pluginConfigs["plugin.music"];
  const hidden = document.body.dataset.desktopResting === "1"
    ? config?.hideDesktopLyrics : config?.hideSidebarLyrics;
  if (hidden) {
    if (!live) return;
    live.el.remove();
    ntfGroups.splice(ntfGroups.indexOf(live), 1);
    syncNotificationClearBar();
    refreshNotificationLayout();
  } else if (!panelLyrics) {
    if (live) {
      live.el.classList.remove("is-entering");
      dismissNotificationGroup(live.key);
    }
  } else if (!live) {
    enqueueInWindowNotification({
      ...panelLyrics.items[0], groupKey: "liveLyrics", category: "music",
      categoryLabel: "播放", silent: true, liveGroup: panelLyrics
    });
  } else if (patch && !updateLyricLine(live.summaryInner, live, patch, state.settings.notificationShowDetails !== false)) {
    renderNotificationGroupDom(live);
  }
}

function enqueueInWindowNotification(msg) {
  if (!ntfHost) return;
  const rawCat = String(msg.category || "default").trim().toLowerCase() || "default";
  const normCat = normalizeNotificationCategory(rawCat);
  const cat = NTF_CATEGORY_ICONS[normCat] ? normCat : "default";
  const appId = msg.appId ? String(msg.appId).trim() : null;
  const appIcon = typeof msg.appIcon === "string" && msg.appIcon.startsWith("data:image/") ? msg.appIcon : null;
  const groupKey = (msg.groupKey && String(msg.groupKey).trim()) || (appId ? `sysapp:${appId.toLowerCase()}` : normCat);
  const label = resolveNotificationCategoryLabel(normCat, rawCat, msg.categoryLabel);
  const title = String(msg.title ?? "").trim() || (appId ? "" : "提醒");
  const body = String(msg.body || "时间到了").trim() || "时间到了";
  const createdAt = (typeof msg.createdAt === "number" && Number.isFinite(msg.createdAt) && msg.createdAt > 0)
    ? msg.createdAt
    : Date.now();

  const durSec = getAllowedNotificationDurationSec(msg.durationSeconds ?? state.settings.notificationDurationSeconds);
  const autoCloseMs = typeof msg.remainingMs === "number" && msg.remainingMs > 0
    ? Math.max(1000, Math.round(msg.remainingMs))
    : (durSec >= 31 ? null : (durSec <= 0 ? 750 : durSec * 1000));
  const silent = msg.silent === true;
  const isAbsorbed = !!msg.absorbed || silent;
  const vp = ensureNotificationGroupsViewport();
  if (!vp) return;

  const item = {
    id: `ntf_${++ntfSeq}`,
    title,
    body,
    createdAt
  };

  let grp = ntfGroups.find(g => g.key === groupKey && !g.closing);
  if (grp) {
    grp.label = label || grp.label;
    if (appId) grp.appId = appId;
    if (appIcon) grp.appIcon = appIcon;
    grp.items.unshift(item);
    grp.items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    if (grp.items.length > 64) grp.items.length = 64;
    grp.elapsedMs = 0;
    grp.autoCloseMs = autoCloseMs;
    const curIdx = ntfGroups.indexOf(grp);
    if (curIdx > 0) {
      ntfGroups.splice(curIdx, 1);
      ntfGroups.unshift(grp);
      if (grp.el && vp.firstChild !== grp.el) {
        vp.prepend(grp.el);
      }
    }
    renderNotificationGroupDom(grp);
  } else {
    const el = document.createElement("div");
    const enterCls = isAbsorbed && !msg.liveGroup ? "is-absorbed" : "is-entering";
    el.className = `ntf-group ${enterCls}`;
    el.dataset.groupKey = groupKey;
    grp = {
      key: groupKey,
      category: cat,
      label,
      appId,
      appIcon,
      items: [item],
      expanded: false,
      hovered: false,
      elapsedMs: 0,
      autoCloseMs,
      closing: false,
      el,
      summaryInner: null,
      expandInner: null
    };
    if (msg.liveGroup) Object.assign(grp, msg.liveGroup);
    ntfGroups.unshift(grp);
    renderNotificationGroupDom(grp);
    bindNotificationGroupEvents(grp);
    vp.prepend(el);
    setTimeout(() => el.classList.remove(enterCls), 400);
  }

  // 新通知置顶显示时，将分组滚动视口平滑回到顶部以展示最新分组
  if (!silent && vp.scrollTop > 2) {
    animateNotificationViewportTo(0);
  }

  trimExcessNotificationGroups(MAX_RETAINED_NTF_GROUPS);
  syncNotificationClearBar();
  refreshNotificationLayout();
  ensureNotificationTicker();

  if (!silent && panelBody && panelBody.scrollTop > 4 && !state.settingsOpen) {
    animateSnapTo(0);
  }
}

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

/* ============================================================
   Pro Widget Stacking State & Helpers
   ============================================================ */
let expandedStackId = null;
const stackDecks = new Map(); // stackId -> { deckEl, hudEl }
const stackZones = new Map(); // stackId -> zoneEl
const stackWheelStates = new Map(); // stackId -> { accum, lastEvtAt, lastSwitchAt }
const stackAnimTimers = new WeakMap(); // el -> timerId
let stackPersistTimer = null;

function clearStackCardAnim(el) {
  if (!el) return;
  const tid = stackAnimTimers.get(el);
  if (tid) {
    clearTimeout(tid);
    stackAnimTimers.delete(el);
  }
  el.classList.remove(
    "is-stack-leaving",
    "stk-leave-up",
    "stk-leave-down",
    "stk-enter-up",
    "stk-enter-down"
  );
}

function resolveWheelStackId(e) {
  if (state.editing || state.settingsOpen || state.licenseOpen || !isWidgetStackingEnabled()) {
    return null;
  }
  const target = e.target;
  if (target?.closest?.("#ntfHost, #sheet, #licenseSheet")) return null;

  // 1. DOM 命中：堆叠指示器、叠边或堆叠内卡片
  const hudOrDeck = target?.closest?.(".stk-hud, .stk-deck");
  const hudSid = hudOrDeck?.dataset?.stackId;
  if (hudSid && expandedStackId !== hudSid && getStackMembers(hudSid).length >= 2) {
    return hudSid;
  }
  const widgetEl = target?.closest?.(".widget");
  if (widgetEl?.dataset?.id) {
    const inst = state.settings[widgetKey()].find(w => w.id === widgetEl.dataset.id);
    if (inst?.stackId && expandedStackId !== inst.stackId && getStackMembers(inst.stackId).length >= 2) {
      return inst.stackId;
    }
  }

  // 2. 槽位几何兜底命中：覆盖切换动画位移/缩放空隙与底部叠边区域，杜绝穿透带动整个面板上下滑
  if (!gridWrap || !lastPlacements.length) return null;
  const cx = e.clientX;
  const cy = e.clientY;
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null;
  const gwRect = gridWrap.getBoundingClientRect();
  const topOffset = getNotificationTopOffset();
  for (const p of lastPlacements) {
    if (!p.stackId || p.expanded || p.members.length < 2) continue;
    const deckEl = stackDecks.get(p.stackId)?.deckEl;
    const shiftY = deckEl?.classList.contains("dock-avoid-hold") ? 0 : dockAvoidShiftPx;
    const slotLeft = gwRect.left + p.left;
    const slotRight = slotLeft + p.width;
    const slotTop = gwRect.top + topOffset + p.top - shiftY;
    const slotBottom = slotTop + p.cardHeight + 6;
    if (cx >= slotLeft && cx <= slotRight && cy >= slotTop && cy <= slotBottom) {
      return p.stackId;
    }
  }
  return null;
}

function handleStackWheelEvent(e, stackId) {
  if (state.editing || !stackId || !isWidgetStackingEnabled()) return;
  const members = getStackMembers(stackId);
  if (members.length < 2) return;

  // 第一时间无条件拦截滚轮事件，杜绝小刻度或冷却期穿透到 panelBody 带动整体上下滑动
  e.preventDefault();
  e.stopPropagation();

  let dy = e.deltaY;
  if (e.deltaMode === 1) dy *= 32;
  else if (e.deltaMode === 2) dy *= 240;
  if (Math.abs(dy) < 0.2) return;

  const dir = dy > 0 ? 1 : -1;
  const absDy = Math.abs(dy);
  const now = performance.now();
  let ws = stackWheelStates.get(stackId);
  if (!ws) {
    ws = { accum: 0, lastEvtAt: 0, lastSwitchAt: 0, lockedDir: 0, minAbsDySinceLock: Infinity };
    stackWheelStates.set(stackId, ws);
  }
  const gapMs = now - ws.lastEvtAt;
  ws.lastEvtAt = now;

  // 单步手势锁解锁条件：1) 滚动停顿超过 180ms（新一轮拨动）；2) 反向滚动；3) 触控板惯性衰减至低谷后再次明显加速推滑
  if (
    gapMs > 180 ||
    (ws.lockedDir !== 0 && dir !== ws.lockedDir && absDy >= 4) ||
    (ws.lockedDir !== 0 && now - ws.lastSwitchAt > 300 && ws.minAbsDySinceLock < 10 && absDy > Math.max(22, ws.minAbsDySinceLock * 2.4))
  ) {
    ws.lockedDir = 0;
    ws.accum = 0;
    ws.minAbsDySinceLock = Infinity;
  }

  if (ws.lockedDir !== 0) {
    ws.minAbsDySinceLock = Math.min(ws.minAbsDySinceLock, absDy);
    return;
  }

  if (ws.accum !== 0 && Math.sign(ws.accum) !== dir) {
    ws.accum = 0;
  }
  ws.accum += dy;
  if (Math.abs(ws.accum) < 16) return;

  ws.accum = 0;
  ws.lockedDir = dir;
  ws.lastSwitchAt = now;
  ws.minAbsDySinceLock = absDy;
  switchStackActive(stackId, dir, true);
}

function isWidgetStackingEnabled() {
  return !!state.license?.isPro && !!state.settings.widgetStackingEnabled;
}

function getWidgetResizeMode() {
  return String(state.settings.widgetResizeMode || "drag").toLowerCase() === "toggle" ? "toggle" : "drag";
}

function normalizeWidgetStacks(widgets) {
  if (!Array.isArray(widgets)) return;
  if (!isWidgetStackingEnabled()) {
    expandedStackId = null;
    return;
  }
  const byStack = new Map();
  for (const w of widgets) {
    if (!w || !w.stackId) continue;
    if (!byStack.has(w.stackId)) byStack.set(w.stackId, []);
    byStack.get(w.stackId).push(w);
  }
  for (const [sid, list] of byStack.entries()) {
    list.sort((a, b) => (a.stackOrder ?? 0) - (b.stackOrder ?? 0) || (a.order ?? 0) - (b.order ?? 0));
    const baseSize = list[0].size;
    const valid = [];
    for (const w of list) {
      if (w.size === baseSize) {
        valid.push(w);
      } else {
        delete w.stackId;
        w.stackOrder = 0;
        w.stackActive = false;
      }
    }
    if (valid.length < 2) {
      for (const w of valid) {
        delete w.stackId;
        w.stackOrder = 0;
        w.stackActive = false;
      }
      if (expandedStackId === sid) expandedStackId = null;
      continue;
    }
    let activeFound = false;
    valid.forEach((w, idx) => {
      w.stackOrder = idx;
      if (w.stackActive && !activeFound) {
        activeFound = true;
      } else {
        w.stackActive = false;
      }
    });
    if (!activeFound) valid[0].stackActive = true;
  }
}

function getStackMembers(stackId) {
  if (!stackId || !isWidgetStackingEnabled()) return [];
  return state.settings[widgetKey()]
    .filter(w => w.stackId === stackId)
    .sort((a, b) => (a.stackOrder ?? 0) - (b.stackOrder ?? 0));
}

function switchStackActive(stackId, targetIdxOrDelta, isDelta = false) {
  const members = getStackMembers(stackId);
  if (members.length < 2) return;
  const curIdx = Math.max(0, members.findIndex(m => m.stackActive));
  const nextIdx = isDelta
    ? (curIdx + targetIdxOrDelta + members.length) % members.length
    : Math.max(0, Math.min(members.length - 1, targetIdxOrDelta));
  if (nextIdx === curIdx) return;

  const goingForward = isDelta ? targetIdxOrDelta > 0 : nextIdx > curIdx;
  const prevEl = mounted.get(members[curIdx].id)?.el;
  const nextEl = mounted.get(members[nextIdx].id)?.el;

  for (const m of members) {
    clearStackCardAnim(mounted.get(m.id)?.el);
    m.stackActive = m.id === members[nextIdx].id;
  }
  layout();

  const nextCtrl = mounted.get(members[nextIdx].id);
  if (nextCtrl) {
    try {
      syncWidgetVisibility(nextCtrl);
    } catch {}
  }

  if (prevEl) {
    const leaveCls = goingForward ? "stk-leave-up" : "stk-leave-down";
    void prevEl.offsetWidth;
    prevEl.classList.add("is-stack-leaving", leaveCls);
    const tid = setTimeout(() => {
      prevEl.classList.remove("is-stack-leaving", "stk-leave-up", "stk-leave-down");
      stackAnimTimers.delete(prevEl);
    }, 320);
    stackAnimTimers.set(prevEl, tid);
  }

  if (nextEl) {
    const enterCls = goingForward ? "stk-enter-up" : "stk-enter-down";
    void nextEl.offsetWidth;
    nextEl.classList.add(enterCls);
    const tid = setTimeout(() => {
      nextEl.classList.remove("stk-enter-up", "stk-enter-down");
      stackAnimTimers.delete(nextEl);
    }, 320);
    stackAnimTimers.set(nextEl, tid);
  }

  const deckEl = stackDecks.get(stackId)?.deckEl;
  if (deckEl) {
    deckEl.classList.remove("is-deck-pulsing");
    void deckEl.offsetWidth;
    deckEl.classList.add("is-deck-pulsing");
    setTimeout(() => deckEl.classList.remove("is-deck-pulsing"), 260);
  }

  if (stackPersistTimer) clearTimeout(stackPersistTimer);
  stackPersistTimer = setTimeout(() => {
    stackPersistTimer = null;
    persistWidgets();
  }, 120);
}

function unstackWidgetMember(inst) {
  if (!inst?.stackId) return;
  const sid = inst.stackId;
  delete inst.stackId;
  inst.stackOrder = 0;
  inst.stackActive = false;
  const remaining = state.settings[widgetKey()].filter(w => w.stackId === sid);
  if (remaining.length < 2) {
    remaining.forEach(w => {
      delete w.stackId;
      w.stackOrder = 0;
      w.stackActive = false;
    });
    if (expandedStackId === sid) expandedStackId = null;
  }
  const ordered = [...state.settings[widgetKey()]].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  ordered.forEach((w, i) => { w.order = i; });
  layout();
  persistWidgets();
}

function applyWidgetOrStackSize(inst, nextSize, persistNow = true) {
  if (!inst || !SIZE_SPANS[nextSize] || inst.size === nextSize) return false;
  const targets = (inst.stackId && isWidgetStackingEnabled())
    ? state.settings[widgetKey()].filter(w => w.stackId === inst.stackId)
    : [inst];
  for (const w of targets) {
    w.size = nextSize;
    const ctrl = mounted.get(w.id);
    if (ctrl?.el) {
      ctrl.el.dataset.size = nextSize;
      ctrl.el.querySelectorAll(".w-tools .sz").forEach(b =>
        b.classList.toggle("on", b.dataset.sz === nextSize));
    }
  }
  layout();
  for (const w of targets) {
    mounted.get(w.id)?.onResize?.(nextSize);
  }
  syncMusicDemand();
  if (persistNow) persistWidgets();
  return true;
}

function computeLayout(widgets, cols) {
  cols = Math.max(MIN_COLS, Math.min(getMaxAllowedCols(), cols));
  normalizeWidgetStacks(widgets);
  const stackOn = isWidgetStackingEnabled();
  const ordered = [...widgets].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  const units = [];
  const seenStacks = new Set();
  for (const w of ordered) {
    if (stackOn && w.stackId) {
      if (seenStacks.has(w.stackId)) continue;
      seenStacks.add(w.stackId);
      const members = ordered
        .filter(x => x.stackId === w.stackId)
        .sort((a, b) => (a.stackOrder ?? 0) - (b.stackOrder ?? 0));
      if (members.length >= 2) {
        const activeInst = members.find(m => m.stackActive) || members[0];
        units.push({ stackId: w.stackId, members, activeInst, size: activeInst.size });
        continue;
      }
    }
    units.push({ stackId: null, members: [w], activeInst: w, size: w.size });
  }

  const placements = [];
  let maxHalfRow = 0;

  const occ = new Set();

  const isFree = (col, hr, cw, hrSpan) => {
    for (let r = hr; r < hr + hrSpan; r++)
      for (let c = col; c < col + cw; c++)
        if (occ.has(`${c},${r}`)) return false;
    return true;
  };

  for (const unit of units) {
    const [rawCw, baseHrSpan] = SIZE_SPANS[unit.size] || SIZE_SPANS.Small;
    const cw = Math.min(rawCw, cols);
    const cardHeight = baseHrSpan * HALF_ROW + (baseHrSpan - 1) * GAP;
    const hrSpan = baseHrSpan;

    let col = 0, hr = 0, found = false;
    for (let r = 0; r <= maxHalfRow && !found; r++) {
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
    placements.push({
      inst: unit.activeInst,
      members: unit.members,
      stackId: unit.stackId,
      expanded: false,
      col,
      hr,
      cw,
      hrSpan,
      baseHrSpan,
      cardHeight,
      zoneHeight: cardHeight,
      left,
      top,
      width,
      height: cardHeight
    });
    maxHalfRow = Math.max(maxHalfRow, hr + hrSpan);
  }

  if (state.editing && placements.length) {
    // 先沿用普通模式的格位，再按半行计算实际高度。署名只推低后续行，不改变列。
    const rowTop = new Array(maxHalfRow + 1).fill(0);
    let contentH = 0;
    // 后添加的细组件可能填入较早的空位，按行计算但保留原有拖拽顺序。
    let row = 0;
    for (const p of [...placements].sort((a, b) => a.hr - b.hr)) {
      while (row < p.hr) {
        rowTop[row + 1] = Math.max(rowTop[row + 1], rowTop[row] + HALF_ROW + GAP);
        row++;
      }
      p.top = rowTop[p.hr];
      p.expanded = Boolean(p.stackId && expandedStackId === p.stackId);
      if (p.expanded) {
        const count = p.members.length;
        p.zoneHeight = 34 + count * p.cardHeight + (count - 1) * EXPANDED_STACK_ITEM_GAP + EXPANDED_STACK_PAD_B;
        p.height = p.zoneHeight;
      }
      const footer = p.expanded ? 4 : (p.stackId ? 8 : EDIT_CAPTION_FOOT);
      const bottom = p.top + p.height + footer;
      const next = p.hr + p.hrSpan;
      rowTop[next] = Math.max(rowTop[next], bottom + GAP);
      contentH = Math.max(contentH, bottom);
    }
    return { placements, contentH, maxHalfRow };
  }

  const contentH = maxHalfRow === 0 ? UNIT : maxHalfRow * HALF_ROW + (maxHalfRow - 1) * GAP;
  return { placements, contentH, maxHalfRow };
}

const EDIT_CAPTION_FOOT = 26;
const EXPANDED_STACK_ITEM_GAP = 40;
const EXPANDED_STACK_PAD_B = 34;
const editCaptions = new Map();

function resolvePluginMetaForInstance(inst) {
  const tid = normalizeWidgetTypeId(inst?.typeId);
  const p = state.plugins.find(x => normalizeWidgetTypeId(x.id) === tid);
  const loc = getPluginLocalizedMeta(tid, p?.name || tid || "", p?.description || "");
  return {
    name: String(loc.name || "").trim(),
    author: String(p?.author || "").trim(),
    homepage: String(p?.homepage || "").trim(),
    avatar: String(p?.avatar || "").trim()
  };
}

function syncEditCaptionForWidget(inst, left, top, width, isDragging, activeCaptionIds) {
  const meta = resolvePluginMetaForInstance(inst);
  if (!meta.name && !meta.author) return;
  activeCaptionIds.add(inst.id);

  let capEl = editCaptions.get(inst.id);
  const sig = `${meta.name}|${meta.author}|${meta.homepage}|${meta.avatar}`;
  if (!capEl) {
    capEl = document.createElement("div");
    capEl.className = "w-edit-caption";
    capEl.dataset.for = inst.id;
    gridWrap.appendChild(capEl);
    editCaptions.set(inst.id, capEl);
  }
  if (capEl.dataset.sig !== sig) {
    capEl.dataset.sig = sig;
    capEl.innerHTML = "";
    if (meta.name) {
      const nameEl = document.createElement("span");
      nameEl.className = "w-edit-cap-name";
      nameEl.textContent = meta.name;
      capEl.appendChild(nameEl);
    }
    if (meta.name && meta.author) {
      const sepEl = document.createElement("span");
      sepEl.className = "w-edit-cap-sep";
      sepEl.setAttribute("aria-hidden", "true");
      sepEl.textContent = "·";
      capEl.appendChild(sepEl);
    }
    if (meta.author) {
      capEl.appendChild(createAuthorBadgeEl(meta, true));
    }
  }
  capEl.classList.toggle("is-dragging-hide", !!isDragging);
  if (!isDragging) {
    capEl.style.left = `${left}px`;
    capEl.style.top = `${top}px`;
    capEl.style.width = `${width}px`;
  }
}

const stackDeckMaskCache = new Map();
function getStackDeckMaskCss(w, h, r) {
  const key = `${w}:${h}:${r}`;
  let val = stackDeckMaskCache.get(key);
  if (val) return val;
  const B = 16;
  const BB = 26;
  const CW = w + B * 2;
  const CH = h + BB;
  const ix = B + 0.25;
  const iw = Math.max(4, w - 0.5);
  const ih = Math.max(4, h - 0.35);
  const ir = Math.max(2, Math.min(r - 0.25, iw / 2, ih / 2));
  const d = `M0 0H${CW}V${CH}H0ZM${ix + ir} 0H${ix + iw - ir}A${ir} ${ir} 0 0 1 ${ix + iw} ${ir}V${ih - ir}A${ir} ${ir} 0 0 1 ${ix + iw - ir} ${ih}H${ix + ir}A${ir} ${ir} 0 0 1 ${ix} ${ih - ir}V${ir}A${ir} ${ir} 0 0 1 ${ix + ir} 0Z`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${CW}" height="${CH}" viewBox="0 0 ${CW} ${CH}"><path fill="#fff" fill-rule="evenodd" d="${d}"/></svg>`;
  val = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  stackDeckMaskCache.set(key, val);
  return val;
}

function ensureStackDeckPair(stackId) {
  let pair = stackDecks.get(stackId);
  if (!pair) {
    const deckEl = document.createElement("div");
    deckEl.className = "stk-deck";
    deckEl.dataset.stackId = stackId;
    const hudEl = document.createElement("div");
    hudEl.className = "stk-hud";
    hudEl.dataset.stackId = stackId;
    gridWrap.appendChild(deckEl);
    shadowViewport.observe(deckEl);
    gridWrap.appendChild(hudEl);
    pair = { deckEl, hudEl };
    stackDecks.set(stackId, pair);
  }
  return pair;
}

function ensureStackZoneEl(stackId) {
  let zoneEl = stackZones.get(stackId);
  if (!zoneEl) {
    zoneEl = document.createElement("div");
    zoneEl.className = "stk-zone";
    zoneEl.dataset.stackId = stackId;
    zoneEl.innerHTML = `<div class="stk-zone-head"><span class="stk-zone-title"></span><button type="button" class="stk-collapse-btn">收起</button></div>`;
    zoneEl.querySelector(".stk-collapse-btn")?.addEventListener("click", e => {
      e.stopPropagation();
      expandedStackId = null;
      layout();
    });
    gridWrap.appendChild(zoneEl);
    stackZones.set(stackId, zoneEl);
  }
  return zoneEl;
}

function layout(skipInstanceId = null, forcedNtfHeight = null) {
  const cols = state.settings[columnKey()];
  const { placements, contentH, maxHalfRow } = computeLayout(state.settings[widgetKey()], cols);
  lastPlacements = placements;
  lastContentH = contentH;

  if (ntfHost) {
    const effCols = Math.max(MIN_COLS, Math.min(getMaxAllowedCols(), cols));
    ntfHost.style.width = `${effCols * UNIT + (effCols - 1) * GAP}px`;
  }
  if (ntfHost && !state.editing) {
    ntfMeasuredH = typeof forcedNtfHeight === "number"
      ? Math.max(0, Math.ceil(forcedNtfHeight))
      : measureActiveNotificationsHeight();
    ntfHost.style.top = "0px";
  } else {
    ntfMeasuredH = 0;
  }

  const topOffset = getNotificationTopOffset();
  const activeDeckIds = new Set();
  const activeZoneIds = new Set();
  const activeCaptionIds = new Set();

  for (const p of placements) {
    const effTop = p.top + topOffset;
    const isBottom = p.hr + p.hrSpan === maxHalfRow;

    if (!p.stackId || p.members.length < 2) {
      const ctrl = mounted.get(p.inst.id);
      if (!ctrl) continue;
      const el = ctrl.el;
      el.dataset.size = p.inst.size;
      el.classList.remove("is-in-stack", "is-stack-hidden", "is-stack-expanded-item");
      el.classList.toggle("bottom-row", isBottom);
      const isDraggingThis = p.inst.id === skipInstanceId;
      if (state.editing) {
        syncEditCaptionForWidget(p.inst, p.left, effTop + p.cardHeight + 4, p.width, isDraggingThis, activeCaptionIds);
      }
      if (isDraggingThis) continue;
      el.style.left = `${p.left}px`;
      el.style.top = `${effTop}px`;
      el.style.width = `${p.width}px`;
      el.style.height = `${p.cardHeight}px`;
      el.style.setProperty("--wx", `${PAD + p.left}px`);
      el.style.setProperty("--wy", `${PAD_TOP + effTop}px`);
      continue;
    }

    if (p.expanded) {
      activeZoneIds.add(p.stackId);
      const zoneEl = ensureStackZoneEl(p.stackId);
      const titleEl = zoneEl.querySelector(".stk-zone-title");
      if (titleEl) titleEl.textContent = `堆叠顺序（${p.members.length}）· 拖动调整`;
      zoneEl.style.left = `${p.left - 6}px`;
      zoneEl.style.top = `${effTop - 4}px`;
      zoneEl.style.width = `${p.width + 12}px`;
      zoneEl.style.height = `${p.zoneHeight + 8}px`;

      p.members.forEach((m, idx) => {
        const ctrl = mounted.get(m.id);
        if (!ctrl) return;
        const el = ctrl.el;
        el.dataset.size = m.size;
        el.classList.remove("is-in-stack", "is-stack-hidden");
        el.classList.add("is-stack-expanded-item");
        el.classList.toggle("bottom-row", isBottom && idx === p.members.length - 1);

        const mTop = effTop + 34 + idx * (p.cardHeight + EXPANDED_STACK_ITEM_GAP);
        const isDraggingThis = m.id === skipInstanceId;
        if (state.editing) {
          syncEditCaptionForWidget(m, p.left, mTop + p.cardHeight + 4, p.width, isDraggingThis, activeCaptionIds);
        }
        if (isDraggingThis) return;
        el.style.left = `${p.left}px`;
        el.style.top = `${mTop}px`;
        el.style.width = `${p.width}px`;
        el.style.height = `${p.cardHeight}px`;
        el.style.setProperty("--wx", `${PAD + p.left}px`);
        el.style.setProperty("--wy", `${PAD_TOP + mTop}px`);
      });
    } else {
      activeDeckIds.add(p.stackId);
      const { deckEl, hudEl } = ensureStackDeckPair(p.stackId);
      const isDraggingThisStack = skipInstanceId && p.members.some(m => m.id === skipInstanceId);

      // 堆叠底边统一只显示 2 层视觉（顶层当前组件 + 底部 1 层露出叠边），并用 SVG 镂空遮罩裁掉卡面背后重叠区，杜绝透明背景或切换时透出横条
      if (deckEl.dataset.lips !== "2") {
        deckEl.dataset.lips = "2";
        deckEl.dataset.geomSig = "";
        deckEl.innerHTML = '<div class="stk-deck-clip"><div class="stk-lip stk-lip-1"></div></div>';
      }
      const stkR = p.inst.size === "Slim" ? 26 : 22;
      const geomSig = `${p.width}:${p.cardHeight}:${stkR}`;
      if (deckEl.dataset.geomSig !== geomSig) {
        deckEl.dataset.geomSig = geomSig;
        const clipEl = deckEl.firstElementChild;
        if (clipEl) {
          const maskCss = getStackDeckMaskCss(p.width, p.cardHeight, stkR);
          clipEl.style.webkitMaskImage = maskCss;
          clipEl.style.maskImage = maskCss;
        }
      }
      deckEl.style.opacity = isDraggingThisStack ? "0" : "";
      deckEl.style.left = `${p.left}px`;
      deckEl.style.top = `${effTop}px`;
      deckEl.style.width = `${p.width}px`;
      deckEl.style.height = `${p.cardHeight}px`;
      deckEl.style.setProperty("--lip-wx", `${PAD + p.left + 10}px`);
      deckEl.style.setProperty("--lip-wy", `${PAD_TOP + effTop + p.cardHeight - 11}px`);

      const total = p.members.length;
      const activeIdx = Math.max(0, p.members.findIndex(m => m.id === p.inst.id));
      const hudSig = `${total}:${activeIdx}`;
      if (hudEl.dataset.sig !== hudSig) {
        hudEl.dataset.sig = hudSig;
        let dotItems;
        if (total === 2) {
          dotItems = [
            { target: 0, active: activeIdx === 0 },
            { target: 1, active: activeIdx === 1 }
          ];
        } else if (total === 3) {
          dotItems = [
            { target: 0, active: activeIdx === 0 },
            { target: 1, active: activeIdx === 1 },
            { target: 2, active: activeIdx === 2 }
          ];
        } else {
          // >= 4 时同样固定显示 3 个点：首项高亮第 1 点、中间项高亮第 2 点、末项高亮第 3 点
          const activeDot = activeIdx === 0 ? 0 : (activeIdx === total - 1 ? 2 : 1);
          const targets = activeDot === 0
            ? [0, 1, 2]
            : (activeDot === 2 ? [total - 3, total - 2, total - 1] : [activeIdx - 1, activeIdx, activeIdx + 1]);
          dotItems = targets.map((t, i) => ({ target: t, active: i === activeDot }));
        }
        const dots = dotItems.map(d =>
          `<button type="button" class="stk-dot${d.active ? " active" : ""}" data-stk-dot="${d.target}"></button>`
        ).join("");
        hudEl.innerHTML = `<div class="stk-pager">${dots}</div><button type="button" class="stk-edit-pill" data-stk-expand="1">叠放 ${total} · 点击展开</button>`;
        hudEl.querySelectorAll(".stk-dot").forEach(btn => {
          btn.addEventListener("click", ev => {
            ev.stopPropagation();
            switchStackActive(p.stackId, Number(btn.dataset.stkDot), false);
          });
        });
        hudEl.querySelector(".stk-edit-pill")?.addEventListener("click", ev => {
          ev.stopPropagation();
          expandedStackId = p.stackId;
          layout();
        });
      }
      hudEl.style.opacity = isDraggingThisStack ? "0" : "";
      hudEl.style.left = `${p.left}px`;
      hudEl.style.top = `${effTop}px`;
      hudEl.style.width = `${p.width}px`;
      hudEl.style.height = `${p.cardHeight}px`;

      for (const m of p.members) {
        const ctrl = mounted.get(m.id);
        if (!ctrl) continue;
        const el = ctrl.el;
        const isActive = m.id === p.inst.id;
        el.dataset.size = m.size;
        el.classList.add("is-in-stack");
        el.classList.toggle("is-stack-hidden", !isActive);
        el.classList.remove("is-stack-expanded-item");
        el.classList.toggle("bottom-row", isBottom);
        if (m.id === skipInstanceId) continue;
        el.style.left = `${p.left}px`;
        el.style.top = `${effTop}px`;
        el.style.width = `${p.width}px`;
        el.style.height = `${p.cardHeight}px`;
        el.style.setProperty("--wx", `${PAD + p.left}px`);
        el.style.setProperty("--wy", `${PAD_TOP + effTop}px`);
      }
    }
  }

  for (const [sid, pair] of [...stackDecks.entries()]) {
    if (!activeDeckIds.has(sid)) {
      shadowViewport.unobserve(pair.deckEl);
      pair.deckEl.remove();
      pair.hudEl.remove();
      stackDecks.delete(sid);
    }
  }
  for (const [sid, zEl] of [...stackZones.entries()]) {
    if (!activeZoneIds.has(sid)) {
      zEl.remove();
      stackZones.delete(sid);
    }
  }
  for (const [cid, capEl] of [...editCaptions.entries()]) {
    if (!activeCaptionIds.has(cid)) {
      capEl.remove();
      editCaptions.delete(cid);
    }
  }

  const effectiveBottomH = getEffectiveContentBottomH();
  const viewH = Math.max(UNIT, (panelBody?.clientHeight || window.innerHeight || 800) - PAD_TOP - PAD_BOTTOM);
  const autoHideDock = isBottomBarAutoHideActive() && !state.editing;
  if (autoHideDock) {
    gridWrap.style.height = `${effectiveBottomH}px`;
  } else {
    const rawBottomH = effectiveBottomH + ACT_GAP + ACT_H;
    let gridH = rawBottomH;
    if (!state.editing && !hasExpandedNotificationGroup() && rawBottomH > viewH) {
      const minMaxScroll = rawBottomH - viewH;
      const rowTops = [...new Set(placements.map(p => p.top + topOffset))].sort((a, b) => a - b);
      const snappedBottomStop = rowTops.find(t => t >= minMaxScroll);
      if (typeof snappedBottomStop === "number") {
        gridH = snappedBottomStop + viewH;
      }
    }
    gridWrap.style.height = `${gridH}px`;
  }
  updateBoardActionsPosition();
}

/* ============================================================
   Card Shell + Edit Hover Size Pill ([细][小][中][大] | [×])
   + Drag-Resize Bottom-Right Corner + Expanded Stack Order Bar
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
      applyWidgetOrStackSize(inst, sz, true);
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

function buildResizeCorner(el, inst) {
  const handle = document.createElement("div");
  handle.className = "w-resize-corner";
  handle.innerHTML =
    '<svg class="w-rc-arc w-rc-std" viewBox="0 0 24 24" aria-hidden="true"><path d="M 22.3 4.85 A 20.5 20.5 0 0 1 4.85 22.3" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>' +
    '<svg class="w-rc-arc w-rc-slim" viewBox="0 0 28 28" aria-hidden="true"><path d="M 25.96 7.09 A 24.5 24.5 0 0 1 7.09 25.96" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>';

  handle.addEventListener("pointerdown", e => {
    if (!state.editing || getWidgetResizeMode() !== "drag" || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    cancelLongPressEdit();

    const startX = e.clientX;
    const startY = e.clientY;
    const [cw, hr] = SIZE_SPANS[inst.size] || SIZE_SPANS.Small;
    const startW = cw * UNIT + (cw - 1) * GAP;
    const startH = hr * HALF_ROW + (hr - 1) * GAP;
    let changed = false;

    el.classList.add("is-resizing");

    try { handle.setPointerCapture(e.pointerId); } catch {}

    const onMove = ev => {
      const candW = startW + (ev.clientX - startX);
      const candH = startH + (ev.clientY - startY);
      let nextSize;
      if (candW < 230) {
        if (candH < 107) nextSize = "Slim";
        else if (candH < 255) nextSize = "Small";
        else nextSize = "Large";
      } else {
        nextSize = candH < 230 ? "Medium" : "Large";
      }
      if (nextSize !== inst.size) {
        if (applyWidgetOrStackSize(inst, nextSize, false)) {
          changed = true;
        }
      }
    };

    const onEnd = () => {
      try { handle.releasePointerCapture(e.pointerId); } catch {}
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      el.classList.remove("is-resizing");
      if (changed) persistWidgets();
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
  });

  return handle;
}

/* ============================================================
   Drag-and-Drop Reordering + Same-Size Stack Magnetic Suction
   ============================================================ */
let dragState = null;

function clearDragStackVisuals() {
  if (!dragState) return;
  if (dragState.stackTargetEl) {
    dragState.stackTargetEl.classList.remove("is-stack-target");
    dragState.stackTargetEl = null;
  }
  dragState.stackTarget = null;
  dragState.el?.classList.remove("is-stack-poised");
}

function performStackSuctionDrop(dragEl, dragInst, targetPlacement) {
  const topOffset = getNotificationTopOffset();
  const targetEl = mounted.get(targetPlacement.inst.id)?.el;
  const targetLeft = targetPlacement.left;
  const targetTop = targetPlacement.top + topOffset;

  dragEl.classList.remove("dragging-card", "is-stack-poised");
  dragEl.classList.add("is-stack-sucking");
  dragEl.style.left = `${targetLeft}px`;
  dragEl.style.top = `${targetTop}px`;

  if (targetEl) {
    targetEl.classList.remove("is-stack-target");
    targetEl.classList.add("is-stack-receiving");
    setTimeout(() => targetEl.classList.remove("is-stack-receiving"), 340);
  }

  setTimeout(() => {
    dragEl.classList.remove("is-stack-sucking");
    const targetStackId = targetPlacement.stackId || `stk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const existingTargetMembers = targetPlacement.stackId
      ? getStackMembers(targetPlacement.stackId)
      : [targetPlacement.inst];

    const draggedMembers = dragInst.stackId
      ? getStackMembers(dragInst.stackId)
      : [dragInst];

    existingTargetMembers.forEach((m, i) => {
      m.stackId = targetStackId;
      m.stackOrder = i;
      m.stackActive = false;
    });
    const baseOrder = existingTargetMembers.length;
    draggedMembers.forEach((m, i) => {
      m.stackId = targetStackId;
      m.stackOrder = baseOrder + i;
      m.stackActive = m.id === dragInst.id;
    });

    layout();
    persistWidgets();
  }, 250);
}

function attachCardDrag(el, inst) {
  el.addEventListener("pointerdown", e => {
    if (!state.editing) return;
    if (e.target.closest(".w-tools, .w-resize-corner, .w-mini-gear")) return;
    if (e.button !== 0) return;

    const isExpandedItem = Boolean(inst.stackId && expandedStackId === inst.stackId);
    dragState = {
      el,
      inst,
      isExpandedItem,
      stackId: inst.stackId || null,
      startX: e.clientX,
      startY: e.clientY,
      startLeft: parseFloat(el.style.left) || 0,
      startTop: parseFloat(el.style.top) || 0,
      active: false,
      pointerId: e.pointerId,
      stackTarget: null,
      stackTargetEl: null,
      draggedOutOfZone: false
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
    editCaptions.get(dragState.inst.id)?.classList.add("is-dragging-hide");
    if (!dragState.isExpandedItem && dragState.stackId) {
      const pair = stackDecks.get(dragState.stackId);
      if (pair) {
        pair.deckEl.style.opacity = "0";
        pair.hudEl.style.opacity = "0";
      }
    }
  }

  const newLeft = dragState.startLeft + dx;
  const newTop = dragState.startTop + dy;
  dragState.el.style.left = `${newLeft}px`;
  dragState.el.style.top = `${newTop}px`;
  dragState.el.style.setProperty("--wx", `${PAD + newLeft}px`);
  dragState.el.style.setProperty("--wy", `${PAD_TOP + newTop}px`);

  const cx = newLeft + dragState.el.offsetWidth / 2;
  const cy = newTop + dragState.el.offsetHeight / 2;
  const topOffset = getNotificationTopOffset();

  // 情况 A：在编辑态展开的堆叠区内拖动排序，或拖出区域取消堆叠
  if (dragState.isExpandedItem && dragState.stackId) {
    const p = lastPlacements.find(x => x.stackId === dragState.stackId && x.expanded);
    if (!p) return;
    const zoneLeft = p.left - 48;
    const zoneRight = p.left + p.width + 48;
    const zoneTop = p.top + topOffset - 48;
    const zoneBottom = p.top + topOffset + p.zoneHeight + 48;
    const outside = cx < zoneLeft || cx > zoneRight || cy < zoneTop || cy > zoneBottom;
    dragState.draggedOutOfZone = outside;
    if (!outside) {
      const members = getStackMembers(dragState.stackId);
      const curIdx = members.findIndex(m => m.id === dragState.inst.id);
      let targetIdx = curIdx;
      let bestDy = Infinity;
      for (let i = 0; i < members.length; i++) {
        const slotCenterY = p.top + topOffset + 34 + i * (p.cardHeight + EXPANDED_STACK_ITEM_GAP) + p.cardHeight / 2;
        const d = Math.abs(cy - slotCenterY);
        if (d < bestDy) { bestDy = d; targetIdx = i; }
      }
      if (curIdx >= 0 && targetIdx >= 0 && targetIdx !== curIdx) {
        const [moved] = members.splice(curIdx, 1);
        members.splice(targetIdx, 0, moved);
        members.forEach((m, i) => { m.stackOrder = i; });
        layout(dragState.inst.id);
      }
    }
    return;
  }

  // 情况 B：Pro 堆叠已开启 -> 检测是否进入同尺寸目标组件中心 60% 区域以磁性锁定
  if (isWidgetStackingEnabled()) {
    let hitTarget = null;
    for (const p of lastPlacements) {
      if (p.expanded) continue;
      if (p.inst.id === dragState.inst.id) continue;
      if (dragState.stackId && p.stackId === dragState.stackId) continue;
      if (p.inst.size !== dragState.inst.size) continue;
      const px = p.left + p.width / 2;
      const py = p.top + topOffset + p.cardHeight / 2;
      if (Math.abs(cx - px) <= p.width * 0.30 && Math.abs(cy - py) <= p.cardHeight * 0.30) {
        hitTarget = p;
        break;
      }
    }
    if (hitTarget) {
      const targetEl = mounted.get(hitTarget.inst.id)?.el || null;
      if (dragState.stackTargetEl && dragState.stackTargetEl !== targetEl) {
        dragState.stackTargetEl.classList.remove("is-stack-target");
      }
      dragState.stackTarget = hitTarget;
      dragState.stackTargetEl = targetEl;
      targetEl?.classList.add("is-stack-target");
      dragState.el.classList.add("is-stack-poised");
      return;
    }
    clearDragStackVisuals();
  }

  // 情况 C：常规网格挤让重排
  let nearest = null;
  let bestDist = Infinity;
  for (const p of lastPlacements) {
    if (p.expanded) continue;
    const px = p.left + p.width / 2;
    const py = p.top + topOffset + p.height / 2;
    const d = (cx - px) ** 2 + (cy - py) ** 2;
    if (d < bestDist) { bestDist = d; nearest = p; }
  }

  if (nearest && nearest.inst.id !== dragState.inst.id && (!dragState.stackId || nearest.stackId !== dragState.stackId)) {
    const ordered = [...state.settings[widgetKey()]].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    const draggedIds = new Set(dragState.stackId ? getStackMembers(dragState.stackId).map(m => m.id) : [dragState.inst.id]);
    const draggedItems = ordered.filter(w => draggedIds.has(w.id));
    const remaining = ordered.filter(w => !draggedIds.has(w.id));
    const toIdx = remaining.findIndex(w => w.id === nearest.inst.id);
    if (draggedItems.length && toIdx >= 0) {
      remaining.splice(toIdx, 0, ...draggedItems);
      remaining.forEach((w, idx) => { w.order = idx; });
      layout(dragState.inst.id);
    }
  }
});

window.addEventListener("pointerup", () => {
  if (!dragState) return;
  const ds = dragState;
  const { el, inst, active, pointerId, stackTarget, isExpandedItem, draggedOutOfZone } = ds;
  try { el.releasePointerCapture(pointerId); } catch {}

  if (!active) {
    clearDragStackVisuals();
    dragState = null;
    // 编辑模式下轻点折叠堆叠卡片 -> 向下展开堆叠区
    if (state.editing && inst.stackId && isWidgetStackingEnabled() && expandedStackId !== inst.stackId) {
      if (getStackMembers(inst.stackId).length >= 2) {
        expandedStackId = inst.stackId;
        layout();
      }
    }
    return;
  }

  if (stackTarget) {
    dragState = null;
    performStackSuctionDrop(el, inst, stackTarget);
    return;
  }

  clearDragStackVisuals();
  el.classList.remove("dragging-card");
  dragState = null;

  if (isExpandedItem && draggedOutOfZone) {
    unstackWidgetMember(inst);
    return;
  }

  layout();
  persistWidgets();
});

/* ============================================================
   Lazy-Loading Web Plugin Mounting (All 14 Widgets Unified as Plugins)
   ============================================================ */
function pruneUnusedPluginModules() {
  for (const pid of [...loadedPluginModules.keys()]) {
    if (!state.settings[widgetKey()].some(w => w.typeId === pid)) {
      loadedPluginModules.delete(pid);
    }
  }
}

// 所有组件共用可见性观察器，隐藏后保留下一次到期时间，不保留轮询。
const visibleUsageWidgets = new Set();
const visibleClocks = new Set();
const observedWidgets = new Map();
let clockTimer = null;
let clockDue = 0;
const visibleMusic = new Set();
const visibleMonitors = new Set();
const visibleBatteries = new Set();
let musicMode = 0;

function syncMusicDemand() {
  const mode = !visibleMusic.size ? 0 :
    [...visibleMusic].some(c => ["Medium", "Large"].includes(c.instance.size)) ? 2 : 1;
  if (mode === musicMode) return;
  musicMode = mode;
  postHost({ type: "musicVisibility", visible: mode > 0, spectrum: mode === 2 });
}

// 所有卡片共享一个定时器，按最快的可见时钟对齐到下一个本地时间边界。
function scheduleClock() {
  const now = Date.now();
  let due = Infinity;
  for (const ctrl of visibleClocks) {
    const rate = ctrl.clockRate ? ctrl.clockRate() : "second";
    if (!rate) continue;
    if (rate === "day") {
      due = Math.min(due, new Date(now).setHours(24, 0, 0, 0));
    } else {
      const ms = rate === "minute" ? 60000 : 1000;
      due = Math.min(due, now - now % ms + ms);
    }
  }
  if (clockTimer !== null && (due === clockDue || (clockDue <= now && Number.isFinite(due)))) return;
  clearTimeout(clockTimer);
  clockDue = due;
  clockTimer = Number.isFinite(due) ? setTimeout(runClock, Math.max(1, due - now)) : null;
}

function runClock(force = false) {
  clearTimeout(clockTimer);
  clockTimer = null;
  const now = Date.now();
  for (const ctrl of visibleClocks) {
    try {
      const rate = ctrl.clockRate ? ctrl.clockRate() : "second";
      if (!force && (!rate || now < ctrl.nextTick)) continue;
      tickVisibleClock(ctrl, now);
    } catch (err) { reportClientError(ctrl.typeId, String(err)); }
  }
  scheduleClock();
}

function tickVisibleClock(ctrl, now) {
  const rate = ctrl.clockRate ? ctrl.clockRate() : "second";
  ctrl.nextTick = rate === "day" ? new Date(now).setHours(24, 0, 0, 0) :
    rate === "minute" ? now - now % 60000 + 60000 : 0;
  ctrl.tickClock();
}

function syncWidgetVisibility(ctrl) {
  const visible = ctrl.inView && ctrl.el.isConnected && !document.hidden &&
    !document.body.classList.contains("paused") && !isCtrlHiddenInStack(ctrl);
  if (ctrl.visible === visible) return;
  ctrl.visible = visible;
  if (ctrl.typeId === "plugin.appusage") {
    const previous = visibleUsageWidgets.size > 0;
    if (visible) visibleUsageWidgets.add(ctrl);
    else visibleUsageWidgets.delete(ctrl);
    const any = visibleUsageWidgets.size > 0;
    if (previous !== any) postHost({ type: "appUsageVisibility", visible: any });
  }
  if (ctrl.tickClock) {
    if (visible) visibleClocks.add(ctrl);
    else visibleClocks.delete(ctrl);
  }
  const demand = ctrl.typeId === "plugin.sysmon" ? visibleMonitors :
    ctrl.typeId === "plugin.battery" ? visibleBatteries : null;
  if (demand) {
    const wasActive = demand.size > 0;
    if (visible) demand.add(ctrl);
    else demand.delete(ctrl);
    if (wasActive !== (demand.size > 0)) {
      postHost({ type: "metricsVisibility", metrics: visibleMonitors.size > 0, battery: visibleBatteries.size > 0 });
    }
  }
  if (ctrl.onAudioSpectrum) {
    if (visible) visibleMusic.add(ctrl);
    else visibleMusic.delete(ctrl);
    syncMusicDemand();
  }
  for (const task of ctrl.timers) task.sync();
  ctrl.onVisibilityChanged?.(visible);
  if (visible) {
    ctrl.updateTelemetry?.(state.telemetry, state.cpuHistory);
    if (ctrl.tickClock) tickVisibleClock(ctrl, Date.now());
  }
  if (ctrl.tickClock) scheduleClock();
}

function syncObservedWidgets() {
  observedWidgets.forEach(syncWidgetVisibility);
}
// 卡片滑出顶部后，裁掉仍伸入窗口的底部阴影和叠放边缘。
const shadowViewport = new IntersectionObserver(entries => {
  for (const entry of entries) {
    const above = entry.rootBounds && entry.boundingClientRect.bottom <= entry.rootBounds.top;
    entry.target.toggleAttribute("data-above-panel", !!above);
  }
}, { root: panelBody, threshold: [0, 0.001] });

const widgetViewport = new IntersectionObserver(entries => {
  for (const entry of entries) {
    const ctrl = observedWidgets.get(entry.target);
    if (!ctrl) continue;
    ctrl.inView = entry.intersectionRatio > 0;
    syncWidgetVisibility(ctrl);
  }
}, { threshold: [0, 0.001] });
new MutationObserver(syncObservedWidgets).observe(document.body, { attributes: true, attributeFilter: ["class"] });
document.addEventListener("visibilitychange", syncObservedWidgets);

function observeWidget(ctrl) {
  const visibility = new MutationObserver(() => syncWidgetVisibility(ctrl));
  visibility.observe(ctrl.el, { attributes: true, attributeFilter: ["class"] });
  observedWidgets.set(ctrl.el, ctrl);
  widgetViewport.observe(ctrl.el);
  return () => {
    visibility.disconnect();
    widgetViewport.unobserve(ctrl.el);
    observedWidgets.delete(ctrl.el);
    ctrl.inView = false;
    syncWidgetVisibility(ctrl);
    ctrl.timers.clear();
  };
}

function visibleInterval(ctrl, fn, period) {
  let timer = null;
  let due = Date.now() + period;
  const task = {
    sync() {
      clearTimeout(timer);
      if (!ctrl.visible) return;
      timer = setTimeout(() => {
        if (!ctrl.visible || !ctrl.timers.has(task)) return;
        due = Date.now() + period;
        task.sync();
        fn();
      }, Math.max(0, due - Date.now()));
    }
  };
  ctrl.timers.add(task);
  task.sync();
  return () => { clearTimeout(timer); ctrl.timers.delete(task); };
}

async function mountPluginWidget(inst, pluginDesc, batch = false) {
  const el = document.createElement("article");
  el.className = "widget";
  shadowViewport.observe(el);
  el.dataset.size = inst.size;
  el.dataset.id = inst.id;
  if (pluginDesc.isProOnly) {
    const proBadge = document.createElement("i");
    proBadge.className = "pro-tag w-pro-badge";
    proBadge.textContent = "PRO";
    el.appendChild(proBadge);
  }
  el.appendChild(buildEditTools(inst));
  el.appendChild(buildResizeCorner(el, inst));
  attachCardDrag(el, inst);

  const ctrl = { el, instance: inst, typeId: inst.typeId, timers: new Set(), inView: false };
  mounted.set(inst.id, ctrl);
  gridWrap.appendChild(el);
  if (!batch) layout();

  try {
    let mod = loadedPluginModules.get(pluginDesc.id);
    if (!mod) {
      mod = await import(pluginDesc.entryUrl);
      loadedPluginModules.set(pluginDesc.id, mod);
    }

    if (mounted.get(inst.id) !== ctrl) return;
    const hostCtx = {
      openSettings: path => openPluginSettings(pluginDesc.id, path),
      setSetting: (key, value) => postHost({ type: "setPluginSetting", pluginId: pluginDesc.id, key, value }),
      clockChanged: () => {
        if (!visibleClocks.has(ctrl)) return;
        ctrl.nextTick = 0;
        scheduleClock();
      },
      setVisibleInterval: (fn, period) => visibleInterval(ctrl, fn, period),
      instance: inst,
      getAppUsage: pluginDesc.id === "plugin.appusage" ? () => state.appUsage : undefined,
      getOfficialHotboard: pluginDesc.id === "plugin.dailyfeed" ? channel => {
        const invoke = window.__TAURI__?.core?.invoke || window.__TAURI_INTERNALS__?.invoke;
        return invoke?.("official_hotboard", { channel });
      } : undefined,
      isEditing: () => state.editing,
      getLanguage: () => getLanguage(),
      t: text => t(text),
      getTelemetry: () => state.telemetry,
      getBluetoothBatteries: () => state.bluetoothBatteries,
      getPhotos: () => state.photos,
      getPhotoFiles: () => state.photoFiles,
      getSwitches: () => state.switches,
      weather: {
        getData: () => state.weather,
        getCityMeta: () => ({
          locationId: state.settings.weatherLocationId,
          cityName: state.settings.weatherCityName,
          parentCity: state.settings.weatherParentCity
        }),
        refresh: () => postHost({ type: "refreshWeather" }),
        nextCity: () => postHost({ type: "nextWeatherCity" }),
        searchCity: query => postHost({ type: "searchWeatherCity", query }),
        selectCity: ({ id, name, adm2 }) => {
          state.settings.weatherLocationId = id;
          state.settings.weatherCityName = name;
          state.settings.weatherParentCity = adm2 || "";
          postHost({ type: "selectWeatherCity", id, name, adm2: adm2 || "" });
        }
      },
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
      getPluginConfig: () => structuredClone(state.pluginConfigs[pluginDesc.id] || null),
      getAgenda: pluginDesc.id === "plugin.calendar"
        ? () => indexAgenda(structuredClone(state.pluginConfigs["plugin.reminders"]?.items)) : undefined,
      savePluginConfig: data => {
        const pluginId = pluginDesc.id;
        if (pluginId === "plugin.reminders") return saveReminders(data);
        if (!pluginDesc.settings?.length) {
          state.pluginConfigs[pluginId] = structuredClone(data);
          postHost({ type: "savePluginConfig", pluginId, config: data });
          return;
        }
        // 设置页专属字段不随卡片回写。可交互字段附带旧值，宿主在锁内检测冲突。
        const previous = state.pluginConfigs[pluginId] || {};
        const config = {}, base = {};
        for (const [key, value] of Object.entries(data)) {
          const field = pluginDesc.settings.find(f => f.key === key);
          if (field && !field.cardEditable) continue;
          if (JSON.stringify(previous[key] ?? field?.default) === JSON.stringify(value)) continue;
          config[key] = value;
          if (field) base[key] = previous[key] ?? null;
        }
        if (Object.keys(config).length) postHost({ type: "savePluginConfig", pluginId, config, base });
      },
      readCache: key => requestScopedCache(true, pluginDesc.id, key),
      writeCache: (key, content) => postHost({ type: "writeScopedCache", isPlugin: true, scopeId: pluginDesc.id, key, content }),
      notify: ({ title, body, category, categoryLabel, appIcon, appId }) => postHost({
        type: "notify",
        title,
        body,
        category: category || pluginDesc.id || "default",
        categoryLabel: categoryLabel || pluginDesc.name || "",
        appIcon: appIcon || null,
        appId: appId || null
      }),
      scheduleFocusDeadline: (endUnixMs, title, body) => postHost({ type: "scheduleFocusDeadline", endUnixMs, title, body }),
      completeFocusDeadline: (endUnixMs, title, body) => postHost({ type: "completeFocusDeadline", endUnixMs, title, body }),
      syncCalendarIcs: (url, force) => postHost({ type: "syncCalendarIcs", url, force: !!force }),
      saveConfig: () => persistWidgets(),
      copyText: text => postHost({ type: "copyText", text: String(text ?? "") }),
      launch: target => postHost({ type: "launch", target }),
      mediaControl: (action, extra) => {
        if (typeof extra === "object" && extra !== null) {
          postHost(Object.assign({ type: "mediaControl", action }, extra));
        } else {
          postHost({ type: "mediaControl", action, appId: extra || null });
        }
      },
      execSystemSwitch: action => postHost({ type: "execSystemSwitch", action }),
      requestLyrics: (titleOrPayload, artist, durationSec) => {
        if (typeof titleOrPayload === "object" && titleOrPayload !== null) {
          postHost(Object.assign({ type: "requestLyrics" }, titleOrPayload));
        } else {
          postHost({ type: "requestLyrics", title: titleOrPayload, artist, durationSec });
        }
      },
      pickQuickLink: () => postHost({ type: "pickQuickLink" }),
      pickPhotoFiles: (append, slot) => postHost({ type: "pickPhotoFiles", append: !!append, slot: typeof slot === "number" ? slot : -1 }),
      capture: (action, extra) => postHost(Object.assign({ type: "captureAction", action, instanceId: inst.id }, extra || {}))
    };

    if (pluginDesc.id === "plugin.toolbox") {
      // 仅允许加载已注册的内置工具，子工具使用工具箱独立的配置和缓存。
      hostCtx.loadTool = async name => {
        if (!["calculator", "capture", "colorpicker", "clipboard", "finance"].includes(name)) return;
        const child = state.plugins.find(p => p.id === "plugin." + name);
        if (!child || (child.isProOnly && !state.license?.isPro)) return;
        return import(child.entryUrl);
      };
    }
    const handle = mod.mount(el, hostCtx);
    syncSettingsGear(ctrl);
    if (!el.querySelector(":scope > .w-tools")) {
      el.appendChild(buildEditTools(inst));
    }
    if (!el.querySelector(":scope > .w-resize-corner")) {
      el.appendChild(buildResizeCorner(el, inst));
    }
    if (handle) {
      ctrl.updateTelemetry = handle.updateTelemetry;
      ctrl.updateWeather = handle.updateWeather;
      ctrl.onCityResults = handle.onCityResults;
      ctrl.closeSearch = handle.closeSearch;
      ctrl.updateBluetooth = handle.updateBluetooth;
      ctrl.onCalendarIcsResult = handle.onCalendarIcsResult;
      ctrl.onFocusDeadlineFired = handle.onFocusDeadlineFired;
      ctrl.onResize = handle.onResize;
      ctrl.onSwitchesUpdated = handle.onSwitchesUpdated;
      ctrl.onLyricsResult = handle.onLyricsResult;
      ctrl.onCaptureResult = handle.onCaptureResult;
      ctrl.onCaptureHotkey = handle.onCaptureHotkey;
      ctrl.onAudioSpectrum = handle.onAudioSpectrum;
      ctrl.onQuickLinkPicked = handle.onQuickLinkPicked;
      ctrl.onPhotoFilesPicked = handle.onPhotoFilesPicked;
      ctrl.onClipboardUpdated = handle.onClipboardUpdated;
      ctrl.onClipboardCopied = handle.onClipboardCopied;
      ctrl.onFileDropUpdated = handle.onFileDropUpdated;
      ctrl.onConfigUpdated = handle.onConfigUpdated;
      ctrl.onRemindersUpdated = handle.onRemindersUpdated;
      ctrl.onLanguageChanged = handle.onLanguageChanged;
      ctrl.tickClock = handle.tickClock;
      ctrl.clockRate = handle.clockRate;
      ctrl.onVisibilityChanged = handle.onVisibilityChanged;
      ctrl.unmount = handle.unmount;
      if (mounted.get(inst.id) === ctrl) {
        const stop = observeWidget(ctrl);
        ctrl.unmount = () => { stop(); handle.unmount?.(); };
      }
    }
    if (!batch) renderLibrary();
  } catch (err) {
    reportClientError(`plugin:${pluginDesc.id}`, err?.message || String(err), err?.stack);
    el.innerHTML = `<div class="w-title">${escapeNtfHtml(pluginDesc.name)}</div><div style="margin-top:8px;font-size:11px;color:var(--text-3)">插件加载失败</div>`;
    el.appendChild(buildEditTools(inst));
  }
}

let usingSidebar = false;
const widgetKey = () => usingSidebar ? "sidebarWidgets" : "widgets";
const columnKey = () => usingSidebar ? "sidebarColumns" : "columns";
const layoutScroll = { widgets: 0, sidebarWidgets: 0 };
function hasIndependentLayout() {
  return !!state.license?.isPro && !!state.settings.independentSidebar;
}
function syncActiveLayout(reset = false) {
  hideQuickSettings();
  syncWidgetBackground();
  const next = hasIndependentLayout() && document.body.dataset.desktopResting === "0";
  if (reset) {
    cancelSnapAnimation();
    layoutScroll.widgets = layoutScroll.sidebarWidgets = 0;
    panelBody.scrollTop = 0;
  } else {
    if (next === usingSidebar) return;
    layoutScroll[widgetKey()] = panelBody.scrollTop;
  }
  expandedStackId = null;
  usingSidebar = next;
  syncResizeTip(state.settings[columnKey()], false);
  rebuildAllWidgets();
  panelBody.scrollTop = layoutScroll[widgetKey()];
}

async function rebuildAllWidgets() {
  eachCtrl(ctrl => {
    try { ctrl.unmount?.(); } catch {}
    shadowViewport.unobserve(ctrl.el);
    ctrl.el.remove();
  });
  mounted.clear();

  const pluginMap = new Map(state.plugins.map(p => [p.id, p]));
  const ordered = [...state.settings[widgetKey()]].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

  // 同步放置卡片，异步加载由 mountPluginWidget 校验实例，避免快速切换串入旧布局。
  const jobs = ordered.map(inst => {
    inst.typeId = normalizeWidgetTypeId(inst.typeId);
    const desc = pluginMap.get(inst.typeId);
    if (desc) return mountPluginWidget(inst, desc, true);
  });
  layout();
  await Promise.all(jobs);
  layout();
  renderLibrary();
}

function addWidgetFromCatalog(def, chosenSize) {
  const inst = {
    id: "w-" + Math.random().toString(36).slice(2, 9),
    typeId: def.typeId,
    size: chosenSize || def.defaultSize || "Small",
    order: state.settings[widgetKey()].length,
    config: {}
  };
  state.settings[widgetKey()].push(inst);

  const pluginDesc = state.plugins.find(p => p.id === def.typeId);
  if (pluginDesc) {
    mountPluginWidget(inst, pluginDesc);
  }
  persistWidgets();
  renderLibrary();
}

function removeWidgetInstance(id) {
  const ctrl = mounted.get(id);
  if (ctrl) {
    try { ctrl.unmount?.(); } catch {}
    shadowViewport.unobserve(ctrl.el);
    ctrl.el.remove();
    mounted.delete(id);
  }
  state.settings[widgetKey()] = state.settings[widgetKey()].filter(w => w.id !== id);
  state.settings[widgetKey()].forEach((w, idx) => { w.order = idx; });

  pruneUnusedPluginModules();

  layout();
  persistWidgets();
  renderLibrary();
}

function persistWidgets() {
  postHost({ type: "saveWidgets", sidebar: usingSidebar, widgets: state.settings[widgetKey()] });
}

/* ============================================================
   Widget Library Renderer (Sorted by dev time, 4 sizes each, hides added)
   ============================================================ */
const FALLBACK_PLUGIN_DEV_TS = {
  "plugin.clock":      1765097139000,
  "plugin.weather":    1765097139001,
  "plugin.sysmon":     1765097191000,
  "plugin.calendar":   1765097191001,
  "plugin.battery":    1765097191002,
  "plugin.focus":      1765097191003,
  "plugin.notes":      1765097191004,
  "plugin.quicklinks": 1765099207000,
  "plugin.photos":     1765101694000,
  "plugin.shortcuts":  1765101725000,
  "plugin.reminders":  1765101771000,
  "plugin.music":      1765101799000,
  "plugin.clipboard":   1796865300000,
  "plugin.filedrop":    1796900000000,
  "plugin.capture":     1797390000000,
  "plugin.calculator":  1797390300000,
  "plugin.colorpicker": 1797390600000,
  "plugin.finance":     1797663601000,
  "plugin.countdown":   1797663602000,
  "plugin.express":     1797663603000,
  "plugin.dailyfeed":   1797663604000,
  "plugin.appusage":    1797897600000,
  "plugin.dailyquote":  1797663605000,
  "plugin.quicktools":  1797663606000,
  "plugin.galleryfeed": 1797663607000,
  "plugin.horoscope":   1797663608000
};

let libPreviewUnmounts = [];
let libRenderGen = 0;

function disposeLibraryPreviews() {
  for (const fn of libPreviewUnmounts) {
    try { fn(); } catch {}
  }
  libPreviewUnmounts = [];
}

function getLibraryPreviewNativeDims(size) {
  const [cw, hrSpan] = SIZE_SPANS[size] || SIZE_SPANS.Small;
  return {
    w: cw * UNIT + (cw - 1) * GAP,
    h: hrSpan * HALF_ROW + (hrSpan - 1) * GAP
  };
}

function computeLibraryPreviewScale() {
  const cols = Math.max(MIN_COLS, Math.min(getMaxAllowedCols(), Number(state.settings[columnKey()]) || 2));
  const fallbackGridW = cols * UNIT + (cols - 1) * GAP;
  const gridW = gridWrap?.clientWidth || fallbackGridW;
  const availW = Math.max(240, gridW - 26);
  const baseTwoColW = UNIT * 2 + GAP; // 312px
  return Math.min(1, +(availW / baseTwoColW).toFixed(4));
}

function updateLibraryPreviewScales() {
  if (!wlibGrid) return;
  const scale = computeLibraryPreviewScale();
  const gapPx = Math.max(10, Math.round(GAP * scale));
  wlibGrid.querySelectorAll(".lib-prev-top-row").forEach(row => {
    row.style.setProperty("--lib-gap", `${gapPx}px`);
  });
  wlibGrid.querySelectorAll(".lib-prev-stage").forEach(stage => {
    const nw = Number(stage.dataset.nw || UNIT);
    const nh = Number(stage.dataset.nh || UNIT);
    stage.style.width = `${Math.round(nw * scale)}px`;
    stage.style.height = `${Math.round(nh * scale)}px`;
    const widgetEl = stage.querySelector(".lib-preview-widget");
    if (widgetEl) {
      widgetEl.style.transform = `scale(${scale})`;
    }
  });
}

async function mountPreviewPluginCard(stageEl, inst, pluginDesc, scale, gen) {
  const el = document.createElement("article");
  el.className = "widget lib-preview-widget";
  el.dataset.size = inst.size;
  el.dataset.id = inst.id;
  const { w, h } = getLibraryPreviewNativeDims(inst.size);
  el.style.width = `${w}px`;
  el.style.height = `${h}px`;
  el.style.transform = `scale(${scale})`;
  stageEl.appendChild(el);

  try {
    let mod = loadedPluginModules.get(pluginDesc.id);
    if (!mod) {
      mod = await import(pluginDesc.entryUrl);
      loadedPluginModules.set(pluginDesc.id, mod);
    }
    if (gen !== libRenderGen) return;

    const previewClipItems = (Array.isArray(state.clipboardItems) && state.clipboardItems.length)
      ? state.clipboardItems
      : [
          { id: "prev_cb_1", text: "https://github.com/gyl-coding/MinusOne", preview: "https://github.com/gyl-coding/MinusOne", timeMs: Date.now() - 120000, pinned: true },
          { id: "prev_cb_2", text: "MinusOne 桌面小组件侧边栏", preview: "MinusOne 桌面小组件侧边栏", timeMs: Date.now() - 360000, pinned: false }
        ];

    const previewCtx = {
      instance: inst,
      isEditing: () => false,
      getLanguage: () => getLanguage(),
      t: text => t(text),
      getTelemetry: () => state.telemetry,
      getBluetoothBatteries: () => state.bluetoothBatteries,
      getPhotos: () => state.photos,
      getPhotoFiles: () => state.photoFiles,
      getSwitches: () => state.switches,
      weather: {
        preview: true,
        getData: () => state.weather,
        getCityMeta: () => ({
          locationId: state.settings.weatherLocationId,
          cityName: state.settings.weatherCityName,
          parentCity: state.settings.weatherParentCity
        }),
        refresh: () => {},
        searchCity: () => {},
        selectCity: () => {}
      },
      clipboard: {
        getItems: () => previewClipItems,
        copy: () => {},
        pin: () => {},
        remove: () => {},
        clear: () => {}
      },
      fileDrop: {
        getState: () => state.fileDrop,
        toggle: () => {},
        refresh: () => {},
        pickDir: () => {},
        openDir: () => {},
        sendToPeer: () => {}
      },
      getPluginConfig: () => state.pluginConfigs[pluginDesc.id] || null,
      savePluginConfig: () => {},
      readCache: key => requestScopedCache(true, pluginDesc.id, key),
      writeCache: () => {},
      notify: () => {},
      scheduleFocusDeadline: () => {},
      completeFocusDeadline: () => {},
      syncCalendarIcs: () => {},
      saveConfig: () => {},
      copyText: () => {},
      launch: () => {},
      mediaControl: () => {},
      execSystemSwitch: () => {},
      requestLyrics: () => {},
      pickQuickLink: () => {},
      pickPhotoFiles: () => {},
      capture: () => {}
    };

    const handle = mod.mount(el, previewCtx);
    if (handle) {
      handle.updateTelemetry?.(state.telemetry, state.cpuHistory);
      if (handle.unmount) {
        libPreviewUnmounts.push(() => { try { handle.unmount(); } catch {} });
      }
    }
  } catch {
    el.innerHTML = `<div class="w-title">${escapeNtfHtml(pluginDesc.name)}</div>`;
  }
}

const BUNDLED_AUTHOR_AVATARS = {
  gyl: "assets/avatars/gyl.png",
  sk: "assets/avatars/sk.png"
};
const resolvedAuthorAvatarCache = new Map();
const giteeAvatarPromiseCache = new Map();
const liveAvatarProbeCache = new Map();

function resolveGiteeUserAvatarAsync(giteeUser) {
  const key = String(giteeUser || "").trim().toLowerCase();
  if (!key) return Promise.resolve("");
  if (giteeAvatarPromiseCache.has(key)) return giteeAvatarPromiseCache.get(key);
  const p = (async () => {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      const resp = await fetch(`https://gitee.com/api/v5/users/${encodeURIComponent(giteeUser)}`, {
        signal: ctrl.signal
      });
      clearTimeout(timer);
      if (!resp.ok) return "";
      const data = await resp.json();
      const url = String(data?.avatar_url || "").trim();
      return /^https?:\/\//i.test(url) ? url : "";
    } catch {
      return "";
    }
  })();
  giteeAvatarPromiseCache.set(key, p);
  return p;
}

function buildAuthorAvatarCandidates(def) {
  const list = [];
  const push = url => {
    if (url && /^https?:\/\//i.test(url) && !list.includes(url)) list.push(url);
  };
  const cacheKey = `${def.avatar || ""}|${def.homepage || ""}`;
  const cached = resolvedAuthorAvatarCache.get(cacheKey);
  if (cached) push(cached);

  if (def.avatar) push(def.avatar);

  const hp = String(def.homepage || "").trim();
  if (/^https?:\/\//i.test(hp)) {
    const ghProfile = hp.match(/^https?:\/\/(?:www\.)?github\.com\/([A-Za-z0-9-]+)(?:\/|$|\?|#)/i);
    const ghPages = hp.match(/^https?:\/\/([A-Za-z0-9-]+)\.github\.io(?:\/|$|\?|#)/i);
    const ghUser = ghProfile?.[1] || ghPages?.[1] || "";
    if (ghUser) {
      push(`https://github.com/${ghUser}.png?size=64`);
    }
    try {
      const u = new URL(hp);
      const dirPath = u.pathname.endsWith("/")
        ? u.pathname
        : u.pathname.replace(/[^/]*$/, "");
      const baseDir = `${u.origin}${dirPath}`;
      push(`${baseDir}favicon.png`);
      push(`${baseDir}favicon.ico`);
      push(`${u.origin}/favicon.png`);
      push(`${u.origin}/favicon.ico`);
      push(`${u.origin}/apple-touch-icon.png`);
    } catch {}
  }
  return { cacheKey, urls: list };
}

function probeImageUrlAsync(url, timeoutMs = 5000) {
  return new Promise(resolve => {
    if (!url || !/^https?:\/\//i.test(url)) {
      resolve("");
      return;
    }
    const probe = new Image();
    probe.decoding = "async";
    let settled = false;
    const finish = ok => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      probe.onload = null;
      probe.onerror = null;
      resolve(ok ? (probe.currentSrc || url) : "");
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    probe.onload = () => finish(probe.naturalWidth > 0);
    probe.onerror = () => finish(false);
    probe.src = url;
  });
}

function probeLiveAuthorAvatarAsync(def) {
  const probeKey = `${def.author || ""}|${def.avatar || ""}|${def.homepage || ""}`;
  if (liveAvatarProbeCache.has(probeKey)) return liveAvatarProbeCache.get(probeKey);
  const { cacheKey, urls: baseCandidates } = buildAuthorAvatarCandidates(def);
  const hpStr = String(def.homepage || "").trim();
  const giteeMatch = !def.avatar && hpStr.match(/^https?:\/\/(?:www\.)?gitee\.com\/([A-Za-z0-9_-]+)(?:\/|$|\?|#)/i);

  const task = (async () => {
    let candidates = baseCandidates;
    if (giteeMatch?.[1] && !resolvedAuthorAvatarCache.has(cacheKey)) {
      const gUrl = await resolveGiteeUserAvatarAsync(giteeMatch[1]);
      if (gUrl) {
        candidates = [gUrl, ...baseCandidates.filter(u => u !== gUrl)];
      }
    }
    for (const url of candidates) {
      const loaded = await probeImageUrlAsync(url, 5000);
      if (loaded) {
        resolvedAuthorAvatarCache.set(cacheKey, loaded);
        return loaded;
      }
    }
    setTimeout(() => {
      if (liveAvatarProbeCache.get(probeKey) === task) {
        liveAvatarProbeCache.delete(probeKey);
      }
    }, 60000);
    return "";
  })();

  liveAvatarProbeCache.set(probeKey, task);
  return task;
}

function createAuthorBadgeEl(def, compact = false) {
  const hasValidHomepage = /^https?:\/\//i.test(def.homepage || "");
  const authorEl = document.createElement(hasValidHomepage ? "button" : "span");
  authorEl.className = "lib-group-author"
    + (hasValidHomepage ? " is-link" : "")
    + (compact ? " is-compact" : "");
  if (hasValidHomepage) {
    authorEl.type = "button";
    authorEl.title = "访问作者";
  }

  const avatarBox = document.createElement("span");
  avatarBox.className = "lib-author-avatar";
  avatarBox.textContent = def.author.slice(0, 1).toUpperCase();

  const authorKey = String(def.author || "").trim().toLowerCase();
  const bundledSrc = BUNDLED_AUTHOR_AVATARS[authorKey] || "";
  const img = document.createElement("img");
  img.className = "lib-author-avatar-img";
  img.alt = "";
  img.decoding = "async";

  if (bundledSrc) {
    img.src = bundledSrc;
    img.classList.add("is-loaded");
    img.addEventListener("error", () => {
      if (img.getAttribute("src") !== bundledSrc) {
        img.src = bundledSrc;
        img.classList.add("is-loaded");
      }
    });
    avatarBox.appendChild(img);
    probeLiveAuthorAvatarAsync(def).then(liveUrl => {
      if (liveUrl && img.isConnected) {
        img.src = liveUrl;
        img.classList.add("is-loaded");
      }
    });
  } else {
    probeLiveAuthorAvatarAsync(def).then(liveUrl => {
      if (!liveUrl || !avatarBox.isConnected) return;
      img.addEventListener("load", () => img.classList.add("is-loaded"));
      img.addEventListener("error", () => img.remove());
      img.src = liveUrl;
      avatarBox.appendChild(img);
    });
  }
  authorEl.appendChild(avatarBox);

  const dotEl = document.createElement("span");
  dotEl.className = "lib-author-dot";
  dotEl.setAttribute("aria-hidden", "true");
  dotEl.textContent = "·";
  authorEl.appendChild(dotEl);

  const authorTxt = document.createElement("span");
  authorTxt.className = "lib-author-name";
  authorTxt.textContent = def.author;
  authorEl.appendChild(authorTxt);

  if (hasValidHomepage) {
    authorEl.insertAdjacentHTML(
      "beforeend",
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 17L17 7"/><path d="M8 7h9v9"/></svg>'
    );
    authorEl.addEventListener("pointerdown", e => e.stopPropagation());
    authorEl.addEventListener("click", e => {
      e.preventDefault();
      e.stopPropagation();
      postHost({ type: "launch", target: def.homepage });
    });
  }
  return authorEl;
}

function renderLibrary() {
  disposeLibraryPreviews();
  const gen = ++libRenderGen;
  wlibGrid.innerHTML = "";
  if (!state.editing) return;

  const activeTypeIds = new Set(state.settings[widgetKey()].map(w => normalizeWidgetTypeId(w.typeId)));
  const isPro = !!state.license?.isPro;
  const pluginMap = new Map(state.plugins.map(p => [p.id, p]));

  const allDefs = state.plugins
    .map((p, idx) => {
      const loc = getPluginLocalizedMeta(p.id, p.name, p.description);
      return {
        typeId: p.id,
        name: loc.name,
        desc: loc.description,
        author: String(p.author || "").trim(),
        homepage: String(p.homepage || "").trim(),
        avatar: String(p.avatar || "").trim(),
        defaultSize: p.defaultSize || "Small",
        createdUnixMs: p.createdUnixMs || FALLBACK_PLUGIN_DEV_TS[p.id] || (1800000000000 + idx),
        isPlugin: true,
        isProOnly: !!p.isProOnly
      };
    })
    .filter(def => !activeTypeIds.has(def.typeId))
    .sort((a, b) => a.createdUnixMs - b.createdUnixMs);

  if (!allDefs.length) {
    const empty = document.createElement("div");
    empty.className = "lib-empty";
    empty.textContent = "全部组件均已添加";
    wlibGrid.appendChild(empty);
    return;
  }

  const scale = computeLibraryPreviewScale();
  const gapPx = Math.max(10, Math.round(GAP * scale));

  const buildPreviewCard = (def, sz) => {
    const { w, h } = getLibraryPreviewNativeDims(sz);
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "lib-prev-card";
    btn.dataset.sz = sz;

    const stage = document.createElement("div");
    stage.className = "lib-prev-stage";
    stage.dataset.nw = String(w);
    stage.dataset.nh = String(h);
    stage.style.width = `${Math.round(w * scale)}px`;
    stage.style.height = `${Math.round(h * scale)}px`;

    const previewInst = {
      id: `libprev_${def.typeId}_${sz}_${gen}`,
      typeId: def.typeId,
      size: sz,
      order: 0,
      config: {}
    };

    if (pluginMap.has(def.typeId)) {
      mountPreviewPluginCard(stage, previewInst, pluginMap.get(def.typeId), scale, gen);
    }

    btn.appendChild(stage);
    btn.addEventListener("click", () => {
      if (def.isProOnly && !state.license?.isPro) {
        setLicenseOpen(true);
        return;
      }
      addWidgetFromCatalog(def, sz);
    });
    return btn;
  };

  for (const def of allDefs) {
    const group = document.createElement("div");
    group.className = "lib-group";
    if (def.isProOnly) {
      group.classList.add("is-pro-only");
      if (!isPro) group.classList.add("is-locked");
    }

    const title = document.createElement("div");
    title.className = "lib-group-title";
    const titleMain = document.createElement("div");
    titleMain.className = "lib-group-title-main";
    const titleTxt = document.createElement("span");
    titleTxt.textContent = def.name;
    titleMain.appendChild(titleTxt);
    if (def.isProOnly) {
      const badge = document.createElement("i");
      badge.className = "pro-tag";
      badge.textContent = "PRO";
      titleMain.appendChild(badge);
    }
    title.appendChild(titleMain);

    if (def.author) {
      title.appendChild(createAuthorBadgeEl(def, false));
    }
    group.appendChild(title);

    const bento = document.createElement("div");
    bento.className = "lib-previews-bento";

    const topRow = document.createElement("div");
    topRow.className = "lib-prev-top-row";
    topRow.style.setProperty("--lib-gap", `${gapPx}px`);
    topRow.appendChild(buildPreviewCard(def, "Slim"));
    topRow.appendChild(buildPreviewCard(def, "Small"));
    bento.appendChild(topRow);

    bento.appendChild(buildPreviewCard(def, "Medium"));
    bento.appendChild(buildPreviewCard(def, "Large"));

    group.appendChild(bento);
    wlibGrid.appendChild(group);
  }
}

/* ============================================================
   Edit Mode, Left Resize Grip, Settings Sheet & Sync
   ============================================================ */
// 关闭内嵌弹层和打开独立设置合并为一条消息，避免中间状态触发侧栏下沉。
let openingStandalone = false;
function openPluginSettings(id, path) {
  if (!state.pluginSettingsGroups?.some(g => g.id === id && g.settings?.length)) return;
  const target = typeof path === "string" && path ? id + "/" + path : id;
  if (state.settings.settingsOpenMode !== "panel") return openStandaloneSettings("plugins/" + target);
  setSettingsOpen(true);
  const index = getAccordionSections().findIndex(el => el.dataset.accSec === "plugins");
  if (index >= 0) applyAccordionActiveIndex(index, false);
  pluginSettings.reveal(target);
}

// 普通模式下右键只在当前卡片临时显示设置，不触发布局编辑。
function hideQuickSettings() {
  gridWrap.querySelector(".widget.quick-settings")?.classList.remove("quick-settings");
}
function leaveQuickSettings(e) {
  e.currentTarget.classList.remove("quick-settings");
}
gridWrap.addEventListener("contextmenu", e => {
  if (state.editing || state.settingsOpen || state.licenseOpen) return;
  const card = e.target.closest(".widget");
  if (!card?.matches(":hover") || !card.querySelector(":scope > .w-mini-gear")) return;
  e.preventDefault();
  e.stopPropagation();
  hideQuickSettings();
  card.classList.add("quick-settings");
  card.addEventListener("pointerleave", leaveQuickSettings, { once: true });
}, true);
window.addEventListener("blur", hideQuickSettings);

// 设置入口由清单决定，刷新插件时同步增删。
function syncSettingsGear(ctrl) {
  const { el, typeId } = ctrl;
  const existing = el.querySelector(":scope > .w-mini-gear");
  if (!state.pluginSettingsGroups?.some(g => g.id === typeId && g.settings?.length)) {
    el.classList.remove("quick-settings");
    existing?.remove();
    return;
  }
  if (existing) return;
  const gear = document.createElement("button");
  gear.type = "button";
  gear.className = "w-mini-gear";
  gear.dataset.noEditHold = "1";
  gear.title = t("插件设置");
  gear.setAttribute("aria-label", gear.title);
  gear.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;
  gear.onpointerdown = e => e.stopPropagation();
  gear.onclick = e => {
    e.stopPropagation();
    if (!state.editing && !el.classList.contains("quick-settings")) return;
    hideQuickSettings();
    openPluginSettings(typeId);
  };
  el.append(gear);
}

function openStandaloneSettings(tab) {
  openingStandalone = true;
  try {
    setEditing(false);
    setLicenseOpen(false);
    setSettingsOpen(false);
  } finally {
    openingStandalone = false;
  }
  postHost({ type: "openStandaloneSettings", tab });
}

function pushUiState() {
  if (openingStandalone) return;
  postHost({ type: "uiState", editing: state.editing, settingsOpen: !!(state.settingsOpen || state.licenseOpen) });
}

function setEditing(on) {
  hideQuickSettings();
  if (state.editing === on) return;
  cancelSnapAnimation();
  needsUserScrollSnap = false;
  lastClampedSnapTarget = -1;
  programmaticScrollGuardUntil = performance.now() + 450;
  state.editing = on;
  if (!on) expandedStackId = null;
  panel.classList.toggle("editing", on);
  document.getElementById("btnEdit")?.classList.toggle("on", on);
  layout();
  if (on) {
    setSettingsOpen(false);
    setLicenseOpen(false);
    eachCtrl(ctrl => {
      ctrl.closeSearch?.();
      ctrl.tickClock?.();
      ctrl.updateTelemetry?.(state.telemetry, state.cpuHistory);
    });
    postHost({ type: "refreshPlugins" });
    renderLibrary();
  } else {
    disposeLibraryPreviews();
    pruneUnusedPluginModules();
    if (wlibGrid) wlibGrid.innerHTML = "";
    if (panelBody) {
      const maxScroll = Math.max(0, panelBody.scrollHeight - panelBody.clientHeight);
      if (panelBody.scrollTop > maxScroll) {
        panelBody.scrollTop = maxScroll;
      }
      if (document.body.dataset.widgetGlass === "1" || state.settings.widgetTransparency > 0) {
        panelBody.style.setProperty("--scroll-y", `${panelBody.scrollTop}px`);
      }
      programmaticScrollGuardUntil = performance.now() + 450;
    }
  }
  pushUiState();
}

function setSettingsOpen(on) {
  state.settingsOpen = on;
  sheet.classList.toggle("open", on);
  document.getElementById("btnSettings")?.classList.toggle("on", on);
  if (on) {
    setEditing(false);
    if (state.licenseOpen) setLicenseOpen(false);
    resetSettingsAccordionOnOpen();
  }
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
  pushUiState();
}

/* 伪液态玻璃的模糊底：加载壁纸时用离屏 Canvas 一次性预烘焙出深/浅色两张毛玻璃贴图，
   彻底消除每张卡片 ::before 实时跑 26px Gaussian Blur 着色器带来的持续 GPU 消耗。 */
function bakeBlurredWallpaperTextures(img, screenW) {
  try {
    const nw = img.naturalWidth || 1920;
    const nh = img.naturalHeight || 1080;
    const targetLong = 480;
    const scale = Math.min(1, targetLong / Math.max(nw, nh, 1));
    const cw = Math.max(120, Math.round(nw * scale));
    const ch = Math.max(90, Math.round(nh * scale));
    const dispRatio = Math.max(1, (screenW || 1600) / cw);
    const pad = Math.max(20, Math.ceil(32 / dispRatio) + 6);

    const srcCanvas = document.createElement("canvas");
    srcCanvas.width = cw + pad * 2;
    srcCanvas.height = ch + pad * 2;
    const sctx = srcCanvas.getContext("2d");
    if (!sctx) return null;
    // 先铺一层同色延伸边防止高斯模糊采样到透明黑边产生暗角，再叠加精确中心图
    sctx.drawImage(img, 0, 0, cw + pad * 2, ch + pad * 2);
    sctx.drawImage(img, pad, pad, cw, ch);

    const renderVariant = filterCss => {
      const out = document.createElement("canvas");
      out.width = cw;
      out.height = ch;
      const octx = out.getContext("2d");
      if (!octx) return null;
      octx.filter = filterCss;
      octx.drawImage(srcCanvas, -pad, -pad);
      const dataUrl = out.toDataURL("image/jpeg", 0.86);
      out.width = 0;
      out.height = 0;
      return dataUrl;
    };

    const rDark = Math.max(4, +(26 / dispRatio).toFixed(2));
    const rLight = Math.max(4, +(28 / dispRatio).toFixed(2));
    // 桌面合成使用无偏色的模糊壁纸，透明度和主题色由卡片统一控制。
    const neutralDataUrl = renderVariant(`blur(${rLight}px)`);
    const darkDataUrl = renderVariant(`blur(${rDark}px) saturate(1.75) brightness(0.92)`);
    const lightDataUrl = renderVariant(`blur(${rLight}px) saturate(1.35) brightness(1.36)`);
    srcCanvas.width = 0;
    srcCanvas.height = 0;
    if (!darkDataUrl || !lightDataUrl) return null;
    return { darkDataUrl, lightDataUrl, neutralDataUrl };
  } catch {
    return null;
  }
}

function applyWallpaperVars(w, iw, ih, baked) {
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
  if (baked?.neutralDataUrl) {
    s.setProperty("--desktop-wall", `url("${baked.neutralDataUrl}")`);
    document.body.dataset.desktopTexture = "1";
  } else {
    delete document.body.dataset.desktopTexture;
    s.removeProperty("--desktop-wall");
  }
  if (baked && baked.darkDataUrl && baked.lightDataUrl) {
    s.removeProperty("--wallpaper");
    s.setProperty("--wallpaper-blur-dark", `url("${baked.darkDataUrl}")`);
    s.setProperty("--wallpaper-blur-light", `url("${baked.lightDataUrl}")`);
    document.body.classList.remove("wall-unbaked");
  } else {
    s.setProperty("--wallpaper", `url("${w.url}")`);
    s.removeProperty("--wallpaper-blur-dark");
    s.removeProperty("--wallpaper-blur-light");
    document.body.classList.add("wall-unbaked");
  }
  s.setProperty("--wall-w", `${bw}px`);
  s.setProperty("--wall-h", `${bh}px`);
  // 居中偏移是壁纸左上角的屏幕坐标，减去面板原点即为面板内坐标。
  s.setProperty("--wall-x", `${offX - w.x}px`);
  s.setProperty("--wall-y", `${offY - w.y}px`);
  s.setProperty("--wall-repeat", repeat);
  document.body.dataset.wallpaper = "1";
}

function applyWallpaper(w) {
  const generation = ++wallpaperGeneration;
  const body = document.body;
  if (!w || !w.url) {
    wallpaperCache = null;
    delete body.dataset.desktopTexture;
    document.documentElement.style.removeProperty("--desktop-wall");
    body.dataset.wallpaper = "0";
    return Promise.resolve();
  }

  // 同一张壁纸已解码缓存时同步更新偏移（0ms 无闪屏，直接复用已烘焙贴图）
  if (wallpaperCache && wallpaperCache.url === w.url) {
    applyWallpaperVars(w, wallpaperCache.w, wallpaperCache.h, wallpaperCache.baked);
    return Promise.resolve();
  }

  return new Promise(resolve => {
    let settled = false;
    const done = (ok, img) => {
      if (settled) return;
      settled = true;
      // 在两种窗口间快速切换时，晚返回的旧壁纸不能覆盖新布局的偏移。
      if (generation !== wallpaperGeneration) {
        resolve();
        return;
      }
      if (ok) {
        const baked = bakeBlurredWallpaperTextures(img, w.screenW);
        wallpaperCache = { url: w.url, w: img.naturalWidth, h: img.naturalHeight, baked };
        applyWallpaperVars(w, img.naturalWidth, img.naturalHeight, baked);
      } else {
        delete body.dataset.desktopTexture;
        body.dataset.wallpaper = "0";
      }
      if (img) {
        img.onload = null;
        img.onerror = null;
        img.src = "";
      }
      resolve();
    };
    const img = new Image();
    img.crossOrigin = "anonymous";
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

const proHintTimers = new Map();
function showProInlinePrompt(elId, text) {
  const hint = document.getElementById(elId);
  if (hint) {
    hint.textContent = text;
    hint.classList.add("show");
    if (proHintTimers.has(elId)) clearTimeout(proHintTimers.get(elId));
    proHintTimers.set(elId, setTimeout(() => {
      proHintTimers.delete(elId);
      hint.classList.remove("show");
    }, 3200));
  }
  if (!isSettingsAccordionAuto()) {
    document.getElementById("settingsLicHost")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }
}

/* ============================================================
   设置页分组展开模式：始终展开 vs 自动展开（一次滑动切换一个二级分组并丝滑展开，标题完整显示零裁切、零滚动抖动）
   ============================================================ */
const sheetBodyEl = document.getElementById("sheetBody");
let activeAccIdx = 0;
let accAnimClearTimer = null;
let accWheelAccum = 0;
let accLastWheelEventAt = 0;
let accLastWheelStepAt = 0;
let accWheelLockedDir = 0;
let accWheelMinAbsDy = Infinity;
let accSwitchGuardUntil = 0;
let accInnerScrollLockDir = 0;
let accLastInnerScrollAt = 0;

function resetAccordionGestureLock() {
  accWheelAccum = 0;
  accWheelLockedDir = 0;
  accWheelMinAbsDy = Infinity;
  accSwitchGuardUntil = 0;
  accInnerScrollLockDir = 0;
  accLastInnerScrollAt = 0;
}

// 为每个分组 .sec-body 自动包裹一层 .sec-inner，用于 CSS Grid 0fr <-> 1fr 平滑高度过渡
function ensureAccordionInnerWrappers() {
  document.querySelectorAll("#sheet .sheet-sec[data-acc-sec] > .sec-body").forEach(body => {
    if (body.children.length === 1 && body.firstElementChild?.classList.contains("sec-inner")) return;
    const inner = document.createElement("div");
    inner.className = "sec-inner";
    while (body.firstChild) inner.appendChild(body.firstChild);
    body.appendChild(inner);
  });
}
ensureAccordionInnerWrappers();

function isSettingsAccordionAuto() {
  return String(state.settings.settingsSectionMode || "always") === "auto";
}

function getAccordionSections() {
  return [...document.querySelectorAll("#sheet .sheet-sec[data-acc-sec]")]
    .filter(sec => !sec.classList.contains("is-gone"));
}

function markSheetAccordionAnimating(ms = 380) {
  sheet?.classList.add("acc-animating");
  if (accAnimClearTimer) clearTimeout(accAnimClearTimer);
  accAnimClearTimer = setTimeout(() => {
    accAnimClearTimer = null;
    sheet?.classList.remove("acc-animating");
  }, ms);
}

function applyAccordionActiveIndex(idx, animate = true) {
  const secs = getAccordionSections();
  if (!secs.length) return secs;
  if (!animate && sheet) {
    sheet.classList.add("acc-no-anim");
  } else if (animate) {
    markSheetAccordionAnimating(380);
  }

  if (!isSettingsAccordionAuto()) {
    secs.forEach(s => s.classList.remove("acc-collapsed"));
  } else {
    const clamped = Math.max(0, Math.min(secs.length - 1, idx));
    activeAccIdx = clamped;
    if (sheetBodyEl) sheetBodyEl.scrollTop = 0;
    secs.forEach((s, i) => s.classList.toggle("acc-collapsed", i !== clamped));
  }

  if (!animate && sheet) {
    void sheet.offsetHeight;
    requestAnimationFrame(() => sheet.classList.remove("acc-no-anim"));
  }
  return secs;
}

function resetSettingsAccordionOnOpen() {
  if (!sheetBodyEl) return;
  resetAccordionGestureLock();
  if (isSettingsAccordionAuto()) {
    sheetBodyEl.scrollTop = 0;
    applyAccordionActiveIndex(0, false);
  } else {
    applyAccordionActiveIndex(0, false);
  }
}

function syncSettingsSectionModeControls(animate = false) {
  const mode = isSettingsAccordionAuto() ? "auto" : "always";
  document.body.dataset.secMode = mode;
  document.querySelectorAll("#segSecMode button").forEach(b =>
    b.classList.toggle("on", b.dataset.secMode === mode));
  if (mode === "auto" && sheetBodyEl) {
    sheetBodyEl.scrollTop = 0;
  }
  resetAccordionGestureLock();
  applyAccordionActiveIndex(activeAccIdx, animate);
}

// 自动展开模式：拦截滚轮/触控板滑动；单步手势锁 + 动画过渡期屏蔽惯性穿透 + 触底惯性吸附
sheetBodyEl?.addEventListener("wheel", e => {
  if (!state.settingsOpen || !isSettingsAccordionAuto()) return;

  const secs = getAccordionSections();
  if (secs.length <= 1) return;

  let dy = e.deltaY;
  if (e.deltaMode === 1) dy *= 32;
  else if (e.deltaMode === 2) dy *= 240;
  if (Math.abs(dy) < 0.2) return;

  const dir = dy > 0 ? 1 : -1;
  const absDy = Math.abs(dy);
  const now = performance.now();
  const gapMs = now - accLastWheelEventAt;
  accLastWheelEventAt = now;

  // 刚切换完分组的过渡动画窗口内，同向惯性直接吞掉，既不滚动新分组也不连跳多组
  if (accWheelLockedDir === dir && now < accSwitchGuardUntil) {
    e.preventDefault();
    accWheelMinAbsDy = Math.min(accWheelMinAbsDy, absDy);
    return;
  }

  const maxBodyScroll = Math.max(0, sheetBodyEl.scrollHeight - sheetBodyEl.clientHeight);
  if (maxBodyScroll > 2) {
    const canScrollDown = dir > 0 && sheetBodyEl.scrollTop < maxBodyScroll - 2;
    const canScrollUp = dir < 0 && sheetBodyEl.scrollTop > 2;
    if (canScrollDown || canScrollUp) {
      if (accWheelLockedDir === dir && gapMs <= 220) {
        e.preventDefault();
        accWheelMinAbsDy = Math.min(accWheelMinAbsDy, absDy);
        return;
      }
      accWheelLockedDir = 0;
      accWheelAccum = 0;
      accWheelMinAbsDy = Infinity;
      accInnerScrollLockDir = dir;
      accLastInnerScrollAt = now;
      return;
    }
  }
  e.preventDefault();

  // 超高分组内部滚到顶/底边界时，同一次滑动的剩余惯性直接吸收锁定，避免顺势跳过分组
  if (accInnerScrollLockDir === dir && gapMs <= 220 && now - accLastInnerScrollAt <= 220) {
    accWheelLockedDir = dir;
    accWheelMinAbsDy = absDy;
    accWheelAccum = 0;
    accInnerScrollLockDir = 0;
    accLastInnerScrollAt = now;
    return;
  }
  accInnerScrollLockDir = 0;

  // 单步手势锁解锁条件：1) 滚动停顿超过 220ms；2) 明确反向滚动；3) 惯性彻底衰减到低谷后再次明显主动推滑
  if (
    gapMs > 220 ||
    (accWheelLockedDir !== 0 && dir !== accWheelLockedDir && absDy >= 4) ||
    (accWheelLockedDir !== 0 && now - accLastWheelStepAt > 620 && accWheelMinAbsDy <= 2.5 && absDy >= 42)
  ) {
    accWheelLockedDir = 0;
    accWheelAccum = 0;
    accWheelMinAbsDy = Infinity;
  }

  if (accWheelLockedDir !== 0) {
    accWheelMinAbsDy = Math.min(accWheelMinAbsDy, absDy);
    return;
  }

  if (accWheelAccum !== 0 && Math.sign(accWheelAccum) !== dir) {
    accWheelAccum = 0;
  }
  accWheelAccum += dy;
  if (Math.abs(accWheelAccum) < 24) return;

  accWheelAccum = 0;
  accWheelLockedDir = dir;
  accWheelMinAbsDy = absDy;
  accLastWheelStepAt = now;
  accSwitchGuardUntil = now + 460;

  const nextIdx = Math.max(0, Math.min(secs.length - 1, activeAccIdx + dir));
  if (nextIdx === activeAccIdx) return;

  applyAccordionActiveIndex(nextIdx, true);
}, { passive: false });

// 自动展开模式下点击任意已折叠分组标题，原地平滑展开该分组
sheetBodyEl?.addEventListener("click", e => {
  if (!isSettingsAccordionAuto()) return;
  const head = e.target.closest(".sheet-sec[data-acc-sec] > .sec-head");
  if (!head || e.target.closest("button, input, a, .help-tip")) return;
  const sec = head.parentElement;
  const secs = getAccordionSections();
  const idx = secs.indexOf(sec);
  if (idx < 0 || idx === activeAccIdx) return;

  applyAccordionActiveIndex(idx, true);
});

function showColProPrompt(targetCols, sidebar) {
  showProInlinePrompt(sidebar ? "sideColProHint" : "colProHint", `${targetCols} 列需开通 Pro 专业版`);
}

function syncBottomBarControls() {
  const isPro = !!state.license?.isPro;
  const effMode = (isPro && String(state.settings.bottomBarMode || "always") === "autoHide")
    ? "autoHide"
    : "always";
  document.body.dataset.bottomBar = effMode;
  if (effMode !== "autoHide") {
    setBottomBarPeek(false);
  }
  document.getElementById("rowBottomBar")?.classList.toggle("is-locked-setting", !isPro);
  document.querySelectorAll("#segBottomBar button").forEach(b => {
    const isAuto = b.dataset.barMode === "autoHide";
    b.classList.toggle("on", b.dataset.barMode === effMode);
    b.classList.toggle("locked", !isPro && isAuto);
  });
}

function isLongPressEditMode() {
  return String(state.settings.editTriggerMode || "longPress").toLowerCase() !== "button";
}

function syncEditTriggerControls() {
  const mode = isLongPressEditMode() ? "longPress" : "button";
  document.body.dataset.editTrigger = mode;
  document.querySelectorAll("#segEditTrigger button").forEach(b => {
    b.classList.toggle("on", b.dataset.editMode === mode);
  });
}

function syncResizeModeControls() {
  const mode = getWidgetResizeMode();
  document.body.dataset.resizeMode = mode;
  document.querySelectorAll("#segResizeMode button").forEach(b => {
    b.classList.toggle("on", b.dataset.resizeMode === mode);
  });
}

function syncWidgetStackingControls() {
  const isPro = !!state.license?.isPro;
  const on = isWidgetStackingEnabled();
  document.querySelector("[data-bool=independentSidebar]")?.classList.toggle("is-locked-setting", !isPro);
  document.getElementById("rowWidgetStacking")?.classList.toggle("is-locked-setting", !isPro);
  document.getElementById("swWidgetStacking")?.classList.toggle("on", on);
}

document.getElementById("lnkWindowsBanners")?.addEventListener("click", e => {
  e.preventDefault();
  e.stopPropagation();
  postHost({ type: "openWindowsBannerSettings" });
});

function syncTakeoverSysNtfSub() {
  const sub = document.getElementById("lblTakeoverSysNtfSub");
  if (!sub) return;
  const enabled = !!state.settings.takeoverSystemNotifications && state.settings.notificationsEnabled !== false;
  if (enabled && state.sysNotifyAccessStatus === "denied") {
    sub.innerHTML = '系统通知访问权限未开启，<a href="#" class="ntf-perm-link" id="lnkOpenSysNtfPerm">点击前往系统设置开启</a>';
    document.getElementById("lnkOpenSysNtfPerm")?.addEventListener("click", e => {
      e.preventDefault();
      e.stopPropagation();
      postHost({ type: "openSystemNotificationSettings" });
    });
  } else {
    sub.textContent = "按应用分组收录，新消息由 MinusOne 提醒并从 Windows 通知中心移除，原生横幅可能短暂显示";
  }
}

function syncAutoHideDelayControls() {
  const isPro = !!state.license?.isPro;
  const enabled = !!state.settings.autoHideOnMouseLeave;
  const rowEl = document.getElementById("rowAutoHideDelay");
  rowEl?.classList.toggle("is-disabled", !enabled);
  rowEl?.classList.toggle("is-locked-setting", !isPro);

  const rawMs = isPro
    ? Math.round(Math.max(0, Math.min(5000, Number(state.settings.autoHideDelayMs ?? 400))) / 200) * 200
    : 400;
  const sec = rawMs / 1000;
  const lbl = document.getElementById("lblAutoHideDelayVal");
  if (lbl) {
    lbl.textContent = rawMs === 0 ? "0 秒 (立即)" : `${sec.toFixed(1)} 秒`;
  }
  const rng = document.getElementById("rngAutoHideDelay");
  if (rng) {
    const valStr = sec.toFixed(1);
    if (rng.value !== valStr) rng.value = valStr;
    rng.style.setProperty("--pct", `${((rawMs / 5000) * 100).toFixed(1)}%`);
    rng.style.setProperty("--free-pct", "0%");
    rng.classList.toggle("has-lock", !isPro);
  }
}

function syncMetricsRefreshControls() {
  const isPro = !!state.license?.isPro;
  document.getElementById("rowMetricsRefresh")?.classList.toggle("is-locked-setting", !isPro);
  const sec = isPro
    ? Math.max(1, Math.min(5, Math.round(Number(state.settings.metricsRefreshIntervalSec) || 2)))
    : 2;
  const lbl = document.getElementById("lblMetricsRefreshVal");
  if (lbl) lbl.textContent = `${sec} 秒`;

  // 根据刷新周期动态匹配圆环平滑增长过渡时长（1s->0.58s, 2s->1.05s, 3~5s->1.35s）
  const ringDur = Math.min(1.35, Math.max(0.58, sec * 0.52)).toFixed(2);
  document.body.style.setProperty("--sys-ring-dur", `${ringDur}s`);

  const rng = document.getElementById("rngMetricsRefresh");
  if (rng) {
    if (Number(rng.value) !== sec) rng.value = String(sec);
    const pct = ((sec - 1) / 4) * 100;
    rng.style.setProperty("--pct", `${pct.toFixed(1)}%`);
    rng.style.setProperty("--free-pct", "0%");
    rng.classList.toggle("has-lock", !isPro);
  }
  document.querySelectorAll("#metricsMarks span[data-sec]").forEach(sp => {
    const s = Number(sp.dataset.sec);
    const locked = !isPro && s !== 2;
    sp.classList.toggle("on", s === sec);
    sp.classList.toggle("locked", locked);
    sp.innerHTML = `<em>${s}s</em>`;
  });
}

function resolveWidgetTransparencyPct() {
  if (typeof state.settings.widgetTransparency === "number" && Number.isFinite(state.settings.widgetTransparency)) {
    return Math.max(0, Math.min(100, Math.round(state.settings.widgetTransparency)));
  }
  return state.settings.widgetTransparent ? 10 : 0;
}

// 通知与操作栏保留原有着色，卡片单独使用当前模式的材质参数。
function setGlassProperties(pct, prefix) {
  const style = document.body.style;
  const t = pct / 100;
  const isLight = state.effectiveTheme === "light";
  style.setProperty(prefix + "glass-strength", String(t));
  const glassBg = glassBackground(t, isLight);
  const sheenScale = t * (isLight ? 0.48 : 0.24);
  const glassSheen = isLight
    ? `linear-gradient(135deg, rgba(255,255,255,${+(0.58 * sheenScale).toFixed(3)}) 0%, rgba(255,255,255,${+(0.20 * sheenScale).toFixed(3)}) 30%, rgba(255,255,255,${+(0.08 * sheenScale).toFixed(3)}) 55%, rgba(255,255,255,${+(0.28 * sheenScale).toFixed(3)}) 100%)`
    : `linear-gradient(135deg, rgba(255,255,255,${+(0.20 * sheenScale).toFixed(3)}) 0%, rgba(255,255,255,${+(0.05 * sheenScale).toFixed(3)}) 24%, rgba(255,255,255,0) 46%, rgba(255,255,255,0) 62%, rgba(255,255,255,${+(0.07 * sheenScale).toFixed(3)}) 86%, rgba(255,255,255,${+(0.14 * sheenScale).toFixed(3)}) 100%)`;
  // 预模糊壁纸绘在卡片底色上方，限制叠加强度，避免底色被再次冲淡。
  const blurOp = +(t * (isLight ? 0.08 : 0.04)).toFixed(3);

  style.setProperty(prefix + "glass-bg", glassBg);
  style.setProperty(prefix + "glass-sheen", glassSheen);
  style.setProperty(prefix + "wall-blur-op", String(blurOp));
}

function syncColumnSlider() {
  const independent = hasIndependentLayout();
  document.getElementById("swIndependentSidebar").classList.toggle("on", independent);
  document.getElementById("columnLabel").textContent = independent ? "桌面列数" : "组件列数";
  document.getElementById("rowSideCols").style.display = independent ? "" : "none";
  syncColumnControl(false);
  syncColumnControl(true);
}

function syncColumnControl(sidebar) {
  const rngCols = document.getElementById(sidebar ? "rngSideCols" : "rngCols");
  const lblVal = document.getElementById(sidebar ? "lblSideColsVal" : "lblColsVal");
  const isPro = !!state.license?.isPro;
  const maxScreen = Math.max(4, getScreenMaxCols());
  const curCols = Math.max(MIN_COLS, Math.min(getMaxAllowedCols(), Number(state.settings[sidebar ? "sidebarColumns" : "columns"]) || 2));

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
}

function formatBytesMB(bytes) {
  if (!bytes || bytes <= 0) return "";
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

function syncUpdateControls() {
  const u = state.update || {};
  document.getElementById("storeUpdateHint").classList.toggle("is-gone", u.isSupported !== false);
  const wrap = document.getElementById("updControlsWrap");
  if (wrap) {
    wrap.classList.toggle("is-gone", u.isSupported === false);
  }
  document.getElementById("swAutoUpdate")?.classList.toggle("on", state.settings.autoUpdateEnabled !== false);

  const hasUpd = !!(u.isSupported !== false && u.hasUpdate);
  document.body.dataset.hasUpdate = hasUpd ? "1" : "0";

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
    msgEl.textContent = u.message || "正在检查更新（Gitee 优先）...";
    actBtn.classList.add("is-hidden");
    actBtn.classList.remove("primary");
  } else if (st === "installing") {
    const verTxt = u.latestVersion ? `v${u.latestVersion}` : "新版本";
    msgEl.textContent = u.message || `正在自动安装 ${verTxt} 并重启...`;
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

document.getElementById("btnOpenPlugins").addEventListener("click", () => postHost({ type: "openPluginsFolder" }));
document.getElementById("btnOpenLog").addEventListener("click", () => postHost({ type: "openLogFile" }));
document.querySelectorAll("#secAbout [data-project]").forEach(button => {
  button.addEventListener("click", () => postHost({ type: "launch", target: button.dataset.project }));
});
document.getElementById("btnAuthor").addEventListener("click", () => {
  postHost({ type: "launch", target: "https://gyl-coding.github.io/gyl_coding/" });
});
const pluginSettings = createPluginSettings(postHost, state, [createAgendaEditor()]);

const widgetBlurRegions = trackBlurRegions(panel, panelBody, gridWrap, postHost);
const syncWidgetBackground = bindWidgetBackground(state, postHost, profile => {
  const body = document.body;
  const glass = profile.glass && profile.glassTransparency > 0;
  body.dataset.widgetGlass = glass ? "1" : "0";
  if (glass) {
    setGlassProperties(profile.glassTransparency, "--card-");
    panelBody.style.setProperty("--scroll-y", panelBody.scrollTop + "px");
  } else {
    const opacity = profile.glass ? 100 : 100 - profile.solidTransparency;
    body.style.setProperty("--solid-opacity", opacity + "%");
  }
  widgetBlurRegions.setLevel(glass ? profile.blur : 0);
});
function syncAppearanceAndControls() {
  const prevLang = getLanguage();
  const nextLang = setLanguage(state.settings.language || "zh-CN");
  pluginSettings.render();
  const selLang = document.getElementById("selLanguage");
  if (selLang) populateLanguageSelect(selLang, nextLang);
  if (prevLang !== nextLang) {
    eachCtrl(ctrl => ctrl.onLanguageChanged?.(nextLang));
    if (typeof ntfGroups !== "undefined" && ntfGroups?.size) {
      ntfGroups.forEach(g => renderNotificationGroupDom(g, !!g.expanded));
    }
  }

  document.body.dataset.theme = state.effectiveTheme;
  const legacyPct = resolveWidgetTransparencyPct();
  document.body.dataset.widgetTransparent = legacyPct > 0 ? "1" : "0";
  setGlassProperties(legacyPct, "--");
  syncWidgetBackground();

  document.querySelectorAll("#segTheme button").forEach(b =>
    b.classList.toggle("on", b.dataset.themeMode.toLowerCase() === String(state.settings.theme).toLowerCase()));

  document.getElementById("swDesktopAlways")?.classList.toggle("on", !!state.settings.desktopAlwaysVisible);
  document.getElementById("swRightFloat")?.classList.toggle("on", !!state.settings.rightEdgeFloatEnabled);
  document.getElementById("swHideEdgeIndicator")?.classList.toggle("on", !!state.settings.hideEdgeIndicator);
  document.getElementById("rowHideEdgeIndicator")?.classList.toggle("is-disabled", !state.settings.rightEdgeFloatEnabled);
  document.getElementById("swAutoHide")?.classList.toggle("on", !!state.settings.autoHideOnMouseLeave);
  document.getElementById("swGameMode")?.classList.toggle("on", !!state.settings.gameModeEnabled);
  document.getElementById("swStartup")?.classList.toggle("on", !!state.startupEnabled);
  document.getElementById("swAutoUpdate")?.classList.toggle("on", state.settings.autoUpdateEnabled !== false);
  syncNotificationControls();

  const isPro = !!state.license?.isPro;
  // 未激活入口只在免费版出现；CSS 依赖 body[data-license] 控制显隐
  document.body.dataset.license = isPro ? "pro" : "free";
  const maxCols = getMaxAllowedCols();
  if (state.settings[columnKey()] > maxCols) {
    state.settings[columnKey()] = maxCols;
    postHost({ type: "setColumns", sidebar: usingSidebar, cols: maxCols });
    layout();
  }
  syncResizeTip(state.settings[columnKey()], false);

  syncColumnSlider();
  syncSettingsOpenModeControls();
  syncSettingsSectionModeControls();
  syncBottomBarControls();
  syncEditTriggerControls();
  syncResizeModeControls();
  syncWidgetStackingControls();
  syncAutoHideDelayControls();
  syncMetricsRefreshControls();
  layout();
  if (isPro) {
    ["independentProHint", "colProHint", "sideColProHint", "bottomBarProHint", "stackingProHint", "hideDelayProHint", "metricsProHint", "ntfDurProHint", "ntfStackProHint", "ntfExpandProHint"].forEach(id =>
      document.getElementById(id)?.classList.remove("show"));
  }
  if (state.editing) {
    renderLibrary();
  }
  syncUpdateControls();
  syncLicenseCards();
  translateDom(document.body);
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

  const secBadge = document.getElementById("licSecBadge");
  if (secBadge) {
    secBadge.textContent = isPro ? "已激活" : "未激活";
    secBadge.classList.toggle("pro", isPro);
    secBadge.title = isPro ? badgeTitle : "尚未激活 Pro 专业版";
  }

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

// Left-edge column resize grip (Edit mode only: free 2..3 cols, Pro unlimited integer multiples fitting screen)
function syncResizeTip(cols, hitFreeCap = false, dragging = false) {
  if (!resizeTip) return;
  const isPro = !!state.license?.isPro;
  if (hitFreeCap) {
    resizeTip.innerHTML = `<span>${cols} 列 · 开通可扩展更多列</span><i class="pro-tag">PRO</i>`;
  } else if (!isPro && cols > FREE_MAX_COLS) {
    resizeTip.innerHTML = `<span>${cols} 列</span><i class="pro-tag">PRO</i>`;
  } else if (!isPro && !dragging) {
    resizeTip.textContent = `${cols} 列 · 拖动调列（4+列 PRO）`;
  } else {
    resizeTip.textContent = `${cols} 列`;
  }
}

let colDrag = null;
resizeGrip.addEventListener("pointerdown", e => {
  if (!state.editing) return;
  colDrag = { startScreenX: e.screenX, startCols: state.settings[columnKey()] };
  panel.classList.add("col-resizing");
  syncResizeTip(state.settings[columnKey()], false, true);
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
  syncResizeTip(snapped, hitFreeCap, true);
  if (snapped !== state.settings[columnKey()]) {
    state.settings[columnKey()] = snapped;
    syncColumnSlider();
    postHost({ type: "setColumns", sidebar: usingSidebar, cols: snapped });
    layout();
    updateLibraryPreviewScales();
  }
});

window.addEventListener("pointerup", () => {
  if (!colDrag) return;
  colDrag = null;
  panel.classList.remove("col-resizing");
  syncResizeTip(state.settings[columnKey()], false, false);
});

function syncSettingsOpenModeControls() {
  const mode = String(state.settings.settingsOpenMode || "window").toLowerCase() === "panel" ? "panel" : "window";
  document.querySelectorAll("#segSettingsOpenMode button").forEach(b => {
    b.classList.toggle("on", b.dataset.openMode === mode);
  });
}

// Bottom dock actions
document.getElementById("btnEdit").addEventListener("click", () => setEditing(true));
document.getElementById("btnDone").addEventListener("click", () => setEditing(false));
document.getElementById("btnSettings").addEventListener("click", () => {
  if (String(state.settings.settingsOpenMode || "window").toLowerCase() !== "panel") {
    openStandaloneSettings();
  } else {
    setSettingsOpen(true);
  }
});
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

document.getElementById("segSettingsOpenMode")?.addEventListener("click", e => {
  const btn = e.target.closest("button[data-open-mode]");
  if (!btn) return;
  const mode = btn.dataset.openMode === "window" ? "window" : "panel";
  state.settings.settingsOpenMode = mode;
  postHost({ type: "setSettingsOpenMode", mode });
  syncSettingsOpenModeControls();
  if (mode === "window") {
    openStandaloneSettings();
  }
});

document.getElementById("segSecMode")?.addEventListener("click", e => {
  const btn = e.target.closest("button[data-sec-mode]");
  if (!btn) return;
  const mode = btn.dataset.secMode === "auto" ? "auto" : "always";
  if (state.settings.settingsSectionMode === mode) return;
  state.settings.settingsSectionMode = mode;
  postHost({ type: "setSettingsSectionMode", mode });
  accWheelAccum = 0;
  activeAccIdx = 0;
  if (mode === "auto" && sheetBodyEl && sheetBodyEl.scrollTop > 0) {
    sheetBodyEl.scrollTop = 0;
  }
  syncSettingsSectionModeControls(true);
});

function previewColumnSlider(cols, sidebar) {
  if (!Number.isFinite(cols) || cols < MIN_COLS) return;
  const maxScreen = Math.max(4, getScreenMaxCols());
  const clamped = Math.max(MIN_COLS, Math.min(maxScreen, Math.round(cols)));
  if (!state.license?.isPro && clamped > FREE_MAX_COLS) {
    syncColumnSlider();
    showColProPrompt(clamped, sidebar);
    return;
  }
  document.getElementById(sidebar ? "sideColProHint" : "colProHint")?.classList.remove("show");
  const rngCols = document.getElementById(sidebar ? "rngSideCols" : "rngCols");
  const lblVal = document.getElementById(sidebar ? "lblSideColsVal" : "lblColsVal");
  if (lblVal) lblVal.textContent = `${clamped} 列`;
  if (rngCols) {
    const span = Math.max(1, maxScreen - MIN_COLS);
    const pct = ((clamped - MIN_COLS) / span) * 100;
    rngCols.style.setProperty("--pct", `${pct.toFixed(1)}%`);
  }
}

function trySelectColumns(cols, sidebar) {
  if (!Number.isFinite(cols) || cols < MIN_COLS) return;
  if (!state.license?.isPro && cols > FREE_MAX_COLS) {
    syncColumnSlider();
    showColProPrompt(cols, sidebar);
    return;
  }
  document.getElementById(sidebar ? "sideColProHint" : "colProHint")?.classList.remove("show");
  if (state.settings[sidebar ? "sidebarColumns" : "columns"] !== cols) {
    state.settings[sidebar ? "sidebarColumns" : "columns"] = cols;
    postHost({ type: "setColumns", sidebar, cols });
    layout();
  }
  syncColumnSlider();
}

for (const sidebar of [false, true]) {
  const input = document.getElementById(sidebar ? "rngSideCols" : "rngCols");
  input.addEventListener("input", () => previewColumnSlider(Number(input.value), sidebar));
  input.addEventListener("change", () => trySelectColumns(Number(input.value), sidebar));
}

document.getElementById("segBottomBar")?.addEventListener("click", e => {
  const btn = e.target.closest("button[data-bar-mode]");
  if (!btn) return;
  const mode = btn.dataset.barMode;
  if (mode === "autoHide" && !state.license?.isPro) {
    syncBottomBarControls();
    showProInlinePrompt("bottomBarProHint", "自动隐藏需开通 Pro 专业版");
    return;
  }
  document.getElementById("bottomBarProHint")?.classList.remove("show");
  state.settings.bottomBarMode = mode === "autoHide" ? "autoHide" : "always";
  setBottomBarPeek(false);
  postHost({ type: "setBottomBarMode", mode: state.settings.bottomBarMode });
  syncBottomBarControls();
  layout();
});

document.getElementById("segEditTrigger")?.addEventListener("click", e => {
  const btn = e.target.closest("button[data-edit-mode]");
  if (!btn) return;
  const mode = btn.dataset.editMode === "longPress" ? "longPress" : "button";
  if (state.settings.editTriggerMode === mode) return;
  state.settings.editTriggerMode = mode;
  postHost({ type: "setEditTriggerMode", mode });
  syncEditTriggerControls();
});

document.getElementById("segResizeMode")?.addEventListener("click", e => {
  const btn = e.target.closest("button[data-resize-mode]");
  if (!btn) return;
  const mode = btn.dataset.resizeMode === "drag" ? "drag" : "toggle";
  if (state.settings.widgetResizeMode === mode) return;
  state.settings.widgetResizeMode = mode;
  postHost({ type: "setWidgetResizeMode", mode });
  syncResizeModeControls();
});

document.getElementById("rowWidgetStacking")?.addEventListener("click", () => {
  if (!state.license?.isPro) {
    syncWidgetStackingControls();
    showProInlinePrompt("stackingProHint", "组件堆叠需开通 Pro 专业版");
    return;
  }
  document.getElementById("stackingProHint")?.classList.remove("show");
  const next = !state.settings.widgetStackingEnabled;
  state.settings.widgetStackingEnabled = next;
  if (!next) {
    expandedStackId = null;
    state.settings[widgetKey()].forEach(w => {
      delete w.stackId;
      w.stackOrder = 0;
      w.stackActive = false;
    });
    persistWidgets();
  }
  postHost({ type: "setBool", key: "widgetStackingEnabled", value: next });
  syncWidgetStackingControls();
  layout();
});

// 长按任意小组件 1 秒进入编辑模式（仅在「长按组件编辑」选项下启用）
let longPressEditState = null;
let suppressLongPressClickUntil = 0;

function cancelLongPressEdit() {
  if (!longPressEditState) return;
  if (longPressEditState.holdVisualTimer) clearTimeout(longPressEditState.holdVisualTimer);
  if (longPressEditState.fireTimer) clearTimeout(longPressEditState.fireTimer);
  longPressEditState.widgetEl?.classList.remove("is-edit-holding");
  longPressEditState = null;
}

gridWrap?.addEventListener("pointerdown", e => {
  cancelLongPressEdit();
  if (state.editing || state.settingsOpen || state.licenseOpen) return;
  if (!isLongPressEditMode()) return;
  if (e.button !== 0) return;
  const widgetEl = e.target?.closest?.(".widget");
  if (!widgetEl) return;
  if (e.target?.closest?.('input, textarea, select, [contenteditable="true"], .mu-progress, .mu-vol, .mu-vol-track, [data-no-edit-hold]')) return;

  const holdVisualTimer = setTimeout(() => {
    if (longPressEditState?.widgetEl === widgetEl) {
      widgetEl.classList.add("is-edit-holding");
    }
  }, 220);

  const fireTimer = setTimeout(() => {
    if (longPressEditState?.widgetEl !== widgetEl) return;
    cancelLongPressEdit();
    suppressLongPressClickUntil = performance.now() + 1000;
    setEditing(true);
  }, 1000);

  longPressEditState = {
    widgetEl,
    startX: e.clientX,
    startY: e.clientY,
    holdVisualTimer,
    fireTimer
  };
}, { capture: true });

window.addEventListener("pointermove", e => {
  if (!longPressEditState) return;
  const dist = Math.hypot(e.clientX - longPressEditState.startX, e.clientY - longPressEditState.startY);
  if (dist > 7) cancelLongPressEdit();
}, { passive: true });

window.addEventListener("pointerup", cancelLongPressEdit, { passive: true });
window.addEventListener("pointercancel", cancelLongPressEdit, { passive: true });
window.addEventListener("blur", cancelLongPressEdit, { passive: true });
panelBody?.addEventListener("wheel", cancelLongPressEdit, { passive: true });
panelBody?.addEventListener("scroll", cancelLongPressEdit, { passive: true });

window.addEventListener("click", e => {
  if (performance.now() < suppressLongPressClickUntil) {
    e.preventDefault();
    e.stopPropagation();
    suppressLongPressClickUntil = 0;
  }
}, true);

let hideDelayPostTimer = null;
document.getElementById("rngAutoHideDelay")?.addEventListener("input", e => {
  const rawSec = Number(e.currentTarget.value);
  const snappedMs = Math.round(Math.max(0, Math.min(5, rawSec)) * 5) * 200;
  if (!state.license?.isPro) {
    syncAutoHideDelayControls();
    if (snappedMs !== 400) {
      showProInlinePrompt("hideDelayProHint", "自定义延迟需开通 Pro 专业版");
    }
    return;
  }
  document.getElementById("hideDelayProHint")?.classList.remove("show");
  state.settings.autoHideDelayMs = snappedMs;
  syncAutoHideDelayControls();
  if (hideDelayPostTimer) clearTimeout(hideDelayPostTimer);
  hideDelayPostTimer = setTimeout(() => {
    hideDelayPostTimer = null;
    postHost({ type: "setAutoHideDelayMs", ms: snappedMs });
  }, 60);
});

document.getElementById("rngAutoHideDelay")?.addEventListener("change", e => {
  if (!state.license?.isPro) {
    syncAutoHideDelayControls();
    return;
  }
  if (hideDelayPostTimer) { clearTimeout(hideDelayPostTimer); hideDelayPostTimer = null; }
  const snappedMs = Math.round(Math.max(0, Math.min(5, Number(e.currentTarget.value))) * 5) * 200;
  postHost({ type: "setAutoHideDelayMs", ms: snappedMs });
});

function trySelectMetricsRefresh(sec) {
  if (!Number.isFinite(sec)) return;
  const clamped = Math.max(1, Math.min(5, Math.round(sec)));
  if (!state.license?.isPro) {
    syncMetricsRefreshControls();
    if (clamped !== 2) {
      showProInlinePrompt("metricsProHint", "1~5秒刷新需开通 Pro 专业版");
    }
    return;
  }
  document.getElementById("metricsProHint")?.classList.remove("show");
  if (state.settings.metricsRefreshIntervalSec !== clamped) {
    state.settings.metricsRefreshIntervalSec = clamped;
    postHost({ type: "setMetricsRefreshInterval", seconds: clamped });
  }
  syncMetricsRefreshControls();
}

document.getElementById("rngMetricsRefresh")?.addEventListener("input", e => {
  trySelectMetricsRefresh(Number(e.currentTarget.value));
});

document.getElementById("metricsMarks")?.addEventListener("click", e => {
  const sp = e.target.closest("span[data-sec]");
  if (!sp) return;
  trySelectMetricsRefresh(Number(sp.dataset.sec));
});

document.querySelectorAll(".sw-row[data-bool]").forEach(row => {
  row.addEventListener("click", e => {
    if (row.classList.contains("is-disabled")) return;
    if (e.target.closest(".help-tip")) {
      e.stopPropagation();
      return;
    }
    const key = row.dataset.bool;
    if (key === "independentSidebar" && !state.license?.isPro) {
      showProInlinePrompt("independentProHint", t("侧滑独立布局需开通 Pro 专业版"));
      return;
    }
    state.settings[key] = !state.settings[key];
    if (key === "independentSidebar") syncActiveLayout();
    postHost({ type: "setBool", key, value: state.settings[key] });
    syncAppearanceAndControls();
  });
});

function syncNotificationControls() {
  const isPro = !!state.license?.isPro;
  const enabled = state.settings.notificationsEnabled !== false;
  if (state.switches.notificationsEnabled !== enabled) {
    state.switches.notificationsEnabled = enabled;
    eachCtrl(ctrl => ctrl.onSwitchesUpdated?.(state.switches));
  }
  document.getElementById("swNotifyEnabled")?.classList.toggle("on", enabled);
  document.getElementById("swTakeoverSysNtf")?.classList.toggle("on", !!state.settings.takeoverSystemNotifications);
  document.getElementById("ntfOpts")?.classList.toggle("is-disabled", !enabled);
  syncTakeoverSysNtfSub();

  syncNotifyPosition(state.settings.notificationPosition);

  const dur = getAllowedNotificationDurationSec(state.settings.notificationDurationSeconds ?? 5);
  if (!isPro && Number(state.settings.notificationDurationSeconds) > 5) {
    state.settings.notificationDurationSeconds = 5;
  }
  const lblDur = document.getElementById("lblNotifyDurVal");
  if (lblDur) lblDur.textContent = dur >= 31 ? "手动关闭" : `${dur} 秒`;
  const rngDur = document.getElementById("rngNotifyDur");
  if (rngDur) {
    if (Number(rngDur.value) !== dur) rngDur.value = String(dur);
    rngDur.style.setProperty("--pct", `${((dur / 31) * 100).toFixed(1)}%`);
    rngDur.style.setProperty("--free-pct", `${((5 / 31) * 100).toFixed(1)}%`);
    rngDur.classList.toggle("has-lock", !isPro);
  }

  const stackCnt = getAllowedMaxStackGroups(state.settings.notificationMaxStackGroups ?? 2);
  if (!isPro && Number(state.settings.notificationMaxStackGroups) !== 2) {
    state.settings.notificationMaxStackGroups = 2;
  }
  document.getElementById("rowNotifyStack")?.classList.toggle("is-locked-setting", !isPro);
  const lblStack = document.getElementById("lblNotifyStackVal");
  if (lblStack) lblStack.textContent = `${stackCnt} 组`;
  const rngStack = document.getElementById("rngNotifyStack");
  if (rngStack) {
    if (Number(rngStack.value) !== stackCnt) rngStack.value = String(stackCnt);
    rngStack.style.setProperty("--pct", `${(((stackCnt - 2) / 3) * 100).toFixed(1)}%`);
    rngStack.style.setProperty("--free-pct", "0%");
    rngStack.classList.toggle("has-lock", !isPro);
  }
  document.querySelectorAll("#ntfStackMarks span[data-cnt]").forEach(sp => {
    const c = Number(sp.dataset.cnt);
    const isProCnt = c > 2;
    const locked = !isPro && isProCnt;
    sp.classList.toggle("on", c === stackCnt);
    sp.classList.toggle("locked", locked);
    sp.innerHTML = `<em>${c}组</em>`;
  });

  const expandMode = (isPro && String(state.settings.notificationExpandMode || "single").toLowerCase() === "multi")
    ? "multi"
    : "single";
  if (!isPro && state.settings.notificationExpandMode !== "single") {
    state.settings.notificationExpandMode = "single";
  }
  document.getElementById("rowNotifyExpand")?.classList.toggle("is-locked-setting", !isPro);
  document.querySelectorAll("#segNotifyExpand button").forEach(b => {
    const isMulti = b.dataset.expandMode === "multi";
    b.classList.toggle("on", b.dataset.expandMode === expandMode);
    b.classList.toggle("locked", !isPro && isMulti);
  });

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
  const rawSec = Math.max(0, Math.min(31, Math.round(Number(e.currentTarget.value) || 0)));
  if (!state.license?.isPro && rawSec > 5) {
    state.settings.notificationDurationSeconds = 5;
    syncNotificationControls();
    showProInlinePrompt("ntfDurProHint", "5 秒以上悬停时长需开通 Pro 专业版");
    if (ntfDurTimer) clearTimeout(ntfDurTimer);
    ntfDurTimer = setTimeout(() => {
      ntfDurTimer = null;
      postHost({ type: "setNotificationDuration", seconds: 5 });
    }, 60);
    return;
  }
  document.getElementById("ntfDurProHint")?.classList.remove("show");
  state.settings.notificationDurationSeconds = rawSec;
  syncNotificationControls();
  if (ntfDurTimer) clearTimeout(ntfDurTimer);
  ntfDurTimer = setTimeout(() => {
    ntfDurTimer = null;
    postHost({ type: "setNotificationDuration", seconds: rawSec });
  }, 60);
});

document.getElementById("rngNotifyDur")?.addEventListener("change", e => {
  if (ntfDurTimer) { clearTimeout(ntfDurTimer); ntfDurTimer = null; }
  const rawSec = Math.max(0, Math.min(31, Math.round(Number(e.currentTarget.value) || 0)));
  const sec = !state.license?.isPro ? Math.min(5, rawSec) : rawSec;
  if (!state.license?.isPro && rawSec > 5) {
    state.settings.notificationDurationSeconds = 5;
    syncNotificationControls();
  }
  postHost({ type: "setNotificationDuration", seconds: sec });
});

function trySelectNotifyStackGroups(cnt) {
  if (!Number.isFinite(cnt)) return;
  const clamped = Math.max(2, Math.min(5, Math.round(cnt)));
  if (!state.license?.isPro) {
    syncNotificationControls();
    if (clamped !== 2) {
      showProInlinePrompt("ntfStackProHint", "自定义通知分组数量需开通 Pro 专业版");
    }
    return;
  }
  document.getElementById("ntfStackProHint")?.classList.remove("show");
  if (state.settings.notificationMaxStackGroups !== clamped) {
    state.settings.notificationMaxStackGroups = clamped;
    postHost({ type: "setNotificationStackGroups", count: clamped });
    // 不丢弃已有通知分组，仅动态调整可见分组视口高度
    syncNotificationGroupsViewportCap();
    refreshNotificationLayout();
    setTimeout(() => refreshNotificationLayout(), 340);
  }
  syncNotificationControls();
}

document.getElementById("rngNotifyStack")?.addEventListener("input", e => {
  trySelectNotifyStackGroups(Number(e.currentTarget.value));
});

document.getElementById("ntfStackMarks")?.addEventListener("click", e => {
  const sp = e.target.closest("span[data-cnt]");
  if (!sp) return;
  trySelectNotifyStackGroups(Number(sp.dataset.cnt));
});

document.getElementById("segNotifyExpand")?.addEventListener("click", e => {
  const btn = e.target.closest("button[data-expand-mode]");
  if (!btn) return;
  const mode = btn.dataset.expandMode === "multi" ? "multi" : "single";
  if (mode === "multi" && !state.license?.isPro) {
    syncNotificationControls();
    showProInlinePrompt("ntfExpandProHint", "各自展开需开通 Pro 专业版");
    return;
  }
  document.getElementById("ntfExpandProHint")?.classList.remove("show");
  state.settings.notificationExpandMode = mode;
  postHost({ type: "setNotificationExpandMode", mode });
  if (mode === "single") {
    const firstExpanded = ntfGroups.find(g => g.expanded && !g.closing);
    if (firstExpanded) {
      collapseOtherNotificationGroups(firstExpanded.key);
    }
  }
  syncNotificationControls();
});

let testNtfPreviewIdx = 0;
const TEST_NTF_SAMPLES = [
  { cat: "shortcuts", catLabel: "快捷开关", title: "清理内存", body: "释放 205 MB 内存，系统运行更加流畅" },
  { cat: "focus", catLabel: "专注计时", title: "专注 25 分钟", body: "第 1/4 轮专注达成，起身活动休息 5 分钟吧！" },
  { cat: "reminder", catLabel: "提醒事项", title: "待办提醒", body: "回顾今日核心待办事项（18:00）" },
  { cat: "filedrop", catLabel: "局域网快传", title: "收到文件", body: "设计规范_v3.pdf（来自 Office-PC）" },
  { cat: "clipboard", catLabel: "剪切板", title: "已复制内容", body: "已自动保存最新剪切板文本至历史记录" },
  { cat: "shortcuts", catLabel: "快捷开关", title: "清理内存", body: "释放 585 MB 内存，系统运行更加流畅" },
  { cat: "focus", catLabel: "专注计时", title: "短休息", body: "休息时间结束，准备进入第 2/4 轮专注（25 分钟）" }
];
const layoutResetResult = bindLayoutReset(postHost);

document.getElementById("btnTestNotify")?.addEventListener("click", e => {
  e.stopPropagation();
  const sample = TEST_NTF_SAMPLES[testNtfPreviewIdx % TEST_NTF_SAMPLES.length];
  testNtfPreviewIdx++;
  postHost({
    type: "notify",
    title: t(sample.title),
    body: t(sample.body),
    category: sample.cat,
    categoryLabel: t(sample.catLabel),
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
  if (e.defaultPrevented) return;
  if (e.key === "Escape") {
    if (document.querySelector("dialog[open]")) return;
    if (state.licenseOpen) setLicenseOpen(false);
    else if (state.settingsOpen) setSettingsOpen(false);
    else if (state.editing) setEditing(false);
    else if (gridWrap.querySelector(".widget.quick-settings")) hideQuickSettings();
    else postHost({ type: "close" });
  }
});


// 切回桌面或窗口从系统遮挡态恢复可见时，0ms 解除暂停并通知宿主立刻复核遮挡状态
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && state.visible) {
    if (document.body.classList.contains("paused")) {
      document.body.classList.remove("paused");
      syncObservedWidgets();
    }
    postHost({ type: "checkOcclusionNow" });
  }
});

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
    if (node?.closest?.("#btnEdit, #btnSettings, #btnUnlicensed, .lib-prev-card")) return null;
    let cur = node;
    while (cur && cur !== document.body) {
      if (cur.nodeType === 1) {
        if (cur.hasAttribute("title")) {
          const origVal = getOriginalAttr(cur, "title");
          setTranslatableAttr(cur, "data-m1-tip", origVal);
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
      const origTip = getOriginalAttr(host, "data-m1-tip") || host.dataset.m1Tip || "";
      tipEl.textContent = t(origTip);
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
  onLanguageChange(() => {
    if (activeTarget && activeTarget.isConnected && tipEl.classList.contains("show")) {
      const origTip = getOriginalAttr(activeTarget, "data-m1-tip") || activeTarget.dataset.m1Tip || "";
      const nextText = t(origTip);
      if (nextText) {
        tipEl.textContent = nextText;
        positionTip(activeTarget);
        return;
      }
    }
    hideTip();
  });
})();

document.addEventListener("click", e => {
  if (e.target?.matches?.('input[type="file"]')) {
    postHost({ type: "setModalDialogOpen", open: true });
  }
}, true);
document.addEventListener("change", e => {
  if (e.target?.matches?.('input[type="file"]')) {
    postHost({ type: "setModalDialogOpen", open: false });
  }
}, true);
document.addEventListener("cancel", e => {
  if (e.target?.matches?.('input[type="file"]')) {
    postHost({ type: "setModalDialogOpen", open: false });
  }
}, true);

const selLanguageEl = document.getElementById("selLanguage");
if (selLanguageEl) {
  populateLanguageSelect(selLanguageEl, state.settings.language || "zh-CN");
  selLanguageEl.addEventListener("change", () => {
    const next = setLanguage(selLanguageEl.value);
    state.settings.language = next;
    syncAppearanceAndControls();
    eachCtrl(ctrl => ctrl.onLanguageChanged?.(next));
    if (typeof ntfGroups !== "undefined" && ntfGroups?.size) {
      ntfGroups.forEach(g => renderNotificationGroupDom(g, !!g.expanded));
    }
    if (state.editing) {
      renderLibrary();
      layout();
    }
    postHost({ type: "setLanguage", language: next });
  });
}
installDomTranslator(document.body);

// Notify host that WebUI is ready
mountLicenseCards();
postHost({ type: "ready" });
