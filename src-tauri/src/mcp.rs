//! Local authenticated, one-message pipe. Only these tool names can reach the
//! desktop. In particular the final on-device action is never a pipe method.
use crate::{
    Shared,
    desk::{Book, Desk},
    send,
};
use course_engine::{commands, domain::*, storage};
use serde_json::{Value, json};
use std::{sync::Arc, time::Duration};
use tauri::{AppHandle, Manager};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    net::windows::named_pipe::{NamedPipeServer, ServerOptions},
    sync::Semaphore,
    time::timeout,
};
const READ: &[&str] = &[
    "list_accounts",
    "list_sheets",
    "get_timetable",
    "compare_timetables",
    "list_courses",
    "list_teachers",
    "get_class_details",
    "get_selection",
    "preview_changes",
    "get_results",
];
const WRITE: &[&str] = &[
    "add_account",
    "edit_account",
    "switch_account",
    "disconnect_account",
    "switch_sheet",
    "sync_courses",
    "save_selection",
    "prepare_submission",
    "submit_selection",
];

fn meta(b: &Book, id: &str) -> Result {
    let s = b.data()?;
    let source = list(&b.index["entries"])
        .iter()
        .find(|r| r["id"] == s.id)
        .map(|r| &r["source"]);
    Ok(
        json!({"accountId":id,"sheetId":s.id,"revision":commands::revision(s),"term":s.summary["term"],"source":source,"round":s.rules["round"],"activeSheet":b.current()==&s.id,"officialForm":yes(&s.rules["live"]),"lastSync":s.sync["refreshed"]}),
    )
}
impl Desk {
    fn session(&self, id: &str) -> Value {
        let link = &self.connected[id];
        let phase = if link.is_string() {
            "connected"
        } else {
            self.statuses
                .get(id)
                .map(String::as_str)
                .unwrap_or("offline")
        };
        json!({"session":phase,"connectedSheetId":link})
    }
    fn summary(&self, id: &str) -> Result {
        let user = self.find(id)?;
        let n = if text(&user["number"]).is_empty() {
            text(&user["prefill"])
        } else {
            text(&user["number"])
        };
        Ok(merge(
            self.session(id),
            json!({"accountId":id,"active":id==self.active(),"name":user["name"],"bound":!text(&user["number"]).is_empty(),"studentSuffix":n.get(n.len().saturating_sub(4)..).filter(|v|!v.is_empty())}),
        ))
    }
    fn remote(&mut self, m: &str, a: &Value, ui: &mut Value) -> Result {
        let active = self.active();
        let id = a["accountId"]
            .as_str()
            .unwrap_or(if READ.contains(&m) { &active } else { "" });
        match m {
            "list_accounts" => {
                let mut r = self.profile(m, json!({}))?;
                for row in r["accounts"].as_array_mut().unwrap() {
                    *row = merge(row.clone(), self.session(text(&row["accountId"])));
                }
                return Ok(r);
            }
            "compare_timetables" => {
                let sides = ["left", "right"]
                    .map(|k| json!({"account":a[k]["accountId"],"sheet":a[k]["sheetId"]}));
                return self.compare(&json!(sides), &a["week"]);
            }
            "add_account" | "edit_account" => {
                let edit = m == "edit_account";
                let user = if edit { self.find(id)? } else { Value::Null };
                if edit && a.get("name").is_none() && a.get("studentNumber").is_none() {
                    return Err("请提供要修改的昵称或预填学号。".into());
                }
                if !text(&user["number"]).is_empty() && a.get("studentNumber").is_some() {
                    return Err("已绑定的学号不能更换。".into());
                }
                if ["name", "studentNumber"]
                    .iter()
                    .any(|k| a.get(k).is_some_and(|v| !v.is_string()))
                {
                    return Err("账号资料格式错误。".into());
                }
                self.save_user(&json!({"id":user["id"],"name":a.get("name").unwrap_or(&user["name"]),"number":text(&user["number"]),"prefill":a.get("studentNumber").unwrap_or(&user["prefill"]),"use":false}))?;
                ui["kind"] = json!("refresh");
                let uid = if edit {
                    id
                } else {
                    text(&self.users().last().unwrap()["id"])
                };
                return Ok(json!({"account":self.summary(uid)?,"activeAccountId":active}));
            }
            _ => (),
        }
        self.find(id)?;
        if matches!(
            m,
            "switch_sheet" | "sync_courses" | "prepare_submission" | "submit_selection"
        ) && id != active
        {
            return Err("请先明确切换到目标账号。".into());
        }
        match m {
            "list_sheets" => return self.profile(m, json!({"accountId":id})),
            "switch_account" => {
                self.action(m, &json!(id))?;
                ui["kind"] = json!("reset");
                return Ok(
                    json!({"account":self.summary(id)?,"currentSheetId":self.books[id].current()}),
                );
            }
            "disconnect_account" => {
                self.disconnect(id);
                ui["kind"] = json!("refresh");
                return Ok(json!({"account":self.summary(id)?}));
            }
            "sync_courses" => {
                if self.connected[id].is_string() {
                    return Err("当前已连接。重新同步前请先断开该账号的连接。".into());
                }
                *ui = json!({"kind":"sync","includeDetails":yes(&a["includeDetails"])});
                return Ok(
                    json!({"accountId":id,"status":"awaiting_login","message":"请在福大课表中登录。同步完成后重新读取课表和草稿版本。"}),
                );
            }
            _ => (),
        }
        let index = self.book(id)?.index.clone();
        let sheet = a.get("sheetId").unwrap_or(&index["current"]);
        if !sheet.is_string() {
            return Err("该账号还没有课程，请在应用内同步或导入。".into());
        }
        if !list(&index["entries"]).iter().any(|s| s["id"] == *sheet) {
            return Err("课表不属于该账号。".into());
        }
        if m == "switch_sheet" {
            if index["current"] != *sheet {
                if self.connected[id].is_string() {
                    return Err("请先断开当前教务连接再更换课表。".into());
                }
                self.action(m, sheet)?;
                ui["kind"] = json!("reset");
            }
            return Ok(json!({"accountId":id,"currentSheetId":sheet}));
        }
        let revision = matches!(
            m,
            "preview_changes" | "save_selection" | "prepare_submission" | "submit_selection"
        );
        if revision && (!a["accountId"].is_string() || !a["sheetId"].is_string()) {
            return Err("请明确指定账号和课表。".into());
        }
        let connected = self.connected[id] == *sheet;
        let mut historic;
        let b = if index["current"] != *sheet {
            historic = self.open(id, "load_sheet", json!({"sheetId":sheet}))?;
            &mut historic
        } else {
            self.books.get_mut(id).unwrap()
        };
        let desc = meta(b, id)?;
        if revision && desc["revision"] != a["revision"] {
            return Err("课表或预选已变化，请重新读取再核对修改。".into());
        }
        if WRITE.contains(&m) && !yes(&desc["activeSheet"]) {
            return Err("历史课表只可查询和试算。请先切换课表再修改。".into());
        }
        match m {
            "get_class_details" => Ok(merge(
                desc,
                json!({"section":b.request(m,&json!({"classId":a["classId"]}))?}),
            )),
            "get_selection" => Ok(merge(
                merge(desc, json!({"connected":connected})),
                b.request(m, &json!({}))?,
            )),
            "get_results" => {
                let h = &self.handoff;
                let confirm = if h["accountId"] != id || h["sheetId"] != *sheet {
                    None
                } else if b.data()?.sync["receipt"]["attempt"].as_u64() >= h["opened"].as_u64() {
                    Some("attempted")
                } else if now() > h["until"].as_u64().unwrap_or(0) {
                    Some("expired")
                } else if h["nonce"] == self.pending["nonce"] {
                    Some("awaiting_confirmation")
                } else {
                    Some("not_submitted")
                };
                Ok(merge(
                    merge(desc, json!({"connected":connected,"confirmation":confirm})),
                    b.request(m, &json!({}))?,
                ))
            }
            "save_selection" | "preview_changes" => {
                if !a["changes"].is_array() {
                    return Err("请提供 1 至 100 条修改。".into());
                }
                let saved = m == "save_selection";
                let mut out =
                    b.request(m, &json!({"changes":a["changes"],"revision":a["revision"]}))?;
                let result = merge(
                    merge(meta(b, id)?, json!({"saved":saved,"submitted":false})),
                    out["output"].take(),
                );
                if saved {
                    self.pending = Value::Null;
                    *ui = json!({"kind":"refresh","changedAccount":id})
                }
                Ok(result)
            }
            "prepare_submission" | "submit_selection" => {
                if !connected
                    || !yes(&desc["officialForm"])
                    || text(&self.find(id)?["number"]).is_empty()
                {
                    return Err("请先同步并连接本账号的正式教务投分页。本地试排无法提交。".into());
                }
                self.book(id)?.request("prepare_submission", &json!({}))?;
                Ok(desc)
            }
            _ => Ok(merge(desc, b.request(m, a)?)),
        }
    }
}
async fn claim(app: &AppHandle) -> bool {
    let Some(main) = app.get_webview("main") else {
        return false;
    };
    let (tx, rx) = tokio::sync::mpsc::channel(1);
    if main
        .eval_with_callback("window.beginCourseTool?.()??false", move |s| {
            let _ = tx.try_send(s == "true");
        })
        .is_err()
    {
        return false;
    }
    let mut rx = rx;
    match timeout(Duration::from_secs(3), rx.recv()).await {
        Ok(Some(value)) => value,
        _ => {
            send(app, json!(["courseTool", {}]));
            false
        }
    }
}
async fn dispatch(app: &AppHandle, m: &str, a: &Value) -> Result {
    let write = WRITE.contains(&m);
    if !write && !READ.contains(&m) {
        return Err("此项操作未开放。".into());
    }
    let desk = app.state::<Shared>();
    let mut d = desk.lock().await;
    if write && !claim(app).await {
        return Err("福大课表正在编辑、同步或显示对话框，请先完成当前操作。".into());
    }
    let mut ui = json!({});
    let initial = d.remote(m, a, &mut ui);
    let result = match (m, initial) {
        ("prepare_submission", Ok(desc)) => d
            .review(text(&a["accountId"]), text(&a["sheetId"]), true)
            .await
            .map(|v| merge(desc, v)),
        ("submit_selection", Ok(_)) => d.offer(a, &mut ui).await,
        (_, r) => r,
    };
    if write {
        if ui["kind"].is_string() {
            ui["view"] = d.view();
        }
        if matches!(text(&ui["kind"]), "sync" | "review")
            && !cfg!(feature = "probe")
            && let Some(w) = app.get_webview_window("main")
        {
            let _ = w.unminimize();
            let _ = w.show();
            let _ = w.set_focus();
        }
        send(app, json!(["courseTool", ui]));
    }
    result
}
async fn handle(pipe: NamedPipeServer, key: &str, app: &AppHandle) -> Option<()> {
    let mut input = BufReader::new(pipe.take(65537));
    let mut buf = Vec::new();
    let size = timeout(Duration::from_secs(5), input.read_until(b'\n', &mut buf))
        .await
        .ok()?
        .ok()?;
    if size > 65536 || !buf.ends_with(b"\n") {
        return None;
    }
    let request: Value = serde_json::from_slice(&buf).ok()?;
    if request["key"] != key || !request["args"].is_object() {
        return None;
    }
    let mut response = match dispatch(app, request["name"].as_str()?, &request["args"]).await {
        Ok(v) => json!({"ok":true,"result":v}),
        Err(e) => {
            let safe = e.chars().any(|c| ('\u{4e00}'..='\u{9fff}').contains(&c))
                && !e.contains(":/")
                && !e.contains(":\\");
            let msg = if safe {
                e.chars().take(300).collect::<String>()
            } else {
                "课表操作失败，请检查应用状态。".to_owned()
            };
            json!({"ok":false,"error":msg})
        }
    }
    .to_string();
    if response.len() > 3_800_000 {
        response = json!({"ok":false,"error":"结果太大，请缩小查询范围。"}).to_string();
    }
    response.push('\n');
    let mut pipe = input.into_inner().into_inner();
    timeout(Duration::from_secs(4), pipe.write_all(response.as_bytes()))
        .await
        .ok()?
        .ok()?;
    // Wait for the peer to receive the reply before dropping a Windows pipe.
    let _ = timeout(Duration::from_secs(1), pipe.read_u8()).await;
    Some(())
}
pub fn start(app: &AppHandle, root: &std::path::Path) {
    let Ok(auth) = storage::read(&root.join("mcp-access.json")) else {
        return;
    };
    let id = text(&auth["id"]);
    let key = string(&auth["key"]);
    if ![id, &key].iter().all(|s| {
        s.len() == 64
            && s.bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    }) {
        return;
    }
    let name = format!(r"\\.\pipe\fzu-coursedesk-{id}");
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let slots = Arc::new(Semaphore::new(12));
        let mut opt = ServerOptions::new();
        opt.reject_remote_clients(true).first_pipe_instance(true);
        let Ok(mut pipe) = opt.create(&name) else {
            return;
        };
        opt.first_pipe_instance(false);
        while pipe.connect().await.is_ok() {
            let Ok(next) = opt.create(&name) else { break };
            if let Ok(permit) = slots.clone().try_acquire_owned() {
                let (key, app) = (key.clone(), app.clone());
                tauri::async_runtime::spawn(async move {
                    let _permit = permit;
                    handle(pipe, &key, &app).await;
                });
            }
            pipe = next;
        }
    });
}
