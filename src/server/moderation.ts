import { db } from './db.js';
import { getPhoto } from './repo.js';
import { getModerationSettings } from './settings.js';
import { broadcastRemovedPhoto } from './ws.js';

const insertReportStmt = db.prepare(
  `INSERT OR IGNORE INTO reports (photo_id, reporter_token) VALUES (?, ?)`,
);
const countReportsStmt = db.prepare(`SELECT COUNT(*) AS c FROM reports WHERE photo_id = ?`);
const setReportCountStmt = db.prepare(`UPDATE photos SET report_count = ? WHERE id = ?`);
const hideStmt = db.prepare(
  `UPDATE photos SET status = 'hidden', hidden_reason = 'reports' WHERE id = ?`,
);

export type ReportResult =
  | { ok: true; reportCount: number; hidden: boolean }
  | { ok: false; reason: 'not_found' | 'own_photo' | 'not_visible' };

/**
 * Record a gallery report and apply the visibility tiers:
 *   1 report  → drops out of the slideshow pool (still in the gallery)
 *   2 reports → also hidden from the gallery, queued for admin review
 * Idempotent per reporter via the reports UNIQUE constraint.
 */
export function reportPhoto(reporterToken: string, photoId: string): ReportResult {
  const photo = getPhoto(photoId);
  if (!photo || photo.status === 'deleted') return { ok: false, reason: 'not_found' };
  if (photo.status === 'hidden') return { ok: false, reason: 'not_visible' };
  if (photo.guest_token === reporterToken) return { ok: false, reason: 'own_photo' };

  insertReportStmt.run(photoId, reporterToken); // OR IGNORE → one report per token
  const count = (countReportsStmt.get(photoId) as { c: number }).c;
  setReportCountStmt.run(count, photoId);

  const { slideshowReportThreshold, galleryReportThreshold } = getModerationSettings();

  // Tier 1: enough reports → pull it from the slideshow.
  if (count >= slideshowReportThreshold) broadcastRemovedPhoto(photoId);

  // Tier 2: enough reports → hide from the gallery + queue for admin.
  let hidden = false;
  if (count >= galleryReportThreshold) {
    hideStmt.run(photoId);
    hidden = true;
  }

  return { ok: true, reportCount: count, hidden };
}
