// Pure-logic tests (no browser page): statistics for the experiment debrief.
// Reference values computed with SciPy 1.18 (scipy.stats.permutation_test, exact).
import { test, expect } from "@playwright/test";
import { createInitialTeamState, ROLES } from "../src/logic/gameModel";
import {
  adviceTally,
  bootstrapDiffCi,
  compareWithControl,
  hedgesG,
  holm,
  permutationTest,
  sampleSd,
  teamOutcome,
} from "../src/logic/experimentStats";

const control = [5200, 6100, 4800, 7300, 5900];
const treated = [3100, 4200, 2900, 3600];

test.describe("experiment statistics", () => {
  test("exact permutation p-value matches SciPy", () => {
    const { p, exact } = permutationTest(control, treated);
    expect(exact).toBe(true);
    expect(p).toBeCloseTo(0.015873015873, 9);
  });

  test("Monte Carlo p-value is close to the exact one for larger groups", () => {
    const a = Array.from({ length: 14 }, (_, i) => 100 + ((i * 37) % 23));
    const b = Array.from({ length: 14 }, (_, i) => 104 + ((i * 29) % 23));
    const { p, exact } = permutationTest(a, b, "mc");
    expect(exact).toBe(false);
    // SciPy with 200,000 resamples: 0.286
    expect(Math.abs(p - 0.286)).toBeLessThan(0.03);
    const same = permutationTest(a, [...a], "same");
    expect(same.p).toBeGreaterThan(0.9);
  });

  test("Hedges' g and standard deviation match SciPy/NumPy", () => {
    expect(hedgesG(control, treated)!).toBeCloseTo(-2.6137992423, 8);
    expect(sampleSd(control)).toBeCloseTo(960.728889958, 6);
    expect(hedgesG([1], [2, 3])).toBeNull();
  });

  test("Holm correction", () => {
    const adj = holm([0.01, 0.04, 0.03]);
    expect(adj[0]).toBeCloseTo(0.03, 12);
    expect(adj[1]).toBeCloseTo(0.06, 12);
    expect(adj[2]).toBeCloseTo(0.06, 12);
  });

  test("bootstrap interval brackets the observed difference", () => {
    const [lo, hi] = bootstrapDiffCi(control, treated, "ci");
    const diff = treated.reduce((a, b) => a + b, 0) / 4 - control.reduce((a, b) => a + b, 0) / 5;
    expect(lo).toBeLessThan(diff);
    expect(hi).toBeGreaterThan(diff);
    expect(hi).toBeLessThan(0);
  });

  test("compares every condition with the first", () => {
    const outcomes = [
      ...control.map((c, i) => ({ teamId: `a${i}`, teamName: "", armId: "A", humanCount: 4, totalCost: c, bullwhip: null, followShare: null })),
      ...treated.map((c, i) => ({ teamId: `b${i}`, teamName: "", armId: "B", humanCount: 4, totalCost: c, bullwhip: null, followShare: null })),
    ];
    const [c] = compareWithControl(outcomes, ["A", "B"], "totalCost", "s");
    expect(c.armId).toBe("B");
    expect(c.p).toBeCloseTo(0.015873015873, 9);
    expect(c.pAdjusted).toBe(c.p);
    expect(c.relDiff!).toBeCloseTo(3450 / 5860 - 1, 9);
  });

  test("team outcomes and advice use come from the weekly records", () => {
    const team = createInitialTeamState("t", "t");
    team.armId = "B";
    team.stages.factory.isRobot = true;
    const rec = (orderPlaced: number, advice?: { recommended: number; choice: "accepted" | "adjusted" | "delegated" | "own"; decisionMs?: number }) => ({
      week: 1, orderPlaced, demandThisWeek: 4, shipped: 4, inventoryEnd: 0, backlogEnd: 0, cost: 0, ...(advice ? { advice } : {}),
    });
    team.stages.retailer.history = [rec(5, { recommended: 5, choice: "accepted", decisionMs: 3000 }), rec(9, { recommended: 5, choice: "adjusted", decisionMs: 9000 })];
    team.stages.wholesaler.history = [rec(4, { recommended: 4, choice: "delegated" }), rec(4)];
    const o = teamOutcome(team);
    expect(o.humanCount).toBe(3);
    expect(o.followShare).toBeCloseTo(2 / 3, 12);
    const t = adviceTally([team]);
    expect([t.delegated, t.accepted, t.adjusted, t.own]).toEqual([1, 1, 1, 0]);
    expect(t.meanDeviation).toBe(4);
    expect(t.medianDecisionSec).toBe(6);
    expect(ROLES.length).toBe(4);
  });
});
