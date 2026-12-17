// src/logic/robotOrders.ts
import { GameConfig, Role, TeamState, ROLES } from "./gameModel";
import { ROBOT_CALIBRATION, ROBOT_PERSONAS, RobotPersona } from "./robotPersonas";
import { clampOrder } from "./orderLimits";
import { hashString, mulberry32 } from "./random";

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
  /** The lowest net stock the player has had so far, this week included. */
  lowestNetStock: number;
  /**
   * True while nothing has happened to the player yet: every demand signal has
   * been the same and their stock has never dropped below its starting level.
   */
  undisturbed: boolean;
}

/** Every stage starts the game with 12 units in stock and 8 on the way, in balance with a demand of 4. */
export const STARTING_NET_STOCK = 12;
export const STARTING_SUPPLY_LINE = 8;

/**
 * How far below zero a player's stock must have fallen before they order with
 * their full "under pressure" stock target. Chosen by fit.mjs (best fit to
 * past sessions).
 */
export const PRESSURE_DEPTH = 40;

/**
 * How much pressure a player has been under, from 0 (stock has never dropped
 * below its starting level) to 1 (they have been at least `depth` units short).
 * Students only start stockpiling once they have seen their own stock run down
 * (Sterman & Dogan 2015, "I'm not hoarding, I'm just stocking up before the
 * hoarders get here"), and they do not go back to their early-game calm.
 */
export function stockPressure(lowestNetStock: number, depth = PRESSURE_DEPTH): number {
  const fallen = STARTING_NET_STOCK - lowestNetStock;
  return Math.min(1, Math.max(0, fallen / (STARTING_NET_STOCK + depth)));
}

/**
 * The stock level a player steers toward this week. A player who has not been
 * under pressure just keeps the starting position going; the persona's own
 * (often much larger) target takes over as their stock runs down.
 */
export function effectiveStockTarget(p: Pick<RobotPersona, "beta" | "stockTarget">, pressure: number): number {
  const calmTarget = STARTING_NET_STOCK + p.beta * STARTING_SUPPLY_LINE;
  return calmTarget + (p.stockTarget - calmTarget) * pressure;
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

  const netStock = (stage.inventory ?? 0) - (stage.backlog ?? 0);
  let lowestNetStock = Math.min(STARTING_NET_STOCK, netStock);
  for (const h of stage.history) lowestNetStock = Math.min(lowestNetStock, h.inventoryEnd - h.backlogEnd);

  return {
    observedDemand,
    netStock,
    supplyLine,
    lowestNetStock,
    undisturbed: lowestNetStock >= STARTING_NET_STOCK && observedDemand.every((d) => d === observedDemand[0]),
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
 *   rule  = forecast + alpha * (target - netStock - beta * supplyLine)
 *   order = smoothing * lastOrder + (1 - smoothing) * rule
 * Humans under-weight the supply line (beta well below 1), which is what
 * creates the bullwhip effect. Students also stick to their previous order
 * (smoothing), so once they panic they keep over-ordering for weeks.
 *
 * The target is not fixed: it starts at the position the game begins in and
 * moves to the persona's own stockTarget as the player's stock runs down (see
 * stockPressure). So a robot orders calmly until the demand change has
 * actually reached it, as students do.
 */
export function anchorAndAdjust(f: OrderFeatures, p: RobotPersona): number {
  const forecast = smoothedDemand(f.observedDemand, p.theta);
  const target = effectiveStockTarget(p, stockPressure(f.lowestNetStock));
  const rule = forecast + p.alpha * (target - f.netStock - p.beta * f.supplyLine);
  return p.smoothing * f.lastOrder + (1 - p.smoothing) * rule;
}

// ---- deterministic randomness -------------------------------------------------
// Orders must not change if the host's auto-advance runs twice, so all
// randomness is seeded from the team, role, round and week.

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

/** The newest demand signal: the customer demand (retailer) or the incoming order. */
export function latestDemand(f: OrderFeatures): number {
  return f.observedDemand.length ? f.observedDemand[f.observedDemand.length - 1] : 4;
}

/**
 * One human-like order for a robot seat. Students mostly act on habit: in many
 * weeks they repeat last week's order, or simply pass on what they were asked
 * for. Only in the other weeks do they work out an order (Sterman's rule plus
 * randomness), which is where the panic orders come from.
 *
 * Until something happens to a player (see OrderFeatures.undisturbed) students
 * are far steadier than later in the game, so those weeks use habit shares and
 * randomness measured on such weeks alone. This is what keeps a robot from
 * reacting before the change in demand has travelled up the chain to it.
 */
export function humanLikeOrder(
  team: TeamState,
  role: Role,
  config: GameConfig,
  round: number,
  persona: RobotPersona = personaFor(team.id, role, round)
): number {
  const f = orderFeatures(team, role, config);
  const rand = mulberry32(hashString(`order|${team.id}|${role}|${round}|${team.currentWeek}`));
  const calm = f.undisturbed;
  const repeat = calm ? ROBOT_CALIBRATION.calmRepeat : persona.repeat;
  const passThrough = calm ? ROBOT_CALIBRATION.calmPassThrough : persona.passThrough;
  const habit = rand();
  if (habit < repeat) return f.lastOrder;
  if (habit < repeat + passThrough) return latestDemand(f);
  const base = Math.max(0, anchorAndAdjust(f, persona));
  // Randomness grows with the size of the order, as it does for students.
  const noise = calm ? ROBOT_CALIBRATION.calmNoise : persona.noise * ROBOT_CALIBRATION.noiseScale;
  const scale = noise * (base + NOISE_FLOOR);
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
