// Pure-logic tests (no browser page): experiment conditions and randomisation.
import { test, expect } from "@playwright/test";
import { createInitialTeamState, defaultConfig, ExperimentArm, GameConfig, resetTeamForNewRound } from "../src/logic/gameModel";
import {
  armForNewTeam,
  assignArms,
  defaultArms,
  effectiveConfig,
  experimentOn,
  sanitizeExperiment,
} from "../src/logic/experiment";

const arms3: ExperimentArm[] = [
  ...defaultArms(),
  { id: "C", name: "Explained", advisor: "explain", showInventoryPosition: true, displayUpstreamBackorders: true },
];

test.describe("experiment mode", () => {
  test("assignment is balanced, covers every team and is reproducible", () => {
    for (const n of [2, 5, 7, 12]) {
      const ids = Array.from({ length: n }, (_, i) => `team${i + 1}`);
      const result = assignArms(ids, arms3, `seed-${n}`);
      expect(Object.keys(result).sort()).toEqual([...ids].sort());
      const counts = arms3.map((a) => Object.values(result).filter((x) => x === a.id).length);
      expect(Math.max(...counts) - Math.min(...counts)).toBeLessThanOrEqual(1);
      expect(assignArms(ids, arms3, `seed-${n}`)).toEqual(result);
    }
  });

  test("assignment actually varies with the seed", () => {
    const ids = Array.from({ length: 8 }, (_, i) => `team${i + 1}`);
    const seen = new Set(Array.from({ length: 20 }, (_, s) => JSON.stringify(assignArms(ids, arms3, `s${s}`))));
    expect(seen.size).toBeGreaterThan(10);
  });

  test("a team formed later joins the smallest condition", () => {
    const existing = [{ armId: "A" }, { armId: "A" }, { armId: "B" }, { armId: "C" }];
    expect(["B", "C"]).toContain(armForNewTeam(existing, arms3, "x"));
    expect(armForNewTeam([{ armId: "A" }, { armId: "C" }], arms3, "y")).toBe("B");
  });

  test("a condition changes only what students see", () => {
    const config: GameConfig = {
      ...defaultConfig(),
      advisor: "off",
      extraOrderDelay: true,
      experiment: { enabled: true, arms: arms3 },
    };
    const team = createInitialTeamState("t", "t");
    team.armId = "C";
    const eff = effectiveConfig(config, team);
    expect(eff.advisor).toBe("explain");
    expect(eff.showInventoryPosition).toBe(true);
    expect(eff.displayUpstreamBackorders).toBe(true);
    expect(eff.extraOrderDelay).toBe(true);
    expect(eff.inventoryCost).toBe(config.inventoryCost);
    expect(effectiveConfig(config, { armId: undefined })).toBe(config);
    expect(effectiveConfig({ ...config, experiment: { enabled: false, arms: arms3 } }, team).advisor).toBe("off");
  });

  test("teams keep their condition in the next round", () => {
    const team = createInitialTeamState("t", "t");
    team.armId = "B";
    expect(resetTeamForNewRound(team).armId).toBe("B");
  });

  test("settings from the form are cleaned", () => {
    const clean = sanitizeExperiment({
      enabled: true,
      arms: [
        { id: "A", name: "  ", advisor: "bogus" },
        { id: "A", name: "Second", advisor: "delegate", showInventoryPosition: 1 },
        { name: "x".repeat(80) },
        {},
        {},
      ],
    });
    expect(clean.arms).toHaveLength(4);
    expect(new Set(clean.arms.map((a) => a.id)).size).toBe(4);
    expect(clean.arms[0].name).toBe("Arm A");
    expect(clean.arms[0].advisor).toBe("off");
    expect(clean.arms[1].showInventoryPosition).toBe(true);
    expect(clean.arms[2].name.length).toBe(40);
    expect(sanitizeExperiment({ enabled: true, arms: [{ id: "A" }] }).enabled).toBe(false);
    expect(experimentOn(defaultConfig())).toBe(false);
  });
});
