// Plays many all-robot teams and compares them with real all-human teams:
// team cost, and per role how much orders swing, how often students order
// nothing, how big orders and backlogs get, and how persistent orders are.
//   node scripts/robot-calibration/simulate.mjs [teams=1000]
import { existsSync } from "node:fs";
import { DATA_FILE, ROLES, loadData, loadGameLogic, median, playRobotTeam, quantile, standardConfig } from "./lib.mjs";

const N = Number(process.argv[2] ?? 1000);
const logic = await loadGameLogic();
const config = standardConfig(logic);

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const sd = (xs) => Math.sqrt(mean(xs.map((x) => (x - mean(xs)) ** 2)));
function autocorr(xs) {
  const m = mean(xs);
  const v = xs.reduce((a, x) => a + (x - m) ** 2, 0);
  if (v === 0) return 0;
  let c = 0;
  for (let i = 1; i < xs.length; i++) c += (xs[i] - m) * (xs[i - 1] - m);
  return c / v;
}

/** Per-role statistics from a list of { histories: { role: [{orderPlaced, backlogEnd}] } }. */
function roleStats(teams) {
  return ROLES.map((role) => {
    const per = teams.map((t) => {
      const orders = t.histories[role].map((h) => h.orderPlaced);
      return {
        sd: sd(orders),
        zeros: orders.filter((o) => o === 0).length / orders.length,
        max: Math.max(...orders),
        backlog: Math.max(...t.histories[role].map((h) => h.backlogEnd)),
        ac: autocorr(orders),
      };
    });
    const m = (k) => median(per.map((p) => p[k]));
    return { role, sd: m("sd"), zeros: m("zeros"), max: m("max"), backlog: m("backlog"), ac: m("ac") };
  });
}

function costLine(label, costs) {
  const f = (x) => x.toFixed(0).padStart(7);
  console.log(
    `${label.padEnd(30)} n=${String(costs.length).padStart(5)}  p25${f(quantile(costs, 0.25))}  median${f(median(costs))}  p75${f(quantile(costs, 0.75))}`
  );
}

function statsTable(label, stats) {
  console.log(`  ${label}`);
  console.log("    role         order sd  zero share  max order  peak backlog  persistence");
  for (const s of stats) {
    console.log(
      `    ${s.role.padEnd(11)} ${s.sd.toFixed(1).padStart(9)} ${s.zeros.toFixed(2).padStart(11)} ${s.max.toFixed(0).padStart(10)} ${s.backlog.toFixed(0).padStart(13)} ${s.ac.toFixed(2).padStart(12)}`
    );
  }
}

console.log(`Robot source: ${logic.ROBOT_CALIBRATION.source}`);
console.log(`Noise multiplier: ${logic.ROBOT_CALIBRATION.noiseScale}`);
console.log(`Standard setup: ${config.nWeeks} weeks, demand 4 -> 8, holding ${config.inventoryCost}, backlog ${config.backlogCost}\n`);

const robotStats = {};
for (const style of ["human", "steady"]) {
  const teams = Array.from({ length: N }, (_, i) => playRobotTeam(logic, config, `sim-${i}`, 1, style));
  costLine(`All-robot teams, ${style}`, teams.map((t) => t.totalCost));
  robotStats[style] = roleStats(
    teams.map((t) => ({ histories: Object.fromEntries(ROLES.map((r) => [r, t.stages[r].history])) }))
  );
}

if (existsSync(DATA_FILE)) {
  const data = loadData();
  const humanTeams = data.rounds
    .filter((r) => isStandard(r.config) && r.config.nWeeks === 40)
    .flatMap((r) => r.teams.filter((t) => t.humanRoles.length === 4 && t.weeksPlayed >= r.config.nWeeks));
  costLine("Real all-human teams", humanTeams.map((t) => t.totalCost));
  const plausible = humanTeams.filter((t) => ROLES.every((r) => t.histories[r].every((h) => h.orderPlaced <= 1000)));
  console.log();
  statsTable(`Real all-human teams (${plausible.length}, without nonsense orders)`, roleStats(plausible));
} else {
  console.log("\n(no exported session data; run export.mjs to compare with real teams)");
}
statsTable("Student-like robots", robotStats.human);
statsTable("Steady robots", robotStats.steady);

function isStandard(cfg) {
  return !cfg.extraOrderDelay && cfg.inventoryCost === 0.5 && cfg.backlogCost === 1;
}
