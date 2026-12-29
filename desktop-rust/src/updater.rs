use std::fs::{self, File};
use std::io::Read;
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::Command;

use serde_json::{json, Value};
use url::Url;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const MIN_EXE_BYTES: u64 = 500_000;

pub fn current_version() -> &'static str {
    env!("CARGO_PKG_VERSION")
}

pub fn current_build_number() -> u32 {
    option_env!("CITADEL_BUILD_NUMBER")
        .and_then(|s| s.trim().parse::<u32>().ok())
        .unwrap_or(0)
}

pub fn get_info() -> Value {
    let exe_path = std::env::current_exe()
        .ok()
        .map(|p| p.to_string_lossy().to_string());
    json!({
        "version": current_version(),
        "buildNumber": current_build_number(),
        "platform": "win32",
        "exePath": exe_path,
        "canSelfUpdate": true,
    })
}

const DEFAULT_UPDATE_REPO: &str = "WhiteBison1111/citadel-tv";

fn configured_update_repo() -> &'static str {
    option_env!("GITHUB_UPDATE_REPO")
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_UPDATE_REPO)
}

pub fn is_allowed_update_url(raw_url: &str) -> bool {
    let Ok(parsed) = Url::parse(raw_url.trim()) else {
        return false;
    };
    if parsed.scheme() != "https" {
        return false;
    }
    let Some(host) = parsed.host_str() else {
        return false;
    };
    let lower = host.to_ascii_lowercase();
    if lower == "github.com" {
        let expected_prefix = format!("/{}/releases/", configured_update_repo().to_ascii_lowercase());
        return parsed.path().to_ascii_lowercase().starts_with(&expected_prefix);
    }
    lower == "objects.githubusercontent.com"
        || lower == "release-assets.githubusercontent.com"
}

fn ps_single_quote(s: &str) -> String {
    format!("'{}'", s.replace('\'', "''"))
}

fn compute_sha256_powershell(path: &PathBuf) -> Result<String, String> {
    let path_str = path.to_string_lossy().to_string();
    let cmd = format!(
        "(Get-FileHash -Algorithm SHA256 -LiteralPath {}).Hash",
        ps_single_quote(&path_str)
    );
    let output = Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-WindowStyle", "Hidden", "-Command", &cmd])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("Failed to invoke SHA-256 verifier: {e}"))?;
    if !output.status.success() {
        return Err("SHA-256 checksum calculation failed".to_string());
    }
    let hash = String::from_utf8_lossy(&output.stdout).trim().to_ascii_lowercase();
    if hash.len() != 64 {
        return Err("Unexpected SHA-256 hash output".to_string());
    }
    Ok(hash)
}

pub fn install_update<F>(params: &Value, emit_event: F) -> Result<(), String>
where
    F: Fn(Value),
{
    let raw_url = params
        .get("url")
        .and_then(|v| v.as_str())
        .map(str::trim)
        .unwrap_or("");
    if !is_allowed_update_url(raw_url) {
        return Err("Update URL must be an https:// GitHub Releases URL".to_string());
    }

    let expected_sha = params
        .get("sha256")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit()))
        .ok_or_else(|| "Update metadata is missing a valid 64-character SHA-256 checksum".to_string())?;

    let temp_dir = std::env::temp_dir().join("citadel-tv-update");
    fs::create_dir_all(&temp_dir)
        .map_err(|e| format!("Could not create temp update folder: {e}"))?;

    let nonce = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id();
    let new_exe = temp_dir.join(format!("Citadel-TV-update-{pid}-{nonce}.exe"));
    let _ = fs::remove_file(&new_exe);

    emit_event(json!({
        "stage": "downloading",
        "percent": 15,
        "message": "Downloading Windows update...",
    }));

    let curl_path = if PathBuf::from(r"C:\Windows\System32\curl.exe").exists() {
        r"C:\Windows\System32\curl.exe"
    } else {
        "curl.exe"
    };

    let status = Command::new(curl_path)
        .args([
            "-fsSL",
            "--retry",
            "2",
            "--max-time",
            "180",
            "-o",
            &new_exe.to_string_lossy(),
            raw_url,
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .status()
        .map_err(|e| format!("Failed to start curl downloader: {e}"))?;

    if !status.success() {
        let _ = fs::remove_file(&new_exe);
        return Err("Download failed — check your internet connection and try again".to_string());
    }

    emit_event(json!({
        "stage": "verifying",
        "percent": 75,
        "message": "Verifying downloaded executable...",
    }));

    let meta = fs::metadata(&new_exe)
        .map_err(|e| format!("Downloaded file missing: {e}"))?;
    if meta.len() < MIN_EXE_BYTES {
        let _ = fs::remove_file(&new_exe);
        return Err(format!("Downloaded executable is too small ({} bytes)", meta.len()));
    }

    let mut magic = [0u8; 2];
    {
        let mut f = File::open(&new_exe).map_err(|e| format!("Could not open downloaded file: {e}"))?;
        f.read_exact(&mut magic)
            .map_err(|_| "Downloaded file is unreadable".to_string())?;
    }
    if &magic != b"MZ" {
        let _ = fs::remove_file(&new_exe);
        return Err("Downloaded file is not a valid Windows executable".to_string());
    }

    let actual = compute_sha256_powershell(&new_exe)?;
    if actual != expected_sha {
        let _ = fs::remove_file(&new_exe);
        return Err("SHA-256 checksum mismatch for downloaded update".to_string());
    }

    let current_exe = std::env::current_exe()
        .map_err(|e| format!("Could not determine current EXE path: {e}"))?;
    let target_dir = current_exe
        .parent()
        .map(PathBuf::from)
        .ok_or_else(|| "Could not determine application directory".to_string())?;

    // Only swap the executable itself; never touch citadel-app-url.txt, mpv/, ffmpeg/, or WebView2Loader.dll.
    let script_path = temp_dir.join(format!("apply-update-{pid}-{nonce}.ps1"));
    let script_content = format!(
        r#"$ErrorActionPreference = 'Stop'
$oldPid = {pid}
$newExe = {new_exe}
$targetExe = {target_exe}
$targetDir = {target_dir}

$deadline = (Get-Date).AddSeconds(15)
while ((Get-Date) -lt $deadline) {{
  $proc = Get-Process -Id $oldPid -ErrorAction SilentlyContinue
  if (-not $proc) {{ break }}
  Start-Sleep -Milliseconds 250
}}

$copied = $false
for ($i = 0; $i -lt 10; $i++) {{
  try {{
    Copy-Item -LiteralPath $newExe -Destination $targetExe -Force
    $copied = $true
    break
  }} catch {{
    Start-Sleep -Milliseconds 400
  }}
}}

if ($copied) {{
  Start-Process -FilePath $targetExe -WorkingDirectory $targetDir
}}

Remove-Item -LiteralPath $newExe -Force -ErrorAction SilentlyContinue
Remove-Item -LiteralPath $MyInvocation.MyCommand.Path -Force -ErrorAction SilentlyContinue
"#,
        pid = pid,
        new_exe = ps_single_quote(&new_exe.to_string_lossy()),
        target_exe = ps_single_quote(&current_exe.to_string_lossy()),
        target_dir = ps_single_quote(&target_dir.to_string_lossy()),
    );

    fs::write(&script_path, script_content)
        .map_err(|e| format!("Could not write updater script: {e}"))?;

    Command::new("powershell.exe")
        .args([
            "-NoProfile",
            "-ExecutionPolicy",
            "Bypass",
            "-WindowStyle",
            "Hidden",
            "-File",
            &script_path.to_string_lossy(),
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .map_err(|e| format!("Failed to launch updater helper: {e}"))?;

    emit_event(json!({
        "stage": "restarting",
        "percent": 100,
        "message": "Applying update and restarting Citadel TV...",
    }));

    Ok(())
}
