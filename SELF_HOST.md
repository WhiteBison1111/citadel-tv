# Self-Hosting & Fork Setup Guide (Citadel TV)

This repository is completely fork-friendly and ships with **zero personal account IDs, API keys, or deployment URLs**. You can deploy your own private Citadel TV stack on Cloudflare's free tier in a few minutes.

---

## 1. Deploy Your Own Cloudflare Worker (Backend API)

Install dependencies at the repo root and authenticate Wrangler once:

```bash
npm install
npx wrangler login
```

Create a personal D1 database and KV namespace:

```bash
cd apps/worker
npx wrangler d1 create normandy-tv-db
npx wrangler kv namespace create CACHE
```

Copy `apps/worker/wrangler.example.toml` to `apps/worker/wrangler.toml` (**gitignored** so your IDs are never committed) and paste the returned `database_id` and KV `id`. Then run migrations and deploy:

```bash
npx wrangler d1 migrations apply normandy-tv-db --remote
npx wrangler deploy
```

Wrangler prints your personal Worker URL, for example:
`https://normandy-tv-worker.<your-subdomain>.workers.dev`

### Optional: Worker-Side Secrets
Instead of entering API keys inside the web UI, you can store them as encrypted Worker secrets:

```bash
npx wrangler secret put TMDB_API_KEY
npx wrangler secret put GEMINI_API_KEY
npx wrangler secret put GROQ_API_KEY
```

### Optional: Restrict Access with Cloudflare Access
To keep your personal Worker quota private, protect your `*.workers.dev` hostname using **Cloudflare Zero Trust → Access → Applications** and allow only your own email addresses. No code changes are required.

---

## 2. Deploy the Web Frontend (Cloudflare Pages)

Copy `apps/web/.env.example` to `apps/web/.env` (**gitignored**) and set your Worker URL:

```env
VITE_WORKER_URL=https://normandy-tv-worker.<your-subdomain>.workers.dev
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=
VITE_GOOGLE_CLIENT_ID=
```

Without `VITE_WORKER_URL`, local dev defaults to `http://127.0.0.1:8787`. You can also override your Worker URL at runtime inside **Settings → API Keys & Backend → Bring Your Own Cloudflare Worker**.

Build and deploy to your own Pages project:

```bash
npm run build -w @normandy/shared
npm run build -w @normandy/web
npx wrangler pages deploy apps/web/dist --project-name=<your-pages-project> --branch=main
```

### Automatic Updates
`apps/web/public/_headers` disables aggressive caching for `index.html` and `sw.js`, and the app checks for new builds automatically on load, tab focus, reconnect, and every 30 minutes. Stremio/Nuvio addon manifests auto-refresh on startup and every 6 hours.

---

## 3. In-App BYOK (Bring Your Own Keys)

Any user of your deployment can also enter their own **free** API keys directly in **Settings → API Keys & Backend**:
- **TMDB API Key** — Rich actor bios, episode metadata, awards, and "Worked With" graphs.
- **Vision AI X-Ray Provider** — Local Face-API runs directly in the browser with bundled models; optionally enable Cloudflare Workers AI, **Google Gemini** (AI Studio free tier), **Groq**, or any **OpenAI-compatible** endpoint.

> **Privacy Guarantee:** Keys entered in the UI stay **device-local by default** (`localStorage`) and are sent per-request via HTTP headers (`X-TMDB-Key`, `X-Gemini-Key`, `X-Groq-Key`, etc.). When signed in with Supabase, you can optionally opt into **Encrypted Vault** (zero-knowledge client-side AES-256-GCM with your passphrase) or **Auto-Sync (Private RLS)** to carry TMDB, AI keys, Custom Worker URL, and WeTube Google Client ID across devices. Standalone Debrid tokens and PC-local transmux URLs always stay device-local.

---

## 4. Optional: Multi-Device Cloud Sync (Supabase)

To sync Profiles (including PIN-locked Kids profiles), Watch History, addons, and preferences across Web, iOS PWA, Windows, and Android TV:

1. Create a free Supabase project at https://supabase.com.
2. Open the SQL Editor and execute [`supabase/schema.sql`](supabase/schema.sql).
3. Copy your project URL and anon/publishable key into `apps/web/.env`:
   ```env
   VITE_SUPABASE_URL=https://<your-project>.supabase.co
   VITE_SUPABASE_ANON_KEY=<your-anon-key>
   ```
4. Rebuild and redeploy the frontend.

BYOK API keys and Debrid tokens are intentionally excluded from cloud sync and remain device-local.

---

## 5. Optional: WeTube Google OAuth & Zero-Login Import

Inside the **WeTube** tab, users can connect YouTube in two ways:
- **Zero-Login (No Setup Required):** Paste any public YouTube playlist URL, or import `subscriptions.csv` / `watch-history.json` from Google Takeout.
- **Sign In with Google (YouTube Data API v3):**
  1. In Google Cloud Console, enable **YouTube Data API v3**.
  2. Create an **OAuth 2.0 Client ID (Web application)** and add your Pages origin (e.g., `https://<your-pages-project>.pages.dev`) and `http://localhost:5173` under **Authorized JavaScript origins**.
  3. Set `VITE_GOOGLE_CLIENT_ID` in `apps/web/.env` or paste the Client ID directly in WeTube's **Connect YouTube** modal.

---

## 6. Windows Desktop Shell (Rust + Embedded MPV)

```bash
cd desktop-rust
cargo build --release
```

By default the desktop shell loads `http://localhost:5173`. Point it at your deployed Pages site using either an environment variable or CLI flag:

```powershell
$env:CITADEL_APP_URL = "https://<your-pages-project>.pages.dev"
.\target\release\citadel-desktop.exe
# or:
.\target\release\citadel-desktop.exe --url=https://<your-pages-project>.pages.dev
```

---

## Cloudflare Free Plan Quota Overview

| Resource | Free Tier Limit | Impact on Citadel TV |
| :--- | :--- | :--- |
| **Cloudflare Pages** | Unlimited static requests | Zero cap for static frontend assets |
| **Cloudflare Workers** | 100,000 requests / day | Addon lookups, proxy, WeTube & Sports Hub |
| **Workers KV (`CACHE`)** | 100,000 reads / day, 1,000 writes / day | Caches scoreboards, channels & AI X-Ray hits |
| **D1 Database (`DB`)** | 5M rows read / day, 100k writes / day | Caches actor bios, Worked-With graph & M3U health |
| **Workers AI (`AI`)** | 10,000 Neurons / day | Built-in Vision X-Ray fallback |
| **Direct Video Streams** | Client connects directly on MPV / ExoPlayer | Worker proxy activates only for CORS-blocked web streams |
