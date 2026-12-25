pub(super) struct FileDropSettings;

impl super::PluginSettings for FileDropSettings {
    fn id(&self) -> &'static str { "plugin.filedrop" }

    fn decorate(&self, core: &super::AppCore, field: &mut super::Value) {
        let state = core.file_drop.snapshot();
        field["value"] = if field["key"] == "running" {
            super::json!(if state.is_running { "接收中" } else { "已关闭" })
        } else { super::json!(state.receive_directory) };
    }

    fn action(&self, key: &str, _: &super::Value, _: &super::Value) -> Option<super::Value> {
        if key != "receiveDir" { return None; }
        Some(super::json!({"type":"fileDropPickDir"}))
    }
}
