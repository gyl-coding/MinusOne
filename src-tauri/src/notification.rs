use crate::models::{AppSettings, EffectiveTheme};
use crate::win32::is_fullscreen_game_running;
use parking_lot::Mutex;
use serde_json::{json, Value};
use std::sync::Arc;

pub const OVERLAY_COLUMNS: i32 = 2;

pub fn popup_position(value: &str) -> &'static str {
    ["TopLeft", "TopRight", "BottomLeft", "BottomRight"]
        .into_iter()
        .find(|pos| pos.eq_ignore_ascii_case(value))
        .unwrap_or("TopRight")
}
const MAX_RETAINED_GROUPS: usize = 64;
const MAX_ITEMS_PER_GROUP: usize = 64;

#[derive(Debug, Clone)]
pub struct AbsorbedBannerItem {
    pub group_key: String,
    pub title: String,
    pub body: String,
    pub category: String,
    pub category_label: String,
    pub app_id: Option<String>,
    pub app_icon: Option<String>,
    pub created_at_ms: i64,
    pub remaining_ms: Option<u64>,
}

#[derive(Debug, Clone)]
struct OverlayBannerItem {
    id: String,
    title: String,
    body: String,
    created_at_ms: i64,
}

#[derive(Debug, Clone)]
struct OverlayBannerGroup {
    key: String,
    category: String,
    category_label: String,
    app_id: Option<String>,
    app_icon: Option<String>,
    items: Vec<OverlayBannerItem>, // newest first
    hovered: bool,
    elapsed_ms: u64,
    auto_close_ms: Option<u64>,
}

/// Authoritative state manager for standalone/fullscreen notifications rendered by the
/// dedicated transparent WebView2 `"notify_overlay"` window using the exact WebUI `.ntf-card` template.
#[derive(Clone)]
pub struct NotificationService {
    groups: Arc<Mutex<Vec<OverlayBannerGroup>>>,
    seq: Arc<Mutex<u64>>,
}

impl NotificationService {
    pub fn new() -> Self {
        Self {
            groups: Arc::new(Mutex::new(Vec::new())),
            seq: Arc::new(Mutex::new(0)),
        }
    }

    pub fn has_active_banners(&self) -> bool {
        !self.groups.lock().is_empty()
    }

    /// Enqueue a standalone notification group/item. Returns `Some(group_key)` if accepted.
    pub fn enqueue(
        &self,
        settings: &AppSettings,
        is_pro: bool,
        title: &str,
        body: &str,
        category: &str,
        category_label: &str,
        bypass_enable_check: bool,
    ) -> Option<String> {
        self.enqueue_rich(
            settings,
            is_pro,
            title,
            body,
            category,
            category_label,
            None,
            None,
            None,
            chrono::Utc::now().timestamp_millis(),
            bypass_enable_check,
        )
    }

    #[allow(clippy::too_many_arguments)]
    pub fn enqueue_rich(
        &self,
        settings: &AppSettings,
        is_pro: bool,
        title: &str,
        body: &str,
        category: &str,
        category_label: &str,
        group_key_override: Option<&str>,
        app_id: Option<String>,
        app_icon: Option<String>,
        created_at_ms: i64,
        bypass_enable_check: bool,
    ) -> Option<String> {
        if !bypass_enable_check {
            if !settings.notifications_enabled {
                return None;
            }
            if settings.game_mode_enabled && is_fullscreen_game_running() {
                return None;
            }
        }

        let max_dur = if is_pro { 31 } else { 5 };
        let dur_sec = settings.notification_duration_seconds.clamp(0, max_dur);
        let auto_close_ms = if dur_sec >= 31 {
            None
        } else if dur_sec <= 0 {
            Some(750)
        } else {
            Some((dur_sec as u64) * 1000)
        };

        let clean_title = if title.trim().is_empty() {
            if app_id.is_some() {
                String::new()
            } else {
                "提醒".to_string()
            }
        } else {
            title.trim().to_string()
        };
        let clean_body = if body.trim().is_empty() {
            "时间到了".to_string()
        } else {
            body.trim().to_string()
        };
        let clean_cat = {
            let s = category.trim().to_ascii_lowercase();
            if s.is_empty() {
                "default".to_string()
            } else {
                s
            }
        };
        let clean_label = if category_label.trim().is_empty() {
            "通知提醒".to_string()
        } else {
            category_label.trim().to_string()
        };
        let group_key = group_key_override
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| clean_cat.clone());

        let item_id = {
            let mut s = self.seq.lock();
            *s = s.wrapping_add(1);
            format!("ovl_{}", *s)
        };
        let item = OverlayBannerItem {
            id: item_id,
            title: clean_title,
            body: clean_body,
            created_at_ms,
        };

        let mut list = self.groups.lock();
        if let Some(idx) = list.iter().position(|g| g.key == group_key) {
            let mut grp = list.remove(idx);
            if !clean_label.is_empty() {
                grp.category_label = clean_label;
            }
            if app_id.is_some() {
                grp.app_id = app_id;
            }
            if app_icon.is_some() {
                grp.app_icon = app_icon;
            }
            grp.items.insert(0, item);
            grp.items.sort_by(|a, b| b.created_at_ms.cmp(&a.created_at_ms));
            if grp.items.len() > MAX_ITEMS_PER_GROUP {
                grp.items.truncate(MAX_ITEMS_PER_GROUP);
            }
            grp.elapsed_ms = 0;
            grp.auto_close_ms = auto_close_ms;
            list.insert(0, grp);
        } else {
            list.insert(
                0,
                OverlayBannerGroup {
                    key: group_key.clone(),
                    category: clean_cat,
                    category_label: clean_label,
                    app_id,
                    app_icon,
                    items: vec![item],
                    hovered: false,
                    elapsed_ms: 0,
                    auto_close_ms,
                },
            );
            if list.len() > MAX_RETAINED_GROUPS {
                list.truncate(MAX_RETAINED_GROUPS);
            }
        }

        Some(group_key)
    }

    pub fn set_hovered(&self, key: &str, hovered: bool) {
        let mut list = self.groups.lock();
        if let Some(grp) = list.iter_mut().find(|g| g.key == key) {
            grp.hovered = hovered;
        }
    }

    pub fn remove_group(&self, key: &str) -> Option<(Option<String>, String)> {
        let mut list = self.groups.lock();
        if let Some(idx) = list.iter().position(|g| g.key == key) {
            let grp = list.remove(idx);
            Some((grp.app_id, grp.category_label))
        } else {
            None
        }
    }

    /// Advance hover timers for non-hovered standalone banners.
    /// Expired banners are returned so they can be absorbed into the sidebar window's in-memory list.
    pub fn tick_elapsed_ms(&self, dt_ms: u64) -> Vec<AbsorbedBannerItem> {
        let mut list = self.groups.lock();
        let mut expired_groups = Vec::new();
        let mut idx = 0;
        while idx < list.len() {
            let should_expire = {
                let g = &mut list[idx];
                if g.hovered {
                    false
                } else if let Some(limit) = g.auto_close_ms {
                    g.elapsed_ms = g.elapsed_ms.saturating_add(dt_ms);
                    g.elapsed_ms >= limit
                } else {
                    false
                }
            };
            if should_expire {
                expired_groups.push(list.remove(idx));
            } else {
                idx += 1;
            }
        }

        let mut out = Vec::new();
        for g in expired_groups.into_iter().rev() {
            for it in g.items.into_iter().rev() {
                out.push(AbsorbedBannerItem {
                    group_key: g.key.clone(),
                    title: it.title,
                    body: it.body,
                    category: g.category.clone(),
                    category_label: g.category_label.clone(),
                    app_id: g.app_id.clone(),
                    app_icon: g.app_icon.clone(),
                    created_at_ms: it.created_at_ms,
                    remaining_ms: None,
                });
            }
        }
        out
    }

    pub fn estimated_height_dip(&self, settings: &AppSettings, is_pro: bool) -> f64 {
        let max_groups = if is_pro {
            settings.notification_max_stack_groups.clamp(2, 5) as usize
        } else {
            2
        };
        let visible = self.groups.lock().len().min(max_groups);
        if visible == 0 {
            return 0.0;
        }
        (visible as f64) * 58.0 + ((visible - 1) as f64) * 10.0
    }

    pub fn build_sync_payload(
        &self,
        settings: &AppSettings,
        is_pro: bool,
        theme: EffectiveTheme,
        over_app: bool,
        animate_key: Option<&str>,
    ) -> Value {
        let max_visible = if is_pro {
            settings.notification_max_stack_groups.clamp(2, 5)
        } else {
            2
        };
        let groups_json: Vec<Value> = self
            .groups
            .lock()
            .iter()
            .map(|g| {
                let items: Vec<Value> = g
                    .items
                    .iter()
                    .map(|it| {
                        json!({
                            "id": it.id,
                            "title": it.title,
                            "body": it.body,
                            "createdAt": it.created_at_ms
                        })
                    })
                    .collect();
                json!({
                    "key": g.key,
                    "category": g.category,
                    "label": g.category_label,
                    "appId": g.app_id,
                    "appIcon": g.app_icon,
                    "items": items,
                    "autoCloseMs": g.auto_close_ms
                })
            })
            .collect();

        json!({
            "type": "syncOverlayNotifications",
            "theme": theme.as_lower_str(),
            "language": settings.language,
            "columns": OVERLAY_COLUMNS,
            "overApp": over_app,
            "left": popup_position(&settings.notification_position).ends_with("Left"),
            "bottom": popup_position(&settings.notification_position).starts_with("Bottom"),
            "maxVisible": max_visible,
            "showDetails": settings.notification_show_details,
            "widgetTransparency": settings.widget_transparency.clamp(0, 100),
            "groups": groups_json,
            "animateKey": animate_key
        })
    }

    /// Atomically extract all active standalone groups/items so they can be absorbed into the
    /// sidebar's `#ntfHost` in-place (oldest-to-newest so WebUI `unshift` preserves exact order).
    pub fn drain_active_for_absorption(&self) -> Vec<AbsorbedBannerItem> {
        let mut out = Vec::new();
        let mut list = self.groups.lock();
        for g in list.drain(..).rev() {
            let rem = g
                .auto_close_ms
                .map(|limit| limit.saturating_sub(g.elapsed_ms).max(1200));
            for it in g.items.into_iter().rev() {
                out.push(AbsorbedBannerItem {
                    group_key: g.key.clone(),
                    title: it.title,
                    body: it.body,
                    category: g.category.clone(),
                    category_label: g.category_label.clone(),
                    app_id: g.app_id.clone(),
                    app_icon: g.app_icon.clone(),
                    created_at_ms: it.created_at_ms,
                    remaining_ms: rem,
                });
            }
        }
        out
    }
}
