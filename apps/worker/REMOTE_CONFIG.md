# Remote presets configuration

The web/desktop/mobile apps fetch public IPTV playlist presets and recommended
sports add-ons from the Worker, so these lists can be changed without rebuilding
or releasing the apps. The built-in defaults in `packages/shared` are only a
fallback when KV has no valid override.

## Endpoints

- `GET /api/config/sports-addons` → `{ addons, source, kvKey }`
- `GET /api/config/public-iptv-presets` → `{ presets, source, kvKey }`
- `GET /api/livetv/public/presets` → `{ presets, source, verifiedCount }`
- `GET /api/livetv/public/channels?preset=<id,id|bundle>` resolves preset IDs
  against the effective (KV or default) preset list.

## KV keys

- Recommended sports add-ons: `config:sports-addons:v1`
- Public IPTV presets: `config:public-iptv-presets:v1`

The KV value may be the raw JSON array or an object wrapper:
`{ "addons": [...] }` / `{ "presets": [...] }`. Invalid entries are ignored; an
empty/invalid override falls back to the built-in defaults.

### Recommended sports add-ons format

```json
{
  "addons": [
    {
      "id": "nuvio-live-sports",
      "name": "Nuvio Live Sports",
      "manifestUrl": "https://nuviosports.xyz/manifest.json",
      "kind": "sports",
      "description": "Live sports events, replays, highlights, and 24/7 channels.",
      "category": "Sports",
      "badge": "Recommended"
    }
  ]
}
```

`kind` defaults to `"sports"` and may be `stremio`, `nuvio`, or `sports`.
`manifestUrl` must be `http(s)://`. Only the manifest URL is stored — catalogs,
replays, and streams are fetched live from the addon.

### Public IPTV preset format

```json
{
  "presets": [
    {
      "id": "iptv-org-sports",
      "name": "Sports FTA",
      "shortName": "Sports FTA",
      "category": "Sports",
      "description": "Public free-to-air sports networks worldwide (iptv-org).",
      "url": "https://iptv-org.github.io/iptv/categories/sports.m3u",
      "kind": "m3u"
    }
  ]
}
```

`kind` is `"m3u"` (requires an http(s) `url`) or `"d1-verified"` (served from
health-checked D1 channels; `url` may be empty). The web Live TV tab renders
whatever presets this endpoint returns and falls back to the shared defaults if
the Worker is unreachable.

Optional `m3u` fields:

- `fallbackUrls`: array of alternate playlist URLs tried in order when `url`
  returns an error, times out, or yields no channels (health-check fallback).
- `epgUrl`: XMLTV guide URL used when the playlist header has no guide URL.
- `includeKeywords`: array of case-insensitive keywords; when present only
  channels whose name, group title, or tvg-id contain one are kept (used by
  `free-tv-sports` to extract sports channels from the Free-TV playlist).

## Updating

Use the Cloudflare KV dashboard for the `CACHE` namespace, or Wrangler:

```powershell
npx wrangler kv key put --binding=CACHE "config:sports-addons:v1" --path=./sports-addons.json --remote
npx wrangler kv key put --binding=CACHE "config:public-iptv-presets:v1" --path=./public-iptv-presets.json --remote
```

To remove an override and return to defaults:

```powershell
npx wrangler kv key delete --binding=CACHE "config:sports-addons:v1" --remote
```
