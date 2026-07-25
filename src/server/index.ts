import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import Fastify from 'fastify';
import multipart from '@fastify/multipart';
import websocket from '@fastify/websocket';
import fastifyStatic from '@fastify/static';
import basicAuth from '@fastify/basic-auth';
import { config } from './config.js';
import './db.js'; // initialize schema on boot
import { seedSettings } from './settings.js';
import { registerWebIngest } from './ingest/web.js';
import { registerSlideshow } from './routes/slideshow.js';
import { registerGallery } from './routes/gallery.js';
import { registerPoster } from './routes/poster.js';
import { adminPlugin } from './routes/admin.js';
import { createSignalIngest } from './ingest/signal.js';

const here = dirname(fileURLToPath(import.meta.url));
const webDir = resolve(here, '../../web');

seedSettings();

const app = Fastify({
  logger: true,
  bodyLimit: config.maxUploadBytes,
  // Don't let open slideshow WebSocket / keep-alive connections block shutdown.
  forceCloseConnections: true,
});

await app.register(multipart, {
  limits: { fileSize: config.maxUploadBytes, files: 5 },
});
await app.register(websocket);
await app.register(basicAuth, {
  validate: async (username, password) => {
    if (username !== config.adminUser || password !== config.adminPass) {
      throw new Error('Unauthorized');
    }
  },
  authenticate: { realm: 'photodrop admin' },
});

// Serve processed photos + thumbnails at /media/{guest_token}/{file}
await app.register(fastifyStatic, {
  root: config.photosDir,
  prefix: '/media/',
  decorateReply: false,
});

app.get('/health', async () => ({ ok: true }));

await registerWebIngest(app);
await registerSlideshow(app);
await registerGallery(app);
await registerPoster(app);

/** Serve a built Vite SPA (web/<name>/dist) under /<mountPrefix>/. */
async function mountSpa(name: string, mountPrefix: string): Promise<void> {
  const dist = resolve(webDir, name, 'dist');
  if (!existsSync(dist)) {
    app.log.warn(`SPA "${name}" not built (missing ${dist}); run "npm run build". Skipping mount.`);
    return;
  }
  await app.register(fastifyStatic, {
    root: dist,
    prefix: `/${mountPrefix}/`,
    decorateReply: false,
  });
  app.get(`/${mountPrefix}`, (_req, reply) => reply.redirect(`/${mountPrefix}/`));
}

/**
 * The gallery SPA owns the site root: it serves its hashed assets as files but
 * returns index.html for the app entry points (/ and /g/:token) so client-side
 * routing works.
 */
async function mountGalleryRoot(): Promise<void> {
  const dist = resolve(webDir, 'gallery', 'dist');
  if (!existsSync(dist)) {
    app.log.warn(`Gallery SPA not built (missing ${dist}); run "npm run build". Skipping mount.`);
    return;
  }
  const indexHtml = readFileSync(resolve(dist, 'index.html'), 'utf8');
  await app.register(fastifyStatic, {
    root: dist,
    prefix: '/',
    index: false,
    wildcard: false,
    decorateReply: false,
  });
  app.get('/', (_req, reply) => reply.type('text/html').send(indexHtml));
  app.get('/g/:token', (_req, reply) => reply.type('text/html').send(indexHtml));
}

await mountSpa('slideshow', 'slideshow');
await mountGalleryRoot();
await app.register(adminPlugin, { webDir });

const signalIngest = createSignalIngest();

const start = async () => {
  try {
    await app.listen({ port: config.port, host: '0.0.0.0' });
    await signalIngest.start();
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
};

let shuttingDown = false;
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    if (shuttingDown) process.exit(0); // a second Ctrl-C forces an immediate exit
    shuttingDown = true;
    void signalIngest.stop();
    // Fail-safe: exit even if app.close() stalls on a stuck connection.
    setTimeout(() => process.exit(0), 2000).unref();
    void app.close().then(() => process.exit(0));
  });
}

start();
