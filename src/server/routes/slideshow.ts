import type { FastifyInstance } from 'fastify';
import { getSlideshowPool } from '../repo.js';
import { getPublicSettings } from '../settings.js';
import { addSlideshowClient, photoPayload } from '../ws.js';

/** Slideshow data endpoint + live WebSocket. Output only — no client input. */
export async function registerSlideshow(app: FastifyInstance): Promise<void> {
  app.get('/api/slideshow/photos', async () => ({
    photos: getSlideshowPool().map(photoPayload),
  }));

  // Public settings: branding + slideshow timing (also served to the gallery).
  app.get('/api/settings', async () => getPublicSettings());

  app.get('/ws/slideshow', { websocket: true }, (socket) => {
    addSlideshowClient(socket);
  });
}
