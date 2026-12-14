// src/logic/syncWeeks.ts
// Which teams the host plays forward, and playing one team's week. Pure, so it
// can be tested without Firestore.
import { GameConfig, ROLES, syncWeeksOf, TeamState, WeekRecord } from "./gameModel";
import { computeOrdersForWeek } from "./robotOrders";
import { simulateWeek } from "./gameEngine";

/** Still has weeks to play. */
export function isPlaying(team: TeamState, config: Pick<GameConfig, "nWeeks">): boolean {
  return team.currentWeek <= config.nWeeks;
}

/** Every student on the team has placed this week's order (robots never wait). */
export function teamIsReady(team: TeamState): boolean {
  return ROLES.every((role) => team.stages[role].isRobot || team.ordersSubmitted?.[role] === true);
}

/**
 * Ids of the teams whose week should be played now.
 * - Without synchronized weeks: every team whose students have all ordered.
 * - With synchronized weeks: teams on the same week move on together, once all
 *   of them are ready. A team seated later (starting at week 1) plays at its own
 *   pace and joins the rest of the class when it catches up.
 */
export function teamsToAdvance(teams: TeamState[], config: GameConfig): string[] {
  const playing = teams.filter((team) => isPlaying(team, config));
  if (!syncWeeksOf(config)) {
    return playing.filter(teamIsReady).map((team) => team.id);
  }
  const byWeek = new Map<number, TeamState[]>();
  for (const team of playing) {
    const group = byWeek.get(team.currentWeek) ?? [];
    group.push(team);
    byWeek.set(team.currentWeek, group);
  }
  const ids: string[] = [];
  for (const group of byWeek.values()) {
    if (group.every(teamIsReady)) ids.push(...group.map((team) => team.id));
  }
  return ids;
}

/** How many teams on `week` are ready, out of all teams still playing that week. */
export function weekProgress(teams: TeamState[], config: GameConfig, week: number) {
  const onWeek = teams.filter((team) => isPlaying(team, config) && team.currentWeek === week);
  return { ready: onWeek.filter(teamIsReady).length, total: onWeek.length };
}

/** The week most teams still playing are on (ties: the earliest). Null when every team is done. */
export function classWeek(teams: TeamState[], config: GameConfig): number | null {
  const counts = new Map<number, number>();
  for (const team of teams) {
    if (!isPlaying(team, config)) continue;
    counts.set(team.currentWeek, (counts.get(team.currentWeek) ?? 0) + 1);
  }
  let best: number | null = null;
  for (const [week, n] of counts) {
    if (best === null || n > (counts.get(best) ?? 0) || (n === counts.get(best) && week < best)) best = week;
  }
  return best;
}

/**
 * Plays one team's week: robot orders, the simulation, and the advisor's
 * suggestions for the week moved from pendingAdvice into each role's history.
 */
export function playTeamWeek(team: TeamState, config: GameConfig, round: number): TeamState {
  const orders = computeOrdersForWeek(team, config, team.pendingOrders || {}, round);
  const { nextTeam } = simulateWeek(team, config, orders);
  const advice = team.pendingAdvice ?? {};
  for (const role of ROLES) {
    const record = advice[role];
    const history = nextTeam.stages[role].history;
    if (record && !team.stages[role].isRobot && history.length > 0) {
      const last: WeekRecord = history[history.length - 1];
      last.advice = { recommended: record.recommended, choice: record.choice };
      if (typeof record.decisionMs === "number") last.advice.decisionMs = record.decisionMs;
    }
  }
  nextTeam.pendingOrders = {};
  nextTeam.ordersSubmitted = {};
  nextTeam.pendingAdvice = {};
  return nextTeam;
}
