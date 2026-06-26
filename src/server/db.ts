import { mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { config } from './config.js';

mkdirSync(config.photosDir, { recursive: true });

export const db = new DatabaseSync(config.dbPath);
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS guests (
    token         TEXT PRIMARY KEY,
    phone_hash    TEXT UNIQUE,
    display_name  TEXT,
    source        TEXT NOT NULL CHECK (source IN ('signal','web')),
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    link_sent_at  TEXT
  );

  CREATE TABLE IF NOT EXISTS photos (
    id            TEXT PRIMARY KEY,
    guest_token   TEXT NOT NULL REFERENCES guests(token),
    filename      TEXT NOT NULL,
    mime          TEXT NOT NULL,
    width         INTEGER,
    height        INTEGER,
    taken_at      TEXT,
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    status        TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','hidden','deleted')),
    report_count  INTEGER NOT NULL DEFAULT 0,
    hidden_reason TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_photos_status ON photos(status);
  CREATE INDEX IF NOT EXISTS idx_photos_guest ON photos(guest_token);

  CREATE TABLE IF NOT EXISTS reports (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    photo_id       TEXT NOT NULL REFERENCES photos(id),
    reporter_token TEXT NOT NULL REFERENCES guests(token),
    created_at     TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (photo_id, reporter_token)
  );

  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

/** SHA-256 of (salt + phone). Never store the raw number. */
export function hashPhone(phone: string): string {
  return createHash('sha256').update(config.hashSalt + phone).digest('hex');
}
