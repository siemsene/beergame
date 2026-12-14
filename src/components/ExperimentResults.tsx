// Debrief section for experiment sessions: compares the conditions teams were
// randomised to, with the team as the unit of analysis.
import React, { useMemo, useState } from "react";
import { GameConfig, TeamState } from "../logic/gameModel";
import { describeArm, experimentOn } from "../logic/experiment";
import {
  adviceTally,
  bootstrapMeanCi,
  compareWithControl,
  describeComparison,
  formatP,
  OutcomeKey,
  outcomeValues,
  summarize,
  teamOutcome,
} from "../logic/experimentStats";
import ArmComparisonChart from "./charts/ArmComparisonChart";

interface Props {
  teams: TeamState[];
  /** Settings of the round shown (holds the conditions). */
  config: GameConfig;
  /** Seeds the resampling so the numbers do not change between page loads. */
  seed: string;
}

const OUTCOMES: { key: OutcomeKey; label: string; inSentence: string; format: (v: number) => string }[] = [
  { key: "totalCost", label: "Team cost", inSentence: "team costs", format: (v) => `$${v.toFixed(0)}` },
  { key: "bullwhip", label: "Bullwhip ratio", inSentence: "bullwhip ratios", format: (v) => v.toFixed(2) },
  { key: "followShare", label: "Share of advice followed", inSentence: "shares of advice followed", format: (v) => `${(v * 100).toFixed(0)}%` },
];

const pct = (part: number, whole: number) => (whole > 0 ? `${((part / whole) * 100).toFixed(0)}%` : "–");
const num = (v: number, f: (v: number) => string) => (Number.isFinite(v) ? f(v) : "–");

const ExperimentResults: React.FC<Props> = ({ teams, config, seed }) => {
  const [outcomeKey, setOutcomeKey] = useState<OutcomeKey>("totalCost");
  const [minStudents, setMinStudents] = useState(false);
  const arms = useMemo(() => (experimentOn(config) ? config.experiment!.arms : []), [config]);
  const armIds = useMemo(() => arms.map((a) => a.id), [arms]);

  const included = useMemo(
    () =>
      teams.filter(
        (t) =>
          t.armId &&
          armIds.includes(t.armId) &&
          (!minStudents || teamOutcome(t).humanCount >= 2)
      ),
    [teams, armIds, minStudents]
  );
  const outcomes = useMemo(() => included.map(teamOutcome), [included]);
  const anyAdvisor = arms.some((a) => a.advisor !== "off");
  const outcome = OUTCOMES.find((o) => o.key === outcomeKey)!;

  const comparisons = useMemo(
    () => compareWithControl(outcomes, armIds, outcomeKey, `${seed}|${minStudents}`),
    [outcomes, armIds, outcomeKey, seed, minStudents]
  );

  if (arms.length < 2) return null;
  const control = arms[0];
  const countIn = (armId: string) => outcomeValues(outcomes, armId, outcomeKey).length;
  const smallArms = arms.filter((a) => countIn(a.id) < 3);
  const studentsPerTeam = (armId: string) => {
    const os = outcomes.filter((o) => o.armId === armId);
    return os.length ? os.reduce((s, o) => s + o.humanCount, 0) / os.length : NaN;
  };
  const studentMeans = arms.map((a) => studentsPerTeam(a.id)).filter(Number.isFinite);
  const unevenRobots = studentMeans.length > 1 && Math.max(...studentMeans) - Math.min(...studentMeans) >= 1;
  const excluded = teams.length - included.length;

  const chartArms = arms.map((arm) => {
    const values = outcomeValues(outcomes, arm.id, outcomeKey);
    const s = summarize(values);
    const [ciLow, ciHigh] = bootstrapMeanCi(values, `${seed}|${outcomeKey}|${arm.id}|${minStudents}`);
    return { id: arm.id, name: arm.name, values, mean: s.mean, ciLow, ciHigh };
  });

  return (
    <section className="endgame-block experiment-results">
      <div className="section-header">
        <div>
          <h4>Experiment results</h4>
          <p>
            Each team counts once (teammates influence each other). Conditions are compared with{" "}
            <strong>{control.name}</strong> using a permutation test: how often a random reshuffle of teams
            between conditions gives a difference at least this large.
          </p>
        </div>
      </div>

      <div className="toolbar">
        <div className="toolbar-field">
          <label htmlFor="exp-outcome">Compare</label>
          <select
            id="exp-outcome"
            className="select"
            value={outcomeKey}
            onChange={(e) => setOutcomeKey(e.target.value as OutcomeKey)}
          >
            {OUTCOMES.filter((o) => o.key !== "followShare" || anyAdvisor).map((o) => (
              <option key={o.key} value={o.key}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
        <label className="checkbox-control" htmlFor="exp-min-students">
          <input
            id="exp-min-students"
            type="checkbox"
            checked={minStudents}
            onChange={(e) => setMinStudents(e.target.checked)}
          />
          Only teams with at least 2 students
        </label>
      </div>

      <ul className="experiment-summary">
        {comparisons.map((c) => {
          const arm = arms.find((a) => a.id === c.armId)!;
          return (
            <li key={c.armId}>
              {describeComparison(c, arm.name, control.name, outcome.inSentence, countIn(arm.id), countIn(control.id))}
            </li>
          );
        })}
      </ul>

      <ArmComparisonChart arms={chartArms} label={outcome.label} format={outcome.format} />

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Condition</th>
              <th>Students see</th>
              <th className="num">Teams</th>
              <th className="num">Students per team</th>
              <th className="num">Average</th>
              <th className="num">Std. dev.</th>
              <th className="num">Median</th>
              <th className="num">Difference vs {control.name}</th>
              <th className="num">95% range of difference</th>
              <th className="num">Effect size (g)</th>
              <th className="num">p</th>
            </tr>
          </thead>
          <tbody>
            {arms.map((arm) => {
              const s = summarize(outcomeValues(outcomes, arm.id, outcomeKey));
              const c = comparisons.find((x) => x.armId === arm.id);
              return (
                <tr key={arm.id}>
                  <td>
                    <strong>{arm.name}</strong>
                  </td>
                  <td>{describeArm(arm)}</td>
                  <td className="num">{s.n}</td>
                  <td className="num">{num(studentsPerTeam(arm.id), (v) => v.toFixed(1))}</td>
                  <td className="num">{num(s.mean, outcome.format)}</td>
                  <td className="num">{num(s.sd, outcome.format)}</td>
                  <td className="num">{num(s.median, outcome.format)}</td>
                  <td className="num">
                    {c
                      ? `${c.diff >= 0 ? "+" : "−"}${num(Math.abs(c.diff), outcome.format)}${
                          c.relDiff !== null ? ` (${c.relDiff >= 0 ? "+" : "−"}${Math.abs(c.relDiff * 100).toFixed(0)}%)` : ""
                        }`
                      : "control"}
                  </td>
                  <td className="num">
                    {c && Number.isFinite(c.ciLow)
                      ? `${c.ciLow < 0 ? "−" : ""}${outcome.format(Math.abs(c.ciLow))} to ${c.ciHigh < 0 ? "−" : ""}${outcome.format(Math.abs(c.ciHigh))}`
                      : "–"}
                  </td>
                  <td className="num">{c && c.hedgesG !== null ? c.hedgesG.toFixed(2) : "–"}</td>
                  <td className="num">{c ? formatP(c.pAdjusted) : "–"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="field-help">
        p: chance of a difference at least this large if the condition made no difference
        {arms.length > 2 ? " (Holm-corrected for comparing several conditions with the control)" : ""}. Effect size g:
        difference in standard deviations (about 0.2 small, 0.5 medium, 0.8 large).
        {excluded > 0 ? ` ${excluded} team${excluded === 1 ? " is" : "s are"} left out (no condition, or fewer than 2 students).` : ""}
      </p>
      {smallArms.length > 0 && (
        <div className="alert alert-warning">
          {smallArms.map((a) => a.name).join(", ")} {smallArms.length === 1 ? "has" : "have"} fewer than 3 teams, so
          the comparison can only pick up very large differences.
        </div>
      )}
      {unevenRobots && (
        <div className="alert alert-warning">
          Conditions differ in how many seats students filled (robots took the rest). Robots order differently from
          students, so consider ticking &quot;Only teams with at least 2 students&quot;.
        </div>
      )}

      {anyAdvisor && (
        <>
          <h5>How students used the advisor</h5>
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Condition</th>
                  <th className="num">Decisions</th>
                  <th className="num">Let advisor decide</th>
                  <th className="num">Followed advice</th>
                  <th className="num">Changed advice</th>
                  <th className="num">Own decision</th>
                  <th className="num">Avg. gap when not following</th>
                  <th className="num">Median time to decide</th>
                </tr>
              </thead>
              <tbody>
                {arms
                  .filter((a) => a.advisor !== "off")
                  .map((arm) => {
                    const t = adviceTally(included.filter((team) => team.armId === arm.id));
                    const total = t.delegated + t.accepted + t.adjusted + t.own;
                    return (
                      <tr key={arm.id}>
                        <td>
                          <strong>{arm.name}</strong>
                        </td>
                        <td className="num">{total}</td>
                        <td className="num">{arm.advisor === "delegate" ? pct(t.delegated, total) : "–"}</td>
                        <td className="num">{arm.advisor === "delegate" ? "–" : pct(t.accepted, total)}</td>
                        <td className="num">{arm.advisor === "delegate" ? "–" : pct(t.adjusted, total)}</td>
                        <td className="num">{arm.advisor === "delegate" ? pct(t.own, total) : "–"}</td>
                        <td className="num">{t.meanDeviation === null ? "–" : `${t.meanDeviation.toFixed(1)} units`}</td>
                        <td className="num">
                          {t.medianDecisionSec === null ? "–" : `${t.medianDecisionSec.toFixed(0)}s`}
                        </td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
          <p className="field-help">
            With delegation students never see the suggestion unless they hand over the decision; with a
            recommendation they see it and either order exactly that or something else. Robots never use the advisor.
          </p>
        </>
      )}
    </section>
  );
};

export default ExperimentResults;
