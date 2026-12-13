// A student's beer, drawn from its settings as hand-authored SVG (no images).
// Each glass has an outline, an interior that clips the liquid, and a rim.
// The liquid level moves with a CSS transform so changes "pour" smoothly when
// `animated` is on; all motion is switched off by prefers-reduced-motion.
import React, { useEffect, useId, useState } from "react";
import { BeerAvatar as Avatar, describeAvatar, GlassId, styleOf } from "../../logic/avatar";
import "./avatar.css";

interface GlassShape {
  /** Outer outline of the vessel (stroked). */
  body: string;
  /** Inside of the vessel: clips liquid, foam and bubbles. */
  interior: string;
  /** y of the top and bottom of the interior. */
  top: number;
  bottom: number;
  /** x range of the rim, where a head of foam can rise above the glass. */
  rimL: number;
  rimR: number;
  /** Stem, base, handle: drawn in glass colour behind the outline. */
  extras?: string;
}

const GLASS_SHAPES: Record<GlassId, GlassShape> = {
  pint: {
    body: "M33 28 L42 148 L78 148 L87 28 Z",
    interior: "M37 30 L45 144 L75 144 L83 30 Z",
    top: 30,
    bottom: 144,
    rimL: 35,
    rimR: 85,
  },
  mug: {
    body: "M28 38 L28 142 Q28 148 34 148 L80 148 Q86 148 86 142 L86 38 Z",
    interior: "M32 41 L32 141 Q32 144 36 144 L78 144 Q82 144 82 141 L82 41 Z",
    top: 41,
    bottom: 144,
    rimL: 29,
    rimR: 85,
    extras:
      "M86 58 L98 58 Q108 58 108 68 L108 112 Q108 122 98 122 L86 122 L86 112 L96 112 Q99 112 99 109 L99 71 Q99 68 96 68 L86 68 Z",
  },
  tulip: {
    body: "M42 26 C29 48 25 80 52 104 L68 104 C95 80 91 48 78 26 Z",
    interior: "M45 29 C33 50 30 79 54 101 L66 101 C90 79 87 50 75 29 Z",
    top: 29,
    bottom: 101,
    rimL: 43,
    rimR: 77,
    extras: "M56 103 L64 103 L64 138 L56 138 Z M38 144 Q38 137 60 137 Q82 137 82 144 Q82 148 60 148 Q38 148 38 144 Z",
  },
  weizen: {
    body: "M39 8 C37 40 48 55 46 72 C44 92 39 112 47 148 L73 148 C81 112 76 92 74 72 C72 55 83 40 81 8 Z",
    interior: "M42.5 11 C41 40 51 55 49 72 C47 92 42.5 112 50 144 L70 144 C77.5 112 73 92 71 72 C69 55 79 40 77.5 11 Z",
    top: 11,
    bottom: 144,
    rimL: 41,
    rimR: 79,
  },
  flute: {
    body: "M43 10 L53 126 L67 126 L77 10 Z",
    interior: "M46.5 12 L55 123 L65 123 L73.5 12 Z",
    top: 12,
    bottom: 123,
    rimL: 45,
    rimR: 75,
    extras: "M48 126 L72 126 L74 144 Q74 148 70 148 L50 148 Q46 148 46 144 Z",
  },
  goblet: {
    body: "M26 38 C26 80 45 98 60 98 C75 98 94 80 94 38 Z",
    interior: "M30 41 C30 77 47 94 60 94 C73 94 90 77 90 41 Z",
    top: 41,
    bottom: 94,
    rimL: 28,
    rimR: 92,
    extras: "M54 97 L66 97 L64 136 L56 136 Z M34 144 Q34 135 60 135 Q86 135 86 144 Q86 148 60 148 Q34 148 34 144 Z",
  },
  snifter: {
    body: "M43 38 C17 56 18 114 60 114 C102 114 103 56 77 38 Z",
    interior: "M45.5 41 C22 58 23 110 60 110 C97 110 98 58 74.5 41 Z",
    top: 41,
    bottom: 110,
    rimL: 44,
    rimR: 76,
    extras: "M56 113 L64 113 L64 138 L56 138 Z M38 144 Q38 137 60 137 Q82 137 82 144 Q82 148 60 148 Q38 148 38 144 Z",
  },
  boot: {
    body: "M32 12 L34 120 C34 140 39 148 54 148 L94 148 C107 148 109 128 96 122 L78 114 L74 12 Z",
    interior: "M36 14.5 L38 120 C38 138 42 144.5 55 144.5 L93 144.5 C102 144.5 103 131 93.5 126 L74.5 117 L70.5 14.5 Z",
    top: 14.5,
    bottom: 144.5,
    rimL: 33,
    rimR: 74,
  },
};

const FOAM_HEIGHT = { none: 0, thin: 5, classic: 12, towering: 24, overflowing: 20 } as const;

/** Bubble positions as fractions across and up the liquid, fixed so beers don't shimmer. */
const BUBBLE_SPOTS: Array<[number, number]> = [
  [0.3, 0.15], [0.62, 0.3], [0.45, 0.55], [0.7, 0.75], [0.25, 0.85], [0.55, 0.1],
  [0.38, 0.4], [0.8, 0.5], [0.2, 0.6], [0.5, 0.82], [0.66, 0.18], [0.33, 0.7],
  [0.58, 0.65], [0.42, 0.25],
];

interface BeerAvatarProps {
  avatar: Avatar;
  /** Rendered height in px; width is three quarters of it. */
  size?: number;
  /** Accessible description; defaults to a description of the beer. */
  title?: string;
  /** Smoothly pour level and foam changes (and pour in on first show). */
  animated?: boolean;
  /** Let the bubbles rise (only while true; switch it off again after a moment). */
  fizz?: boolean;
  /** Change this number to show a stream of beer pouring in (animated only). */
  pourKey?: number;
  className?: string;
}

const BeerAvatarView: React.FC<BeerAvatarProps> = ({
  avatar,
  size = 64,
  title,
  animated = false,
  fizz = false,
  pourKey,
  className,
}) => {
  const uid = useId().replace(/:/g, "");
  const shape = GLASS_SHAPES[avatar.glass] ?? GLASS_SHAPES.pint;
  const style = styleOf(avatar.style);

  // When animated, start empty and pour in on the next frame.
  const [poured, setPoured] = useState(!animated);
  useEffect(() => {
    if (poured) return;
    const id = requestAnimationFrame(() => setPoured(true));
    return () => cancelAnimationFrame(id);
  }, [poured]);

  const { top, bottom, rimL, rimR } = shape;
  const span = bottom - top;
  const fill = poured ? avatar.fill : 0;
  const level = bottom - (fill / 100) * span;
  const foamH = poured ? FOAM_HEIGHT[avatar.foam] : 0;
  const overflowing = avatar.foam === "overflowing" && poured;
  const foamTop = overflowing ? Math.min(level - foamH, top - 8) : level - foamH;
  const crown = foamH > 0 && foamTop < top;
  // The foam is drawn inside the sliding liquid group, in its coordinates.
  const localFoamTop = foamTop - level + top;
  const bubbleCount = avatar.bubbles === "lots" ? 14 : avatar.bubbles === "some" ? 6 : 0;
  const label = title ?? describeAvatar(avatar);

  // Bumps along the top of the foam.
  const bumps: Array<[number, number]> = [];
  for (let x = rimL + 3; x <= rimR - 2; x += 7) bumps.push([x, foamTop + 4]);

  const clip = `beer-int-${uid}`;
  const grad = `beer-grad-${uid}`;

  return (
    <svg
      viewBox="0 0 120 160"
      width={size * 0.75}
      height={size}
      role="img"
      aria-label={label}
      className={`beer-avatar${animated ? " beer-avatar--animated" : ""}${fizz ? " beer-avatar--fizz" : ""}${
        className ? ` ${className}` : ""
      }`}
    >
      <title>{label}</title>
      <defs>
        <clipPath id={clip}>
          <path d={shape.interior} />
        </clipPath>
        <linearGradient id={grad} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={style.beer} />
          <stop offset="1" stopColor={style.beer} stopOpacity="0.8" />
        </linearGradient>
      </defs>

      {/* stem, base, handle */}
      {shape.extras && <path d={shape.extras} className="beer-glass-solid" />}

      {/* empty glass tint */}
      <path d={shape.interior} className="beer-glass-tint" />

      <g clipPath={`url(#${clip})`}>
        {/* liquid: drawn full height and slid down to the level */}
        <g className="beer-level" style={{ transform: `translateY(${level - top}px)` }}>
          <rect x="0" y={top} width="120" height={span + 40} fill={`url(#${grad})`} />
          {avatar.haze && <rect x="0" y={top} width="120" height={span + 40} className="beer-haze" />}
          {BUBBLE_SPOTS.slice(0, bubbleCount).map(([fx, fy], i) => {
            const liquidH = Math.max(6, bottom - level);
            const cx = rimL + 6 + fx * (rimR - rimL - 12);
            const cy = top + liquidH * (1 - fy);
            return (
              <circle
                key={i}
                cx={cx}
                cy={cy}
                r={i % 3 === 0 ? 2 : 1.4}
                className="beer-bubble"
                style={{ animationDelay: `${(i * 0.23) % 1.6}s` }}
              />
            );
          })}
          {/* foam on top of the liquid (moves with it) */}
          {foamH > 0 && (
            <g className="beer-foam" style={{ color: style.foam }}>
              {/* outline layer first, then the fill on top: reads like a sticker */}
              <g className="beer-foam-edge">
                <rect x="0" y={localFoamTop + 4} width="120" height={top - localFoamTop - 2} />
                {bumps.map(([x], i) => (
                  <circle key={i} cx={x} cy={localFoamTop + 4} r="4.6" />
                ))}
              </g>
              <rect x="0" y={localFoamTop + 4} width="120" height={top - localFoamTop - 2} fill="currentColor" />
              {bumps.map(([x], i) => (
                <circle key={i} cx={x} cy={localFoamTop + 4} r="4.6" fill="currentColor" />
              ))}
            </g>
          )}
        </g>
      </g>

      {/* a head of foam rising above the rim */}
      {crown && (
        <g className="beer-foam beer-crown" style={{ color: style.foam }}>
          {[true, false].map((edge) => (
            <g key={edge ? "edge" : "fill"} className={edge ? "beer-crown-edge" : undefined} fill="currentColor">
              <rect x={rimL} y={foamTop + 4} width={rimR - rimL} height={top - foamTop} />
              {bumps.map(([x, y], i) => (
                <circle key={i} cx={x} cy={y} r="5" />
              ))}
              {overflowing && (
                <>
                  <path d={`M${rimL - 1} ${top - 2} q-3 10 0 22 q3 5 5 0 q2 -10 3 -22 Z`} className="beer-drip" />
                  <path
                    d={`M${rimR - 6} ${top - 2} q4 6 3 14 q2 4 4 0 q0 -8 0 -14 Z`}
                    className="beer-drip beer-drip--late"
                  />
                </>
              )}
            </g>
          ))}
        </g>
      )}

      {/* a stream of beer pouring in */}
      {animated && pourKey !== undefined && (
        <rect
          key={pourKey}
          x={(rimL + rimR) / 2 - 3}
          y={-24}
          width="6"
          height={Math.max(0, level + 24 - 4)}
          rx="3"
          fill={style.beer}
          className="beer-stream"
        />
      )}

      {/* glass outline and shine */}
      <path d={shape.body} className="beer-glass-outline" />
      {shape.extras && <path d={shape.extras} className="beer-glass-outline" />}
      <path
        d={`M${rimL + 7} ${top + 8} L${rimL + 9} ${top + Math.min(40, span * 0.45)}`}
        className="beer-shine"
      />
      <circle cx={rimR - 8} cy={top + span * 0.55} r="1.6" className="beer-drop" />
      <circle cx={rimR - 11} cy={top + span * 0.66} r="1.1" className="beer-drop" />
    </svg>
  );
};

export default BeerAvatarView;
