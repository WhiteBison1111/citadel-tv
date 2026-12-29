#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod mpv;
mod thumb;
mod updater;
mod win32;

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::Arc;
use std::thread;

use serde_json::{json, Value};
use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tao::platform::windows::{WindowBuilderExtWindows, WindowExtWindows};
use tao::window::{Fullscreen, Icon, WindowBuilder};
use url::Url;
use wry::{WebContext, WebViewBuilder};

use mpv::MpvController;

fn url_origin(raw: &str) -> Option<String> {
    let parsed = Url::parse(raw.trim()).ok()?;
    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return None;
    }
    let host = parsed.host_str()?.to_ascii_lowercase();
    match parsed.port() {
        Some(p) => Some(format!("{scheme}://{host}:{p}")),
        None => Some(format!("{scheme}://{host}")),
    }
}

const ICON_PNG: &[u8] = include_bytes!("../../apps/web/public/icons/icon-192.png");

#[derive(Debug)]
enum UserEvent {
    RpcReply(String),
    UpdateEvent(String),
    QuitForUpdate,
    ToggleFullscreen { id: i64 },
    GetFullscreen { id: i64 },
}

fn log_error(msg: &str) {
    if let Ok(local) = std::env::var("LOCALAPPDATA") {
        let dir = PathBuf::from(local).join("Citadel TV");
        let _ = fs::create_dir_all(&dir);
        let path = dir.join("rust-shell.log");
        if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(path) {
            let _ = writeln!(f, "{msg}");
        }
    }
}

fn load_app_icon() -> Option<Icon> {
    let img = image::load_from_memory(ICON_PNG).ok()?.into_rgba8();
    let (w, h) = img.dimensions();
    Icon::from_rgba(img.into_raw(), w, h).ok()
}

fn build_bridge_script(thumb_url: &str, mpv_available: bool) -> String {
    let thumb_lit = serde_json::to_string(thumb_url).unwrap_or_else(|_| "\"\"".to_string());
    let mpv_lit = if mpv_available { "true" } else { "false" };
    let version_lit = serde_json::to_string(updater::current_version()).unwrap_or_else(|_| "\"2.1.0\"".to_string());
    let build_num = updater::current_build_number();

    format!(
        r#"(() => {{
  if (window.__CITADEL_DESKTOP__ && window.__CITADEL_DESKTOP__.embeddedMpv) return;
  const pending = new Map();
  let seq = 1;

  window.__CITADEL_RPC_REPLY__ = (msg) => {{
    if (!msg || typeof msg.id !== 'number') return;
    const entry = pending.get(msg.id);
    if (!entry) return;
    pending.delete(msg.id);
    if (msg.error) {{
      entry.reject(new Error(String(msg.error)));
    }} else {{
      entry.resolve(msg.result);
    }}
  }};

  function rpc(method, params) {{
    return new Promise((resolve, reject) => {{
      if (!window.ipc || typeof window.ipc.postMessage !== 'function') {{
        reject(new Error('Rust IPC bridge unavailable'));
        return;
      }}
      const id = seq++;
      pending.set(id, {{ resolve, reject }});
      window.ipc.postMessage(JSON.stringify({{ id, method, params: params || {{}} }}));
      const timeoutMs = method === 'updater.install' ? 180000 : 8000;
      setTimeout(() => {{
        if (pending.has(id)) {{
          pending.delete(id);
          resolve({{ ok: false, error: 'RPC timeout' }});
        }}
      }}, timeoutMs);
    }});
  }}

  window.__CITADEL_DESKTOP__ = {{
    platform: 'win32',
    version: {version_lit},
    buildNumber: {build_num},
    embeddedMpv: true,
    transmuxUrl: {thumb_lit},
    window: {{
      toggleFullscreen: () => rpc('window.toggleFullscreen'),
      isFullscreen: () => rpc('window.isFullscreen'),
    }},
    updater: {{
      getInfo: () => rpc('updater.getInfo'),
      install: (opts) => rpc('updater.install', opts),
    }},
    mpv: {{
      available: {mpv_lit},
      embedded: true,
      play: (opts) => rpc('mpv.play', opts),
      pause: () => rpc('mpv.pause'),
      resume: () => rpc('mpv.resume'),
      seek: (sec) => rpc('mpv.seek', {{ sec }}),
      setVolume: (volume) => rpc('mpv.setVolume', {{ volume }}),
      setMuted: (muted) => rpc('mpv.setMuted', {{ muted }}),
      setSpeed: (speed) => rpc('mpv.setSpeed', {{ speed }}),
      setAspectMode: (mode) => rpc('mpv.setAspectMode', {{ mode }}),
      setAudioTrack: (id) => rpc('mpv.setAudioTrack', {{ id }}),
      setSubtitleTrack: (id) => rpc('mpv.setSubtitleTrack', {{ id }}),
      addExternalSubtitle: (url) => rpc('mpv.addExternalSubtitle', {{ url }}),
      setSubtitleDelay: (sec) => rpc('mpv.setSubtitleDelay', {{ sec }}),
      getStatus: () => rpc('mpv.getStatus'),
      captureFrame: () => rpc('mpv.captureFrame'),
      stop: () => rpc('mpv.stop'),
    }},
  }};
}})();"#
    )
}

fn dispatch_mpv_rpc(mpv: &MpvController, method: &str, p: &Value) -> Value {
    match method {
        "mpv.play" => mpv.play(p),
        "mpv.pause" => mpv.pause(),
        "mpv.resume" => mpv.resume(),
        "mpv.seek" => mpv.seek(p.get("sec").and_then(|v| v.as_f64()).unwrap_or(0.0)),
        "mpv.setVolume" => mpv.set_volume(p.get("volume").and_then(|v| v.as_f64()).unwrap_or(1.0)),
        "mpv.setMuted" => mpv.set_muted(p.get("muted").and_then(|v| v.as_bool()).unwrap_or(false)),
        "mpv.setSpeed" => mpv.set_speed(p.get("speed").and_then(|v| v.as_f64()).unwrap_or(1.0)),
        "mpv.setAspectMode" => {
            mpv.set_aspect_mode(p.get("mode").and_then(|v| v.as_str()).unwrap_or("contain"))
        }
        "mpv.setAudioTrack" => {
            mpv.set_audio_track(p.get("id").and_then(|v| v.as_str()).unwrap_or("auto"))
        }
        "mpv.setSubtitleTrack" => {
            mpv.set_subtitle_track(p.get("id").and_then(|v| v.as_str()).unwrap_or("no"))
        }
        "mpv.addExternalSubtitle" => {
            mpv.add_external_subtitle(p.get("url").and_then(|v| v.as_str()).unwrap_or(""))
        }
        "mpv.setSubtitleDelay" => {
            mpv.set_subtitle_delay(p.get("sec").and_then(|v| v.as_f64()).unwrap_or(0.0))
        }
        "mpv.getStatus" => serde_json::to_value(mpv.get_status()).unwrap_or_else(|_| json!({})),
        "mpv.captureFrame" => mpv.capture_frame(),
        "mpv.stop" => mpv.stop(),
        _ => json!({ "ok": false, "error": format!("Unknown method: {method}") }),
    }
}

fn main() {
    std::panic::set_hook(Box::new(|info| {
        log_error(&format!("PANIC: {info}"));
    }));

    // Resolution order: --url= arg -> CITADEL_APP_URL env -> citadel-app-url.txt beside EXE
    // -> compile-time CITADEL_APP_URL -> http://localhost:5173
    let exe_file_url = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.join("citadel-app-url.txt")))
        .and_then(|p| fs::read_to_string(p).ok())
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty());
    let build_time_url = option_env!("CITADEL_APP_URL")
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty());

    let mut start_url = std::env::var("CITADEL_APP_URL")
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
        .or(exe_file_url)
        .or(build_time_url)
        .unwrap_or_else(|| String::from("http://localhost:5173"));
    for arg in std::env::args().skip(1) {
        if let Some(val) = arg.strip_prefix("--url=") {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                start_url = trimmed.to_string();
            }
        }
    }

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let icon = load_app_icon();
    let taskbar_icon = load_app_icon();

    let host_window = match WindowBuilder::new()
        .with_title("Citadel TV")
        .with_inner_size(LogicalSize::new(1200.0, 680.0))
        .with_min_inner_size(LogicalSize::new(800.0, 520.0))
        .with_window_icon(icon)
        .with_taskbar_icon(taskbar_icon)
        .build(&event_loop)
    {
        Ok(w) => w,
        Err(e) => {
            log_error(&format!("Failed to build host window: {e}"));
            return;
        }
    };

    let host_hwnd = host_window.hwnd() as isize;
    win32::enable_dark_titlebar(host_hwnd);
    let mpv_hwnd = win32::create_mpv_child_hwnd(host_hwnd);

    let mpv = Arc::new(MpvController::new());
    if let Err(e) = mpv.start_embedded(mpv_hwnd) {
        log_error(&format!("Initial embedded MPV start note: {e}"));
    }

    let allowed_origin = url_origin(&start_url).unwrap_or_else(|| "http://localhost:5173".to_string());
    let thumb_url = thumb::start_thumb_server(allowed_origin.clone());

    let overlay_window = match WindowBuilder::new()
        .with_title("Citadel TV UI")
        .with_decorations(false)
        .with_undecorated_shadow(false)
        .with_transparent(true)
        .with_skip_taskbar(true)
        .with_owner_window(host_hwnd)
        .with_inner_size(LogicalSize::new(1200.0, 680.0))
        .build(&event_loop)
    {
        Ok(w) => w,
        Err(e) => {
            log_error(&format!("Failed to build overlay window: {e}"));
            mpv.shutdown();
            return;
        }
    };

    let overlay_hwnd = overlay_window.hwnd() as isize;
    win32::sync_child_to_host(host_hwnd, mpv_hwnd);
    win32::sync_overlay_to_host(host_hwnd, overlay_hwnd);

    let user_data_dir = std::env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir())
        .join("Citadel TV")
        .join("WebView2");
    let _ = fs::create_dir_all(&user_data_dir);

    let mut web_context = WebContext::new(Some(user_data_dir));
    let bridge_js = build_bridge_script(&thumb_url, mpv.is_binary_available());

    let mpv_for_ipc = Arc::clone(&mpv);
    let proxy_for_ipc = proxy.clone();
    let allowed_origin_for_ipc = allowed_origin.clone();

    let webview = match WebViewBuilder::with_web_context(&mut web_context)
        .with_transparent(true)
        .with_devtools(cfg!(debug_assertions))
        .with_initialization_script_for_main_only(&bridge_js, true)
        .with_ipc_handler(move |req| {
            let req_uri = req.uri().to_string();
            let source_origin = url_origin(&req_uri);
            if source_origin.as_deref() != Some(allowed_origin_for_ipc.as_str()) {
                log_error(&format!(
                    "Blocked IPC call from untrusted origin: {req_uri}"
                ));
                return;
            }
            let body = req.body().to_string();
            let Ok(parsed) = serde_json::from_str::<Value>(&body) else {
                return;
            };
            let id = parsed.get("id").and_then(|v| v.as_i64()).unwrap_or(0);
            let method = parsed
                .get("method")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            let params = parsed
                .get("params")
                .cloned()
                .unwrap_or_else(|| json!({}));

            if method == "window.toggleFullscreen" {
                let _ = proxy_for_ipc.send_event(UserEvent::ToggleFullscreen { id });
                return;
            }
            if method == "window.isFullscreen" {
                let _ = proxy_for_ipc.send_event(UserEvent::GetFullscreen { id });
                return;
            }
            if method == "updater.getInfo" {
                let result = updater::get_info();
                let payload_json = json!({ "id": id, "result": result }).to_string();
                let _ = proxy_for_ipc.send_event(UserEvent::RpcReply(payload_json));
                return;
            }
            if method == "updater.install" {
                let reply_proxy = proxy_for_ipc.clone();
                thread::spawn(move || {
                    let event_proxy = reply_proxy.clone();
                    let outcome = updater::install_update(&params, move |evt| {
                        let _ = event_proxy.send_event(UserEvent::UpdateEvent(evt.to_string()));
                    });
                    match outcome {
                        Ok(()) => {
                            let payload_json = json!({ "id": id, "result": { "ok": true } }).to_string();
                            let _ = reply_proxy.send_event(UserEvent::RpcReply(payload_json));
                            thread::sleep(std::time::Duration::from_millis(350));
                            let _ = reply_proxy.send_event(UserEvent::QuitForUpdate);
                        }
                        Err(err) => {
                            let payload_json =
                                json!({ "id": id, "result": { "ok": false, "error": err } }).to_string();
                            let _ = reply_proxy.send_event(UserEvent::RpcReply(payload_json));
                        }
                    }
                });
                return;
            }

            let mpv_ref = Arc::clone(&mpv_for_ipc);
            let reply_proxy = proxy_for_ipc.clone();
            thread::spawn(move || {
                let result = dispatch_mpv_rpc(&mpv_ref, &method, &params);
                let payload_json = json!({ "id": id, "result": result }).to_string();
                let _ = reply_proxy.send_event(UserEvent::RpcReply(payload_json));
            });
        })
        .with_url(&start_url)
        .build(&overlay_window)
    {
        Ok(wv) => wv,
        Err(e) => {
            log_error(&format!("Failed to build WebView2: {e}"));
            mpv.shutdown();
            return;
        }
    };

    let host_id = host_window.id();
    let overlay_id = overlay_window.id();
    let mut is_fullscreen = false;
    let mpv_for_loop = Arc::clone(&mpv);

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;

        match event {
            Event::WindowEvent {
                window_id,
                event: WindowEvent::CloseRequested,
                ..
            } if window_id == host_id || window_id == overlay_id => {
                mpv_for_loop.shutdown();
                *control_flow = ControlFlow::Exit;
            }

            Event::WindowEvent {
                window_id,
                event:
                    WindowEvent::Moved(_)
                    | WindowEvent::Resized(_)
                    | WindowEvent::ScaleFactorChanged { .. }
                    | WindowEvent::Focused(_),
                ..
            } if window_id == host_id => {
                let minimized = host_window.is_minimized();
                if minimized {
                    overlay_window.set_visible(false);
                } else {
                    overlay_window.set_visible(true);
                    win32::sync_child_to_host(host_hwnd, mpv_hwnd);
                    win32::sync_overlay_to_host(host_hwnd, overlay_hwnd);
                }
            }

            Event::UserEvent(UserEvent::RpcReply(payload_json)) => {
                let script = format!("window.__CITADEL_RPC_REPLY__ && window.__CITADEL_RPC_REPLY__({payload_json});");
                let _ = webview.evaluate_script(&script);
            }

            Event::UserEvent(UserEvent::UpdateEvent(payload_json)) => {
                let script = format!("window.__CITADEL_UPDATE_EVENT__ && window.__CITADEL_UPDATE_EVENT__({payload_json});");
                let _ = webview.evaluate_script(&script);
            }

            Event::UserEvent(UserEvent::QuitForUpdate) => {
                mpv_for_loop.shutdown();
                *control_flow = ControlFlow::Exit;
            }

            Event::UserEvent(UserEvent::ToggleFullscreen { id }) => {
                is_fullscreen = !is_fullscreen;
                if is_fullscreen {
                    host_window.set_fullscreen(Some(Fullscreen::Borderless(None)));
                } else {
                    host_window.set_fullscreen(None);
                }
                win32::sync_child_to_host(host_hwnd, mpv_hwnd);
                win32::sync_overlay_to_host(host_hwnd, overlay_hwnd);
                let payload = json!({
                    "id": id,
                    "result": { "fullscreen": is_fullscreen },
                })
                .to_string();
                let script = format!("window.__CITADEL_RPC_REPLY__ && window.__CITADEL_RPC_REPLY__({payload});");
                let _ = webview.evaluate_script(&script);
            }

            Event::UserEvent(UserEvent::GetFullscreen { id }) => {
                let payload = json!({
                    "id": id,
                    "result": is_fullscreen,
                })
                .to_string();
                let script = format!("window.__CITADEL_RPC_REPLY__ && window.__CITADEL_RPC_REPLY__({payload});");
                let _ = webview.evaluate_script(&script);
            }

            _ => {}
        }
    });
}
