// Read-only export of past teams' week-by-week histories from Firestore, for
// fitting the human-like robot players. Writes NO data to Firestore.
//
// Output (git-ignored): scripts/robot-calibration/data/human-histories.json
// It contains no names, emails, player ids, game codes or team names: teams are
// keyed by a salted hash whose salt is discarded after the run.
//
// Credentials: a Firebase service-account key file, e.g.
//   $env:GOOGLE_APPLICATION_CREDENTIALS="C:\keys\beer-game-sa.json"   (PowerShell)
//   node scripts/robot-calibration/export.mjs
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { DATA_DIR, DATA_FILE, ROLES, ROOT } from "./lib.mjs";

const PROJECT_ID = "beer-game-f65a8";
const MIN_WEEKS = 10;

const require = createRequire(resolve(ROOT, "functions/package.json"));
const admin = require("firebase-admin");

admin.initializeApp({ credential: admin.credential.applicationDefault(), projectId: PROJECT_ID });
const db = admin.firestore();

const salt = randomBytes(16).toString("hex");
const anon = (s) => createHash("sha256").update(salt + s).digest("hex").slice(0, 12);

function cleanConfig(cfg) {
  if (!cfg || typeof cfg !== "object" || !Array.isArray(cfg.customerDemand)) return null;
  return {
    nWeeks: Number(cfg.nWeeks),
    inventoryCost: Number(cfg.inventoryCost),
    backlogCost: Number(cfg.backlogCost),
    customerDemand: cfg.customerDemand.map(Number),
    extraOrderDelay: Boolean(cfg.extraOrderDelay),
    displayUpstreamBackorders: Boolean(cfg.displayUpstreamBackorders),
    robotStyle: cfg.robotStyle === "steady" ? "steady" : cfg.robotStyle === "human" ? "human" : "legacy",
  };
}

function cleanTeam(teamKey, data) {
  const stages = data?.stages;
  if (!stages) return null;
  const histories = {};
  const humanRoles = [];
  for (const role of ROLES) {
    const s = stages[role];
    if (!s || !Array.isArray(s.history)) return null;
    histories[role] = s.history.map((h) => ({
      week: h.week,
      orderPlaced: h.orderPlaced,
      demandThisWeek: h.demandThisWeek,
      inventoryEnd: h.inventoryEnd,
      backlogEnd: h.backlogEnd,
    }));
    if (s.isRobot === false && s.playerId) humanRoles.push(role);
  }
  const weeksPlayed = Math.min(...ROLES.map((r) => histories[r].length));
  if (weeksPlayed < MIN_WEEKS || humanRoles.length === 0) return null;
  return { key: teamKey, humanRoles, weeksPlayed, totalCost: Number(data.totalCost) || 0, histories };
}

const rounds = [];
let games = 0;
const gameSnaps = await db.collection("games").get();
for (const game of gameSnaps.docs) {
  games++;
  const g = game.data();
  const sources = [];
  const roundSnaps = await game.ref.collection("rounds").get();
  for (const r of roundSnaps.docs) {
    sources.push({ config: r.data().config, teams: await r.ref.collection("teams").get(), label: `r${r.id}` });
  }
  sources.push({ config: g.config, teams: await game.ref.collection("teams").get(), label: "current" });

  for (const src of sources) {
    const config = cleanConfig(src.config);
    if (!config) continue;
    const roundKey = anon(`${game.id}|${src.label}`);
    const teams = src.teams.docs
      .map((t) => cleanTeam(anon(`${game.id}|${src.label}|${t.id}`), t.data()))
      .filter(Boolean);
    if (teams.length) rounds.push({ key: roundKey, config, teams });
  }
}

mkdirSync(DATA_DIR, { recursive: true });
writeFileSync(DATA_FILE, JSON.stringify({ exportedOn: new Date().toISOString().slice(0, 10), rounds }));

const teams = rounds.flatMap((r) => r.teams);
console.log(`Sessions scanned: ${games}`);
console.log(`Rounds kept: ${rounds.length}, teams kept: ${teams.length}`);
console.log(`Human seats kept: ${teams.reduce((n, t) => n + t.humanRoles.length, 0)}`);
console.log(`Wrote ${DATA_FILE}`);
