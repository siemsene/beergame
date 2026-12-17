import React from "react";

// Hand-drawn flat icons for the landing page. Decorative: every use sits next
// to a text label, so they are hidden from screen readers.

const NAVY = "#1b3b6f";
const AMBER = "#ffb800";
const PALE = "#e8f1f8";
const FOAM = "#ffffff";

interface IconProps {
  size?: number;
  className?: string;
}

const Svg: React.FC<IconProps & { children: React.ReactNode }> = ({ size = 48, className, children }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 48 48"
    fill="none"
    stroke={NAVY}
    strokeWidth={2.4}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
    focusable="false"
  >
    {children}
  </svg>
);

export const BeerMark: React.FC<IconProps> = (props) => (
  <Svg {...props}>
    <path d="M12 16h20v22a4 4 0 0 1-4 4H16a4 4 0 0 1-4-4z" fill={AMBER} />
    <path d="M32 21h4a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4h-4" />
    <path
      d="M11 16a5 5 0 0 1 2.5-9.2A6 6 0 0 1 24 5.5 6 6 0 0 1 33 9a4.5 4.5 0 0 1 0 7z"
      fill={FOAM}
    />
    <path d="M18 23v12M24 23v12" stroke={FOAM} strokeWidth={2} />
  </Svg>
);

export const TeamIcon: React.FC<IconProps> = (props) => (
  <Svg {...props}>
    <circle cx={17} cy={16} r={7} fill={AMBER} />
    <path d="M4 40c0-8 5.5-13 13-13s13 5 13 13z" fill={AMBER} />
    <circle cx={33} cy={18} r={5.5} fill={PALE} />
    <path d="M34 28c6 .5 10 5 10 12h-9" fill={PALE} />
  </Svg>
);

export const RobotIcon: React.FC<IconProps> = (props) => (
  <Svg {...props}>
    <path d="M24 5v7" />
    <circle cx={24} cy={5} r={2} fill={AMBER} />
    <rect x={8} y={12} width={32} height={24} rx={6} fill={PALE} />
    <circle cx={18} cy={22} r={3} fill={AMBER} />
    <circle cx={30} cy={22} r={3} fill={AMBER} />
    <path d="M18 30h12" />
    <path d="M4 20v8M44 20v8M16 36v6M32 36v6" />
  </Svg>
);

export const BoardIcon: React.FC<IconProps> = (props) => (
  <Svg {...props}>
    <path d="M4 8h40" />
    <path d="M7 8h34v22H7z" fill={PALE} />
    <path d="M14 24v-5M21 24v-9M28 24v-7M35 24V13" stroke={AMBER} strokeWidth={4} strokeLinecap="butt" />
    <path d="M24 30v6M16 43l8-7 8 7" />
  </Svg>
);
