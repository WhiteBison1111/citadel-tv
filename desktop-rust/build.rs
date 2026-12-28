use std::env;
use std::fs;
use std::path::PathBuf;
use std::process::Command;

fn compile_gnu_resources(icon_path: &std::path::Path, out_dir: &std::path::Path) -> bool {
    let abs_icon = fs::canonicalize(icon_path).unwrap_or_else(|_| icon_path.to_path_buf());
    // Strip Windows extended-length prefix (\\?\) which windres cannot parse
    let icon_str = abs_icon
        .to_string_lossy()
        .trim_start_matches(r"\\?\")
        .replace('\\', "/");

    let rc_path = out_dir.join("citadel_icon.rc");
    let obj_path = out_dir.join("citadel_icon.o");
    let rc_content = format!(
        "1 ICON \"{}\"\n\
1 VERSIONINFO\n\
FILEVERSION 2,0,0,0\n\
PRODUCTVERSION 2,0,0,0\n\
BEGIN\n\
  BLOCK \"StringFileInfo\"\n\
  BEGIN\n\
    BLOCK \"040904B0\"\n\
    BEGIN\n\
      VALUE \"FileDescription\", \"Citadel TV (Embedded MPV)\"\n\
      VALUE \"ProductName\", \"Citadel TV\"\n\
    END\n\
  END\n\
  BLOCK \"VarFileInfo\"\n\
  BEGIN\n\
    VALUE \"Translation\", 0x0409, 1200\n\
  END\n\
END\n",
        icon_str
    );

    if let Err(e) = fs::write(&rc_path, rc_content) {
        println!("cargo:warning=failed to write rc file: {e}");
        return false;
    }

    for tool in ["windres", "x86_64-w64-mingw32-windres"] {
        let status = Command::new(tool)
            .args([
                "-i",
                &rc_path.to_string_lossy(),
                "-o",
                &obj_path.to_string_lossy(),
                "-O",
                "coff",
            ])
            .status();
        match status {
            Ok(s) if s.success() && obj_path.exists() => {
                // Direct link-arg ensures GNU ld keeps the .rsrc icon section even with LTO + strip
                println!("cargo:rustc-link-arg={}", obj_path.display());
                return true;
            }
            Ok(s) => {
                println!("cargo:warning={tool} exited with status {s}");
            }
            Err(_) => continue,
        }
    }

    println!("cargo:warning=windres not found; falling back to winres");
    false
}

fn main() {
    let icon_rel = PathBuf::from("citadel.ico");

    if env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("windows") {
        if !icon_rel.exists() {
            panic!("Missing required Windows desktop icon at {}", icon_rel.display());
        }
        let target_env = env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
        if let Ok(out_dir) = env::var("OUT_DIR") {
            let out_path = PathBuf::from(&out_dir);
            let linked_gnu = target_env == "gnu" && compile_gnu_resources(&icon_rel, &out_path);

            if !linked_gnu {
                let mut res = winres::WindowsResource::new();
                res.set_icon("citadel.ico");
                res.set("ProductName", "Citadel TV");
                res.set("FileDescription", "Citadel TV (Embedded MPV)");
                if let Err(e) = res.compile() {
                    panic!("Failed to compile Windows icon resource: {e}");
                }
            }

            // OUT_DIR is target/<triple>/<profile>/build/<pkg>/out -> go up 3 levels to profile dir
            if let Some(profile_dir) = out_path.ancestors().nth(3) {
                let dll_primary = PathBuf::from("publish/WebView2Loader.dll");
                let dll_fallback = PathBuf::from("../desktop-shell/publish/WebView2Loader.dll");
                let dll_src = if dll_primary.exists() {
                    dll_primary
                } else {
                    dll_fallback
                };
                if dll_src.exists() {
                    let _ = fs::copy(&dll_src, profile_dir.join("WebView2Loader.dll"));
                }
            }
        }
    }
    println!("cargo:rerun-if-changed=citadel.ico");
    println!("cargo:rerun-if-changed=../apps/web/public/icons/icon-192.png");
}
