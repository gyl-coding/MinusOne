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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default)]
    pub config_version: i32,
    #[serde(default = "default_columns")]
    pub columns: i32,
    #[serde(default)]
    pub theme: ThemeMode,
    #[serde(default)]
    pub pin_mode: PinMode,
    #[serde(default = "default_true")]
    pub desktop_always_visible: bool,
    #[serde(default = "default_true")]
    pub right_edge_float_enabled: bool,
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
    pub fn default_widgets() -> Vec<WidgetInstance> {
        vec![
            WidgetInstance::new("w-clock", "plugin.clock", WidgetSize::Slim, 0),
            WidgetInstance::new("w-shortcuts", "plugin.shortcuts", WidgetSize::Slim, 1),
            WidgetInstance::new("w-weather", "plugin.weather", WidgetSize::Medium, 2),
            WidgetInstance::new("w-calendar", "plugin.calendar", WidgetSize::Medium, 3),
            WidgetInstance::new("w-music", "plugin.music", WidgetSize::Medium, 4),
            WidgetInstance::new("w-sysmon", "plugin.sysmon", WidgetSize::Medium, 5),
        ]
    }

    pub fn create_default() -> Self {
        Self {
            config_version: 7,
            columns: 2,
            theme: ThemeMode::System,
            pin_mode: PinMode::DesktopLayer,
            desktop_always_visible: true,
            right_edge_float_enabled: true,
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
pub struct PluginSwitch {
    pub key: String,
    pub label: String,
    pub default: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebPluginDescriptor {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub settings: Vec<PluginSwitch>,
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

#[derive(Debug, Clone, Serialize, Deserialize)]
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
