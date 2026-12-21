use std::env;
use std::fs;
use std::path::PathBuf;

fn main() {
    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        let mut res = winres::WindowsResource::new();
        res.set_icon("../desktop-shell/citadel.ico");
        res.set("ProductName", "Citadel TV");
        res.set("FileDescription", "Citadel TV (Embedded MPV)");
        if let Err(e) = res.compile() {
            println!("cargo:warning=winres compile warning: {e}");
        }

        if let Ok(out_dir) = env::var("OUT_DIR") {
            // OUT_DIR is target/<triple>/<profile>/build/<pkg>/out -> go up 3 levels to profile dir
            let out_path = PathBuf::from(out_dir);
            if let Some(profile_dir) = out_path.ancestors().nth(3) {
                let dll_primary = PathBuf::from("publish/WebView2Loader.dll");
                let dll_fallback = PathBuf::from("../desktop-shell/publish/WebView2Loader.dll");
                let dll_src = if dll_primary.exists() { dll_primary } else { dll_fallback };
                if dll_src.exists() {
                    let _ = fs::copy(&dll_src, profile_dir.join("WebView2Loader.dll"));
                }
            }
        }
    }
    println!("cargo:rerun-if-changed=../desktop-shell/citadel.ico");
}
