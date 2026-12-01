import * as NodeFS from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  parseDecisionTraceLine,
  serializeDecisionTrace,
  type DecisionTraceRecord,
  type HumanFeedback,
} from "@tucana/jev-core";

export type TraceFilter = "all" | "unreviewed" | "reviewed" | "escalated";
export type TraceSort = "uncertainty" | "newest";

export interface TraceSummaryMetrics {
  readonly total: number;
  readonly reviewed: number;
  readonly unreviewed: number;
  readonly approved: number;
  readonly overridden: number;
  readonly escalated: number;
  readonly autoApproved: number;
  readonly blocked: number;
  readonly totalCostUsd: number;
  readonly avgLatencyMs: number;
}

export function resolveDefaultTraceFilePath(): string {
  return (
    process.env.TUCANA_TRACE_FILE ||
    NodePath.join(NodeOS.homedir(), ".tucana-code", "traces", "decision-trace.jsonl")
  );
}

export function extractConfidence(record: DecisionTraceRecord): number {
  if (typeof record.prediction.confidence === "number") {
    return record.prediction.confidence;
  }
  const probs = record.prediction.probabilities;
  if (typeof probs === "number") {
    return probs;
  }
  if (probs && typeof probs === "object") {
    const vals = Object.values(probs).filter((v): v is number => typeof v === "number");
    if (vals.length > 0) {
      return Math.max(...vals);
    }
  }
  return 0.5;
}

export function uncertaintyScore(record: DecisionTraceRecord): number {
  const conf = extractConfidence(record);
  // Lower value = closer to 0.5 boundary / lower confidence = higher active-learning priority
  return Math.abs(conf - 0.5);
}

export async function readTraceFile(filePath: string): Promise<DecisionTraceRecord[]> {
  try {
    const raw = await NodeFS.readFile(filePath, "utf8");
    const lines = raw
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    return lines.map((line) => parseDecisionTraceLine(line));
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

export async function writeTraceFileAtomic(
  filePath: string,
  records: ReadonlyArray<DecisionTraceRecord>,
): Promise<void> {
  await NodeFS.mkdir(NodePath.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  const body = records.map((rec) => serializeDecisionTrace(rec)).join("\n") + (records.length > 0 ? "\n" : "");
  await NodeFS.writeFile(tmpPath, body, "utf8");
  await NodeFS.rename(tmpPath, filePath);
}

export function summarizeTraces(records: ReadonlyArray<DecisionTraceRecord>): TraceSummaryMetrics {
  let reviewed = 0;
  let approved = 0;
  let overridden = 0;
  let escalated = 0;
  let autoApproved = 0;
  let blocked = 0;
  let totalCostUsd = 0;
  let totalLatency = 0;

  for (const rec of records) {
    totalCostUsd += rec.cost_usd;
    totalLatency += rec.latency_ms;
    const fb = rec.human_feedback;
    if (fb !== null) {
      reviewed += 1;
      if (fb.status === "approved") approved += 1;
      else overridden += 1;
    }
    const tags = rec.metadata?.tags ?? [];
    if (tags.includes("escalate")) {
      escalated += 1;
    } else if (tags.includes("block") || rec.schema_name === "budget_kill_switch_guard") {
      blocked += 1;
    } else if (tags.includes("allow")) {
      autoApproved += 1;
    } else {
      const conf = extractConfidence(rec);
      if (rec.prediction.value === true && conf >= 0.95) autoApproved += 1;
      else if (rec.prediction.value === false && conf >= 0.75) blocked += 1;
      else escalated += 1;
    }
  }

  return {
    total: records.length,
    reviewed,
    unreviewed: records.length - reviewed,
    approved,
    overridden,
    escalated,
    autoApproved,
    blocked,
    totalCostUsd: Number(totalCostUsd.toFixed(6)),
    avgLatencyMs: records.length > 0 ? Number((totalLatency / records.length).toFixed(2)) : 0,
  };
}

export function filterAndSortTraces(
  records: ReadonlyArray<DecisionTraceRecord>,
  filter: TraceFilter,
  sort: TraceSort,
): DecisionTraceRecord[] {
  const filtered = records.filter((rec) => {
    const isReviewed = rec.human_feedback !== null;
    if (filter === "reviewed") return isReviewed;
    if (filter === "unreviewed") return !isReviewed;
    if (filter === "escalated") {
      const tags = rec.metadata?.tags ?? [];
      return tags.includes("escalate") || extractConfidence(rec) < 0.95;
    }
    return true;
  });

  if (sort === "uncertainty") {
    return [...filtered].sort((a, b) => uncertaintyScore(a) - uncertaintyScore(b));
  }
  return [...filtered].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

export async function applyTraceFeedback(input: {
  readonly filePath: string;
  readonly traceId: string;
  readonly status: HumanFeedback["status"];
  readonly correctedLabel?: unknown;
  readonly notes?: string;
}): Promise<DecisionTraceRecord | null> {
  const records = await readTraceFile(input.filePath);
  const idx = records.findIndex((r) => r.trace_id === input.traceId);
  if (idx === -1) return null;

  const current = records[idx]!;
  const feedback: HumanFeedback = {
    status: input.status,
    ...(input.correctedLabel !== undefined ? { corrected_label: input.correctedLabel } : {}),
    ...(input.notes ? { notes: input.notes } : {}),
    reviewed_at: new Date().toISOString(),
  };
  const updated: DecisionTraceRecord = {
    ...current,
    human_feedback: feedback,
  };
  const nextRecords = [...records];
  nextRecords[idx] = updated;
  await writeTraceFileAtomic(input.filePath, nextRecords);
  return updated;
}
