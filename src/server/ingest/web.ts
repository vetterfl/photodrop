import type { FastifyInstance } from 'fastify';
import { createGuest, getGuestByToken, refreshDisplayName, type GuestRow } from '../repo.js';
import { buildLink, ingestPhoto } from './types.js';

/** Registers the web-upload (QR fallback) ingest route. */
export async function registerWebIngest(app: FastifyInstance): Promise<void> {
  app.post('/api/upload', async (req, reply) => {
    const queryToken = (req.query as { token?: string }).token;

    let buffer: Buffer | undefined;
    let uploadName: string | undefined;
    let tokenField: string | undefined;

    try {
      for await (const part of req.parts()) {
        if (part.type === 'file') {
          if (!buffer) buffer = await part.toBuffer();
          else await part.toBuffer(); // drain any extra files
        } else if (part.fieldname === 'name') {
          uploadName = String(part.value);
        } else if (part.fieldname === 'token') {
          tokenField = String(part.value);
        }
      }
    } catch (err) {
      if ((err as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE') {
        return reply.code(413).send({ error: 'file_too_large' });
      }
      throw err;
    }

    if (!buffer) return reply.code(400).send({ error: 'no_file' });

    const guest = resolveWebGuest(queryToken ?? tokenField, uploadName);
    const outcome = await ingestPhoto(guest, buffer, 'upload.jpg');

    if (!outcome.accepted) {
      if (outcome.reason === 'rate_limit') return reply.code(429).send({ error: 'rate_limit' });
      return reply.code(415).send({ error: 'unsupported_media' });
    }

    return reply.send({
      token: guest.token,
      photoId: outcome.photo.id,
      link: buildLink(guest.token),
    });
  });
}

/** Use the supplied token's guest if it exists, otherwise mint a new web guest. */
function resolveWebGuest(token: string | undefined, name: string | undefined): GuestRow {
  if (token) {
    const existing = getGuestByToken(token);
    if (existing) {
      refreshDisplayName(existing, name);
      return existing;
    }
  }
  return createGuest('web', null, name?.trim() || null);
}
