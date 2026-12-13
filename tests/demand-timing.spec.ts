// Pure-logic tests (no browser page): when the customer demand step happens.
import { test, expect } from "@playwright/test";
import { createInitialTeamState, defaultConfig } from "../src/logic/gameModel";
import { simulateWeek } from "../src/logic/gameEngine";

test.describe("customer demand timing", () => {
  test("demand is 4 in weeks 1-4 and 8 from week 5, matching what the retailer sees", () => {
    const config = defaultConfig();
    let team = createInitialTeamState("t1", "t1");
    const four = { retailer: 4, wholesaler: 4, distributor: 4, factory: 4 };

    for (let w = 1; w <= 8; w++) {
      const shown = team.stages.retailer.incomingOrder;
      team = simulateWeek(team, config, four).nextTeam;
      const h = team.stages.retailer.history[w - 1];
      expect(h.week).toBe(w);
      expect(h.demandThisWeek).toBe(w < 5 ? 4 : 8);
      // The demand shown before the week is the demand actually served in it.
      expect(h.demandThisWeek).toBe(shown);
    }
  });

  test("demand past the end of the schedule repeats the last value", () => {
    const config = { ...defaultConfig(), nWeeks: 6, customerDemand: [4, 4, 4, 4, 8, 12] };
    let team = createInitialTeamState("t1", "t1");
    const four = { retailer: 4, wholesaler: 4, distributor: 4, factory: 4 };
    for (let w = 1; w <= 6; w++) team = simulateWeek(team, config, four).nextTeam;
    expect(team.stages.retailer.history.map((h) => h.demandThisWeek)).toEqual([4, 4, 4, 4, 8, 12]);
    expect(team.stages.retailer.incomingOrder).toBe(12);
  });
});
