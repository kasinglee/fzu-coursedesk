//! Import only display preferences exported by the old desktop. Never import
//! arbitrary storage keys, restore sign-in sessions, or overwrite a new setting.
use course_engine::storage;
use std::path::Path;

pub fn initialize(root: &Path) -> String {
    let file = root.join("appearance-v24.json");
    if !file.metadata().is_ok_and(|s| s.len() <= 65536) {
        return String::new();
    }
    let Ok(values) = storage::read(&file) else {
        return String::new();
    };
    if !values.is_object() {
        return String::new();
    }
    format!(
        r#"(()=>{{
       if(window!==top||location.origin!=='http://tauri.localhost')return;
       const done='imported-appearance-v24';
       if(localStorage.getItem(done))return;
       const allowed=/^(theme|rail-layout|sidebar|duo-accounts|last-bid-(?:self|[0-9a-f-]{{36}}))$/;
       for(const [k,v] of Object.entries({values})){{
         if(allowed.test(k)&&typeof v==='string'&&v.length<=128&&localStorage.getItem(k)===null)
           localStorage.setItem(k,v);
       }}
       localStorage.setItem(done,'1');
    }})()"#
    )
}
