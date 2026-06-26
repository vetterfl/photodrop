import { randomUUID } from 'node:crypto';
import { config } from '../config.js';
import { processPhoto, UnsupportedMediaError } from '../image.js';
import { insertPhoto, type GuestRow, type PhotoRow } from '../repo.js';
import { isRateLimited } from '../ratelimit.js';
import { broadcastNewPhoto } from '../ws.js';

/** An ingest source (web upload, Signal daemon, …) the server can start/stop. */
export interface PhotoIngest {
  start(): Promise<void>;
  stop(): Promise<void>;
}

export type IngestOutcome =
  | { accepted: true; photo: PhotoRow }
  | { accepted: false; reason: 'rate_limit' | 'unsupported' };

/** Gallery link for a guest token. */
export function buildLink(token: string): string {
  return `${config.publicBaseUrl}/g/${token}`;
}

/**
 * Core ingest path shared by every source: rate-limit → process+strip image →
 * persist row → push to the slideshow. The caller is responsible for resolving
 * the guest (by phone hash for Signal, by token for web).
 */
export async function ingestPhoto(
  guest: GuestRow,
  buffer: Buffer,
  _filename: string,
): Promise<IngestOutcome> {
  if (isRateLimited(guest.token)) {
    return { accepted: false, reason: 'rate_limit' };
  }

  const id = randomUUID();
  let processed;
  try {
    processed = await processPhoto(buffer, guest.token, id);
  } catch (err) {
    if (err instanceof UnsupportedMediaError) return { accepted: false, reason: 'unsupported' };
    throw err;
  }

  const photo = insertPhoto({
    id,
    guestToken: guest.token,
    filename: processed.filename,
    mime: processed.mime,
    width: processed.width,
    height: processed.height,
    takenAt: processed.takenAt,
  });

  broadcastNewPhoto({ ...photo, display_name: guest.display_name });
  return { accepted: true, photo };
}
