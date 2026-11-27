import type { PhotoRow } from './repo.js';

/** Minimal socket shape we rely on (matches the ws WebSocket). */
interface Sock {
  send(data: string): void;
  on(event: 'close', cb: () => void): void;
}

const clients = new Set<Sock>();

export function addSlideshowClient(sock: Sock): void {
  clients.add(sock);
  sock.on('close', () => clients.delete(sock));
}

function broadcast(msg: unknown): void {
  const data = JSON.stringify(msg);
  for (const sock of clients) {
    try {
      sock.send(data);
    } catch {
      clients.delete(sock);
    }
  }
}

/** Shape sent to slideshow clients for a single photo. */
export function photoPayload(p: PhotoRow & { display_name?: string | null }) {
  return {
    id: p.id,
    url: `/media/${p.guest_token}/${p.filename}`,
    width: p.width,
    height: p.height,
    createdAt: p.created_at,
    name: p.display_name ?? null,
  };
}

export function broadcastNewPhoto(p: PhotoRow & { display_name?: string | null }): void {
  broadcast({ type: 'new-photo', photo: photoPayload(p) });
}

export function broadcastRemovedPhoto(photoId: string): void {
  broadcast({ type: 'removed-photo', id: photoId });
}

/** Push updated public settings (branding, durations) to live slideshow clients. */
export function broadcastSettings(settings: unknown): void {
  broadcast({ type: 'settings', settings });
}

/** Theme changed: slideshow clients re-fetch /theme.css. */
export function broadcastTheme(): void {
  broadcast({ type: 'theme' });
}

/** Party reset: slideshow clients drop their whole pool. */
export function broadcastReset(): void {
  broadcast({ type: 'reset' });
}
