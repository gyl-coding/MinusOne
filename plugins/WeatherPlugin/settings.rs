pub(super) struct WeatherSettings;

impl super::PluginSettings for WeatherSettings {
    fn id(&self) -> &'static str { "plugin.weather" }

    fn decorate(&self, core: &super::AppCore, field: &mut super::Value) {
        field["value"] = super::json!(core.state.lock().settings.weather_city_name);
    }

    fn action(&self, key: &str, _: &super::Value, args: &super::Value) -> Option<super::Value> {
        if key != "city" { return None; }
        match args["op"].as_str()? {
            "query" => Some(super::json!({"type":"searchWeatherCity","query":args["query"]})),
            "select" => {
                let city = &args["item"];
                Some(super::json!({"type":"selectWeatherCity","id":city["id"],"name":city["name"],"adm2":city["adm2"]}))
            }
            _ => None,
        }
    }
}

// 旧版城市保存在全局设置。新配置随插件迁移，运行时继续复用天气服务。
pub(in crate::sidebar) fn restore(storage: &crate::storage::StorageService, settings: &mut crate::models::AppSettings) {
    let id = "plugin.weather";
    let cfg = storage.load_scoped_config(true, id).unwrap_or_default();
    if let (Some(location), Some(name)) = (cfg["locationId"].as_str(), cfg["cityName"].as_str()) {
        settings.weather_location_id = location.to_owned();
        settings.weather_city_name = name.to_owned();
        settings.weather_parent_city = cfg["parentCity"].as_str().unwrap_or_default().to_owned();
    } else {
        let _ = storage.update_plugin_config(id, None, |value| {
            save_city(value, settings);
            true
        });
    }
}

pub(in crate::sidebar) fn save_city(value: &mut super::Value, settings: &crate::models::AppSettings) {
    value["locationId"] = super::json!(settings.weather_location_id);
    value["cityName"] = super::json!(settings.weather_city_name);
    value["parentCity"] = super::json!(settings.weather_parent_city);
}
