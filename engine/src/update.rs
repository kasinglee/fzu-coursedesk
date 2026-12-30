//! Release policy shared with the Windows packager. The host handles
//! the HTTPS transport, progress events and the native installer process.
use crate::domain::*;
use serde_json::{Value, json};
const BASE: &str = "https://github.com/kasinglee/fzu-coursedesk/";
const MAX: u64 = 256 * 1024 * 1024;
fn version(v: &str) -> Option<[u64; 3]> {
    let mut out = [0u64; 3];
    let mut nums = v.split('.');
    for n in &mut out {
        let part = nums.next()?;
        if part.is_empty() || !part.bytes().all(|c| c.is_ascii_digit()) {
            return None;
        }
        *n = part.parse().ok()?;
    }
    if nums.next().is_some() {
        None
    } else {
        Some(out)
    }
}
fn newer(v: &str, old: &str) -> bool {
    matches!((version(v),version(old)),(Some(a),Some(b)) if a>b)
}
fn filename(v: &str) -> String {
    format!("FZU-CourseDesk-{v}-windows-x64.zip")
}
fn platform(target: &Value) -> bool {
    target.get("platform").is_none_or(|v| v == "win32")
        && target.get("arch").is_none_or(|v| v == "x64")
}
fn validate(ver: &str, size: &Value, digest: Option<&Value>) -> Result {
    let error = if digest.is_some() {
        "版本文件内容不完整"
    } else {
        "更新文件信息无效"
    };
    if !size.as_u64().is_some_and(|n| n > 0 && n <= MAX) {
        return Err(error.into());
    }
    let file = filename(ver);
    let url = format!("{BASE}releases/download/v{ver}/{file}");
    let mut out = json!({"version":ver,"filename":file,"size":size,"url":url,"checksumURL":format!("{url}.sha256"),"releaseURL":format!("{BASE}releases/tag/v{ver}")});
    if let Some(sha) = digest {
        let s = text(sha);
        if s.len() != 64 || !s.bytes().all(|c| c.is_ascii_hexdigit()) {
            return Err(error.into());
        }
        out["sha256"] = json!(s.to_ascii_lowercase());
    }
    Ok(out)
}
pub fn policy(a: &Value) -> Result {
    let doc = &a["doc"];
    let current = text(&a["current"]);
    let target = &a["target"];
    let v = text(&a["version"]);
    match text(&a["action"]) {
        "newer" => return Ok(json!(newer(v, current))),
        "filename" => {
            return Ok(if platform(target) && version(v).is_some() {
                json!(filename(v))
            } else {
                Value::Null
            });
        }
        "manifest" | "release-file" => {
            let v = text(&doc["version"]);
            let schema = number(&doc["schemaVersion"]);
            if !matches!(schema, 1 | 2) || version(v).is_none() || doc["tag"] != format!("v{v}") {
                return Err("版本文件格式无效".into());
            }
            if (schema == 1 && doc["filename"] != filename(v))
                || (schema == 2 && !doc["assets"].is_object())
            {
                return Err("版本文件内容不完整".into());
            }
            if !platform(target) {
                return Ok(Value::Null);
            }
            let entry = if schema == 1 {
                doc
            } else {
                &doc["assets"]["win32-x64"]
            };
            if entry.is_null() {
                return if a["action"] == "manifest" {
                    Ok(Value::Null)
                } else {
                    Err("没有适用于 Windows x64 的版本".into())
                };
            }
            if entry["filename"] != filename(v) {
                return Err("版本文件内容不完整".into());
            }
            let result = validate(v, &entry["size"], Some(&entry["sha256"]))?;
            Ok(if a["action"] == "manifest" || newer(v, current) {
                result
            } else {
                Value::Null
            })
        }
        "github-api" | "release" => {
            let v = text(&doc["tag_name"]).strip_prefix('v').unwrap_or("");
            if yes(&doc["draft"]) || yes(&doc["prerelease"]) || version(v).is_none() {
                return if a["action"] == "release" {
                    Ok(Value::Null)
                } else {
                    Err("发布信息无效".into())
                };
            }
            if !newer(v, current) || !platform(target) {
                return Ok(Value::Null);
            }
            let asset = |name: &str| {
                list(&doc["assets"])
                    .iter()
                    .find(|x| x["name"] == name)
                    .ok_or("更新文件信息无效")
            };
            let f = filename(v);
            let file = asset(&f)?;
            let check = asset(&format!("{f}.sha256"))?;
            let expected = validate(v, &file["size"], None)?;
            if file["browser_download_url"] != expected["url"]
                || check["browser_download_url"] != expected["checksumURL"]
            {
                return Err("更新文件信息无效".into());
            }
            Ok(expected)
        }
        _ => Err("不支持的版本命令".into()),
    }
}
