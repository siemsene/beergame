// src/logic/robotOrders.ts
import { GameConfig, Role, TeamState, ROLES } from "./gameModel";
import { ROBOT_CALIBRATION, ROBOT_PERSONAS, RobotPersona } from "./robotPersonas";
import { clampOrder } from "./orderLimits";

/**
 * How robot seats decide their orders.
 * - "human":  behaves like a typical student (default). See humanLikeOrder.
 * - "steady": passes the incoming order through with ±1 jitter. Close to the
 *             cost-minimising policy, so it usually beats human players.
 */
export type RobotStyle = "human" | "steady";

export function robotStyleOf(config: Pick<GameConfig, "robotStyle">): RobotStyle {
  return config.robotStyle === "steady" ? "steady" : "human";
}

/** What a player knows when placing an order, as used by the human-like model. */
export interface OrderFeatures {
  /** Demand signals observed so far, oldest first (incoming orders / customer demand). */
  observedDemand: number[];
  /** Net stock: inventory minus backlog. */
  netStock: number;
  /** Units ordered but not yet received. */
  supplyLine: number;
  /** The player's own order last week (4 before the first week). */
  lastOrder: number;
}

/**
 * Pre-decision information for `role` in the team's current week.
 * Supply line = units in the two shipping/production slots, plus what the
 * upstream stage still owes us (its backlog), plus last week's order when the
 * extra order delay means upstream has not seen it yet.
 */
export function orderFeatures(team: TeamState, role: Role, config: GameConfig): OrderFeatures {
  const stage = team.stages[role];
  const observedDemand = stage.history.map((h) => h.demandThisWeek);
  // The retailer already sees next week's customer demand; for the other roles
  // incomingOrder repeats last week's demand, so only use it before any history.
  if (role === "retailer" || observedDemand.length === 0) {
    observedDemand.push(stage.incomingOrder ?? 4);
  }

  let supplyLine = (stage.delay1 ?? 0) + (stage.delay2 ?? 0);
  const upstream = upstreamOf(role);
  if (upstream) {
    supplyLine += team.stages[upstream].backlog ?? 0;
    if (config.extraOrderDelay) supplyLine += team.previousWeekOrders?.[role] ?? 0;
  }

  return {
    observedDemand,
    netStock: (stage.inventory ?? 0) - (stage.backlog ?? 0),
    supplyLine,
    lastOrder: stage.history.length ? stage.history[stage.history.length - 1].orderPlaced : 4,
  };
}

function upstreamOf(role: Role): Role | null {
  const i = ROLES.indexOf(role);
  return i < ROLES.length - 1 ? ROLES[i + 1] : null;
}

/** Exponentially smoothed demand forecast, starting from the initial demand of 4. */
export function smoothedDemand(observed: number[], theta: number): number {
  let forecast = 4;
  for (const d of observed) forecast = theta * d + (1 - theta) * forecast;
  return forecast;
}

/**
 * Sterman's (1989) anchoring-and-adjustment ordering rule, before noise:
 *   rule  = forecast + alpha * (stockTarget - netStock - beta * supplyLine)
 *   order = smoothing * lastOrder + (1 - smoothing) * rule
 * Humans under-weight the supply line (beta well below 1), which is what
 * creates the bullwhip effect. Students also stick to their previous order
 * (smoothing), so once they panic they keep over-ordering for weeks.
 */
export function anchorAndAdjust(f: OrderFeatures, p: RobotPersona): number {
  const forecast = smoothedDemand(f.observedDemand, p.theta);
  const rule = forecast + p.alpha * (p.stockTarget - f.netStock - p.beta * f.supplyLine);
  return p.smoothing * f.lastOrder + (1 - p.smoothing) * rule;
}

// ---- deterministic randomness -------------------------------------------------
// Orders must not change if the host's auto-advance runs twice, so all
// randomness is seeded from the team, role, round and week.

function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Laplace(0, 1) draw: like a bell curve but with the occasional big swing students make. */
function laplace(rand: () => number): number {
  const u = rand() - 0.5;
  return -Math.sign(u) * Math.log(Math.max(1 - 2 * Math.abs(u), 1e-12));
}

/** Students type round numbers once orders get large (multiples of 5, then 10). */
export function roundLikeAStudent(x: number): number {
  if (x >= 50) return Math.round(x / 10) * 10;
  if (x >= 20) return Math.round(x / 5) * 5;
  return Math.round(x);
}

/** Added to the order size when scaling randomness, so small orders still vary. */
export const NOISE_FLOOR = 4;

/** The persona a robot seat plays with for the whole round. */
export function personaFor(teamId: string, role: Role, round: number): RobotPersona {
  const pool = ROBOT_PERSONAS[role]?.length ? ROBOT_PERSONAS[role] : ROBOT_PERSONAS.all;
  const rand = mulberry32(hashString(`persona|${teamId}|${role}|${round}`));
  return pool[Math.floor(rand() * pool.length)];
}

/** One human-like order for a robot seat. */
export function humanLikeOrder(
  team: TeamState,
  role: Role,
  config: GameConfig,
  round: number,
  persona: RobotPersona = personaFor(team.id, role, round)
): number {
  const base = Math.max(0, anchorAndAdjust(orderFeatures(team, role, config), persona));
  const rand = mulberry32(hashString(`order|${team.id}|${role}|${round}|${team.currentWeek}`));
  // Randomness grows with the size of the order, as it does for students.
  const scale = persona.noise * ROBOT_CALIBRATION.noiseScale * (base + NOISE_FLOOR);
  return Math.max(0, roundLikeAStudent(base + laplace(rand) * scale));
}

function steadyOrder(team: TeamState, role: Role, config: GameConfig): number {
  const stage = team.stages[role];
  let baseDemand: number;
  if (role === "retailer") {
    const demandIndex = Math.min(Math.max(0, team.currentWeek - 1), config.customerDemand.length - 1);
    baseDemand = stage.incomingOrder ?? config.customerDemand[demandIndex] ?? 0;
  } else {
    baseDemand = stage.incomingOrder ?? 0;
  }
  const jitter = [-1, 0, 1][Math.floor(Math.random() * 3)];
  return Math.max(0, Math.round(baseDemand + jitter));
}

/**
 * Combine human orders (partialOrders) with robot orders for all four roles.
 * Human stages use the submitted order (sanitized to a non-negative int);
 * robot stages order according to config.robotStyle. Every order is capped at
 * the session's weekly maximum.
 */
export function computeOrdersForWeek(
  team: TeamState,
  config: GameConfig,
  partialOrders: Partial<Record<Role, number>> = {},
  round = 1
): Record<Role, number> {
  const orders: Record<Role, number> = { retailer: 0, wholesaler: 0, distributor: 0, factory: 0 };
  const style = robotStyleOf(config);

  for (const role of ROLES) {
    if (!team.stages[role].isRobot) {
      const raw = partialOrders[role];
      const clean = typeof raw === "number" && !Number.isNaN(raw) ? raw : 0;
      orders[role] = clampOrder(clean, config);
      continue;
    }
    orders[role] =
      clampOrder(style === "steady" ? steadyOrder(team, role, config) : humanLikeOrder(team, role, config, round), config);
  }

  return orders;
}
