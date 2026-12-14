// Copies the pure game logic the Cloud Functions need (to replay and score
// practice games) from src/logic into functions/src/shared. The functions
// build cannot import ../src directly, so this runs before every functions
// build (see "prebuild" in functions/package.json). Edit src/logic, never the
// copies: functions/src/shared is generated and git-ignored.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";

const FILES = [
  "gameModel.ts",
  "gameEngine.ts",
  "orderLimits.ts",
  "random.ts",
  "robotOrders.ts",
  "robotPersonas.ts",
  "practice.ts",
  "avatar.ts",
  "inventoryPosition.ts",
  "advisor.ts",
  "experiment.ts",
];

const srcDir = new URL("../src/logic/", import.meta.url);
const outDir = new URL("../functions/src/shared/", import.meta.url);

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
for (const file of FILES) {
  const text = readFileSync(new URL(file, srcDir), "utf8");
  const header = `// GENERATED from src/logic/${file} by scripts/sync-shared-logic.mjs. Do not edit.\n`;
  writeFileSync(new URL(file, outDir), header + text);
}
console.log(`sync-shared-logic: copied ${FILES.length} files to functions/src/shared`);
