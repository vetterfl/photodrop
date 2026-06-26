import { db } from './db.js';

export interface PublicSettings {
  projectName: string;
  projectMotto: string;
  slideshowMinMs: number;
  slideshowMaxMs: number;
}

export interface ModerationSettings {
  /** report_count at which a photo drops out of the slideshow. */
  slideshowReportThreshold: number;
  /** report_count at which a photo is hidden from the gallery + queued. */
  galleryReportThreshold: number;
}

export type AdminSettings = PublicSettings & ModerationSettings;

/** Defaults seeded on first boot; also the fallback if a row is missing. */
const DEFAULTS: Record<string, string> = {
  project_name: 'photodrop',
  project_motto: '',
  slideshow_min_ms: '5000',
  slideshow_max_ms: '8000',
  slideshow_report_threshold: '1',
  gallery_report_threshold: '2',
};

const getStmt = db.prepare('SELECT value FROM settings WHERE key = ?');
const setStmt = db.prepare(
  `INSERT INTO settings (key, value) VALUES (?, ?)
   ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
);

export function seedSettings(): void {
  for (const [key, value] of Object.entries(DEFAULTS)) {
    if (!getStmt.get(key)) setStmt.run(key, value);
  }
}

function get(key: string): string {
  const row = getStmt.get(key) as { value: string } | undefined;
  return row?.value ?? DEFAULTS[key] ?? '';
}

const clampInt = (n: number, lo: number, hi: number, fallback: number): number =>
  Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : fallback;

export function getPublicSettings(): PublicSettings {
  const min = clampInt(Number(get('slideshow_min_ms')), 1000, 120000, 5000);
  const maxRaw = clampInt(Number(get('slideshow_max_ms')), 1000, 120000, 8000);
  return {
    projectName: get('project_name'),
    projectMotto: get('project_motto'),
    slideshowMinMs: min,
    slideshowMaxMs: Math.max(min, maxRaw),
  };
}

/** Report thresholds. Gallery threshold is forced ≥ slideshow threshold. */
export function getModerationSettings(): ModerationSettings {
  const slide = clampInt(Number(get('slideshow_report_threshold')), 1, 1000, 1);
  const gallery = clampInt(Number(get('gallery_report_threshold')), 1, 1000, 2);
  return { slideshowReportThreshold: slide, galleryReportThreshold: Math.max(slide, gallery) };
}

export function getAdminSettings(): AdminSettings {
  return { ...getPublicSettings(), ...getModerationSettings() };
}

export interface SettingsPatch {
  projectName?: string;
  projectMotto?: string;
  slideshowMinMs?: number;
  slideshowMaxMs?: number;
  slideshowReportThreshold?: number;
  galleryReportThreshold?: number;
}

/** Apply an admin settings update with validation/clamping; returns the new state. */
export function updateSettings(patch: SettingsPatch): AdminSettings {
  if (patch.projectName !== undefined) {
    setStmt.run('project_name', String(patch.projectName).slice(0, 60).trim() || 'photodrop');
  }
  if (patch.projectMotto !== undefined) {
    setStmt.run('project_motto', String(patch.projectMotto).slice(0, 120));
  }
  if (patch.slideshowMinMs !== undefined) {
    setStmt.run('slideshow_min_ms', String(clampInt(patch.slideshowMinMs, 1000, 120000, 5000)));
  }
  if (patch.slideshowMaxMs !== undefined) {
    setStmt.run('slideshow_max_ms', String(clampInt(patch.slideshowMaxMs, 1000, 120000, 8000)));
  }
  if (patch.slideshowReportThreshold !== undefined) {
    setStmt.run('slideshow_report_threshold', String(clampInt(patch.slideshowReportThreshold, 1, 1000, 1)));
  }
  if (patch.galleryReportThreshold !== undefined) {
    setStmt.run('gallery_report_threshold', String(clampInt(patch.galleryReportThreshold, 1, 1000, 2)));
  }
  return getAdminSettings();
}
