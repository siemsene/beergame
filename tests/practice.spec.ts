// Pure-logic tests (no browser page): practice-mode demand, replay and scoring.
import { test, expect } from "@playwright/test";
import { ROLES } from "../src/logic/gameModel";
import {
  createPracticeTeam,
  ordersFromTeam,
  PRACTICE_WEEKS,
  practiceBenchmark,
  practiceConfig,
  practiceDemand,
  practiceStep,
  replayPractice,
  scoreAgainstBenchmark,
  scorePractice,
  validatePracticeOrders,
} from "../src/logic/practice";

test.describe("practice demand", () => {
  test("is the same for the same seed and differs between seeds", () => {
    expect(practiceDemand(12345)).toEqual(practiceDemand(12345));
    const distinct = new Set(Array.from({ length: 20 }, (_, i) => practiceDemand(i).join(",")));
    expect(distinct.size).toBeGreaterThan(15);
  });

  test("starts at 4, steps up in weeks 5-8, and stays within bounds", () => {
    const problems: string[] = [];
    for (let seed = 0; seed < 500; seed++) {
      const demand = practiceDemand(seed);
      const bad =
        demand.length !== PRACTICE_WEEKS ||
        demand.slice(0, 4).some((d) => d !== 4) ||
        // By week 8 the first step has happened: level 6-12 with noise of at most 2.
        demand[7] < 4 ||
        demand[7] > 14 ||
        demand.some((d) => !Number.isInteger(d) || d < 1 || d > 16);
      if (bad) problems.push(`seed ${seed}: ${demand.join(",")}`);
    }
    expect(problems).toEqual([]);
  });
});

test.describe("practice replay and scoring", () => {
  const runId = "practice-test-run";
  const seed = 987654321;

  test("replaying the orders gives exactly the game played week by week", () => {
    for (const role of ROLES) {
      const config = practiceConfig(seed);
      let team = createPracticeTeam(runId, role);
      for (let w = 1; w <= config.nWeeks; w++) {
        const order = (w * 7) % 13; // arbitrary but deterministic
        team = practiceStep(team, config, role, order);
      }
      const replayed = replayPractice(runId, seed, role, ordersFromTeam(team, role));
      expect(replayed).toEqual(team);
      expect(replayed.currentWeek).toBe(PRACTICE_WEEKS + 1);
    }
  });

  test("the player's seat is human and the others are robots", () => {
    const team = createPracticeTeam(runId, "distributor");
    expect(ROLES.filter((r) => !team.stages[r].isRobot)).toEqual(["distributor"]);
  });

  test("score is the percentage saved against the benchmark", () => {
    expect(scoreAgainstBenchmark(750, 1000)).toBe(25);
    expect(scoreAgainstBenchmark(1500, 1000)).toBe(-50);
    expect(scoreAgainstBenchmark(100, 0)).toBe(0);
  });

  test("a sensible order-up-to policy beats the typical student team", () => {
    const role = "wholesaler";
    const config = practiceConfig(seed);
    let team = createPracticeTeam(runId, role);
    for (let w = 1; w <= config.nWeeks; w++) {
      const me = team.stages[role];
      const upstreamBacklog = team.stages.distributor.backlog;
      const target = 3 * (me.incomingOrder ?? 4) + 4;
      const position = me.inventory - me.backlog + me.delay1 + me.delay2 + upstreamBacklog;
      team = practiceStep(team, config, role, Math.max(0, Math.round(target - position + (me.incomingOrder ?? 4))));
    }
    const result = scorePractice(runId, seed, role, ordersFromTeam(team, role));
    expect(result.benchmarkCost).toBe(practiceBenchmark(runId, seed, role));
    expect(result.chainCost).toBeCloseTo(team.totalCost, 6);
    expect(result.score).toBeGreaterThan(0);
  });

  test("rejects incomplete or illegal order lists", () => {
    const good = Array.from({ length: PRACTICE_WEEKS }, () => 8);
    expect(validatePracticeOrders(good)).toBeNull();
    expect(validatePracticeOrders(good.slice(1))).not.toBeNull();
    expect(validatePracticeOrders([...good.slice(1), -1])).not.toBeNull();
    expect(validatePracticeOrders([...good.slice(1), 2.5])).not.toBeNull();
    expect(validatePracticeOrders([...good.slice(1), 201])).not.toBeNull();
    expect(validatePracticeOrders([...good.slice(1), "8"])).not.toBeNull();
    expect(validatePracticeOrders("nope")).not.toBeNull();
  });
});
