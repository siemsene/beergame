import React from "react";
import { Role, ROLES, TeamState } from "../../logic/gameModel";
import { niceCeil, ROLE_COLORS, ROLE_LABELS } from "./chartConstants";

interface Props {
  team: TeamState;
  /** Draw this role's line thicker. */
  highlightRole?: Role | null;
  width?: number;
  height?: number;
}

/** Net stock (inventory minus backlog) at the end of each week, per role. Below zero = backlog. */
const TeamStockLineChart: React.FC<Props> = ({ team, highlightRole = null, width = 360, height = 170 }) => {
  const series = ROLES.map((role) => ({
    role,
    values: (team.stages[role].history || []).map((h) => (h.inventoryEnd ?? 0) - (h.backlogEnd ?? 0)),
  }));
  const all = series.flatMap((s) => s.values);
  const maxWeeks = Math.max(1, ...series.map((s) => s.values.length));
  const top = niceCeil(Math.max(10, ...all));
  const bottom = -niceCeil(Math.max(0, ...all.map((v) => -v)));
  const pl = 36;
  const pr = 10;
  const pt = 10;
  const pb = 24;
  const pw = width - pl - pr;
  const ph = height - pt - pb;
  const x = (i: number) => (maxWeeks <= 1 ? pl + pw / 2 : pl + (i / (maxWeeks - 1)) * pw);
  const y = (v: number) => pt + ((top - v) / (top - bottom || 1)) * ph;

  return (
    <div className="line-chart">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`Stock minus backlog by week for ${team.name}`}
        preserveAspectRatio="xMidYMid meet"
      >
        <line x1={pl} y1={pt} x2={pl} y2={height - pb} stroke="#aaa" strokeWidth={0.5} />
        <line x1={pl} y1={y(0)} x2={width - pr} y2={y(0)} stroke="#777" strokeWidth={0.75} strokeDasharray="3 2" />
        <text x={pl - 6} y={pt + 3} fontSize={9} textAnchor="end" fill="#555">
          {top}
        </text>
        <text x={pl - 6} y={y(0) + 3} fontSize={9} textAnchor="end" fill="#555">
          0
        </text>
        {bottom < 0 && (
          <text x={pl - 6} y={height - pb + 3} fontSize={9} textAnchor="end" fill="#555">
            {bottom}
          </text>
        )}
        <text x={x(0)} y={height - 6} fontSize={9} textAnchor="middle" fill="#555">
          1
        </text>
        <text x={x(maxWeeks - 1)} y={height - 6} fontSize={9} textAnchor="middle" fill="#555">
          {maxWeeks}
        </text>
        {series.map((s) =>
          s.values.length === 0 ? null : (
            <path
              key={s.role}
              d={s.values.map((v, i) => `${i === 0 ? "M" : "L"} ${x(i)} ${y(v)}`).join(" ")}
              fill="none"
              stroke={ROLE_COLORS[s.role]}
              strokeWidth={highlightRole === s.role ? 3 : 1.5}
              opacity={highlightRole && highlightRole !== s.role ? 0.45 : 1}
            >
              <title>{ROLE_LABELS[s.role]}</title>
            </path>
          )
        )}
      </svg>
      <div className="line-chart-legend">
        {series.map((s) => (
          <div key={s.role} className="line-chart-legend-item">
            <span className="line-chart-legend-swatch" style={{ backgroundColor: ROLE_COLORS[s.role] }} />
            <span>{ROLE_LABELS[s.role]}</span>
          </div>
        ))}
      </div>
    </div>
  );
};

export default TeamStockLineChart;
