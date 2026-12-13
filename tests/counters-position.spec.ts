// Animated counters finish quickly, and the inventory position adds up.
import { test, expect } from "@playwright/test";
import { counterSteps } from "../src/utils/counterSteps";
import { inventoryPosition } from "../src/logic/inventoryPosition";
import { createInitialTeamState, defaultConfig } from "../src/logic/gameModel";
import { simulateWeek } from "../src/logic/gameEngine";

test.describe("counter steps", () => {
  test("small changes tick one unit at a time", () => {
    expect(counterSteps(12, 15)).toEqual([13, 14, 15]);
    expect(counterSteps(5, 2)).toEqual([4, 3, 2]);
    expect(counterSteps(7, 7)).toEqual([]);
  });

  test("large changes take at most seven ticks and end exactly on the number", () => {
    for (const [from, to] of [[12, 100], [400, 0], [0, 1999], [3, 11]]) {
      const steps = counterSteps(from, to);
      expect(steps.length).toBeLessThanOrEqual(7);
      expect(steps[steps.length - 1]).toBe(to);
      const dir = Math.sign(to - from);
      let prev = from;
      for (const v of steps) {
        expect(Math.sign(v - prev)).toBe(dir);
        prev = v;
      }
    }
  });
});

test.describe("inventory position", () => {
  test("starts at stock plus what is in the pipeline", () => {
    const team = createInitialTeamState("t", "T");
    const config = defaultConfig();
    for (const role of ["retailer", "wholesaler", "distributor", "factory"] as const) {
      const s = team.stages[role];
      const p = inventoryPosition(team, role, config);
      expect(p.position).toBe(s.inventory - s.backlog + (s.delay1 ?? 0) + (s.delay2 ?? 0));
      expect(p.position).toBe(p.inventory - p.backlog + p.onOrder);
    }
  });

  test("counts what the supplier still owes", () => {
    const config = defaultConfig();
    let team = createInitialTeamState("t", "T");
    // The wholesaler orders far more than the distributor can ship.
    for (let w = 0; w < 6; w++) {
      team = simulateWeek(team, config, { retailer: 4, wholesaler: 40, distributor: 0, factory: 0 }).nextTeam;
    }
    const owed = team.stages.distributor.backlog;
    expect(owed).toBeGreaterThan(0);
    const w = team.stages.wholesaler;
    expect(inventoryPosition(team, "wholesaler", config).onOrder).toBe((w.delay1 ?? 0) + (w.delay2 ?? 0) + owed);
  });
});
