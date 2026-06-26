# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Status: pre-implementation

No code exists yet. The repo currently holds a single design doc, `Tech Stack - Fotos.md` (German), which is the source of truth for architecture and decisions. There is no package manager, build system, or test setup chosen on disk — set these up as part of the first implementation, then document the build/lint/test commands here.

## What this is

**photodrop** — a photo-sharing system for a one-night garden party. Guests send photos via Signal (or a web upload fallback); photos appear on a fullscreen slideshow display and in a self-service per-guest gallery. Runs entirely on one local server-PC on the party WiFi — no cloud. Likely co-hosted with a separate music-server setup (see the `[[Tech Stack]]` music doc referenced in the design).

## Architecture (six logical components)

1. **Messaging Bridge** — receives photos via `signal-cli`, hands them to the Backend.
2. **Backend** — stores photos to local disk, manages guest mapping + link tokens, serves APIs.
3. **Slideshow-View** — fullscreen kiosk webview on the display, cycles all visible photos, live-updates via WebSocket.
4. **Gallery-View (guest)** — phone browser; guest sees/deletes own photos and can report others'.
5. **Admin-UI** — moderation review queue, browse all photos, hard-delete, resend guest links.
6. **Storage** — local filesystem for files + SQLite for metadata.

Data flow: `Guest phone → Signal → Bridge → Backend(+SQLite) → {Slideshow, Gallery, Admin}`. Files at `/photos/{guest-token}/{photo-id}.{ext}`.

Proposed stack (from the doc, not yet committed to): Node.js + SvelteKit/Vanilla + SQLite, hosted on the same laptop as the music server. Confirm before building.

## Binding decisions

These resolve the design doc's open questions — treat as requirements, not suggestions:

- **Ingest:** Signal (`signal-cli`) as the core path **plus** a native web-upload fallback (QR code). No WhatsApp (too fragile for one night), no Telegram.
- **Signal number:** a dedicated number for this service, not Florian's personal one.
- **Display:** slideshow gets its own display, separate from the music display.
- **Guest identity:** phone number hashed (SHA-256 + salt) and **stored persistently** — never store the number in cleartext. Map `hash(phone) ↔ guest_token (UUID)`. Link URLs contain only the token.
- **Lost link:** token stays bound to the sender's phone number; admin resends a new link manually from the Admin-UI.
- **EXIF:** strip GPS + camera model, **keep date/time**.
- **Media types:** photos only — reject videos and GIFs.
- **Rate limit:** configurable, default **10 photos/hour** per guest.
- **Slideshow order:** weighted random — newer photos favored, older stay in the pool. Hidden/deleted photos removed from the pool live. ~5–8s per photo, fade-in on new arrivals.
- **Moderation:** report threshold auto-hides — **1 report on the slideshow, 2 in the gallery** — then it lands in the Admin review queue. Admin either confirms (hard-delete) or restores.
- **Admin auth:** hardcoded login via `.env`.
- **Config in `.env`:** the bot reply / link template (incl. the DSGVO/GDPR notice) must be editable via config or `.env`.
- **Lifecycle:** no auto-delete — the system is shut down after the party; Florian keeps a manual export. Backup during the party is an optional nice-to-have, probably a sync script.

## Out of scope for V1 (V2 TODOs)

- Rendering guest-supplied caption text onto the photo image.
- Backup/sync automation beyond an optional script.

## Working with the design doc

`Tech Stack - Fotos.md` is an Obsidian note: `[[wikilinks]]` point to sibling notes in Florian's vault that are **not** in this repo. The indented sub-bullets under "Offene Fragen" are Florian's answers — the source of the binding decisions above. If a new decision is made, update both that doc and this file.
