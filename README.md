# Citadel TV

Citadel TV is a lean, Apple TV-inspired dark-glass streaming client for **Web / iOS PWA**, **Windows (Rust + MPV)**, and **Android / Android TV** (TiVo Stream 4K optimized), powered by Stremio/Nuvio addons, Real-Debrid/TorBox, local Face-ID + Vision LLM X-Ray, Live TV with free public M3U playlists, a multi-sport Sports Hub with Replays, Ad-Free WeTube, and Kids Mode.

> **Fork-Ready & Zero Secrets Included:** This repository contains no personal Cloudflare IDs, deployment URLs, API keys, or Supabase credentials. Follow [SELF_HOST.md](SELF_HOST.md) to deploy your own free instance in minutes.

## Highlights
- **Stremio & Nuvio Addon Ecosystem** — Standard manifest loader with automatic background refresh (startup + every 6 hours), Title Optimizer cleanup, SubSense subtitles, and Real-Debrid / TorBox stream switching.
- **Local Face-ID + Vision LLM X-Ray** — Pause any movie or show to detect on-screen actors locally with bundled Face-API models, optionally enhanced by Cloudflare Workers AI, Gemini, Groq, or OpenAI-compatible Vision APIs, linked to rich actor bios and "Worked With" graphs.
- **Live TV & Free Public Playlists** — Built-in curated free public M3U presets (`iptv-org`, `Free-TV/IPTV`, `world_ip_tv`), BYO M3U/Xtream support, Kids channel filtering, and Live Edge resync.
- **Unified Sports Hub & Replays** — Authentic sport-specific stat layouts (NFL, NBA, NHL, MLB, Soccer, MMA, Tennis, Golf, F1), division-sorted standings, live ESPN match summaries, fuzzy-matched addon streams, and dedicated Sports Replays & Highlights.
- **Ad-Free WeTube** — YouTube Theater player with SponsorBlock auto-skip, speed/loop/autoplay-next controls, true fullscreen, Grid/List scaling, Kids toggle, and optional Google OAuth / Takeout import for subscriptions, liked videos, and playlists.
- **Kids Mode & Profiles** — Normal and PIN-locked Kids profiles with curated G/PG/TV-Y/TV-Y7 shelves across Library, Live TV, and WeTube.
- **Cross-Platform Playback** — Strict single active player instance (HTML5/HLS.js on web, embedded MPV in the Rust Windows desktop app, AndroidX Media3 ExoPlayer on Android TV) with no DVR/time-shift ring-buffer overhead.

## Workspace Layout
- `packages/shared` — Shared TypeScript types, Title Optimizer regex engine, M3U/Xtream parser, public IPTV presets, Kids catalog shelves, ESPN summary/standings parser, and Sports stream matcher.
- `apps/worker` — Cloudflare Worker (Hono + D1 + KV + Workers AI / Gemini / Groq Vision X-Ray + CORS/HLS proxy + ESPN/TheSportsDB + WeTube + Cron M3U health checks).
- `apps/web` — React + Tailwind CSS + Zustand + HLS.js + Capacitor 6 frontend with code-split routes and PWA auto-updates.
- `apps/transmux` — Optional Node/FFmpeg HLS transmux companion server (loopback-only by default).
- `desktop-rust` — Native Windows desktop shell (`tao` + `wry` + embedded MPV + FFmpeg).
- `supabase/schema.sql` — Optional Postgres schema + RLS policies for multi-device Profiles, Watch History, and Cloud Settings sync. BYOK/Debrid keys always stay device-local.

## Quick Start (Local Development)
1. Copy the example environment and Worker config templates:
   ```bash
   cp apps/web/.env.example apps/web/.env
   cp apps/worker/wrangler.example.toml apps/worker/wrangler.toml
   cp .env.example apps/worker/.dev.vars
   ```
2. Install dependencies:
   ```bash
   npm install
   ```
3. Build shared types, typecheck, run tests, and build the web app:
   ```bash
   npm run build -w @normandy/shared
   npm run typecheck
   npm test
   npm run build -w @normandy/web
   ```
4. Start the Cloudflare Worker locally (`http://127.0.0.1:8787`):
   ```bash
   npm run dev:worker
   ```
5. Start the Web UI locally (`http://localhost:5173`):
   ```bash
   npm run dev:web
   ```

## Self-Hosting & Platform Builds
- **Cloudflare Worker, Pages, Supabase, BYOK & WeTube OAuth:** See [SELF_HOST.md](SELF_HOST.md).
- **Windows Desktop (Rust + MPV):** Run `cargo build --release` inside `desktop-rust/`. Override the target web app URL at runtime via `CITADEL_APP_URL` or `--url=https://your-citadel-tv.pages.dev`.
- **Android / Android TV APK (Capacitor + Media3 ExoPlayer):** See `.github/workflows/build-android-apk.yml` or build locally with JDK 17+ and Android SDK:
  ```bash
  npm run build
  cd apps/web
  npx cap add android
  cp android-native/ExoPlayerPlugin.java android-native/MainActivity.java android/app/src/main/java/com/normandytv/app/
  cp android-native/AndroidManifest.tv.xml android/app/src/main/AndroidManifest.xml
  cp android-native/tv_banner.xml android/app/src/main/res/drawable/
  npx cap sync android
  cd android && ./gradlew assembleDebug
  ```
  Merge `apps/web/android-native/build.gradle.deps.snippet` into `apps/web/android/app/build.gradle` before syncing.

## License
Released under the [MIT License](LICENSE).
