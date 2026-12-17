// Shared helpers for the robot calibration scripts.
// Loads the app's own TypeScript game logic (via esbuild) so the scripts use
// exactly the same simulation and robot rules as the live game.
import { build } from "esbuild";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const DATA_DIR = resolve(ROOT, "scripts/robot-calibration/data");
export const DATA_FILE = resolve(DATA_DIR, "human-histories.json");
export const PERSONAS_FILE = resolve(ROOT, "src/logic/robotPersonas.ts");
export const ROLES = ["retailer", "wholesaler", "distributor", "factory"];

/** Bundles src/logic and returns its exports. Pass persona source text to override robotPersonas.ts. */
export async function loadGameLogic(personasSource) {
  const plugins = [];
  if (personasSource) {
    plugins.push({
      name: "override-personas",
      setup(b) {
        b.onLoad({ filter: /robotPersonas\.ts$/ }, () => ({ contents: personasSource, loader: "ts" }));
      },
    });
  }
  const result = await build({
    stdin: {
      contents: `
        export * from "./src/logic/gameModel";
        export * from "./src/logic/gameEngine";
        export * from "./src/logic/robotOrders";
        export * from "./src/logic/robotPersonas";
        export * from "./src/logic/orderLimits";
      `,
      resolveDir: ROOT,
      loader: "ts",
    },
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
    logLevel: "silent",
    plugins,
  });
  const code = result.outputFiles[0].text;
  return import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);
}

export function loadData() {
  return JSON.parse(readFileSync(DATA_FILE, "utf8"));
}

export function median(xs) {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function quantile(xs, q) {
  if (xs.length === 0) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const pos = (s.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

/** Plays one full round for a team of four robots with the given robot style. */
export function playRobotTeam(logic, config, teamId, round, style = "human") {
  const cfg = { ...config, robotStyle: style };
  let team = logic.createInitialTeamState(teamId, teamId);
  for (const role of ROLES) team.stages[role].isRobot = true;
  for (let w = 1; w <= cfg.nWeeks; w++) {
    const orders = logic.computeOrdersForWeek(team, cfg, {}, round);
    team = logic.simulateWeek(team, cfg, orders).nextTeam;
  }
  return team;
}

/** The standard classroom setup: 40 weeks, demand 4 then 8 from week 5. */
export function standardConfig(logic) {
  return { ...logic.defaultConfig(), robotStyle: "human" };
}
