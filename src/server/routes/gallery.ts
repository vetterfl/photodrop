import type { FastifyInstance } from 'fastify';
import {
  getGalleryPool,
  getGuestByToken,
  getPhoto,
  markPhotoDeleted,
  type PhotoRow,
} from '../repo.js';
import { removeStoredPhoto } from '../image.js';
import { broadcastRemovedPhoto } from '../ws.js';
import { reportPhoto } from '../moderation.js';

function thumbUrl(p: PhotoRow): string {
  return `/media/${p.guest_token}/${p.filename.replace(/\.jpg$/, '_thumb.jpg')}`;
}

function galleryItem(p: PhotoRow, token: string) {
  return {
    id: p.id,
    url: `/media/${p.guest_token}/${p.filename}`,
    thumbUrl: thumbUrl(p),
    mine: p.guest_token === token,
    createdAt: p.created_at,
  };
}

export async function registerGallery(app: FastifyInstance): Promise<void> {
  app.get('/api/g/:token/photos', async (req, reply) => {
    const { token } = req.params as { token: string };
    const guest = getGuestByToken(token);
    if (!guest) return reply.code(404).send({ error: 'unknown_token' });
    return {
      guest: { token: guest.token, name: guest.display_name },
      photos: getGalleryPool().map((p) => galleryItem(p, token)),
    };
  });

  app.delete('/api/g/:token/photos/:id', async (req, reply) => {
    const { token, id } = req.params as { token: string; id: string };
    const guest = getGuestByToken(token);
    if (!guest) return reply.code(404).send({ error: 'unknown_token' });

    const photo = getPhoto(id);
    if (!photo || photo.status === 'deleted') return { ok: true }; // idempotent
    if (photo.guest_token !== token) return reply.code(403).send({ error: 'not_your_photo' });

    markPhotoDeleted(id);
    await removeStoredPhoto(photo.guest_token, photo.filename);
    broadcastRemovedPhoto(id);
    return { ok: true };
  });

  app.post('/api/g/:token/photos/:id/report', async (req, reply) => {
    const { token, id } = req.params as { token: string; id: string };
    const guest = getGuestByToken(token);
    if (!guest) return reply.code(404).send({ error: 'unknown_token' });

    const result = reportPhoto(token, id);
    if (!result.ok) {
      const code =
        result.reason === 'own_photo' ? 400 : result.reason === 'not_found' ? 404 : 409;
      return reply.code(code).send({ error: result.reason });
    }
    return { ok: true, hidden: result.hidden };
  });
}
