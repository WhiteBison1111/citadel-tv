use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, Write};
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use serde::Serialize;
use serde_json::{json, Value};

use crate::win32;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const BROWSER_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MpvTrackInfo {
    pub id: String,
    pub label: String,
    pub lang: Option<String>,
    pub codec: Option<String>,
    pub selected: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MpvStatusResult {
    pub active: bool,
    pub paused: bool,
    pub position_sec: f64,
    pub duration_sec: f64,
    pub buffering: bool,
    pub volume: f64,
    pub muted: bool,
    pub audio_tracks: Vec<MpvTrackInfo>,
    pub subtitle_tracks: Vec<MpvTrackInfo>,
}

struct MpvInner {
    child: Option<Child>,
    reader: Option<BufReader<File>>,
    writer: Option<File>,
    wid_hwnd: isize,
}

pub struct MpvController {
    mpv_path: PathBuf,
    pipe_name: String,
    inner: Mutex<MpvInner>,
    next_req_id: AtomicI64,
}

impl MpvController {
    pub fn new() -> Self {
        Self {
            mpv_path: Self::resolve_mpv_path(),
            pipe_name: format!(r"\\.\pipe\citadel-mpv-{}", std::process::id()),
            inner: Mutex::new(MpvInner {
                child: None,
                reader: None,
                writer: None,
                wid_hwnd: 0,
            }),
            next_req_id: AtomicI64::new(1),
        }
    }

    pub fn is_binary_available(&self) -> bool {
        self.mpv_path.exists()
    }

    fn resolve_mpv_path() -> PathBuf {
        let mut candidates: Vec<PathBuf> = Vec::new();
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = exe.parent() {
                candidates.push(dir.join("mpv").join("mpv.exe"));
                candidates.push(dir.join("mpv.exe"));
            }
        }
        if let Ok(cwd) = std::env::current_dir() {
            candidates.push(cwd.join("mpv").join("mpv.exe"));
            candidates.push(cwd.join("desktop").join("bin").join("mpv").join("mpv.exe"));
            candidates.push(cwd.join("..").join("desktop").join("bin").join("mpv").join("mpv.exe"));
        }
        for c in &candidates {
            if c.exists() {
                return c.clone();
            }
        }
        candidates.into_iter().next().unwrap_or_else(|| PathBuf::from("mpv\\mpv.exe"))
    }

    pub fn start_embedded(&self, wid_hwnd: isize) -> Result<(), String> {
        let mut guard = self.inner.lock().map_err(|e| e.to_string())?;
        guard.wid_hwnd = wid_hwnd;
        self.ensure_started_locked(&mut guard)
    }

    fn ensure_started_locked(&self, guard: &mut MpvInner) -> Result<(), String> {
        let child_alive = match guard.child.as_mut() {
            Some(c) => matches!(c.try_wait(), Ok(None)),
            None => false,
        };
        if child_alive && guard.writer.is_some() && guard.reader.is_some() {
            return Ok(());
        }

        guard.writer = None;
        guard.reader = None;

        if !self.mpv_path.exists() {
            return Err(format!("Bundled mpv.exe not found at {}", self.mpv_path.display()));
        }

        if !child_alive {
            if let Some(mut old) = guard.child.take() {
                let _ = old.kill();
                let _ = old.wait();
            }
            let mut args = vec![
                format!("--wid={}", guard.wid_hwnd),
                "--idle=yes".to_string(),
                "--keep-open=yes".to_string(),
                "--no-border".to_string(),
                "--no-osc".to_string(),
                "--osd-level=0".to_string(),
                "--input-default-bindings=no".to_string(),
                "--input-vo-keyboard=no".to_string(),
                "--input-cursor=no".to_string(),
                "--cursor-autohide=no".to_string(),
                "--hwdec=auto-safe".to_string(),
                "--vo=gpu".to_string(),
                "--gpu-api=d3d11".to_string(),
                "--gpu-context=d3d11".to_string(),
                "--d3d11-flip=yes".to_string(),
                "--tone-mapping=auto".to_string(),
                "--audio-channels=stereo".to_string(),
                "--audio-normalize-downmix=yes".to_string(),
                "--video-sync=audio".to_string(),
                "--autosync=30".to_string(),
                "--volume-max=200".to_string(),
                "--af=dynaudnorm=f=50:g=3:p=0.92:m=3.0".to_string(),
                "--cache=yes".to_string(),
                "--demuxer-max-bytes=150MiB".to_string(),
                "--demuxer-readahead-secs=30".to_string(),
                "--screenshot-format=jpg".to_string(),
                "--screenshot-jpeg-quality=85".to_string(),
                format!("--user-agent={BROWSER_UA}"),
                format!("--input-ipc-server={}", self.pipe_name),
            ];
            if let Ok(local) = std::env::var("LOCALAPPDATA") {
                let log_dir = PathBuf::from(local).join("Citadel TV");
                let _ = fs::create_dir_all(&log_dir);
                let log_path = log_dir.join("mpv.log");
                let _ = fs::write(&log_path, "");
                args.push(format!("--log-file={}", log_path.display()));
            }

            let child = Command::new(&self.mpv_path)
                .args(&args)
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map_err(|e| format!("Failed to spawn mpv.exe: {e}"))?;

            win32::attach_pid_to_kill_job(child.id());
            guard.child = Some(child);
        }

        let deadline = Instant::now() + Duration::from_secs(4);
        let mut last_err = String::new();
        while Instant::now() < deadline {
            if let Some(c) = guard.child.as_mut() {
                if let Ok(Some(status)) = c.try_wait() {
                    return Err(format!("mpv.exe exited prematurely with {status}"));
                }
            }
            match OpenOptions::new().read(true).write(true).open(&self.pipe_name) {
                Ok(pipe) => {
                    let reader_file = pipe
                        .try_clone()
                        .map_err(|e| format!("Failed to clone mpv pipe handle: {e}"))?;
                    guard.reader = Some(BufReader::new(reader_file));
                    guard.writer = Some(pipe);
                    return Ok(());
                }
                Err(e) => {
                    last_err = e.to_string();
                    thread::sleep(Duration::from_millis(75));
                }
            }
        }

        Err(format!("Timed out connecting to mpv pipe: {last_err}"))
    }

    fn send_command_locked(&self, guard: &mut MpvInner, cmd: Value) -> Result<Value, String> {
        self.ensure_started_locked(guard)?;
        let req_id = self.next_req_id.fetch_add(1, Ordering::Relaxed);
        let payload = serde_json::to_string(&json!({
            "command": cmd,
            "request_id": req_id,
        }))
        .map_err(|e| e.to_string())?;

        let write_ok = if let Some(w) = guard.writer.as_mut() {
            writeln!(w, "{payload}").and_then(|_| w.flush())
        } else {
            Err(std::io::Error::new(std::io::ErrorKind::NotConnected, "Pipe not open"))
        };
        if let Err(e) = write_ok {
            guard.writer = None;
            guard.reader = None;
            return Err(format!("MPV pipe write failed: {e}"));
        }

        let Some(r) = guard.reader.as_mut() else {
            return Err("MPV pipe reader missing".to_string());
        };

        for _ in 0..96 {
            let mut line = String::new();
            match r.read_line(&mut line) {
                Ok(0) => {
                    guard.writer = None;
                    guard.reader = None;
                    return Err("MPV pipe EOF".to_string());
                }
                Ok(_) => {
                    if let Ok(parsed) = serde_json::from_str::<Value>(&line) {
                        if parsed.get("request_id").and_then(|v| v.as_i64()) == Some(req_id) {
                            return Ok(parsed);
                        }
                    }
                }
                Err(e) => {
                    guard.writer = None;
                    guard.reader = None;
                    return Err(format!("MPV pipe read failed: {e}"));
                }
            }
        }

        Err("MPV IPC response timeout".to_string())
    }

    fn send_command(&self, cmd: Value) -> Result<Value, String> {
        let mut guard = self.inner.lock().map_err(|e| e.to_string())?;
        self.send_command_locked(&mut guard, cmd)
    }

    fn set_aspect_locked(&self, guard: &mut MpvInner, mode: &str) -> Result<(), String> {
        match mode {
            "cover" => {
                let _ = self.send_command_locked(guard, json!(["set_property", "keepaspect", true]));
                let _ = self.send_command_locked(guard, json!(["set_property", "panscan", 1.0]));
                let _ = self.send_command_locked(guard, json!(["set_property", "video-aspect-override", -1]));
            }
            "fill" => {
                let _ = self.send_command_locked(guard, json!(["set_property", "keepaspect", false]));
                let _ = self.send_command_locked(guard, json!(["set_property", "panscan", 0.0]));
                let _ = self.send_command_locked(guard, json!(["set_property", "video-aspect-override", -1]));
            }
            _ => {
                let _ = self.send_command_locked(guard, json!(["set_property", "keepaspect", true]));
                let _ = self.send_command_locked(guard, json!(["set_property", "panscan", 0.0]));
                let _ = self.send_command_locked(guard, json!(["set_property", "video-aspect-override", -1]));
            }
        }
        Ok(())
    }

    pub fn play(&self, params: &Value) -> Value {
        let url = params.get("url").and_then(|v| v.as_str()).unwrap_or("").trim();
        if url.is_empty() {
            return json!({ "ok": false, "error": "Missing stream URL" });
        }

        let Ok(mut guard) = self.inner.lock() else {
            return json!({ "ok": false, "error": "MPV lock poisoned" });
        };

        if let Err(e) = self.ensure_started_locked(&mut guard) {
            return json!({ "ok": false, "error": e });
        }

        if let Some(lang) = params.get("audioLang").and_then(|v| v.as_str()) {
            let clean = lang.trim();
            if !clean.is_empty() {
                let _ = self.send_command_locked(&mut guard, json!(["set_property", "alang", clean]));
            }
        }

        if let Some(vol) = params.get("volume").and_then(|v| v.as_f64()) {
            let mpv_vol = (vol * 100.0).clamp(0.0, 100.0);
            let _ = self.send_command_locked(&mut guard, json!(["set_property", "volume", mpv_vol]));
        }
        if let Some(muted) = params.get("muted").and_then(|v| v.as_bool()) {
            let _ = self.send_command_locked(&mut guard, json!(["set_property", "mute", muted]));
        }
        if let Some(speed) = params.get("speed").and_then(|v| v.as_f64()) {
            let clamped = speed.clamp(0.25, 4.0);
            let _ = self.send_command_locked(&mut guard, json!(["set_property", "speed", clamped]));
        }
        if let Some(aspect) = params.get("aspectMode").and_then(|v| v.as_str()) {
            let _ = self.set_aspect_locked(&mut guard, aspect);
        }

        let start_val = match params.get("startSec").and_then(|v| v.as_f64()) {
            Some(s) if s > 2.0 => format!("{s:.2}"),
            _ => "none".to_string(),
        };
        let _ = self.send_command_locked(&mut guard, json!(["set_property", "start", start_val]));

        if let Some(title) = params.get("title").and_then(|v| v.as_str()) {
            let clean = title.trim();
            if !clean.is_empty() {
                let _ = self.send_command_locked(&mut guard, json!(["set_property", "force-media-title", clean]));
            }
        }

        let _ = self.send_command_locked(&mut guard, json!(["set_property", "pause", false]));
        match self.send_command_locked(&mut guard, json!(["loadfile", url, "replace"])) {
            Ok(res) => {
                if let Some(err) = res.get("error").and_then(|v| v.as_str()) {
                    if err != "success" {
                        return json!({ "ok": false, "error": err });
                    }
                }
                json!({ "ok": true })
            }
            Err(e) => json!({ "ok": false, "error": e }),
        }
    }

    pub fn pause(&self) -> Value {
        match self.send_command(json!(["set_property", "pause", true])) {
            Ok(_) => json!({ "ok": true }),
            Err(e) => json!({ "ok": false, "error": e }),
        }
    }

    pub fn resume(&self) -> Value {
        match self.send_command(json!(["set_property", "pause", false])) {
            Ok(_) => json!({ "ok": true }),
            Err(e) => json!({ "ok": false, "error": e }),
        }
    }

    pub fn seek(&self, sec: f64) -> Value {
        let clamped = sec.max(0.0);
        match self.send_command(json!(["seek", clamped, "absolute"])) {
            Ok(_) => json!({ "ok": true }),
            Err(e) => json!({ "ok": false, "error": e }),
        }
    }

    pub fn set_volume(&self, vol01: f64) -> Value {
        let mpv_vol = (vol01 * 100.0).clamp(0.0, 100.0);
        match self.send_command(json!(["set_property", "volume", mpv_vol])) {
            Ok(_) => json!({ "ok": true }),
            Err(e) => json!({ "ok": false, "error": e }),
        }
    }

    pub fn set_muted(&self, muted: bool) -> Value {
        match self.send_command(json!(["set_property", "mute", muted])) {
            Ok(_) => json!({ "ok": true }),
            Err(e) => json!({ "ok": false, "error": e }),
        }
    }

    pub fn set_speed(&self, rate: f64) -> Value {
        let clamped = rate.clamp(0.25, 4.0);
        match self.send_command(json!(["set_property", "speed", clamped])) {
            Ok(_) => json!({ "ok": true }),
            Err(e) => json!({ "ok": false, "error": e }),
        }
    }

    pub fn set_aspect_mode(&self, mode: &str) -> Value {
        let Ok(mut guard) = self.inner.lock() else {
            return json!({ "ok": false, "error": "MPV lock poisoned" });
        };
        let _ = self.set_aspect_locked(&mut guard, mode);
        json!({ "ok": true })
    }

    pub fn set_audio_track(&self, id: &str) -> Value {
        let val = if let Ok(num) = id.trim().parse::<i64>() {
            json!(num)
        } else if id.trim().is_empty() {
            json!("auto")
        } else {
            json!(id.trim())
        };
        match self.send_command(json!(["set_property", "aid", val])) {
            Ok(_) => json!({ "ok": true }),
            Err(e) => json!({ "ok": false, "error": e }),
        }
    }

    pub fn set_subtitle_track(&self, id: &str) -> Value {
        let clean = id.trim();
        let val = if clean.is_empty() || clean.eq_ignore_ascii_case("off") || clean.eq_ignore_ascii_case("no") || clean == "-1" {
            json!("no")
        } else if let Ok(num) = clean.parse::<i64>() {
            json!(num)
        } else {
            json!(clean)
        };
        match self.send_command(json!(["set_property", "sid", val])) {
            Ok(_) => json!({ "ok": true }),
            Err(e) => json!({ "ok": false, "error": e }),
        }
    }

    pub fn add_external_subtitle(&self, url: &str) -> Value {
        let clean = url.trim();
        if clean.is_empty() {
            return json!({ "ok": false, "error": "Missing subtitle URL" });
        }
        match self.send_command(json!(["sub-add", clean, "select"])) {
            Ok(_) => json!({ "ok": true }),
            Err(e) => json!({ "ok": false, "error": e }),
        }
    }

    pub fn set_subtitle_delay(&self, sec: f64) -> Value {
        match self.send_command(json!(["set_property", "sub-delay", sec])) {
            Ok(_) => json!({ "ok": true }),
            Err(e) => json!({ "ok": false, "error": e }),
        }
    }

    pub fn get_status(&self) -> MpvStatusResult {
        let mut status = MpvStatusResult {
            active: false,
            paused: false,
            position_sec: 0.0,
            duration_sec: 0.0,
            buffering: false,
            volume: 1.0,
            muted: false,
            audio_tracks: Vec::new(),
            subtitle_tracks: Vec::new(),
        };

        let Ok(mut guard) = self.inner.lock() else {
            return status;
        };
        let child_alive = match guard.child.as_mut() {
            Some(c) => matches!(c.try_wait(), Ok(None)),
            None => false,
        };
        if !child_alive || guard.writer.is_none() || guard.reader.is_none() {
            return status;
        }

        let get_prop = |g: &mut MpvInner, name: &str| -> Option<Value> {
            self.send_command_locked(g, json!(["get_property", name]))
                .ok()
                .and_then(|v| v.get("data").cloned())
        };

        let idle = get_prop(&mut guard, "idle-active")
            .and_then(|v| v.as_bool())
            .unwrap_or(true);
        status.active = !idle;
        status.paused = get_prop(&mut guard, "pause")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        status.position_sec = get_prop(&mut guard, "time-pos")
            .and_then(|v| v.as_f64())
            .filter(|v| v.is_finite() && *v >= 0.0)
            .unwrap_or(0.0);
        status.duration_sec = get_prop(&mut guard, "duration")
            .and_then(|v| v.as_f64())
            .filter(|v| v.is_finite() && *v >= 0.0)
            .unwrap_or(0.0);
        status.buffering = get_prop(&mut guard, "paused-for-cache")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        status.volume = get_prop(&mut guard, "volume")
            .and_then(|v| v.as_f64())
            .map(|v| (v / 100.0).clamp(0.0, 1.0))
            .unwrap_or(1.0);
        status.muted = get_prop(&mut guard, "mute")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);

        if let Some(Value::Array(items)) = get_prop(&mut guard, "track-list") {
            for item in items {
                let ttype = item.get("type").and_then(|v| v.as_str()).unwrap_or("");
                if ttype != "audio" && ttype != "sub" {
                    continue;
                }
                let id_num = item.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
                if id_num <= 0 {
                    continue;
                }
                let lang = item.get("lang").and_then(|v| v.as_str()).map(|s| s.to_string());
                let title = item.get("title").and_then(|v| v.as_str()).map(|s| s.to_string());
                let codec = item.get("codec").and_then(|v| v.as_str()).map(|s| s.to_string());
                let selected = item.get("selected").and_then(|v| v.as_bool()).unwrap_or(false);

                let mut parts: Vec<String> = Vec::new();
                if let Some(ref t) = title {
                    if !t.trim().is_empty() {
                        parts.push(t.trim().to_string());
                    }
                }
                if parts.is_empty() {
                    if let Some(ref l) = lang {
                        if !l.trim().is_empty() {
                            parts.push(l.trim().to_uppercase());
                        }
                    }
                }
                if parts.is_empty() {
                    parts.push(format!("Track {id_num}"));
                }
                if let Some(ref c) = codec {
                    if !c.trim().is_empty() {
                        parts.push(c.trim().to_uppercase());
                    }
                }

                let track = MpvTrackInfo {
                    id: id_num.to_string(),
                    label: parts.join(" · "),
                    lang,
                    codec,
                    selected,
                };
                if ttype == "audio" {
                    status.audio_tracks.push(track);
                } else {
                    status.subtitle_tracks.push(track);
                }
            }
        }

        status
    }

    pub fn capture_frame(&self) -> Value {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let temp_path = std::env::temp_dir().join(format!("citadel-mpv-frame-{nanos}.jpg"));
        let path_str = temp_path.to_string_lossy().to_string();

        let cmd_res = self.send_command(json!(["screenshot-to-file", path_str, "video"]));
        if let Err(e) = cmd_res {
            let _ = fs::remove_file(&temp_path);
            return json!({ "ok": false, "error": e });
        }
        if let Ok(val) = cmd_res {
            if let Some(err) = val.get("error").and_then(|v| v.as_str()) {
                if err != "success" {
                    let _ = fs::remove_file(&temp_path);
                    return json!({ "ok": false, "error": err });
                }
            }
        }

        let deadline = Instant::now() + Duration::from_millis(2500);
        let mut out = json!({ "ok": false, "error": "Timed out waiting for MPV frame screenshot" });
        while Instant::now() < deadline {
            if let Ok(meta) = fs::metadata(&temp_path) {
                if meta.len() > 0 {
                    if let Ok(bytes) = fs::read(&temp_path) {
                        out = json!({
                            "ok": true,
                            "base64": format!("data:image/jpeg;base64,{}", BASE64.encode(bytes)),
                        });
                        break;
                    }
                }
            }
            thread::sleep(Duration::from_millis(50));
        }
        let _ = fs::remove_file(&temp_path);
        out
    }

    pub fn stop(&self) -> Value {
        if let Ok(mut guard) = self.inner.lock() {
            let alive = match guard.child.as_mut() {
                Some(c) => matches!(c.try_wait(), Ok(None)),
                None => false,
            };
            if alive && guard.writer.is_some() {
                let _ = self.send_command_locked(&mut guard, json!(["stop"]));
            }
        }
        json!({ "ok": true })
    }

    pub fn shutdown(&self) {
        if let Ok(mut guard) = self.inner.lock() {
            if let Some(w) = guard.writer.as_mut() {
                let _ = writeln!(w, r#"{{"command":["quit"],"request_id":999999}}"#);
                let _ = w.flush();
            }
            guard.writer = None;
            guard.reader = None;
            if let Some(mut child) = guard.child.take() {
                for _ in 0..8 {
                    if matches!(child.try_wait(), Ok(Some(_))) {
                        return;
                    }
                    thread::sleep(Duration::from_millis(45));
                }
                let _ = child.kill();
                let _ = child.wait();
            }
        }
    }
}
