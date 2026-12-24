# Citadel TV

Citadel TV is a lean, Apple TV-inspired dark-glass streaming client across four platforms:

- **Web / iOS PWA** — React + Tailwind CSS + HLS.js + Movi WebCodecs
- **Native Android TV** — Dedicated Kotlin + Jetpack Compose + Media3 ExoPlayer app (`apps/android-tv`) engineered for smooth D-pad remote navigation
- **Android Mobile** — Touch-first Capacitor APK (`apps/web`)
- **Windows Desktop** — Native Rust shell (`desktop-rust`, `tao` + `wry`) with embedded MPV D3D11 hardware playback and dynamic loudness normalization

> **Fork-Ready & Zero Secrets Included:** This repository contains no personal Cloudflare IDs, deployment URLs, API keys, signing keystores, or Supabase credentials. Follow **[SELF_HOST.md](SELF_HOST.md)** to deploy your own free instance and build/pair every device just like a full multi-device streaming setup.

---

## Highlights

- **Stremio, Nuvio & Sports Addon Ecosystem** — Standard manifest loader with drag/button reordering, **Configure Addon** links, per-profile addon isolation & selective carry-over between profiles, automatic 6-hour manifest refresh, Title Optimizer cleanup, SubSense subtitles, and Real-Debrid / TorBox stream switching.
- **Personalized "For You" Recommendations Engine** — Custom taste shelves powered by TMDB + optional AI curation, interactive **Pick Favorites** taste picker, Like / Dislike ratings, non-intrusive row dismissal & restore (synced across devices), infinite catalog pagination, franchise **Collections**, and direct **Spin-Offs**.
- **X-Ray & Full IMDb Performer Profiles** — Pause any movie or show to inspect **In This Scene** matches and **Full Cast** using on-device Face-ID / Vision LLM (Web & Desktop) or GPU-surface `PixelCopy` (Android TV). Click any performer to open the full IMDb-style profile (bio, awards, trending rank, popularity sparkline, filterable **Movies & Series** grid, and **Worked With** collaborator timelines) directly **over the paused video**.
- **Rich Subtitles, Smart Audio & Loudness Boost** — Auto-enabled subtitles with customizable background styles (`none`/`semi`/`pill`/`solid`), colors, sizes (`xs`–`xl`), fonts, and edge styles; preferred-language filtering that preserves the title's original language; built-in loudness boost (Web Audio compressor/gain, MPV `dynaudnorm` + normalized stereo downmix, Android TV hardware `LoudnessEnhancer`); and interactive thumbnail seeking across Web and TV.
- **Live TV & Unified Sports Hub** — Curated free public M3U presets (`iptv-org`, `Free-TV/IPTV`, `world_ip_tv`), BYO M3U/Xtream playlists, Kids channel filtering, Live Edge resync, live stream health probing with **Invalid Links** filtering, authentic sport-specific layouts (**Box Scores**, **Stats & Leaders**, **Key Plays**), favorite league memory, and Sports Replays.
- **Ad-Free WeTube** — YouTube theater player with SponsorBlock auto-skip, speed/loop/autoplay-next controls, Kids toggle, per-profile watch history, and optional Google OAuth / Takeout import.
- **Multi-Device Cloud Sync, Encrypted Key Vault & Phone QR Pairing** — Optional Supabase sync for Profiles (including PIN-locked Kids profiles), Watch History (with tombstones), addons, taste profile, and settings. Includes an optional zero-knowledge client-side **AES-256-GCM Encrypted Key Vault** and one-scan **Phone-to-TV QR setup** so you never have to type URLs or API keys on a TV remote.
- **Automated Rolling Releases & In-App Self-Updater** — GitHub Actions workflows build signed Android TV APKs, Android Mobile APKs, and the Windows Rust executable to a rolling `latest` release, allowing in-app SHA-256-verified updates.

---

## Workspace Layout

| Path | Description |
| :--- | :--- |
| `packages/shared` | Shared TypeScript types, Title Optimizer regex engine, M3U/Xtream parser, public IPTV presets, Kids catalog shelves, ESPN summary/standings parser, key vault crypto, and Sports stream matcher. |
| `apps/worker` | Cloudflare Worker backend (Hono + D1 + KV + Workers AI / Gemini / Groq Vision X-Ray + CORS/HLS proxy + Recommendations + ESPN/TheSportsDB + WeTube + QR TV login + Update metadata + Cron M3U health checks). |
| `apps/web` | React + Tailwind CSS + Zustand + HLS.js + Movi WebCodecs frontend, iOS Home Screen PWA, and Capacitor Android Mobile build host. |
| `apps/android-tv` | Native Kotlin + Jetpack Compose + Media3 ExoPlayer Android TV application designed specifically for D-pad remote control. |
| `desktop-rust` | Native Windows desktop shell (`tao` + `wry` + embedded MPV D3D11 + FFmpeg thumbnail/audio support + in-app updater). |
| `apps/transmux` | Optional Node/FFmpeg HLS audio transmux companion server (loopback-only by default) for legacy browser AC3/EAC3/DTS/MKV playback. |
| `supabase/schema.sql` | Optional Postgres schema & Row Level Security (RLS) policies for multi-device cloud sync. |

---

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
3. Build shared types, typecheck, run unit tests, and build the web app:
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

---

## Self-Hosting & Platform Builds

For a complete step-by-step guide covering **Cloudflare Worker (D1/KV)**, **Supabase Cloud Sync**, **Cloudflare Pages + iOS PWA**, **In-App BYOK & Encrypted Key Vault**, **Automated GitHub Releases & Android Signing Secrets**, **Native Android TV APK + Phone QR Pairing**, **Android Mobile APK**, **Windows Rust Desktop EXE**, **WeTube Google OAuth**, and **Browser Audio Transmux**, see **[SELF_HOST.md](SELF_HOST.md)**.

### Quick Build Commands

- **Native Android TV APK (JDK 17+ & Android SDK):**
  ```bash
  cd apps/android-tv
  ./gradlew assembleDebug
  ```
- **Android Mobile APK (Capacitor, JDK 17+ & Android SDK):**
  See `.github/workflows/build-android-apk.yml` or Step 7 of **[SELF_HOST.md](SELF_HOST.md)**.
- **Windows Desktop EXE (Rust):**
  ```bash
  cd desktop-rust
  cargo build --release
  ```
  Outputs `desktop-rust/target/release/citadel-tv.exe` (rename or run directly; see Step 8 of **[SELF_HOST.md](SELF_HOST.md)** for setting your deployed web URL).

---

## License

Released under the [MIT License](LICENSE).
