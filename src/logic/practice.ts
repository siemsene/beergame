// src/logic/practice.ts
// Practice mode: one person plays a single role against three robot partners
// on a randomised customer-demand stream, then is scored against a typical
// all-robot supply chain facing the same demand.
//
// Everything here is pure and deterministic given (runId, seed, role, orders),
// so the Cloud Function can replay a finished game and compute the leaderboard
// score itself instead of trusting the browser. This file is copied into
// functions/src/shared by scripts/sync-shared-logic.mjs.
import { simulateWeek } from "./gameEngine";
import { createInitialTeamState, defaultConfig, GameConfig, Role, ROLES, TeamState } from "./gameModel";
import { clampOrder, maxOrderOf } from "./orderLimits";
import { hashString, mulberry32 } from "./random";
import { computeOrdersForWeek, humanLikeOrder } from "./robotOrders";
import { ROBOT_PERSONAS } from "./robotPersonas";

/** Length of a practice game, in weeks. */
export const PRACTICE_WEEKS = 30;

/** Robot personas share the round number 1 in practice games. */
const PRACTICE_ROUND = 1;

function randInt(rand: () => number, min: number, max: number): number {
  return min + Math.floor(rand() * (max - min + 1));
}

/**
 * Customer demand for a practice game.
 *  - Weeks 1-4: exactly 4 (the supply chain starts in balance at 4 a week).
 *  - A step change in week 5-8 to a new level between 6 and 12.
 *  - Half the games get a second shift in week 15-22, 2-4 units up or down
 *    (level kept between 3 and 14).
 *  - From the first step on, each week varies by -2..+2 around the level,
 *    most often by 0 (weights 1:2:4:2:1).
 */
export function practiceDemand(seed: number, nWeeks = PRACTICE_WEEKS): number[] {
  const rand = mulberry32(hashString(`practice-demand|${seed >>> 0}`));
  const firstShift = randInt(rand, 5, 8);
  const firstLevel = randInt(rand, 6, 12);
  const hasSecondShift = rand() < 0.5;
  const secondShift = randInt(rand, 15, 22);
  const magnitude = randInt(rand, 2, 4);
  const direction = rand() < 0.5 ? -1 : 1;
  const secondLevel = Math.min(14, Math.max(3, firstLevel + direction * magnitude));

  const noiseSteps = [-2, -1, -1, 0, 0, 0, 0, 1, 1, 2];
  const demand: number[] = [];
  for (let week = 1; week <= nWeeks; week++) {
    if (week < firstShift) {
      demand.push(4);
      continue;
    }
    const level = hasSecondShift && week >= secondShift ? secondLevel : firstLevel;
    const noise = noiseSteps[Math.floor(rand() * noiseSteps.length)];
    demand.push(Math.max(0, level + noise));
  }
  return demand;
}

/** Game settings for a practice game: classroom defaults, 30 weeks, randomised demand. */
export function practiceConfig(seed: number): GameConfig {
  return {
    ...defaultConfig(),
    nWeeks: PRACTICE_WEEKS,
    customerDemand: practiceDemand(seed, PRACTICE_WEEKS),
    extraOrderDelay: false,
    displayUpstreamBackorders: false,
    robotStyle: "human",
  };
}

/** Week-1 team for a practice game: the player's seat is human, the rest are robots. */
export function createPracticeTeam(runId: string, role: Role): TeamState {
  const team = createInitialTeamState(runId, "Practice");
  for (const r of ROLES) {
    team.stages[r].isRobot = r !== role;
  }
  team.stages[role].playerName = "You";
  team.humanCount = 1;
  return team;
}

/** Play one week: the player's order plus the three robots' orders. */
export function practiceStep(team: TeamState, config: GameConfig, role: Role, order: number): TeamState {
  const orders = computeOrdersForWeek(team, config, { [role]: order }, PRACTICE_ROUND);
  const { nextTeam } = simulateWeek(team, config, orders);
  nextTeam.pendingOrders = {};
  nextTeam.ordersSubmitted = {};
  return nextTeam;
}

/** Replay a whole practice game (or its first orders.length weeks) from its orders. */
export function replayPractice(runId: string, seed: number, role: Role, orders: number[]): TeamState {
  const config = practiceConfig(seed);
  let team = createPracticeTeam(runId, role);
  for (const order of orders.slice(0, config.nWeeks)) {
    team = practiceStep(team, config, role, order);
  }
  return team;
}

/** The player's orders so far, read back from a team's history. */
export function ordersFromTeam(team: TeamState, role: Role): number[] {
  return team.stages[role].history.map((h) => h.orderPlaced);
}

/** Null when the orders are a complete, legal practice game; otherwise why not. */
export function validatePracticeOrders(orders: unknown): string | null {
  if (!Array.isArray(orders)) return "Orders must be a list.";
  if (orders.length !== PRACTICE_WEEKS) return `Expected ${PRACTICE_WEEKS} weekly orders.`;
  const cap = maxOrderOf(defaultConfig());
  for (const o of orders) {
    if (typeof o !== "number" || !Number.isInteger(o) || o < 0 || o > cap) {
      return `Each order must be a whole number from 0 to ${cap}.`;
    }
  }
  return null;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Total cost of a typical student team facing the same demand: the player's
 * seat is played in turn by every robot persona fitted for that role (the
 * other three seats keep the same personas and random draws as in the
 * player's game), and the median supply-chain cost is taken.
 */
export function practiceBenchmark(runId: string, seed: number, role: Role): number {
  const config = practiceConfig(seed);
  const pool = ROBOT_PERSONAS[role]?.length ? ROBOT_PERSONAS[role] : ROBOT_PERSONAS.all;
  const costs = pool.map((persona) => {
    let team = createPracticeTeam(runId, role);
    for (let w = 1; w <= config.nWeeks; w++) {
      const order = clampOrder(humanLikeOrder(team, role, config, PRACTICE_ROUND, persona), config);
      team = practiceStep(team, config, role, order);
    }
    return team.totalCost;
  });
  return median(costs);
}

export interface PracticeResult {
  /** Total supply-chain cost of the player's game. */
  chainCost: number;
  /** Cost at the player's own stage. */
  ownCost: number;
  /** Median supply-chain cost of a typical all-robot team on the same demand. */
  benchmarkCost: number;
  /** Percent cheaper than the benchmark (negative: more expensive), one decimal. */
  score: number;
}

export function scoreAgainstBenchmark(chainCost: number, benchmarkCost: number): number {
  if (benchmarkCost <= 0) return 0;
  return Math.round(((benchmarkCost - chainCost) / benchmarkCost) * 1000) / 10;
}

/** Score a finished practice game. */
export function scorePractice(runId: string, seed: number, role: Role, orders: number[]): PracticeResult {
  const team = replayPractice(runId, seed, role, orders);
  const chainCost = team.totalCost;
  const ownCost = team.stages[role].history.reduce((sum, h) => sum + h.cost, 0);
  const benchmarkCost = practiceBenchmark(runId, seed, role);
  return { chainCost, ownCost, benchmarkCost, score: scoreAgainstBenchmark(chainCost, benchmarkCost) };
}

/** A score as players read it, e.g. "23.4% cheaper" than a typical team. */
export function formatPracticeScore(score: number): string {
  if (score > 0) return `${score.toFixed(1)}% cheaper`;
  if (score < 0) return `${Math.abs(score).toFixed(1)}% costlier`;
  return "same cost";
}
