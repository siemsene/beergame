// Fits the human-like robot players to past sessions and regenerates
// src/logic/robotPersonas.ts.
//   node scripts/robot-calibration/fit.mjs
//
// 1. Replays every exported team week by week with the game's own engine, to
//    recover what each human player knew when ordering (net stock, supply line,
//    demand seen so far).
// 2. Fits Sterman's anchoring-and-adjustment rule to each player by grid search.
// 3. Turns players into robot personas (shrunk toward the pooled fit so no
//    robot is an extreme outlier), with each player's own order noise.
// 4. Tunes one noise multiplier so all-robot teams cost about what real
//    all-human teams cost under the standard setup.
import { writeFileSync } from "node:fs";
import {
  PERSONAS_FILE,
  ROLES,
  loadData,
  loadGameLogic,
  median,
  playRobotTeam,
  quantile,
  standardConfig,
} from "./lib.mjs";

const MIN_PLAYER_WEEKS = 15;
const MIN_PLAYERS = 30; // below this, keep the published estimates
const MIN_ROLE_PLAYERS = 10; // below this, a role uses the shared pool
const SHRINK_K = 15; // weeks of evidence that count as much as the typical student's fit
const MAX_PLAUSIBLE_ORDER = 1000; // teams with a larger order are left out of the fit
const STERMAN = { theta: 0.36, alpha: 0.26, beta: 0.34, stockTarget: 17, smoothing: 0, noise: 0.35, repeat: 0, passThrough: 0 };
const MIN_RULE_WEEKS = 8; // fewer weeks off habit than this: fit the rule on all weeks
const MAX_TARGET = 300;
const PARAMS = ["theta", "alpha", "beta", "stockTarget", "smoothing", "noise", "repeat", "passThrough"];

const THETAS = range(0, 1, 0.1);
const SMOOTHINGS = range(0, 0.9, 0.1);
const ALPHAS = range(0, 1, 0.05);
const BETAS = range(0, 1, 0.1);

function range(lo, hi, step) {
  const out = [];
  for (let x = lo; x <= hi + 1e-9; x += step) out.push(Math.round(x * 1000) / 1000);
  return out;
}

const logic = await loadGameLogic();
const data = loadData();

// ---- 1. replay teams ---------------------------------------------------------
// Before version 1.3 the engine read customer demand one week early (week 5's
// demand in week 4, and 4 in the final week, past the end of the schedule).
// Shift the schedule so today's engine replays those games exactly.
function replayConfig(config) {
  if ((data.exportedOn ?? "") >= "2026-12-13T19") return config; // exported after the fix
  const d = config.customerDemand;
  return { ...config, customerDemand: [...d.slice(1), 4] };
}

const players = []; // { key, role, obs: [{ observed, netStock, supplyLine, order }] }
let teamsReplayed = 0;
let teamsSkipped = 0;
let teamsImplausible = 0;

for (const round of data.rounds) {
  const config = replayConfig(round.config);
  for (const t of round.teams) {
    let team = logic.createInitialTeamState(t.key, t.key);
    const weeks = t.weeksPlayed;
    const obsByRole = Object.fromEntries(t.humanRoles.map((r) => [r, []]));
    let consistent = true;

    for (let w = 0; w < weeks && consistent; w++) {
      for (const role of t.humanRoles) {
        const f = logic.orderFeatures(team, role, config);
        obsByRole[role].push({ ...f, order: t.histories[role][w].orderPlaced });
      }
      const orders = Object.fromEntries(ROLES.map((r) => [r, t.histories[r][w].orderPlaced]));
      team = logic.simulateWeek(team, config, orders).nextTeam;
      // The replay must reproduce the recorded game; if not (e.g. settings were
      // changed mid-round), the reconstructed information would be wrong.
      for (const r of ROLES) {
        const rec = t.histories[r][w];
        const sim = team.stages[r].history[w];
        if (sim.inventoryEnd !== rec.inventoryEnd || sim.backlogEnd !== rec.backlogEnd) consistent = false;
      }
    }
    if (!consistent) {
      teamsSkipped++;
      continue;
    }
    teamsReplayed++;
    // Orders like 1,000,000 are students typing nonsense, not supply-chain
    // decisions, and they make every teammate's stock numbers meaningless too.
    if (ROLES.some((r) => t.histories[r].slice(0, weeks).some((h) => h.orderPlaced > MAX_PLAUSIBLE_ORDER))) {
      teamsImplausible++;
      continue;
    }
    for (const role of t.humanRoles) {
      if (obsByRole[role].length >= MIN_PLAYER_WEEKS) players.push({ key: `${t.key}|${role}`, role, obs: obsByRole[role] });
    }
  }
}

// ---- 2. fit ------------------------------------------------------------------
// Each student's week is one of three things: repeating last week's order, passing
// on the newest demand signal unchanged, or working out an order. The habit shares
// are counted directly; the ordering rule is fitted to the other weeks only.
function fit(all) {
  const isRepeat = (o) => o.order === o.lastOrder;
  const isPass = (o) => !isRepeat(o) && o.order === logic.latestDemand(o);
  const repeat = all.filter(isRepeat).length / all.length;
  const passThrough = all.filter(isPass).length / all.length;
  const ruleWeeks = all.filter((o) => !isRepeat(o) && !isPass(o));
  const rule = fitRule(ruleWeeks.length >= MIN_RULE_WEEKS ? ruleWeeks : all);
  return { ...rule, repeat, passThrough, n: all.length };
}

// Least absolute deviations: finds each student's typical decision rule without
// letting a few panic orders of 100+ dominate (as least squares would).
function fitRule(obs) {
  const n = obs.length;
  const c = new Float64Array(n);
  const keep = new Float64Array(n);
  const predict = (o, F, p) =>
    Math.max(0, p.smoothing * o.lastOrder + (1 - p.smoothing) * (F + p.alpha * (p.stockTarget - o.netStock - p.beta * o.supplyLine)));
  let best = { sad: Infinity };
  for (const theta of THETAS) {
    const F = obs.map((o) => logic.smoothedDemand(o.observedDemand, theta));
    for (const smoothing of SMOOTHINGS) {
      // What the Sterman rule must have said, given the order and the smoothing.
      const rule = obs.map((o) => (o.order - smoothing * o.lastOrder) / (1 - smoothing));
      for (const alpha of ALPHAS) {
        for (const beta of alpha === 0 ? [0] : BETAS) {
          const p = { theta, smoothing, alpha, beta, stockTarget: 0 };
          if (alpha > 0) {
            // Median stock target. Orders can't go below zero, so weeks where the
            // player ordered 0 and the model also says "0 or less" carry no
            // information about the target; re-estimate without them a few times.
            for (let k = 0; k < n; k++) c[k] = rule[k] - F[k] + alpha * obs[k].netStock + alpha * beta * obs[k].supplyLine;
            let m = n;
            keep.set(c);
            for (let it = 0; it < 3; it++) {
              const sorted = keep.subarray(0, m).sort();
              p.stockTarget = m ? Math.min(MAX_TARGET, Math.max(0, sorted[m >> 1] / alpha)) : 0;
              m = 0;
              for (let k = 0; k < n; k++) if (obs[k].order > 0 || predict(obs[k], F[k], p) > 0) keep[m++] = c[k];
            }
          }
          let sad = 0;
          for (let k = 0; k < n; k++) {
            sad += Math.abs(obs[k].order - predict(obs[k], F[k], p));
            if (sad >= best.sad) break;
          }
          if (sad < best.sad) best = { sad, ...p, F };
        }
      }
    }
  }
  // Randomness relative to order size: maximum-likelihood Laplace scale of
  // residual / (predicted order + NOISE_FLOOR), matching robotOrders.ts.
  let rel = 0;
  const z = [];
  for (let k = 0; k < n; k++) {
    const pred = predict(obs[k], best.F[k], best);
    rel += Math.abs(obs[k].order - pred) / (pred + logic.NOISE_FLOOR);
    z.push((obs[k].order - pred) / (pred + logic.NOISE_FLOOR));
  }
  const { F: _F, sad: _sad, ...params } = best;
  return { ...params, noise: rel / n, mae: best.sad / n, n, residualPersistence: lag1(z) };
}

/** Parameter-by-parameter median: the "typical student" for a group of fits. */
function typical(fits) {
  return Object.fromEntries(PARAMS.map((k) => [k, median(fits.map((f) => f[k]))]));
}

const r2 = (x) => Math.round(x * 100) / 100;
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const fmt = (p) =>
  `theta ${p.theta.toFixed(2)}  alpha ${p.alpha.toFixed(3)}  beta ${p.beta.toFixed(2)}  target ${p.stockTarget.toFixed(1)}  smoothing ${p.smoothing.toFixed(2)}  noise ${p.noise.toFixed(2)}  repeat ${p.repeat.toFixed(2)}  pass ${p.passThrough.toFixed(2)}${p.mae === undefined ? "" : `  avg miss ${p.mae.toFixed(1)}`}`;

console.log(`Teams replayed: ${teamsReplayed} (skipped as inconsistent: ${teamsSkipped})`);
console.log(`Teams left out for orders above ${MAX_PLAUSIBLE_ORDER}: ${teamsImplausible}`);
console.log(`Players with >= ${MIN_PLAYER_WEEKS} weeks: ${players.length}`);

let personas = { all: [STERMAN], retailer: [], wholesaler: [], distributor: [], factory: [] };
let source = "Sterman (1989) published estimates";
let pooled = STERMAN;

if (players.length >= MIN_PLAYERS) {
  const fits = players.map((p) => ({ role: p.role, ...fit(p.obs) }));
  pooled = typical(fits);
  console.log(`\nTypical student (median of individual fits):`);
  console.log(`  all roles   (${String(fits.length).padStart(3)} players): ${fmt(pooled)}`);
  const typicalByRole = {};
  for (const role of ROLES) {
    const rf = fits.filter((f) => f.role === role);
    if (rf.length === 0) continue;
    typicalByRole[role] = typical(rf);
    console.log(`  ${role.padEnd(11)} (${String(rf.length).padStart(3)} players): ${fmt(typicalByRole[role])}`);
  }
  console.log(`Sterman (1989) median:            ${fmt(STERMAN)}`);
  console.log(`Average miss per week of individual fits: ${mean(fits.map((f) => f.mae)).toFixed(1)} units`);
  console.log(`Persistence of week-to-week randomness (median lag-1 correlation): ${median(fits.map((f) => f.residualPersistence)).toFixed(2)}`);

  // ---- 3. personas -----------------------------------------------------------
  const shrink = (own, base, w) => ({
    theta: r2(w * own.theta + (1 - w) * base.theta),
    alpha: Math.round((w * own.alpha + (1 - w) * base.alpha) * 1000) / 1000,
    beta: r2(w * own.beta + (1 - w) * base.beta),
    stockTarget: Math.round(w * own.stockTarget + (1 - w) * base.stockTarget),
    smoothing: r2(w * own.smoothing + (1 - w) * base.smoothing),
    noise: Math.round(Math.min(1.5, Math.max(0.05, w * own.noise + (1 - w) * base.noise)) * 1000) / 1000,
    repeat: r2(w * own.repeat + (1 - w) * base.repeat),
    passThrough: r2(w * own.passThrough + (1 - w) * base.passThrough),
  });
  personas = { all: [], retailer: [], wholesaler: [], distributor: [], factory: [] };
  for (const own of fits) {
    const w = own.n / (own.n + SHRINK_K);
    const persona = shrink(own, typicalByRole[own.role] ?? pooled, w);
    personas.all.push(persona);
    personas[own.role].push(persona);
  }
  for (const role of ROLES) if (personas[role].length < MIN_ROLE_PLAYERS) personas[role] = [];
  source = `fitted to ${players.length} players from past sessions: habits (repeat last order, pass on demand) plus Sterman's (1989) ordering rule with order smoothing (least absolute deviations)`;
  const q = (k) =>
    `p25 ${quantile(personas.all.map((x) => x[k]), 0.25).toFixed(2)}, median ${median(personas.all.map((x) => x[k])).toFixed(2)}, p75 ${quantile(personas.all.map((x) => x[k]), 0.75).toFixed(2)}`;
  console.log("\nPersona spread:");
  for (const k of PARAMS) console.log(`  ${k.padEnd(11)} ${q(k)}`);
} else {
  console.log(`\nFewer than ${MIN_PLAYERS} players: keeping the published estimates.`);
}

// ---- 4. tune strength --------------------------------------------------------
const isStandard = (c) => !c.extraOrderDelay && c.inventoryCost === 0.5 && c.backlogCost === 1;
const humanCosts = data.rounds
  .filter((r) => isStandard(r.config) && r.config.nWeeks === 40)
  .flatMap((r) => r.teams.filter((t) => t.humanRoles.length === 4 && t.weeksPlayed >= r.config.nWeeks))
  .map((t) => t.totalCost);
const target = median(humanCosts);
// Team costs are very spread out, so show how uncertain the human median is.
let rng = 12345;
const rand = () => ((rng = (Math.imul(rng, 1103515245) + 12345) >>> 0) / 4294967296);
const boot = Array.from({ length: 2000 }, () =>
  median(humanCosts.map(() => humanCosts[Math.floor(rand() * humanCosts.length)]))
);
console.log(
  `\nReal all-human teams (standard setup, full 40-week rounds): ${humanCosts.length}, median cost ${target.toFixed(0)}` +
    (humanCosts.length ? ` (90% interval ${quantile(boot, 0.05).toFixed(0)}-${quantile(boot, 0.95).toFixed(0)})` : "")
);

let noiseScale = 1;
const SIMS = 4000; // team costs are heavy-tailed: 1,000 teams still leave the median +-8%
async function robotMedian(scale) {
  const lg = await loadGameLogic(personasSource(personas, scale));
  const cfg = standardConfig(lg);
  const costs = [];
  for (let i = 0; i < SIMS; i++) costs.push(playRobotTeam(lg, cfg, `tune-${i}`, 1).totalCost);
  return median(costs);
}
console.log(`Robot-team median before tuning: ${(await robotMedian(1)).toFixed(0)}`);

// Correct the overall amount of randomness (fitted noise is a little low because
// orders can't go below zero), within limits so a small sample can't drag robots far.
if (humanCosts.length >= 15) {
  let lo = 0.5;
  let hi = 3;
  const [atLo, atHi] = [await robotMedian(lo), await robotMedian(hi)];
  if (target <= atLo) noiseScale = lo;
  else if (target >= atHi) noiseScale = hi;
  else {
    for (let i = 0; i < 8; i++) {
      const mid = (lo + hi) / 2;
      if ((await robotMedian(mid)) < target) lo = mid;
      else hi = mid;
    }
    noiseScale = r2((lo + hi) / 2);
  }
  const achieved = await robotMedian(noiseScale);
  console.log(`Noise multiplier ${noiseScale}: robot-team median ${achieved.toFixed(0)} vs human ${target.toFixed(0)}`);
  if (achieved < quantile(boot, 0.05) || achieved > quantile(boot, 0.95)) {
    console.log("WARNING: robot teams fall outside the 90% interval of the human median; check the fit before shipping.");
  }
} else {
  console.log("Fewer than 15 complete all-human teams to tune against; noise multiplier stays 1.");
}

writeFileSync(PERSONAS_FILE, personasSource(personas, noiseScale, source, players.length));
console.log(`\nWrote ${PERSONAS_FILE}`);

// ---- output ------------------------------------------------------------------
function personasSource(ps, scale, src = source, n = players.length) {
  const list = (arr) =>
    arr.length === 0
      ? "[]"
      : `[\n${arr
          .map(
            (p) =>
              `    { theta: ${p.theta}, alpha: ${p.alpha}, beta: ${p.beta}, stockTarget: ${p.stockTarget}, smoothing: ${p.smoothing}, noise: ${p.noise}, repeat: ${p.repeat}, passThrough: ${p.passThrough} },`
          )
          .join("\n")}\n  ]`;
  return `// src/logic/robotPersonas.ts
//
// Parameters for the human-like robot players (see robotOrders.ts).
// GENERATED by scripts/robot-calibration/fit.mjs; edit that script, not this file.
//
// Source: ${src}.
//   Sterman, J. D. (1989). Modeling managerial behavior: Misperceptions of
//   feedback in a dynamic decision making experiment. Management Science 35(3).
//   Typical student: repeats last order ${Math.round(pooled.repeat * 100)}% of weeks, passes on demand ${Math.round(pooled.passThrough * 100)}%;
//   otherwise theta ${r2(pooled.theta)}, alpha ${r2(pooled.alpha)}, beta ${r2(pooled.beta)}, stock target ${Math.round(pooled.stockTarget)}, smoothing ${r2(pooled.smoothing)}.

export interface RobotPersona {
  /** Weight on the newest demand signal when updating the forecast (0..1). */
  theta: number;
  /** Fraction of the stock gap corrected each week (0..1). */
  alpha: number;
  /** Weight on the supply line relative to stock on hand (0..1; 1 = rational). */
  beta: number;
  /** Desired stock level the player steers toward. */
  stockTarget: number;
  /** Weight on the player's own previous order (0..1); students tend to repeat themselves. */
  smoothing: number;
  /** Week-to-week randomness, relative to the size of the order (Laplace scale per unit of order + 4). */
  noise: number;
  /** Share of weeks the player simply repeats last week's order. */
  repeat: number;
  /** Share of weeks the player passes on the newest demand signal unchanged. */
  passThrough: number;
}

export interface RobotCalibration {
  source: string;
  generatedOn: string;
  playersFitted: number;
  /** Global multiplier on persona noise, tuned so robot teams cost about as much as human teams. */
  noiseScale: number;
}

export const ROBOT_CALIBRATION: RobotCalibration = {
  source: ${JSON.stringify(src)},
  generatedOn: "${new Date().toISOString().slice(0, 10)}",
  playersFitted: ${n},
  noiseScale: ${scale},
};

export const ROBOT_PERSONAS: Record<"all" | "retailer" | "wholesaler" | "distributor" | "factory", RobotPersona[]> = {
  all: ${list(ps.all)},
  retailer: ${list(ps.retailer)},
  wholesaler: ${list(ps.wholesaler)},
  distributor: ${list(ps.distributor)},
  factory: ${list(ps.factory)},
};
`;
}

function lag1(xs) {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  let v = 0;
  let c = 0;
  for (let i = 0; i < xs.length; i++) {
    v += (xs[i] - m) ** 2;
    if (i > 0) c += (xs[i] - m) * (xs[i - 1] - m);
  }
  return v === 0 ? 0 : c / v;
}
