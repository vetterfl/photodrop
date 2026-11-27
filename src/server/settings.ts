import { config } from './config.js';
import { db } from './db.js';

export interface PublicSettings {
  projectMotto: string;
  slideshowMinMs: number;
  slideshowMaxMs: number;
  /** Weight ratio between a photo and the next-newer one (1 = uniform random). */
  slideshowRecencyBias: number;
  /** 'random' = recency-weighted draw, 'newest' = newest→oldest in sequence, then wrap. */
  slideshowOrder: 'random' | 'newest';
  /** New arrivals jump the queue and are shown at the next change. */
  slideshowNewFirst: boolean;
  /** Web uploads may skip the name ("Anonym" checkbox on the first visit). */
  allowAnonymous: boolean;
}

export interface ModerationSettings {
  /** report_count at which a photo drops out of the slideshow. */
  slideshowReportThreshold: number;
  /** report_count at which a photo is hidden from the gallery + queued. */
  galleryReportThreshold: number;
}

export interface LimitSettings {
  /** Max photos per guest in the trailing hour; 0 = unlimited. */
  rateLimitPerHour: number;
}

export type AdminSettings = PublicSettings & ModerationSettings & LimitSettings;

/** Defaults seeded on first boot; also the fallback if a row is missing. */
const DEFAULTS: Record<string, string> = {
  project_motto: '',
  slideshow_min_ms: '5000',
  slideshow_max_ms: '8000',
  slideshow_order: 'random',
  slideshow_recency_bias: '0.94',
  slideshow_new_first: '1',
  allow_anonymous: '1',
  slideshow_report_threshold: '1',
  gallery_report_threshold: '2',
  // RATE_LIMIT_PER_HOUR from .env only seeds this; afterwards Admin → Einstellungen wins.
  rate_limit_per_hour: String(config.rateLimitPerHour),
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

const clampFloat = (n: number, lo: number, hi: number, fallback: number): number =>
  Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;

export function getPublicSettings(): PublicSettings {
  const min = clampInt(Number(get('slideshow_min_ms')), 1000, 120000, 5000);
  const maxRaw = clampInt(Number(get('slideshow_max_ms')), 1000, 120000, 8000);
  return {
    projectMotto: get('project_motto'),
    slideshowMinMs: min,
    slideshowMaxMs: Math.max(min, maxRaw),
    slideshowOrder: get('slideshow_order') === 'newest' ? 'newest' : 'random',
    slideshowRecencyBias: clampFloat(Number(get('slideshow_recency_bias')), 0.5, 1, 0.94),
    slideshowNewFirst: get('slideshow_new_first') === '1',
    allowAnonymous: get('allow_anonymous') === '1',
  };
}

/** Report thresholds. Gallery threshold is forced ≥ slideshow threshold. */
export function getModerationSettings(): ModerationSettings {
  const slide = clampInt(Number(get('slideshow_report_threshold')), 1, 1000, 1);
  const gallery = clampInt(Number(get('gallery_report_threshold')), 1, 1000, 2);
  return { slideshowReportThreshold: slide, galleryReportThreshold: Math.max(slide, gallery) };
}

export function getLimitSettings(): LimitSettings {
  return { rateLimitPerHour: clampInt(Number(get('rate_limit_per_hour')), 0, 10000, 10) };
}

export function getAdminSettings(): AdminSettings {
  return { ...getPublicSettings(), ...getModerationSettings(), ...getLimitSettings() };
}

export interface SettingsPatch {
  projectMotto?: string;
  slideshowMinMs?: number;
  slideshowMaxMs?: number;
  slideshowOrder?: 'random' | 'newest';
  slideshowRecencyBias?: number;
  slideshowNewFirst?: boolean;
  allowAnonymous?: boolean;
  slideshowReportThreshold?: number;
  galleryReportThreshold?: number;
  rateLimitPerHour?: number;
}

/** Apply an admin settings update with validation/clamping; returns the new state. */
export function updateSettings(patch: SettingsPatch): AdminSettings {
  if (patch.projectMotto !== undefined) {
    setStmt.run('project_motto', String(patch.projectMotto).slice(0, 120));
  }
  if (patch.slideshowMinMs !== undefined) {
    setStmt.run('slideshow_min_ms', String(clampInt(patch.slideshowMinMs, 1000, 120000, 5000)));
  }
  if (patch.slideshowMaxMs !== undefined) {
    setStmt.run('slideshow_max_ms', String(clampInt(patch.slideshowMaxMs, 1000, 120000, 8000)));
  }
  if (patch.slideshowOrder !== undefined) {
    setStmt.run('slideshow_order', patch.slideshowOrder === 'newest' ? 'newest' : 'random');
  }
  if (patch.slideshowRecencyBias !== undefined) {
    const bias = clampFloat(Number(patch.slideshowRecencyBias), 0.5, 1, 0.94);
    setStmt.run('slideshow_recency_bias', String(Math.round(bias * 100) / 100));
  }
  if (patch.slideshowNewFirst !== undefined) {
    setStmt.run('slideshow_new_first', patch.slideshowNewFirst ? '1' : '0');
  }
  if (patch.allowAnonymous !== undefined) {
    setStmt.run('allow_anonymous', patch.allowAnonymous ? '1' : '0');
  }
  if (patch.slideshowReportThreshold !== undefined) {
    setStmt.run('slideshow_report_threshold', String(clampInt(patch.slideshowReportThreshold, 1, 1000, 1)));
  }
  if (patch.rateLimitPerHour !== undefined) {
    setStmt.run('rate_limit_per_hour', String(clampInt(Number(patch.rateLimitPerHour), 0, 10000, 10)));
  }
  if (patch.galleryReportThreshold !== undefined) {
    setStmt.run('gallery_report_threshold', String(clampInt(patch.galleryReportThreshold, 1, 1000, 2)));
  }
  return getAdminSettings();
}

/** Wipe every setting (incl. theme) back to the defaults. */
export function resetSettings(): void {
  db.exec('DELETE FROM settings');
  seedSettings();
}

// --- theme ---

/** Admin-pickable colors. Keys map to CSS vars: slideBg → --pd-slide-bg. */
export const THEME_DEFAULTS = {
  slideBg: '#141a15',
  slideText: '#f3ede0',
  slideAccent: '#ecb64f',
  slideFrame: '#f7f3ea',
  galleryBg: '#15110f',
  gallerySurface: '#221b19',
  galleryText: '#f4efec',
  galleryAccent: '#ff9d6c',
  galleryAccent2: '#bb4e75',
};

export type ThemeColors = typeof THEME_DEFAULTS;

export interface Theme {
  colors: ThemeColors;
  customCss: string;
}

const HEX = /^#[0-9a-f]{6}$/i;
const MAX_CUSTOM_CSS = 50_000;

export function getTheme(): Theme {
  let stored: Partial<Theme> = {};
  try {
    stored = JSON.parse(get('theme') || '{}');
  } catch {
    /* corrupt row → defaults */
  }
  const colors = { ...THEME_DEFAULTS };
  for (const key of Object.keys(THEME_DEFAULTS) as Array<keyof ThemeColors>) {
    const v = stored.colors?.[key];
    if (typeof v === 'string' && HEX.test(v)) colors[key] = v.toLowerCase();
  }
  return { colors, customCss: typeof stored.customCss === 'string' ? stored.customCss : '' };
}

export interface ThemePatch {
  colors?: Partial<Record<keyof ThemeColors, string>>;
  customCss?: string;
}

/** Merge valid colors / custom CSS into the stored theme; invalid colors are ignored. */
export function updateTheme(patch: ThemePatch): Theme {
  const theme = getTheme();
  for (const key of Object.keys(THEME_DEFAULTS) as Array<keyof ThemeColors>) {
    const v = patch.colors?.[key];
    if (typeof v === 'string' && HEX.test(v)) theme.colors[key] = v.toLowerCase();
  }
  if (patch.customCss !== undefined) theme.customCss = String(patch.customCss).slice(0, MAX_CUSTOM_CSS);
  setStmt.run('theme', JSON.stringify(theme));
  return theme;
}

/** The public /theme.css: color vars on :root, then the admin's custom CSS. */
export function themeCss(): string {
  const { colors, customCss } = getTheme();
  const vars = Object.entries(colors)
    .map(([k, v]) => `  --pd-${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}: ${v};`)
    .join('\n');
  return `/* photodrop theme (Admin → Design) */\n:root {\n${vars}\n}\n\n/* custom CSS */\n${customCss}\n`;
}
