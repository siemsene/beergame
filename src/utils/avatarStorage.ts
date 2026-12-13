// The last beer avatar this browser built, so it is offered again next time
// (in the next class session and in practice mode).
import { BeerAvatar, sanitizeAvatar } from "../logic/avatar";

/** The last beer this browser built, offered again in the next session. */
const LAST_AVATAR_KEY = "beerGame_avatar";

export function readLastAvatar(): BeerAvatar | null {
  try {
    const raw = localStorage.getItem(LAST_AVATAR_KEY);
    return raw ? sanitizeAvatar(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function rememberAvatar(avatar: BeerAvatar) {
  try {
    localStorage.setItem(LAST_AVATAR_KEY, JSON.stringify(avatar));
  } catch {
    // Storage unavailable: the beer just isn't pre-filled next time.
  }
}
