use course_engine::{
    commands,
    domain::*,
    storage::{self, Sheet},
    transfer,
};
use serde_json::{Value, json};
use std::{collections::HashMap, path::PathBuf};
pub const VERSION: &str = match option_env!("COURSEDESK_INSTALL_VERSION") {
    Some(v) if cfg!(feature = "installed") => v,
    _ => env!("CARGO_PKG_VERSION"),
};

pub struct Book {
    pub index: Value,
    pub sheet: Option<Sheet>,
}
impl Book {
    pub fn current(&self) -> &Value {
        &self.index["current"]
    }
    pub fn data(&self) -> Result<&Sheet> {
        self.sheet.as_ref().ok_or("尚未载入课程".into())
    }
    pub fn view(&self) -> Value {
        if let Some(s) = &self.sheet {
            merge(
                self.index.clone(),
                json!({"catalog":s.summary,"plan":s.plan,"rules":s.rules,"bid":s.bid,"sync":s.sync,"revision":commands::revision(s)}),
            )
        } else {
            self.index.clone()
        }
    }
    pub fn request(&mut self, method: &str, args: &Value) -> Result {
        commands::dispatch(self.sheet.as_mut().ok_or("尚未载入课程")?, method, args)
    }
}

pub struct Desk {
    pub root: PathBuf,
    pub prefs: Value,
    pub books: HashMap<String, Book>,
    pub peer: Option<String>,
    pub connected: Value,
    pub saved: Value,
    pub pending: Value,
    pub handoff: Value,
    pub jobs: HashMap<String, std::sync::Arc<crate::campus::Job>>,
    pub statuses: HashMap<String, String>,
    compare: Slot,
}
impl Desk {
    pub fn new(root: PathBuf, legacy: Value) -> Result<Self> {
        let prefs = storage::profiles("init_accounts", &json!({"root":root}))?;
        let saved =
            storage::optional(&root.join("remembered-logins.json"), json!({})).unwrap_or(json!({}));
        let mut desk = Self {
            root,
            prefs,
            peer: None,
            connected: json!({}),
            saved,
            books: HashMap::new(),
            pending: Value::Null,
            handoff: Value::Null,
            jobs: HashMap::new(),
            statuses: HashMap::new(),
            compare: Slot::default(),
        };
        let id = desk.active();
        desk.load(
            &id,
            "init_sheet",
            json!({"legacy":if id=="self"{legacy}else{json!([])}}),
        )?;
        Ok(desk)
    }
    pub fn users(&self) -> &[Value] {
        list(&self.prefs["profiles"]["items"])
    }
    pub fn active(&self) -> String {
        string(&self.prefs["profiles"]["current"])
    }
    pub fn find(&self, id: &str) -> Result {
        self.users()
            .iter()
            .find(|r| r["id"] == id)
            .cloned()
            .ok_or("找不到该账号，请重新列出本机账号。".into())
    }
    pub fn describe(&self) -> Value {
        json!({"accounts":self.users(),"account":self.find(&self.active()).ok(),"materialDefault":self.prefs["materialDefault"],"materialMethods":self.prefs["materialMethods"]})
    }
    pub fn view(&self) -> Value {
        let id = self.active();
        let book = &self.books[&id];
        let saved = self
            .saved
            .as_object()
            .into_iter()
            .flat_map(|m| m.keys())
            .filter(|k| text(&self.saved[*k]).starts_with("desk-dpapi:"))
            .collect::<Vec<_>>();
        merge(
            merge(book.view(), self.describe()),
            json!({"release":VERSION,"savedPasswords":saved,"connections":self.connected,"connected":book.current().is_string() && book.current()==&self.connected[&id]}),
        )
    }
    pub fn path(&self, id: &str) -> Result<PathBuf> {
        self.find(id)?;
        storage::account_path(&self.root, id)
    }
    pub fn open(&self, id: &str, method: &str, args: Value) -> Result<Book> {
        let (sheet, data) = storage::load(
            method,
            &merge(
                args,
                json!({"root":self.path(id)?,"materialDefault":self.prefs["materialDefault"]}),
            ),
        )?;
        Ok(Book {
            index: data["index"].clone(),
            sheet,
        })
    }
    pub fn load(&mut self, id: &str, method: &str, args: Value) -> Result {
        let (sheet, info) = storage::load(
            method,
            &merge(
                args,
                json!({"root":self.path(id)?,"materialDefault":self.prefs["materialDefault"]}),
            ),
        )?;
        self.books.insert(
            id.into(),
            Book {
                index: info["index"].clone(),
                sheet,
            },
        );
        Ok(info)
    }
    pub fn book(&mut self, id: &str) -> Result<&mut Book> {
        if !self.books.contains_key(id) {
            self.load(id, "init_sheet", json!({}))?;
        }
        Ok(self.books.get_mut(id).unwrap())
    }
    pub fn profile(&self, m: &str, a: Value) -> Result {
        storage::profiles(m, &merge(a, json!({"root":self.root})))
    }
    pub fn compare(&mut self, sides: &Value, week: &Value) -> Result {
        let mut args = json!({"root":self.root,"sides":sides});
        if !week.is_null() {
            args["week"] = week.clone();
        }
        self.compare
            .invoke(&json!({"method":"compare_timetables","args":args}))
    }
    pub fn save_user(&mut self, a: &Value) -> Result {
        let users = self.profile("save_account", json!({"record":a}))?;
        let changed = users["current"] != self.active();
        self.prefs["profiles"] = users;
        if changed {
            self.peer = None;
            self.pending = Value::Null;
            self.book(&self.active())?;
            Ok(self.view())
        } else {
            Ok(self.describe())
        }
    }
    pub fn disconnect(&mut self, id: &str) {
        if let Some(job) = self.jobs.remove(id) {
            job.close();
        }
        remove(&mut self.connected, id);
        self.statuses.remove(id);
        if self.pending["accountId"] == id {
            self.pending = Value::Null;
        }
    }
    pub fn action(&mut self, m: &str, a: &Value) -> Result {
        let id = self.active();
        match m {
            "start" => Ok(self.view()),
            "compare_timetables" => {
                let mut result = self.compare(a, &Value::Null)?;
                self.peer = None;
                let profiles = list(&result["profiles"]);
                if let Some(i) = profiles
                    .iter()
                    .position(|v| v["account"] == id && &v["sheet"] == self.books[&id].current())
                    && let Some(p) = profiles.get(1 - i)
                    && p.is_object()
                    && p["sheet"] == p["current"]
                {
                    let acc = string(&p["account"]);
                    let user = self.find(&acc)?;
                    let book = self.book(&acc)?;
                    if *book.current() == p["current"] {
                        result["peer"] = merge(book.view(), json!({"account":user}));
                        self.peer = Some(acc)
                    }
                }
                Ok(result)
            }
            "copy_plan" => {
                let peer = self.peer.as_ref().ok_or("课表已变化，请重新核对")?;
                let (mut from, mut to) = (&self.books[&id], &self.books[peer]);
                if from.current() != &a["from"] {
                    std::mem::swap(&mut from, &mut to);
                }
                if from.current() != &a["from"] || to.current() != &a["to"] {
                    return Err("课表已变化，请重新核对".into());
                }
                transfer::copy(from.data()?, to.data()?, a)
            }
            "setMaterialDefault" => {
                self.prefs["materialDefault"] =
                    self.profile("set_material_default", json!({"value":a}))?;
                self.pending = Value::Null;
                for b in self.books.values_mut().filter(|b| b.sheet.is_some()) {
                    b.request("refresh_default", &json!({"materialDefault":a}))?;
                }
                let mut r = json!({"materialDefault":a});
                if let Some(s) = &self.books[&id].sheet {
                    r["bid"] = s.bid.clone();
                    r["revision"] = json!(commands::revision(s));
                }
                Ok(r)
            }
            "save_account" => self.save_user(a),
            "switch_account" => {
                if a != &id {
                    self.book(text(a))?;
                    self.prefs["profiles"] =
                        self.profile("activate_account", json!({"accountId":a}))?;
                    self.peer = None;
                    self.pending = Value::Null;
                }
                Ok(self.view())
            }
            "switch_sheet" => {
                let changed = self.books[&id].current() != a;
                self.load(&id, "open_sheet", json!({"sheetId":a}))?;
                if changed {
                    self.disconnect(&id);
                }
                Ok(self.view())
            }
            "get_class_details" => self.book(&id)?.request(m, &json!({"classId":a})),
            "save_selection" => {
                let target = text(&a["account"]);
                if (yes(&a["peer"]) && self.peer.as_deref() != Some(target))
                    || (!yes(&a["peer"]) && target != id)
                {
                    return Err("账号已切换，请刷新后重试。".into());
                }
                self.pending = Value::Null;
                let b = self.book(target)?;
                if b.current() != &a["id"] || b.sheet.is_none() {
                    return Err("课程库已切换，请重试".into());
                }
                let mut fields = json!({});
                for k in ["selected", "week", "draft", "gesture", "field", "revision"] {
                    if let Some(v) = a.get(k) {
                        fields[k] = v.clone();
                    }
                }
                let out = b.request(m, &fields)?;
                Ok(json!({"plan":out["plan"],"bid":out["bid"],"revision":out["revision"]}))
            }
            "forgetPassword" => {
                self.find(text(a))?;
                let mut next = self.saved.clone();
                remove(&mut next, text(a));
                storage::atomic(&self.root.join("remembered-logins.json"), &next)?;
                self.saved = next;
                Ok(self.view()["savedPasswords"].take())
            }
            _ => Err("此项操作未开放。".into()),
        }
    }
}
