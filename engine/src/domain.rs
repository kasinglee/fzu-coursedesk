//! One serial command dispatcher. Slots isolate active, peer and temporary
//! catalogues within the same process. Browser handles never cross this boundary.
use crate::{
    commands,
    model::Catalog,
    receipt, school,
    storage::{self, Sheet},
    sync,
};
use serde_json::{Value, json};
use std::time::{SystemTime, UNIX_EPOCH};

pub type Result<T = Value> = std::result::Result<T, String>;
pub fn text(v: &Value) -> &str {
    v.as_str().unwrap_or("")
}
pub fn list(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
pub fn yes(v: &Value) -> bool {
    v.as_bool().unwrap_or(false)
}
pub fn number(v: &Value) -> usize {
    v.as_u64().unwrap_or_default() as usize
}
pub fn string(v: &Value) -> String {
    match v {
        Value::Null => String::new(),
        Value::String(s) => s.clone(),
        _ => v.to_string(),
    }
}
pub fn has(arr: &Value, id: usize) -> bool {
    list(arr).iter().any(|v| v.as_u64() == Some(id as u64))
}
pub fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
pub fn merge(mut base: Value, patch: Value) -> Value {
    if let (Some(dest), Value::Object(src)) = (base.as_object_mut(), patch) {
        dest.extend(src)
    }
    base
}
pub fn clean(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_whitespace() && *c != '\u{feff}')
        .collect()
}
pub fn remove(v: &mut Value, key: &str) {
    if let Some(obj) = v.as_object_mut() {
        obj.remove(key);
    }
}
pub fn obj(v: &Value) -> Value {
    if v.is_object() { v.clone() } else { json!({}) }
}
pub fn json_ids(v: &Value) -> Result<Vec<usize>> {
    serde_json::from_value(v.clone()).map_err(|_| "勾选列表有误".to_owned())
}

#[derive(Default)]
pub struct Slot {
    pub standalone: Option<Catalog>,
    pub sheet: Option<Sheet>,
    pub cache: Vec<storage::Projection>,
}
impl Slot {
    pub fn catalog(&self) -> Result<&Catalog> {
        self.standalone
            .as_ref()
            .or_else(|| self.sheet.as_ref().map(|s| &s.catalog))
            .ok_or("尚未载入课程".into())
    }
    pub fn invoke(&mut self, req: &Value) -> Result {
        let method = text(&req["method"]);
        let a = &req["args"];
        match method {
            "local_state" => {
                let file = storage::root(a)?.join(match text(&a["key"]) {
                    "vault" => "remembered-logins.json",
                    "updates" => "updates.json",
                    _ => return Err("未知的本机设置".into()),
                });
                if let Some(value) = a.get("value") {
                    if !value.is_object() {
                        return Err("无效的本机设置".into());
                    }
                    storage::atomic(&file, value)?;
                    Ok(Value::Null)
                } else {
                    storage::optional(&file, json!({}))
                }
            }
            "update" => crate::update::policy(a),
            "map_form" => school::map_form(a),
            "totals" => Ok(school::totals(text(&a["info"]))),
            "intent" => Ok(receipt::intent(&a["rules"], &a["picks"])),
            "read_back" => Ok(receipt::read_back(&a["order"], &a["snapshot"])),
            "check_receipt" => Ok(receipt::reconcile(&a["sync"], &a["rules"])),
            "normalize_term" => Ok(sync::normalized(&a["data"])),
            "compatible" => Ok(json!(sync::compatible(&a["old"], &a["data"], &a["rules"]))),
            "reconcile" => sync::reconcile(&a["old"], &a["data"], &a["edit"]),
            "init_accounts"
            | "save_account"
            | "activate_account"
            | "set_material_default"
            | "list_accounts"
            | "list_sheets" => storage::profiles(method, a),
            "compare_timetables" => storage::compare(&mut self.cache, a),
            "init_sheet" | "load_sheet" | "open_sheet" | "import_sheet" | "create_sheet"
            | "sync_latest" => {
                let (sheet, response) = storage::load(method, a)?;
                self.sheet = sheet;
                self.standalone = None;
                Ok(response)
            }
            _ => {
                let s = self.sheet.as_mut().ok_or("尚未载入课程")?;
                if text(&req["sheetId"]) != s.id || text(&req["root"]) != s.root.to_string_lossy() {
                    return Err("课程库已切换，请重试".into());
                }
                commands::dispatch(s, method, a)
            }
        }
    }
}
