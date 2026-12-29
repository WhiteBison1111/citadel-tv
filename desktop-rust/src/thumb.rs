use std::collections::hash_map::RandomState;
use std::collections::{HashMap, VecDeque};
use std::hash::{BuildHasher, Hasher};
use std::io::Read;
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, ToSocketAddrs};
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::json;
use tiny_http::{Header, Method, Response, Server, StatusCode};
use url::Url;

use crate::win32;

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const BROWSER_UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MAX_CACHE_ENTRIES: usize = 400;
const MAX_FFMPEG_WORKERS: usize = 3;

struct ThumbCache {
    map: HashMap<(String, i64), Vec<u8>>,
    order: VecDeque<(String, i64)>,
}

impl ThumbCache {
    fn new() -> Self {
        Self {
            map: HashMap::new(),
            order: VecDeque::new(),
        }
    }

    fn contains(&self, url: &str, sec: i64) -> bool {
        self.map.contains_key(&(url.to_string(), sec))
    }

    fn get(&self, url: &str, sec: i64) -> Option<Vec<u8>> {
        self.map.get(&(url.to_string(), sec)).cloned()
    }

    fn get_nearest(&self, url: &str, target_sec: i64, max_delta_sec: i64) -> Option<(i64, Vec<u8>)> {
        let mut best: Option<(i64, i64, &Vec<u8>)> = None;
        for ((entry_url, entry_sec), bytes) in &self.map {
            if entry_url != url {
                continue;
            }
            let diff = (*entry_sec - target_sec).abs();
            if diff <= max_delta_sec {
                if let Some((best_diff, _, _)) = best {
                    if diff < best_diff {
                        best = Some((diff, *entry_sec, bytes));
                    }
                } else {
                    best = Some((diff, *entry_sec, bytes));
                }
            }
        }
        best.map(|(_, s, b)| (s, b.clone()))
    }

    fn insert(&mut self, url: String, sec: i64, bytes: Vec<u8>) {
        let key = (url, sec);
        if self.map.contains_key(&key) {
            return;
        }
        while self.map.len() >= MAX_CACHE_ENTRIES {
            if let Some(oldest) = self.order.pop_front() {
                self.map.remove(&oldest);
            } else {
                break;
            }
        }
        self.order.push_back(key.clone());
        self.map.insert(key, bytes);
    }
}

struct Semaphore {
    state: Mutex<usize>,
    cvar: Condvar,
    max: usize,
}

struct SemaphorePermit<'a> {
    sem: &'a Semaphore,
}

impl Semaphore {
    fn new(max: usize) -> Self {
        Self {
            state: Mutex::new(0),
            cvar: Condvar::new(),
            max,
        }
    }

    fn acquire(&self) -> SemaphorePermit<'_> {
        let mut active = self.state.lock().unwrap_or_else(|e| e.into_inner());
        while *active >= self.max {
            active = self.cvar.wait(active).unwrap_or_else(|e| e.into_inner());
        }
        *active += 1;
        SemaphorePermit { sem: self }
    }
}

impl Drop for SemaphorePermit<'_> {
    fn drop(&mut self) {
        let mut active = self.sem.state.lock().unwrap_or_else(|e| e.into_inner());
        *active = active.saturating_sub(1);
        self.sem.cvar.notify_one();
    }
}

struct InflightGuard<'a> {
    counter: &'a AtomicUsize,
}

impl<'a> InflightGuard<'a> {
    fn new(counter: &'a AtomicUsize) -> Self {
        counter.fetch_add(1, Ordering::AcqRel);
        Self { counter }
    }
}

impl Drop for InflightGuard<'_> {
    fn drop(&mut self) {
        self.counter.fetch_sub(1, Ordering::AcqRel);
    }
}

fn resolve_ffmpeg_path() -> PathBuf {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("ffmpeg").join("ffmpeg.exe"));
            candidates.push(dir.join("ffmpeg.exe"));
        }
    }
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd.join("ffmpeg").join("ffmpeg.exe"));
        candidates.push(
            cwd.join("desktop")
                .join("node_modules")
                .join("ffmpeg-static")
                .join("ffmpeg.exe"),
        );
        candidates.push(
            cwd.join("..")
                .join("desktop")
                .join("node_modules")
                .join("ffmpeg-static")
                .join("ffmpeg.exe"),
        );
    }
    for c in &candidates {
        if c.exists() {
            return c.clone();
        }
    }
    candidates.into_iter().next().unwrap_or_else(|| PathBuf::from("ffmpeg\\ffmpeg.exe"))
}

fn is_blocked_ipv4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    a == 0
        || a == 10
        || a == 127
        || (a == 100 && (64..=127).contains(&b))
        || (a == 169 && b == 254)
        || (a == 172 && (16..=31).contains(&b))
        || (a == 192 && b == 168)
        || (a == 192 && b == 0 && (c == 0 || c == 2))
        || (a == 192 && b == 88 && c == 99)
        || (a == 198 && (b == 18 || b == 19))
        || (a == 198 && b == 51 && c == 100)
        || (a == 203 && b == 0 && c == 113)
        || a >= 224
}

fn is_blocked_ipv6(ip: Ipv6Addr) -> bool {
    let segs = ip.segments();
    if ip.is_unspecified() || ip.is_loopback() || ip.is_multicast() {
        return true;
    }
    if (segs[0] & 0xfe00) == 0xfc00 || (segs[0] & 0xffc0) == 0xfe80 {
        return true; // ULA fc00::/7 or link-local fe80::/10
    }
    if segs[0] == 0x2001 && (segs[1] == 0x0db8 || segs[1] == 0x0000) {
        return true; // Documentation or Teredo
    }
    if segs[0] == 0x2002 {
        let v4 = Ipv4Addr::new(
            (segs[1] >> 8) as u8,
            (segs[1] & 0xff) as u8,
            (segs[2] >> 8) as u8,
            (segs[2] & 0xff) as u8,
        );
        return is_blocked_ipv4(v4);
    }
    if let Some(v4) = ip.to_ipv4_mapped() {
        return is_blocked_ipv4(v4);
    }
    // IPv4-translated ::ffff:0:0:0/96 or NAT64 64:ff9b::/96
    if (segs[0..4].iter().all(|&s| s == 0) && segs[4] == 0xffff && segs[5] == 0)
        || (segs[0] == 0x0064 && segs[1] == 0xff9b && (segs[2] == 0 || segs[2] == 1))
    {
        let v4 = Ipv4Addr::new(
            (segs[6] >> 8) as u8,
            (segs[6] & 0xff) as u8,
            (segs[7] >> 8) as u8,
            (segs[7] & 0xff) as u8,
        );
        return is_blocked_ipv4(v4);
    }
    false
}

fn is_safe_http_url(raw: &str) -> bool {
    let Ok(parsed) = Url::parse(raw) else {
        return false;
    };
    let scheme = parsed.scheme();
    if scheme != "http" && scheme != "https" {
        return false;
    }
    let Some(host_raw) = parsed.host_str() else {
        return false;
    };
    let host = host_raw.trim_matches(['[', ']']).trim_end_matches('.').to_lowercase();
    if host.is_empty()
        || host == "localhost"
        || host == "metadata"
        || host == "instance-data"
        || host.ends_with(".local")
        || host.ends_with(".internal")
        || host.ends_with(".localhost")
        || host.ends_with(".home.arpa")
    {
        return false;
    }
    if let Ok(ip) = host.parse::<IpAddr>() {
        return match ip {
            IpAddr::V4(v4) => !is_blocked_ipv4(v4),
            IpAddr::V6(v6) => !is_blocked_ipv6(v6),
        };
    }
    let port = parsed.port_or_known_default().unwrap_or(80);
    if let Ok(addrs) = (host.as_str(), port).to_socket_addrs() {
        for addr in addrs {
            let blocked = match addr.ip() {
                IpAddr::V4(v4) => is_blocked_ipv4(v4),
                IpAddr::V6(v6) => is_blocked_ipv6(v6),
            };
            if blocked {
                return false;
            }
        }
    }
    true
}

fn generate_launch_token() -> String {
    let mut h1 = RandomState::new().build_hasher();
    h1.write_u32(std::process::id());
    let a = h1.finish();
    let mut h2 = RandomState::new().build_hasher();
    h2.write_u64(a.rotate_left(17));
    let b = h2.finish();
    format!("{a:016x}{b:016x}")
}

fn cors_headers(allowed_origin: &str) -> Vec<Header> {
    vec![
        Header::from_bytes("Access-Control-Allow-Origin", allowed_origin).unwrap(),
        Header::from_bytes("Vary", "Origin").unwrap(),
        Header::from_bytes("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS").unwrap(),
        Header::from_bytes("Access-Control-Allow-Headers", "Range, Content-Type, Accept").unwrap(),
        Header::from_bytes(
            "Access-Control-Expose-Headers",
            "Content-Length, Content-Type, X-Thumb-Exact, X-Thumb-Sec",
        )
        .unwrap(),
        Header::from_bytes("Access-Control-Allow-Private-Network", "true").unwrap(),
    ]
}

fn respond_json(req: tiny_http::Request, allowed_origin: &str, status: u16, body: serde_json::Value) {
    let text = body.to_string();
    let mut resp = Response::from_string(text).with_status_code(StatusCode(status));
    resp.add_header(Header::from_bytes("Content-Type", "application/json; charset=utf-8").unwrap());
    resp.add_header(Header::from_bytes("Cache-Control", "no-store").unwrap());
    for h in cors_headers(allowed_origin) {
        resp.add_header(h);
    }
    let _ = req.respond(resp);
}

fn respond_jpeg(
    req: tiny_http::Request,
    allowed_origin: &str,
    jpg: Vec<u8>,
    exact: bool,
    matched_sec: i64,
) {
    let len = jpg.len();
    let body = if *req.method() == Method::Head { Vec::new() } else { jpg };
    let mut resp = Response::from_data(body).with_status_code(StatusCode(200));
    resp.add_header(Header::from_bytes("Content-Type", "image/jpeg").unwrap());
    resp.add_header(Header::from_bytes("Content-Length", len.to_string()).unwrap());
    resp.add_header(
        Header::from_bytes("X-Thumb-Exact", if exact { "1" } else { "0" }).unwrap(),
    );
    resp.add_header(Header::from_bytes("X-Thumb-Sec", matched_sec.to_string()).unwrap());
    resp.add_header(
        Header::from_bytes(
            "Cache-Control",
            if exact { "public, max-age=3600" } else { "no-store" },
        )
        .unwrap(),
    );
    for h in cors_headers(allowed_origin) {
        resp.add_header(h);
    }
    let _ = req.respond(resp);
}

fn run_ffmpeg_thumb(ffmpeg_path: &PathBuf, args: &[String], timeout_secs: u64) -> Option<Vec<u8>> {
    let mut child = Command::new(ffmpeg_path)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
        .ok()?;

    win32::attach_pid_to_kill_job(child.id());
    let stdout = child.stdout.take()?;

    let buf_handle = thread::spawn(move || {
        let mut buf = Vec::new();
        let mut reader = stdout;
        let _ = reader.read_to_end(&mut buf);
        buf
    });

    let deadline = Instant::now() + Duration::from_secs(timeout_secs);
    let mut success = false;
    while Instant::now() < deadline {
        if let Ok(Some(st)) = child.try_wait() {
            success = st.success();
            break;
        }
        thread::sleep(Duration::from_millis(35));
    }

    if !success && matches!(child.try_wait(), Ok(None)) {
        let _ = child.kill();
        let _ = child.wait();
        return None;
    }

    if !success {
        return None;
    }

    let bytes = buf_handle.join().ok()?;
    if bytes.len() > 100 {
        Some(bytes)
    } else {
        None
    }
}

fn extract_thumb(ffmpeg_path: &PathBuf, target_url: &str, sec: i64) -> Option<Vec<u8>> {
    let sec_str = format!("{sec}");
    let fast_args = vec![
        "-hide_banner".to_string(),
        "-loglevel".to_string(),
        "error".to_string(),
        "-probesize".to_string(),
        "65536".to_string(),
        "-analyzeduration".to_string(),
        "500000".to_string(),
        "-user_agent".to_string(),
        BROWSER_UA.to_string(),
        "-noaccurate_seek".to_string(),
        "-ss".to_string(),
        sec_str.clone(),
        "-skip_frame".to_string(),
        "nokey".to_string(),
        "-i".to_string(),
        target_url.to_string(),
        "-an".to_string(),
        "-sn".to_string(),
        "-dn".to_string(),
        "-frames:v".to_string(),
        "1".to_string(),
        "-vf".to_string(),
        "scale=320:-2:flags=fast_bilinear".to_string(),
        "-q:v".to_string(),
        "6".to_string(),
        "-f".to_string(),
        "image2pipe".to_string(),
        "-vcodec".to_string(),
        "mjpeg".to_string(),
        "pipe:1".to_string(),
    ];
    if let Some(bytes) = run_ffmpeg_thumb(ffmpeg_path, &fast_args, 6) {
        return Some(bytes);
    }

    let fallback_args = vec![
        "-hide_banner".to_string(),
        "-loglevel".to_string(),
        "error".to_string(),
        "-user_agent".to_string(),
        BROWSER_UA.to_string(),
        "-ss".to_string(),
        sec_str,
        "-i".to_string(),
        target_url.to_string(),
        "-an".to_string(),
        "-sn".to_string(),
        "-dn".to_string(),
        "-frames:v".to_string(),
        "1".to_string(),
        "-vf".to_string(),
        "scale=320:-2:flags=fast_bilinear".to_string(),
        "-q:v".to_string(),
        "6".to_string(),
        "-f".to_string(),
        "image2pipe".to_string(),
        "-vcodec".to_string(),
        "mjpeg".to_string(),
        "pipe:1".to_string(),
    ];
    run_ffmpeg_thumb(ffmpeg_path, &fallback_args, 8)
}

fn build_prewarm_schedule(duration_sec: i64, focus_sec: i64) -> Vec<i64> {
    let clamped = duration_sec.clamp(30, 28_800);
    let focus = focus_sec.clamp(0, clamped);
    let mut buckets: Vec<i64> = Vec::new();

    let mut push_bucket = |sec: i64| {
        let snapped = ((sec.max(0) + 2) / 5) * 5;
        if snapped < clamped - 2 && !buckets.contains(&snapped) {
            buckets.push(snapped);
        }
    };

    // Dense 5-second window around the current playback position for instant
    // scrubbing and hover previews near where the viewer actually is.
    let dense_start = (focus - 45).max(0);
    let dense_end = (focus + 60).min(clamped - 2);
    let mut t = dense_start;
    while t <= dense_end {
        push_bucket(t);
        t += 5;
    }

    // Coarse coverage across the full runtime.
    let raw_step = (clamped / 36).max(20);
    let step = (((raw_step + 2) / 5) * 5).max(20);
    let mut coarse = 5_i64;
    while coarse < clamped - 2 {
        push_bucket(coarse);
        coarse += step;
    }

    if buckets.is_empty() {
        return vec![10.min(clamped - 2).max(0)];
    }

    // Nearest-to-focus first, then sweep outward across the timeline.
    buckets.sort_by_key(|sec| ((sec - focus).abs(), *sec));
    buckets
}

pub fn start_thumb_server(allowed_origin: String) -> String {
    let server = match Server::http("127.0.0.1:0") {
        Ok(s) => s,
        Err(_) => return String::new(),
    };
    let port = match server.server_addr().to_ip() {
        Some(addr) => addr.port(),
        None => return String::new(),
    };
    let token_prefix = format!("/t-{}", generate_launch_token());
    let base_url = format!("http://127.0.0.1:{port}{token_prefix}");
    let ffmpeg_path = resolve_ffmpeg_path();
    let cache = Arc::new(Mutex::new(ThumbCache::new()));
    let semaphore = Arc::new(Semaphore::new(MAX_FFMPEG_WORKERS));
    let interactive_inflight = Arc::new(AtomicUsize::new(0));
    let prewarm_gen = Arc::new(AtomicU64::new(0));

    thread::spawn(move || {
        for req in server.incoming_requests() {
            let ffmpeg_path = ffmpeg_path.clone();
            let cache = Arc::clone(&cache);
            let semaphore = Arc::clone(&semaphore);
            let interactive_inflight = Arc::clone(&interactive_inflight);
            let prewarm_gen = Arc::clone(&prewarm_gen);
            let token_prefix = token_prefix.clone();
            let allowed_origin = allowed_origin.clone();

            thread::spawn(move || {
                if *req.method() == Method::Options {
                    let mut resp = Response::empty(StatusCode(204));
                    for h in cors_headers(&allowed_origin) {
                        resp.add_header(h);
                    }
                    let _ = req.respond(resp);
                    return;
                }

                if *req.method() != Method::Get && *req.method() != Method::Head {
                    respond_json(req, &allowed_origin, 405, json!({ "ok": false, "error": "Method not allowed" }));
                    return;
                }

                let full = format!("http://127.0.0.1{}", req.url());
                let Ok(parsed) = Url::parse(&full) else {
                    respond_json(req, &allowed_origin, 400, json!({ "ok": false, "error": "Bad URL" }));
                    return;
                };

                let raw_path = parsed.path();
                let Some(stripped) = raw_path.strip_prefix(&token_prefix) else {
                    respond_json(req, &allowed_origin, 403, json!({ "ok": false, "error": "Forbidden" }));
                    return;
                };
                let path = if stripped.is_empty() { "/" } else { stripped };
                if path == "/health" || path == "/" {
                    let has_ffmpeg = ffmpeg_path.exists();
                    respond_json(
                        req,
                        &allowed_origin,
                        200,
                        json!({
                            "ok": true,
                            "service": "citadel-shell",
                            "thumbs": has_ffmpeg,
                            "prewarm": has_ffmpeg,
                            "hls": false,
                        }),
                    );
                    return;
                }

                if path == "/thumbs/prewarm" {
                    let mut target_url = String::new();
                    let mut duration_sec: f64 = 0.0;
                    let mut focus_sec: f64 = 0.0;
                    for (k, v) in parsed.query_pairs() {
                        if k == "url" {
                            target_url = v.into_owned();
                        } else if k == "duration" {
                            if let Ok(d) = v.parse::<f64>() {
                                duration_sec = d;
                            }
                        } else if k == "focus" {
                            if let Ok(f) = v.parse::<f64>() {
                                focus_sec = f;
                            }
                        }
                    }

                    if !is_safe_http_url(&target_url) || !duration_sec.is_finite() || duration_sec < 30.0 {
                        respond_json(req, &allowed_origin, 400, json!({ "ok": false, "error": "Invalid prewarm params" }));
                        return;
                    }
                    if !ffmpeg_path.exists() {
                        respond_json(req, &allowed_origin, 404, json!({ "ok": false, "error": "ffmpeg unavailable" }));
                        return;
                    }

                    let duration_round = duration_sec.round() as i64;
                    let focus_round = if focus_sec.is_finite() {
                        focus_sec.max(0.0).round() as i64
                    } else {
                        0
                    };
                    let schedule = build_prewarm_schedule(duration_round, focus_round);
                    let queued = schedule.len();
                    let my_gen = prewarm_gen.fetch_add(1, Ordering::SeqCst) + 1;

                    respond_json(req, &allowed_origin, 200, json!({ "ok": true, "queued": queued, "focus": focus_round }));

                    thread::spawn(move || {
                        for sec in schedule {
                            if prewarm_gen.load(Ordering::Relaxed) != my_gen {
                                break;
                            }
                            while interactive_inflight.load(Ordering::Acquire) > 0 {
                                if prewarm_gen.load(Ordering::Relaxed) != my_gen {
                                    return;
                                }
                                thread::sleep(Duration::from_millis(60));
                            }
                            let already = cache
                                .lock()
                                .ok()
                                .map(|c| c.contains(&target_url, sec))
                                .unwrap_or(false);
                            if already {
                                continue;
                            }
                            let _permit = semaphore.acquire();
                            if prewarm_gen.load(Ordering::Relaxed) != my_gen {
                                break;
                            }
                            if let Some(jpg) = extract_thumb(&ffmpeg_path, &target_url, sec) {
                                if let Ok(mut c) = cache.lock() {
                                    c.insert(target_url.clone(), sec, jpg);
                                }
                            }
                        }
                    });
                    return;
                }

                if path == "/thumb" {
                    let mut target_url = String::new();
                    let mut sec: i64 = 0;
                    let mut allow_nearest = false;
                    for (k, v) in parsed.query_pairs() {
                        if k == "url" {
                            target_url = v.into_owned();
                        } else if k == "t" {
                            if let Ok(parsed_sec) = v.parse::<f64>() {
                                sec = parsed_sec.max(0.0).round() as i64;
                            }
                        } else if k == "nearest" {
                            allow_nearest = v == "1" || v.eq_ignore_ascii_case("true");
                        }
                    }

                    if !is_safe_http_url(&target_url) {
                        respond_json(req, &allowed_origin, 400, json!({ "ok": false, "error": "Invalid URL" }));
                        return;
                    }
                    if !ffmpeg_path.exists() {
                        respond_json(req, &allowed_origin, 404, json!({ "ok": false, "error": "ffmpeg unavailable" }));
                        return;
                    }

                    if let Some(cached) = cache.lock().ok().and_then(|c| c.get(&target_url, sec)) {
                        respond_jpeg(req, &allowed_origin, cached, true, sec);
                        return;
                    }

                    if allow_nearest {
                        if let Some((matched_sec, cached_near)) = cache
                            .lock()
                            .ok()
                            .and_then(|c| c.get_nearest(&target_url, sec, 90))
                        {
                            respond_jpeg(req, &allowed_origin, cached_near, false, matched_sec);
                            return;
                        }
                        respond_json(req, &allowed_origin, 404, json!({ "ok": false, "error": "No cached thumbnail near timestamp" }));
                        return;
                    }

                    let _inflight = InflightGuard::new(&interactive_inflight);
                    let _permit = semaphore.acquire();

                    // Re-check cache after waiting on semaphore in case a prewarm/concurrent request finished it
                    if let Some(cached) = cache.lock().ok().and_then(|c| c.get(&target_url, sec)) {
                        respond_jpeg(req, &allowed_origin, cached, true, sec);
                        return;
                    }

                    if let Some(jpg) = extract_thumb(&ffmpeg_path, &target_url, sec) {
                        if let Ok(mut c) = cache.lock() {
                            c.insert(target_url, sec, jpg.clone());
                        }
                        respond_jpeg(req, &allowed_origin, jpg, true, sec);
                    } else {
                        respond_json(req, &allowed_origin, 404, json!({ "ok": false, "error": "Thumbnail unavailable" }));
                    }
                    return;
                }

                respond_json(req, &allowed_origin, 404, json!({ "ok": false, "error": "Not found" }));
            });
        }
    });

    base_url
}
