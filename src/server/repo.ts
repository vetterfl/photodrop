import { randomUUID } from 'node:crypto';
import { db, hashPhone } from './db.js';
import { getModerationSettings } from './settings.js';

export interface GuestRow {
  token: string;
  phone_hash: string | null;
  display_name: string | null;
  source: 'signal' | 'web';
  created_at: string;
  link_sent_at: string | null;
}

export interface PhotoRow {
  id: string;
  guest_token: string;
  filename: string;
  mime: string;
  width: number | null;
  height: number | null;
  taken_at: string | null;
  created_at: string;
  status: 'visible' | 'hidden' | 'deleted';
  report_count: number;
  hidden_reason: string | null;
}

// --- guests ---

const insertGuestStmt = db.prepare(
  `INSERT INTO guests (token, phone_hash, display_name, source) VALUES (?, ?, ?, ?)`,
);
const getGuestByTokenStmt = db.prepare(`SELECT * FROM guests WHERE token = ?`);
const getGuestByHashStmt = db.prepare(`SELECT * FROM guests WHERE phone_hash = ?`);
const updateGuestNameStmt = db.prepare(`UPDATE guests SET display_name = ? WHERE token = ?`);
const markLinkSentStmt = db.prepare(
  `UPDATE guests SET link_sent_at = datetime('now') WHERE token = ?`,
);

export function getGuestByToken(token: string): GuestRow | undefined {
  return getGuestByTokenStmt.get(token) as GuestRow | undefined;
}

export function getGuestByPhoneHash(hash: string): GuestRow | undefined {
  return getGuestByHashStmt.get(hash) as GuestRow | undefined;
}

export function createGuest(
  source: 'signal' | 'web',
  phoneHash: string | null,
  displayName: string | null,
): GuestRow {
  const token = randomUUID();
  insertGuestStmt.run(token, phoneHash, displayName, source);
  return getGuestByToken(token)!;
}

/** Set display_name only when we have a non-empty value and it changed. */
export function refreshDisplayName(guest: GuestRow, name: string | undefined): void {
  const trimmed = name?.trim();
  if (trimmed && trimmed !== guest.display_name) {
    updateGuestNameStmt.run(trimmed, guest.token);
    guest.display_name = trimmed;
  }
}

export function markLinkSent(token: string): void {
  markLinkSentStmt.run(token);
}

/** Resolve a Signal sender (by hashed phone) to a guest, creating one if new. */
export function getOrCreateSignalGuest(
  phone: string,
  displayName: string | undefined,
): { guest: GuestRow; isNew: boolean } {
  const hash = hashPhone(phone);
  const existing = getGuestByPhoneHash(hash);
  if (existing) {
    refreshDisplayName(existing, displayName);
    return { guest: existing, isNew: false };
  }
  return { guest: createGuest('signal', hash, displayName?.trim() || null), isNew: true };
}

// --- photos ---

const insertPhotoStmt = db.prepare(
  `INSERT INTO photos (id, guest_token, filename, mime, width, height, taken_at)
   VALUES (?, ?, ?, ?, ?, ?, ?)`,
);
const getPhotoStmt = db.prepare(`SELECT * FROM photos WHERE id = ?`);
const countRecentPhotosStmt = db.prepare(
  `SELECT COUNT(*) AS c FROM photos
   WHERE guest_token = ? AND created_at >= datetime('now', ?)`,
);

export interface NewPhoto {
  id: string;
  guestToken: string;
  filename: string;
  mime: string;
  width: number;
  height: number;
  takenAt: string | null;
}

export function insertPhoto(p: NewPhoto): PhotoRow {
  insertPhotoStmt.run(p.id, p.guestToken, p.filename, p.mime, p.width, p.height, p.takenAt);
  return getPhotoStmt.get(p.id) as unknown as PhotoRow;
}

export function getPhoto(id: string): PhotoRow | undefined {
  return getPhotoStmt.get(id) as PhotoRow | undefined;
}

/** Count of photos this guest created within the trailing window (e.g. '-1 hour'). */
export function countRecentPhotos(guestToken: string, window = '-1 hour'): number {
  const row = countRecentPhotosStmt.get(guestToken, window) as { c: number };
  return row.c;
}

const oldestRecentPhotoStmt = db.prepare(
  `SELECT (julianday(MIN(created_at)) + 1.0 / 24 - julianday('now')) * 1440 AS mins
   FROM photos WHERE guest_token = ? AND created_at >= datetime('now', '-1 hour')`,
);

/** Minutes until the oldest photo in the guest's trailing hour drops out (≥ 1). */
export function minutesUntilSlotFree(guestToken: string): number {
  const row = oldestRecentPhotoStmt.get(guestToken) as { mins: number | null };
  return Math.max(1, Math.ceil(row.mins ?? 1));
}

export interface SlideshowPhotoRow extends PhotoRow {
  display_name: string | null;
}

const slideshowPoolStmt = db.prepare(
  `SELECT p.*, g.display_name FROM photos p
   JOIN guests g ON g.token = p.guest_token
   WHERE p.status = 'visible' AND p.report_count < ?
   ORDER BY p.created_at ASC`,
);
const slideshowPhotoStmt = db.prepare(
  `SELECT p.*, g.display_name FROM photos p
   JOIN guests g ON g.token = p.guest_token
   WHERE p.id = ?`,
);

/** Photos eligible for the slideshow: visible and under the slideshow report threshold. */
export function getSlideshowPool(): SlideshowPhotoRow[] {
  const { slideshowReportThreshold } = getModerationSettings();
  return slideshowPoolStmt.all(slideshowReportThreshold) as unknown as SlideshowPhotoRow[];
}

/** Single photo joined with its guest's display name (for live broadcasts). */
export function getSlideshowPhoto(id: string): SlideshowPhotoRow | undefined {
  return slideshowPhotoStmt.get(id) as unknown as SlideshowPhotoRow | undefined;
}

const galleryPoolStmt = db.prepare(
  `SELECT * FROM photos
   WHERE status = 'visible' AND report_count < ?
   ORDER BY created_at DESC`,
);

/** Photos visible in the guest gallery (drop out at the gallery report threshold). */
export function getGalleryPool(): PhotoRow[] {
  const { galleryReportThreshold } = getModerationSettings();
  return galleryPoolStmt.all(galleryReportThreshold) as unknown as PhotoRow[];
}

const markPhotoDeletedStmt = db.prepare(
  `UPDATE photos SET status = 'deleted' WHERE id = ?`,
);

export function markPhotoDeleted(id: string): void {
  markPhotoDeletedStmt.run(id);
}

// --- admin / moderation ---

export interface AdminPhotoRow extends PhotoRow {
  display_name: string | null;
}

const reviewQueueStmt = db.prepare(
  `SELECT p.*, g.display_name FROM photos p
   JOIN guests g ON g.token = p.guest_token
   WHERE p.report_count >= 1 AND p.status != 'deleted'
   ORDER BY p.report_count DESC, p.created_at DESC`,
);
const allPhotosStmt = db.prepare(
  `SELECT p.*, g.display_name FROM photos p
   JOIN guests g ON g.token = p.guest_token
   WHERE p.status != 'deleted'
   ORDER BY p.created_at DESC`,
);

export function getReviewQueue(): AdminPhotoRow[] {
  return reviewQueueStmt.all() as unknown as AdminPhotoRow[];
}

export function getAllPhotosAdmin(): AdminPhotoRow[] {
  return allPhotosStmt.all() as unknown as AdminPhotoRow[];
}

const restorePhotoStmt = db.prepare(
  `UPDATE photos SET status = 'visible', report_count = 0, hidden_reason = NULL WHERE id = ?`,
);
const deleteReportsStmt = db.prepare(`DELETE FROM reports WHERE photo_id = ?`);
const deletePhotoRowStmt = db.prepare(`DELETE FROM photos WHERE id = ?`);

/** Clear reports and make a photo visible again. */
export function restorePhoto(id: string): void {
  deleteReportsStmt.run(id);
  restorePhotoStmt.run(id);
}

/** Permanently remove a photo's reports + row. Returns the row (for file cleanup). */
export function hardDeletePhoto(id: string): PhotoRow | undefined {
  const photo = getPhoto(id);
  if (!photo) return undefined;
  deleteReportsStmt.run(id);
  deletePhotoRowStmt.run(id);
  return photo;
}

/**
 * Fresh party: drop every report, photo and guest row in one transaction.
 * Settings are untouched. Returns what was removed (files are the caller's job).
 */
export function resetPartyData(): { photos: number; guests: number } {
  const photos = (db.prepare('SELECT COUNT(*) AS c FROM photos').get() as { c: number }).c;
  const guests = (db.prepare('SELECT COUNT(*) AS c FROM guests').get() as { c: number }).c;
  db.exec('BEGIN');
  try {
    db.exec('DELETE FROM reports; DELETE FROM photos; DELETE FROM guests;');
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { photos, guests };
}

// --- statistics ---

export interface Stats {
  photos: { visible: number; hidden: number; deleted: number; active: number };
  guests: { total: number; signal: number; web: number };
  reports: number;
  lastHour: number;
}

const photoStatusCountsStmt = db.prepare(
  `SELECT status, COUNT(*) AS c FROM photos GROUP BY status`,
);
const guestSourceCountsStmt = db.prepare(
  `SELECT source, COUNT(*) AS c FROM guests GROUP BY source`,
);
const reportTotalStmt = db.prepare(`SELECT COUNT(*) AS c FROM reports`);
const photosLastHourStmt = db.prepare(
  `SELECT COUNT(*) AS c FROM photos
   WHERE status != 'deleted' AND created_at >= datetime('now', '-1 hour')`,
);

export function getStats(): Stats {
  const photos = { visible: 0, hidden: 0, deleted: 0, active: 0 };
  for (const row of photoStatusCountsStmt.all() as Array<{ status: string; c: number }>) {
    if (row.status === 'visible') photos.visible = row.c;
    else if (row.status === 'hidden') photos.hidden = row.c;
    else if (row.status === 'deleted') photos.deleted = row.c;
  }
  photos.active = photos.visible + photos.hidden;

  const guests = { total: 0, signal: 0, web: 0 };
  for (const row of guestSourceCountsStmt.all() as Array<{ source: string; c: number }>) {
    if (row.source === 'signal') guests.signal = row.c;
    else if (row.source === 'web') guests.web = row.c;
  }
  guests.total = guests.signal + guests.web;

  return {
    photos,
    guests,
    reports: (reportTotalStmt.get() as { c: number }).c,
    lastHour: (photosLastHourStmt.get() as { c: number }).c,
  };
}

export interface GuestStatRow {
  token: string;
  display_name: string | null;
  source: 'signal' | 'web';
  created_at: string;
  link_sent_at: string | null;
  photo_count: number;
  /** Uploads in the trailing hour, counted like the rate limit (incl. self-deleted). */
  last_hour: number;
}

const guestsWithCountsStmt = db.prepare(
  `SELECT g.token, g.display_name, g.source, g.created_at, g.link_sent_at,
          COALESCE(SUM(CASE WHEN p.status != 'deleted' THEN 1 ELSE 0 END), 0) AS photo_count,
          COALESCE(SUM(CASE WHEN p.created_at >= datetime('now', '-1 hour') THEN 1 ELSE 0 END), 0) AS last_hour
   FROM guests g
   LEFT JOIN photos p ON p.guest_token = g.token
   GROUP BY g.token
   ORDER BY photo_count DESC, g.created_at DESC`,
);

/** All registered guests (clients) with their non-deleted photo counts. */
export function getGuestsWithCounts(): GuestStatRow[] {
  return guestsWithCountsStmt.all() as unknown as GuestStatRow[];
}

const guestPhotosStmt = db.prepare(`SELECT * FROM photos WHERE guest_token = ?`);
const deleteReportsByReporterStmt = db.prepare(`DELETE FROM reports WHERE reporter_token = ?`);
const deleteGuestStmt = db.prepare(`DELETE FROM guests WHERE token = ?`);
const reportedPhotoIdsStmt = db.prepare(`SELECT DISTINCT photo_id FROM reports WHERE reporter_token = ?`);
const countPhotoReportsStmt = db.prepare(`SELECT COUNT(*) AS c FROM reports WHERE photo_id = ?`);
const setReportCountStmt = db.prepare(`UPDATE photos SET report_count = ? WHERE id = ?`);
const unhideStmt = db.prepare(
  `UPDATE photos SET status = 'visible', hidden_reason = NULL WHERE id = ? AND status = 'hidden'`,
);

export interface DeleteGuestResult {
  deletedPhotos: PhotoRow[];
  /** Photos that became slideshow-eligible again after this guest's reports went away. */
  reAddIds: string[];
}

/**
 * Permanently remove a guest and everything tied to them: their photos (rows +
 * reports on those photos) and any reports they filed. Reports they filed on
 * *other* people's photos are removed too, and those photos' cached report_count
 * is recomputed (un-hiding / re-adding to the slideshow as the count drops).
 * Single transaction, FK-safe ordering.
 */
export function deleteGuest(token: string): DeleteGuestResult {
  const photos = guestPhotosStmt.all(token) as unknown as PhotoRow[];
  const deletedIds = new Set(photos.map((p) => p.id));
  const affected = (reportedPhotoIdsStmt.all(token) as Array<{ photo_id: string }>)
    .map((r) => r.photo_id)
    .filter((id) => !deletedIds.has(id));
  const reAddIds: string[] = [];

  db.exec('BEGIN');
  try {
    deleteReportsByReporterStmt.run(token); // reports this guest filed on others
    for (const p of photos) {
      deleteReportsStmt.run(p.id); // reports on this guest's photos
      deletePhotoRowStmt.run(p.id);
    }
    deleteGuestStmt.run(token);

    for (const id of affected) {
      const c = (countPhotoReportsStmt.get(id) as { c: number }).c;
      setReportCountStmt.run(c, id);
      if (c < 2) unhideStmt.run(id); // back into the gallery
      const ph = getPhoto(id);
      if (ph && ph.status === 'visible' && c === 0) reAddIds.push(id); // back on the slideshow
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { deletedPhotos: photos, reAddIds };
}
