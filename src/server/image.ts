import { mkdir, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp, { type Metadata } from 'sharp';
import exifReader from 'exif-reader';
import { config } from './config.js';

/** Full + thumbnail file paths for a stored photo. */
export function photoFilePaths(guestToken: string, filename: string): { full: string; thumb: string } {
  const dir = join(config.photosDir, guestToken);
  const thumbName = filename.replace(/\.jpg$/, '_thumb.jpg');
  return { full: join(dir, filename), thumb: join(dir, thumbName) };
}

/** Best-effort removal of a photo's full + thumbnail files. */
export async function removeStoredPhoto(guestToken: string, filename: string): Promise<void> {
  const { full, thumb } = photoFilePaths(guestToken, filename);
  await Promise.allSettled([rm(full, { force: true }), rm(thumb, { force: true })]);
}

/** Delete every stored photo (all guest folders); the photos dir itself stays. */
export async function removeAllStoredPhotos(): Promise<void> {
  const entries = await readdir(config.photosDir).catch(() => []);
  await Promise.allSettled(entries.map((e) => rm(join(config.photosDir, e), { recursive: true, force: true })));
}

/** sharp formats we accept. gif is deliberately excluded; video never decodes here. */
const ALLOWED = new Set(['jpeg', 'png', 'webp', 'heif']);

export class UnsupportedMediaError extends Error {
  constructor(public readonly detail: string) {
    super(`Unsupported media: ${detail}`);
    this.name = 'UnsupportedMediaError';
  }
}

export interface ProcessedPhoto {
  filename: string; // e.g. "{photoId}.jpg"
  mime: string;
  width: number;
  height: number;
  takenAt: string | null; // ISO string from EXIF DateTimeOriginal, or null
}

function readTakenAt(exif: Buffer | undefined): string | null {
  if (!exif) return null;
  try {
    const parsed = exifReader(exif);
    const dt = parsed.Photo?.DateTimeOriginal ?? parsed.Image?.DateTime;
    if (dt instanceof Date && !Number.isNaN(dt.getTime())) return dt.toISOString();
  } catch {
    // unreadable EXIF — not fatal, just drop the timestamp
  }
  return null;
}

/**
 * Validate, EXIF-strip, resize, and thumbnail an incoming photo.
 * Writes {photoId}.jpg (full, capped) and {photoId}_thumb.jpg into the guest's dir.
 * Throws UnsupportedMediaError for gif/video/non-images.
 */
export async function processPhoto(
  buffer: Buffer,
  guestToken: string,
  photoId: string,
): Promise<ProcessedPhoto> {
  let meta: Metadata;
  try {
    meta = await sharp(buffer).metadata();
  } catch {
    throw new UnsupportedMediaError('not a decodable image');
  }

  if (!meta.format || !ALLOWED.has(meta.format)) {
    throw new UnsupportedMediaError(meta.format ?? 'unknown');
  }
  if (meta.pages && meta.pages > 1) {
    // animated webp/heif → treat like a gif/video and reject
    throw new UnsupportedMediaError(`animated ${meta.format}`);
  }

  const takenAt = readTakenAt(meta.exif);

  const dir = join(config.photosDir, guestToken);
  await mkdir(dir, { recursive: true });

  // Re-encode to jpeg. sharp drops all metadata by default (no .withMetadata()),
  // so GPS/camera EXIF is gone; we keep date/time in the DB instead.
  const base = sharp(buffer).rotate(); // bake in orientation before stripping EXIF
  const full = await base
    .clone()
    .resize(config.imageMaxEdge, config.imageMaxEdge, {
      fit: 'inside',
      withoutEnlargement: true,
    })
    .jpeg({ quality: 85 })
    .toBuffer({ resolveWithObject: true });

  const thumb = await base
    .clone()
    .resize(config.thumbEdge, config.thumbEdge, {
      fit: 'inside',
      withoutEnlargement: true,
    })
    .jpeg({ quality: 80 })
    .toBuffer();

  const filename = `${photoId}.jpg`;
  await writeFile(join(dir, filename), full.data);
  await writeFile(join(dir, `${photoId}_thumb.jpg`), thumb);

  return {
    filename,
    mime: 'image/jpeg',
    width: full.info.width,
    height: full.info.height,
    takenAt,
  };
}
