use serde::{Deserialize, Serialize};
use std::collections::HashMap;

pub const UNIT: f64 = 148.0;
pub const HALF_ROW_UNIT: f64 = 66.0;
pub const GAP: f64 = 16.0;
pub const PAD: f64 = 22.0;
pub const MIN_COLS: i32 = 2;
pub const FREE_MAX_COLS: i32 = 3;
pub const MAX_COLS: i32 = 64;

// 仅用于计算最大列数，保持原有的可用宽度。
const COLUMN_WIDTH_RESERVE: f64 = 24.0;
pub const EDGE_MARGIN_TOP: f64 = 48.0;
pub const EDGE_MARGIN_BOTTOM: f64 = 10.0;
pub const PANEL_PAD_TOP: f64 = 12.0;
pub const PANEL_PAD_BOTTOM: f64 = 12.0;

pub fn calculate_panel_width(cols: i32) -> f64 {
    let c = cols.clamp(MIN_COLS, MAX_COLS) as f64;
    c * UNIT + (c - 1.0) * GAP + PAD * 2.0
}

/// Snap inner widget grid height to the exact integer multiple of half-rows (66px + 16px gap)
/// that fits within the original vertical band, then add PANEL_PAD_TOP (12px) + PANEL_PAD_BOTTOM (12px)
/// outer padding frame so widget capacity never shrinks and top/bottom shadows & stack lips are unclipped.
pub fn calculate_panel_height(work_height_dip: f64) -> f64 {
    let avail = (work_height_dip - EDGE_MARGIN_TOP - EDGE_MARGIN_BOTTOM).max(420.0);
    let step = HALF_ROW_UNIT + GAP;
    let half_rows = ((avail + GAP) / step).floor().max(4.0);
    half_rows * HALF_ROW_UNIT + (half_rows - 1.0) * GAP + PANEL_PAD_TOP + PANEL_PAD_BOTTOM
}

pub fn calculate_max_columns_for_screen(work_area_width_dip: f64) -> i32 {
    let usable = work_area_width_dip - COLUMN_WIDTH_RESERVE - PAD * 2.0 + GAP;
    let raw = (usable / (UNIT + GAP)).floor() as i32;
    raw.clamp(MIN_COLS, MAX_COLS)
}

pub fn get_max_allowed_columns(is_pro: bool, work_area_width_dip: f64) -> i32 {
    let screen_max = calculate_max_columns_for_screen(work_area_width_dip);
    if is_pro {
        screen_max
    } else {
        screen_max.min(FREE_MAX_COLS).max(MIN_COLS)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ThemeMode {
    #[serde(alias = "dark", alias = "DARK")]
    Dark,
    #[serde(alias = "light", alias = "LIGHT")]
    Light,
    #[serde(alias = "system", alias = "SYSTEM")]
    System,
}

impl Default for ThemeMode {
    fn default() -> Self {
        Self::System
    }
}

impl ThemeMode {
    pub fn from_str_loose(s: &str) -> Option<Self> {
        match s.trim().to_ascii_lowercase().as_str() {
            "dark" => Some(Self::Dark),
            "light" => Some(Self::Light),
            "system" => Some(Self::System),
            _ => None,
        }
    }

    pub fn as_pascal_str(&self) -> &'static str {
        match self {
            Self::Dark => "Dark",
            Self::Light => "Light",
            Self::System => "System",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EffectiveTheme {
    Dark,
    Light,
}

impl EffectiveTheme {
    pub fn as_lower_str(&self) -> &'static str {
        match self {
            Self::Dark => "dark",
            Self::Light => "light",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PinMode {
    #[serde(alias = "floating")]
    Floating,
    #[serde(alias = "desktopLayer", alias = "desktoplayer")]
    DesktopLayer,
    #[serde(alias = "alwaysOnTop", alias = "alwaysontop")]
    AlwaysOnTop,
}

impl Default for PinMode {
    fn default() -> Self {
        Self::DesktopLayer
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum WidgetSize {
    #[serde(alias = "slim", alias = "SLIM")]
    Slim,
    #[serde(alias = "small", alias = "SMALL")]
    Small,
    #[serde(alias = "medium", alias = "MEDIUM")]
    Medium,
    #[serde(alias = "large", alias = "LARGE")]
    Large,
}

impl Default for WidgetSize {
    fn default() -> Self {
        Self::Small
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WidgetInstance {
    pub id: String,
    pub type_id: String,
    #[serde(default)]
    pub size: WidgetSize,
    #[serde(default)]
    pub order: i32,
    #[serde(default)]
    pub config: HashMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub stack_id: Option<String>,
    #[serde(default)]
    pub stack_order: i32,
    #[serde(default)]
    pub stack_active: bool,
}

impl WidgetInstance {
    pub fn new(id: &str, type_id: &str, size: WidgetSize, order: i32) -> Self {
        Self {
            id: id.to_string(),
            type_id: type_id.to_string(),
            size,
            order,
            config: HashMap::new(),
            stack_id: None,
            stack_order: 0,
            stack_active: false,
        }
    }
}

fn default_columns() -> i32 {
    2
}
fn default_true() -> bool {
    true
}
fn default_hover_delay() -> i32 {
    120
}
fn default_widget_transparent() -> bool {
    true
}

fn default_widget_transparency() -> i32 {
    10
}

fn default_weather_loc() -> String {
    "101020100".to_string()
}
fn default_weather_city() -> String {
    "上海".to_string()
}
fn default_update_hours() -> i32 {
    1
}
fn default_notify_pos() -> String {
    "TopRight".to_string()
}
fn default_notify_dur() -> i32 {
    5
}
fn default_notify_stack_groups() -> i32 {
    2
}
fn default_notify_expand_mode() -> String {
    "single".to_string()
}
fn default_metrics_refresh_sec() -> i32 {
    2
}
fn default_bottom_bar_mode() -> String {
    "always".to_string()
}
fn default_edit_trigger_mode() -> String {
    "longPress".to_string()
}
fn default_widget_resize_mode() -> String {
    "drag".to_string()
}
fn default_auto_hide_delay_ms() -> i32 {
    400
}
fn default_settings_section_mode() -> String {
    "always".to_string()
}
fn default_settings_open_mode() -> String {
    "window".to_string()
}
fn default_language() -> String {
    crate::i18n::DEFAULT_LANGUAGE.to_string()
}

/// 两种材质分别记住透明度，切换到纯色时保留毛玻璃的模糊程度。
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WidgetBackground {
    pub glass: bool,
    pub solid_transparency: u8,
    pub glass_transparency: u8,
    pub blur: u8,
}

impl WidgetBackground {
    pub fn normalized(self) -> Self {
        Self {
            solid_transparency: self.solid_transparency.min(100),
            glass_transparency: self.glass_transparency.min(100),
            blur: self.blur.min(100),
            ..self
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default)]
    pub config_version: i32,
    #[serde(default = "default_columns")]
    pub columns: i32,
    #[serde(default = "default_true")]
    pub independent_sidebar: bool,
    #[serde(default = "default_columns")]
    pub sidebar_columns: i32,
    #[serde(default = "AppSettings::default_sidebar_widgets")]
    pub sidebar_widgets: Vec<WidgetInstance>,
    #[serde(default)]
    pub theme: ThemeMode,
    #[serde(default)]
    pub pin_mode: PinMode,
    #[serde(default = "default_true")]
    pub desktop_always_visible: bool,
    #[serde(default = "default_true")]
    pub right_edge_float_enabled: bool,
    #[serde(default)]
    pub hide_edge_indicator: bool,
    #[serde(default = "default_hover_delay")]
    pub hover_trigger_delay_ms: i32,
    #[serde(default = "default_true")]
    pub game_mode_enabled: bool,
    #[serde(default = "default_true")]
    pub transparent_background: bool,
    #[serde(default = "default_true")]
    pub auto_hide_on_mouse_leave: bool,
    #[serde(default = "default_auto_hide_delay_ms")]
    pub auto_hide_delay_ms: i32,
    #[serde(default = "default_metrics_refresh_sec")]
    pub metrics_refresh_interval_sec: i32,
    #[serde(default = "default_bottom_bar_mode")]
    pub bottom_bar_mode: String,
    #[serde(default = "default_edit_trigger_mode")]
    pub edit_trigger_mode: String,
    #[serde(default = "default_widget_resize_mode")]
    pub widget_resize_mode: String,
    #[serde(default)]
    pub widget_stacking_enabled: bool,
    #[serde(default = "default_settings_section_mode")]
    pub settings_section_mode: String,
    #[serde(default = "default_settings_open_mode")]
    pub settings_open_mode: String,
    #[serde(default = "default_language")]
    pub language: String,
    #[serde(default = "default_widget_transparent")]
    pub widget_transparent: bool,
    #[serde(default = "default_widget_transparency")]
    pub widget_transparency: i32,
    #[serde(default)]
    pub widget_background_blur: i32,
    #[serde(default)]
    pub desktop_background: Option<WidgetBackground>,
    #[serde(default)]
    pub sidebar_background: Option<WidgetBackground>,
    #[serde(default = "default_weather_loc")]
    pub weather_location_id: String,
    #[serde(default = "default_weather_city")]
    pub weather_city_name: String,
    #[serde(default = "default_weather_city")]
    pub weather_parent_city: String,
    #[serde(default = "default_update_hours")]
    pub update_check_interval_hours: i32,
    #[serde(default = "default_true")]
    pub auto_update_enabled: bool,
    #[serde(default = "default_true")]
    pub notifications_enabled: bool,
    #[serde(default = "default_true")]
    pub takeover_system_notifications: bool,
    #[serde(default = "default_notify_pos")]
    pub notification_position: String,
    #[serde(default = "default_notify_dur")]
    pub notification_duration_seconds: i32,
    #[serde(default = "default_notify_stack_groups")]
    pub notification_max_stack_groups: i32,
    #[serde(default = "default_notify_expand_mode")]
    pub notification_expand_mode: String,
    #[serde(default = "default_true")]
    pub notification_show_details: bool,
    /// 已提示过的新版本号（每个版本只通知一次）
    #[serde(default)]
    pub notified_update_version: String,
    /// 已通知过（或 v1.0.1 基线内）的插件 id（小写）；以 v1.0.1 随包 17 款为基线，新增插件首次启动通知一次后并入
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub known_plugin_ids: Option<Vec<String>>,
    #[serde(default)]
    pub widgets: Vec<WidgetInstance>,
}

// 固定为 v1.0.1 随包插件清单，严禁随版本修改（新增插件由 knownPluginIds 差异自动通知）
/// v1.0.1 及之前随包发行的 17 款内置插件（作为“已见过”基线）
pub const LEGACY_BUILTIN_PLUGIN_IDS: [&str; 17] = [
    "plugin.clock",
    "plugin.weather",
    "plugin.sysmon",
    "plugin.calendar",
    "plugin.battery",
    "plugin.focus",
    "plugin.notes",
    "plugin.quicklinks",
    "plugin.photos",
    "plugin.shortcuts",
    "plugin.reminders",
    "plugin.music",
    "plugin.clipboard",
    "plugin.filedrop",
    "plugin.capture",
    "plugin.calculator",
    "plugin.colorpicker",
];

impl AppSettings {
    pub fn layout_columns(&self, floating: bool) -> i32 {
        if self.independent_sidebar && (floating || !self.desktop_always_visible) {
            self.sidebar_columns
        } else {
            self.columns
        }
    }

    pub fn has_widget(&self, id: &str) -> bool {
        self.widgets.iter().chain(self.sidebar_widgets.iter().filter(|_| self.independent_sidebar))
            .any(|w| w.type_id.eq_ignore_ascii_case(id))
    }

    pub fn restore_default_layout(&mut self, is_pro: bool, max_columns: i32) {
        // 复用已有实例标识和配置，清除原排列的堆叠关系。
        fn restore(current: &mut Vec<WidgetInstance>, mut defaults: Vec<WidgetInstance>) {
            for widget in &mut defaults {
                let previous = current.iter().find(|w| w.id == widget.id && w.type_id == widget.type_id)
                    .or_else(|| current.iter().find(|w| w.type_id == widget.type_id));
                if let Some(old) = previous {
                    widget.id.clone_from(&old.id);
                    widget.config.clone_from(&old.config);
                }
            }
            *current = defaults;
        }

        let defaults = Self::defaults_for_edition(is_pro);
        self.independent_sidebar = defaults.independent_sidebar;
        self.columns = defaults.columns.min(max_columns);
        self.sidebar_columns = defaults.sidebar_columns.min(max_columns);
        restore(&mut self.widgets, defaults.widgets);
        restore(&mut self.sidebar_widgets, defaults.sidebar_widgets);
    }

    pub fn defaults_for_edition(is_pro: bool) -> Self {
        let mut settings = Self::create_default();
        if !is_pro {
            settings.independent_sidebar = false;
            settings.columns = settings.sidebar_columns;
            settings.widgets = Self::layout("w", Self::compact_layout());
        }
        settings
    }

    pub fn default_widgets() -> Vec<WidgetInstance> {
        use WidgetSize::*;
        Self::layout("w", &[
            ("clock", Small), ("battery", Small), ("calendar", Medium),
            ("photos", Medium), ("music", Medium), ("reminders", Medium),
            ("sysmon", Medium), ("appusage", Large), ("weather", Large),
        ])
    }

    pub fn default_sidebar_widgets() -> Vec<WidgetInstance> {
        Self::layout("side", Self::compact_layout())
    }

    fn compact_layout() -> &'static [(&'static str, WidgetSize)] {
        use WidgetSize::*;
        &[
            ("clock", Small), ("battery", Small), ("music", Medium),
            ("appusage", Medium), ("dailyfeed", Large),
        ]
    }

    fn layout(prefix: &str, items: &[(&str, WidgetSize)]) -> Vec<WidgetInstance> {
        items.iter().enumerate().map(|(i, (name, size))| {
            WidgetInstance::new(&format!("{prefix}-{name}"), &format!("plugin.{name}"), size.clone(), i as i32)
        }).collect()
    }

    pub fn create_default() -> Self {
        Self {
            config_version: 8,
            columns: 4,
            independent_sidebar: true,
            sidebar_columns: default_columns(),
            sidebar_widgets: Self::default_sidebar_widgets(),
            theme: ThemeMode::System,
            pin_mode: PinMode::DesktopLayer,
            desktop_always_visible: true,
            right_edge_float_enabled: true,
            hide_edge_indicator: false,
            hover_trigger_delay_ms: 120,
            game_mode_enabled: true,
            transparent_background: true,
            auto_hide_on_mouse_leave: true,
            auto_hide_delay_ms: default_auto_hide_delay_ms(),
            metrics_refresh_interval_sec: default_metrics_refresh_sec(),
            bottom_bar_mode: default_bottom_bar_mode(),
            edit_trigger_mode: default_edit_trigger_mode(),
            widget_resize_mode: default_widget_resize_mode(),
            widget_stacking_enabled: false,
            settings_section_mode: default_settings_section_mode(),
            settings_open_mode: default_settings_open_mode(),
            language: default_language(),
            widget_transparent: true,
            widget_transparency: 10,
            widget_background_blur: 0,
            desktop_background: None,
            sidebar_background: None,
            weather_location_id: default_weather_loc(),
            weather_city_name: default_weather_city(),
            weather_parent_city: default_weather_city(),
            update_check_interval_hours: 1,
            auto_update_enabled: true,
            notifications_enabled: true,
            takeover_system_notifications: true,
            notification_position: default_notify_pos(),
            notification_duration_seconds: 5,
            notification_max_stack_groups: default_notify_stack_groups(),
            notification_expand_mode: default_notify_expand_mode(),
            notification_show_details: true,
            notified_update_version: String::new(),
            known_plugin_ids: Some(
                LEGACY_BUILTIN_PLUGIN_IDS
                    .iter()
                    .map(|x| x.to_string())
                    .collect(),
            ),
            widgets: Self::default_widgets(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LicenseStatus {
    pub is_pro: bool,
    pub activation_code: Option<String>,
    pub plan_name: String,
    pub activated_at: Option<String>,
    pub serial: Option<String>,
    pub redeem_deadline: Option<String>,
    pub effective_from: Option<String>,
    pub term_days: u16,
    pub has_themes: bool,
    pub has_all_columns: bool,
    pub has_all_plugins: bool,
    pub message: Option<String>,
}

impl LicenseStatus {
    pub fn free(message: Option<String>) -> Self {
        Self {
            is_pro: false,
            activation_code: None,
            plan_name: "免费版".to_string(),
            activated_at: None,
            serial: None,
            redeem_deadline: None,
            effective_from: None,
            term_days: 0,
            has_themes: false,
            has_all_columns: false,
            has_all_plugins: false,
            message,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginField {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirm_on_enable: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub requires: Option<String>,
    pub key: String,
    pub label: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub default: serde_json::Value,
    #[serde(flatten)]
    pub meta: serde_json::Map<String, serde_json::Value>,
}

impl PluginField {
    pub fn accepts(&self, value: &serde_json::Value) -> bool {
        let limit = |key: &str, fallback| self.meta.get(key).and_then(|v| v.as_f64()).unwrap_or(fallback);
        let option = |v: &serde_json::Value| v.as_str().is_some_and(|k|
            self.meta.get("options").and_then(|o| o.get(k)).is_some_and(|v| v.is_string()));
        match self.kind.as_str() {
            "switch" => value.is_boolean(),
            "number" | "slider" => value.as_f64().is_some_and(|v| {
                let min = limit("min", 0.);
                let step = limit("step", 1.);
                let n = (v - min) / step;
                step > 0. && v >= min && v <= limit("max", 100.) && (n.round() - n).abs() < 1e-8
            }),
            "text" => value.as_str().is_some_and(|s| s.len() <= 4096),
            "url" => value.as_str().is_some_and(|s| s.is_empty() || (s.len() <= 4096 &&
                tauri::Url::parse(s).is_ok_and(|u| matches!(u.scheme(), "http" | "https") && u.has_host()))),
            "select" => option(value),
            "layouts" => self.default.as_object().is_some_and(|obj| obj.keys().all(|k| option(&value[k]))),
            "slots" | "tags" | "sortableList" | "multiSelect" | "editableList" => value.as_array().is_some_and(|a| {
                let len = a.len() as f64;
                len >= limit("min", 0.) && len <= limit("max", 1024.) &&
                match self.kind.as_str() {
                    "slots" => self.default.as_array().is_some_and(|d| d.len() == a.len()) && a.iter().all(option),
                    "tags" => a.iter().all(|x| x.as_str().is_some_and(|s| !s.trim().is_empty() && s.len() <= 256)),
                    "editableList" => self.meta.get("columns").and_then(|v| v.as_object()).is_some_and(|cols|
                        a.iter().all(|x| cols.keys().all(|k| x[k].as_str().is_some_and(|s| !s.trim().is_empty())))),
                    _ => a.iter().enumerate().all(|(i,x)| option(x) && !a[..i].contains(x)),
                }
            }),
            _ => false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebPluginDescriptor {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub settings: Vec<PluginField>,
    #[serde(default)]
    pub settings_category: String,
    pub id: String,
    pub name: String,
    pub description: String,
    pub version: String,
    pub author: String,
    pub homepage: String,
    pub avatar: String,
    pub default_size: WidgetSize,
    pub is_pro_only: bool,
    pub slot_name: String,
    pub entry_url: String,
    pub is_user_plugin: bool,
    pub created_unix_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemSwitchesState {
    pub is_muted: bool,
    pub volume_percent: i32,
    pub keep_awake: bool,
    pub bluetooth_on: bool,
    pub bluetooth_available: bool,
    pub wifi_on: bool,
    pub wifi_available: bool,
    pub system_dark_mode: bool,
    pub hibernate_available: bool,
    pub last_action_message: Option<String>,
}

impl Default for SystemSwitchesState {
    fn default() -> Self {
        Self {
            is_muted: false,
            volume_percent: 60,
            keep_awake: false,
            bluetooth_on: true,
            bluetooth_available: true,
            wifi_on: true,
            wifi_available: true,
            system_dark_mode: true,
            hibernate_available: true,
            last_action_message: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BluetoothBatteryItem {
    pub id: String,
    pub name: String,
    pub battery_percent: i32,
    pub kind: String,
    pub detail: String,
    pub is_pending: bool,
    pub left_percent: Option<i32>,
    pub right_percent: Option<i32>,
    pub case_percent: Option<i32>,
    pub left_charging: bool,
    pub right_charging: bool,
    pub case_charging: bool,
    pub brand: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ClipboardRecordItem {
    pub id: String,
    pub kind: String,
    pub text: String,
    pub preview: String,
    pub thumb_data_url: Option<String>,
    pub cache_file: Option<String>,
    pub files: Option<Vec<String>>,
    pub pinned: bool,
    pub time_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDropPeer {
    pub fingerprint: String,
    pub alias: String,
    pub ip: String,
    pub port: u16,
    pub protocol: String,
    pub device_model: String,
    pub last_seen_unix_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDropReceivedItem {
    pub id: String,
    pub file_name: String,
    pub full_path: String,
    pub size_bytes: u64,
    pub sender_name: String,
    pub received_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileDropSnapshot {
    pub is_running: bool,
    pub alias: String,
    pub lan_ip: String,
    pub port: u16,
    pub share_url: String,
    pub receive_directory: String,
    pub peers: Vec<FileDropPeer>,
    pub recent_files: Vec<FileDropReceivedItem>,
    pub last_message: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WallpaperInfo {
    pub url: String,
    pub screen_w: f64,
    pub screen_h: f64,
    pub x: f64,
    pub y: f64,
    pub style: i32,
    pub tile: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherCurrent {
    pub temp: i32,
    pub icon: String,
    pub text: String,
    pub pop: i32,
    pub humidity: i32,
    pub wind_dir: String,
    pub wind_scale: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherHourly {
    pub fx_time: String,
    pub temp: i32,
    pub icon: String,
    pub text: String,
    pub pop: i32,
    pub humidity: i32,
    pub wind_dir: String,
    pub wind_scale: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherDaily {
    pub fx_date: String,
    pub temp_max: i32,
    pub temp_min: i32,
    pub icon_day: String,
    pub text_day: String,
    pub icon_night: String,
    pub text_night: String,
    pub wind_dir_day: String,
    pub wind_scale_day: String,
    pub humidity: i32,
    pub uv_index: i32,
    pub sunrise: String,
    pub sunset: String,
    pub precip: f64,
    pub vis: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherSnapshot {
    pub location_id: String,
    pub city_name: String,
    pub adm2: String,
    pub update_time: String,
    pub fetched_unix_ms: i64,
    pub current: WeatherCurrent,
    pub hourly: Vec<WeatherHourly>,
    pub daily: Vec<WeatherDaily>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherCityItem {
    pub id: String,
    pub name: String,
    pub adm2: String,
    pub adm1: String,
    pub country: String,
    pub lat: String,
    pub lon: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStateSnapshot {
    pub is_supported: bool,
    pub current_version: String,
    pub status: String,
    pub has_update: bool,
    pub latest_version: Option<String>,
    pub source_repo: Option<String>,
    pub progress_percent: i32,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub message: String,
    pub last_checked_unix_ms: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiskUsageItem {
    pub name: String,
    pub used_gb: f64,
    pub total_gb: f64,
    pub percent: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetricsSnapshot {
    pub cpu: f64,
    pub ram: f64,
    pub ram_used_gb: f64,
    pub ram_total_gb: f64,
    pub gpu: f64,
    pub disks: Vec<DiskUsageItem>,
    pub down_bps: f64,
    pub up_bps: f64,
    pub disk_read_bps: f64,
    pub disk_write_bps: f64,
    pub thermal_temp_c: Option<i32>,
    pub battery: i32,
    pub is_charging: bool,
    pub has_battery: bool,
    pub battery_remaining_sec: i32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaSessionItem {
    #[serde(default)]
    pub session_id: String,
    pub app_id: String,
    pub app_name: String,
    pub title: String,
    pub artist: String,
    pub is_playing: bool,
    pub is_selected: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MediaSnapshot {
    #[serde(default)]
    pub session_id: String,
    #[serde(default)]
    pub sample_seq: u64,
    pub has_session: bool,
    pub app_id: String,
    pub app_name: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    #[serde(default)]
    pub track_id: Option<String>,
    pub is_playing: bool,
    #[serde(default)]
    pub playback_rate: f64,
    pub position_sec: f64,
    pub duration_sec: f64,
    pub progress_ratio: f64,
    pub position_text: String,
    pub duration_text: String,
    pub cover_data_url: Option<String>,
    pub sessions: Vec<MediaSessionItem>,
}

impl Default for MediaSnapshot {
    fn default() -> Self {
        Self {
            session_id: String::new(),
            playback_rate: 1.0,
            sample_seq: 0,
            has_session: false,
            app_id: String::new(),
            app_name: "系统媒体".to_string(),
            title: "未在播放".to_string(),
            artist: String::new(),
            album: String::new(),
            track_id: None,
            is_playing: false,
            position_sec: 0.0,
            duration_sec: 0.0,
            progress_ratio: 0.0,
            position_text: "0:00".to_string(),
            duration_text: "0:00".to_string(),
            cover_data_url: None,
            sessions: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LyricLine {
    pub time_sec: f64,
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedAppShortcut {
    pub name: String,
    pub target: String,
    pub icon_data_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CalendarIcsEvent {
    pub date: String,
    pub summary: String,
    pub badge: String,
}

#[cfg(test)]
mod layout_tests {
    use super::*;

    #[test]
    fn edge_indicator_defaults_visible_and_keeps_preference_when_disabled() {
        let mut legacy = serde_json::to_value(AppSettings::create_default()).unwrap();
        assert_eq!(legacy["hideEdgeIndicator"], false);
        legacy.as_object_mut().unwrap().remove("hideEdgeIndicator");
        let mut settings: AppSettings = serde_json::from_value(legacy).unwrap();
        assert!(!settings.hide_edge_indicator);
        settings.hide_edge_indicator = true;
        settings.right_edge_float_enabled = false;
        let saved = serde_json::to_value(settings).unwrap();
        let restored: AppSettings = serde_json::from_value(saved).unwrap();
        assert!(!restored.right_edge_float_enabled && restored.hide_edge_indicator);
    }

    #[test]
    fn widget_backgrounds_are_independent_of_layout_and_survive_reload() {
        let mut old = serde_json::to_value(AppSettings::create_default()).unwrap();
        old.as_object_mut().unwrap().remove("desktopBackground");
        old.as_object_mut().unwrap().remove("sidebarBackground");
        let mut settings: AppSettings = serde_json::from_value(old).unwrap();
        assert!(settings.desktop_background.is_none() && settings.sidebar_background.is_none());
        let solid = WidgetBackground { glass: false, solid_transparency: 10, glass_transparency: 60, blur: 45 };
        settings.desktop_background = Some(solid);
        settings.sidebar_background = Some(WidgetBackground { glass: true, blur: 105, ..solid }.normalized());
        let restored: AppSettings = serde_json::from_value(serde_json::to_value(settings).unwrap()).unwrap();
        assert_eq!(restored.desktop_background, Some(solid));
        assert_eq!(restored.sidebar_background, Some(WidgetBackground { glass: true, blur: 100, ..solid }));
    }

    #[test]
    fn auto_update_defaults_on_and_respects_opt_out() {
        let defaults = AppSettings::create_default();
        assert!(defaults.auto_update_enabled);
        let mut legacy = serde_json::to_value(defaults).unwrap();
        legacy.as_object_mut().unwrap().remove("autoUpdateEnabled");
        assert!(serde_json::from_value::<AppSettings>(legacy.clone()).unwrap().auto_update_enabled);
        legacy["autoUpdateEnabled"] = false.into();
        assert!(!serde_json::from_value::<AppSettings>(legacy).unwrap().auto_update_enabled);
    }

    #[test]
    fn restore_both_layouts_preserves_widget_data() {
        use WidgetSize::*;
        let mut s = AppSettings::create_default();
        s.independent_sidebar = false;
        s.columns = 6;
        s.sidebar_columns = 5;
        s.sidebar_widgets.clear();
        s.widgets.reverse();
        let clock = s.widgets.last_mut().unwrap();
        clock.id = "custom-clock".into();
        clock.config.insert("seconds".into(), "false".into());
        clock.stack_id = Some("stack".into());
        clock.size = Medium;
        s.notification_position = "BottomLeft".into();
        s.restore_default_layout(true, 6);
        assert!(s.independent_sidebar);
        assert_eq!((s.columns, s.sidebar_columns), (4, 2));
        let layout = |items: &[WidgetInstance]| items.iter().enumerate().map(|(i, w)| {
            assert_eq!(w.order, i as i32);
            assert!(w.stack_id.is_none());
            (w.type_id.clone(), w.size)
        }).collect::<Vec<_>>();
        assert_eq!(layout(&s.widgets), layout(&AppSettings::default_widgets()));
        assert_eq!(layout(&s.sidebar_widgets), layout(&AppSettings::default_sidebar_widgets()));
        assert_eq!(s.widgets[0].id, "custom-clock");
        assert_eq!(s.widgets[0].config["seconds"], "false");
        assert_eq!(s.notification_position, "BottomLeft");
        s.restore_default_layout(true, 3);
        assert_eq!((s.columns, s.sidebar_columns), (3, 2));
    }

    #[test]
    fn free_layout_starts_and_resets_with_one_compact_grid() {
        let mut s = AppSettings::defaults_for_edition(false);
        for _ in 0..2 {
            assert!(s.desktop_always_visible && !s.independent_sidebar);
            assert_eq!((s.columns, s.sidebar_columns), (2, 2));
            assert_eq!(s.widgets.len(), 5);
            for (w, expected) in s.widgets.iter().zip(AppSettings::default_sidebar_widgets()) {
                assert_eq!((w.type_id.as_str(), w.size), (expected.type_id.as_str(), expected.size));
            }
            s.columns = 3;
            s.widgets.clear();
            s.restore_default_layout(false, 3);
        }
    }

    #[test]
    fn separate_and_shared_columns() {
        let mut s = AppSettings::create_default();
        assert_eq!((s.layout_columns(false), s.layout_columns(true)), (4, 2));
        assert_eq!((s.widgets.len(), s.sidebar_widgets.len()), (9, 5));
        s.sidebar_columns = 3;
        s.independent_sidebar = false;
        assert_eq!(s.layout_columns(true), 4);
        s.independent_sidebar = true;
        s.desktop_always_visible = false;
        assert_eq!(s.layout_columns(false), 3);
    }

    #[test]
    fn old_layout_and_empty_sidebar_survive_round_trip() {
        let mut old = serde_json::to_value(AppSettings::create_default()).unwrap();
        for key in ["independentSidebar", "sidebarColumns", "sidebarWidgets"] {
            old.as_object_mut().unwrap().remove(key);
        }
        old["columns"] = 5.into();
        let mut s: AppSettings = serde_json::from_value(old).unwrap();
        assert_eq!((s.layout_columns(false), s.layout_columns(true)), (5, 2));
        s.sidebar_widgets.clear();
        let copy: AppSettings = serde_json::from_value(serde_json::to_value(s).unwrap()).unwrap();
        assert!(copy.sidebar_widgets.is_empty());
        assert_eq!(copy.widgets.len(), 9);
    }
}
