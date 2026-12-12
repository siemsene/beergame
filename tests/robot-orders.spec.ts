// Pure-logic tests (no browser page): how robot seats place orders.
import { test, expect } from "@playwright/test";
import { createInitialTeamState, defaultConfig, GameConfig, ROLES, TeamState } from "../src/logic/gameModel";
import { simulateWeek } from "../src/logic/gameEngine";
import { computeOrdersForWeek, humanLikeOrder, robotStyleOf, roundLikeAStudent } from "../src/logic/robotOrders";

function robotTeam(id: string): TeamState {
  const team = createInitialTeamState(id, id);
  for (const role of ROLES) team.stages[role].isRobot = true;
  return team;
}

function playRound(id: string, config: GameConfig): TeamState {
  let team = robotTeam(id);
  for (let w = 1; w <= config.nWeeks; w++) {
    team = simulateWeek(team, config, computeOrdersForWeek(team, config, {}, 1)).nextTeam;
  }
  return team;
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const stdDev = (xs: number[]) => {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
};

test.describe("robot orders", () => {
  test("sessions saved before the setting existed get student-like robots", () => {
    const { robotStyle: _omit, ...legacy } = defaultConfig();
    expect(_omit).toBe("human");
    expect(robotStyleOf(legacy)).toBe("human");
    expect(robotStyleOf({ robotStyle: "steady" })).toBe("steady");
  });

  test("human seats always keep their submitted order", () => {
    const team = robotTeam("t1");
    team.stages.wholesaler.isRobot = false;
    for (const robotStyle of ["human", "steady"] as const) {
      const orders = computeOrdersForWeek(team, { ...defaultConfig(), robotStyle }, { wholesaler: 13.4 });
      expect(orders.wholesaler).toBe(13);
    }
  });

  test("steady robots pass on the incoming order, give or take one", () => {
    const cfg = { ...defaultConfig(), robotStyle: "steady" as const };
    const team = robotTeam("t2");
    team.stages.distributor.incomingOrder = 9;
    const orders = computeOrdersForWeek(team, cfg);
    expect(Math.abs(orders.distributor - 9)).toBeLessThanOrEqual(1);
  });

  test("a student-like robot gives the same order if the week is processed twice", () => {
    const cfg = defaultConfig();
    let team = robotTeam("t3");
    for (let w = 0; w < 8; w++) team = simulateWeek(team, cfg, computeOrdersForWeek(team, cfg, {}, 2)).nextTeam;
    for (const role of ROLES) {
      const order = humanLikeOrder(team, role, cfg, 2);
      expect(humanLikeOrder(team, role, cfg, 2)).toBe(order);
      expect(Number.isInteger(order) && order >= 0).toBe(true);
    }
  });

  test("large robot orders are round numbers, as students type them", () => {
    expect(roundLikeAStudent(7.4)).toBe(7);
    expect(roundLikeAStudent(23)).toBe(25);
    expect(roundLikeAStudent(67)).toBe(70);
  });

  test("student-like robots create a bullwhip and cost clearly more than steady robots", () => {
    const human = { ...defaultConfig(), robotStyle: "human" as const };
    const steady = { ...defaultConfig(), robotStyle: "steady" as const };
    const humanTeams = Array.from({ length: 200 }, (_, i) => playRound(`h${i}`, human));
    const steadyTeams = Array.from({ length: 200 }, (_, i) => playRound(`s${i}`, steady));

    expect(median(humanTeams.map((t) => t.totalCost))).toBeGreaterThan(
      1.5 * median(steadyTeams.map((t) => t.totalCost))
    );
    const orderSd = (role: (typeof ROLES)[number]) =>
      median(humanTeams.map((t) => stdDev(t.stages[role].history.map((h) => h.orderPlaced))));
    expect(orderSd("factory")).toBeGreaterThan(orderSd("retailer"));
  });
});
