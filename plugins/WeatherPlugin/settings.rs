use super::{json, Value};
use crate::models::AppSettings;

pub(super) struct WeatherSettings;

impl super::PluginSettings for WeatherSettings {
    fn id(&self) -> &'static str { "plugin.weather" }

    fn decorate(&self, core: &super::AppCore, field: &mut Value) {
        field["active"] = json!(core.state.lock().settings.weather_location_id);
    }

    fn action(&self, key: &str, _: &Value, args: &Value) -> Option<Value> {
        if key != "cities" { return None; }
        let city = &args["item"];
        match args["op"].as_str()? {
            "query" => Some(json!({"type":"searchWeatherCity","query":args["query"]})),
            "select" => Some(json!({"type":"selectWeatherCity","id":city["id"],"name":city["name"],
                "adm2":city["adm2"],"adm1":city["adm1"]})),
            "activate" => Some(json!({"type":"activateWeatherCity","id":city["id"]})),
            "remove" => Some(json!({"type":"removeWeatherCity","id":city["id"]})),
            _ => None,
        }
    }

    // 保存成功后再更新天气服务使用的当前城市，与其他设置写入共用宿主锁。
    fn changed(&self, core: &super::AppCore) {
        if let Some(cfg) = core.storage.load_scoped_config(true, self.id()) {
            read_current(&cfg, &mut core.state.lock().settings);
        }
    }
}

fn read_current(cfg: &Value, settings: &mut AppSettings) {
    if let (Some(id), Some(name)) = (cfg["locationId"].as_str(), cfg["cityName"].as_str()) {
        if id.is_empty() || name.is_empty() { return; }
        settings.weather_location_id = id.to_owned();
        settings.weather_city_name = name.to_owned();
        settings.weather_parent_city = cfg["parentCity"].as_str().unwrap_or_default().to_owned();
    }
}

fn set_current(cfg: &mut Value, city: &Value) {
    cfg["locationId"] = city["id"].clone();
    cfg["cityName"] = city["name"].clone();
    cfg["parentCity"] = json!(city["adm2"].as_str().unwrap_or_default());
}

// 旧版先从全局设置迁移到单城市配置，再以原城市初始化列表，保留其他插件数据。
fn ensure_cities(cfg: &mut Value, settings: &AppSettings) {
    let city = json!({"id":settings.weather_location_id,"name":settings.weather_city_name,
        "adm2":settings.weather_parent_city});
    if !cfg["cities"].is_array() { cfg["cities"] = json!([]); }
    let cities = cfg["cities"].as_array_mut().unwrap();
    if !cities.iter().any(|c| c["id"] == city["id"]) { cities.push(city.clone()); }
    set_current(cfg, &city);
}

pub(in crate::sidebar) fn restore(storage: &crate::storage::StorageService, settings: &mut AppSettings) {
    let id = "plugin.weather";
    let cfg = storage.load_scoped_config(true, id).unwrap_or_default();
    read_current(&cfg, settings);
    if !cfg["cities"].as_array().is_some_and(|list| list.iter().any(|c| c["id"] == settings.weather_location_id)) {
        let _ = storage.update_plugin_config(id, None, |value| {
            ensure_cities(value, settings);
            true
        });
    }
}

// 在最新列表上按城市 ID 操作，同名不同区县可以并存。删除当前城市后顺序切换，末尾回到首项。
pub(in crate::sidebar) fn change(cfg: &mut Value, msg: &Value) -> bool {
    let active = cfg["locationId"].clone();
    let Some(cities) = cfg["cities"].as_array_mut() else { return false };
    let Some(current) = cities.iter().position(|c| c["id"] == active) else { return false };
    let id = msg["id"].as_str().unwrap_or_default().trim();
    let found = cities.iter().position(|c| c["id"] == id);
    let index = match msg["type"].as_str() {
        Some("nextWeatherCity") => (current + 1) % cities.len(),
        Some("activateWeatherCity") => match found { Some(i) => i, None => return false },
        Some("removeWeatherCity") if cities.len() > 1 => {
            let Some(i) = found else { return false };
            cities.remove(i);
            if i != current { return true; }
            i % cities.len()
        }
        Some("selectWeatherCity") if !id.is_empty() => {
            if let Some(i) = found { i } else {
                let name = msg["name"].as_str().unwrap_or_default().trim();
                if name.is_empty() { return false; }
                cities.push(json!({"id":id,"name":name,"adm1":msg["adm1"].as_str().unwrap_or_default(),
                    "adm2":msg["adm2"].as_str().unwrap_or_default()}));
                cities.len() - 1
            }
        }
        _ => return false,
    };
    let selected = cities[index].clone();
    set_current(cfg, &selected);
    true
}

#[cfg(test)]
mod tests {
    use super::*;
    use super::super::PluginSettings;

    #[test]
    fn weather_search_selection_persists_across_reload() {
        let mut cfg = json!({});
        let mut settings = AppSettings::create_default();
        ensure_cities(&mut cfg, &settings);
        let original = cfg["locationId"].clone();
        let item = json!({"id":"test","name":"龙岗","adm2":"深圳","adm1":"广东"});
        let action = |op: &str| WeatherSettings.action("cities", &Value::Null, &json!({"op":op,"item":item})).unwrap();
        assert!(change(&mut cfg, &action("select")));
        let mut restored: Value = serde_json::from_slice(&serde_json::to_vec(&cfg).unwrap()).unwrap();
        read_current(&restored, &mut settings);
        assert_eq!(settings.weather_city_name, "龙岗");
        assert_eq!(restored["cities"][0]["id"], original);
        assert_eq!(restored["cities"][1]["adm1"], "广东");
        assert!(change(&mut restored, &action("remove")));
        assert_eq!(restored["locationId"], original);
    }

    #[test]
    fn weather_migrates_and_rotates_saved_cities() {
        let mut cfg = json!({"locationId":"a","cityName":"龙岗","parentCity":"深圳","keep":42});
        let mut settings = AppSettings::create_default();
        read_current(&cfg, &mut settings);
        ensure_cities(&mut cfg, &settings);
        assert_eq!(cfg["cities"][0]["name"], "龙岗");
        for id in ["b", "c", "b"] {
            assert!(change(&mut cfg, &json!({"type":"selectWeatherCity","id":id,"name":"同名区"})));
        }
        assert_eq!(cfg["cities"].as_array().unwrap().len(), 3);
        assert_eq!(cfg["locationId"], "b");
        assert!(change(&mut cfg, &json!({"type":"nextWeatherCity"})));
        assert_eq!(cfg["locationId"], "c");
        assert!(change(&mut cfg, &json!({"type":"nextWeatherCity"})));
        read_current(&cfg, &mut settings);
        assert_eq!(settings.weather_parent_city, "深圳");
        assert_eq!(cfg["keep"], 42);
    }

    #[test]
    fn weather_removes_only_requested_city_and_keeps_one() {
        let mut cfg = json!({"locationId":"b","cities":[{"id":"a","name":"甲"},{"id":"b","name":"乙"},{"id":"c","name":"丙"}]});
        let remove = |id: &str| json!({"type":"removeWeatherCity","id":id});
        assert!(change(&mut cfg, &remove("b")));
        assert_eq!(cfg["locationId"], "c");
        assert!(change(&mut cfg, &json!({"type":"activateWeatherCity","id":"a"})));
        assert!(change(&mut cfg, &remove("c")));
        assert!(!change(&mut cfg, &remove("a")));
        assert!(!change(&mut cfg, &json!({"type":"activateWeatherCity","id":"b"})));
        assert_eq!(cfg["cityName"], "甲");
    }
}
