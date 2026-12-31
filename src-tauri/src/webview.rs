//! COM frame objects stay on the WebView2 UI thread. Remote pages have no
//! Tauri permissions. Verify the browser-supplied source on every message.
use crate::campus::Job;
use serde_json::Value;
use std::{cell::RefCell, collections::HashMap, sync::Arc};
use tauri::{Manager, Webview};
use webview2_com::{
    FrameCreatedEventHandler, FrameWebMessageReceivedEventHandler,
    Microsoft::Web::WebView2::Win32::*, PermissionRequestedEventHandler,
    WebMessageReceivedEventHandler, take_pwstr,
};
use windows::core::{HSTRING, Interface, PWSTR};
thread_local! {
    static FRAMES:RefCell<HashMap<(String,String),ICoreWebView2Frame2>>=RefCell::new(HashMap::new());
}
fn ingest(
    job: &Arc<Job>,
    label: &str,
    frame: Option<ICoreWebView2Frame>,
    arg: Option<ICoreWebView2WebMessageReceivedEventArgs>,
) -> windows::core::Result<()> {
    let Some(arg) = arg else { return Ok(()) };
    let (mut url, mut raw) = (PWSTR::null(), PWSTR::null());
    let (url, raw) = unsafe {
        arg.Source(&mut url)?;
        let source = take_pwstr(url);
        arg.WebMessageAsJson(&mut raw)?;
        (source, take_pwstr(raw))
    };
    if raw.len() > 16_000_000 || !job.allowed(&url) {
        return Ok(());
    }
    let Ok(v) = serde_json::from_str::<Value>(&raw) else {
        return Ok(());
    };
    if v["desk"] != job.key {
        return Ok(());
    }
    let Some(page) = v["page"].as_str().filter(|s| s.len() == 36) else {
        return Ok(());
    };
    let main = frame.is_none();
    if let Some(f) = frame {
        let frame = f.cast::<ICoreWebView2Frame2>()?;
        FRAMES.with(|m| {
            let mut frames = m.borrow_mut();
            if v["event"] == "gone" {
                frames.remove(&(label.to_string(), page.to_string()));
            } else if matches!(v["event"].as_str(), Some("editing" | "overview")) {
                frames.insert((label.to_string(), page.to_string()), frame);
            }
        });
    }
    job.receive(label, main, url, v);
    Ok(())
}
pub fn bind(w: &Webview, job: Arc<Job>) -> course_engine::domain::Result<()> {
    let label = w.label().to_owned();
    let owner = job.clone();
    w.with_webview(move |view| {
        let setup = || -> windows::core::Result<()> {
            // WebView2 releases event handlers when its controller is closed.
            unsafe {
                let core = view.controller().CoreWebView2()?;
                let settings = core.Settings()?;
                settings.SetAreDevToolsEnabled(false)?;
                settings.SetAreDefaultContextMenusEnabled(false)?;
                let prefs = settings.cast::<ICoreWebView2Settings4>()?;
                prefs.SetIsPasswordAutosaveEnabled(false)?;
                prefs.SetIsGeneralAutofillEnabled(false)?;
                if label != job.label {
                    settings.SetAreDefaultScriptDialogsEnabled(false)?;
                }
                let mut token = 0;
                core.add_PermissionRequested(
                    &PermissionRequestedEventHandler::create(Box::new(|_, args| {
                        if let Some(a) = args {
                            a.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)?;
                        }
                        Ok(())
                    })),
                    &mut token,
                )?;
                let (ctx, tag) = (job.clone(), label.clone());
                core.add_WebMessageReceived(
                    &WebMessageReceivedEventHandler::create(Box::new(move |_, a| {
                        ingest(&ctx, &tag, None, a)
                    })),
                    &mut token,
                )?;
                let (ctx, tag) = (job.clone(), label.clone());
                core.cast::<ICoreWebView2_4>()?.add_FrameCreated(
                    &FrameCreatedEventHandler::create(Box::new(move |_, args| {
                        if let Some(a) = args {
                            let (ctx, tag) = (ctx.clone(), tag.clone());
                            let mut t = 0;
                            a.Frame()?
                                .cast::<ICoreWebView2Frame2>()?
                                .add_WebMessageReceived(
                                    &FrameWebMessageReceivedEventHandler::create(Box::new(
                                        move |f, a| ingest(&ctx, &tag, f, a),
                                    )),
                                    &mut t,
                                )?;
                        }
                        Ok(())
                    })),
                    &mut token,
                )?;
                core.Navigate(&HSTRING::from(job.initial(&label)))?;
            }
            Ok(())
        };
        if setup().is_err() {
            owner.fail("无法初始化教务浏览器。");
        }
    })
    .map_err(|_| "无法连接教务窗口。".to_string())
}
pub fn post(job: &Job, page: &str, value: Value) {
    let Some(w) = job.app.get_webview(&job.label) else {
        return;
    };
    let key = (job.label.clone(), page.to_owned());
    let _ = w.with_webview(move |view| {
        let raw = HSTRING::from(value.to_string());
        FRAMES.with(|m| unsafe {
            if let Some(f) = m.borrow().get(&key) {
                let _ = f.PostWebMessageAsJson(&raw);
            } else if let Ok(core) = view.controller().CoreWebView2() {
                let _ = core.PostWebMessageAsJson(&raw);
            }
        })
    });
}
pub fn forget(w: &Webview) {
    let label = w.label().to_owned();
    let _ =
        w.with_webview(move |_| FRAMES.with(|m| m.borrow_mut().retain(|(l, _), _| *l != label)));
}
