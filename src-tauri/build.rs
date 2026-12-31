fn main() {
    // windres does not read icon filenames outside the active Windows ANSI codepage.
    let icon = std::path::PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("desk.ico");
    println!("cargo:rerun-if-changed=../ui/app.ico");
    std::fs::copy("../ui/app.ico", &icon).unwrap();
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .windows_attributes(tauri_build::WindowsAttributes::new().window_icon_path(icon)),
    )
    .unwrap();
}
