import type { FastifyInstance } from 'fastify';
import { getSlideshowPool } from '../repo.js';
import { addSlideshowClient, photoPayload } from '../ws.js';

/** Slideshow data endpoint + live WebSocket. Output only — no client input. */
export async function registerSlideshow(app: FastifyInstance): Promise<void> {
  app.get('/api/slideshow/photos', async () => ({
    photos: getSlideshowPool().map(photoPayload),
  }));

  app.get('/ws/slideshow', { websocket: true }, (socket) => {
    addSlideshowClient(socket);
  });
}
