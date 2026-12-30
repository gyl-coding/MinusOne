use crate::models::{
    WeatherCityItem, WeatherCurrent, WeatherDaily, WeatherHourly, WeatherSnapshot,
};
use crate::storage::{atomic_write_json, StorageService};
use chrono::Utc;
use parking_lot::Mutex;
use serde_json::Value;
use std::fs;
use std::path::PathBuf;
use std::time::Duration;

const BASE_URL: &str = "https://weatheroffer.com/api/weather";
const CACHE_TTL_MS: i64 = 30 * 60 * 1000;
const RETRY_COOLDOWN_MS: i64 = 2 * 60 * 1000;

pub struct WeatherService {
    storage: StorageService,
    client: reqwest::Client,
    cached: Mutex<Option<WeatherSnapshot>>,
    last_attempt_ms: Mutex<i64>,
}

impl WeatherService {
    pub fn new(storage: StorageService) -> Self {
        let client = reqwest::Client::builder()
            .user_agent("MinusOne/0.3")
            .timeout(Duration::from_secs(8))
            .build()
            .unwrap_or_default();

        let initial = load_cached_weather(&storage);
        Self {
            storage,
            client,
            cached: Mutex::new(initial),
            last_attempt_ms: Mutex::new(0),
        }
    }

    pub fn current(&self) -> Option<WeatherSnapshot> {
        self.cached.lock().clone()
    }

    pub fn is_stale(&self, location_id: &str) -> bool {
        let loc = if location_id.trim().is_empty() {
            "101020100"
        } else {
            location_id.trim()
        };
        let now_ms = Utc::now().timestamp_millis();
        let last = *self.last_attempt_ms.lock();
        if now_ms - last < RETRY_COOLDOWN_MS {
            return false;
        }
        match self.cached.lock().as_ref() {
            Some(cur) => cur.location_id != loc || (now_ms - cur.fetched_unix_ms) >= CACHE_TTL_MS,
            None => true,
        }
    }

    pub async fn search_cities(&self, query: &str) -> Vec<WeatherCityItem> {
        let q = query.trim();
        if q.is_empty() {
            return Vec::new();
        }
        let url = format!(
            "{BASE_URL}/city?location={}&lang=zh",
            urlencoding::encode(q)
        );
        let Ok(resp) = self.client.get(&url).send().await else {
            return Vec::new();
        };
        let Ok(json) = resp.json::<Value>().await else {
            return Vec::new();
        };
        if json.get("code").and_then(Value::as_i64) != Some(0) {
            return Vec::new();
        }
        let Some(list) = json
            .get("data")
            .and_then(|d| d.get("list"))
            .and_then(Value::as_array)
        else {
            return Vec::new();
        };

        list.iter()
            .take(8)
            .filter_map(|item| {
                let id = str_field(item, "id");
                let name = str_field(item, "name");
                if id.is_empty() || name.is_empty() {
                    return None;
                }
                Some(WeatherCityItem {
                    id,
                    name,
                    adm2: str_field(item, "adm2"),
                    adm1: str_field(item, "adm1"),
                    country: str_field(item, "country"),
                    lat: str_field(item, "lat"),
                    lon: str_field(item, "lon"),
                })
            })
            .collect()
    }

    pub async fn refresh(
        &self,
        location_id: &str,
        city_name: &str,
        parent_city: &str,
        force: bool,
    ) -> (Option<WeatherSnapshot>, bool) {
        let loc = if location_id.trim().is_empty() {
            "101020100"
        } else {
            location_id.trim()
        };
        let now_ms = Utc::now().timestamp_millis();

        if !force {
            if let Some(cur) = self.cached.lock().clone() {
                if cur.location_id == loc && (now_ms - cur.fetched_unix_ms) < CACHE_TTL_MS {
                    return (Some(cur), true);
                }
            }
            let last = *self.last_attempt_ms.lock();
            if now_ms - last < RETRY_COOLDOWN_MS {
                return (self.cached.lock().clone(), true);
            }
        }

        // 同一毫秒内的两次切换也需要区分先后顺序。
        let attempt = {
            let mut last = self.last_attempt_ms.lock();
            *last = now_ms.max(*last + 1);
            *last
        };

        let enc_loc = urlencoding::encode(loc);
        let daily_url = format!("{BASE_URL}/daily?location={enc_loc}&lang=zh");
        let hourly_url = format!("{BASE_URL}/hourly?location={enc_loc}&lang=zh");

        let (daily_res, hourly_res) =
            tokio::join!(self.client.get(&daily_url).send(), self.client.get(&hourly_url).send());

        let daily_json: Option<Value> = match daily_res {
            Ok(r) => r.json().await.ok(),
            Err(_) => None,
        };
        let hourly_json: Option<Value> = match hourly_res {
            Ok(r) => r.json().await.ok(),
            Err(_) => None,
        };

        let mut daily = Vec::new();
        let mut update_time = String::new();
        if let Some(dj) = &daily_json {
            update_time = dj
                .get("data")
                .and_then(|d| d.get("updateTime"))
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            if let Some(arr) = dj
                .get("data")
                .and_then(|d| d.get("daily"))
                .and_then(Value::as_array)
            {
                for item in arr {
                    daily.push(WeatherDaily {
                        fx_date: str_field(item, "fxDate"),
                        temp_max: int_field(item, "tempMax", 0),
                        temp_min: int_field(item, "tempMin", 0),
                        icon_day: str_or(item, "iconDay", "100"),
                        text_day: str_or(item, "textDay", "晴"),
                        icon_night: str_or(item, "iconNight", "150"),
                        text_night: str_or(item, "textNight", "晴"),
                        wind_dir_day: str_field(item, "windDirDay"),
                        wind_scale_day: str_field(item, "windScaleDay"),
                        humidity: int_field(item, "humidity", 50),
                        uv_index: int_field(item, "uvIndex", 0),
                        sunrise: str_field(item, "sunrise"),
                        sunset: str_field(item, "sunset"),
                        precip: float_field(item, "precip", 0.0),
                        vis: int_field(item, "vis", 10),
                    });
                }
            }
        }

        let mut hourly = Vec::new();
        if let Some(hj) = &hourly_json {
            if update_time.is_empty() {
                update_time = hj
                    .get("data")
                    .and_then(|d| d.get("updateTime"))
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
            }
            if let Some(arr) = hj
                .get("data")
                .and_then(|d| d.get("hourly"))
                .and_then(Value::as_array)
            {
                for item in arr.iter().take(12) {
                    hourly.push(WeatherHourly {
                        fx_time: str_field(item, "fxTime"),
                        temp: int_field(item, "temp", 0),
                        icon: str_or(item, "icon", "100"),
                        text: str_or(item, "text", "晴"),
                        pop: int_field(item, "pop", 0),
                        humidity: int_field(item, "humidity", 50),
                        wind_dir: str_field(item, "windDir"),
                        wind_scale: str_field(item, "windScale"),
                    });
                }
            }
        }

        if daily.is_empty() && hourly.is_empty() {
            return (self.cached.lock().clone(), false);
        }

        let current = if let Some(h0) = hourly.first() {
            WeatherCurrent {
                temp: h0.temp,
                icon: h0.icon.clone(),
                text: h0.text.clone(),
                pop: h0.pop,
                humidity: h0.humidity,
                wind_dir: h0.wind_dir.clone(),
                wind_scale: h0.wind_scale.clone(),
            }
        } else if let Some(d0) = daily.first() {
            WeatherCurrent {
                temp: (d0.temp_max + d0.temp_min) / 2,
                icon: d0.icon_day.clone(),
                text: d0.text_day.clone(),
                pop: 0,
                humidity: d0.humidity,
                wind_dir: d0.wind_dir_day.clone(),
                wind_scale: d0.wind_scale_day.clone(),
            }
        } else {
            return (self.cached.lock().clone(), false);
        };

        let snap = WeatherSnapshot {
            location_id: loc.to_string(),
            city_name: if city_name.trim().is_empty() {
                "上海".to_string()
            } else {
                city_name.trim().to_string()
            },
            adm2: if parent_city.trim().is_empty() {
                city_name.trim().to_string()
            } else {
                parent_city.trim().to_string()
            },
            update_time,
            fetched_unix_ms: now_ms,
            current,
            hourly,
            daily,
        };

        // 较早发出的请求完成得更晚时，不能覆盖用户最后切换到的城市。
        let latest = self.last_attempt_ms.lock();
        if *latest != attempt { return (None, false); }
        let cache_file = cache_path(&self.storage);
        let _ = atomic_write_json(&cache_file, &snap);
        *self.cached.lock() = Some(snap.clone());
        (Some(snap), true)
    }
}

fn cache_path(storage: &StorageService) -> PathBuf {
    storage
        .get_plugin_cache_directory("plugin.weather")
        .join("weather-cache.json")
}

fn load_cached_weather(storage: &StorageService) -> Option<WeatherSnapshot> {
    [
        cache_path(storage),
        storage.legacy_cache_file("weather", "weather-cache.json"),
        storage.scoped_dir(true, "plugin.weather").join("legacy/weather-cache.json"),
        storage.data_directory().join("weather-cache.json"),
    ].into_iter().find_map(|path| serde_json::from_slice(&fs::read(path).ok()?).ok())
}

fn str_field(v: &Value, key: &str) -> String {
    match v.get(key) {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Number(n)) => n.to_string(),
        _ => String::new(),
    }
}

fn str_or(v: &Value, key: &str, def: &str) -> String {
    let s = str_field(v, key);
    if s.is_empty() {
        def.to_string()
    } else {
        s
    }
}

fn int_field(v: &Value, key: &str, def: i32) -> i32 {
    match v.get(key) {
        Some(Value::Number(n)) => n
            .as_i64()
            .map(|i| i as i32)
            .or_else(|| n.as_f64().map(|f| f.round() as i32))
            .unwrap_or(def),
        Some(Value::String(s)) => s
            .trim()
            .parse::<f64>()
            .map(|f| f.round() as i32)
            .unwrap_or(def),
        _ => def,
    }
}

fn float_field(v: &Value, key: &str, def: f64) -> f64 {
    match v.get(key) {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(def),
        Some(Value::String(s)) => s.trim().parse::<f64>().unwrap_or(def),
        _ => def,
    }
}
