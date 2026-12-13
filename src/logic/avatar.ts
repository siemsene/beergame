// src/logic/avatar.ts
// A student's "beer" avatar: a glass, a beer style, haze, foam, fill level and
// bubbles. Every field comes from a fixed list, so an avatar can be validated
// on the server and can never contain anything offensive. Drawn by
// src/components/avatar/BeerAvatar.tsx. Copied into functions/src/shared by
// scripts/sync-shared-logic.mjs.
import { hashString, mulberry32 } from "./random";

export const GLASSES = [
  { id: "pint", label: "Pint" },
  { id: "mug", label: "Stein" },
  { id: "tulip", label: "Tulip" },
  { id: "weizen", label: "Weizen" },
  { id: "flute", label: "Pilsner" },
  { id: "goblet", label: "Goblet" },
  { id: "snifter", label: "Snifter" },
  { id: "boot", label: "Das Boot" },
] as const;

export const STYLES = [
  { id: "pilsner", label: "Pilsner", beer: "#F2D046", foam: "#FFFDF4", hazy: false },
  { id: "hefeweizen", label: "Hefeweizen", beer: "#EDB93A", foam: "#FFFBEF", hazy: true },
  { id: "ipa", label: "IPA", beer: "#E09A1E", foam: "#FFF8E8", hazy: false },
  { id: "amber", label: "Amber Ale", beer: "#C46A14", foam: "#FFF3DE", hazy: false },
  { id: "red", label: "Red Ale", beer: "#A23B17", foam: "#FBEBD8", hazy: false },
  { id: "brown", label: "Brown Ale", beer: "#6B3410", foam: "#F1DDC2", hazy: false },
  { id: "stout", label: "Stout", beer: "#24120A", foam: "#DCC29A", hazy: false },
  { id: "kriek", label: "Kriek", beer: "#B0213F", foam: "#FAD3DE", hazy: false },
] as const;

export const FOAMS = [
  { id: "none", label: "None" },
  { id: "thin", label: "Thin" },
  { id: "classic", label: "Classic" },
  { id: "towering", label: "Towering" },
  { id: "overflowing", label: "Overflowing" },
] as const;

export const BUBBLES = [
  { id: "none", label: "Flat" },
  { id: "some", label: "Some" },
  { id: "lots", label: "Lots" },
] as const;

export type GlassId = (typeof GLASSES)[number]["id"];
export type StyleId = (typeof STYLES)[number]["id"];
export type FoamId = (typeof FOAMS)[number]["id"];
export type BubblesId = (typeof BUBBLES)[number]["id"];

export interface BeerAvatar {
  glass: GlassId;
  style: StyleId;
  haze: boolean;
  foam: FoamId;
  /** How full the glass is, in percent: 25-100 in steps of 5. */
  fill: number;
  bubbles: BubblesId;
}

export const MIN_FILL = 25;
export const MAX_FILL = 100;
export const FILL_STEP = 5;

function includesId<T extends { id: string }>(list: readonly T[], id: unknown): id is T["id"] {
  return typeof id === "string" && list.some((o) => o.id === id);
}

export function styleOf(id: StyleId) {
  return STYLES.find((s) => s.id === id) ?? STYLES[0];
}

export function glassLabel(id: GlassId): string {
  return GLASSES.find((g) => g.id === id)?.label ?? "Pint";
}

/** A valid avatar, or null if anything is missing or not one of the options. */
export function sanitizeAvatar(raw: unknown): BeerAvatar | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const a = raw as Record<string, unknown>;
  const fill = a.fill;
  if (
    !includesId(GLASSES, a.glass) ||
    !includesId(STYLES, a.style) ||
    typeof a.haze !== "boolean" ||
    !includesId(FOAMS, a.foam) ||
    !includesId(BUBBLES, a.bubbles) ||
    typeof fill !== "number" ||
    !Number.isInteger(fill) ||
    fill < MIN_FILL ||
    fill > MAX_FILL ||
    fill % FILL_STEP !== 0
  ) {
    return null;
  }
  return {
    glass: a.glass,
    style: a.style,
    haze: a.haze,
    foam: a.foam,
    fill,
    bubbles: a.bubbles,
  };
}

/**
 * A random, nice-looking beer. With a seed (e.g. a player id) it is always the
 * same beer, so a student who never built one keeps a stable look.
 */
export function randomAvatar(seed?: string): BeerAvatar {
  const rand = seed === undefined ? Math.random : mulberry32(hashString(`avatar|${seed}`));
  const pick = <T>(list: readonly T[]): T => list[Math.floor(rand() * list.length)];
  const style = pick(STYLES);
  // Mostly well-poured beers: 70-100 % full with a proper head.
  const fill = 70 + FILL_STEP * Math.floor(rand() * 7);
  const foam = pick(["thin", "classic", "classic", "towering", "overflowing"] as const);
  return {
    glass: pick(GLASSES).id,
    style: style.id,
    haze: style.hazy || rand() < 0.15,
    foam,
    fill,
    bubbles: pick(["some", "some", "lots", "none"] as const),
  };
}

/** The stored avatar if valid, else a stable random one for this seed. */
export function avatarOrDefault(raw: unknown, seed: string): BeerAvatar {
  return sanitizeAvatar(raw) ?? randomAvatar(seed);
}

function fillWords(fill: number): string {
  if (fill >= 100) return "filled to the brim";
  if (fill >= 85) return "nearly full";
  if (fill >= 70) return "three-quarters full";
  if (fill >= 45) return "half full";
  return "almost empty";
}

const FOAM_WORDS: Record<FoamId, string> = {
  none: "no head",
  thin: "a thin head",
  classic: "a classic head",
  towering: "a towering head",
  overflowing: "foam overflowing down the side",
};

const BUBBLE_WORDS: Record<BubblesId, string> = {
  none: "",
  some: ", gently bubbling",
  lots: ", fizzing",
};

/** Alt text, e.g. "A hazy IPA in a tulip glass, three-quarters full, with a towering head, fizzing". */
export function describeAvatar(a: BeerAvatar): string {
  const style = styleOf(a.style).label;
  const beer = a.haze ? `A hazy ${style}` : `${/^[AEIOU]/.test(style) ? "An" : "A"} ${style}`;
  const glass =
    a.glass === "boot" ? "Das Boot" : a.glass === "mug" ? "a stein" : `a ${glassLabel(a.glass).toLowerCase()} glass`;
  return `${beer} in ${glass}, ${fillWords(a.fill)}, with ${FOAM_WORDS[a.foam]}${BUBBLE_WORDS[a.bubbles]}`;
}
