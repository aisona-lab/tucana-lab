import type { SVGProps } from "react";

/**
 * Tucana Constellation mark (Alpha, Beta, Gamma, Delta, Epsilon, Zeta Tucanae polygon).
 */
export function TucanaLogo(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 120 80"
      width={36}
      height={24}
      fill="none"
      aria-label="Tucana Constellation"
      {...props}
    >
      <polyline
        points="16,44 62,14 98,35 84,65"
        stroke="var(--accent-constellation)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.85"
      />
      <polyline
        points="16,44 26,60 40,62 62,14"
        stroke="var(--accent-constellation)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.85"
      />
      {[
        { cx: 16, cy: 44, r: 2.8 },
        { cx: 26, cy: 60, r: 2.4 },
        { cx: 40, cy: 62, r: 2.8 },
        { cx: 62, cy: 14, r: 3.4 },
        { cx: 98, cy: 35, r: 4.2 },
        { cx: 84, cy: 65, r: 2.8 },
      ].map((star, idx) => (
        <circle
          key={idx}
          cx={star.cx}
          cy={star.cy}
          r={star.r}
          fill={idx === 4 ? "var(--accent-star)" : "var(--accent-constellation)"}
          stroke={idx === 4 ? "var(--accent-constellation)" : "var(--bg-surface)"}
          strokeWidth={idx === 4 ? 1.1 : 0.75}
        />
      ))}
    </svg>
  );
}
