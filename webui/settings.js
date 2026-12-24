import { bindLayoutReset } from "./layout-reset.js";
import { syncNotifyPosition } from "./notify-position.js";
import { bindWidgetBlur } from "./widget-blur.js";
import { createPluginSettings } from "./plugin-settings.js";
import {
  installDomTranslator,
  populateLanguageSelect,
  setLanguage,
  t,
  translateDom,
} from "./i18n.js";

const MIN_COLS = 2;
const FREE_MAX_COLS = 3;

const state = {
  settings: {
    columns: 4,
    independentSidebar: true,
    sidebarColumns: 2,
    theme: "System",
    language: "zh-CN",
    desktopAlwaysVisible: true,
    rightEdgeFloatEnabled: true,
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
    updateCheckIntervalHours: 1,
    autoUpdateEnabled: true,
    notificationsEnabled: true,
    takeoverSystemNotifications: true,
    notificationPosition: "TopRight",
    notificationDurationSeconds: 5,
    notificationMaxStackGroups: 2,
    notificationExpandMode: "single",
    notificationShowDetails: true
  },
  effectiveTheme: "dark",
  license: { isPro: false, serial: null, termDays: 0 },
  licenseMessage: null,
  startupEnabled: false,
  maxScreenColumns: 6,
  pluginsDirectory: "",
  sysNotifyAccessStatus: "Unknown",
  version: "1.0.0",
  update: {
    isSupported: true,
    status: "idle",
    currentVersion: "1.0.0",
    latestVersion: null,
    message: "",
    progressPercent: 0,
    downloadedBytes: 0,
    totalBytes: 0
  }
};

function postHost(msg) {
  const invoke = window.__TAURI__?.core?.invoke || window.__TAURI_INTERNALS__?.invoke;
  if (invoke) {
    invoke("host_message", { msg }).catch(() => {});
  }
}

function switchTab(tabId) {
  const valid = document.querySelector(`.st-page[data-page="${tabId}"]`) ? tabId : "general";
  document.querySelectorAll(".st-nav-item[data-tab]").forEach(btn => {
    const on = btn.dataset.tab === valid;
    btn.classList.toggle("active", on);
    btn.setAttribute("aria-selected", on ? "true" : "false");
  });
  document.querySelectorAll(".st-page[data-page]").forEach(sec => {
    sec.classList.toggle("active", sec.dataset.page === valid);
  });
  const main = document.getElementById("stMain");
  if (main) main.scrollTop = 0;
}

document.querySelectorAll(".st-nav-item[data-tab]").forEach(btn => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

const proHintTimers = new Map();
function showProHint(id, text) {
  const el = document.getElementById(id);
  if (!el) return;
  el.innerHTML = `${t(text)} <a data-goto-license="1">${t("去激活 →")}</a>`;
  el.classList.add("show");
  el.querySelector("a[data-goto-license]")?.addEventListener("click", e => {
    e.stopPropagation();
    switchTab("license");
  });
  if (proHintTimers.has(id)) clearTimeout(proHintTimers.get(id));
  proHintTimers.set(id, setTimeout(() => {
    el.classList.remove("show");
    proHintTimers.delete(id);
  }, 4200));
}

function setSwitch(swId, lblId, on) {
  document.getElementById(swId)?.classList.toggle("on", !!on);
  const lbl = document.getElementById(lblId);
  if (lbl) lbl.textContent = on ? "开" : "关";
}

function setRangeFill(el, pct) {
  if (!el) return;
  el.style.setProperty("--pct", `${Math.max(0, Math.min(100, pct)).toFixed(1)}%`);
}

function formatBytes(n) {
  if (!n || n <= 0) return "";
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  if (n >= 1024) return `${Math.round(n / 1024)} KB`;
  return `${n} B`;
}

function syncUpdateUI() {
  const u = state.update || {};
  document.getElementById("storeUpdateHint").classList.toggle("is-hidden", u.isSupported !== false);
  const wrap = document.getElementById("updControlsWrap");
  if (wrap) wrap.classList.toggle("is-hidden", u.isSupported === false);

  const ver = u.currentVersion || state.version || "1.0.0";
  const verText = `v${ver}`;
  const navVer = document.getElementById("navVer");
  const curVer = document.getElementById("updCurVer");
  const aboutVer = document.getElementById("aboutVer");
  if (navVer) navVer.textContent = verText;
  if (curVer) curVer.textContent = verText;
  if (aboutVer) aboutVer.textContent = verText;

  const freq = Number(state.settings.updateCheckIntervalHours) || 1;
  document.querySelectorAll("#segUpdateFreq button").forEach(b => {
    b.classList.toggle("on", Number(b.dataset.hours) === freq);
  });

  const msgEl = document.getElementById("updMsg");
  const actBtn = document.getElementById("btnUpdAction");
  const progEl = document.getElementById("updProgress");
  const fillEl = document.getElementById("updFill");
  const bytesEl = document.getElementById("updBytes");
  const pctEl = document.getElementById("updPct");
  const navDot = document.getElementById("updNavDot");

  const st = String(u.status || "idle");
  const hasReady = st === "ready" || st === "downloading";
  navDot?.classList.toggle("show", hasReady && u.isSupported !== false);

  if (progEl) progEl.classList.toggle("show", st === "downloading");
  if (st === "downloading") {
    const pct = Math.max(0, Math.min(100, Number(u.progressPercent) || 0));
    if (fillEl) fillEl.style.width = `${pct}%`;
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (bytesEl) {
      bytesEl.textContent = u.totalBytes > 0
        ? `${formatBytes(u.downloadedBytes)} / ${formatBytes(u.totalBytes)}`
        : formatBytes(u.downloadedBytes);
    }
  }

  if (!msgEl || !actBtn) return;
  if (st === "checking") {
    msgEl.textContent = u.message || "正在检查新版本…";
    actBtn.classList.add("is-hidden");
  } else if (st === "downloading") {
    msgEl.textContent = u.message || `正在下载新版本 v${u.latestVersion || ""}…`;
    actBtn.classList.add("is-hidden");
  } else if (st === "installing") {
    msgEl.textContent = u.message || "正在启动安装程序…";
    actBtn.classList.add("is-hidden");
  } else if (st === "ready") {
    msgEl.textContent = u.message || `v${u.latestVersion || ""} 已下载就绪`;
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
    msgEl.textContent = u.message || `当前已是最新版本 ${verText}`;
    actBtn.textContent = "检查更新";
    actBtn.dataset.mode = "check";
    actBtn.classList.remove("is-hidden", "primary");
  }
  translateDom(document.body);
}

function syncLicenseUI() {
  const isPro = !!state.license?.isPro;
  document.body.dataset.license = isPro ? "pro" : "free";
  const serial = state.license?.serial;
  const term = state.license?.termDays;
  const badgeTitle = [serial, term === 0 ? "永久有效" : (term ? `激活后 ${term} 天` : "")]
    .filter(Boolean).join(" · ");

  ["navLicBadge", "licBadge"].forEach(id => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = isPro ? "已激活" : "未激活";
    el.classList.toggle("pro", isPro);
    el.title = isPro ? (badgeTitle || "已激活 Pro 专业版") : "尚未激活 Pro 专业版";
  });

  const desc = document.getElementById("licDesc");
  if (desc) {
    desc.textContent = isPro
      ? `已激活 Pro 专业版${badgeTitle ? `（${badgeTitle}）` : ""}，感谢支持！`
      : "微信扫码赞赏后联系作者获取激活码，粘贴至下方即可离线激活。";
  }
  document.getElementById("licInputRow")?.classList.toggle("is-gone", isPro);

  const msgEl = document.getElementById("licMsg");
  if (msgEl) {
    msgEl.textContent = state.licenseMessage?.text || "";
    msgEl.classList.toggle("err", state.licenseMessage ? !state.licenseMessage.ok : false);
  }
  translateDom(document.body);
}

document.getElementById("lnkWindowsBanners")?.addEventListener("click", e => {
  e.preventDefault();
  e.stopPropagation();
  postHost({ type: "openWindowsBannerSettings" });
});

function syncSysNotifySub() {
  const sub = document.getElementById("lblTakeoverSysNtfSub");
  const permBtn = document.getElementById("btnSysNtfPerm");
  const st = String(state.sysNotifyAccessStatus || "");
  const denied = state.settings.takeoverSystemNotifications && st.toLowerCase() === "denied";
  if (permBtn) permBtn.classList.toggle("is-hidden", !denied);
  if (sub) {
    sub.textContent = denied
      ? "Windows 已关闭「用户通知访问权限」，请点击右侧按钮在系统设置中开启"
      : "按应用分组收录，新消息由 MinusOne 提醒并从 Windows 通知中心移除，原生横幅可能短暂显示";
  }
}

const pluginSettings = createPluginSettings(postHost);
const syncWidgetBlur = bindWidgetBlur(state, postHost);

function syncAll() {
  const s = state.settings;
  const isPro = !!state.license?.isPro;

  document.body.dataset.theme = state.effectiveTheme === "light" ? "light" : "dark";
  syncLicenseUI();

  // 常规
  const lang = setLanguage(s.language || "zh-CN");
  pluginSettings.render();
  document.title = t("MinusOne 设置");
  const selLang = document.getElementById("selLanguage");
  if (selLang) populateLanguageSelect(selLang, lang);
  setSwitch("swStartup", "lblStartup", state.startupEnabled);
  setSwitch("swAutoUpdate", "lblAutoUpdate", s.autoUpdateEnabled !== false);
  const openMode = String(s.settingsOpenMode || "window").toLowerCase() === "window" ? "window" : "panel";
  document.querySelectorAll("#segOpenMode button").forEach(b => {
    b.classList.toggle("on", b.dataset.openMode === openMode);
  });
  syncUpdateUI();

  // 外观
  document.querySelectorAll("#segTheme button").forEach(b => {
    b.classList.toggle("on", b.dataset.themeMode.toLowerCase() === String(s.theme || "System").toLowerCase());
  });
  setSwitch("swTransparent", "lblTransparent", !!s.transparentBackground);

  const wt = Math.max(0, Math.min(100, Math.round(Number(s.widgetTransparency ?? 10))));
  syncWidgetBlur();
  const rngWt = document.getElementById("rngWidgetTrans");
  const lblWt = document.getElementById("lblWidgetTransVal");
  if (lblWt) lblWt.textContent = `${wt}%`;
  if (rngWt) {
    if (Number(rngWt.value) !== wt) rngWt.value = String(wt);
    setRangeFill(rngWt, wt);
  }

  const barMode = (isPro && String(s.bottomBarMode || "always") === "autoHide") ? "autoHide" : "always";
  document.querySelectorAll("#segBottomBar button").forEach(b => {
    b.classList.toggle("on", b.dataset.barMode === barMode);
    b.classList.toggle("locked", !isPro && b.dataset.barMode === "autoHide");
  });

  const secMode = String(s.settingsSectionMode || "always").toLowerCase() === "auto" ? "auto" : "always";
  document.querySelectorAll("#segSecMode button").forEach(b => {
    b.classList.toggle("on", b.dataset.secMode === secMode);
  });

  // 呼出与窗口
  setSwitch("swDesktopAlways", "lblDesktopAlways", !!s.desktopAlwaysVisible);
  setSwitch("swRightFloat", "lblRightFloat", !!s.rightEdgeFloatEnabled);
  setSwitch("swGameMode", "lblGameMode", !!s.gameModeEnabled);
  const autoHideOn = !!s.autoHideOnMouseLeave;
  setSwitch("swAutoHide", "lblAutoHide", autoHideOn);
  document.getElementById("rowAutoHideDelay")?.classList.toggle("is-disabled", !autoHideOn);

  const delayMs = isPro ? Math.max(0, Math.min(5000, Number(s.autoHideDelayMs ?? 400))) : 400;
  const delaySec = +(delayMs / 1000).toFixed(1);
  const lblDelay = document.getElementById("lblAutoHideDelayVal");
  const rngDelay = document.getElementById("rngAutoHideDelay");
  if (lblDelay) lblDelay.textContent = `${delaySec.toFixed(1)} 秒`;
  if (rngDelay) {
    if (Math.abs(Number(rngDelay.value) - delaySec) > 0.05) rngDelay.value = String(delaySec);
    setRangeFill(rngDelay, (delaySec / 5) * 100);
  }

  // 布局与组件
  const maxScreen = Math.max(4, Number(state.maxScreenColumns) || 6);
  const maxAllowed = isPro ? maxScreen : Math.min(maxScreen, FREE_MAX_COLS);
  const independent = isPro && !!s.independentSidebar;
  setSwitch("swIndependentSidebar", "lblIndependentSidebar", independent);
  document.getElementById("columnLabel").textContent = independent ? "桌面列数" : "组件列数";
  document.getElementById("rowSideCols").style.display = independent ? "" : "none";
  for (const side of [false, true]) {
    const cols = Math.max(MIN_COLS, Math.min(maxAllowed, Number(side ? s.sidebarColumns : s.columns) || 2));
    const lblCols = document.getElementById(side ? "lblSideColsVal" : "lblColsVal");
    const rngCols = document.getElementById(side ? "rngSideCols" : "rngCols");
    if (lblCols) lblCols.textContent = `${cols} 列`;
    if (rngCols) {
      rngCols.min = String(MIN_COLS);
      rngCols.max = String(maxScreen);
      if (Number(rngCols.value) !== cols) rngCols.value = String(cols);
      setRangeFill(rngCols, ((cols - MIN_COLS) / Math.max(1, maxScreen - MIN_COLS)) * 100);
    }
  }
  setSwitch("swWidgetStacking", "lblWidgetStacking", isPro && !!s.widgetStackingEnabled);

  const editMode = String(s.editTriggerMode || "longPress").toLowerCase() === "button" ? "button" : "longPress";
  document.querySelectorAll("#segEditTrigger button").forEach(b => {
    b.classList.toggle("on", b.dataset.editMode === editMode);
  });
  const resizeMode = String(s.widgetResizeMode || "drag").toLowerCase() === "toggle" ? "toggle" : "drag";
  document.querySelectorAll("#segResizeMode button").forEach(b => {
    b.classList.toggle("on", b.dataset.resizeMode === resizeMode);
  });

  const mSec = isPro ? Math.max(1, Math.min(5, Number(s.metricsRefreshIntervalSec) || 2)) : 2;
  const lblM = document.getElementById("lblMetricsRefreshVal");
  const rngM = document.getElementById("rngMetricsRefresh");
  if (lblM) lblM.textContent = `${mSec} 秒`;
  if (rngM) {
    if (Number(rngM.value) !== mSec) rngM.value = String(mSec);
    setRangeFill(rngM, ((mSec - 1) / 4) * 100);
  }

  // 通知
  const ntfOn = s.notificationsEnabled !== false;
  setSwitch("swNotifyEnabled", "lblNotifyEnabled", ntfOn);
  setSwitch("swTakeoverSysNtf", "lblTakeoverSysNtf", !!s.takeoverSystemNotifications);
  setSwitch("swNotifyDetail", "lblNotifyDetail", s.notificationShowDetails !== false);
  document.getElementById("ntfOpts")?.classList.toggle("is-disabled", !ntfOn);
  document.getElementById("ntfStyleOpts")?.classList.toggle("is-disabled", !ntfOn);
  syncSysNotifySub();

  syncNotifyPosition(s.notificationPosition);

  const rawDur = Number(s.notificationDurationSeconds ?? 5);
  const dur = isPro ? Math.max(0, Math.min(31, rawDur)) : Math.max(0, Math.min(5, rawDur));
  const lblDur = document.getElementById("lblNotifyDurVal");
  const rngDur = document.getElementById("rngNotifyDur");
  if (lblDur) lblDur.textContent = dur >= 31 ? "手动关闭" : `${dur} 秒`;
  if (rngDur) {
    if (Number(rngDur.value) !== dur) rngDur.value = String(dur);
    setRangeFill(rngDur, (dur / 31) * 100);
  }

  const stackCnt = isPro ? Math.max(2, Math.min(5, Number(s.notificationMaxStackGroups) || 2)) : 2;
  const lblStack = document.getElementById("lblNotifyStackVal");
  const rngStack = document.getElementById("rngNotifyStack");
  if (lblStack) lblStack.textContent = `${stackCnt} 组`;
  if (rngStack) {
    if (Number(rngStack.value) !== stackCnt) rngStack.value = String(stackCnt);
    setRangeFill(rngStack, ((stackCnt - 2) / 3) * 100);
  }

  const expMode = (isPro && String(s.notificationExpandMode || "single") === "multi") ? "multi" : "single";
  document.querySelectorAll("#segNotifyExpand button").forEach(b => {
    b.classList.toggle("on", b.dataset.expandMode === expMode);
    b.classList.toggle("locked", !isPro && b.dataset.expandMode === "multi");
  });

  // 数据与关于
  const dirEl = document.getElementById("lblPluginsDir");
  if (dirEl && state.pluginsDirectory) dirEl.textContent = state.pluginsDirectory;
  translateDom(document.body);
}

/* ==================== 事件绑定 ==================== */
document.getElementById("rowStartup")?.addEventListener("click", () => {
  const next = !state.startupEnabled;
  state.startupEnabled = next;
  setSwitch("swStartup", "lblStartup", next);
  postHost({ type: "setStartup", enabled: next });
});

document.getElementById("segOpenMode")?.addEventListener("click", e => {
  const btn = e.target.closest("button[data-open-mode]");
  if (!btn) return;
  const mode = btn.dataset.openMode === "panel" ? "panel" : "window";
  state.settings.settingsOpenMode = mode;
  syncAll();
  if (mode === "panel") {
    postHost({ type: "switchToInPanelSettings" });
  } else {
    postHost({ type: "setSettingsOpenMode", mode: "window" });
  }
});

document.getElementById("segUpdateFreq")?.addEventListener("click", e => {
  const btn = e.target.closest("button[data-hours]");
  if (!btn) return;
  const hours = Number(btn.dataset.hours) || 1;
  state.settings.updateCheckIntervalHours = hours;
  syncUpdateUI();
  postHost({ type: "setUpdateInterval", hours });
});

document.getElementById("btnUpdAction")?.addEventListener("click", e => {
  const mode = e.currentTarget.dataset.mode || "check";
  postHost({ type: mode === "install" ? "installUpdate" : "checkUpdateNow" });
});

document.getElementById("segTheme")?.addEventListener("click", e => {
  const btn = e.target.closest("button[data-theme-mode]");
  if (!btn) return;
  state.settings.theme = btn.dataset.themeMode;
  postHost({ type: "setTheme", mode: state.settings.theme });
  syncAll();
});

let wtTimer = null;
document.getElementById("rngWidgetTrans")?.addEventListener("input", e => {
  const val = Math.max(0, Math.min(100, Math.round(Number(e.currentTarget.value) || 0)));
  state.settings.widgetTransparency = val;
  state.settings.widgetTransparent = val > 0;
  document.getElementById("lblWidgetTransVal").textContent = `${val}%`;
  setRangeFill(e.currentTarget, val);
  if (wtTimer) clearTimeout(wtTimer);
  wtTimer = setTimeout(() => {
    wtTimer = null;
    postHost({ type: "setWidgetTransparency", value: val });
  }, 50);
});

document.getElementById("segBottomBar")?.addEventListener("click", e => {
  const btn = e.target.closest("button[data-bar-mode]");
  if (!btn) return;
  const mode = btn.dataset.barMode === "autoHide" ? "autoHide" : "always";
  if (mode === "autoHide" && !state.license?.isPro) {
    showProHint("bottomBarProHint", "自动隐藏需开通 Pro 专业版");
    return;
  }
  state.settings.bottomBarMode = mode;
  syncAll();
  postHost({ type: "setBottomBarMode", mode });
});

document.getElementById("segSecMode")?.addEventListener("click", e => {
  const btn = e.target.closest("button[data-sec-mode]");
  if (!btn) return;
  const mode = btn.dataset.secMode === "auto" ? "auto" : "always";
  state.settings.settingsSectionMode = mode;
  syncAll();
  postHost({ type: "setSettingsSectionMode", mode });
});

document.querySelectorAll(".st-card[data-bool]").forEach(card => {
  card.addEventListener("click", e => {
    if (e.target.closest("button")) return;
    const key = card.dataset.bool;
    if (key === "independentSidebar" && !state.license?.isPro) {
      showProHint("independentProHint", t("侧滑独立布局需开通 Pro 专业版"));
      return;
    }
    state.settings[key] = !state.settings[key];
    syncAll();
    postHost({ type: "setBool", key, value: state.settings[key] });
  });
});

let delayTimer = null;
document.getElementById("rngAutoHideDelay")?.addEventListener("input", e => {
  const ms = Math.round(Math.max(0, Math.min(5, Number(e.currentTarget.value))) * 5) * 200;
  if (!state.license?.isPro) {
    syncAll();
    if (ms !== 400) showProHint("hideDelayProHint", "自定义延迟需开通 Pro 专业版");
    return;
  }
  state.settings.autoHideDelayMs = ms;
  syncAll();
  if (delayTimer) clearTimeout(delayTimer);
  delayTimer = setTimeout(() => {
    delayTimer = null;
    postHost({ type: "setAutoHideDelayMs", ms });
  }, 50);
});

function selectColumns(cols, sidebar = false) {
  const maxScreen = Math.max(4, Number(state.maxScreenColumns) || 6);
  const clamped = Math.max(MIN_COLS, Math.min(maxScreen, Math.round(cols)));
  if (!state.license?.isPro && clamped > FREE_MAX_COLS) {
    syncAll();
    showProHint(sidebar ? "sideColProHint" : "colProHint", `${clamped} 列多列扩展需开通 Pro 专业版`);
    return;
  }
  state.settings[sidebar ? "sidebarColumns" : "columns"] = clamped;
  syncAll();
  postHost({ type: "setColumns", sidebar, cols: clamped });
}
document.getElementById("rngSideCols")?.addEventListener("input", e => selectColumns(Number(e.currentTarget.value), true));
document.getElementById("rngCols")?.addEventListener("input", e => selectColumns(Number(e.currentTarget.value)));

document.getElementById("rowWidgetStacking")?.addEventListener("click", () => {
  if (!state.license?.isPro) {
    showProHint("stackingProHint", "组件堆叠需开通 Pro 专业版");
    return;
  }
  const next = !state.settings.widgetStackingEnabled;
  state.settings.widgetStackingEnabled = next;
  syncAll();
  postHost({ type: "setBool", key: "widgetStackingEnabled", value: next });
});

document.getElementById("segEditTrigger")?.addEventListener("click", e => {
  const btn = e.target.closest("button[data-edit-mode]");
  if (!btn) return;
  const mode = btn.dataset.editMode === "longPress" ? "longPress" : "button";
  state.settings.editTriggerMode = mode;
  syncAll();
  postHost({ type: "setEditTriggerMode", mode });
});

document.getElementById("segResizeMode")?.addEventListener("click", e => {
  const btn = e.target.closest("button[data-resize-mode]");
  if (!btn) return;
  const mode = btn.dataset.resizeMode === "drag" ? "drag" : "toggle";
  state.settings.widgetResizeMode = mode;
  syncAll();
  postHost({ type: "setWidgetResizeMode", mode });
});

document.getElementById("rngMetricsRefresh")?.addEventListener("input", e => {
  const sec = Math.max(1, Math.min(5, Math.round(Number(e.currentTarget.value) || 2)));
  if (!state.license?.isPro) {
    syncAll();
    if (sec !== 2) showProHint("metricsProHint", "1 ~ 5 秒刷新需开通 Pro 专业版");
    return;
  }
  state.settings.metricsRefreshIntervalSec = sec;
  syncAll();
  postHost({ type: "setMetricsRefreshInterval", seconds: sec });
});

document.getElementById("btnSysNtfPerm")?.addEventListener("click", e => {
  e.stopPropagation();
  postHost({ type: "openSystemNotificationSettings" });
});

document.getElementById("segNotifyPos")?.addEventListener("click", e => {
  const btn = e.target.closest("button[data-pos]");
  if (!btn) return;
  state.settings.notificationPosition = btn.dataset.pos;
  syncAll();
  postHost({ type: "setNotificationPosition", position: btn.dataset.pos });
});

let durTimer = null;
document.getElementById("rngNotifyDur")?.addEventListener("input", e => {
  const sec = Math.max(0, Math.min(31, Math.round(Number(e.currentTarget.value) || 0)));
  if (!state.license?.isPro && sec > 5) {
    syncAll();
    showProHint("ntfDurProHint", "5 秒以上悬停时长需开通 Pro 专业版");
    return;
  }
  state.settings.notificationDurationSeconds = sec;
  syncAll();
  if (durTimer) clearTimeout(durTimer);
  durTimer = setTimeout(() => {
    durTimer = null;
    postHost({ type: "setNotificationDuration", seconds: sec });
  }, 50);
});

document.getElementById("rngNotifyStack")?.addEventListener("input", e => {
  const cnt = Math.max(2, Math.min(5, Math.round(Number(e.currentTarget.value) || 2)));
  if (!state.license?.isPro && cnt > 2) {
    syncAll();
    showProHint("ntfStackProHint", "自定义通知分组数量需开通 Pro 专业版");
    return;
  }
  state.settings.notificationMaxStackGroups = cnt;
  syncAll();
  postHost({ type: "setNotificationStackGroups", count: cnt });
});

document.getElementById("segNotifyExpand")?.addEventListener("click", e => {
  const btn = e.target.closest("button[data-expand-mode]");
  if (!btn) return;
  const mode = btn.dataset.expandMode === "multi" ? "multi" : "single";
  if (mode === "multi" && !state.license?.isPro) {
    showProHint("ntfExpandProHint", "各自展开需开通 Pro 专业版");
    return;
  }
  state.settings.notificationExpandMode = mode;
  syncAll();
  postHost({ type: "setNotificationExpandMode", mode });
});

let testNtfIdx = 0;
const TEST_SAMPLES = [
  { cat: "shortcuts", catLabel: "快捷开关", title: "清理内存", body: "释放 205 MB 内存，系统运行更加流畅" },
  { cat: "focus", catLabel: "专注计时", title: "专注 25 分钟", body: "第 1/4 轮专注达成，起身活动休息 5 分钟吧！" },
  { cat: "reminder", catLabel: "提醒事项", title: "待办提醒", body: "回顾今日核心待办事项（18:00）" },
  { cat: "filedrop", catLabel: "局域网快传", title: "收到文件", body: "设计规范_v3.pdf（来自 Office-PC）" }
];
const layoutResetResult = bindLayoutReset(postHost);

document.getElementById("btnTestNotify")?.addEventListener("click", () => {
  const sample = TEST_SAMPLES[testNtfIdx % TEST_SAMPLES.length];
  testNtfIdx += 1;
  postHost({
    type: "notify",
    category: sample.cat,
    categoryLabel: t(sample.catLabel),
    title: t(sample.title),
    body: t(sample.body),
    preview: true
  });
});

document.getElementById("btnOpenPlugins")?.addEventListener("click", () => postHost({ type: "openPluginsFolder" }));
document.getElementById("btnOpenLog")?.addEventListener("click", () => postHost({ type: "openLogFile" }));
document.getElementById("btnFeedback")?.addEventListener("click", () => {
  postHost({ type: "openFeedback" });
  const sub = document.getElementById("fbSub");
  if (sub) {
    sub.textContent = "已复制运行环境与最近日志到剪贴板，正在打开 Gitee Issues…";
    setTimeout(() => {
      sub.textContent = "自动复制环境信息与最近日志，跳转至 Gitee Issues";
    }, 3200);
  }
});

document.querySelectorAll("button[data-launch]").forEach(btn => {
  btn.addEventListener("click", () => postHost({ type: "launch", target: btn.dataset.launch }));
});

function submitLicense() {
  const input = document.getElementById("licInput");
  const code = (input?.value || "").trim();
  state.licenseMessage = null;
  postHost({ type: "activateLicense", code });
}
document.getElementById("btnActivateLic")?.addEventListener("click", submitLicense);
document.getElementById("licInput")?.addEventListener("keydown", e => {
  if (e.key === "Enter") {
    e.preventDefault();
    submitLicense();
  }
});

/* ==================== 接收宿主同步消息 ==================== */
window.__M1_SETTINGS_DISPATCH__ = msg => {
  if (!msg || typeof msg !== "object") return;
  switch (msg.type) {
    case "pluginSettings":
    case "pluginSwitchChanged":
    case "pluginSettingError":
      pluginSettings.receive(msg);
      break;
    case "settingsInit":
      if (msg.settings) state.settings = Object.assign({}, state.settings, msg.settings);
      if (msg.effectiveTheme) state.effectiveTheme = msg.effectiveTheme;
      if (msg.license) state.license = msg.license;
      if (typeof msg.startupEnabled === "boolean") state.startupEnabled = msg.startupEnabled;
      if (typeof msg.maxScreenColumns === "number") state.maxScreenColumns = msg.maxScreenColumns;
      if (msg.update) state.update = Object.assign({}, state.update, msg.update);
      if (msg.pluginsDirectory) state.pluginsDirectory = msg.pluginsDirectory;
      if (msg.sysNotifyAccessStatus) state.sysNotifyAccessStatus = msg.sysNotifyAccessStatus;
      if (msg.version) state.version = msg.version;
      syncAll();
      break;
    case "layoutRestoreFailed":
      layoutResetResult(false);
      break;
    case "settingsPatched":
      if (msg.layoutRestored) layoutResetResult(true);
      if (msg.settings) {
        state.settings = Object.assign({}, state.settings, msg.settings);
        syncAll();
      }
      break;
    case "themeChanged":
      if (msg.effectiveTheme) state.effectiveTheme = msg.effectiveTheme;
      if (msg.selectedMode) state.settings.theme = msg.selectedMode;
      syncAll();
      break;
    case "startupState":
      state.startupEnabled = !!msg.enabled;
      syncAll();
      break;
    case "licenseResult":
      if (msg.status) state.license = msg.status;
      state.licenseMessage = { text: msg.message || "", ok: !!msg.ok };
      if (msg.ok) {
        const input = document.getElementById("licInput");
        if (input) input.value = "";
      }
      syncAll();
      break;
    case "updateState":
      if (msg.update) {
        state.update = Object.assign({}, state.update, msg.update);
        syncUpdateUI();
      }
      break;
    case "screenMetrics":
      if (typeof msg.maxScreenColumns === "number") {
        state.maxScreenColumns = msg.maxScreenColumns;
        syncAll();
      }
      break;
    case "systemSwitchesUpdated":
      if (typeof msg.notificationsEnabled === "boolean") {
        state.settings.notificationsEnabled = msg.notificationsEnabled;
        syncAll();
      }
      break;
    case "systemNotifyAccessStatus":
      if (msg.status) {
        state.sysNotifyAccessStatus = msg.status;
        syncSysNotifySub();
      }
      break;
    case "switchSettingsTab":
      if (msg.tab) switchTab(msg.tab);
      break;
  }
};

const selLanguageEl = document.getElementById("selLanguage");
if (selLanguageEl) {
  populateLanguageSelect(selLanguageEl, state.settings.language);
  selLanguageEl.addEventListener("change", () => {
    const next = setLanguage(selLanguageEl.value);
    state.settings.language = next;
    document.title = t("MinusOne 设置");
    syncAll();
    postHost({ type: "setLanguage", language: next });
  });
}
installDomTranslator(document.body);

const initTab = new URLSearchParams(location.search).get("tab");
if (initTab) switchTab(initTab);
postHost({ type: "settingsWindowReady" });
