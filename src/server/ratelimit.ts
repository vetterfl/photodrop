import { countRecentPhotos } from './repo.js';
import { getLimitSettings } from './settings.js';

/** True when the guest has hit the per-hour upload cap (admin setting; 0 = off). */
export function isRateLimited(guestToken: string): boolean {
  const { rateLimitPerHour } = getLimitSettings();
  return rateLimitPerHour > 0 && countRecentPhotos(guestToken) >= rateLimitPerHour;
}
