import React from "react";
import { niceCeil } from "./chartConstants";

export interface ArmPoints {
  id: string;
  name: string;
  values: number[];
  mean: number;
  ciLow: number;
  ciHigh: number;
}

interface Props {
  arms: ArmPoints[];
  label: string;
  format?: (v: number) => string;
  width?: number;
}

const ARM_COLORS = ["#6b7280", "#2f6fd1", "#d97706", "#059669"];

/** One column per condition: every team as a dot, the mean as a bar, and its 95% interval as a whisker. */
const ArmComparisonChart: React.FC<Props> = ({ arms, label, format = (v) => v.toFixed(0), width = 520 }) => {
  const height = 220;
  const pl = 56;
  const pr = 12;
  const pt = 12;
  const pb = 34;
  const all = arms.flatMap((a) => [...a.values, a.ciHigh]).filter(Number.isFinite);
  const top = niceCeil(Math.max(1, ...all));
  const y = (v: number) => pt + (1 - Math.max(0, v) / top) * (height - pt - pb);
  const band = (width - pl - pr) / Math.max(1, arms.length);
  const cx = (i: number) => pl + band * (i + 0.5);

  return (
    <div className="line-chart arm-chart">
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${label} by condition`}>
        <line x1={pl} y1={pt} x2={pl} y2={height - pb} stroke="#aaa" strokeWidth={0.5} />
        <line x1={pl} y1={height - pb} x2={width - pr} y2={height - pb} stroke="#aaa" strokeWidth={0.5} />
        {[0, 0.5, 1].map((t) => (
          <text key={t} x={pl - 6} y={y(top * t) + 3} fontSize={9} textAnchor="end" fill="#555">
            {format(top * t)}
          </text>
        ))}
        {arms.map((arm, i) => {
          const color = ARM_COLORS[i % ARM_COLORS.length];
          const barW = Math.min(46, band * 0.45);
          return (
            <g key={arm.id}>
              {Number.isFinite(arm.mean) && (
                <rect
                  x={cx(i) - barW / 2}
                  y={y(arm.mean)}
                  width={barW}
                  height={height - pb - y(arm.mean)}
                  fill={color}
                  opacity={0.25}
                >
                  <title>{`${arm.name}: mean ${format(arm.mean)}`}</title>
                </rect>
              )}
              {Number.isFinite(arm.ciLow) && arm.values.length > 1 && (
                <g stroke={color} strokeWidth={1.5}>
                  <line x1={cx(i)} x2={cx(i)} y1={y(arm.ciLow)} y2={y(arm.ciHigh)} />
                  <line x1={cx(i) - 6} x2={cx(i) + 6} y1={y(arm.ciLow)} y2={y(arm.ciLow)} />
                  <line x1={cx(i) - 6} x2={cx(i) + 6} y1={y(arm.ciHigh)} y2={y(arm.ciHigh)} />
                </g>
              )}
              {arm.values.map((v, j) => (
                <circle
                  key={j}
                  cx={cx(i) + (((j * 37) % 17) - 8) * Math.min(1.4, band / 60)}
                  cy={y(v)}
                  r={3}
                  fill={color}
                  stroke="#fff"
                  strokeWidth={0.75}
                >
                  <title>{format(v)}</title>
                </circle>
              ))}
              <text x={cx(i)} y={height - pb + 14} fontSize={10} textAnchor="middle" fill="#333">
                {arm.name}
              </text>
              <text x={cx(i)} y={height - pb + 26} fontSize={9} textAnchor="middle" fill="#666">
                {arm.values.length} team{arm.values.length === 1 ? "" : "s"}
              </text>
            </g>
          );
        })}
      </svg>
      <p className="field-help">Dots: teams. Bars: average. Whiskers: 95% range for the average.</p>
    </div>
  );
};

export default ArmComparisonChart;
