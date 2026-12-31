//! One ephemeral browser per account. Replies are bound to the controller,
//! page, and operation id. Rust owns the only live confirmation tickets.
use crate::{Shared, desk::Desk, send, vault, webview};
use course_engine::{capture, domain::*, receipt, school, storage};
use serde_json::{Value, json};
use std::{
    collections::HashMap,
    path::PathBuf,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tauri::{
    AppHandle, LogicalPosition, LogicalSize, Manager, Url, Webview, WebviewUrl,
    webview::WebviewBuilder,
};
use tokio::sync::oneshot;
const LOGIN: &str = "https://jwcjwxt2.fzu.edu.cn:82/login.htm";
const EDIT: &str = "/student/glxk/xqxk/xqxk_kclist.aspx";
fn login() -> String {
    if cfg!(feature = "probe") {
        let p = std::env::var("DESK_FAKE_SCHOOL")
            .ok()
            .and_then(|s| s.parse::<u16>().ok())
            .unwrap_or(0);
        format!("http://127.0.0.1:{p}/login.htm")
    } else {
        LOGIN.into()
    }
}
fn portal(raw: &str) -> bool {
    let Ok(u) = Url::parse(raw) else { return false };
    if !u.username().is_empty() || u.password().is_some() {
        return false;
    }
    if cfg!(feature = "probe") {
        return u.scheme() == "http"
            && u.host_str() == Some("127.0.0.1")
            && ["DESK_FAKE_SCHOOL", "DESK_FAKE_FRAME"].iter().any(|k| {
                std::env::var(k)
                    .ok()
                    .and_then(|v| v.parse::<u16>().ok())
                    .is_some_and(|p| p > 0 && Some(p) == u.port())
            });
    }
    u.scheme() == "https"
        && u.host_str()
            .and_then(|s| s.strip_suffix(".fzu.edu.cn"))
            .and_then(|s| s.strip_prefix("jwcjwxt"))
            .is_some_and(|s| s.bytes().all(|b| b.is_ascii_digit()))
}
fn path(raw: &str) -> String {
    Url::parse(raw)
        .map(|u| u.path().to_lowercase())
        .unwrap_or_default()
}
fn is_login(raw: &str) -> bool {
    raw.split(['?', '#']).next() == Some(&login())
}
fn good_number(n: &str) -> bool {
    (6..=16).contains(&n.len()) && n.bytes().all(|b| b.is_ascii_digit())
}
pub struct Job {
    pub app: AppHandle,
    pub key: String,
    pub label: String,
    root: PathBuf,
    id: String,
    account: Value,
    quick: bool,
    edit: bool,
    opts: Value,
    alive: AtomicBool,
    state: Mutex<Value>,
    waiting: Mutex<HashMap<String, oneshot::Sender<Value>>>,
}
impl Job {
    pub fn allowed(&self, url: &str) -> bool {
        self.alive.load(Ordering::SeqCst) && portal(url)
    }
    fn get(&self, k: &str) -> Value {
        self.state.lock().unwrap()[k].clone()
    }
    fn set(&self, k: &str, v: Value) {
        self.state.lock().unwrap()[k] = v;
    }
    fn notify(&self, name: &str, data: Value) {
        if self.alive.load(Ordering::SeqCst) {
            send(
                &self.app,
                json!([name, data, self.id, self.opts["request"]]),
            );
        }
    }
    pub fn fail(&self, error: &str) {
        self.notify("error", json!(error));
    }
    pub fn initial(&self, label: &str) -> String {
        if label == self.label {
            login()
        } else {
            string(&self.get("base"))
        }
    }
    fn script(&self, probe: bool) -> String {
        let login = login();
        let mut origins = vec![login.trim_end_matches("/login.htm").to_string()];
        if cfg!(feature = "probe")
            && let Ok(port) = std::env::var("DESK_FAKE_FRAME")
        {
            origins.push(format!("http://127.0.0.1:{port}"));
        }
        let config = json!({"login":login,"production":!cfg!(feature="probe"),"origins":origins,
            "probeRead":probe,"key":self.key,"edit":self.edit,"quick":self.quick,"failures":self.get("failures"),
            "form":{"light":self.opts["light"],"number":self.account["number"],"prefill":self.account["prefill"],
            "manual":number(&self.get("failures"))>=3,"remember":self.get("remember"),"rejected":yes(&self.get("rejected"))}});
        let source = include_str!("../../desktop/login.cjs");
        let login_js = source
            .split_once("// Shared isolated login document logic.")
            .expect("login adapter")
            .1;
        include_str!("campus.js")
            .replace(
                "/*FORM*/",
                &include_str!("../../desktop/form.mjs").replace("export function", "function"),
            )
            .replace("/*LOGIN*/", login_js)
            .replace("CAMPUS_OPTIONS", &config.to_string())
    }
    fn show(&self, yes: bool) {
        if let Some(w) = self.app.get_webview(&self.label) {
            if yes {
                let _ = w.show();
                if !course_engine::domain::yes(&self.opts["parallel"]) && !cfg!(feature = "probe") {
                    let _ = w.set_focus();
                }
            } else {
                let _ = w.hide();
            }
        }
        if !self.quick
            && let Some(win) = self.app.get_window(&self.label)
        {
            if yes && !cfg!(feature = "probe") {
                let _ = win.show();
                let _ = win.set_focus();
            } else {
                let _ = win.hide();
            }
        }
    }
    fn place(&self, r: &Value) {
        if !self.quick {
            return;
        }
        let Some(w) = self.app.get_webview(&self.label) else {
            return;
        };
        let num = |k: &str| r[k].as_f64().unwrap_or_default().max(0.).round();
        let (x, y) = (num("x"), num("y"));
        let Ok(size) = w.window().inner_size() else {
            return;
        };
        let outer = size.to_logical::<f64>(w.window().scale_factor().unwrap_or(1.));
        let (width, height) = (
            num("width").min(outer.width - x),
            num("height").min(outer.height - y),
        );
        if width >= 220. && height >= 120. {
            let _ = w.set_position(LogicalPosition::new(x, y));
            let _ = w.set_size(LogicalSize::new(width, height));
        }
    }
    fn open(self: &Arc<Self>, probe: bool) -> Result<Webview> {
        let label = if probe {
            self.label.clone() + "-readback"
        } else {
            self.label.clone()
        };
        let separate = !self.quick && !probe;
        let parent = if separate {
            tauri::window::WindowBuilder::new(&self.app, &label)
                .inner_size(1130., 810.)
                .visible(false)
                .title("福州大学教务系统")
                .build()
                .map_err(|_| "无法打开教务窗口。")?
        } else {
            self.app.get_window("main").ok_or("窗口已关闭")?
        };
        let target = self.initial(&label);
        if !portal(&target) {
            if separate {
                let _ = parent.destroy();
            }
            return Err("当前未连接教务系统。".into());
        }
        let expected = target.clone();
        let start = WebviewUrl::External("about:blank".parse().unwrap());
        let mut builder = WebviewBuilder::new(&label, start)
            .data_directory(self.root.clone())
            .incognito(true)
            .disable_drag_drop_handler()
            .initialization_script_for_all_frames(self.script(probe))
            .on_download(|_, _| false)
            .on_navigation(move |url| {
                url.as_str() == "about:blank"
                    || if probe {
                        url.as_str() == expected
                    } else {
                        portal(url.as_str())
                    }
            })
            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
        if separate {
            builder = builder.auto_resize();
        }
        let w = parent
            .add_child(
                builder,
                LogicalPosition::new(0., 0.),
                LogicalSize::new(1130., 810.),
            )
            .map_err(|_| "教务浏览器启动失败。")?;
        let _ = w.hide();
        if !probe {
            self.place(&self.opts["bounds"]);
        }
        if separate {
            let job = self.clone();
            parent.on_window_event(move |e| {
                if matches!(e, tauri::WindowEvent::Destroyed) {
                    if job.alive.swap(false, Ordering::SeqCst) {
                        send(
                            &job.app,
                            json!(["closed", null, job.id, job.opts["request"]]),
                        );
                        Self::retire(job.root.clone());
                        job.invalidate();
                    }
                }
            });
        }
        webview::bind(&w, self.clone())?;
        if separate {
            self.show(true);
        }
        Ok(w)
    }
    pub fn clear_previous(root: &std::path::Path) {
        // Runs after acquiring the app lock. Never delete a path outside the
        // dedicated profile directory, even if a stale session was replaced by a junction.
        let parent = root.join("WebView2-Temporary");
        if parent.is_symlink() {
            return;
        }
        let Ok(base) = parent.canonicalize() else {
            return;
        };
        if base.parent() != root.canonicalize().ok().as_deref() {
            return;
        }
        let Ok(entries) = std::fs::read_dir(parent) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name();
            let Some(uid) = name.to_str().and_then(|s| s.strip_prefix("school-")) else {
                continue;
            };
            if uid.len() != 36
                || !uid.bytes().all(|c| c.is_ascii_hexdigit() || c == b'-')
                || !entry.file_type().is_ok_and(|t| t.is_dir())
            {
                continue;
            }
            if let Ok(target) = path.canonicalize()
                && target.parent() == Some(&base)
            {
                let _ = std::fs::remove_dir_all(target);
            }
        }
    }
    fn retire(path: PathBuf) {
        // The browser directory was created with a fresh session id, never supplied by the UI.
        let Some(parent) = path.parent().map(std::path::Path::to_owned) else {
            return;
        };
        if parent.file_name().is_none_or(|s| s != "WebView2-Temporary")
            || path
                .file_name()
                .is_none_or(|s| !s.to_string_lossy().starts_with("school-"))
        {
            return;
        }
        std::thread::spawn(move || {
            for _ in 0..30 {
                std::thread::sleep(Duration::from_millis(300));
                if !path.is_dir() || path.is_symlink() || parent.is_symlink() {
                    break;
                }
                if let (Ok(a), Ok(b)) = (path.canonicalize(), parent.canonicalize())
                    && a.parent() == Some(&b)
                    && std::fs::remove_dir_all(a).is_ok()
                {
                    break;
                }
            }
        });
    }
    pub fn close(&self) {
        if !self.alive.swap(false, Ordering::SeqCst) {
            return;
        }
        self.waiting.lock().unwrap().clear();
        for label in [&self.label, &(self.label.clone() + "-readback")] {
            if let Some(w) = self.app.get_webview(label) {
                webview::forget(&w);
                let _ = w.hide();
                let _ = w.close();
            }
        }
        if !self.quick
            && let Some(win) = self.app.get_window(&self.label)
        {
            let _ = win.destroy();
        }
        Self::retire(self.root.clone());
        send(
            &self.app,
            json!(["closed", null, self.id, self.opts["request"]]),
        );
    }
    fn invalidate(self: &Arc<Self>) {
        let job = self.clone();
        tauri::async_runtime::spawn(async move {
            let state = job.app.state::<Shared>();
            let mut d = state.lock().await;
            if job.current(&d) {
                d.disconnect(&job.id);
                job.notify("expired", Value::Null);
            }
        });
    }
    pub fn current(&self, d: &Desk) -> bool {
        d.jobs.get(&self.id).is_some_and(|j| j.key == self.key)
    }
    pub fn receive(self: &Arc<Self>, label: &str, main: bool, url: String, v: Value) {
        let page = text(&v["page"]);
        let data = &v["data"];
        let event = text(&v["event"]);
        if label != self.label {
            if main && event == "probe" && url == self.get("base") {
                self.set("readback", data.clone());
            }
            return;
        }
        if main && is_login(&url) {
            if event == "opening" {
                if self.get("expected").is_object() {
                    self.invalidate();
                }
                self.set("login", json!(page));
                self.set("verified", json!(false));
                self.set("sealed", Value::Null);
            }
            if event != "opening" && event != "image" && self.quick && self.get("login") != page {
                return;
            }
            match event {
                "settings" => {
                    let failures = number(&self.get("failures"));
                    let value = json!({"manual":failures>=3,"failures":failures,"rejected":self.get("rejected"),"remember":self.get("remember"),"prefill":self.get("candidate").as_str().unwrap_or(text(&self.account["prefill"]))});
                    webview::post(
                        self,
                        page,
                        json!({"op":"reply","id":data["key"],"page":page,"value":value}),
                    );
                }
                "image" | "remembered" => {
                    let value = if event == "image" {
                        let mask = text(&data["data"]);
                        if mask.len() != 720 {
                            return;
                        }
                        course_engine::reading::expression(mask).unwrap_or_default()
                    } else {
                        if !self.quick || !yes(&self.get("remember")) || yes(&self.get("verified"))
                        {
                            return;
                        }
                        json!(
                            vault::restore(
                                &self.id,
                                text(&self.account["number"]),
                                text(&self.get("cipher"))
                            )
                            .unwrap_or_default()
                        )
                    };
                    if event == "remembered" {
                        // Do not publish an OS-protected secret on the frame message bus.
                        if let Some(w) = self.app.get_webview(&self.label) {
                            let target = json!(url);
                            let reply = json!(format!("__deskLogin{}", text(&data["key"])));
                            let _=w.eval(format!("if(window===top&&location.href==={target})window[{reply}]?.({value})"));
                        }
                    } else {
                        webview::post(
                            self,
                            page,
                            json!({"op":"reply","id":data["key"],"page":page,"value":value}),
                        )
                    }
                }
                "display" => match text(data) {
                    "login" | "manual-code" => {
                        self.notify("quickLogin",json!({"manual":data=="manual-code","canRemember":true,"remember":self.get("remember")}));
                        self.show(true)
                    }
                    "cancel" => self.notify("quickClose", Value::Null),
                    "image-error" => self.fail("学校的验证图片未加载，请检查网络后重新登录。"),
                    _ => self.fail("学校登录表单发生变化，请改用手动同步。"),
                },
                "unreadable" => self.set("failures", json!(number(&self.get("failures")) + 1)),
                "identify" => {
                    let n = text(&data["number"]);
                    if !good_number(n)
                        || (!text(&self.account["number"]).is_empty()
                            && self.account["number"] != n)
                    {
                        self.fail("请切换到对应账号");
                        return;
                    }
                    if yes(&self.get("remember")) {
                        self.set(
                            "sealed",
                            json!(vault::seal(&self.id, n, text(&data["password"]))),
                        );
                    }
                    self.set("candidate", json!(n));
                    self.set("verified", json!(true));
                    if self.quick {
                        self.show(false);
                        self.notify("quickStep", json!("正在登录教务系统…"));
                    }
                }
                _ => (),
            }
            return;
        }
        if event == "result" && url == self.get("base") && self.get("page") == page {
            if let Some(tx) = self.waiting.lock().unwrap().remove(text(&data["id"])) {
                let _ = tx.send(data["value"].clone());
            }
            return;
        }
        if yes(&self.get("finished")) {
            return;
        }
        let path = path(&url);
        let overview = matches!(
            path.as_str(),
            "/student/jscp/tealist.aspx" | "/student/glxk/xqxk/xqxk_cszt.aspx"
        );
        match event {
            "failure" if main => self.fail(text(data)),
            "step" if main && self.quick => self.notify("quickStep", data.clone()),
            "rejected" if main && path == "/logincheck.asp" => {
                self.set("failures", json!(number(&self.get("failures")) + 1));
                self.set("rejected", json!(true));
                self.set("verified", json!(false));
                self.set("sealed", Value::Null);
                // Always reload the GET form, never replay a login.
                self.notify("quickStep", json!("上次验证未通过，正在重新加载登录表单…"));
                if let Some(w) = self.app.get_webview(&self.label) {
                    if w.navigate(login().parse().unwrap()).is_err() {
                        self.fail("无法重新打开学校登录页，请检查网络后重试。");
                    }
                }
            }
            "term" if overview => self.set("term", data.clone()),
            "editing" | "overview"
                if (event == "editing" && path == EDIT) || (event == "overview" && overview) =>
            {
                if self.get("expected").is_object() {
                    self.invalidate();
                    return;
                }
                self.set("page", json!(page));
                self.set("base", json!(url));
                self.set("editing", json!(self.edit && event == "editing"));
                if self.quick {
                    self.notify(
                        "latest",
                        json!(if event == "editing" {
                            "live"
                        } else {
                            "preview"
                        }),
                    )
                } else if event == "editing" {
                    self.notify("editable", json!("live"))
                } else if self.edit {
                    self.fail("学校未开放投分入口，可改用普通同步。")
                } else {
                    self.notify("ready", Value::Null)
                }
            }
            "gone" if self.get("page") == page => {
                self.set("page", Value::Null);
                self.waiting.lock().unwrap().clear();
                if self.get("expected").is_object() {
                    self.invalidate();
                }
            }
            _ => (),
        }
    }
    pub async fn call(&self, op: &str, data: Value) -> Result {
        if !self.alive.load(Ordering::SeqCst) {
            return Err("同步已取消".into());
        }
        let page = string(&self.get("page"));
        if page.is_empty() {
            return Err("未找到课程列表，请进入「学期选课」。".into());
        }
        let id = storage::uid()?;
        let (tx, rx) = oneshot::channel();
        self.waiting.lock().unwrap().insert(id.clone(), tx);
        webview::post(
            self,
            &page,
            json!({"id":id,"page":page,"op":op,"value":data}),
        );
        let res =
            tokio::time::timeout(Duration::from_secs(if op == "detail" { 18 } else { 8 }), rx)
                .await;
        self.waiting.lock().unwrap().remove(&id);
        match res {
            Ok(Ok(value)) => Ok(value),
            _ => Err("学校页面未响应，请重新连接。".into()),
        }
    }
}

fn detail_url(base: &str, field: &str, link: &str) -> Option<String> {
    let from = Url::parse(base).ok()?;
    let mut to = from.join(link).ok()?;
    if to.origin() != from.origin() || !portal(to.as_str()) {
        return None;
    }
    let path = to.path().to_lowercase();
    if !matches!(
        (field, path.as_str()),
        (
            "textbook",
            "/student/jscp/jc_view.aspx" | "/student/glxk/xqxk/jc_view.aspx"
        ) | ("syllabus", "/pyfa/jxdg/teachingprogram_view.aspx")
            | ("plan", "/pyfa/skjh/teachingplan_view.aspx")
    ) {
        return None;
    }
    to.set_fragment(None);
    Some(to.into())
}
impl Job {
    async fn read(&self, details: bool) -> Result {
        let page = self.get("page");
        let base = self.get("base");
        let source = self.call("read", Value::Null).await?;
        let html = text(&source["html"]);
        if html.len() > 10_000_000 {
            return Err("列表页面过大".into());
        }
        let mut courses = capture::table(html)?;
        let mut queue: HashMap<String, Vec<(usize, String)>> = HashMap::new();
        let mut failed = 0;
        for (i, row) in courses
            .as_array_mut()
            .ok_or("课程列表无效")?
            .iter_mut()
            .enumerate()
        {
            if details && let Some(links) = row["links"].as_object() {
                for (field, v) in links {
                    if text(v).is_empty() {
                        continue;
                    }
                    if let Some(u) = detail_url(text(&base), field, text(v)) {
                        queue.entry(u).or_default().push((i, field.clone()))
                    } else {
                        failed += 1
                    }
                }
            }
            remove(row, "links");
        }
        let total = queue.len();
        let rows = list(&courses).len();
        let report = |done: usize, failed: i32| {
            self.notify(
                "progress",
                json!({"rows":rows,"done":done,"total":total,"failed":failed}),
            )
        };
        report(0, failed);
        for (i, (url, refs)) in queue.into_iter().enumerate() {
            if !self.alive.load(Ordering::SeqCst) {
                return Err("同步已取消".into());
            }
            let body = self.call("detail", json!(url)).await.unwrap_or_default();
            match capture::detail(text(&body)) {
                Ok(v) if !body.is_null() => {
                    for (index, field) in refs {
                        courses[index][&field] = v.clone()
                    }
                }
                Err(e) if e.contains("登录已过期") => return Err(e),
                _ => failed += 1,
            }
            report(i + 1, failed);
        }
        let stamp =
            time::OffsetDateTime::now_local().unwrap_or_else(|_| time::OffsetDateTime::now_utc());
        let mut result = json!({"data":{"scrape_time":format!("{} {:02}:{:02}:{:02}",stamp.date(),stamp.hour(),stamp.minute(),stamp.second()),"courses":courses},"failed":failed});
        let term = self.get("term");
        if !text(&term).is_empty() {
            result["data"]["term"] = term.clone()
        }
        if yes(&self.get("editing")) {
            let snap = &source["snapshot"];
            let mapped = school::map_form(
                &json!({"snapshot":snap,"records":courses,"bind":true,"term":term,"overview":term}),
            )?;
            if mapped.is_null() {
                return Err("教务表格与教学班未能逐行匹配，已停止连接。".into());
            }
            if list(&snap["rows"])
                .iter()
                .any(|r| r["pool"].is_null() && !yes(&r["locked"]) && !yes(&r["disabled"]))
            {
                return Err("无法区分部分班级的必修或选修积分，请在教务窗口核对页面。".into());
            }
            if !yes(&snap["actionable"]) {
                return Err("该页面不是可完整提交的积分选课表。请检查轮次和表格。".into());
            }
            if list(&mapped["rules"]["caps"]).iter().any(Value::is_null) {
                return Err("无法核实两类积分额度，已停用提交。".into());
            }
            if !yes(&self.get("verified")) {
                return Err("无法核对教务账号，请在账号管理绑定学号后重新连接。".into());
            }
            if snap != &self.call("inspect", Value::Null).await? {
                return Err("同步期间选课页面发生变化，请重新读取。".into());
            }
            if !text(&mapped["rules"]["term"]).is_empty() {
                result["data"]["term"] = mapped["rules"]["term"].clone()
            }
            self.set("expected", snap.clone());
            result["edit"] = mapped;
        }
        if self.get("page") != page || page.is_null() || self.get("base") != base {
            return Err("同步期间选课页面发生变化，请重新读取。".into());
        }
        Ok(result)
    }
    async fn check(&self) -> Result<()> {
        let expected = self.get("expected");
        if !expected.is_object()
            || !yes(&self.get("verified"))
            || path(text(&self.get("base"))) != EDIT
            || expected != self.call("inspect", Value::Null).await?
        {
            return Err("教务页面发生变化，请重新同步。".into());
        }
        Ok(())
    }
    async fn readback(self: &Arc<Self>) -> Value {
        tokio::time::sleep(Duration::from_millis(950)).await;
        let Ok(w) = self.open(true) else {
            return Value::Null;
        };
        for _ in 0..80 {
            if !self.get("readback").is_null() || !self.alive.load(Ordering::SeqCst) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await
        }
        webview::forget(&w);
        let _ = w.close();
        self.get("readback")
    }
}
impl Desk {
    fn job_for(&self, id: &str, opts: &Value) -> Result<Arc<Job>> {
        self.jobs
            .get(id)
            .filter(|j| j.alive.load(Ordering::SeqCst) && j.opts["request"] == opts["request"])
            .cloned()
            .ok_or("登录窗口已切换，请重试。".into())
    }
    fn begin(&mut self, app: &AppHandle, id: &str, a: &Value, quick: bool) -> Result {
        let account = self.find(id)?;
        let edit = quick || yes(&a["edit"]);
        if !quick && edit && text(&account["number"]).is_empty() {
            return Err("请先绑定学号。".into());
        }
        if !quick
            && let Some(old) = self.jobs.get(id)
            && !old.quick
            && old.edit == edit
            && !yes(&old.get("finished"))
        {
            old.show(true);
            return Ok(Value::Null);
        }
        self.disconnect(id);
        std::fs::create_dir_all(self.root.join("WebView2-Temporary"))
            .map_err(|_| "无法创建临时浏览器目录")?;
        let label = format!("school-{}", storage::uid()?);
        let remember = quick
            && !text(&account["number"]).is_empty()
            && text(&self.saved[id]).starts_with("desk-dpapi:");
        let job = Arc::new(Job {
            app: app.clone(),
            root: self.root.join("WebView2-Temporary").join(&label),
            key: storage::uid()?,
            label,
            id: id.to_string(),
            account,
            edit,
            quick,
            opts: a.clone(),
            alive: AtomicBool::new(true),
            state: Mutex::new(json!({"remember":remember,"cipher":self.saved[id],"failures":0})),
            waiting: Mutex::new(HashMap::new()),
        });
        self.jobs.insert(id.into(), job.clone());
        self.statuses.insert(id.into(), "login".into());
        if let Err(e) = job.open(false) {
            self.disconnect(id);
            return Err(e);
        }
        Ok(Value::Null)
    }
    fn finish_read(&mut self, j: &Arc<Job>, m: &str, a: &Value, mut result: Value) -> Result {
        if !j.current(self) || !j.alive.load(Ordering::SeqCst) {
            return Err("同步已取消".into());
        }
        let id = &j.id;
        let edit = &result["edit"];
        let failed = &result["failed"];
        if m == "reconnect" {
            let s = self.book(id)?.data()?;
            if a["id"] != s.id || edit["rules"] != s.rules {
                j.set("expected", Value::Null);
                return Err(
                    "官网班级、已有投分或额度有变化，请改用「新建同步」保留旧稿并重新读取。".into(),
                );
            }
        }
        if m == "latest" {
            let n = j.get("candidate");
            let user = self.find(id)?;
            if !yes(&j.get("verified"))
                || !good_number(text(&n))
                || (!text(&user["number"]).is_empty() && user["number"] != n)
            {
                return Err("未能核对登录学号，请重新登录。".into());
            }
            if text(&user["number"]).is_empty() {
                self.save_user(&merge(user, json!({"number":n})))?;
            }
            result["resumeId"] = a["resumeId"].clone();
            let r = self.load(id, "sync_latest", json!({"result":result}))?;
            let mut warning = "";
            if yes(&j.get("remember"))
                && let Some(sealed) = j.get("sealed").as_str()
            {
                let mut next = self.saved.clone();
                next[id] = json!(sealed);
                if storage::atomic(&self.root.join("remembered-logins.json"), &next).is_ok() {
                    self.saved = next
                } else {
                    warning = "课程已同步，但未能保存密码。"
                }
            }
            j.set("sealed", Value::Null);
            if result["edit"].is_object() {
                self.connected[id] = self.books[id].current().clone();
                j.show(false);
            } else {
                self.disconnect(id);
            }
            let s = self.books[id].data()?;
            return Ok(
                json!({"account":id,"sheet":s.id,"failed":result["failed"],"count":list(&s.summary["groups"]).len(),"term":s.summary["term"],"reused":r["reused"],"passwordWarning":warning,"sync":s.sync,"view":self.view()}),
            );
        }
        if m == "read" {
            let selection = if edit.is_object() {
                json!({"selected_orders":edit["selected"],"current_week":1})
            } else if yes(&a["retain"])
                && let Some(s) = &self.books[id].sheet
            {
                s.catalog.export(
                    "selection",
                    &json_ids(&s.plan["selected"])?,
                    number(&s.plan["week"]) as u8,
                    false,
                )?
            } else {
                json!({})
            };
            self.load(id,"create_sheet",json!({"source":if edit.is_object(){"教务投分"}else{"教务同步"},"data":result["data"],"rules":edit["rules"],"draft":edit["draft"],"selection":selection}))?;
        }
        if edit.is_object() {
            self.connected[id] = self.books[id].current().clone();
            j.show(false);
        } else {
            self.disconnect(id);
        }
        Ok(if m == "reconnect" {
            self.view()
        } else {
            json!({"view":self.view(),"failed":failed})
        })
    }
    pub async fn review(&mut self, id: &str, sheet: &str, remote: bool) -> Result {
        self.pending = Value::Null;
        if id != self.active()
            || sheet.is_empty()
            || self.connected[id] != sheet
            || self.books[id].current() != sheet
        {
            return Err("请先连接当前账号的投分页。".into());
        }
        let job = self
            .jobs
            .get(id)
            .ok_or("教务连接已断开，请重新连接。")?
            .clone();
        let info = self
            .book(id)?
            .request("prepare_submission", &json!({"allowPending":!remote}))?;
        job.check().await?;
        let nonce = storage::uid()?;
        let until = now() + 90000;
        let review = if remote { Some(storage::uid()?) } else { None };
        self.pending = json!({"nonce":nonce,"until":until,"accountId":id,"sheetId":sheet,"reviewId":review,"key":job.key,"picks":info["bid"]["picks"]});
        if remote {
            let user = self.find(id)?;
            let n = text(&user["number"]);
            Ok(merge(
                info["selection"].clone(),
                json!({"accountName":user["name"],"studentSuffix":n.get(n.len().saturating_sub(4)..),"reviewId":review,"expiresAt":until,"submitted":false}),
            ))
        } else {
            Ok(json!(nonce))
        }
    }
    pub async fn offer(&mut self, a: &Value, ui: &mut Value) -> Result {
        let t = self.pending.clone();
        let id = text(&a["accountId"]);
        if !a["reviewId"].is_string()
            || a["reviewId"] != t["reviewId"]
            || t["accountId"] != id
            || t["sheetId"] != a["sheetId"]
            || t["until"].as_u64().unwrap_or(0) <= now()
        {
            return Err("本次核对已失效。请重新核对，不要重复提交。".into());
        }
        let job = self.jobs.get(id).ok_or("教务连接已断开，请重新连接。")?;
        job.check().await?;
        if t["key"] != job.key || t["until"].as_u64().unwrap_or(0) <= now() {
            return Err("核对已过期，请重新核对。".into());
        }
        self.pending["reviewId"] = Value::Null;
        self.handoff = merge(t.clone(), json!({"opened":now()}));
        *ui = json!({"kind":"review","nonce":t["nonce"],"until":t["until"]});
        Ok(
            json!({"accountId":id,"sheetId":a["sheetId"],"status":"awaiting_confirmation","submitted":false,"expiresAt":t["until"],"message":"请在福大课表里核对并点击确认。完成后用 get_results 查看学校记录，切勿自动重发。"}),
        )
    }
    async fn confirm(&mut self, id: &str, a: &Value) -> Result {
        let t = self.pending.take();
        if !a["nonce"].is_string()
            || t["nonce"] != a["nonce"]
            || id != self.active()
            || t["accountId"] != id
            || t["sheetId"] != a["id"]
            || t["reviewId"].is_string()
            || self.connected[id] != a["id"]
            || self.books[id].current() != &a["id"]
            || t["until"].as_u64().unwrap_or(0) <= now()
        {
            return Err("核对信息失效，请重新核对。".into());
        }
        let job = self
            .jobs
            .get(id)
            .ok_or("教务连接已断开，请重新连接。")?
            .clone();
        let b = self.book(id)?;
        let info = b.request("prepare_submission", &json!({"allowPending":true}))?;
        if info["bid"]["picks"] != t["picks"] || job.key != t["key"] {
            return Err("核对信息失效，请重新核对。".into());
        }
        job.check().await?;
        if t["until"].as_u64().unwrap_or(0) <= now() {
            return Err("核对已过期，请重新核对。".into());
        }
        let s = b.data()?;
        let prev = s.sync.clone();
        let order = receipt::intent(&s.rules, &t["picks"]);
        let mut sync = merge(
            prev.clone(),
            json!({"attempt":order["attempt"],"receipt":order}),
        );
        b.request("save_sync", &json!({"sync":sync}))?;
        job.set("finished", json!(true));
        if !job.quick {
            job.show(true);
        }
        let reply = job
            .call(
                "submit",
                json!({"expected":job.get("expected").to_string(),"picks":t["picks"]}),
            )
            .await
            .unwrap_or_default();
        let blocked = reply["blocked"].is_string();
        let msg = if blocked {
            sync = prev;
            text(&reply["blocked"])
        } else {
            let r = receipt::read_back(&order, &job.readback().await);
            if r["state"] == "matched" {
                remove(&mut sync, "attempt");
            }
            sync["receipt"] = r;
            if yes(&reply["clicked"]) {
                "已点击官网「确定选课」。请查看教务窗口的提示并核对结果。"
            } else {
                "请在教务窗口查看处理结果，核实前请勿重复提交。"
            }
        };
        b.request("save_sync", &json!({"sync":sync}))?;
        remove(&mut self.connected, id);
        self.statuses.remove(id);
        Ok(json!({"message":msg,"blocked":blocked,"embedded":job.quick&&!blocked,"sync":sync}))
    }
}
pub async fn action(app: &AppHandle, shared: &Shared, m: &str, a: &Value) -> Result {
    let mut d = shared.lock().await;
    let id = a["account"]
        .as_str()
        .map(str::to_owned)
        .unwrap_or_else(|| d.active());
    match m {
        "login" | "sync_courses" => d.begin(app, &id, a, m == "sync_courses"),
        "cancel" | "disconnect_account" => {
            if !a["request"].is_string()
                || (d.job_for(&id, a).is_ok() && !d.connected[&id].is_string())
            {
                d.disconnect(&id)
            }
            Ok(Value::Null)
        }
        "place" => {
            if let Ok(j) = d.job_for(&id, a) {
                j.place(&a["bounds"]);
                if yes(&a["result"]) && yes(&j.get("finished")) {
                    j.show(true)
                }
            }
            Ok(Value::Null)
        }
        "remember" => {
            let j = d.job_for(&id, a)?;
            if !j.quick || yes(&j.get("verified")) || !a["enabled"].is_boolean() {
                return Err("登录窗口已切换，请重试。".into());
            }
            if !yes(&a["enabled"]) {
                d.action("forgetPassword", &json!(id))?;
                j.set("cipher", Value::Null);
            }
            j.set("remember", a["enabled"].clone());
            let p = j.get("login");
            webview::post(
                &j,
                text(&p),
                json!({"page":p,"op":"remember","value":a["enabled"]}),
            );
            Ok(d.view()["savedPasswords"].take())
        }
        "read" | "latest" | "reconnect" => {
            let j = d.job_for(&id, a)?;
            if (m == "latest") != j.quick
                || d.statuses.get(&id).is_some_and(|s| s == "reading")
                || d.connected[&id].is_string()
            {
                return Err("请勿重复同步。".into());
            }
            d.statuses.insert(id.clone(), "reading".into());
            drop(d);
            let result = j.read(yes(&a["details"])).await;
            let mut d = shared.lock().await;
            if !j.current(&d) {
                return Err("同步已取消".into());
            }
            d.statuses.remove(&id);
            d.finish_read(&j, m, a, result?)
        }
        "prepare_submission" => d.review(&id, text(&a["id"]), false).await,
        "confirm_on_device" => d.confirm(&id, a).await,
        "dismissReview" => {
            if d.pending["accountId"] == id && a["nonce"] == d.pending["nonce"] {
                d.pending = Value::Null
            }
            Ok(Value::Null)
        }
        _ => Err("此项操作未开放。".into()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn no_real_servers_in_probe() {
        if cfg!(feature = "probe") {
            assert!(!portal(LOGIN));
        }
        assert!(!portal("https://jwcjwxt2.fzu.edu.cn.example.org/login.htm"));
        assert!(!portal("http://jwcjwxt2.fzu.edu.cn/login.htm"));
        assert!(!portal("https://example.org/"));
        assert!(!portal("file:///C:/test"));
        assert!(!portal("http://tauri.localhost/"));
    }
    #[test]
    fn removes_only_session_directories() {
        let root = std::env::temp_dir().join(format!("desk-compare-{}", storage::uid().unwrap()));
        let parent = root.join("WebView2-Temporary");
        let old = parent.join(format!("school-{}", storage::uid().unwrap()));
        std::fs::create_dir_all(&old).unwrap();
        let other = parent.join("school-not-a-session");
        std::fs::create_dir(&other).unwrap();
        Job::clear_previous(&root);
        assert!(!old.exists());
        assert!(other.exists());
        for p in [other, parent, root] {
            std::fs::remove_dir(p).unwrap();
        }
    }
}
