// src/logic/experimentStats.ts
// Statistics for the experiment debrief. The team is the unit of analysis
// (teammates affect each other, so students are not independent). Small
// classes mean few teams per arm, so the tests are permutation tests, which
// need no normality assumption, and every number comes with its sample size.
import { ROLES, TeamState } from "./gameModel";
import { computeBullwhip } from "./endgameAnalytics";
import { hashString, mulberry32 } from "./random";

export type OutcomeKey = "totalCost" | "bullwhip" | "followShare";

export interface TeamOutcome {
  teamId: string;
  teamName: string;
  armId: string;
  humanCount: number;
  totalCost: number;
  bullwhip: number | null;
  /** Share of students' advised decisions that went with the advisor (delegated or accepted). */
  followShare: number | null;
}

export interface AdviceTally {
  delegated: number;
  accepted: number;
  adjusted: number;
  own: number;
  /** Mean of |order - recommendation| over decisions where the student did not follow it. */
  meanDeviation: number | null;
  /** Median decision time in seconds. */
  medianDecisionSec: number | null;
}

export interface ArmSummary {
  n: number;
  mean: number;
  sd: number;
  median: number;
}

export interface ArmComparison {
  armId: string;
  /** Mean of the arm minus mean of the control arm. */
  diff: number;
  /** diff as a share of the control mean (null when the control mean is 0). */
  relDiff: number | null;
  ciLow: number;
  ciHigh: number;
  hedgesG: number | null;
  p: number;
  /** p after Holm's correction for comparing several arms with the control. */
  pAdjusted: number;
  exact: boolean;
}

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

export function teamOutcome(team: TeamState): TeamOutcome {
  let advised = 0;
  let followed = 0;
  for (const role of ROLES) {
    for (const week of team.stages[role]?.history ?? []) {
      if (!week.advice) continue;
      advised += 1;
      if (week.advice.choice === "delegated" || week.advice.choice === "accepted") followed += 1;
    }
  }
  return {
    teamId: team.id,
    teamName: team.name,
    armId: team.armId ?? "",
    humanCount: ROLES.filter((role) => !team.stages[role]?.isRobot).length,
    totalCost: finite(team.totalCost) ? team.totalCost : 0,
    bullwhip: computeBullwhip(team),
    followShare: advised > 0 ? followed / advised : null,
  };
}

export function adviceTally(teams: TeamState[]): AdviceTally {
  const tally: AdviceTally = { delegated: 0, accepted: 0, adjusted: 0, own: 0, meanDeviation: null, medianDecisionSec: null };
  const deviations: number[] = [];
  const times: number[] = [];
  for (const team of teams) {
    for (const role of ROLES) {
      for (const week of team.stages[role]?.history ?? []) {
        const advice = week.advice;
        if (!advice) continue;
        tally[advice.choice] += 1;
        if (advice.choice === "adjusted" || advice.choice === "own") {
          deviations.push(Math.abs(week.orderPlaced - advice.recommended));
        }
        if (finite(advice.decisionMs)) times.push(advice.decisionMs / 1000);
      }
    }
  }
  if (deviations.length) tally.meanDeviation = mean(deviations);
  if (times.length) tally.medianDecisionSec = median(times);
  return tally;
}

export function mean(xs: number[]): number {
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN;
}

export function median(xs: number[]): number {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** Sample standard deviation (n - 1). */
export function sampleSd(xs: number[]): number {
  if (xs.length < 2) return NaN;
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1));
}

export function summarize(xs: number[]): ArmSummary {
  return { n: xs.length, mean: mean(xs), sd: sampleSd(xs), median: median(xs) };
}

/** Hedges' g: standardised mean difference (b - a) with the small-sample correction. */
export function hedgesG(a: number[], b: number[]): number | null {
  const na = a.length;
  const nb = b.length;
  if (na < 2 || nb < 2) return null;
  const pooled = Math.sqrt(((na - 1) * sampleSd(a) ** 2 + (nb - 1) * sampleSd(b) ** 2) / (na + nb - 2));
  if (!(pooled > 0)) return null;
  const d = (mean(b) - mean(a)) / pooled;
  return d * (1 - 3 / (4 * (na + nb) - 9));
}

function binomial(n: number, k: number): number {
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

const EXACT_LIMIT = 20_000;
const MONTE_CARLO_DRAWS = 10_000;

/**
 * Two-sided permutation test for a difference in means (mean(b) - mean(a)):
 * twice the smaller one-sided p-value, capped at 1 (as SciPy does). Enumerates
 * every way of splitting the teams when there are at most 20,000; otherwise
 * uses 10,000 seeded random splits (one-sided p = (hits + 1) / (draws + 1)).
 */
export function permutationTest(a: number[], b: number[], seed = "perm"): { p: number; exact: boolean } {
  const all = [...a, ...b];
  const n = all.length;
  const k = b.length;
  if (a.length === 0 || k === 0) return { p: NaN, exact: true };
  const total = all.reduce((s, x) => s + x, 0);
  const observed = mean(b) - mean(a);
  const diffFor = (sumB: number) => sumB / k - (total - sumB) / (n - k);
  const tol = 1e-9 * Math.max(1, Math.abs(observed));
  let atLeast = 0;
  let atMost = 0;
  const tally = (sumB: number) => {
    const d = diffFor(sumB);
    if (d >= observed - tol) atLeast += 1;
    if (d <= observed + tol) atMost += 1;
  };

  if (binomial(n, k) <= EXACT_LIMIT) {
    let count = 0;
    const walk = (start: number, left: number, sum: number) => {
      if (left === 0) {
        count += 1;
        tally(sum);
        return;
      }
      for (let i = start; i <= n - left; i++) walk(i + 1, left - 1, sum + all[i]);
    };
    walk(0, k, 0);
    return { p: Math.min(1, (2 * Math.min(atLeast, atMost)) / count), exact: true };
  }

  const rand = mulberry32(hashString(seed));
  const idx = all.map((_, i) => i);
  for (let draw = 0; draw < MONTE_CARLO_DRAWS; draw++) {
    // Partial Fisher-Yates: the first k positions become arm b.
    let sum = 0;
    for (let i = 0; i < k; i++) {
      const j = i + Math.floor(rand() * (n - i));
      [idx[i], idx[j]] = [idx[j], idx[i]];
      sum += all[idx[i]];
    }
    tally(sum);
  }
  const oneSided = (Math.min(atLeast, atMost) + 1) / (MONTE_CARLO_DRAWS + 1);
  return { p: Math.min(1, 2 * oneSided), exact: false };
}

/** Percentile bootstrap 95% interval for mean(b) - mean(a), resampling within each arm. */
export function bootstrapDiffCi(a: number[], b: number[], seed = "boot", draws = 4000): [number, number] {
  if (a.length === 0 || b.length === 0) return [NaN, NaN];
  const rand = mulberry32(hashString(seed));
  const resampleMean = (xs: number[]) => {
    let s = 0;
    for (let i = 0; i < xs.length; i++) s += xs[Math.floor(rand() * xs.length)];
    return s / xs.length;
  };
  const diffs: number[] = [];
  for (let i = 0; i < draws; i++) diffs.push(resampleMean(b) - resampleMean(a));
  diffs.sort((x, y) => x - y);
  const at = (q: number) => diffs[Math.min(draws - 1, Math.max(0, Math.floor(q * draws)))];
  return [at(0.025), at(0.975)];
}

/** Percentile bootstrap 95% interval for one arm's mean. */
export function bootstrapMeanCi(xs: number[], seed = "bootmean", draws = 4000): [number, number] {
  if (xs.length === 0) return [NaN, NaN];
  const rand = mulberry32(hashString(seed));
  const means: number[] = [];
  for (let d = 0; d < draws; d++) {
    let s = 0;
    for (let i = 0; i < xs.length; i++) s += xs[Math.floor(rand() * xs.length)];
    means.push(s / xs.length);
  }
  means.sort((x, y) => x - y);
  return [means[Math.floor(0.025 * draws)], means[Math.min(draws - 1, Math.floor(0.975 * draws))]];
}

/** Holm's step-down correction; returns adjusted p-values in the original order. */
export function holm(ps: number[]): number[] {
  const order = ps.map((p, i) => ({ p, i })).sort((x, y) => x.p - y.p);
  const adjusted = new Array<number>(ps.length);
  let running = 0;
  order.forEach(({ p, i }, rank) => {
    running = Math.max(running, Math.min(1, (ps.length - rank) * p));
    adjusted[i] = running;
  });
  return adjusted;
}

export function outcomeValues(outcomes: TeamOutcome[], armId: string, key: OutcomeKey): number[] {
  return outcomes.filter((o) => o.armId === armId).map((o) => o[key]).filter(finite);
}

/** Every non-control arm against the control (the first arm), for one outcome. */
export function compareWithControl(
  outcomes: TeamOutcome[],
  armIds: string[],
  key: OutcomeKey,
  seed: string
): ArmComparison[] {
  if (armIds.length < 2) return [];
  const control = outcomeValues(outcomes, armIds[0], key);
  const raw = armIds.slice(1).map((armId) => {
    const values = outcomeValues(outcomes, armId, key);
    const diff = mean(values) - mean(control);
    const controlMean = mean(control);
    const [ciLow, ciHigh] = bootstrapDiffCi(control, values, `${seed}|${key}|${armId}|boot`);
    const { p, exact } = permutationTest(control, values, `${seed}|${key}|${armId}|perm`);
    return {
      armId,
      diff,
      relDiff: controlMean !== 0 && Number.isFinite(controlMean) ? diff / Math.abs(controlMean) : null,
      ciLow,
      ciHigh,
      hedgesG: hedgesG(control, values),
      p,
      pAdjusted: p,
      exact,
    };
  });
  const adjusted = holm(raw.map((r) => (Number.isFinite(r.p) ? r.p : 1)));
  return raw.map((r, i) => ({ ...r, pAdjusted: Number.isFinite(r.p) ? adjusted[i] : NaN }));
}

export function formatP(p: number): string {
  if (!Number.isFinite(p)) return "–";
  if (p < 0.001) return "< 0.001";
  return p.toFixed(3);
}

/** One plain-language sentence about a comparison, for instructors and students. */
export function describeComparison(
  c: ArmComparison,
  armName: string,
  controlName: string,
  outcomeLabel: string,
  nArm: number,
  nControl: number
): string {
  if (nArm < 2 || nControl < 2) {
    return `${armName} vs ${controlName}: too few teams to compare (${nArm} vs ${nControl}).`;
  }
  const direction = c.diff < 0 ? "lower" : "higher";
  const size =
    c.relDiff !== null ? `${Math.abs(c.relDiff * 100).toFixed(0)}% ${direction}` : `${Math.abs(c.diff).toFixed(2)} ${direction}`;
  const p = c.pAdjusted;
  const verdict =
    p < 0.05
      ? "a difference this large is unlikely to be chance alone"
      : p < 0.1
        ? "weak evidence of a real difference"
        : "this could easily be chance with this many teams";
  return `${armName} teams had ${size} ${outcomeLabel} than ${controlName} on average (${nArm} vs ${nControl} teams, p = ${formatP(p)}): ${verdict}.`;
}
