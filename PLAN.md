# photodrop — V1 Implementation Plan

## Context

Greenfield project. Only artifact today is the German design doc `Tech Stack - Fotos.md` plus the decisions captured in `CLAUDE.md`. Goal: a self-hosted, single-night garden-party photo system that runs entirely on one local server-PC — guests send photos via Signal (or a QR web-upload fallback), photos appear on a fullscreen slideshow display and in a self-service smartphone gallery, with admin moderation. No cloud, no Docker.

Two distinct guest-facing surfaces, do not conflate them:
- **Slideshow display** — fullscreen kiosk on the party display. Pure output, **zero interaction**: no buttons, no reporting, no controls. Just shows photos.
- **Guest gallery** (`/g/:token` on the guest's phone) — a tap-to-open **grid gallery, never a slideshow**. One surface that does everything for the guest: manage their own uploads (delete), browse **all** photos, and report others' photos. **All reports originate here** — there is no other report entry point.

Local toolchain confirmed: Node v25, npm 11, `signal-cli` 0.14.5 (homebrew, bundles its own JRE). Docker intentionally avoided per user.

This plan covers V1. V2 items (caption text rendered onto image; backup automation beyond a script) are explicitly out of scope.

## Stack

- **Backend:** Fastify + TypeScript — one process serving REST + WebSocket + static built frontends. Plugins: `@fastify/multipart` (uploads), `@fastify/websocket` (slideshow push), `@fastify/static` (serve SPAs), `@fastify/basic-auth` (admin).
- **DB:** `better-sqlite3` (synchronous, single-host).
- **Images:** `sharp` (resize, thumbnail, EXIF strip).
- **Frontends:** three small Vite + Svelte client SPAs (slideshow, gallery, admin), built to `web/*/dist` and served by Fastify static.
- **Signal:** native `signal-cli` in JSON-RPC daemon mode, spawned as a child process. No Docker.

## Project structure

```
package.json  tsconfig.json  .env.example  .gitignore
src/server/
  index.ts          Fastify bootstrap, route + static registration
  config.ts         loads/validates .env
  db.ts             better-sqlite3 connection + schema/migrate on boot
  image.ts          sharp pipeline (validate, EXIF read, strip, resize, thumb)
  ratelimit.ts      per-guest sliding-window (10/hr default)
  moderation.ts     report insert + threshold auto-hide logic
  ws.ts             slideshow broadcast hub (new-photo / removed-photo)
  ingest/
    types.ts        PhotoIngest interface + shared ingestPhoto() handler
    web.ts          WebUploadIngest (multipart route)
    signal.ts       SignalIngest (signal-cli JSON-RPC child)
  routes/
    upload.ts gallery.ts slideshow.ts admin.ts
web/
  slideshow/  gallery/  admin/   (Vite + Svelte; gallery is the /g/:token view)
data/               gitignored: photos/{guest_token}/{photo_id}.jpg + _thumb.jpg, db.sqlite
scripts/
  register-signal.md  steps to register/link the dedicated number
  backup.sh           optional rsync to USB during party
```

Single npm package; root scripts orchestrate server (tsx/tsc) + the three Vite builds.

## Data model (SQLite)

- **guests** — `token` TEXT PK (UUID), `phone_hash` TEXT UNIQUE NULL (NULL for web-only), `display_name` TEXT NULL (Signal profile name from `envelope.sourceName`, or the optional name a web guest types; self-set/unverified, used only as a friendly label), `source` TEXT ('signal'|'web'), `created_at`, `link_sent_at` NULL.
- **photos** — `id` TEXT PK (UUID), `guest_token` FK, `filename`, `mime`, `width`, `height`, `taken_at` NULL (from EXIF DateTimeOriginal), `created_at`, `status` TEXT ('visible'|'hidden'|'deleted'), `report_count` INTEGER DEFAULT 0 (cached distinct-reporter count, drives visibility tiers), `hidden_reason` NULL.
- **reports** — `id` PK, `photo_id` FK, `reporter_token` FK, `created_at`; UNIQUE(`photo_id`,`reporter_token`) to block double-reporting. No context column — every report comes from the guest gallery.

## Key behaviors

- **Guest identity / link:** `phone_hash = SHA256(salt + phone)`, stored — never cleartext. Token bound to the hash; same sender → same token. Link URL `{PUBLIC_BASE_URL}/g/{token}` contains only the token. Lost link → admin resends from dashboard (no new token).
- **Image pipeline (`image.ts`):** accept jpeg/png/heic/webp; **reject gif + any video** by mime/format. Read EXIF `DateTimeOriginal` → store as `taken_at`. Re-encode with sharp (default drops all metadata → GPS/camera gone), cap long edge (~2560px) and server-side resize if over `MAX_UPLOAD_MB` (20). Write 800px-long-edge thumbnail. Net effect = "strip EXIF, keep date/time": file carries no metadata, date/time lives in DB and drives sort/slideshow.
- **Shared ingest (`ingest/types.ts: ingestPhoto`):** takes `{ senderId, displayName?, buffer, filename }`. Resolve-or-create guest (set `display_name` on create, refresh if it changed and a name is present) → rate-limit check → process image → insert photo → broadcast `new-photo` over WS → if Signal + new guest, reply with link template. Both adapters funnel through this; backend never knows the source.
- **Rate limit:** sliding window, default 10/hr per guest token, `RATE_LIMIT_PER_HOUR` configurable. Over limit → 429 (web) / decline reply (signal).
- **Slideshow (`slideshow.ts` + Svelte):** display-only, no user input of any kind. GET slideshow pool (`status='visible' AND report_count = 0`); WS pushes `new-photo`/`removed-photo` for live add/remove. Client does weighted-random selection (recency-weighted, no immediate repeat), 5–8s per photo, CSS fade-in.
- **Guest gallery (`gallery.ts` + Svelte SPA at `/g/:token`):** smartphone grid (thumbnails, tap → fullscreen). Two parts in one view: (a) **My photos** — this token's uploads, each with a delete button; (b) **All photos** — every gallery-visible photo (`status='visible' AND report_count < 2`), with a report button on photos **not** owned by this token (no report on your own; one report per token per photo). No slideshow behavior here.
- **Moderation (`moderation.ts`):** reports come only from the guest gallery. On report → insert + recompute `report_count` (distinct reporters). Visibility is tiered by count: **1 report → drops out of the slideshow pool** (still in the gallery); **2 reports → drops out of the gallery too**, `status='hidden'`, enters the admin review queue. Each transition pushes WS `removed-photo` to the slideshow as needed. Admin restores (→ `visible`, reset count) or hard-deletes (row + both files).
- **Admin (`admin.ts`, `@fastify/basic-auth` from `.env`):** review queue, browse all, restore, hard-delete, resend guest link, export-all (zip of `data/photos`).

## API surface

- `POST /api/upload` (multipart, optional `?token=`, optional `name` field → `display_name` for web guests) — web ingest.
- `GET /g/:token` (gallery SPA) + `GET /api/g/:token/photos` (returns all gallery-visible photos, each flagged `mine: true|false`) + `DELETE /api/g/:token/photos/:id` (own only).
- `POST /api/g/:token/photos/:id/report` — reporter is the path `:token`; rejects reporting your own photo; idempotent per token.
- `GET /api/slideshow/photos` + `WS /ws/slideshow` (read/push only; no client→server messages).
- Admin (basic auth): `GET /api/admin/queue`, `GET /api/admin/photos`, `POST /api/admin/photos/:id/restore`, `DELETE /api/admin/photos/:id`, `POST /api/admin/guests/:token/resend`, `GET /api/admin/export`.

## Config (`.env`, see `.env.example`)

`PORT`, `PUBLIC_BASE_URL`, `DATA_DIR`, `HASH_SALT`, `ADMIN_USER`, `ADMIN_PASS`, `RATE_LIMIT_PER_HOUR=10`, `MAX_UPLOAD_MB=20`, `IMAGE_MAX_EDGE=2560`, `THUMB_EDGE=800`, `SIGNAL_ENABLED`, `SIGNAL_NUMBER`, `BOT_REPLY_TEMPLATE` (editable, includes the DSGVO/GDPR notice + `{link}` placeholder).

## Signal adapter (`ingest/signal.ts`)

Spawn `signal-cli -a $SIGNAL_NUMBER jsonRpc` (or `daemon --socket`) as a child process; read JSON-RPC `receive` notifications. For each inbound message with image attachments: hash `envelope.sourceNumber` → pass `displayName = envelope.sourceName` (may be empty) into `ingestPhoto` → on new guest reply via `send` with `BOT_REPLY_TEMPLATE`. Ignore stickers/voice/docs/text-only (caption text deferred to V2). Number registration/linking is a one-time manual ops step documented in `scripts/register-signal.md` (uses `signal-cli link` or `register`+`verify` on the dedicated number).

## Build order (milestones)

1. **Scaffold** — package.json, tsconfig, `.env.example`, `.gitignore`, Fastify boot, `db.ts` schema, `config.ts`, `image.ts`.
2. **Web ingest + storage** — `POST /api/upload`, guest/token creation, image pipeline, DB insert. Verify with `curl`.
3. **Slideshow** — pool endpoint + WS + Svelte SPA (weighted random + fade). E2E: upload → live fade-in.
4. **Guest gallery** — `/g/:token` grid SPA: My-photos (delete own) + All-photos (browse) in one view.
5. **Moderation + Admin** — report button on others' photos in the gallery + tiered auto-hide (1→slideshow, 2→gallery) + Admin SPA (queue, browse, restore, hard-delete, resend, export) behind basic auth.
6. **Signal adapter** — `signal-cli` JSON-RPC child behind the ingest interface; register dedicated number; reply with link.
7. **Ops/polish** — kiosk launch script for slideshow, optional `backup.sh`, rate-limit surfacing, EXIF-strip verification.

## Verification

- **Image pipeline:** feed a GPS-tagged JPEG → assert output file has no GPS/camera EXIF (`sharp().metadata()` / `exiftool`), `taken_at` populated in DB, thumbnail ≤800px. Feed a `.gif` and an `.mp4` → both rejected.
- **Web E2E:** `curl -F file=@test.jpg http://localhost:$PORT/api/upload` → returns token + link; open `/slideshow` → photo fades in; open `/g/:token` → see it under My-photos + in All-photos, delete it → leaves slideshow + gallery live.
- **Moderation tiers:** 1 report (from a different token) → photo disappears from the slideshow but still shows in the gallery; a 2nd report from another token → disappears from the gallery and lands in the admin queue; reporting your own photo is rejected; re-reporting from the same token is a no-op. Admin restore brings it back everywhere; hard-delete removes row + files.
- **Rate limit:** 11th upload within an hour for one token → 429.
- **Signal:** register test number, send a photo from a phone → appears in slideshow + bot replies with the gallery link; send a gif → declined.
