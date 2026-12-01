import { useCallback, useEffect, useState } from "react";
import { ReliabilityDiagram } from "./components/ReliabilityDiagram.tsx";
import { TucanaLogo } from "./components/TucanaLogo.tsx";
import type {
  CalibrationReport,
  DecisionTraceRecord,
  HumanFeedbackStatus,
  TraceSummaryMetrics,
} from "./types.ts";

type ActiveTab = "traces" | "calibration" | "review";

function getCommandText(rec: DecisionTraceRecord): string {
  const cmd = rec.input_state.command;
  if (typeof cmd === "string" && cmd.trim()) return cmd;
  return JSON.stringify(rec.input_state);
}

function getConfidence(rec: DecisionTraceRecord): number {
  if (typeof rec.prediction.confidence === "number") return rec.prediction.confidence;
  const probs = rec.prediction.probabilities;
  if (typeof probs === "number") return probs;
  const vals = Object.values(probs);
  return vals.length > 0 ? Math.max(...vals) : 0.5;
}

export function App() {
  const [tab, setTab] = useState<ActiveTab>("traces");
  const [tracePathInput, setTracePathInput] = useState("");
  const [activeFile, setActiveFile] = useState("");
  const [traces, setTraces] = useState<DecisionTraceRecord[]>([]);
  const [summary, setSummary] = useState<TraceSummaryMetrics | null>(null);
  const [calibration, setCalibration] = useState<CalibrationReport | null>(null);
  const [filter, setFilter] = useState<"all" | "unreviewed" | "reviewed" | "escalated">("all");
  const [queueIndex, setQueueIndex] = useState(0);
  const [exportPath, setExportPath] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const refreshData = useCallback(async (selectedFilter = filter) => {
    setLoading(true);
    try {
      const [tracesRes, calRes] = await Promise.all([
        fetch(`/api/traces?filter=${selectedFilter}&sort=uncertainty`),
        fetch("/api/calibration?bins=10"),
      ]);
      const tracesJson = (await tracesRes.json()) as {
        activeTraceFile: string;
        summary: TraceSummaryMetrics;
        traces: DecisionTraceRecord[];
      };
      const calJson = (await calRes.json()) as CalibrationReport;
      setActiveFile(tracesJson.activeTraceFile);
      setTracePathInput((prev) => prev || tracesJson.activeTraceFile);
      setSummary(tracesJson.summary);
      setTraces(tracesJson.traces);
      setCalibration(calJson);
      setErrorMessage(null);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to fetch traces");
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => {
    void refreshData(filter);
  }, [filter, refreshData]);

  const reviewQueue = traces.filter((t) => t.human_feedback === null);
  const currentReviewItem = reviewQueue[queueIndex] ?? reviewQueue[0] ?? null;

  const skipCurrent = useCallback(() => {
    if (reviewQueue.length === 0) return;
    setQueueIndex((i) => (i + 1) % reviewQueue.length);
  }, [reviewQueue.length]);

  const submitFeedback = useCallback(
    async (traceId: string, status: HumanFeedbackStatus) => {
      try {
        const res = await fetch(`/api/traces/${encodeURIComponent(traceId)}/feedback`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ status }),
        });
        if (!res.ok) {
          const payload = (await res.json()) as { error?: string };
          throw new Error(payload.error ?? `HTTP ${res.status}`);
        }
        setStatusMessage(`Saved feedback "${status}" for ${traceId}`);
        setQueueIndex((prev) => Math.max(0, Math.min(prev, Math.max(0, reviewQueue.length - 2))));
        await refreshData(filter);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : "Failed to submit feedback");
      }
    },
    [filter, refreshData, reviewQueue.length],
  );

  useEffect(() => {
    if (tab !== "review") return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.target instanceof HTMLInputElement || ev.target instanceof HTMLTextAreaElement) return;
      if (!currentReviewItem) return;
      const key = ev.key.toLowerCase();
      if (key === "a") void submitFeedback(currentReviewItem.trace_id, "approved");
      else if (key === "o") void submitFeedback(currentReviewItem.trace_id, "overridden");
      else if (key === "s") skipCurrent();
      else if (key === "j") setQueueIndex((i) => Math.min(Math.max(0, reviewQueue.length - 1), i + 1));
      else if (key === "k") setQueueIndex((i) => Math.max(0, i - 1));
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [currentReviewItem, reviewQueue.length, skipCurrent, submitFeedback, tab]);

  async function handleLoadFile(ev: React.FormEvent) {
    ev.preventDefault();
    if (!tracePathInput.trim()) return;
    try {
      const res = await fetch("/api/traces/load", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: tracePathInput.trim() }),
      });
      const data = (await res.json()) as { error?: string; activeTraceFile?: string };
      if (!res.ok) throw new Error(data.error ?? "Failed to load JSONL");
      setStatusMessage(`Loaded ${data.activeTraceFile ?? tracePathInput}`);
      await refreshData(filter);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to load JSONL file");
    }
  }

  async function handleExportFineTune() {
    try {
      const res = await fetch("/api/traces/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(exportPath.trim() ? { outPath: exportPath.trim() } : {}),
          onlyReviewed: true,
        }),
      });
      const data = (await res.json()) as { exported: number; output?: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? "Export failed");
      setStatusMessage(
        data.output
          ? `Exported ${data.exported} reviewed SFT examples to ${data.output}`
          : `Prepared ${data.exported} reviewed SFT examples in JSON`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Export failed");
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <TucanaLogo />
          <div>
            <h1>Tucana Lab</h1>
            <span className="subtitle">System 1 Calibration · Active Learning · Local-First</span>
          </div>
        </div>

        <nav className="tabs" aria-label="Primary">
          <button
            type="button"
            className={tab === "traces" ? "tab active" : "tab"}
            onClick={() => setTab("traces")}
          >
            Traces ({summary?.total ?? 0})
          </button>
          <button
            type="button"
            className={tab === "calibration" ? "tab active" : "tab"}
            onClick={() => setTab("calibration")}
          >
            Calibration
          </button>
          <button
            type="button"
            className={tab === "review" ? "tab active" : "tab"}
            onClick={() => setTab("review")}
          >
            Active Learning ({summary?.unreviewed ?? 0})
          </button>
        </nav>
      </header>

      <form className="loader-bar" onSubmit={(ev) => void handleLoadFile(ev)}>
        <label htmlFor="trace-path" className="muted">
          JSONL Path
        </label>
        <input
          id="trace-path"
          type="text"
          value={tracePathInput}
          onChange={(e) => setTracePathInput(e.target.value)}
          placeholder="~/.tucana-code/traces/decision-trace.jsonl"
        />
        <button type="submit" className="btn primary">
          Load & Validate
        </button>
        <button type="button" className="btn" onClick={() => void refreshData(filter)}>
          {loading ? "Refreshing..." : "Refresh"}
        </button>
      </form>

      {errorMessage && <div className="banner error">{errorMessage}</div>}
      {statusMessage && <div className="banner ok">{statusMessage}</div>}

      <section className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">Total Traces</span>
          <strong>{summary?.total ?? 0}</strong>
          <span className="kpi-sub">Active: {activeFile || "—"}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Auto-Approved / Blocked / Esc</span>
          <strong>
            {summary?.autoApproved ?? 0} / {summary?.blocked ?? 0} / {summary?.escalated ?? 0}
          </strong>
          <span className="kpi-sub">Reviewed: {summary?.reviewed ?? 0}</span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">ECE (10 bins)</span>
          <strong>{calibration ? `${(calibration.ece * 100).toFixed(2)}%` : "—"}</strong>
          <span className="kpi-sub">
            Brier: {calibration ? calibration.brier_score.toFixed(4) : "—"}
          </span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">Eval Spend / Avg Latency</span>
          <strong>${(summary?.totalCostUsd ?? 0).toFixed(4)}</strong>
          <span className="kpi-sub">{summary?.avgLatencyMs ?? 0} ms avg</span>
        </div>
      </section>

      {tab === "traces" && (
        <section className="panel">
          <div className="panel-header">
            <h3>Decision Trace Stream (Uncertainty-First)</h3>
            <div className="filter-group">
              {(["all", "unreviewed", "escalated", "reviewed"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  className={filter === f ? "pill active" : "pill"}
                  onClick={() => setFilter(f)}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Command / Input</th>
                  <th>Model / Engine</th>
                  <th>Verdict</th>
                  <th>Conf</th>
                  <th>Latency</th>
                  <th>Feedback</th>
                </tr>
              </thead>
              <tbody>
                {traces.map((rec) => {
                  const conf = getConfidence(rec);
                  return (
                    <tr key={rec.trace_id}>
                      <td className="mono command-cell">{getCommandText(rec)}</td>
                      <td className="mono">
                        {rec.model} ({rec.model_mode ?? "local"})
                      </td>
                      <td>
                        <span className={rec.prediction.value ? "badge allow" : "badge block"}>
                          {String(rec.prediction.value)}
                        </span>
                      </td>
                      <td className="mono">{(conf * 100).toFixed(1)}%</td>
                      <td className="mono">{rec.latency_ms}ms</td>
                      <td>
                        {rec.human_feedback ? (
                          <span className="pill">{rec.human_feedback.status}</span>
                        ) : (
                          <span className="muted">unreviewed</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {traces.length === 0 && (
                  <tr>
                    <td colSpan={6} className="muted empty-cell">
                      No traces found. Run <code>tucana-code guard check ...</code> or load a JSONL file.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === "calibration" && calibration && <ReliabilityDiagram report={calibration} />}

      {tab === "review" && (
        <section className="panel">
          <div className="panel-header">
            <div>
              <h3>Active Learning Queue</h3>
              <p className="muted">
                Shortcuts: <kbd>A</kbd> Approve · <kbd>O</kbd> Override · <kbd>S</kbd> Skip ·{" "}
                <kbd>J</kbd>/<kbd>K</kbd> Next/Prev
              </p>
            </div>
            <div className="export-row">
              <input
                type="text"
                value={exportPath}
                onChange={(e) => setExportPath(e.target.value)}
                placeholder="Optional SFT .jsonl output path"
              />
              <button type="button" className="btn primary" onClick={() => void handleExportFineTune()}>
                Export SFT JSONL
              </button>
            </div>
          </div>

          {currentReviewItem ? (
            <div className="review-card">
              <div className="review-meta">
                <span className="pill">
                  Queue {Math.min(queueIndex + 1, reviewQueue.length)} / {reviewQueue.length}
                </span>
                <span className="mono muted">{currentReviewItem.trace_id}</span>
                <span className="mono">
                  {currentReviewItem.model} · conf {(getConfidence(currentReviewItem) * 100).toFixed(1)}%
                </span>
              </div>

              <pre className="command-box">{getCommandText(currentReviewItem)}</pre>

              <div className="review-actions">
                <button
                  type="button"
                  className="btn approve"
                  onClick={() => void submitFeedback(currentReviewItem.trace_id, "approved")}
                >
                  Approve prediction (A)
                </button>
                <button
                  type="button"
                  className="btn override"
                  onClick={() => void submitFeedback(currentReviewItem.trace_id, "overridden")}
                >
                  Override prediction (O)
                </button>
                <button type="button" className="btn" onClick={skipCurrent}>
                  Skip (S)
                </button>
              </div>
            </div>
          ) : (
            <p className="muted empty-cell">All traces in this file have been reviewed.</p>
          )}
        </section>
      )}
    </div>
  );
}
