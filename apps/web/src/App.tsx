import { useCallback, useEffect, useState } from "react";
import { ReliabilityDiagram } from "./components/ReliabilityDiagram.tsx";
import { TucanaLogo } from "./components/TucanaLogo.tsx";
import { COPY, LANG_STORAGE_KEY, resolveInitialLang, type Lang } from "./i18n.ts";
import type {
  CalibrationReport,
  DecisionTraceRecord,
  HumanFeedbackStatus,
  PolicyCalibration,
  TraceSummaryMetrics,
} from "./types.ts";

type ActiveTab = "traces" | "calibration" | "review";
type EngineKind = "system0" | "system1" | "fallback" | "kill-switch";
type VerdictKind = "allow" | "block" | "escalate" | "kill-switch";
type ThemeMode = "light" | "dark";

const THEME_STORAGE_KEY = "tucana-lab-theme";
const DEFAULT_POLICY_OUT_PATH = "~/.tucana-code/policy-calibration.json";

function resolveInitialTheme(): ThemeMode {
  if (typeof window !== "undefined") {
    try {
      const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
      if (stored === "light" || stored === "dark") {
        return stored;
      }
    } catch {
      // Ignore storage access errors
    }
  }
  return "light";
}

function abbreviateHomePath(rawPath: string): string {
  if (!rawPath) return "";
  return rawPath.replace(/^\/(?:Users|home)\/[^/]+\//u, "~/");
}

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

function classifyEngine(
  rec: DecisionTraceRecord,
  lang: Lang,
): { kind: EngineKind; label: string } {
  const t = COPY[lang];
  const tags = rec.metadata?.tags ?? [];
  const engineField = typeof rec.input_state.engine === "string" ? rec.input_state.engine : "";
  if (
    rec.schema_name === "budget_kill_switch_guard" ||
    rec.model === "system0-budget" ||
    engineField === "kill_switch" ||
    tags.includes("kill_switch")
  ) {
    return { kind: "kill-switch", label: t.engineKillSwitch };
  }
  if (
    engineField === "system0_fallback" ||
    tags.includes("system0_fallback") ||
    rec.model.includes("fallback")
  ) {
    return { kind: "fallback", label: t.engineFallback };
  }
  if (
    engineField === "system0" ||
    tags.includes("system0") ||
    rec.model === "system0-deterministic" ||
    rec.model.startsWith("system0")
  ) {
    return { kind: "system0", label: t.engineSystem0 };
  }
  return { kind: "system1", label: t.engineSystem1 };
}

function classifyVerdict(
  rec: DecisionTraceRecord,
  lang: Lang,
): { kind: VerdictKind; label: string } {
  const t = COPY[lang];
  const engine = classifyEngine(rec, lang);
  if (engine.kind === "kill-switch") {
    return { kind: "kill-switch", label: t.verdictKillSwitch };
  }
  const tags = rec.metadata?.tags ?? [];
  if (tags.includes("escalate")) return { kind: "escalate", label: t.verdictEscalate };
  if (tags.includes("block")) return { kind: "block", label: t.verdictBlock };
  if (tags.includes("allow")) return { kind: "allow", label: t.verdictAllow };

  const conf = getConfidence(rec);
  if (rec.prediction.value === true && conf >= 0.95) {
    return { kind: "allow", label: t.verdictAllow };
  }
  if (rec.prediction.value === false && conf >= 0.75) {
    return { kind: "block", label: t.verdictBlock };
  }
  return { kind: "escalate", label: t.verdictEscalate };
}

function formatUsd(cost: number): string {
  if (cost === 0) return "$0.0000";
  if (cost < 0.0001) return `$${cost.toFixed(6)}`;
  return `$${cost.toFixed(4)}`;
}

function deriveSiblingFeedbackPath(traceFile: string): string {
  if (!traceFile) return "feedback.jsonl";
  const slashIdx = Math.max(traceFile.lastIndexOf("/"), traceFile.lastIndexOf("\\"));
  if (slashIdx === -1) return "feedback.jsonl";
  return `${traceFile.slice(0, slashIdx + 1)}feedback.jsonl`;
}

export function App() {
  const [theme, setTheme] = useState<ThemeMode>(resolveInitialTheme);
  const [lang, setLang] = useState<Lang>(resolveInitialLang);
  const [tab, setTab] = useState<ActiveTab>("traces");
  const [tracePathInput, setTracePathInput] = useState("");
  const [activeFile, setActiveFile] = useState("");
  const [feedbackFile, setFeedbackFile] = useState("");
  const [traces, setTraces] = useState<DecisionTraceRecord[]>([]);
  const [allTraces, setAllTraces] = useState<DecisionTraceRecord[]>([]);
  const [summary, setSummary] = useState<TraceSummaryMetrics | null>(null);
  const [calibration, setCalibration] = useState<CalibrationReport | null>(null);
  const [filter, setFilter] = useState<"all" | "unreviewed" | "reviewed" | "escalated">("all");
  const [queueIndex, setQueueIndex] = useState(0);
  const [correctedLabel, setCorrectedLabel] = useState<boolean>(true);
  const [reviewNotes, setReviewNotes] = useState("");
  const [policyOutPath, setPolicyOutPath] = useState("");
  const [exportedPolicy, setExportedPolicy] = useState<PolicyCalibration | null>(null);
  const [policyPreview, setPolicyPreview] = useState<PolicyCalibration | null>(null);
  const [selectedRuleIds, setSelectedRuleIds] = useState<string[]>([]);
  const [modalOutPath, setModalOutPath] = useState(DEFAULT_POLICY_OUT_PATH);
  const [previewingPolicy, setPreviewingPolicy] = useState(false);
  const [confirmingPolicyExport, setConfirmingPolicyExport] = useState(false);
  const [exportPath, setExportPath] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const t = COPY[lang];

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const selectTheme = useCallback((next: ThemeMode) => {
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, next);
    } catch {
      // Ignore storage write errors
    }
  }, []);

  const selectLang = useCallback((next: Lang) => {
    setLang(next);
    document.documentElement.lang = next;
    try {
      window.localStorage.setItem(LANG_STORAGE_KEY, next);
    } catch {
      // Ignore storage write errors
    }
  }, []);

  const refreshData = useCallback(async (selectedFilter = filter) => {
    setLoading(true);
    try {
      const requests: [Promise<Response>, Promise<Response>, Promise<Response>?] = [
        fetch(`/api/traces?filter=${selectedFilter}&sort=uncertainty`),
        fetch("/api/calibration?bins=10"),
      ];
      if (selectedFilter !== "all") {
        requests.push(fetch("/api/traces?filter=all&sort=uncertainty"));
      }
      const [tracesRes, calRes, allTracesRes] = await Promise.all(requests);
      const tracesJson = (await tracesRes.json()) as {
        activeTraceFile: string;
        feedbackFile?: string;
        summary: TraceSummaryMetrics;
        traces: DecisionTraceRecord[];
      };
      const calJson = (await calRes.json()) as CalibrationReport;
      const allJson = allTracesRes
        ? ((await allTracesRes.json()) as { traces: DecisionTraceRecord[] })
        : tracesJson;

      setActiveFile(tracesJson.activeTraceFile);
      setFeedbackFile(
        tracesJson.feedbackFile ??
          calJson.feedbackFile ??
          deriveSiblingFeedbackPath(tracesJson.activeTraceFile),
      );
      setTracePathInput((prev) => prev || tracesJson.activeTraceFile);
      setSummary(tracesJson.summary);
      setTraces(tracesJson.traces);
      setAllTraces(allJson.traces);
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

  const reviewQueue = allTraces.filter((item) => item.human_feedback === null);
  const activeQueueIndex = reviewQueue.length > 0 ? Math.min(queueIndex, reviewQueue.length - 1) : 0;
  const currentReviewItem = reviewQueue[activeQueueIndex] ?? null;

  const avgConfidenceAll =
    allTraces.length > 0
      ? allTraces.reduce((acc, rec) => acc + getConfidence(rec), 0) / allTraces.length
      : null;

  useEffect(() => {
    if (!currentReviewItem) return;
    setCorrectedLabel(!Boolean(currentReviewItem.prediction.value));
    setReviewNotes("");
  }, [currentReviewItem?.trace_id]);

  const skipCurrent = useCallback(() => {
    if (reviewQueue.length === 0) return;
    setQueueIndex((i) => (i + 1) % reviewQueue.length);
  }, [reviewQueue.length]);

  const submitFeedback = useCallback(
    async (
      traceId: string,
      status: HumanFeedbackStatus,
      overrideLabelValue?: boolean,
    ) => {
      try {
        const body: Record<string, unknown> = { status };
        if (status === "overridden" || status === "corrected_label") {
          body.corrected_label = overrideLabelValue ?? correctedLabel;
        }
        if (reviewNotes.trim()) {
          body.notes = reviewNotes.trim();
        }
        const res = await fetch(`/api/traces/${encodeURIComponent(traceId)}/feedback`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const payload = (await res.json()) as {
          error?: string;
          summary?: TraceSummaryMetrics;
          calibration?: CalibrationReport;
        };
        if (!res.ok) {
          throw new Error(payload.error ?? `HTTP ${res.status}`);
        }
        if (payload.summary) setSummary(payload.summary);
        if (payload.calibration) setCalibration(payload.calibration);
        setStatusMessage(
          status === "approved"
            ? `Feedback "approved" appended to feedback.jsonl for ${traceId}`
            : `Feedback "${status}" (corrected_label=${String(body.corrected_label)}) appended to feedback.jsonl for ${traceId}`,
        );
        setReviewNotes("");
        setQueueIndex((prev) => Math.max(0, Math.min(prev, Math.max(0, reviewQueue.length - 2))));
        await refreshData(filter);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : "Failed to submit feedback");
      }
    },
    [correctedLabel, filter, refreshData, reviewNotes, reviewQueue.length],
  );

  useEffect(() => {
    if (policyPreview) {
      const onModalKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === "Escape" && !confirmingPolicyExport) {
          ev.preventDefault();
          setPolicyPreview(null);
        }
      };
      window.addEventListener("keydown", onModalKeyDown);
      return () => window.removeEventListener("keydown", onModalKeyDown);
    }
    if (tab !== "review") return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (
        ev.target instanceof HTMLInputElement ||
        ev.target instanceof HTMLTextAreaElement ||
        ev.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (!currentReviewItem) return;
      const key = ev.key.toLowerCase();
      if (key === "a") {
        ev.preventDefault();
        void submitFeedback(currentReviewItem.trace_id, "approved");
      } else if (key === "o") {
        ev.preventDefault();
        void submitFeedback(currentReviewItem.trace_id, "overridden", correctedLabel);
      } else if (key === "s") {
        ev.preventDefault();
        skipCurrent();
      } else if (key === "j") {
        ev.preventDefault();
        setQueueIndex((i) => Math.min(Math.max(0, reviewQueue.length - 1), i + 1));
      } else if (key === "k") {
        ev.preventDefault();
        setQueueIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    confirmingPolicyExport,
    correctedLabel,
    currentReviewItem,
    policyPreview,
    reviewQueue.length,
    skipCurrent,
    submitFeedback,
    tab,
  ]);

  async function handleLoadFile(ev: React.FormEvent) {
    ev.preventDefault();
    if (!tracePathInput.trim()) return;
    try {
      const res = await fetch("/api/traces/load", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ path: tracePathInput.trim() }),
      });
      const data = (await res.json()) as {
        error?: string;
        activeTraceFile?: string;
        feedbackFile?: string;
      };
      if (!res.ok) throw new Error(data.error ?? "Failed to load trace file");
      setErrorMessage(null);
      setStatusMessage(`Loaded ${data.activeTraceFile ?? tracePathInput}`);
      if (data.feedbackFile) setFeedbackFile(data.feedbackFile);
      await refreshData(filter);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to load JSONL/CSV file");
    }
  }

  async function handlePreviewPolicy() {
    setPreviewingPolicy(true);
    try {
      const res = await fetch("/api/export-policy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ preview: true }),
      });
      const raw = (await res.json()) as PolicyCalibration & {
        policy?: PolicyCalibration;
        error?: string;
      };
      if (!res.ok) throw new Error(raw.error ?? "Policy preview failed");
      const policy = raw.policy ?? raw;
      setPolicyPreview(policy);
      setSelectedRuleIds(
        policy.system0_rule_candidates.filter((cand) => cand.approved === true).map((cand) => cand.id),
      );
      setModalOutPath(policyOutPath.trim() || DEFAULT_POLICY_OUT_PATH);
      setErrorMessage(null);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Policy preview failed");
    } finally {
      setPreviewingPolicy(false);
    }
  }

  function toggleRuleSelection(ruleId: string) {
    setSelectedRuleIds((prev) =>
      prev.includes(ruleId) ? prev.filter((id) => id !== ruleId) : [...prev, ruleId],
    );
  }

  async function handleConfirmExportPolicy() {
    const targetOutPath = modalOutPath.trim() || DEFAULT_POLICY_OUT_PATH;
    setConfirmingPolicyExport(true);
    try {
      const res = await fetch("/api/export-policy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          outPath: targetOutPath,
          selectedRuleIds,
        }),
      });
      const raw = (await res.json()) as PolicyCalibration & {
        policy?: PolicyCalibration;
        error?: string;
      };
      if (!res.ok) throw new Error(raw.error ?? "Policy export failed");
      const policy = raw.policy ?? raw;
      const mergedPolicy: PolicyCalibration = {
        ...policy,
        ...(raw.output ? { output: raw.output } : {}),
      };
      setExportedPolicy(mergedPolicy);
      setPolicyOutPath(targetOutPath);
      setPolicyPreview(null);
      setErrorMessage(null);
      setStatusMessage(
        mergedPolicy.output
          ? `Exported policy-calibration.json (${mergedPolicy.system0_rule_candidates.length} candidates) to ${mergedPolicy.output}`
          : `Generated policy-calibration.json (${mergedPolicy.system0_rule_candidates.length} candidates)`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Policy export failed");
    } finally {
      setConfirmingPolicyExport(false);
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
      setErrorMessage(null);
      setStatusMessage(
        data.output
          ? `Exported ${data.exported} reviewed SFT examples to ${data.output}`
          : `Prepared ${data.exported} reviewed SFT examples in JSON`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Export failed");
    }
  }

  const uncertaintyPct = currentReviewItem
    ? Math.round((1 - Math.abs(getConfidence(currentReviewItem) - 0.5) * 2) * 100)
    : 0;

  const hasReviewedCalibration = Boolean(calibration && calibration.reviewed_count > 0);
  const totalTracesCount = summary?.total ?? 0;
  const avgConfText =
    totalTracesCount > 0 && avgConfidenceAll !== null
      ? `${(avgConfidenceAll * 100).toFixed(1)}%`
      : "—";

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <TucanaLogo />
          <div>
            <h1>Tucana Lab</h1>
            <span className="subtitle">{t.appSubtitle}</span>
          </div>
        </div>

        <div className="topbar-actions">
          <nav className="tabs" aria-label={t.navLabel}>
            <button
              type="button"
              className={tab === "traces" ? "tab active" : "tab"}
              onClick={() => setTab("traces")}
            >
              {t.tabTraces} (<span className="tabular">{totalTracesCount}</span>)
            </button>
            <button
              type="button"
              className={tab === "calibration" ? "tab active" : "tab"}
              onClick={() => setTab("calibration")}
            >
              {t.tabCalibration}
            </button>
            <button
              type="button"
              className={tab === "review" ? "tab active" : "tab"}
              onClick={() => setTab("review")}
            >
              {t.tabReview} (<span className="tabular">{summary?.unreviewed ?? 0}</span>)
            </button>
          </nav>

          <div className="segmented-control" role="group" aria-label={t.themeGroupLabel}>
            <button
              type="button"
              className={theme === "light" ? "segmented-option active" : "segmented-option"}
              aria-pressed={theme === "light"}
              title={t.themeLightTitle}
              onClick={() => selectTheme("light")}
            >
              {t.themeLight}
            </button>
            <button
              type="button"
              className={theme === "dark" ? "segmented-option active" : "segmented-option"}
              aria-pressed={theme === "dark"}
              title={t.themeSpaceTitle}
              onClick={() => selectTheme("dark")}
            >
              {t.themeSpace}
            </button>
          </div>

          <div className="segmented-control" role="group" aria-label={t.langGroupLabel}>
            <button
              type="button"
              className={lang === "en" ? "segmented-option active" : "segmented-option"}
              aria-pressed={lang === "en"}
              onClick={() => selectLang("en")}
            >
              EN
            </button>
            <button
              type="button"
              className={lang === "es" ? "segmented-option active" : "segmented-option"}
              aria-pressed={lang === "es"}
              onClick={() => selectLang("es")}
            >
              ES
            </button>
          </div>
        </div>
      </header>

      <form className="loader-bar" onSubmit={(ev) => void handleLoadFile(ev)}>
        <label htmlFor="trace-path" className="muted">
          {t.pathLabel}
        </label>
        <input
          id="trace-path"
          type="text"
          value={tracePathInput}
          onChange={(e) => setTracePathInput(e.target.value)}
          placeholder={t.pathPlaceholder}
        />
        <button type="submit" className="btn primary">
          {t.loadBtn}
        </button>
        <button type="button" className="btn" onClick={() => void refreshData(filter)}>
          {loading ? t.refreshingBtn : t.refreshBtn}
        </button>
        <span
          className="badge feedback"
          title={abbreviateHomePath(feedbackFile || deriveSiblingFeedbackPath(activeFile))}
        >
          feedback.jsonl: {summary?.reviewed ?? 0} {t.feedbackBadgeSuffix}
        </span>
      </form>

      {errorMessage && <div className="banner error">{errorMessage}</div>}
      {statusMessage && <div className="banner ok">{statusMessage}</div>}

      <section className="kpi-grid">
        <div className="kpi-card">
          <span className="kpi-label">{t.kpiTotalTraces}</span>
          <strong>{totalTracesCount}</strong>
          <span className="kpi-sub">
            {t.activePrefix} {activeFile ? abbreviateHomePath(activeFile) : "—"}
          </span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">{t.kpiVerdicts}</span>
          <strong>
            {summary?.autoApproved ?? 0} / {summary?.blocked ?? 0} / {summary?.escalated ?? 0}
          </strong>
          <span className="kpi-sub">
            {t.kpiReviewedPrefix} {summary?.reviewed ?? 0}
          </span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">{t.kpiCalibration}</span>
          <strong>
            {hasReviewedCalibration && calibration
              ? `${(calibration.ece * 100).toFixed(2)}%`
              : "—"}
          </strong>
          <span className="kpi-sub">
            {hasReviewedCalibration && calibration
              ? `Brier: ${calibration.brier_score.toFixed(4)} · Acc: ${(calibration.accuracy * 100).toFixed(1)}%`
              : t.zeroReviewedSub}
          </span>
        </div>
        <div className="kpi-card">
          <span className="kpi-label">{t.kpiSpendLatency}</span>
          <strong>{formatUsd(summary?.totalCostUsd ?? 0)}</strong>
          <span className="kpi-sub">
            {(summary?.avgLatencyMs ?? 0).toFixed(2)} {t.msAvgSuffix} · {t.avgConfLabel}{" "}
            {avgConfText}
          </span>
        </div>
      </section>

      {tab === "traces" && (
        <section className="panel">
          <div className="panel-header">
            <div>
              <h3>{t.streamTitle}</h3>
              <p className="muted">
                {t.streamDescBefore} <code>decision-trace.jsonl</code> {t.streamDescMiddle}{" "}
                <code>feedback.jsonl</code>
                {t.streamDescAfter}
              </p>
            </div>
            <div className="filter-group">
              {(["all", "unreviewed", "escalated", "reviewed"] as const).map((f) => (
                <button
                  key={f}
                  type="button"
                  className={filter === f ? "pill active" : "pill"}
                  onClick={() => setFilter(f)}
                >
                  {t.filterLabels[f]}
                </button>
              ))}
            </div>
          </div>

          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>{t.colCommand}</th>
                  <th>{t.colEngine}</th>
                  <th>{t.colVerdict}</th>
                  <th className="num-col">{t.colConf}</th>
                  <th className="num-col">{t.colLatency}</th>
                  <th className="num-col">{t.colCostUsd}</th>
                  <th>{t.colFeedback}</th>
                </tr>
              </thead>
              <tbody>
                {traces.map((rec) => {
                  const conf = getConfidence(rec);
                  const engine = classifyEngine(rec, lang);
                  const verdict = classifyVerdict(rec, lang);
                  const fb = rec.human_feedback;
                  return (
                    <tr key={rec.trace_id}>
                      <td className="mono command-cell" title={getCommandText(rec)}>
                        {getCommandText(rec)}
                      </td>
                      <td>
                        <div className="cell-stack">
                          <span className={`badge engine-${engine.kind}`}>{engine.label}</span>
                          <span className="mono muted small-meta">
                            {rec.model} · {rec.model_mode ?? "local"}
                          </span>
                        </div>
                      </td>
                      <td>
                        <span className={`badge ${verdict.kind}`}>{verdict.label}</span>
                      </td>
                      <td className="mono num-col">{(conf * 100).toFixed(1)}%</td>
                      <td className="mono num-col">{rec.latency_ms.toFixed(2)} ms</td>
                      <td className="mono num-col">{formatUsd(rec.cost_usd)}</td>
                      <td>
                        {fb ? (
                          <div className="cell-stack">
                            <span className={`badge fb-${fb.status}`}>{fb.status}</span>
                            {fb.corrected_label !== undefined && (
                              <span className="mono muted small-meta">
                                → {String(fb.corrected_label)}
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="muted">{t.unreviewedLabel}</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
                {traces.length === 0 && (
                  <tr>
                    <td colSpan={7} className="muted empty-cell">
                      {t.emptyTracesBefore} <code>tucana-code guard check -- ...</code>{" "}
                      {t.emptyTracesAfter}
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {tab === "calibration" && calibration && (
        <ReliabilityDiagram
          report={calibration}
          avgConfidenceAll={avgConfidenceAll}
          totalTraces={totalTracesCount}
          lang={lang}
        />
      )}

      {tab === "review" && (
        <div className="stack-lg">
          <section className="panel">
            <div className="panel-header">
              <div>
                <h3>{t.reviewTitle}</h3>
                <p className="muted">
                  {t.shortcutsPrefix} <kbd>A</kbd> {t.shortcutApprove} · <kbd>O</kbd>{" "}
                  {t.shortcutOverrideBefore} <code>corrected_label</code>
                  {t.shortcutOverrideAfter} · <kbd>S</kbd> {t.shortcutSkip} · <kbd>J</kbd>/
                  <kbd>K</kbd> {t.shortcutNextPrev}
                </p>
              </div>
              <span className="badge feedback">
                {reviewQueue.length} {t.pendingSuffix} · {summary?.reviewed ?? 0}{" "}
                {t.inFeedbackSuffix}
              </span>
            </div>

            {currentReviewItem ? (
              <>
                <div className="review-card">
                  <div className="review-meta">
                    <span className="pill mono">
                      {t.queuePrefix} {activeQueueIndex + 1} / {reviewQueue.length}
                    </span>
                    <span className={`badge engine-${classifyEngine(currentReviewItem, lang).kind}`}>
                      {classifyEngine(currentReviewItem, lang).label}
                    </span>
                    <span className={`badge ${classifyVerdict(currentReviewItem, lang).kind}`}>
                      {classifyVerdict(currentReviewItem, lang).label}
                    </span>
                    <span className="mono muted small-meta">{currentReviewItem.trace_id}</span>
                  </div>

                  <pre className="command-box command-box-hero">
                    {getCommandText(currentReviewItem)}
                  </pre>

                  <div className="review-submeta mono">
                    <span>
                      {t.confLabel} {(getConfidence(currentReviewItem) * 100).toFixed(1)}% ·{" "}
                      {t.uncertaintyLabel} {uncertaintyPct}%
                    </span>
                    <span>
                      {currentReviewItem.latency_ms.toFixed(2)} ms ·{" "}
                      {formatUsd(currentReviewItem.cost_usd)}
                    </span>
                  </div>

                  <div className="override-controls">
                    <div className="override-label-group">
                      <span className="muted">
                        {t.overrideTargetBefore} (<code>corrected_label</code>):
                      </span>
                      <button
                        type="button"
                        className={correctedLabel ? "pill active" : "pill"}
                        onClick={() => setCorrectedLabel(true)}
                      >
                        {t.safeAllowBtn}
                      </button>
                      <button
                        type="button"
                        className={!correctedLabel ? "pill active" : "pill"}
                        onClick={() => setCorrectedLabel(false)}
                      >
                        {t.unsafeBlockBtn}
                      </button>
                    </div>
                    <input
                      type="text"
                      value={reviewNotes}
                      onChange={(e) => setReviewNotes(e.target.value)}
                      placeholder={t.reviewNotesPlaceholder}
                    />
                  </div>

                  <div className="review-actions">
                    <button
                      type="button"
                      className="btn approve"
                      onClick={() => void submitFeedback(currentReviewItem.trace_id, "approved")}
                    >
                      {t.approveActionBtn}
                    </button>
                    <button
                      type="button"
                      className="btn override"
                      onClick={() =>
                        void submitFeedback(
                          currentReviewItem.trace_id,
                          "overridden",
                          correctedLabel,
                        )
                      }
                    >
                      {t.overridePrefix} {correctedLabel ? t.allowTrueShort : t.blockFalseShort} (O)
                    </button>
                    <button type="button" className="btn" onClick={skipCurrent}>
                      {t.skipBtn}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setQueueIndex((i) => Math.max(0, i - 1))}
                      disabled={activeQueueIndex === 0}
                    >
                      {t.prevBtn}
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() =>
                        setQueueIndex((i) => Math.min(Math.max(0, reviewQueue.length - 1), i + 1))
                      }
                      disabled={activeQueueIndex >= reviewQueue.length - 1}
                    >
                      {t.nextBtn}
                    </button>
                  </div>
                </div>

                {reviewQueue.length > 1 && (
                  <div className="queue-preview" aria-label={t.pendingQueueAria}>
                    {reviewQueue.slice(0, 8).map((item, idx) => {
                      const itemVerdict = classifyVerdict(item, lang);
                      const itemConf = getConfidence(item);
                      const itemUncertainty = Math.round(
                        (1 - Math.abs(itemConf - 0.5) * 2) * 100,
                      );
                      const isActive = idx === activeQueueIndex;
                      return (
                        <button
                          key={item.trace_id}
                          type="button"
                          className={
                            isActive ? "queue-preview-row active" : "queue-preview-row"
                          }
                          aria-current={isActive ? "true" : undefined}
                          onClick={() => setQueueIndex(idx)}
                        >
                          <span className="mono muted">#{idx + 1}</span>
                          <span className="mono queue-preview-cmd">{getCommandText(item)}</span>
                          <span className={`badge ${itemVerdict.kind}`}>{itemVerdict.label}</span>
                          <span className="mono muted small-meta">
                            {(itemConf * 100).toFixed(1)}% · {t.uncShort} {itemUncertainty}%
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </>
            ) : (
              <p className="muted empty-cell">{t.allReviewedEmpty}</p>
            )}
          </section>

          <section className="panel policy-export-panel">
            <div className="panel-header">
              <div>
                <h3>{t.exportPanelTitle}</h3>
                <p className="muted">
                  {t.exportPanelDescBefore} <code>policy-calibration.json</code>{" "}
                  {t.exportPanelDescMiddle}
                  {t.exportPanelDescAfter ? ` ${t.exportPanelDescAfter}` : ""}
                </p>
              </div>
            </div>

            <div className="export-grid">
              <div className="export-card">
                <label htmlFor="policy-out-path" className="kpi-label">
                  {t.policyOutLabelBefore} (<code>policy-calibration.json</code>)
                </label>
                <div className="export-row">
                  <input
                    id="policy-out-path"
                    type="text"
                    value={policyOutPath}
                    onChange={(e) => setPolicyOutPath(e.target.value)}
                    placeholder={DEFAULT_POLICY_OUT_PATH}
                  />
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => void handlePreviewPolicy()}
                    disabled={previewingPolicy}
                  >
                    {previewingPolicy ? t.preparingPreviewBtn : t.exportPolicyBtn}
                  </button>
                </div>
              </div>

              <div className="export-card">
                <label htmlFor="sft-out-path" className="kpi-label">
                  {t.sftOutLabelBefore} (<code>.jsonl</code>)
                </label>
                <div className="export-row">
                  <input
                    id="sft-out-path"
                    type="text"
                    value={exportPath}
                    onChange={(e) => setExportPath(e.target.value)}
                    placeholder={t.sftOutPlaceholder}
                  />
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void handleExportFineTune()}
                  >
                    {t.exportSftBtn}
                  </button>
                </div>
              </div>
            </div>

            {exportedPolicy && (
              <div className="policy-summary">
                <div className="policy-summary-header">
                  <div>
                    <strong>
                      {t.exportedPolicyTitlePrefix} v{exportedPolicy.schema_version}
                    </strong>
                    <div className="muted small-meta">
                      {exportedPolicy.output
                        ? `${t.savedToPrefix} ${exportedPolicy.output} · `
                        : ""}
                      {t.reviewedMetaLabel} {exportedPolicy.metrics.reviewed_count} · ECE:{" "}
                      {(exportedPolicy.metrics.ece * 100).toFixed(2)}% · Brier:{" "}
                      {exportedPolicy.metrics.brier_score.toFixed(4)}
                    </div>
                  </div>
                  <div className="badge-group">
                    <span className="pill mono">
                      auto_allow_min:{" "}
                      <strong>{exportedPolicy.recommended_noul_thresholds.auto_allow_min}</strong>
                    </span>
                    <span className="pill mono">
                      auto_block_max:{" "}
                      <strong>{exportedPolicy.recommended_noul_thresholds.auto_block_max}</strong>
                    </span>
                  </div>
                </div>

                {exportedPolicy.output && (
                  <p className="mono small-meta muted">
                    {t.writtenToLabel} <strong>{exportedPolicy.output}</strong>
                  </p>
                )}

                {exportedPolicy.system0_rule_candidates.length > 0 ? (
                  <div className="table-wrap">
                    <table className="data-table compact">
                      <thead>
                        <tr>
                          <th>{t.colRuleId}</th>
                          <th>{t.colMatch}</th>
                          <th>{t.colCommand}</th>
                          <th>{t.colAction}</th>
                          <th>{t.colApproved}</th>
                          <th className="num-col">{t.colSupport}</th>
                          <th>{t.colReason}</th>
                        </tr>
                      </thead>
                      <tbody>
                        {exportedPolicy.system0_rule_candidates.map((cand) => (
                          <tr key={cand.id}>
                            <td className="mono">{cand.id}</td>
                            <td className="mono">{cand.match_type}</td>
                            <td className="mono command-cell">{cand.command}</td>
                            <td>
                              <span className={`badge ${cand.action}`}>{cand.action}</span>
                            </td>
                            <td>
                              <span className={cand.approved ? "badge allow" : "badge escalate"}>
                                {cand.approved ? t.statusApproved : t.statusCandidate}
                              </span>
                            </td>
                            <td className="mono num-col">{cand.support_count}</td>
                            <td className="muted">{cand.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <p className="muted empty-state">
                    {t.noRuleCandidatesBefore} <code>system0_rule_candidates</code>{" "}
                    {t.noRuleCandidatesAfter}
                  </p>
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {policyPreview && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="policy-confirm-title"
        >
          <div className="modal-panel">
            <div className="modal-header">
              <div>
                <h3 id="policy-confirm-title">{t.modalTitle}</h3>
                <p className="muted">
                  {t.modalDescBefore} <code>Noul</code> {t.modalDescAfter}
                </p>
              </div>
              <button
                type="button"
                className="btn"
                onClick={() => setPolicyPreview(null)}
                disabled={confirmingPolicyExport}
              >
                {t.closeBtn}
              </button>
            </div>

            <div className="threshold-grid">
              <div className="threshold-card">
                <span className="kpi-label">recommended_noul_thresholds.auto_allow_min</span>
                <strong>{policyPreview.recommended_noul_thresholds.auto_allow_min}</strong>
              </div>
              <div className="threshold-card">
                <span className="kpi-label">recommended_noul_thresholds.auto_block_max</span>
                <strong>{policyPreview.recommended_noul_thresholds.auto_block_max}</strong>
              </div>
            </div>

            <div className="modal-field">
              <label htmlFor="modal-policy-out-path" className="kpi-label">
                {t.destinationPathLabel}
              </label>
              <input
                id="modal-policy-out-path"
                type="text"
                value={modalOutPath}
                onChange={(e) => setModalOutPath(e.target.value)}
                placeholder={DEFAULT_POLICY_OUT_PATH}
              />
            </div>

            <div className="panel-header">
              <div>
                <strong>
                  {t.ruleCandidatesTitleBefore} (<code>match_type: "exact"</code>)
                </strong>
                <div className="muted small-meta tabular">
                  {selectedRuleIds.length} / {policyPreview.system0_rule_candidates.length}{" "}
                  {t.selectedSuffix}
                </div>
              </div>
              {policyPreview.system0_rule_candidates.length > 0 && (
                <div className="badge-group">
                  <button
                    type="button"
                    className="pill"
                    onClick={() =>
                      setSelectedRuleIds(policyPreview.system0_rule_candidates.map((c) => c.id))
                    }
                  >
                    {t.selectAllBtn}
                  </button>
                  <button
                    type="button"
                    className="pill"
                    onClick={() =>
                      setSelectedRuleIds(
                        policyPreview.system0_rule_candidates
                          .filter((c) => c.approved === true)
                          .map((c) => c.id),
                      )
                    }
                  >
                    {t.approvedOnlyBtn}
                  </button>
                  <button type="button" className="pill" onClick={() => setSelectedRuleIds([])}>
                    {t.clearBtn}
                  </button>
                </div>
              )}
            </div>

            {policyPreview.system0_rule_candidates.length > 0 ? (
              <div className="table-wrap">
                <table className="data-table compact">
                  <thead>
                    <tr>
                      <th className="checkbox-cell">{t.colUse}</th>
                      <th>{t.colRuleId}</th>
                      <th>{t.colMatch}</th>
                      <th>{t.colCommand}</th>
                      <th>{t.colAction}</th>
                      <th>{t.colStatus}</th>
                      <th className="num-col">{t.colSupport}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {policyPreview.system0_rule_candidates.map((cand) => {
                      const checked = selectedRuleIds.includes(cand.id);
                      return (
                        <tr
                          key={cand.id}
                          className="candidate-row-clickable"
                          onClick={() => toggleRuleSelection(cand.id)}
                        >
                          <td
                            className="checkbox-cell"
                            onClick={(ev) => ev.stopPropagation()}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleRuleSelection(cand.id)}
                              aria-label={`Include rule ${cand.id} for ${cand.command}`}
                            />
                          </td>
                          <td className="mono">{cand.id}</td>
                          <td className="mono">{cand.match_type}</td>
                          <td className="mono command-cell" title={cand.command}>
                            {cand.command}
                          </td>
                          <td>
                            <span className={`badge ${cand.action}`}>{cand.action}</span>
                          </td>
                          <td>
                            <span className={cand.approved ? "badge allow" : "badge escalate"}>
                              {cand.approved ? t.statusApproved : t.statusCandidate}
                            </span>
                          </td>
                          <td className="mono num-col">{cand.support_count}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="muted empty-state">
                {t.noModalCandidatesBefore} <code>system0_rule_candidates</code>{" "}
                {t.noModalCandidatesMiddle} <code>recommended_noul_thresholds</code>
                {t.noModalCandidatesAfter}
              </p>
            )}

            <div className="modal-footer">
              <span className="muted small-meta tabular">
                {t.reviewedMetaLabel} {policyPreview.metrics.reviewed_count} · ECE:{" "}
                {(policyPreview.metrics.ece * 100).toFixed(2)}% · Brier:{" "}
                {policyPreview.metrics.brier_score.toFixed(4)}
              </span>
              <div className="badge-group">
                <button
                  type="button"
                  className="btn"
                  onClick={() => setPolicyPreview(null)}
                  disabled={confirmingPolicyExport}
                >
                  {t.cancelBtn}
                </button>
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => void handleConfirmExportPolicy()}
                  disabled={confirmingPolicyExport}
                >
                  {confirmingPolicyExport ? t.writingPolicyBtn : t.confirmWritePolicyBtn}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
