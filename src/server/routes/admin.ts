import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { ZipArchive } from 'archiver';
import QRCode from 'qrcode';
import type { FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { config } from '../config.js';
import {
  deleteGuest,
  getAllPhotosAdmin,
  getGuestByToken,
  getGuestsWithCounts,
  getPhoto,
  getReviewQueue,
  getSlideshowPhoto,
  getStats,
  hardDeletePhoto,
  markLinkSent,
  resetPartyData,
  restorePhoto,
  type AdminPhotoRow,
} from '../repo.js';
import {
  THEME_DEFAULTS,
  getAdminSettings,
  getLimitSettings,
  getPublicSettings,
  getTheme,
  resetSettings,
  updateSettings,
  updateTheme,
  type SettingsPatch,
  type ThemePatch,
} from '../settings.js';
import { removeAllStoredPhotos, removeStoredPhoto } from '../image.js';
import {
  broadcastNewPhoto,
  broadcastRemovedPhoto,
  broadcastReset,
  broadcastSettings,
  broadcastTheme,
} from '../ws.js';
import { buildLink } from '../ingest/types.js';

function adminItem(p: AdminPhotoRow) {
  return {
    id: p.id,
    url: `/media/${p.guest_token}/${p.filename}`,
    thumbUrl: `/media/${p.guest_token}/${p.filename.replace(/\.jpg$/, '_thumb.jpg')}`,
    status: p.status,
    reportCount: p.report_count,
    guestToken: p.guest_token,
    guestName: p.display_name,
    createdAt: p.created_at,
  };
}

interface AdminOpts {
  webDir: string;
}

/**
 * Encapsulated admin plugin: every route here is gated by basic auth (the
 * onRequest hook), including the admin SPA static files.
 */
export async function adminPlugin(app: FastifyInstance, opts: AdminOpts): Promise<void> {
  app.addHook('onRequest', app.basicAuth);

  app.get('/api/admin/queue', async () => ({ photos: getReviewQueue().map(adminItem) }));
  app.get('/api/admin/photos', async () => ({ photos: getAllPhotosAdmin().map(adminItem) }));

  app.get('/api/admin/stats', async () => getStats());

  app.get('/api/admin/guests', async () => ({
    rateLimitPerHour: getLimitSettings().rateLimitPerHour,
    guests: getGuestsWithCounts().map((g) => ({
      token: g.token,
      name: g.display_name,
      source: g.source,
      photoCount: g.photo_count,
      lastHour: g.last_hour,
      linkSent: g.link_sent_at != null,
      createdAt: g.created_at,
    })),
  }));

  app.get('/api/admin/settings', async () => getAdminSettings());

  app.put('/api/admin/settings', async (req) => {
    const body = (req.body ?? {}) as SettingsPatch;
    const updated = updateSettings(body);
    broadcastSettings(getPublicSettings()); // live-update slideshow (branding/durations only)
    return updated;
  });

  app.get('/api/admin/theme', async () => ({ ...getTheme(), defaults: THEME_DEFAULTS }));

  app.put('/api/admin/theme', async (req) => {
    const theme = updateTheme((req.body ?? {}) as ThemePatch);
    broadcastTheme(); // slideshow swaps its stylesheet live
    return { ...theme, defaults: THEME_DEFAULTS };
  });

  /**
   * New party: wipe all guests, photos (rows + files) and reports. Settings and
   * theme survive unless resetSettings is set. The UI guards this with a
   * typed-code dialog; the fixed confirm phrase stops stray/replayed requests.
   */
  app.post('/api/admin/reset', async (req, reply) => {
    const body = (req.body ?? {}) as { confirm?: string; resetSettings?: boolean };
    if (body.confirm !== 'NEUE PARTY') return reply.code(400).send({ error: 'confirm_required' });
    const removed = resetPartyData();
    await removeAllStoredPhotos();
    if (body.resetSettings) {
      resetSettings();
      broadcastSettings(getPublicSettings());
      broadcastTheme();
    }
    broadcastReset();
    req.log.warn(removed, 'party reset by admin');
    return { ok: true, ...removed };
  });

  app.post('/api/admin/photos/:id/restore', async (req, reply) => {
    const { id } = req.params as { id: string };
    if (!getPhoto(id)) return reply.code(404).send({ error: 'not_found' });
    restorePhoto(id);
    const fresh = getSlideshowPhoto(id);
    if (fresh) broadcastNewPhoto(fresh); // re-add to the live slideshow (with name)
    return { ok: true };
  });

  app.delete('/api/admin/photos/:id', async (req, reply) => {
    const { id } = req.params as { id: string };
    const photo = hardDeletePhoto(id);
    if (!photo) return reply.code(404).send({ error: 'not_found' });
    await removeStoredPhoto(photo.guest_token, photo.filename);
    broadcastRemovedPhoto(id);
    return { ok: true };
  });

  app.delete('/api/admin/guests/:token', async (req, reply) => {
    const { token } = req.params as { token: string };
    if (!getGuestByToken(token)) return reply.code(404).send({ error: 'unknown_token' });
    const { deletedPhotos, reAddIds } = deleteGuest(token);
    for (const p of deletedPhotos) {
      await removeStoredPhoto(p.guest_token, p.filename);
      broadcastRemovedPhoto(p.id);
    }
    for (const id of reAddIds) {
      const fresh = getSlideshowPhoto(id);
      if (fresh) broadcastNewPhoto(fresh); // reports gone → back on the slideshow
    }
    return { ok: true, deletedPhotos: deletedPhotos.length };
  });

  app.post('/api/admin/guests/:token/resend', async (req, reply) => {
    const { token } = req.params as { token: string };
    const guest = getGuestByToken(token);
    if (!guest) return reply.code(404).send({ error: 'unknown_token' });
    markLinkSent(token);
    // Phones are stored hashed only, so the server can't re-send via Signal here.
    // The admin shares this link manually (or the guest scans the QR shown in
    // the admin UI, or just re-sends a photo).
    const link = buildLink(token);
    const qrSvg = await QRCode.toString(link, { type: 'svg', errorCorrectionLevel: 'M', margin: 1 });
    return { token, name: guest.display_name, link, qrSvg };
  });

  app.get('/api/admin/export', async (_req, reply) => {
    const archive = new ZipArchive({ zlib: { level: 6 } });
    reply.header('Content-Type', 'application/zip');
    reply.header('Content-Disposition', 'attachment; filename="photodrop-export.zip"');
    archive.directory(config.photosDir, false);
    void archive.finalize();
    return reply.send(archive);
  });

  const dist = resolve(opts.webDir, 'admin', 'dist');
  if (existsSync(dist)) {
    await app.register(fastifyStatic, { root: dist, prefix: '/admin/', decorateReply: false });
    app.get('/admin', (_req, reply) => reply.redirect('/admin/'));
  } else {
    app.log.warn(`Admin SPA not built (missing ${dist}); run "npm run build".`);
  }
}
