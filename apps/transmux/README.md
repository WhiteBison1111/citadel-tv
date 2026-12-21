# Citadel TV — Browser Audio Transmux Companion

Makes **Dolby Digital (`AC3`)**, **Dolby Digital Plus (`EAC3` / `Atmos`)**, **DTS**, **TrueHD**, and **MKV** streams play with full audio in desktop & mobile browsers (Chrome, Firefox, Safari, iOS) without touching or re-encoding the video stream (`-c:v copy -c:a aac`).

## Option A: Run Directly with Node.js + FFmpeg
Requires **Node 18+** and **`ffmpeg`** / **`ffprobe`** on your `PATH`.

```bash
cd apps/transmux
npm start
```
Default URL: `http://127.0.0.1:11471` (loopback-only by default).

## Option B: Run with Docker Compose (Recommended for 24/7 / VPS / NAS)
```bash
cd apps/transmux
docker compose up -d
```
Docker Compose publishes the port on `127.0.0.1` by default. For LAN/VPS access, change the port mapping to `0.0.0.0:11471:11471` only behind an authenticated HTTPS reverse proxy (the service has no built-in authentication) and add any custom frontend origins to `ALLOWED_ORIGINS`.

## Option C: Use an Existing Stremio Streaming Server
If you already run **Stremio Desktop** or **Stremio Service**, paste `http://127.0.0.1:11470` (or your LAN/HTTPS URL) into Citadel TV. Citadel TV automatically detects Stremio Streaming Server and uses `/hlsv2/.../master.m3u8`.

## Connect in Citadel TV
1. Open **Settings -> Playback** in Citadel TV.
2. Under **Browser Audio Transmux Bridge**, paste your server URL (`http://127.0.0.1:11471` or your HTTPS tunnel/VPS URL).
3. Click **Test Bridge** and leave Mode on **Auto (Dolby / DTS / MKV)**.

> Note: Modern browsers only allow `http://127.0.0.1` from an HTTPS page on the same machine. To use a remote VPS from your deployed frontend, put the companion behind HTTPS with authentication (e.g. Cloudflare Access/Tunnel or Caddy/Nginx reverse proxy). Browser CORS allows localhost, `capacitor://localhost`, and any origin listed in `ALLOWED_ORIGINS` (comma-separated) — set it to your frontend's URL, e.g. `ALLOWED_ORIGINS=https://your-site.pages.dev`.
