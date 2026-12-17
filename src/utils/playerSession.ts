// The student's seat in a session, kept for this browser tab so that a page
// reload (or a phone reopening the tab) returns to the game instead of the
// start page.
export const PLAYER_GAME_CODE_KEY = "beerGame_player_gameCode";
export const PLAYER_ID_KEY = "beerGame_player_playerId";
export const PLAYER_ROLE_KEY = "beerGame_player_role";
export const PLAYER_TOKEN_KEY = "beerGame_player_sessionToken";

export interface StoredPlayerSession {
  gameCode: string | null;
  playerId: string | null;
  sessionToken: string | null;
}

export function readPlayerSession(): StoredPlayerSession {
  try {
    return {
      gameCode: sessionStorage.getItem(PLAYER_GAME_CODE_KEY),
      playerId: sessionStorage.getItem(PLAYER_ID_KEY),
      sessionToken: sessionStorage.getItem(PLAYER_TOKEN_KEY),
    };
  } catch {
    return { gameCode: null, playerId: null, sessionToken: null };
  }
}

export function hasPlayerSession(): boolean {
  const s = readPlayerSession();
  return Boolean(s.gameCode && s.playerId && s.sessionToken);
}

export function clearPlayerSession(): void {
  try {
    for (const key of [PLAYER_GAME_CODE_KEY, PLAYER_ID_KEY, PLAYER_ROLE_KEY, PLAYER_TOKEN_KEY]) {
      sessionStorage.removeItem(key);
    }
  } catch {
    // Storage unavailable: nothing to clear.
  }
}
