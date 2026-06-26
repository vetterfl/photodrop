import { config } from './config.js';
import { countRecentPhotos } from './repo.js';

/** True when the guest has hit the per-hour upload cap. */
export function isRateLimited(guestToken: string): boolean {
  return countRecentPhotos(guestToken) >= config.rateLimitPerHour;
}
