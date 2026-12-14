// Live view of one team for the instructor: where each seat stands this week,
// what they ordered week by week, and (with the advisor) what it suggested.
// Everything comes from the team document the dashboard already listens to,
// so opening this panel costs no extra database reads.
import React from "react";
import { advisorModeOf, GameConfig, Role, ROLES, TeamState } from "../logic/gameModel";
import { inventoryPosition } from "../logic/inventoryPosition";
import { ADVICE_CHOICE_LABELS as CHOICE_LABELS, armOf, describeArm, effectiveConfig } from "../logic/experiment";
import TeamOrdersLineChart from "./charts/TeamOrdersLineChart";
import TeamStockLineChart from "./charts/TeamStockLineChart";
import { niceCeil, ROLE_LABELS } from "./charts/chartConstants";

interface Props {
  team: TeamState;
  /** The session's settings (the team's arm is applied here). */
  config: GameConfig;
  selectedRole: Role | null;
  onSelectRole: (role: Role | null) => void;
  onClose: () => void;
  /** Ended rounds: no "this week" column. */
  live: boolean;
}

const money = (x: number) => `$${(Number.isFinite(x) ? x : 0).toFixed(2)}`;

const TeamDetailPanel: React.FC<Props> = ({ team, config, selectedRole, onSelectRole, onClose, live }) => {
  const cfg = effectiveConfig(config, team);
  const arm = armOf(config, team);
  const advisorOn = advisorModeOf(cfg) !== "off" || ROLES.some((r) => team.stages[r].history.some((h) => h.advice));
  const finished = team.currentWeek > config.nWeeks;
  const maxOrder = Math.max(
    10,
    ...ROLES.flatMap((role) => team.stages[role].history.map((h) => h.orderPlaced ?? 0))
  );
  const role = selectedRole ?? null;
  const history = role ? team.stages[role].history : [];

  return (
    <section className="team-detail" aria-label={`Details for team ${team.name}`}>
      <div className="section-header">
        <div>
          <h4>
            {team.name}
            {arm ? <span className="chip chip-neutral team-detail-arm">{arm.name}</span> : null}
          </h4>
          <p>
            {finished ? `Finished all ${config.nWeeks} weeks` : `Week ${team.currentWeek} of ${config.nWeeks}`} ·
            team cost so far {money(team.totalCost)}
            {arm ? ` · students see: ${describeArm(arm)}` : ""}
          </p>
        </div>
        <button className="btn-subtle" onClick={onClose}>
          Close
        </button>
      </div>

      <div className="table-wrap">
        <table className="data-table team-detail-table">
          <thead>
            <tr>
              <th>Role</th>
              <th>Player</th>
              <th className="num">Stock</th>
              <th className="num">Backlog</th>
              <th className="num">On order</th>
              <th className="num">Last order</th>
              {live && !finished && <th>This week</th>}
              {advisorOn && <th className="num">Followed advice</th>}
              <th className="num">Cost so far</th>
            </tr>
          </thead>
          <tbody>
            {ROLES.map((r) => {
              const stage = team.stages[r];
              const pos = inventoryPosition(team, r, cfg);
              const last = stage.history.length ? stage.history[stage.history.length - 1] : null;
              const submitted = team.ordersSubmitted?.[r] === true;
              const pending = team.pendingOrders?.[r];
              const advised = stage.history.filter((h) => h.advice);
              const followed = advised.filter(
                (h) => h.advice!.choice === "accepted" || h.advice!.choice === "delegated"
              ).length;
              const cost = stage.history.reduce((sum, h) => sum + (h.cost ?? 0), 0);
              const selected = role === r;
              return (
                <tr key={r} className={selected ? "row-selected" : ""}>
                  <td>
                    <button
                      className="btn-link"
                      aria-pressed={selected}
                      onClick={() => onSelectRole(selected ? null : r)}
                    >
                      {ROLE_LABELS[r]}
                    </button>
                  </td>
                  <td>
                    {stage.isRobot ? "🤖 " : ""}
                    {stage.playerName ?? "Beer GPT"}
                  </td>
                  <td className="num">{pos.inventory}</td>
                  <td className="num">{pos.backlog}</td>
                  <td className="num">{pos.onOrder}</td>
                  <td className="num">{last ? last.orderPlaced : "–"}</td>
                  {live && !finished && (
                    <td>
                      {stage.isRobot
                        ? "robot"
                        : submitted
                          ? `ordered ${typeof pending === "number" ? pending : "?"}${
                              team.pendingAdvice?.[r] ? ` (${CHOICE_LABELS[team.pendingAdvice[r]!.choice].toLowerCase()})` : ""
                            }`
                          : "deciding…"}
                    </td>
                  )}
                  {advisorOn && (
                    <td className="num">{advised.length ? `${followed}/${advised.length}` : "–"}</td>
                  )}
                  <td className="num">{money(cost)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="field-help">
        Click a role to see its week-by-week decisions. On order = in transit plus what the supplier still owes.
      </p>

      <div className="team-detail-charts">
        <article className="endgame-chart-card">
          <h5>Orders by week</h5>
          <TeamOrdersLineChart team={team} maxY={niceCeil(maxOrder)} />
        </article>
        <article className="endgame-chart-card">
          <h5>Stock minus backlog by week</h5>
          <TeamStockLineChart team={team} highlightRole={role} />
        </article>
      </div>

      {role && (
        <div className="table-wrap team-detail-weeks">
          <h5>
            {ROLE_LABELS[role]} ({team.stages[role].playerName ?? "Beer GPT"}): week by week
          </h5>
          {history.length === 0 ? (
            <div className="empty-state">No weeks played yet.</div>
          ) : (
            <table className="data-table">
              <thead>
                <tr>
                  <th className="num">Week</th>
                  <th className="num">{role === "retailer" ? "Customer demand" : "Incoming order"}</th>
                  <th className="num">Shipped</th>
                  <th className="num">Ordered</th>
                  {advisorOn && <th className="num">Advisor</th>}
                  {advisorOn && <th>Decision</th>}
                  {advisorOn && <th className="num">Time</th>}
                  <th className="num">Stock</th>
                  <th className="num">Backlog</th>
                  <th className="num">Cost</th>
                </tr>
              </thead>
              <tbody>
                {[...history].reverse().map((h) => (
                  <tr key={h.week}>
                    <td className="num">{h.week}</td>
                    <td className="num">{h.demandThisWeek}</td>
                    <td className="num">{h.shipped}</td>
                    <td className="num">
                      <strong>{h.orderPlaced}</strong>
                    </td>
                    {advisorOn && <td className="num">{h.advice ? h.advice.recommended : "–"}</td>}
                    {advisorOn && <td>{h.advice ? CHOICE_LABELS[h.advice.choice] : "–"}</td>}
                    {advisorOn && (
                      <td className="num">
                        {typeof h.advice?.decisionMs === "number" ? `${Math.round(h.advice.decisionMs / 1000)}s` : "–"}
                      </td>
                    )}
                    <td className="num">{h.inventoryEnd}</td>
                    <td className="num">{h.backlogEnd}</td>
                    <td className="num">{money(h.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
};

export default TeamDetailPanel;
