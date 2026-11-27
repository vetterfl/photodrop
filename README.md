# photodrop

Self-hosted photo system for a single-night garden party. Guests send photos via
**Signal** (or a **QR web-upload** fallback); photos appear on a fullscreen
**slideshow** and in a self-service **smartphone gallery**, with **admin
moderation**. Runs entirely on one local server-PC on the party WiFi — no cloud.
Run it straight with Node, or in a container (see **Docker** below).

See `PLAN.md` for the full architecture and decisions, `CLAUDE.md` for the
binding requirements, and `scripts/register-signal.md` for Signal setup.

## Stack

Fastify + TypeScript backend (REST + WebSocket + static), `node:sqlite` for
metadata, `sharp` for image processing, native `signal-cli` for Signal. Three
Vite + Svelte SPAs (slideshow, gallery, admin).

## Quick start

```bash
npm install
cp .env.example .env      # then edit: HASH_SALT, ADMIN_PASS, PUBLIC_BASE_URL, …
npm run build             # builds the three SPAs
npm start                 # serves everything on PORT (default 3000)
```

For development with hot-reloading frontends, run `npm run dev` (backend) and
`npm run dev` inside a `web/*` folder (Vite dev server, proxies to the backend).

## Docker

```bash
cp .env.example .env      # then edit: HASH_SALT, ADMIN_PASS, PUBLIC_BASE_URL, …
docker compose up -d --build
```

Serves everything on port 3000. Photos + sqlite live in the `photodrop-data`
named volume (the container runs as a non-root user, so a named volume is used
rather than a host bind mount). Export after the party:

```bash
docker compose cp photodrop:/data ./export
```

**Signal is off in the container** (`SIGNAL_ENABLED=false`): `signal-cli` (Java)
is not baked into the image, so the Docker path is web-upload / QR only. For
Signal ingest, run the Node process directly on the host with `signal-cli`
installed (see `scripts/register-signal.md`).

## URLs

| Surface   | URL                                   | Who          |
|-----------|---------------------------------------|--------------|
| Upload    | `http://<server>:3000/`               | guests (QR)  |
| Gallery   | `http://<server>:3000/g/<token>`      | a guest      |
| Slideshow | `http://<server>:3000/slideshow/`     | the display  |
| Admin     | `http://<server>:3000/admin/`         | host (basic auth) |

`<server>` is the server-PC's LAN address — set `PUBLIC_BASE_URL` to match so the
gallery links handed to guests are reachable from their phones.

## On the night

```bash
npm run build && npm start                 # 1. start the server
scripts/kiosk.sh                           # 2. slideshow fullscreen on the display
scripts/backup.sh /Volumes/USB 300         # 3. (optional) mirror photos every 5 min
```

Put up the QR code / poster pointing at `PUBLIC_BASE_URL` (upload) and, if using
Signal, the party Signal number. After the party, grab everything via **Admin →
Export (ZIP)**, then stop the server.

## Behavior notes

- Photos only — **videos and GIFs are rejected**. Images are re-encoded; EXIF
  (GPS, camera) is stripped, but capture date/time is kept in the database.
- Phone numbers are stored **hashed** (SHA-256 + salt), never in cleartext.
- Per-guest rate limit (default 10/hour), set in **Admin → Einstellungen**;
  `RATE_LIMIT_PER_HOUR` only seeds the initial value. The guest list shows
  each guest's uploads in the last hour and flags who is at the limit.
- Reporting (from the gallery): **1 report** hides a photo from the slideshow,
  **2 reports** hide it from the gallery and queue it for admin review.
- **Admin → Design**: color pickers for slideshow/poster and gallery plus a
  custom CSS field, served as `/theme.css` (scope rules with
  `[data-view="slideshow|gallery|poster"]`). The slideshow updates live.
- **Admin → Einstellungen → Neue Party** wipes all photos (incl. files), guests
  and reports after typing a random confirmation code; optionally resets
  settings + design too. Export first if you want to keep anything.

## Tests

```bash
npm run typecheck
npm test
```

## License

Copyright (C) 2026 vetterfl <florian@vetter.is>

photodrop is free software: you can redistribute it and/or modify it under the
terms of the **GNU Affero General Public License v3.0 or later** as published by
the Free Software Foundation. It is distributed WITHOUT ANY WARRANTY; see
[`LICENSE`](LICENSE) for the full text.

In short: you may use, change and share it, including commercially, but if you
run a modified version as a network service, you must offer its complete source
code to the users of that service under the same license.
