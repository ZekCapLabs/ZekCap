import React from "react";

type SparkRole = "primary" | "accent";

// Coordinates forming the broken circle and twin parallel diagonal bars in a 32x32 grid.
const STELLAR_SPARK_NODES: readonly [
  cx: number,
  cy: number,
  r: number,
  role: SparkRole,
  opacity: number,
][] = [
  // Upper diagonal bar
  [3.99, 19.25, 1.08, "primary", 0.85],
  [6.72, 17.89, 1.16, "primary", 0.90],
  [9.45, 16.53, 1.24, "primary", 0.95],
  [12.18, 15.17, 1.30, "primary", 0.98],
  [14.91, 13.81, 1.35, "primary", 1.00],
  [17.64, 12.45, 1.30, "primary", 0.98],
  [20.37, 11.09, 1.24, "primary", 0.95],
  [23.10, 9.72, 1.16, "primary", 0.90],
  [25.83, 8.36, 1.08, "primary", 0.85],
  // Lower diagonal bar
  [6.17, 23.64, 1.08, "accent", 0.85],
  [8.90, 22.28, 1.16, "accent", 0.90],
  [11.63, 20.91, 1.24, "accent", 0.95],
  [14.36, 19.55, 1.30, "accent", 0.98],
  [17.09, 18.19, 1.35, "accent", 1.00],
  [19.82, 16.83, 1.30, "accent", 0.98],
  [22.55, 15.47, 1.24, "accent", 0.95],
  [25.28, 14.11, 1.16, "accent", 0.90],
  [28.01, 12.75, 1.08, "accent", 0.85],
  // Upper broken arc
  [20.11, 7.38, 1.18, "primary", 0.92],
  [17.14, 6.52, 1.26, "primary", 0.96],
  [14.04, 6.65, 1.32, "primary", 0.99],
  [11.15, 7.77, 1.34, "primary", 1.00],
  [8.77, 9.76, 1.32, "primary", 0.99],
  [7.16, 12.40, 1.26, "primary", 0.96],
  [6.47, 15.42, 1.18, "primary", 0.92],
  // Lower broken arc
  [11.89, 24.62, 1.18, "accent", 0.92],
  [14.86, 25.48, 1.26, "accent", 0.96],
  [17.96, 25.35, 1.32, "accent", 0.99],
  [20.85, 24.23, 1.34, "accent", 1.00],
  [23.23, 22.24, 1.32, "accent", 0.99],
  [24.84, 19.60, 1.26, "accent", 0.96],
  [25.53, 16.58, 1.18, "accent", 0.92],
];

/** Original ZekCap brand emblem (orbiting crystal with WitnessCore mint highlight). */
export function ZekCapMark({ className = "h-6 w-6" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true" fill="none">
      <path
        d="M16 3.5 A12.5 12.5 0 1 1 3.5 16"
        fill="none"
        stroke="var(--text-primary)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="3.5" cy="16" r="2.3" fill="var(--accent)" />
      <polygon points="16,7 11.2,14.8 16,14.8" fill="var(--text-secondary)" />
      <polygon points="16,7 20.8,14.8 16,14.8" fill="var(--text-primary)" />
      <polygon points="16,14.2 20.2,16.1 16,18 11.8,16.1" fill="var(--accent)" />
      <polygon points="12,17.8 16,17.8 16,25" fill="var(--text-muted)" />
      <polygon points="20,17.8 16,17.8 16,25" fill="var(--text-primary)" fillOpacity="0.72" />
    </svg>
  );
}

/** Mini particle-dotted Stellar badge in the same ZekCap color palette for header pairing. */
export function StellarSparkMark({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true" fill="none">
      {STELLAR_SPARK_NODES.map(([cx, cy, r, role, opacity], idx) => (
        <circle
          key={idx}
          cx={cx}
          cy={cy}
          r={r}
          fill={role === "primary" ? "var(--text-primary)" : "var(--accent)"}
          opacity={opacity}
        />
      ))}
    </svg>
  );
}
