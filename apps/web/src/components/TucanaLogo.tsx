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
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.82"
      />
      <polyline
        points="16,44 26,60 40,62 62,14"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.82"
      />
      {[
        { cx: 16, cy: 44, r: 2.8 },
        { cx: 26, cy: 60, r: 2.4 },
        { cx: 40, cy: 62, r: 2.8 },
        { cx: 62, cy: 14, r: 3.4 },
        { cx: 98, cy: 35, r: 4.0 },
        { cx: 84, cy: 65, r: 2.8 },
      ].map((star, idx) => (
        <circle
          key={idx}
          cx={star.cx}
          cy={star.cy}
          r={star.r}
          fill={idx === 4 ? "#f5c451" : "#f8fafc"}
        />
      ))}
    </svg>
  );
}
