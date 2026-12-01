import type { CalibrationReport } from "../types.ts";

interface ReliabilityDiagramProps {
  readonly report: CalibrationReport;
}

export function ReliabilityDiagram({ report }: ReliabilityDiagramProps) {
  const width = 520;
  const height = 280;
  const padLeft = 48;
  const padRight = 24;
  const padTop = 20;
  const padBottom = 38;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const xPos = (p: number) => padLeft + p * plotW;
  const yPos = (a: number) => padTop + (1 - a) * plotH;

  const populatedBins = report.bins.filter(
    (b) => b.count > 0 && b.avg_confidence !== null && b.avg_accuracy !== null,
  );

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h3>Reliability Diagram</h3>
          <p className="muted">
            Dashed line = perfect calibration (confidence equals empirical human agreement).
          </p>
        </div>
        <span className="pill">
          {report.reviewed_count} reviewed trace{report.reviewed_count === 1 ? "" : "s"}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="reliability-svg"
        role="img"
        aria-label="Calibration reliability diagram"
      >
        {[0, 0.25, 0.5, 0.75, 1.0].map((tick) => (
          <g key={tick}>
            <line
              x1={padLeft}
              y1={yPos(tick)}
              x2={width - padRight}
              y2={yPos(tick)}
              stroke="rgba(148, 163, 184, 0.16)"
              strokeWidth="1"
            />
            <text
              x={padLeft - 8}
              y={yPos(tick) + 4}
              textAnchor="end"
              fill="#94a3b8"
              fontSize="11"
            >
              {(tick * 100).toFixed(0)}%
            </text>
            <text
              x={xPos(tick)}
              y={height - 14}
              textAnchor="middle"
              fill="#94a3b8"
              fontSize="11"
            >
              {(tick * 100).toFixed(0)}%
            </text>
          </g>
        ))}

        {/* Perfect calibration diagonal */}
        <line
          x1={xPos(0)}
          y1={yPos(0)}
          x2={xPos(1)}
          y2={yPos(1)}
          stroke="#64748b"
          strokeDasharray="5 4"
          strokeWidth="1.5"
        />

        {/* Empirical bars and gap indicators */}
        {report.bins.map((bin) => {
          if (bin.count === 0 || bin.avg_accuracy === null) return null;
          const bx = xPos(bin.lower) + 2;
          const bw = Math.max(4, (bin.upper - bin.lower) * plotW - 4);
          const by = yPos(bin.avg_accuracy);
          const bh = yPos(0) - by;
          return (
            <g key={bin.bin_index}>
              <rect
                x={bx}
                y={by}
                width={bw}
                height={Math.max(1, bh)}
                rx={3}
                fill="rgba(245, 196, 81, 0.28)"
                stroke="#f5c451"
                strokeWidth="1"
              />
              {bin.avg_confidence !== null && (
                <circle
                  cx={xPos(bin.avg_confidence)}
                  cy={yPos(bin.avg_accuracy)}
                  r={4.5}
                  fill="#38bdf8"
                  stroke="#0f172a"
                  strokeWidth="1.5"
                />
              )}
            </g>
          );
        })}

        {populatedBins.length === 0 && (
          <text
            x={padLeft + plotW / 2}
            y={padTop + plotH / 2}
            textAnchor="middle"
            fill="#94a3b8"
            fontSize="13"
          >
            Review traces in Active Learning to plot calibration bins.
          </text>
        )}
      </svg>

      <table className="data-table compact">
        <thead>
          <tr>
            <th>Bin</th>
            <th>Count</th>
            <th>Avg Conf</th>
            <th>Empirical Acc</th>
            <th>|Gap|</th>
          </tr>
        </thead>
        <tbody>
          {report.bins
            .filter((b) => b.count > 0)
            .map((bin) => (
              <tr key={bin.bin_index}>
                <td className="mono">
                  [{bin.lower.toFixed(1)}, {bin.upper.toFixed(1)}]
                </td>
                <td>{bin.count}</td>
                <td className="mono">
                  {bin.avg_confidence !== null ? `${(bin.avg_confidence * 100).toFixed(1)}%` : "—"}
                </td>
                <td className="mono">
                  {bin.avg_accuracy !== null ? `${(bin.avg_accuracy * 100).toFixed(1)}%` : "—"}
                </td>
                <td className="mono">{(bin.gap * 100).toFixed(2)}%</td>
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}
