// Pure-logic tests (no browser page): which teams the host plays forward.
import { test, expect } from "@playwright/test";
import { createInitialTeamState, defaultConfig, GameConfig, ROLES, TeamState } from "../src/logic/gameModel";
import { classWeek, playTeamWeek, teamsToAdvance, weekProgress } from "../src/logic/syncWeeks";

function team(id: string, week: number, humans: number, submitted: number): TeamState {
  const t = createInitialTeamState(id, id);
  t.currentWeek = week;
  ROLES.forEach((role, i) => {
    t.stages[role].isRobot = i >= humans;
    if (i < submitted) t.ordersSubmitted[role] = true;
  });
  return t;
}

const free: GameConfig = { ...defaultConfig(), syncWeeks: false };
const sync: GameConfig = { ...defaultConfig(), syncWeeks: true };

test.describe("synchronized weeks", () => {
  test("off: every ready team advances on its own", () => {
    const teams = [team("a", 3, 4, 4), team("b", 3, 4, 2), team("c", 5, 2, 2)];
    expect(teamsToAdvance(teams, free).sort()).toEqual(["a", "c"]);
  });

  test("sessions saved before the setting existed are not synchronized", () => {
    const { syncWeeks: _omit, ...legacy } = defaultConfig();
    expect(_omit).toBe(false);
    const teams = [team("a", 3, 4, 4), team("b", 3, 4, 2)];
    expect(teamsToAdvance(teams, legacy as GameConfig)).toEqual(["a"]);
  });

  test("on: a ready team waits for the other teams on its week", () => {
    const teams = [team("a", 3, 4, 4), team("b", 3, 4, 2)];
    expect(teamsToAdvance(teams, sync)).toEqual([]);
    teams[1].ordersSubmitted = { retailer: true, wholesaler: true, distributor: true, factory: true };
    expect(teamsToAdvance(teams, sync).sort()).toEqual(["a", "b"]);
  });

  test("on: a team seated later plays at its own pace without holding up the class", () => {
    const teams = [team("a", 10, 4, 4), team("b", 10, 4, 4), team("late", 1, 2, 0)];
    expect(teamsToAdvance(teams, sync).sort()).toEqual(["a", "b"]);
    teams[2].ordersSubmitted = { retailer: true, wholesaler: true };
    expect(teamsToAdvance(teams, sync).sort()).toEqual(["a", "b", "late"]);
  });

  test("on: finished teams and all-robot teams never block anyone", () => {
    const done = team("done", 41, 4, 0);
    const robots = team("robots", 7, 0, 0);
    const waiting = team("w", 7, 4, 3);
    expect(teamsToAdvance([done, robots, waiting], sync)).toEqual([]);
    waiting.ordersSubmitted.factory = true;
    expect(teamsToAdvance([done, robots, waiting], sync).sort()).toEqual(["robots", "w"]);
  });

  test("class week and progress for the host", () => {
    const teams = [team("a", 4, 4, 4), team("b", 4, 4, 1), team("c", 4, 4, 4), team("late", 2, 1, 0)];
    expect(classWeek(teams, sync)).toBe(4);
    expect(weekProgress(teams, sync, 4)).toEqual({ ready: 2, total: 3 });
    expect(classWeek([team("done", 41, 4, 4)], sync)).toBeNull();
  });

  test("playing a week moves pending advice into that week's history", () => {
    const t = team("a", 1, 2, 2);
    t.pendingOrders = { retailer: 6, wholesaler: 9 };
    t.pendingAdvice = {
      retailer: { recommended: 6, choice: "accepted", decisionMs: 4200 },
      wholesaler: { recommended: 5, choice: "adjusted" },
    };
    const next = playTeamWeek(t, free, 1);
    expect(next.currentWeek).toBe(2);
    expect(next.stages.retailer.history[0].orderPlaced).toBe(6);
    expect(next.stages.retailer.history[0].advice).toEqual({ recommended: 6, choice: "accepted", decisionMs: 4200 });
    expect(next.stages.wholesaler.history[0].advice).toEqual({ recommended: 5, choice: "adjusted" });
    expect(next.stages.distributor.history[0].advice).toBeUndefined();
    expect(next.pendingAdvice).toEqual({});
    expect(next.pendingOrders).toEqual({});
    expect(next.ordersSubmitted).toEqual({});
  });
});
