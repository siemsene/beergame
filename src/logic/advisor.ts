// src/logic/advisor.ts
// The order advisor: a textbook inventory rule (order-up-to with a smoothed
// demand forecast), not a language model. It only uses what the student can
// see or work out from their own screen: the demand they have been asked for,
// their stock and backlog, and what they have on order. Everything is
// deterministic, so the browser, the server and the host compute the same
// suggestion from the same team state.
import { AdviceChoice, GameConfig, Role, TeamState } from "./gameModel";
import { clampOrder } from "./orderLimits";
import { inventoryPosition } from "./inventoryPosition";
import { orderFeatures, smoothedDemand } from "./robotOrders";

// Tuned by simulation (standard setup): teams where every seat follows the
// advisor cost about 1,500 against about 6,100 for student-like robots. One seat
// following it has a lower own cost in about four teams out of five, whatever
// its role, and typically saves a quarter (factory, distributor) to a half
// (retailer). Measured on 3 x 1,000 teams with the robots as recalibrated on
// 2026-12-17.
// Faster forecasts or closing the whole gap at once made orders swing more
// without lowering costs.
/** Weight of the newest demand in the forecast (exponential smoothing). */
export const ADVISOR_THETA = 0.2;
/** Share of the gap to the target closed each week (1 = all of it). */
export const ADVISOR_GAMMA = 0.75;

export interface Advice {
  /** The suggested order. */
  order: number;
  /** Expected demand per week. */
  forecast: number;
  /** Weeks between placing an order and the beer arriving. */
  leadTime: number;
  /** Inventory position the advisor aims for: covers the lead time and this week. */
  target: number;
  inventory: number;
  backlog: number;
  onOrder: number;
  /** inventory - backlog + onOrder */
  position: number;
}

/** Weeks until an order turns into stock: two weeks shipping (or brewing), plus one with the extra order delay. */
export function leadTimeOf(role: Role, config: Pick<GameConfig, "extraOrderDelay">): number {
  return role !== "factory" && config.extraOrderDelay ? 3 : 2;
}

export function adviseOrder(team: TeamState, role: Role, config: GameConfig): Advice {
  const features = orderFeatures(team, role, config);
  const pos = inventoryPosition(team, role, config);
  const forecast = smoothedDemand(features.observedDemand, ADVISOR_THETA);
  const leadTime = leadTimeOf(role, config);
  const target = forecast * (leadTime + 1);
  const raw = forecast + ADVISOR_GAMMA * (target - pos.position);
  return {
    order: clampOrder(raw, config),
    forecast,
    leadTime,
    target,
    inventory: pos.inventory,
    backlog: pos.backlog,
    onOrder: pos.onOrder,
    position: pos.position,
  };
}

/** Classifies a submitted order against the advisor's suggestion. */
export function adviceChoiceOf(order: number, recommended: number, delegated: boolean): AdviceChoice {
  if (delegated) return "delegated";
  return order === recommended ? "accepted" : "adjusted";
}

const round1 = (x: number) => Math.round(x * 10) / 10;
const fmt = (x: number) => {
  const r = round1(x);
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
};
const units = (n: number) => `${fmt(n)} ${round1(n) === 1 ? "unit" : "units"}`;

/** A few plain sentences on why the advisor suggests its order. */
export function explainAdvice(advice: Advice, role: Role): string[] {
  const asked = role === "retailer" ? "Customers have been buying" : "You have been asked for";
  const lines = [
    `${asked} about ${units(advice.forecast)} a week lately, so I expect about that much each week.`,
    `Beer you order now arrives in about ${advice.leadTime} weeks. To cover that wait and this week, you want about ${units(advice.target)} in stock or on the way.`,
  ];
  const parts = [`${units(advice.inventory)} in stock`];
  if (advice.backlog > 0) parts.push(`you owe ${units(advice.backlog)}`);
  parts.push(`${units(advice.onOrder)} already on the way`);
  lines.push(`Right now you have ${parts.join(", ")}: ${units(advice.position)} in all.`);
  const gap = advice.target - advice.position;
  if (Math.abs(gap) < 0.5) {
    lines.push(`That is about right, so I suggest ordering what you expect to sell: ${units(advice.order)}.`);
  } else if (gap > 0) {
    lines.push(
      `That is ${units(gap)} short, so I suggest ordering a bit more than you expect to sell, making up the gap over the next few weeks rather than all at once: ${units(advice.order)}.`
    );
  } else {
    lines.push(
      `That is ${units(-gap)} more than needed, so I suggest ordering less than you expect to sell and letting the extra run down over the next few weeks: ${units(advice.order)}.`
    );
  }
  return lines;
}
