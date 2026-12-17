// Pure-logic tests (no browser page): the order advisor.
import { test, expect } from "@playwright/test";
import { createInitialTeamState, defaultConfig, GameConfig, ROLES, Role, TeamState } from "../src/logic/gameModel";
import { simulateWeek } from "../src/logic/gameEngine";
import { computeOrdersForWeek } from "../src/logic/robotOrders";
import { adviceChoiceOf, adviseOrder, explainAdvice, leadTimeOf } from "../src/logic/advisor";

/** Plays a round where `advised` roles always follow the advisor and the rest are student-like robots. */
function play(id: string, config: GameConfig, advised: Role[]): TeamState {
  let team = createInitialTeamState(id, id);
  for (const role of ROLES) team.stages[role].isRobot = !advised.includes(role);
  for (let w = 1; w <= config.nWeeks; w++) {
    const partial: Partial<Record<Role, number>> = {};
    for (const role of advised) partial[role] = adviseOrder(team, role, config).order;
    team = simulateWeek(team, config, computeOrdersForWeek(team, config, partial, 1)).nextTeam;
  }
  return team;
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const ownCost = (t: TeamState, role: Role) => t.stages[role].history.reduce((s, h) => s + h.cost, 0);

test.describe("order advisor", () => {
  const config: GameConfig = { ...defaultConfig(), robotStyle: "human" };

  test("teams that follow the advisor cost far less than student-like teams", () => {
    const ids = Array.from({ length: 60 }, (_, i) => `adv-${i}`);
    const advised = median(ids.map((id) => play(id, config, [...ROLES]).totalCost));
    const robots = median(ids.map((id) => play(id, config, []).totalCost));
    expect(advised).toBeLessThan(robots * 0.4);
  });

  test("following it lowers your own cost in every role", () => {
    // Team by team: the same team with and without the advisor in one seat.
    // (Own costs are far too spread out to compare two medians reliably.)
    // Measured on 3 x 1,000 teams: cheaper in 74-85% of teams, typical cost
    // ratio 0.48-0.79 depending on the role.
    const ids = Array.from({ length: 300 }, (_, i) => `own-${i}`);
    const without = ids.map((id) => play(id, config, []));
    for (const role of ROLES) {
      const ratios = ids.map((id, i) => ownCost(play(id, config, [role]), role) / Math.max(1, ownCost(without[i], role)));
      expect(ratios.filter((r) => r < 1).length / ratios.length, role).toBeGreaterThan(0.65);
      expect(median(ratios), role).toBeLessThan(0.9);
    }
  });

  test("is deterministic, whole, non-negative and within the weekly cap", () => {
    const capped: GameConfig = { ...config, maxOrder: 10 };
    let team = play("cap", config, []);
    team = { ...team, currentWeek: 5 };
    for (const role of ROLES) {
      const a = adviseOrder(team, role, capped);
      expect(a.order).toBe(adviseOrder(team, role, capped).order);
      expect(Number.isInteger(a.order)).toBe(true);
      expect(a.order).toBeGreaterThanOrEqual(0);
      expect(a.order).toBeLessThanOrEqual(10);
    }
  });

  test("orders about the demand at the start (the game begins in balance)", () => {
    const team = createInitialTeamState("t", "t");
    for (const role of ROLES) {
      expect(adviseOrder(team, role, config).order, role).toBeGreaterThanOrEqual(0);
      expect(adviseOrder(team, role, config).order, role).toBeLessThanOrEqual(4);
    }
  });

  test("allows for the extra order delay, except at the factory", () => {
    expect(leadTimeOf("retailer", { extraOrderDelay: false })).toBe(2);
    expect(leadTimeOf("retailer", { extraOrderDelay: true })).toBe(3);
    expect(leadTimeOf("factory", { extraOrderDelay: true })).toBe(2);
  });

  test("explains itself in plain sentences that end with the suggested order", () => {
    const team = play("explain", { ...config, nWeeks: 8 }, []);
    const advice = adviseOrder(team, "wholesaler", config);
    const lines = explainAdvice(advice, "wholesaler");
    expect(lines.length).toBeGreaterThanOrEqual(4);
    expect(lines[lines.length - 1]).toContain(`${advice.order} unit`);
    expect(explainAdvice(adviseOrder(team, "retailer", config), "retailer")[0]).toContain("Customers");
  });

  test("classifies what the student did with the advice", () => {
    expect(adviceChoiceOf(7, 7, true)).toBe("delegated");
    expect(adviceChoiceOf(7, 7, false)).toBe("accepted");
    expect(adviceChoiceOf(9, 7, false)).toBe("adjusted");
  });
});
