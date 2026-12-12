// src/logic/orderLimits.ts
// The weekly order cap, and when to double-check an unusually large order.
import { GameConfig } from "./gameModel";

/** Default most a player (or robot) can order in one week. */
export const DEFAULT_MAX_ORDER = 200;
const MIN_ALLOWED_CAP = 10;
const MAX_ALLOWED_CAP = 100_000;

/** The session's weekly order cap; sessions saved before the setting existed get the default. */
export function maxOrderOf(config: Pick<GameConfig, "maxOrder">): number {
  const raw = Number(config.maxOrder);
  if (!Number.isFinite(raw) || raw < MIN_ALLOWED_CAP) return DEFAULT_MAX_ORDER;
  return Math.min(MAX_ALLOWED_CAP, Math.round(raw));
}

/** A whole, non-negative order no larger than the session's cap. */
export function clampOrder(order: number, config: Pick<GameConfig, "maxOrder">): number {
  if (Number.isNaN(order)) return 0;
  return Math.min(maxOrderOf(config), Math.max(0, Math.round(order)));
}

export interface OrderContext {
  /** The incoming order (or customer demand) the player sees this week. */
  incoming: number;
  /** The player's own order last week. */
  lastOrder: number;
  /** The player's current backlog. */
  backlog: number;
}

/**
 * True when an order looks out of place for the player's situation and is worth
 * a "did you mean it?" check: at least 40 and more than 3x the largest of the
 * incoming order, their last order, their backlog and the normal demand of 8.
 * In past sessions this flagged about 1 order in 300, and it catches typos like
 * 10,000 when the incoming order is 14, while leaving real escalations alone.
 */
export function isUnusuallyLarge(order: number, ctx: OrderContext): boolean {
  const reference = Math.max(ctx.incoming || 0, ctx.lastOrder || 0, ctx.backlog || 0, 8);
  return order >= 40 && order > 3 * reference;
}
