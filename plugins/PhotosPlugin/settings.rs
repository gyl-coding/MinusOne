pub(super) struct PhotosSettings;

impl super::PluginSettings for PhotosSettings {
    fn id(&self) -> &'static str { "plugin.photos" }

    fn decorate(&self, core: &super::AppCore, field: &mut super::Value) {
        if field["key"] == "files" {
            if let Some(files) = field["value"].as_array() {
                field["previews"] = super::json!(core.native_data.photo_preview_urls(files));
            }
        }
    }

    fn action(&self, key: &str, _: &super::Value, args: &super::Value) -> Option<super::Value> {
        if key != "files" { return None; }
        Some(super::json!({"type":"pickPhotoFiles","append":args["append"],"slot":args["slot"]}))
    }
}
