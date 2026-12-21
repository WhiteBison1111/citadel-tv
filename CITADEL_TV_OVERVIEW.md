# Citadel TV — Complete Architecture, Feature & Engineering Documentation

> **Project Identity:** Citadel TV (formerly Normandy TV)  
> **Live Web / iOS PWA:** your deployed Pages URL (see `SELF_HOST.md`)
> **Live Cloudflare Worker API:** your deployed Worker URL (see `SELF_HOST.md`)  
> **Design Philosophy:** Lean Apple TV + Nuvio + Mtivi hybrid dark UI built for **Web browsers**, **iOS/iPadOS Safari PWA**, **Windows Desktop (Pure Rust + MPV D3D11)**, and **Android / Android TV (Capacitor + Media3 ExoPlayer)** — strictly maintaining a lightweight **single-player-instance** footprint for low-RAM devices (such as TiVo Stream 4K).

---

## 1. Explicit Scope & Exclusions

- **No Multi-View Grid Playback** — strictly one active video decoder/player instance at a time (`useAppStore.ts` singleton + explicit cleanup on close/switch).
- **No Live DVR Recording or Local Time-Shift Buffering** — keeps RAM & storage overhead minimal on streaming sticks and tablets.
- **Public Frontend + BYOK Model** — anyone can use the hosted frontend and plug in their own TMDB key, Gemini/Groq/OpenAI-compatible Vision AI key, Debrid token, Supabase account, or self-hosted Cloudflare Worker (`SELF_HOST.md`).

---

## 2. Infrastructure & Repository Layout

### Hosting & Cloud Services
- **Frontend (`apps/web`):** Static React + Vite + Tailwind CSS bundle hosted on **Cloudflare Pages** (`normandy-tv` project), installable on iOS/iPadOS Safari as a standalone Progressive Web App (`manifest.webmanifest` + `sw.js`).
- **Backend API & Proxy (`apps/worker`):** **Cloudflare Worker** (Hono framework) with:
  - **KV Namespace (`CACHE`)** & **D1 SQLite (`DB`)** for caching X-Ray timestamp detections, TMDB credits/co-stars, and sports playlist health state.
  - **Workers AI (`AI`)** binding for zero-key Vision LLM X-Ray inference.
  - **Scheduled Cron (`*/30 * * * *`)** for automated public M3U channel health checks.
- **Auth & Cloud Sync (`supabase/schema.sql` + `apps/web/src/lib/supabase.ts`):** Separate Supabase project synced via Row-Level Security for profiles, Kids PINs, per-profile watch history, addons, watchlist, catalog preferences, and appearance settings. Device-local BYOK API keys stay in `localStorage` and are **never** uploaded to Supabase.

### Workspace Structure
- `apps/web/` — Shared React + TypeScript + Tailwind UI + Capacitor Android/TV project (`capacitor.config.ts`, `android-native/`)
- `apps/worker/` — Cloudflare Worker API (`addons.ts`, `proxy.ts`, `segments.ts`, `sports.ts`, `tmdb.ts`, `transfer.ts`, `xray.ts`, `m3uHealthCheck.ts`)
- `packages/shared/` — Shared types & pure domain logic (`addonTransfer.ts`, `genres.ts`, `m3uParser.ts`, `sportsMatcher.ts`, `streamSelector.ts`, `titleOptimizer.ts`, `types.ts`)
- `desktop-rust/` — Native **Pure-Rust Windows Desktop Shell** (`main.rs`, `win32.rs`, `mpv.rs`, `thumb.rs`, `Cargo.toml`, `build.rs`) bundling `WebView2Loader.dll`, `mpv.exe`, and `ffmpeg.exe` (~1.3 MB EXE, ~24 MB shell RAM; replaces earlier heavier Electron and .NET 8 shells)
- `apps/transmux/` — Optional standalone Node/FFmpeg HLS transmux server (Dockerizable via `Dockerfile` / `docker-compose.yml`)
- `releases/` — Packaged Windows releases (`CitadelTV-Windows-Rust-MPV.zip`) and Android APK snapshots

---

## 3. Navigation, Library UI & Customization (Nuvio + Apple TV + Mtivi Hybrid)

### Nuvio-Inspired Left Floating Icon Rail & Top Cluster (`TopNavPill.tsx`, `App.tsx`)
- **Desktop / TV Left Icon Rail:** Slim translucent vertical rail on the left edge featuring:
  - Top-left circular **Profile Avatar** (`Profiles`, with `KIDS` indicator when active)
  - Vertically centered **Home** (Discover), **Search** (toggles floating search bar), **Watchlist**, **Sports Mode** (toggleable in Settings), and **Settings** buttons with active accent pill & hover tooltips
- **Top-Right Utility Cluster:** Pinned live sports score pill (when pinned), compact **Citadel TV** emblem + live clock pill (`12h`/`24h`, toggleable), and **Fullscreen** toggle (synced natively on Rust desktop & fullscreen API on web).
- **Mobile Navigation:** Compact top-left profile pill and responsive bottom tab bar with iOS safe-area insets.

### Full-Bleed Cycling Hero & Library Controls (`HomePage.tsx`, `TitleDetailView.tsx`)
- **Full-Bleed Edge-to-Edge Hero:** Displays title logo (when available from TMDB) or bold display title, single dot-separated metadata row (`Type • Genre • Runtime • Year`), bordered certification/status badge, gold **IMDb** badge + rating, synopsis, white **`View Details`** pill, translucent **`Play Now`** button, Watchlist bookmark toggle, and bottom-right pagination dots.
- **Customizable Hero:** Choose source (`Popular Movies & TV`, `Popular Movies`, `Popular TV Series`, `My Watchlist`, `Custom Catalog Shelf`) and cycle interval (`Manual`, `6s`, `8s`, `12s`, `18s`).
- **Floating Search Bar:** Triggered from the left Search icon; filters catalogs **and** matches genre categories (`Comedy`, `Stand-Up Comedy`, `Action`, `Sci-Fi`, etc.) dynamically.
- **Genre Filter Chips & Toggleable Categories:** Defined in `packages/shared/src/genres.ts`, toggleable individually or hidden entirely in Settings.
- **Watchlist & Watched Tracking:** Dedicated Watchlist view with filters (`All`, `Movies`, `TV Series`, `Unwatched`, `Watched`) and sorting (`Recently Added`, `Title A–Z`, `Highest Rated`, `Newest Year`), plus quick bookmark/watched toggles on cards and detail views.
- **Layout & Scaling Controls (`Customize View` + Settings):**
  - Poster Scale (`XS`, `SM`, `MD`, `LG`, `XL`), Layout (`Rows` vs `Grid`), Card Style (`Poster 2:3` vs `Wide 16:9`), Row Density/Gap, Section Reordering (`Hero`, `Continue Watching`, live shelves), Show/Hide badges/ratings/years/titles.
  - **12 Accent Themes** (`white`, `gold`, `blue`, `emerald`, `crimson`, `amber`, `ruby`, `violet`, `magenta`, `indigo`, `cyan`, `teal`) applied via CSS variables (`--accent`, `--accent-soft`, `--accent-glow`) in `index.css`.
- **Clean Episode & Detail View (`TitleDetailView.tsx`):** Full TMDB metadata (runtime, genres, certification, IMDb score, backdrop, logo, cast cards linking to Actor Profiles), plus clean episode cards with per-episode TMDB stills, descriptions, and watch status.

---

## 4. Multi-Platform Video Playback Architecture

### A. Windows Desktop — Pure Rust + Embedded MPV D3D11 (`desktop-rust/`)
- **Two-Window Win32 Composition:**
  - `host_window` (`WS_CLIPCHILDREN`) hosts a dedicated `SS_BLACKRECT` `STATIC` child window (`mpv_hwnd`) sized dynamically to the host client rect.
  - `mpv.exe` renders direct hardware-decoded 4K HDR / Dolby Vision / MKV / DTS / TrueHD / EAC3 video into `--wid=<mpv_hwnd>` via `--vo=gpu --gpu-api=d3d11 --gpu-context=d3d11 --d3d11-flip=yes --hwdec=auto-safe`.
  - Owned borderless transparent `overlay_window` (`WebView2` via `tao` + `wry` with `.with_initialization_script_for_main_only(&bridge_js, false)`) floats directly on top of MPV for zero-latency React HUD controls and X-Ray overlays.
  - Root `html.native-video-active` keeps `html`, `body`, and `#root` transparent (`rgba(0,0,0,0)`) during active native playback.
- **IPC Bridge (`window.__CITADEL_DESKTOP__.mpv`):** Full control over `play`, `pause`, `resume`, `seek`, `setVolume`, `setMuted`, `setSpeed`, `setAspectMode` (`contain`/`cover`/`fill`), `setAudioTrack`, `setSubtitleTrack`, `addExternalSubtitle`, `setSubtitleDelay`, `getStatus`, `captureFrame` (`screenshot-to-file`), and `stop`.

### B. iOS / iPadOS PWA & Standard Web Browsers (`moviBridge.ts`, `proxy.ts`, `VideoPlayerModal.tsx`)
- **Upstream CDN Resolver (`/api/proxy/resolve`):** Follows debrid/CDN redirects server-side once and validates HTTP `206` range readiness before feeding WebCodecs/browsers (avoids Cloudflare Worker proxy CPU/bandwidth bottlenecks).
- **Movi WebCodecs + FFmpeg WASM Engine (`movi-player` via `moviBridge.ts`):** Handles MKV/HEVC/AC3/EAC3 directly in Safari/iOS PWA and modern browsers without server transcoding, tracks GPU vs CPU software decoding (`isSoftwareDecoding()`), supports multi-track audio/subtitle switching, adaptive memory cache (`160 MB` desktop / `48 MB` mobile), and clean `<canvas>` frame capture for X-Ray.
- **Synchronous iOS External Player Deep Links:** Option in Settings to launch streams directly into **Outplayer**, **VLC**, **Infuse**, or **VidHub** synchronously on tap.
- **Web Browser Warnings & Recovery:** Persistent **"Don't show again"** option for unsupported browser audio alerts (`hideBrowserAudioWarning`), CPU software-decode warnings with one-click H.264/1080p version switch, and optional local HLS/FFmpeg transmux bridge support.

### C. Android / Android TV (`playerBridge.ts`, `android-native/`)
- Capacitor native **Media3 ExoPlayer** plugin (`ExoPlayerNative`) for direct 4K HDR/MKV hardware playback with D-pad spatial navigation (`spatialNav.ts`). *(APK rebuild intentionally held until PC & iOS behavior is finalized.)*

### D. Stream Intelligence & Playback Controls
- **Stream Sorting Priority (`streamSelector.ts`):** Cached debrid streams first → Preferred/Device Language match → Highest Resolution (capped by `maxQuality` setting) → Quality/File Size order.
- **Continue Watching & Episode Thumbnails:** Tracks per-profile resume timestamps, episode stills (`backdrop`/`thumbnail`), and season/episode tags cleanly synced to Supabase.
- **Title Optimizer & Versions Drawer (`titleOptimizer.ts`, `OtherVersionsDrawer.tsx`):** Strips release clutter tags (`4K`, `HDR`, `HEVC`, `DV`, country flags) into readable cards with resolution/codec/language badges and lets you swap versions mid-playback at your current timestamp.
- **Intro & Credits Skip + Autoplay (`segments.ts` + `VideoPlayerModal.tsx`):** Fetches real timestamp segments from **IntroDB** (`/api/segments`), displays **Skip Intro** / **Skip Credits** buttons accurately, and shows a configurable **Up Next** countdown that preloads the next episode before the current episode finishes.
- **Subtitles & Audio Sliders:** Volume slider + mute toggle, playback speed (`0.5x–2x`), aspect fit/cover/fill toggle, embedded & OpenSubtitles-compatible external VTT/SRT subtitle selector (`/api/proxy/vtt`), subtitle styling (font size, text color, background opacity), and live `-5s/+5s` subtitle timing sync offset (`0.5s` steps).

---

## 5. Fast Seeking Thumbnails & Pre-Caching (`thumb.rs`, `SeekPreviewCard.tsx`)

- **Automatic Storyboard Pre-Warming:** When a title loads with known duration (`> 30s`) in desktop/local-bridge mode, `SeekPreviewCard` calls `GET /thumbs/prewarm?url=...&duration=...` once.
- **Coarse-First Background Worker (`thumb.rs`):** A cancellable background thread samples ~48 evenly spaced 5-second-bucket keyframes in a **coarse-first sweep** (every 4th point across the whole timeline first, then fills in gaps), using a 3-worker semaphore and yielding immediately whenever interactive scrubbing is active (`interactive_inflight`).
- **Fast Keyframe Extraction & Caching:** Uses `-probesize 65536 -analyzeduration 500000 -noaccurate_seek -skip_frame nokey` (with standard fallback), stores up to **400 JPEG thumbnails** in Rust memory and **240** on the client, and responds with `?nearest=1` (`±90s`) immediately while exact frames load on a `55ms` debounce.

---

## 6. Vision LLM X-Ray Pause Overlay & Actor Profiles (`xray.ts`, `XRayOverlay.tsx`, `ActorProfilePage.tsx`)

- **Multi-Signal Scene Identification (`/api/xray/analyze`):**
  1. High-resolution paused video frame (plus optional previous-cut frame ~3.5s earlier for camera continuity).
  2. Interactive **Zoom & Scan Person** click-to-crop crosshair (`captureZoomCropFromVideo`) for distant, background, or wide-shot actors.
  3. Up to 8 labeled **TMDB `w185` cast reference portraits** attached directly alongside the scene frame so the Vision LLM compares actual faces/ages.
  4. **Recent Dialogue / Subtitle Window** (`vttDialogue.ts`: `t - 45s` to `t + 15s`) to corroborate speakers in dark, masked, animated, or voice/CGI scenes.
- **Vision AI Provider Support & Fixes:**
  - **Auto / BYOK Routing:** Supports **Google Gemini** (`x-goog-api-key`, dynamically discovers active Flash-Lite/Flash/Hydrogen models and handles `thinkingLevel: 'minimal' | 'low'` without selecting paid-only Pro/Carbon models), **Groq Vision** (discovers active Llama 4 / Qwen VL models), **OpenAI-Compatible** custom endpoints, and **Cloudflare Workers AI** fallback.
  - **Ungated Workers AI Chain:** Upgraded from the `'5016'` license-gated `llama-3.2-11b-vision-instruct` model to `@cf/google/gemma-4-26b-a4b-it` → `@cf/meta/llama-4-scout-17b-16e-instruct` → `@cf/google/gemma-3-12b-it` → `@cf/llava-hf/llava-1.5-7b-hf`, with live test inference verified in `POST /api/xray/test`.
  - **Timestamp Caching:** Valid Vision detections are cached in Worker KV & D1 (`xray_cache`) keyed by `(mediaId, season, episode, 2s bucket)`.
  - **Scoped Correctly:** Automatically disabled on **Sports / Live TV** playback where X-Ray cast scanning does not apply.
- **Rich Actor Profiles & "Worked With" Graph (`tmdb.ts`, `ActorProfilePage.tsx`):**
  - Displays actor bio, birthplace, age, awards summary, trending popularity chart, filmography grid, and a computed **"Worked With" co-star tab** showing shared credits cached in Worker KV/D1.

---

## 7. Stremio/Nuvio Addons, Transfers & Catalog Management

- **Standard Stremio & Nuvio Addon Client (`addons.ts`):** Supports AIOStreams, AIOMetadata, Cinemeta, PlavioHD, sports addons, and custom manifest URLs with per-addon enable/disable, per-catalog visibility/order (`catalogPrefs`), and custom catalog creation.
- **Transfer Tools (`addonTransfer.ts`, `transfer.ts`, `nuvioSync.ts`):** Import/export configurations directly via **Stremio account login**, **Nuvio account login / JSON backup**, or paste-and-merge manifest lists.
- **Debrid Integration:** Real-Debrid & TorBox API key configuration and cached stream resolution.

---

## 8. Unified Sports Hub (`SportsHubPage.tsx`, `SportsMatchModal.tsx`, `sports.ts`, `sportsMatcher.ts`)

- **Live Scoreboard & Match Stats:** ESPN / TheSportsDB integration with leagues, scores, team follow list, pitch/court stats (`SportsPitchStats.tsx`), and **Mtivi-style floating pinned score pill**.
- **Dual-Adapter Match Stream Drawer:**
  1. **Stremio / Nuvio Sports Addons:** Scans installed sports addons' JSON event catalogs and fuzzy-matches team/league names to active matchups.
  2. **M3U / Xtream Playlists:** Prioritizes user BYO playlists/channels (`m3uParser.ts`), with optional health-checked public GitHub IPTV lists (`iptv-org/iptv`, `Free-TV/IPTV`, `Romaxa55/world_ip_tv`) maintained by the 30-minute cron job (`m3uHealthCheck.ts`).

---

## 9. Profiles, Privacy & Cross-Device Sync

- **Multi-Profile Support (`ProfilesPage.tsx`, `ProfilePickerModal.tsx`):**
  - Normal and **PIN-locked Kids profiles** (enforces Kids rating ceiling across Hero, shelves, and Search).
  - Non-copyrighted themed avatar gallery (popcorn, cosmic helmet, plus stylized kid-friendly animal/hero icons) + custom photo URL option.
  - **Drag-and-drop profile reordering** synced across devices.
  - **Smart Account Selection:** Interactive sign-in shows a Profile Picker instead of auto-creating duplicate profiles, and automatically selects your last used profile on subsequent visits.

---

## 10. Major Engineering Milestones & Resolved Bugs

1. **Desktop Playback Evolution:** Replaced heavy Chromium Electron -> WinForms .NET 8 WebView2 -> **Pure-Rust `tao` + `wry` + embedded `mpv.exe` D3D11 + `ffmpeg.exe`** (`~1.33 MB` EXE, `~24 MB` shell RAM).
2. **Embedded MPV Video Transparency Fix:** Resolved all three layers causing black screens during playback:
   - Child `WS_CHILD | SS_BLACKRECT` `HWND` (`WS_CLIPCHILDREN` on host) + `--vo=gpu --gpu-api=d3d11 --gpu-context=d3d11` instead of `--vo=gpu-next`.
   - `with_initialization_script_for_main_only(..., false)` so `window.__CITADEL_DESKTOP__` injects before document scripts.
   - Removed `setNativeVideoActiveClass(false)` from non-Android `stopActivePlayer()` + kept `native-video-active` synced in `App.tsx` so `VideoPlayerModal` startup never flips the overlay back to opaque `#09090b`.
3. **iOS Safari / PWA Playback:** Integrated `/api/proxy/resolve` + `movi-player` WebCodecs + synchronous iOS external player deep-link fallback.
4. **Vision AI Accuracy & Free-Tier Compatibility:** Fixed Gemini free-tier model discovery/ranking (`thinkingLevel`), 64x64 JPEG test payload (`TEST_JPEG_BASE64`) for Groq/Qwen >=32px image requirement, Workers AI `5016` ungated model chain, and multi-signal X-Ray (portraits + prior frame + zoom + VTT dialogue).
5. **Visual Brand Icon:** Generated custom Mass Effect Citadel emblem and converted it into a clean **transparent floating cutout** across web PNGs, multi-size `.ico`, and Rust binary resources.
