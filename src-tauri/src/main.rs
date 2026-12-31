#![windows_subsystem = "windows"]
mod appearance;
mod desk;
mod preview;
const PREVIEW: bool = !cfg!(feature = "installed") && !cfg!(feature = "probe");
fn smoke() -> bool {
    !cfg!(feature = "probe") && std::env::args().any(|s| s == "--smoke-test")
}
mod campus;
mod mcp;
mod updates;
mod vault;
mod webview;
use course_engine::domain::{Result, text};
use desk::{Desk, VERSION};
use serde_json::{Value, json};
use std::{
    path::{Path, PathBuf},
    sync::Arc,
};
use tauri::{AppHandle, Manager, Webview, WebviewUrl, WebviewWindowBuilder};
use tokio::sync::Mutex;
type Shared = Arc<Mutex<Desk>>;

fn is_local(u: &tauri::Url) -> bool {
    u.scheme() == "http"
        && u.host_str() == Some("tauri.localhost")
        && u.port().is_none()
        && matches!(u.path(), "/" | "/index.html")
}
fn send(app: &AppHandle, event: Value) {
    if let Some(main) = app.get_webview("main") {
        let _ = main.eval(format!("window.__deskEvent?.(...{event})"));
    }
}
fn explorer(path: &Path) -> Result {
    std::process::Command::new("explorer.exe")
        .arg(path)
        .spawn()
        .map_err(|_| "无法打开目录")?;
    Ok(Value::Null)
}
#[tauri::command]
async fn course(
    webview: Webview,
    app: AppHandle,
    shared: tauri::State<'_, Shared>,
    method: String,
    args: Value,
) -> Result {
    if webview.label() != "main" || webview.url().ok().is_none_or(|u| !is_local(&u)) {
        return Err("无法访问".into());
    }
    let m = method.as_str();
    let a = &args;
    if m == "preview_smoke" && smoke() {
        app.exit(if a == true { 0 } else { 3 });
        return Ok(Value::Null);
    }
    if (PREVIEW || smoke())
        && matches!(
            m,
            "login" | "sync_courses" | "confirm_on_device" | "prepare_submission"
        )
    {
        return Err("当前为离线预览，教务操作请使用已安装的正式版本。".into());
    }
    if (PREVIEW || smoke()) && m == "updates" && !matches!(text(&a["op"]), "status" | "auto") {
        return Err("离线预览不检查或安装更新。".into());
    }
    if m == "finish_close" {
        let mut d = shared.lock().await;
        for (_, j) in d.jobs.drain() {
            j.close()
        }
        drop(d);
        app.exit(0);
        return Ok(Value::Null);
    }
    if m == "updates" {
        return updates::action(&app, app.state::<updates::Updater>().inner().clone(), a).await;
    }
    if matches!(
        m,
        "read"
            | "latest"
            | "login"
            | "sync_courses"
            | "cancel"
            | "disconnect_account"
            | "remember"
            | "place"
            | "reconnect"
            | "prepare_submission"
            | "confirm_on_device"
            | "dismissReview"
    ) {
        return campus::action(&app, &shared, m, a).await;
    }
    let mut d = shared.lock().await;
    let id = d.active();
    match m {
        "folder" => explorer(&d.path(&id)?),
        "import" => {
            let Some(file) = rfd::FileDialog::new()
                .set_title("导入课程列表")
                .add_filter("课程 JSON（平铺或合并）", &["json"])
                .pick_file()
            else {
                return Ok(Value::Null);
            };
            d.load(
                &id,
                "import_sheet",
                json!({"path":file,"source":"文件导入"}),
            )?;
            d.disconnect(&id);
            Ok(d.view())
        }
        "export" => {
            let Some(dir) = rfd::FileDialog::new()
                .set_title("选择导出目录")
                .pick_folder()
            else {
                return Ok(Value::Null);
            };
            let date = time::OffsetDateTime::now_utc().date().to_string();
            let r = d.book(&id)?.request(
                "export_files",
                &json!({"path":dir,"types":a["types"],"only":a["only"],"date":date}),
            )?;
            explorer(Path::new(text(&r["dir"])))?;
            Ok(r["count"].clone())
        }
        _ => d.action(m, a),
    }
}
fn main() {
    let check = smoke();
    let probe = cfg!(feature = "probe");
    let profile = if probe {
        let p = PathBuf::from(std::env::var_os("DESK_PROBE").expect("Set DESK_PROBE"))
            .canonicalize()
            .unwrap();
        assert!(
            p.parent() == Some(&std::env::temp_dir().canonicalize().unwrap())
                && p.file_name()
                    .unwrap()
                    .to_string_lossy()
                    .starts_with("desk-compare-")
        );
        std::env::temp_dir().join(p.file_name().unwrap())
    } else if check {
        std::env::temp_dir().join(format!(
            "desk-compare-{}",
            course_engine::storage::uid().unwrap()
        ))
    } else if PREVIEW {
        PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap()).join("FZU-CourseDesk-Preview25")
    } else {
        PathBuf::from(std::env::var_os("APPDATA").unwrap()).join("FZU-CourseDesk-2")
    };
    let mut builder = tauri::Builder::default();
    if !probe && !check {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }));
    }
    let error_path = profile.join("startup-failure.txt");
    let res=builder.invoke_handler(tauri::generate_handler![course]).setup(move |app|{
        let legacy=if probe||PREVIEW||check{json!([])}else{
            let exe=std::env::current_exe()?;
            json!(exe.ancestors().skip(1).take(4).map(|p|p.join("course_scraper/course_notes/json/courses_flat.json")).collect::<Vec<_>>())
        };
        campus::Job::clear_previous(&profile);
        let seed=(PREVIEW||check)&&!profile.join("profiles.json").exists();
        let mut desk=Desk::new(profile.clone(),legacy).map_err(std::io::Error::other)?;
        if seed{preview::seed(&mut desk).map_err(std::io::Error::other)?;}
        app.manage(Arc::new(Mutex::new(desk)));
        app.manage(updates::Updates::new(&profile));
        let mut w=WebviewWindowBuilder::new(app,"main",WebviewUrl::App("index.html".into()))
            .title(format!("福大课表 {VERSION}")).inner_size(1426.,904.).min_inner_size(984.,621.)
            .visible(false).background_color(tauri::window::Color(24,24,24,255))
            .data_directory(profile.join("WebView2"))
            .initialization_script(appearance::initialize(&profile))
            .initialization_script(include_str!("bridge.js"))
            .on_navigation(is_local)
            .on_new_window(|_,_|tauri::webview::NewWindowResponse::Deny)
            .disable_drag_drop_handler();
        #[cfg(feature = "probe")]
        {
            let port=std::env::var("DESK_PORT").unwrap().parse::<u16>()?;
            w=w.additional_browser_args(&format!("--remote-debugging-port={port} --disable-background-timer-throttling --disable-renderer-backgrounding --disable-backgrounding-occluded-windows --disable-features=msWebOOUI,msPdfOOUI,msEdgeShoppingAssistant"));
        }
        if check{
            w=w.initialization_script(preview::SMOKE);
            let handle=app.handle().clone();
            std::thread::spawn(move ||{std::thread::sleep(std::time::Duration::from_secs(17));handle.exit(5);});
        }
        let win=w.build()?;
        if !PREVIEW&&!check{mcp::start(app.handle(), &profile);}
        let main=win.clone();
        win.on_window_event(move|e|{
            if let tauri::WindowEvent::CloseRequested{api,..}=e{
                api.prevent_close();
                let _=main.eval("window.__deskClose?.()");
            }
        });
        if !probe&&!check{win.show()?;}
        Ok(())
    }).run(tauri::generate_context!());
    if let Err(e) = res {
        if probe || check {
            let _ = std::fs::write(error_path, e.to_string());
        } else {
            rfd::MessageDialog::new()
                .set_title("福大课表")
                .set_description(format!("启动失败，已保留本地数据。\n{e}"))
                .show();
        }
        std::process::exit(1);
    }
}
