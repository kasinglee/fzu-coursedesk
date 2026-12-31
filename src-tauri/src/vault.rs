//! Only the per-account desktop login adapter uses this module. Neither the
//! main webview nor the MCP command set has a password retrieval operation.
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};
use windows::{
    Win32::{
        Foundation::{HLOCAL, LocalFree},
        Security::Cryptography::*,
    },
    core::PCWSTR,
};
const PREFIX: &str = "desk-dpapi:";
fn transform(mut bytes: Vec<u8>, seal: bool) -> Option<Vec<u8>> {
    if bytes.is_empty() || bytes.len() > 16384 {
        return None;
    }
    let input = CRYPT_INTEGER_BLOB {
        cbData: bytes.len() as u32,
        pbData: bytes.as_mut_ptr(),
    };
    let mut output = CRYPT_INTEGER_BLOB::default();
    // Windows allocates the output blob. Copy it and release with LocalFree.
    unsafe {
        let res = if seal {
            CryptProtectData(
                &input,
                PCWSTR::null(),
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &input,
                None,
                None,
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        bytes.fill(0);
        res.ok()?;
        if output.pbData.is_null() {
            return None;
        }
        let slice = std::slice::from_raw_parts_mut(output.pbData, output.cbData as usize);
        let result = slice.to_vec();
        slice.fill(0);
        let _ = LocalFree(Some(HLOCAL(output.pbData.cast())));
        Some(result)
    }
}
pub fn seal(id: &str, number: &str, password: &str) -> Option<String> {
    if password.is_empty() || password.len() > 4096 {
        return None;
    }
    let plain = serde_json::to_vec(&json!({"id":id,"number":number,"password":password})).ok()?;
    Some(format!(
        "{PREFIX}{}",
        STANDARD.encode(transform(plain, true)?)
    ))
}
pub fn restore(id: &str, number: &str, sealed: &str) -> Option<String> {
    if number.is_empty() {
        return None;
    }
    let encoded = sealed.strip_prefix(PREFIX)?;
    let mut bytes = transform(STANDARD.decode(encoded).ok()?, false)?;
    let res = serde_json::from_slice::<Value>(&bytes);
    bytes.fill(0);
    let mut v = res.ok()?;
    if v["id"] == id
        && v["number"] == number
        && let Value::String(p) = v["password"].take()
    {
        Some(p)
    } else {
        None
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn bound_to_both_fields() {
        let s = seal("self", "000000001", "offline test").unwrap();
        assert!(!s.contains("offline test"));
        assert_eq!(
            restore("self", "000000001", &s).as_deref(),
            Some("offline test")
        );
        assert_eq!(restore("self", "000000002", &s), None);
        assert_eq!(restore("other", "000000001", &s), None);
        assert_eq!(restore("self", "000000001", "foreign-format"), None);
    }
}
