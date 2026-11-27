import { resolve } from 'node:path';
import { config as loadEnv } from 'dotenv';

loadEnv();

function str(key: string, fallback?: string): string {
  const v = process.env[key];
  if (v === undefined || v === '') {
    if (fallback !== undefined) return fallback;
    throw new Error(`Missing required env var: ${key}`);
  }
  return v;
}

function int(key: string, fallback: number): number {
  const v = process.env[key];
  if (v === undefined || v === '') return fallback;
  const n = Number.parseInt(v, 10);
  if (Number.isNaN(n)) throw new Error(`Env var ${key} must be an integer, got "${v}"`);
  return n;
}

function bool(key: string, fallback: boolean): boolean {
  const v = process.env[key];
  if (v === undefined || v === '') return fallback;
  return v === 'true' || v === '1';
}

const dataDir = resolve(str('DATA_DIR', './data'));

export const config = {
  port: int('PORT', 3000),
  publicBaseUrl: str('PUBLIC_BASE_URL', 'http://localhost:3000').replace(/\/$/, ''),
  dataDir,
  photosDir: resolve(dataDir, 'photos'),
  dbPath: resolve(dataDir, 'db.sqlite'),

  hashSalt: str('HASH_SALT'),

  adminUser: str('ADMIN_USER', 'admin'),
  adminPass: str('ADMIN_PASS'),

  rateLimitPerHour: int('RATE_LIMIT_PER_HOUR', 10),
  maxUploadBytes: int('MAX_UPLOAD_MB', 20) * 1024 * 1024,
  imageMaxEdge: int('IMAGE_MAX_EDGE', 2560),
  thumbEdge: int('THUMB_EDGE', 800),

  signalEnabled: bool('SIGNAL_ENABLED', false),
  signalNumber: str('SIGNAL_NUMBER', ''),
  signalCliPath: str('SIGNAL_CLI_PATH', 'signal-cli'),

  botReplyTemplate: str(
    'BOT_REPLY_TEMPLATE',
    'Hi! Your photo gallery: {link}',
  ),
  botRateLimitTemplate: str(
    'BOT_RATE_LIMIT_TEMPLATE',
    'Du hast das Limit von {limit} Fotos pro Stunde erreicht, {count} Foto(s) wurden nicht übernommen. Versuch es in ca. {minutes} Min. nochmal. Deine Galerie: {link}',
  ),
} as const;

export type Config = typeof config;
