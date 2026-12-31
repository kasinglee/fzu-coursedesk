//! Storage stays wire compatible with the existing v2 JSON directories.
//! Install a new in-memory view only after the corresponding write has succeeded.
use crate::{commands, domain::*, duo, model::Catalog, sync};
use serde_json::{Value, json};
use std::{
    collections::HashSet,
    fs,
    io::Write,
    path::{Path, PathBuf},
    time::SystemTime,
};
pub const FLAT: &str = "courses_flat.json";
pub const SELECTION: &str = "courses_flat_selection.json";
const MAX: u64 = 64 * 1024 * 1024;
const METHODS: [&str; 4] = [
    "自行购买",
    "从其他渠道获取教材",
    "委托教材供应商统一购买",
    "",
];
pub fn uid() -> Result<String> {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).map_err(|e| e.to_string())?;
    b[6] = b[6] & 0x0f | 0x40;
    b[8] = b[8] & 0x3f | 0x80;
    let h = format!("{:032x}", u128::from_be_bytes(b));
    Ok(format!(
        "{}-{}-{}-{}-{}",
        &h[..8],
        &h[8..12],
        &h[12..16],
        &h[16..20],
        &h[20..]
    ))
}
fn err(e: std::io::Error) -> String {
    e.to_string()
}
fn read_opt(p: &Path, empty: Option<Value>) -> Result {
    let meta = match fs::metadata(p) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return empty.ok_or_else(|| err(e)),
        Err(e) => return Err(err(e)),
    };
    if meta.len() > MAX {
        return Err("单个数据文件不能超过 64 MB".into());
    }
    let data = fs::read(p).map_err(err)?;
    serde_json::from_slice(data.strip_prefix(&[239, 187, 191]).unwrap_or(&data)).map_err(|_| {
        format!(
            "{} 不是有效的 JSON 文件",
            p.file_name().unwrap_or_default().to_string_lossy()
        )
    })
}
pub fn read(p: &Path) -> Result {
    read_opt(p, None)
}
pub fn optional(p: &Path, empty: Value) -> Result {
    read_opt(p, Some(empty))
}
pub fn atomic(p: &Path, v: &Value) -> Result<()> {
    let data = serde_json::to_vec_pretty(v).map_err(|e| e.to_string())?;
    if data.len() as u64 > MAX {
        return Err("单个数据文件不能超过 64 MB".into());
    }
    let tmp = p.with_file_name(format!(".{}.tmp", uid()?));
    let mut f = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&tmp)
        .map_err(err)?;
    let wrote = f.write_all(&data);
    drop(f);
    if let Err(e) = wrote.and_then(|_| fs::rename(&tmp, p)) {
        let _ = fs::remove_file(&tmp);
        return Err(err(e));
    }
    Ok(())
}
pub fn root(a: &Value) -> Result<&Path> {
    let r = Path::new(text(&a["root"]));
    if !r.is_absolute() {
        return Err("数据目录错误".into());
    }
    Ok(r)
}
fn valid_id(id: &str) -> bool {
    id.len() == 36 && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
}
pub fn folder(root: &Path, id: &str) -> Result<PathBuf> {
    if !valid_id(id) {
        return Err("课程库编号错误".into());
    }
    Ok(root.join(id))
}
pub fn account_path(root: &Path, id: &str) -> Result<PathBuf> {
    if id == "self" {
        Ok(root.join("library"))
    } else if valid_id(id) {
        Ok(root.join("accounts").join(id).join("library"))
    } else {
        Err("找不到这个账号".into())
    }
}
pub fn index(root: &Path) -> Result {
    let v = optional(
        &root.join("index.json"),
        json!({"current":null,"entries":[]}),
    )?;
    if !v["entries"].is_array() {
        return Err("无效的课程库索引".into());
    }
    Ok(v)
}
pub fn snapshot(root: &Path, id: &str, idx: &Value) -> Result {
    if !list(&idx["entries"]).iter().any(|e| e["id"] == id) {
        return Err("课程库不存在".into());
    }
    let dir = folder(root, id)?;
    Ok(json!({"data":read(&dir.join(FLAT))?,"selection":optional(&dir.join(SELECTION),json!({}))?}))
}
fn users(root: &Path) -> Result {
    let u = optional(
        &root.join("profiles.json"),
        json!({"current":"self","items":[{"id":"self","name":"我的账号","number":""}]}),
    )?;
    if !list(&u["items"]).iter().any(|x| x["id"] == u["current"]) {
        return Err("找不到这个账号".into());
    }
    Ok(u)
}
fn save_account(root: &Path, mut users: Value, a: &Value) -> Result {
    let id = text(&a["id"]);
    let name = string(&a["name"]);
    let name = name.trim();
    let num = string(&a["number"]);
    let num = num.trim();
    let pre = string(&a["prefill"]);
    let pre = if num.is_empty() { pre.trim() } else { "" };
    let student = if num.is_empty() { pre } else { num };
    if name.is_empty() || name.encode_utf16().count() > 22 || name.chars().any(|c| c < ' ') {
        return Err("请填写 1 至 22 个字的账号名称".into());
    }
    if !student.is_empty()
        && (!(6..=16).contains(&student.len()) || !student.bytes().all(|c| c.is_ascii_digit()))
    {
        return Err("学号应为 6 至 16 位数字".into());
    }
    let rows = users["items"].as_array_mut().ok_or("账号列表异常")?;
    let existing = rows.iter().position(|r| r["id"] == id);
    if !id.is_empty() && existing.is_none() {
        return Err("账号不存在".into());
    }
    if let Some(i) = existing {
        let n = text(&rows[i]["number"]);
        if !n.is_empty() && n != num {
            return Err("已绑定的学号不可替换，请新建另一个账号".into());
        }
    }
    if rows.iter().any(|r| r["id"] != id && r["name"] == name) {
        return Err("已有同名账号，请换一个昵称。".into());
    }
    if !student.is_empty()
        && rows
            .iter()
            .any(|r| r["id"] != id && (r["number"] == student || r["prefill"] == student))
    {
        return Err("这个学号已在其他账号中，请返回账号列表切换。".into());
    }
    let id = if existing.is_none() {
        uid()?
    } else {
        id.into()
    };
    let mut record = json!({"id":id,"name":name,"number":num});
    if !pre.is_empty() {
        record["prefill"] = json!(pre)
    }
    if let Some(i) = existing {
        rows[i] = record
    } else {
        rows.push(record);
        if yes(&a["use"]) {
            fs::create_dir_all(account_path(root, &id)?).map_err(err)?;
            users["current"] = json!(id);
        }
    }
    atomic(&root.join("profiles.json"), &users)?;
    Ok(users)
}
pub fn profiles(method: &str, a: &Value) -> Result {
    let root = root(a)?;
    fs::create_dir_all(root).map_err(err)?;
    let mut u = users(root)?;
    match method {
        "init_accounts" => {
            let path = root.join("preferences.json");
            let prefs = optional(&path, Value::Null)?;
            let d = if METHODS.contains(&text(&prefs["materialDefault"]))
                && prefs["materialDefault"].is_string()
            {
                text(&prefs["materialDefault"])
            } else {
                "自行购买"
            };
            if prefs.is_null() {
                atomic(&path, &json!({"materialDefault":d}))?
            }
            if !root.join("profiles.json").exists() {
                atomic(&root.join("profiles.json"), &u)?
            }
            Ok(json!({"profiles":u,"materialDefault":d,"materialMethods":METHODS}))
        }
        "activate_account" => {
            if !list(&u["items"]).iter().any(|x| x["id"] == a["accountId"]) {
                return Err("找不到这个账号".into());
            }
            if u["current"] != a["accountId"] {
                u["current"] = a["accountId"].clone();
                atomic(&root.join("profiles.json"), &u)?
            }
            Ok(u)
        }
        "save_account" => save_account(root, u, &a["record"]),
        "set_material_default" => {
            let v = &a["value"];
            if !v.is_string() || !METHODS.contains(&text(v)) {
                return Err("未知的教材获取方式。".into());
            }
            let file = root.join("preferences.json");
            let mut pref = optional(&file, json!({}))?;
            pref["materialDefault"] = v.clone();
            atomic(&file, &pref)?;
            Ok(v.clone())
        }
        "list_accounts" => {
            let mut out = vec![];
            for row in list(&u["items"]) {
                let id = text(&row["id"]);
                let sheet = index(&account_path(root, id)?)?;
                let mut n = text(&row["number"]);
                if n.is_empty() {
                    n = text(&row["prefill"])
                }
                let suffix = if n.len() >= 4 && n.is_ascii() {
                    json!(&n[n.len() - 4..])
                } else {
                    Value::Null
                };
                out.push(json!({"accountId":id,"name":row["name"],"studentSuffix":suffix,"bound":!text(&row["number"]).is_empty(),"active":id==u["current"],"currentSheetId":sheet["current"]}));
            }
            Ok(json!({"activeAccountId":u["current"],"accounts":out}))
        }
        "list_sheets" => {
            let id = text(&a["accountId"]);
            if !list(&u["items"]).iter().any(|x| x["id"] == id) {
                return Err("找不到这个账号".into());
            }
            let idx = index(&account_path(root, id)?)?;
            let sheets=list(&idx["entries"]).iter().map(|e|json!({"sheetId":e["id"],"source":e["source"],"term":e["term"],"createdAt":e["created"],"subjects":e["count"],"active":e["id"]==idx["current"]})).collect::<Vec<_>>();
            Ok(json!({"accountId":id,"currentSheetId":idx["current"],"sheets":sheets}))
        }
        _ => Err("不支持的账号操作".into()),
    }
}

pub struct Sheet {
    pub root: PathBuf,
    pub id: String,
    pub seed: sha2::Sha256,
    pub catalog: Catalog,
    pub summary: Value,
    pub plan: Value,
    pub rules: Value,
    pub bid: Value,
    pub sync: Value,
}
impl Sheet {
    pub fn save(&self, plan: &Value, bid: &Value, sync: &Value) -> Result<()> {
        atomic(
            &folder(&self.root, &self.id)?.join(SELECTION),
            &json!({"selected_orders":plan["selected"],"current_week":plan["week"],"rules":self.rules,"draft":bid["draft"],"sync":sync}),
        )
    }
    pub fn from_snapshot(
        root: &Path,
        id: &str,
        data: &Value,
        saved: &Value,
        default: &Value,
    ) -> Result<Self> {
        let catalog = Catalog::new(data)?;
        let plan = catalog.plan(
            catalog.restore(saved),
            saved["current_week"].as_u64().unwrap_or(1).clamp(1, 64) as u8,
        )?;
        let rules = obj(&saved["rules"]);
        let bid = commands::evaluate(&catalog, &plan, &saved["draft"], &rules, default)?;
        let summary = catalog.summary();
        let seed = commands::seed(root, id, &summary, &rules);
        Ok(Self {
            root: root.into(),
            seed,
            id: id.to_owned(),
            catalog,
            summary,
            plan,
            rules,
            bid,
            sync: obj(&saved["sync"]),
        })
    }
    fn view(&self, idx: &Value) -> Value {
        json!({"index":idx,"revision":commands::revision(self),"current":{"catalog":self.summary,"plan":self.plan,"rules":self.rules,"bid":self.bid,"sync":self.sync}})
    }
}
pub fn create(
    root: &Path,
    idx: &mut Value,
    data: &Value,
    saved: &Value,
    source: &Value,
    default: &Value,
) -> Result<Sheet> {
    let id = uid()?;
    let s = Sheet::from_snapshot(root, &id, data, saved, default)?;
    let dir = folder(root, &id)?;
    fs::create_dir(&dir).map_err(err)?;
    let flat = s.catalog.export("flat", &[], 1, false)?;
    atomic(&dir.join(FLAT), &flat)?;
    // Save normalized row ids, never the external JSON's optional rules, URLs or tokens.
    let body = json!({"current_week":s.plan["week"],"selected_orders":s.plan["selected"],"draft":obj(&saved["draft"]),"rules":s.rules,"sync":s.sync});
    atomic(&dir.join(SELECTION), &body)?;
    let entry = json!({"id":id,"term":s.summary["term"],"time":s.summary["time"],"source":source,"created":now(),"count":s.catalog.groups.len()});
    idx["current"] = json!(id);
    idx["entries"]
        .as_array_mut()
        .ok_or("课程库索引错误")?
        .insert(0, entry);
    atomic(&root.join("index.json"), idx)?;
    Ok(s)
}
pub fn open(
    root: &Path,
    idx: &mut Value,
    id: &str,
    default: &Value,
    persist: bool,
) -> Result<Sheet> {
    let snap = snapshot(root, id, idx)?;
    let s = Sheet::from_snapshot(root, id, &snap["data"], &snap["selection"], default)?;
    if persist && idx["current"] != id {
        idx["current"] = json!(id);
        atomic(&root.join("index.json"), idx)?;
    }
    Ok(s)
}
pub fn load(method: &str, a: &Value) -> Result<(Option<Sheet>, Value)> {
    let path = root(a)?;
    fs::create_dir_all(path).map_err(err)?;
    let mut idx = index(path)?;
    let default = &a["materialDefault"];
    let mut reused = false;
    let sheet = match method {
        "init_sheet" if idx["current"].is_string() => {
            let id = string(&idx["current"]);
            open(path, &mut idx, &id, default, false)?
        }
        "open_sheet" | "load_sheet" => open(
            path,
            &mut idx,
            text(&a["sheetId"]),
            default,
            method == "open_sheet",
        )?,
        "init_sheet" | "import_sheet" => {
            let input = if method == "import_sheet" {
                text(&a["path"])
            } else {
                let Some(file) = list(&a["legacy"])
                    .iter()
                    .map(text)
                    .find(|n| Path::new(n).is_file())
                else {
                    return Ok((None, json!({"index":idx,"current":null})));
                };
                file
            };
            let src = Path::new(input);
            let data = read(src)?;
            let other = src.with_file_name(format!(
                "{}_selection.json",
                src.file_stem().unwrap_or_default().to_string_lossy()
            ));
            let mut saved = optional(&other, json!({}))?;
            remove(&mut saved, "rules");
            remove(&mut saved, "sync");
            remove(&mut saved, "draft");
            let fallback = json!(if method == "init_sheet" {
                "旧版课表"
            } else {
                "文件导入"
            });
            create(
                path,
                &mut idx,
                &data,
                &saved,
                a.get("source").unwrap_or(&fallback),
                default,
            )?
        }
        "create_sheet" => {
            let mut saved = obj(&a["selection"]);
            for k in ["rules", "draft", "sync"] {
                saved[k] = obj(&a[k]);
            }
            create(path, &mut idx, &a["data"], &saved, &a["source"], default)?
        }
        "sync_latest" => {
            let (sheet, same) = sync::latest(path, &mut idx, &a["result"], default)?;
            reused = same;
            sheet
        }
        _ => return Err("不支持的课表操作".into()),
    };
    let mut response = sheet.view(&idx);
    response["reused"] = json!(reused);
    Ok((Some(sheet), response))
}

pub fn export(s: &Sheet, a: &Value) -> Result {
    let types = list(&a["types"]);
    if types.is_empty()
        || !types.iter().all(|v| {
            matches!(
                text(v),
                "flat" | "merged" | "md" | "txt" | "csv" | "html" | "selection"
            )
        })
    {
        return Err("请选择导出格式".into());
    }
    let ids = json_ids(&s.plan["selected"])?;
    if ids.is_empty() && yes(&a["only"]) {
        return Err("请先勾选课程".into());
    }
    let dir =
        Path::new(text(&a["path"])).join(format!("福大课程-{}-{}", text(&a["date"]), &uid()?[..8]));
    fs::create_dir(&dir).map_err(err)?;
    let mut kinds = types.iter().map(text).collect::<HashSet<_>>();
    if kinds.contains("flat") {
        kinds.insert("selection");
    }
    for k in &kinds {
        let file = dir.join(match *k {
            "flat" => FLAT,
            "selection" => SELECTION,
            "merged" => "courses_merged.json",
            "md" => "课程资料.md",
            "txt" => "课程资料.txt",
            "csv" => "课程清单.csv",
            "html" => "课程资料.html",
            _ => unreachable!(),
        });
        let v = s
            .catalog
            .export(k, &ids, number(&s.plan["week"]) as u8, yes(&a["only"]))?;
        if let Some(content) = v.as_str() {
            fs::write(file, content).map_err(err)?
        } else {
            atomic(&file, &v)?
        }
    }
    Ok(json!({"dir":dir,"count":kinds.len()}))
}

// Keep a small cache of immutable flat files only. Always reopen mutable selections.
pub struct Projection {
    path: PathBuf,
    mtime: SystemTime,
    len: u64,
    data: Value,
}
pub fn compare(cache: &mut Vec<Projection>, a: &Value) -> Result {
    let base = root(a)?;
    let sides = list(&a["sides"]);
    if sides.len() != 2
        || text(&sides[0]["account"]).is_empty()
        || (!sides[1].is_null()
            && (text(&sides[1]["account"]).is_empty()
                || sides[0]["account"] == sides[1]["account"]))
    {
        return Err("请选择两个不同的账号".into());
    }
    let people = users(base)?;
    let mut profiles = vec![];
    let mut views = vec![];
    for side in sides {
        if side.is_null() {
            profiles.push(Value::Null);
            views.push(Value::Null);
            continue;
        }
        let id = text(&side["account"]);
        let account = list(&people["items"])
            .iter()
            .find(|x| x["id"] == id)
            .ok_or("找不到这个账号")?;
        let path = account_path(base, id)?;
        let idx = index(&path)?;
        let sheet = side["sheet"].as_str().unwrap_or(text(&idx["current"]));
        if !sheet.is_empty() {
            if !list(&idx["entries"]).iter().any(|e| e["id"] == sheet) {
                return Err("课程库不存在".into());
            }
            let dir = folder(&path, sheet)?;
            let file = dir.join(FLAT);
            let meta = fs::metadata(&file).map_err(err)?;
            let mtime = meta.modified().map_err(err)?;
            let data = if let Some(p) = cache
                .iter()
                .find(|p| p.path == file && p.mtime == mtime && p.len == meta.len())
            {
                p.data.clone()
            } else {
                let mut data = read(&file)?;
                if let Some(rows) = data["courses"].as_array_mut() {
                    for r in rows {
                        for k in ["textbook", "syllabus", "plan"] {
                            remove(r, k)
                        }
                    }
                }
                if cache.len() >= 4 {
                    cache.remove(0);
                }
                cache.push(Projection {
                    path: file,
                    mtime,
                    len: meta.len(),
                    data: data.clone(),
                });
                data
            };
            let mut saved = optional(&dir.join(SELECTION), json!({}))?;
            if let Some(m) = saved.as_object_mut() {
                m.retain(|key, _| {
                    matches!(
                        key.as_str(),
                        "current_week" | "selected_orders" | "selected_courses"
                    )
                })
            }
            views.push(json!({"data":data,"selection":saved}))
        } else {
            views.push(Value::Null)
        }
        profiles.push(json!({"account":id,"name":account["name"],"sheet":if sheet.is_empty(){Value::Null}else{json!(sheet)},"current":idx["current"],"entries":idx["entries"]}))
    }
    let mut model = duo::compare(&Value::Array(views))?;
    model["profiles"] = Value::Array(profiles);
    if a.get("week").is_some() {
        commands::week_view(&model, number(&a["week"]))
    } else {
        Ok(model)
    }
}
