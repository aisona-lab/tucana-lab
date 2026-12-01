import { COPY, type Lang } from "../i18n.ts";
import type { CalibrationReport } from "../types.ts";

interface ReliabilityDiagramProps {
  readonly report: CalibrationReport;
  readonly avgConfidenceAll: number | null;
  readonly totalTraces: number;
  readonly lang: Lang;
}

export function ReliabilityDiagram({
  report,
  avgConfidenceAll,
  totalTraces,
  lang,
}: ReliabilityDiagramProps) {
  const t = COPY[lang];
  const width = 560;
  const height = 290;
  const padLeft = 64;
  const padRight = 24;
  const padTop = 22;
  const padBottom = 42;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const xPos = (p: number) => padLeft + p * plotW;
  const yPos = (a: number) => padTop + (1 - a) * plotH;

  const populatedBins = report.bins.filter(
    (b) => b.count > 0 && b.avg_confidence !== null && b.avg_accuracy !== null,
  );
  const hasReviewed = report.reviewed_count > 0;
  const avgConfDisplay =
    totalTraces > 0 && avgConfidenceAll !== null
      ? `${(avgConfidenceAll * 100).toFixed(1)}%`
      : "—";

  return (
    <div className="panel">
      <div className="panel-header">
        <div>
          <h3>{t.calTitle}</h3>
          <p className="muted">
            {t.calDescBefore} <code>feedback.jsonl</code> {t.calDescAfter}
          </p>
        </div>
        <div className="badge-group">
          <span className="badge feedback">
            feedback.jsonl · {report.reviewed_count} {t.calFeedbackReviewedSuffix}
          </span>
        </div>
      </div>

      <div className="cal-metrics-grid">
        <div className="cal-metric-tile">
          <span className="kpi-label">
            ECE ({report.bins.length} {t.calBinsSuffix})
          </span>
          <strong>{hasReviewed ? `${(report.ece * 100).toFixed(2)}%` : "—"}</strong>
          {!hasReviewed && <span className="kpi-sub">{t.zeroReviewedSub}</span>}
        </div>
        <div className="cal-metric-tile">
          <span className="kpi-label">{t.calBrierScore}</span>
          <strong>{hasReviewed ? report.brier_score.toFixed(4) : "—"}</strong>
        </div>
        <div className="cal-metric-tile">
          <span className="kpi-label">{t.calAccuracy}</span>
          <strong>{hasReviewed ? `${(report.accuracy * 100).toFixed(1)}%` : "—"}</strong>
        </div>
        <div className="cal-metric-tile">
          <span className="kpi-label">{t.calAvgConfidence}</span>
          <strong>{avgConfDisplay}</strong>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="reliability-svg"
        role="img"
        aria-label={t.calAriaLabel}
      >
        {[0, 0.25, 0.5, 0.75, 1.0].map((tick) => (
          <g key={tick}>
            <line
              x1={padLeft}
              y1={yPos(tick)}
              x2={width - padRight}
              y2={yPos(tick)}
              stroke="var(--border-subtle)"
              strokeWidth="1"
            />
            <line
              x1={xPos(tick)}
              y1={padTop}
              x2={xPos(tick)}
              y2={padTop + plotH}
              stroke="var(--border-subtle)"
              opacity={0.55}
              strokeWidth="1"
            />
            <text
              x={padLeft - 8}
              y={yPos(tick) + 4}
              textAnchor="end"
              fill="var(--text-secondary)"
              fontSize="11"
              fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {(tick * 100).toFixed(0)}%
            </text>
            <text
              x={xPos(tick)}
              y={height - 18}
              textAnchor="middle"
              fill="var(--text-secondary)"
              fontSize="11"
              fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              style={{ fontVariantNumeric: "tabular-nums" }}
            >
              {(tick * 100).toFixed(0)}%
            </text>
          </g>
        ))}

        <text
          x={16}
          y={padTop + plotH / 2}
          textAnchor="middle"
          fill="var(--text-secondary)"
          fontSize="10"
          transform={`rotate(-90 16 ${padTop + plotH / 2})`}
        >
          {t.yAxisLabel}
        </text>

        <text
          x={padLeft + plotW / 2}
          y={height - 4}
          textAnchor="middle"
          fill="var(--text-secondary)"
          fontSize="10"
        >
          {t.xAxisLabel}
        </text>

        {/* Perfect calibration diagonal */}
        <line
          x1={xPos(0)}
          y1={yPos(0)}
          x2={xPos(1)}
          y2={yPos(1)}
          stroke="var(--text-secondary)"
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
                fill="var(--accent-star)"
                fillOpacity={0.28}
                stroke="var(--accent-constellation)"
                strokeWidth="1"
              />
              {bin.avg_confidence !== null && (
                <>
                  <line
                    x1={xPos(bin.avg_confidence)}
                    y1={yPos(bin.avg_confidence)}
                    x2={xPos(bin.avg_confidence)}
                    y2={yPos(bin.avg_accuracy)}
                    stroke="var(--status-block)"
                    strokeDasharray="2 2"
                    strokeWidth="1.5"
                  />
                  <circle
                    cx={xPos(bin.avg_confidence)}
                    cy={yPos(bin.avg_accuracy)}
                    r={4.5}
                    fill="var(--accent-focus)"
                    stroke="var(--bg-surface)"
                    strokeWidth="1.5"
                  />
                </>
              )}
            </g>
          );
        })}

        {populatedBins.length === 0 && (
          <g>
            <rect
              x={padLeft + plotW / 2 - 205}
              y={padTop + plotH / 2 - 19}
              width={410}
              height={38}
              rx={8}
              fill="var(--bg-surface)"
              stroke="var(--border-subtle)"
              strokeWidth="1"
            />
            <text
              x={padLeft + plotW / 2}
              y={padTop + plotH / 2 + 4}
              textAnchor="middle"
              fill="var(--text-secondary)"
              fontSize="12.5"
            >
              {t.emptyChartLabel}
            </text>
          </g>
        )}
      </svg>

      <table className="data-table compact">
        <thead>
          <tr>
            <th>{t.binCol}</th>
            <th className="num-col">{t.countCol}</th>
            <th className="num-col">{t.avgConfCol}</th>
            <th className="num-col">{t.empiricalAccCol}</th>
            <th className="num-col">{t.gapCol}</th>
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
                <td className="mono num-col">{bin.count}</td>
                <td className="mono num-col">
                  {bin.avg_confidence !== null ? `${(bin.avg_confidence * 100).toFixed(1)}%` : "—"}
                </td>
                <td className="mono num-col">
                  {bin.avg_accuracy !== null ? `${(bin.avg_accuracy * 100).toFixed(1)}%` : "—"}
                </td>
                <td className="mono num-col">{(bin.gap * 100).toFixed(2)}%</td>
              </tr>
            ))}
          {populatedBins.length === 0 && (
            <tr>
              <td colSpan={5} className="muted empty-cell">
                {t.emptyBinsText}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
