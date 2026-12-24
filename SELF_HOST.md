# Self-Hosting & Multi-Platform Setup Guide (Citadel TV)

This repository is completely fork-friendly and ships with **zero personal account IDs, API keys, signing keystores, or deployment URLs**. Follow these steps to deploy your own private Citadel TV backend and replicate the full multi-platform setup (**Web / iOS PWA**, **Native Android TV**, **Android Mobile**, and **Windows Desktop**).

---

## Prerequisites

- **Git** & **Node.js 20+**
- A free **Cloudflare** account (Worker, D1, KV, Pages, optional Workers AI)
- A free **TMDB API key** (https://www.themoviedb.org/settings/api) — powers metadata, catalogs, collections, spin-offs, cast credits, IMDb actor profiles, and "For You" recommendations
- **Optional:** A free **Supabase** account (https://supabase.com) for multi-device profiles, watch history, addons, taste profile, and encrypted key sync
- **Optional:** A free **Google Gemini** (AI Studio) or **Groq** API key for Vision AI X-Ray and AI-curated recommendation shelves (Cloudflare Workers AI is built in as a free fallback)
- **Optional:** A **Real-Debrid** or **TorBox** token for cached debrid streams (always stays device-local)

Start by **forking** this repository on GitHub (or cloning it to your own repo).

---

## Step 1 — Deploy Your Cloudflare Worker (Backend API)

Install dependencies from the repo root and sign in to Wrangler once:

```bash
npm install
npx wrangler login
```

Create your personal D1 database and KV namespace:

```bash
cd apps/worker
npx wrangler d1 create normandy-tv-db
npx wrangler kv namespace create CACHE
```

Copy `apps/worker/wrangler.example.toml` to `apps/worker/wrangler.toml` (**gitignored** so your personal IDs are never committed), then update:

1. `database_id` under `[[d1_databases]]` with the ID printed by `wrangler d1 create`.
2. `id` under `[[kv_namespaces]]` with the ID printed by `wrangler kv namespace create`.
3. Uncomment and set the optional `[vars]` once you know your URLs:
   - `APP_WEB_URL = "https://<your-pages-project>.pages.dev"` (enables Phone QR TV sign-in approval links)
   - `GITHUB_UPDATE_REPO = "<your-github-username>/citadel-tv"` (points the in-app self-updater at your fork's `latest` GitHub Release)

Apply the database migrations and deploy:

```bash
npx wrangler d1 migrations apply normandy-tv-db --remote
npx wrangler deploy
```

Wrangler prints your Worker URL, for example:
`https://normandy-tv-worker.<your-subdomain>.workers.dev`

Verify it is live by visiting `https://<your-worker-url>/api/health`.

### Optional: Worker-Side Secrets
You can store API keys as encrypted Worker secrets instead of entering them on every device:

```bash
npx wrangler secret put TMDB_API_KEY
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put GROQ_API_KEY
```

### Optional: Restrict Access with Cloudflare Access
To keep your personal Worker quota private, protect your `*.workers.dev` hostname using **Cloudflare Zero Trust → Access → Applications** and allow only your own email addresses.

---

## Step 2 — Optional: Multi-Device Cloud Sync (Supabase)

To sync **Profiles** (including PIN-locked Kids profiles), **Watch History** (with cross-device tombstones), **Addons** (per-profile isolation & carry-over), **Taste Profile** (favorites, likes/dislikes, dismissed rows), and **Settings** across every device:

1. Create a free project at https://supabase.com.
2. Open the **SQL Editor** and run the full contents of [`supabase/schema.sql`](supabase/schema.sql).
   - This creates the sync tables with **Row Level Security (RLS)** so every signed-in user can only read and write their own data.
3. Under **Project Settings → API**, copy your **Project URL** and **Anon / Publishable Key** for Step 3.

---

## Step 3 — Deploy the Web App & iOS PWA (Cloudflare Pages)

Copy `apps/web/.env.example` to `apps/web/.env` (**gitignored**) and fill in your values:

```env
VITE_WORKER_URL=https://normandy-tv-worker.<your-subdomain>.workers.dev
VITE_SUPABASE_URL=https://<your-project>.supabase.co
VITE_SUPABASE_ANON_KEY=<your-anon-or-publishable-key>
VITE_GOOGLE_CLIENT_ID=
```

*(Without `VITE_WORKER_URL`, local dev defaults to `http://127.0.0.1:8787`. Leave Supabase blank if you only want local browser storage.)*

Build and deploy to Cloudflare Pages from the repo root:

```bash
npm run build -w @normandy/shared
npm run build -w @normandy/web
npx wrangler pages deploy apps/web/dist --project-name=<your-pages-project> --branch=main
```

*(If you later change `APP_WEB_URL` in `apps/worker/wrangler.toml`, re-run `npx wrangler deploy` inside `apps/worker`.)*

### Installing on iPhone / iPad (iOS PWA)
1. Open your deployed `https://<your-pages-project>.pages.dev` URL in **Safari**.
2. Tap **Share → Add to Home Screen**.
3. Launch Citadel TV from your Home Screen for full-screen safe-area support, touch-swipe Hero navigation, and WebCodecs / native video playback.

### Automatic Web Updates
`apps/web/public/_headers` disables aggressive caching for `index.html` and `sw.js`, and the app automatically checks for new web builds on load, tab focus, reconnect, and every 30 minutes.

---

## Step 4 — In-App API Keys, Encrypted Vault & Addons

1. Open your deployed Citadel TV web app and go to **Settings → API Keys & Backend**.
2. Confirm your **Worker URL**, and enter your **TMDB API Key** (plus optional **Gemini**, **Groq**, or **OpenAI-compatible** Vision AI keys) if you didn't store them as Worker secrets.
3. If signed in with **Supabase**, choose your preferred key sync mode:
   - **Device-Local Only** — keys never leave the current device.
   - **Encrypted Vault (Recommended)** — client-side zero-knowledge **AES-256-GCM** encryption locked with your passphrase, synced safely across devices.
   - **Auto-Sync (Private RLS)** — syncs directly to your RLS-protected Supabase row.
   - *Standalone Real-Debrid / TorBox tokens and PC-local transmux URLs always stay device-local.*
4. Go to **Settings → Playlists & Add-ons** to install Stremio, Nuvio, and Sports addons:
   - Drag or reorder addons to control stream priority, and use **Configure** to open each addon's own configuration page.
   - Addons can be customized per profile or selectively carried over from your primary profile.
   - Installed manifests auto-refresh on startup and every 6 hours.

---

## Step 5 — Automated GitHub Releases & In-App Self-Updater

This repo includes two GitHub Actions workflows that publish to a rolling **`latest`** GitHub Release:
- `.github/workflows/build-android-apk.yml` — builds **Native Android TV** (`CitadelTV-android-tv.apk`) and **Android Mobile** (`CitadelTV-android-mobile.apk`) plus update metadata JSONs.
- `.github/workflows/build-desktop-windows.yml` — builds **Windows Desktop** (`Citadel-TV-win-x64.exe`) plus `windows-release.json`.

### Add Android Signing Secrets (Recommended for Seamless In-App Updates)
Without a consistent signing keystore, Android forces you to uninstall/reinstall between updates. To generate your own keystore once:

```bash
keytool -genkeypair -v -keystore citadel-release.p12 -storetype PKCS12 \
  -alias citadel -keyalg RSA -keysize 2048 -validity 10000
```

Base64-encode `citadel-release.p12` (**keep it private, never commit it!**) and add these three **Repository Secrets** under **GitHub → Settings → Secrets and variables → Actions → Secrets**:
- `ANDROID_KEYSTORE_BASE64` — single-line base64 string of `citadel-release.p12`
- `ANDROID_KEYSTORE_PASS` — keystore password
- `ANDROID_KEY_PASS` — key password

> **Public vs. Private Forks:**
> - **Public forks (Recommended):** Leave **Repository Variables** empty so your published APKs and EXEs contain **zero personal URLs or keys** — pair devices in seconds using Phone QR setup (Step 6).
> - **Private forks only:** You can optionally set `VITE_WORKER_URL`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_ANON_KEY` under **Actions → Variables** to bake them into the Capacitor mobile APK at build time.

Once the workflows run (or via **Actions → Run workflow**), the in-app updater checks `/api/config/app-update` on your Worker (using `GITHUB_UPDATE_REPO`) and verifies downloads by SHA-256 hash.

---

## Step 6 — Native Android TV App (`apps/android-tv`) & Phone QR Pairing

Citadel TV includes a dedicated native **Kotlin + Jetpack Compose + Media3 ExoPlayer** app built specifically for D-pad remotes (TiVo Stream 4K, Google TV, Nvidia Shield, Fire TV, Android TV).

### Option A: Install from GitHub Releases (Fastest)
Download `CitadelTV-android-tv.apk` from your fork's **`latest`** GitHub Release and sideload it onto your TV (e.g., via Downloader, Send Files to TV, or `adb install -r CitadelTV-android-tv.apk`).

### Option B: Build Locally
Requires **JDK 17+** and the **Android SDK** (`compileSdk 35`):

```bash
cd apps/android-tv
./gradlew assembleDebug
```

*(Outputs `apps/android-tv/app/build/outputs/apk/debug/app-debug.apk`.)*

### Connect Your TV with Phone QR Pairing (No Remote Typing!)
1. On your **phone or web browser**, make sure you are signed in to your Citadel TV instance.
2. On the **TV app**, open **Profiles → Connect via QR**.
3. Scan the TV's QR code with your phone's camera (or use your phone app's scanner) and tap **Approve**.
4. Your **Worker URL**, **Supabase session**, **profiles**, **addons**, **preferences**, and optional **synced keys** transfer securely via E2E encryption — no typing on a remote required.

*(After setup, check **Settings → About & Updates** on TV to pull future APK updates directly in-app.)*

---

## Step 7 — Android Mobile App (Capacitor)

### Option A: Install from GitHub Releases
Download `CitadelTV-android-mobile.apk` from your fork's **`latest`** GitHub Release and install it on your Android phone/tablet.

### Option B: Build Locally
Requires **JDK 17+** and the **Android SDK**:

```bash
npm run build -w @normandy/shared
VITE_APP_VARIANT=mobile npm run build -w @normandy/web
cd apps/web
npx cap add android
```

Follow the resource/plugin copy steps in `.github/workflows/build-android-apk.yml` (copies `android-native/*`, icons, `AndroidManifest.mobile.xml`, and Media3 FFmpeg dependencies), then run:

```bash
npx cap sync android
cd android && ./gradlew assembleDebug
```

Pair the mobile app with your existing account via **Profiles → Sign In** or **QR Setup**.

---

## Step 8 — Windows Desktop App (Rust + Embedded MPV)

The Windows shell wraps your deployed Citadel TV web app inside a fast native WebView2 window (`tao` + `wry`) with **embedded GPU MPV D3D11 playback**, dynamic audio loudness normalization (`dynaudnorm`), FFmpeg thumbnail scrubbing, and in-app self-updates.

### Option A: Download from GitHub Releases
Download `Citadel-TV-win-x64.exe` from your fork's **`latest`** GitHub Release.

### Option B: Build Locally (Requires Rust Stable)
```bash
cd desktop-rust
cargo build --release
```
*(Outputs `desktop-rust/target/release/citadel-tv.exe`.)*

### Point the Desktop App at Your Deployed Web URL
The EXE resolves which web URL to load in this order:
1. CLI flag: `Citadel-TV-win-x64.exe --url=https://<your-pages-project>.pages.dev`
2. Environment variable: `$env:CITADEL_APP_URL = "https://<your-pages-project>.pages.dev"`
3. Text file named **`citadel-app-url.txt`** placed right beside the EXE containing a single line: `https://<your-pages-project>.pages.dev`
4. Fallback: `http://localhost:5173` (local dev)

For hardware MPV playback and thumbnail scrubbing, ensure **MPV** (`libmpv-2.dll` / `mpv.exe`) and **`ffmpeg`** are installed on your `PATH` (or placed alongside the EXE).

---

## Step 9 — Optional Integrations

### WeTube Google OAuth & Takeout Import
Inside the **WeTube** tab you can connect YouTube two ways:
- **Zero-Login (No Setup Required):** Paste any public YouTube playlist URL, or import `subscriptions.csv` / `watch-history.json` from Google Takeout.
- **Sign In with Google (YouTube Data API v3):**
  1. In Google Cloud Console, enable **YouTube Data API v3**.
  2. Create an **OAuth 2.0 Client ID (Web application)** and add your Pages origin (`https://<your-pages-project>.pages.dev`) and `http://localhost:5173` under **Authorized JavaScript origins**.
  3. Set `VITE_GOOGLE_CLIENT_ID` in `apps/web/.env` or paste the Client ID directly in WeTube's **Connect YouTube** modal.

### Optional Browser Audio Transmux Companion (`apps/transmux`)
If you watch AC3 / EAC3 / DTS / MKV streams in desktop/mobile browsers (without the Windows MPV app), see [`apps/transmux/README.md`](apps/transmux/README.md) to run a local Node/FFmpeg or Docker transmux bridge (`http://127.0.0.1:11471`), or point Citadel TV at an existing Stremio Streaming Server (`http://127.0.0.1:11470`).

---

## Cloudflare Free Plan Quota Overview

| Resource | Free Tier Limit | Impact on Citadel TV |
| :--- | :--- | :--- |
| **Cloudflare Pages** | Unlimited static requests | Zero cap for frontend assets |
| **Cloudflare Workers** | 100,000 requests / day | Addon lookups, recommendations, proxy, WeTube & Sports Hub |
| **Workers KV (`CACHE`)** | 100,000 reads / day, 1,000 writes / day | Caches scoreboards, channels, recommendations & X-Ray hits |
| **D1 Database (`DB`)** | 5M rows read / day, 100k writes / day | Caches actor bios, Worked-With graph & M3U health |
| **Workers AI (`AI`)** | 10,000 Neurons / day | Built-in Vision X-Ray & recommendation fallback |
| **Direct Video Streams** | Client connects directly on MPV / ExoPlayer | Worker proxy activates only for CORS-blocked web streams |
