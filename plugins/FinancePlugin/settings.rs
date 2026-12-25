pub(super) struct FinanceSettings;

impl super::PluginSettings for FinanceSettings {
    fn id(&self) -> &'static str { "plugin.finance" }

    fn normalize(&self, key: &str, value: &mut super::Value, cfg: &mut super::Value) -> bool {
        if key != "secids" { return true; }
        let Some(items) = value.as_array_mut() else { return false };
        let mut seen = std::collections::HashSet::new();
        for x in items {
            let raw = x.as_str().unwrap_or_default().trim().to_ascii_lowercase();
            if !raw.is_ascii() || !matches!(raw.len(), 6 | 8) { return false; }
            let (prefix, code) = raw.split_at(raw.len()-6);
            if !code.bytes().all(|b| b.is_ascii_digit()) { return false; }
            let market = match prefix {
                "sh" | "1." => 1, "sz" | "0." => 0,
                "" => i32::from(code == "000001" || code.starts_with(['5','6','9'])),
                _ => return false,
            };
            let id = format!("{market}.{code}");
            if !seen.insert(id.clone()) { return false; }
            *x = super::Value::String(id);
        }
        cfg["activeIdx"] = super::json!(0);
        true
    }
}
