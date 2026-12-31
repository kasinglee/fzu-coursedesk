//! Same release feed, checksums and opt-in as the previous desktop.
use crate::{desk::VERSION, send};
use course_engine::{domain::*, storage, update::policy};
use reqwest::Client;
use serde_json::{Value, json};
use std::{
    io::Write,
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::Duration,
};
use tauri::AppHandle;

const LATEST: &str = "https://github.com/kasinglee/fzu-coursedesk/releases/latest";
const API: &str = "https://api.github.com/repos/kasinglee/fzu-coursedesk/releases/latest";
const HELPER: &str = "CourseDesk-Maintenance.exe";
const CHECK: u64 = 6 * 3600 * 1000;
pub type Updater = Arc<Mutex<Updates>>;
pub struct Updates {
    path: PathBuf,
    settings: Value,
    entry: Value,
    phase: &'static str,
    installed: bool,
    end: u64,
    bytes: u64,
    stage: Option<PathBuf>,
    digest: String,
    msg: String,
    control: String,
}
impl Updates {
    pub fn new(root: &Path) -> Updater {
        let path = root.join("updates.json");
        let mut settings = storage::optional(&path, json!({}))
            .ok()
            .filter(Value::is_object)
            .unwrap_or(json!({}));
        if settings["checkedVersion"] != VERSION {
            settings = json!({"auto":yes(&settings["auto"]),"checkedAt":0,"checkedVersion":VERSION})
        }
        let newer =
            policy(&json!({"action":"newer","version":settings["latest"],"current":VERSION})).ok()
                == Some(json!(true));
        let entry = if newer {
            json!({"version":settings["latest"]})
        } else {
            Value::Null
        };
        let installed = cfg!(feature = "installed")
            && !cfg!(feature = "probe")
            && std::env::current_exe()
                .ok()
                .and_then(|p| {
                    p.parent().map(|d| {
                        d.join(HELPER).is_file() && d.join("payload-manifest.json").is_file()
                    })
                })
                .unwrap_or(false);
        Arc::new(Mutex::new(Self {
            path,
            settings,
            entry,
            phase: if newer { "available" } else { "idle" },
            installed,
            end: 0,
            bytes: 0,
            stage: None,
            digest: String::new(),
            msg: String::new(),
            control: String::new(),
        }))
    }
    fn state(&self) -> Value {
        json!({"current":VERSION,"installed":self.installed,"auto":yes(&self.settings["auto"]),"phase":self.phase,"checkedAt":number(&self.settings["checkedAt"]),"version":self.entry["version"],"total":self.entry["size"],"downloaded":self.bytes,"message":self.msg,"source":self.settings["source"]})
    }
    fn emit(&self, app: &AppHandle) -> Value {
        let s = self.state();
        send(app, json!(["updates", s]));
        s
    }
    fn clear(&mut self) {
        if let Some(dir) = self.stage.take() {
            if let Some(folder) = self.path.parent().map(|p| p.join("ota"))
                && dir.parent() == Some(&folder)
                && dir
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .starts_with("update-")
                && !dir.is_symlink()
            {
                let _ = std::fs::remove_dir_all(dir);
            }
        }
        self.digest.clear();
        self.bytes = 0;
    }
    fn busy(&self) -> bool {
        matches!(
            self.phase,
            "downloading" | "paused" | "checking" | "verifying" | "ready" | "installing"
        )
    }
}
fn http() -> Result<Client> {
    Client::builder()
        .user_agent("FZU-CourseDesk")
        .https_only(true)
        .timeout(Duration::from_secs(180))
        .build()
        .map_err(|_| "无法访问更新源".into())
}
async fn check() -> std::result::Result<(&'static str, Value), (String, u64)> {
    let mut cooldown = 60000u64;
    let mut limited = false;
    if let Ok(client) = http() {
        for (source, url) in [
            ("release-file", format!("{LATEST}/download/update-v2.json")),
            ("github-api", API.into()),
        ] {
            let Ok(res) = client
                .get(url)
                .timeout(Duration::from_secs(12))
                .header("Cache-Control", "no-cache")
                .header("Accept", "application/json")
                .send()
                .await
            else {
                continue;
            };
            if !res.status().is_success() {
                let h = |n: &str| {
                    res.headers()
                        .get(n)
                        .and_then(|v| v.to_str().ok())
                        .and_then(|s| s.parse::<u64>().ok())
                };
                limited |= res.status() == 429 || h("x-ratelimit-remaining") == Some(0);
                if let Some(n) = h("retry-after") {
                    cooldown = cooldown.max(n.saturating_mul(1000));
                }
                if limited && let Some(n) = h("x-ratelimit-reset") {
                    cooldown = cooldown.max(n.saturating_mul(1000).saturating_sub(now()));
                }
                continue;
            }
            if let Ok(doc) = res.json::<Value>().await
                && let Ok(entry) = policy(&json!({"action":source,"doc":doc,"current":VERSION}))
            {
                return Ok((source, entry));
            }
        }
    }
    Err((
        if limited {
            "GitHub 暂时限制了请求，请稍后重试。"
        } else {
            "未能核对 GitHub 版本，请稍后重试或使用本地安装包。"
        }
        .into(),
        cooldown,
    ))
}
fn checksum(v: &str, name: &str) -> Result<String> {
    let mut parts = v.split_whitespace();
    let hash = parts.next().unwrap_or("");
    if hash.len() != 64
        || !hash.bytes().all(|b| b.is_ascii_hexdigit())
        || parts.next().unwrap_or("").trim_start_matches('*') != name
        || parts.next().is_some()
    {
        return Err("更新校验文件无效".into());
    }
    Ok(hash.to_ascii_lowercase())
}
async fn transfer(app: &AppHandle, u: &Updater, entry: Value, dir: PathBuf) -> Result<String> {
    use sha2::{Digest, Sha256};
    let client = http()?;
    let filename = text(&entry["filename"]);
    let size = entry["size"].as_u64().ok_or("更新文件信息无效")?;
    let sum = client
        .get(text(&entry["checksumURL"]))
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|_| "无法下载更新校验文件")?
        .text()
        .await
        .map_err(|_| "无法读取校验值")?;
    let expected = checksum(&sum, filename)?;
    if entry["sha256"].is_string() && entry["sha256"] != expected {
        return Err("版本文件与下载校验值不一致".into());
    }
    std::fs::create_dir_all(&dir).map_err(|_| "无法创建更新目录")?;
    let temp = dir.join("download.partial");
    let mut file = std::fs::File::create_new(&temp).map_err(|_| "无法创建更新文件")?;
    let mut hash = Sha256::new();
    let mut bytes = 0;
    let mut last = 0;
    loop {
        let mut req = client.get(text(&entry["url"]));
        if bytes > 0 {
            req = req.header("Range", format!("bytes={bytes}-"))
        }
        let mut r = req
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|_| "无法下载更新")?;
        if bytes > 0 && r.status() == 200 {
            file.set_len(0).map_err(|_| "无法重置下载")?;
            std::io::Seek::rewind(&mut file).map_err(|_| "无法重置下载")?;
            bytes = 0;
            hash = Sha256::new();
        } else if bytes > 0
            && r.headers()
                .get("content-range")
                .and_then(|x| x.to_str().ok())
                != Some(&format!("bytes {bytes}-{}/{size}", size - 1))
        {
            return Err("更新文件大小异常".into());
        }
        loop {
            let control = u.lock().unwrap().control.clone();
            if control == "cancel" {
                return Err("已取消下载。".into());
            }
            if control == "pause" {
                drop(r);
                while u.lock().unwrap().control == "pause" {
                    tokio::time::sleep(Duration::from_millis(120)).await
                }
                if u.lock().unwrap().control == "cancel" {
                    return Err("已取消下载。".into());
                }
                break;
            }
            let Some(chunk) = r.chunk().await.map_err(|_| "下载中断")? else {
                {
                    let mut x = u.lock().unwrap();
                    x.phase = "verifying";
                    x.emit(app);
                }
                let digest = format!("{:x}", hash.finalize());
                if bytes != size || digest != expected {
                    return Err("更新文件校验失败".into());
                }
                drop(file);
                std::fs::rename(temp, dir.join(filename)).map_err(|_| "无法保存更新包")?;
                return Ok(digest);
            };
            bytes += chunk.len() as u64;
            if bytes > size {
                return Err("更新文件大小异常".into());
            }
            file.write_all(&chunk).map_err(|_| "无法保存更新包")?;
            hash.update(chunk);
            if bytes == size || now() > last + 250 {
                let mut x = u.lock().unwrap();
                x.bytes = bytes;
                x.emit(app);
                last = now();
            }
        }
    }
}
pub async fn action(app: &AppHandle, u: Updater, a: &Value) -> Result {
    let op = text(&a["op"]);
    {
        let mut x = u.lock().unwrap();
        match op {
            "status" => {
                if crate::PREVIEW
                    || cfg!(feature = "probe")
                    || !yes(&x.settings["auto"])
                    || now().saturating_sub(number(&x.settings["checkedAt"]) as u64) < CHECK
                    || x.busy()
                    || now() < x.end
                {
                    return Ok(x.state());
                }
            }
            "auto" => {
                let enabled = a["enabled"].as_bool().ok_or("请选择自动检查方式。")?;
                let settings = merge(x.settings.clone(), json!({"auto":enabled}));
                storage::atomic(&x.path, &settings)?;
                x.settings = settings;
                return Ok(x.emit(app));
            }
            "release" if !cfg!(feature = "probe") => {
                std::process::Command::new("explorer.exe")
                    .arg(LATEST)
                    .spawn()
                    .map_err(|_| "无法打开发布页")?;
                return Ok(Value::Null);
            }
            "check" if x.busy() || now() < x.end => return Ok(x.state()),
            "check" => (),
            "download"
                if x.installed
                    && !x.busy()
                    && x.entry["version"] == a["version"]
                    && a["version"].is_string()
                    && now() >= x.end =>
            {
                ()
            }
            "pause" | "resume" | "cancel" if matches!(x.phase, "downloading" | "paused") => {
                if x.control != "cancel" {
                    x.control = op.into();
                    x.phase = if op == "pause" {
                        "paused"
                    } else {
                        "downloading"
                    }
                }
                return Ok(x.emit(app));
            }
            "cancel" if x.phase == "ready" => {
                x.clear();
                x.phase = "available";
                return Ok(x.emit(app));
            }
            "install"
                if x.phase == "ready" && x.installed && a["version"] == x.entry["version"] =>
            {
                let path = x.stage.as_ref().ok_or("请重新下载")?;
                let src = std::env::current_exe()
                    .map_err(|_| "找不到更新程序")?
                    .with_file_name(HELPER);
                let tool = path.join(HELPER);
                std::fs::copy(src, &tool).map_err(|_| "无法复制更新程序")?;
                std::process::Command::new(tool)
                    .current_dir(path)
                    .args(["--apply", text(&a["version"]), &x.digest])
                    .spawn()
                    .map_err(|_| "更新程序未能启动")?;
                x.phase = "installing";
                return Ok(x.emit(app));
            }
            _ => return Err("更新状态已改变，请刷新。".into()),
        }
        if cfg!(feature = "probe") {
            return Err("离线测试不访问更新源。".into());
        }
        x.phase = "checking";
        x.msg.clear();
        x.emit(app);
    }
    let reply = check().await;
    let mut x = u.lock().unwrap();
    match reply {
        Ok((source, entry)) => {
            x.settings = merge(
                x.settings.clone(),
                json!({"source":source,"checkedVersion":VERSION,"checkedAt":now(),"latest":entry["version"]}),
            );
            x.phase = if entry.is_null() {
                "current"
            } else {
                "available"
            };
            x.entry = entry;
            storage::atomic(&x.path, &x.settings)?;
        }
        Err((msg, cooldown)) => {
            x.msg = msg;
            x.phase = "error";
            x.end = now().saturating_add(cooldown);
            x.entry = Value::Null;
        }
    }
    if op == "download" && x.phase == "available" && x.entry["version"] == a["version"] {
        x.clear();
        x.control.clear();
        x.phase = "downloading";
        let path = x
            .path
            .with_file_name("ota")
            .join(format!("update-{}", storage::uid()?));
        x.stage = Some(path.clone());
        let (state, app, entry) = (u.clone(), app.clone(), x.entry.clone());
        tauri::async_runtime::spawn(async move {
            let result = transfer(&app, &state, entry, path).await;
            let mut x = state.lock().unwrap();
            if x.control == "cancel" {
                x.clear();
                x.phase = "available";
                x.msg = "已取消下载。".into();
            } else {
                match result {
                    Ok(digest) => {
                        x.digest = digest;
                        x.phase = "ready"
                    }
                    Err(e) => {
                        x.clear();
                        x.phase = "error";
                        x.msg = e
                    }
                }
            }
            x.emit(&app);
        });
    }
    Ok(x.emit(app))
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn validates_checksum() {
        let hash = "AB".repeat(32);
        assert_eq!(
            checksum(&format!("{hash}  update.zip"), "update.zip").unwrap(),
            hash.to_lowercase()
        );
        assert!(checksum(&format!("{hash}  x.zip"), "update.zip").is_err());
        assert!(checksum("ab  update.zip", "update.zip").is_err());
    }
}
