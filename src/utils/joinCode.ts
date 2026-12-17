// Session codes are 4 letters/digits and never use O, I, 0 or 1 (they look alike).

export const JOIN_CODE_PARAM = "join";

export function normalizeJoinCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 8);
}

/** Characters a session code can never contain, if the typed code has any. */
export function lookalikeCharsIn(code: string): string[] {
  return Array.from(new Set(code.match(/[OI01]/g) ?? []));
}

/** Link that opens the join screen with the code already filled in. */
export function joinLinkFor(code: string): string {
  if (typeof window === "undefined") return `/?${JOIN_CODE_PARAM}=${code}`;
  return `${window.location.origin}/?${JOIN_CODE_PARAM}=${encodeURIComponent(code)}`;
}

/** Reads ?join=CODE from the address bar and removes it, so a later reload starts clean. */
export function takeJoinCodeFromUrl(): string {
  if (typeof window === "undefined") return "";
  try {
    const url = new URL(window.location.href);
    const raw = url.searchParams.get(JOIN_CODE_PARAM);
    if (raw === null) return "";
    url.searchParams.delete(JOIN_CODE_PARAM);
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
    return normalizeJoinCode(raw);
  } catch {
    return "";
  }
}
