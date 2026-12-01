import * as NodeFS from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  DECISION_TRACE_SCHEMA_VERSION,
  FEEDBACK_SCHEMA_VERSION,
  parseDecisionTraceLine,
  type DecisionTraceRecord,
  type FeedbackRecord,
  type HumanFeedback,
  type JevMode,
  type JevPrimitive,
  type TraceSource,
} from "@tucana/jev-core";
import { appendFeedbackJsonl, parseFeedbackLine } from "@tucana/jev-core/jsonl";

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

const VALID_FEEDBACK_STATUSES: ReadonlySet<HumanFeedback["status"]> = new Set([
  "approved",
  "overridden",
  "corrected_label",
]);

const CSV_RESERVED_COLUMNS = new Set([
  "schema_version",
  "trace_id",
  "timestamp",
  "source",
  "model",
  "model_mode",
  "latency_ms",
  "cost_usd",
  "primitive",
  "schema_name",
  "input_state",
  "prediction",
  "prediction_value",
  "value",
  "label",
  "confidence",
  "probability",
  "probabilities",
  "human_feedback",
  "status",
  "feedback_status",
  "corrected_label",
  "notes",
  "reviewed_at",
  "metadata",
  "tags",
]);

export function resolveDefaultTraceFilePath(): string {
  return (
    process.env.TUCANA_TRACE_FILE ||
    NodePath.join(NodeOS.homedir(), ".tucana-code", "traces", "decision-trace.jsonl")
  );
}

export function resolveFeedbackFilePath(traceFilePath: string): string {
  return NodePath.join(NodePath.dirname(traceFilePath), "feedback.jsonl");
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

function parseCsvMatrix(raw: string): string[][] {
  const normalized = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else if (ch === "\r") {
      if (normalized[i + 1] === "\n") {
        i += 1;
      }
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((cell) => cell.trim().length > 0));
}

function tryParseJson(raw: string | undefined): unknown {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return undefined;
  }
}

function parseScalarValue(raw: string | undefined): unknown {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (lower === "true") return true;
  if (lower === "false") return false;
  if (lower === "null") return null;
  if (trimmed !== "" && !Number.isNaN(Number(trimmed))) {
    return Number(trimmed);
  }
  return trimmed;
}

function parseCsvTraces(raw: string): DecisionTraceRecord[] {
  const matrix = parseCsvMatrix(raw);
  if (matrix.length < 2) return [];

  const headers = matrix[0]!.map((h) => h.trim());
  const records: DecisionTraceRecord[] = [];

  for (let rowIdx = 1; rowIdx < matrix.length; rowIdx += 1) {
    const cells = matrix[rowIdx]!;
    const row: Record<string, string> = {};
    for (let colIdx = 0; colIdx < headers.length; colIdx += 1) {
      const header = headers[colIdx];
      if (header) {
        row[header] = cells[colIdx] ?? "";
      }
    }

    const parsedInput = tryParseJson(row.input_state);
    let inputState: Record<string, unknown>;
    if (parsedInput && typeof parsedInput === "object" && !Array.isArray(parsedInput)) {
      inputState = parsedInput as Record<string, unknown>;
    } else {
      inputState = {};
      for (const [key, value] of Object.entries(row)) {
        if (!CSV_RESERVED_COLUMNS.has(key) && value !== "") {
          inputState[key] = value;
        }
      }
    }

    const primitive = ((row.primitive || "noul").trim() || "noul") as JevPrimitive;
    const parsedPred = tryParseJson(row.prediction);
    let prediction: DecisionTraceRecord["prediction"];
    if (
      parsedPred &&
      typeof parsedPred === "object" &&
      !Array.isArray(parsedPred) &&
      "value" in parsedPred &&
      "probabilities" in parsedPred
    ) {
      prediction = parsedPred as DecisionTraceRecord["prediction"];
    } else {
      const rawVal = row.prediction_value || row.value || row.label;
      const val = rawVal !== undefined && rawVal !== "" ? parseScalarValue(rawVal) : primitive !== "noul";
      const rawConf = row.confidence || row.probability;
      const parsedConf = rawConf !== undefined && rawConf !== "" ? Number(rawConf) : 0.5;
      const conf = Number.isFinite(parsedConf) ? Math.min(1, Math.max(0, parsedConf)) : 0.5;
      const parsedProbs = tryParseJson(row.probabilities);
      const probabilities =
        typeof parsedProbs === "number" ||
        (parsedProbs && typeof parsedProbs === "object" && !Array.isArray(parsedProbs))
          ? (parsedProbs as Record<string, number> | number)
          : typeof val === "boolean"
            ? { safe: Number(conf.toFixed(6)), unsafe: Number((1 - conf).toFixed(6)) }
            : Number(conf.toFixed(6));
      prediction = {
        value: val,
        probabilities,
        confidence: Number(conf.toFixed(6)),
      };
    }

    const parsedFb = tryParseJson(row.human_feedback);
    let humanFeedback: HumanFeedback | null = null;
    if (parsedFb && typeof parsedFb === "object" && !Array.isArray(parsedFb)) {
      humanFeedback = parsedFb as HumanFeedback;
    } else {
      const fbStatus = (row.feedback_status || row.status || "").trim() as HumanFeedback["status"];
      if (VALID_FEEDBACK_STATUSES.has(fbStatus)) {
        humanFeedback = {
          status: fbStatus,
          ...(row.corrected_label !== undefined && row.corrected_label !== ""
            ? { corrected_label: parseScalarValue(row.corrected_label) }
            : {}),
          ...(row.notes ? { notes: row.notes } : {}),
          ...(row.reviewed_at ? { reviewed_at: row.reviewed_at } : {}),
        };
      }
    }

    const latencyRaw = row.latency_ms ? Number(row.latency_ms) : 0;
    const costRaw = row.cost_usd ? Number(row.cost_usd) : 0;
    const parsedMeta = tryParseJson(row.metadata);
    const metadata =
      parsedMeta && typeof parsedMeta === "object" && !Array.isArray(parsedMeta)
        ? (parsedMeta as DecisionTraceRecord["metadata"])
        : row.tags
          ? {
              tags: row.tags
                .split(",")
                .map((t) => t.trim())
                .filter((t) => t.length > 0),
            }
          : undefined;

    const modelMode = (row.model_mode || "").trim() as JevMode | "";

    records.push({
      schema_version: ((row.schema_version || DECISION_TRACE_SCHEMA_VERSION).trim() ||
        DECISION_TRACE_SCHEMA_VERSION) as typeof DECISION_TRACE_SCHEMA_VERSION,
      trace_id: (row.trace_id || `csv-row-${rowIdx}`).trim() || `csv-row-${rowIdx}`,
      timestamp: (row.timestamp || new Date().toISOString()).trim() || new Date().toISOString(),
      source: ((row.source || "tucana-lab").trim() || "tucana-lab") as TraceSource,
      model: (row.model || "external-csv").trim() || "external-csv",
      ...(modelMode ? { model_mode: modelMode } : {}),
      latency_ms: Number.isFinite(latencyRaw) && latencyRaw >= 0 ? latencyRaw : 0,
      cost_usd: Number.isFinite(costRaw) && costRaw >= 0 ? costRaw : 0,
      primitive,
      schema_name: (row.schema_name || "bash_command_safety").trim() || "bash_command_safety",
      input_state: inputState,
      prediction,
      human_feedback: humanFeedback,
      ...(metadata ? { metadata } : {}),
    });
  }

  return records;
}

async function readRawTraceFile(filePath: string): Promise<DecisionTraceRecord[]> {
  try {
    const raw = await NodeFS.readFile(filePath, { encoding: "utf8", flag: "r" });
    if (NodePath.extname(filePath).toLowerCase() === ".csv") {
      return parseCsvTraces(raw);
    }
    const lines = raw
      .split(/\r?\n/u)
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
    const records: DecisionTraceRecord[] = [];
    for (const line of lines) {
      try {
        const parsed = parseDecisionTraceLine(line) as unknown;
        if (
          parsed &&
          typeof parsed === "object" &&
          !Array.isArray(parsed) &&
          typeof (parsed as { trace_id?: unknown }).trace_id === "string" &&
          (parsed as { trace_id: string }).trace_id.length > 0 &&
          (parsed as { prediction?: unknown }).prediction !== null &&
          typeof (parsed as { prediction?: unknown }).prediction === "object"
        ) {
          records.push(parsed as DecisionTraceRecord);
        }
      } catch {
        // Tolerate malformed/corrupted JSON lines when reading traces
      }
    }
    return records;
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return [];
    }
    throw error;
  }
}

export async function readFeedbackMap(
  feedbackFilePath: string,
): Promise<ReadonlyMap<string, HumanFeedback>> {
  const latest = new Map<string, { epoch: number; lineIdx: number; feedback: HumanFeedback }>();
  let raw = "";
  try {
    raw = await NodeFS.readFile(feedbackFilePath, { encoding: "utf8", flag: "r" });
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return new Map();
    }
    throw error;
  }

  const lines = raw
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  for (let idx = 0; idx < lines.length; idx += 1) {
    let entry: FeedbackRecord;
    try {
      entry = parseFeedbackLine(lines[idx]!);
    } catch {
      // Tolerate malformed/corrupted lines in append-only feedback.jsonl
      continue;
    }
    if (!entry.trace_id || !VALID_FEEDBACK_STATUSES.has(entry.status)) {
      continue;
    }
    const parsedEpoch = Date.parse(entry.reviewed_at);
    const epoch = Number.isFinite(parsedEpoch) ? parsedEpoch : 0;
    const prev = latest.get(entry.trace_id);
    if (prev && (epoch < prev.epoch || (epoch === prev.epoch && idx < prev.lineIdx))) {
      continue;
    }
    const feedback: HumanFeedback = {
      status: entry.status,
      ...(entry.corrected_label !== undefined ? { corrected_label: entry.corrected_label } : {}),
      ...(entry.notes ? { notes: entry.notes } : {}),
      ...(entry.reviewed_at ? { reviewed_at: entry.reviewed_at } : {}),
    };
    latest.set(entry.trace_id, { epoch, lineIdx: idx, feedback });
  }

  const resolved = new Map<string, HumanFeedback>();
  for (const [traceId, value] of latest.entries()) {
    resolved.set(traceId, value.feedback);
  }
  return resolved;
}

export async function readTraceFileWithFeedback(
  filePath: string,
  feedbackFilePath = resolveFeedbackFilePath(filePath),
): Promise<DecisionTraceRecord[]> {
  const [records, feedbackMap] = await Promise.all([
    readRawTraceFile(filePath),
    readFeedbackMap(feedbackFilePath),
  ]);
  if (feedbackMap.size === 0) {
    return records;
  }
  return records.map((record) => {
    const feedback = feedbackMap.get(record.trace_id);
    if (!feedback) {
      return record;
    }
    return {
      ...record,
      human_feedback: feedback,
    };
  });
}

export async function readTraceFile(filePath: string): Promise<DecisionTraceRecord[]> {
  return readTraceFileWithFeedback(filePath);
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
    totalCostUsd += typeof rec.cost_usd === "number" && Number.isFinite(rec.cost_usd) ? rec.cost_usd : 0;
    totalLatency +=
      typeof rec.latency_ms === "number" && Number.isFinite(rec.latency_ms) ? rec.latency_ms : 0;
    const fb = rec.human_feedback ?? null;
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
    const isReviewed = rec.human_feedback != null;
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
  return [...filtered].sort((a, b) => (b.timestamp ?? "").localeCompare(a.timestamp ?? ""));
}

export async function applyTraceFeedback(input: {
  readonly filePath: string;
  readonly traceId: string;
  readonly status: HumanFeedback["status"];
  readonly correctedLabel?: unknown;
  readonly notes?: string;
}): Promise<DecisionTraceRecord | null> {
  const records = await readTraceFile(input.filePath);
  const current = records.find((r) => r.trace_id === input.traceId);
  if (!current) return null;

  const reviewedAt = new Date().toISOString();
  const feedbackRecord: FeedbackRecord = {
    schema_version: FEEDBACK_SCHEMA_VERSION,
    trace_id: input.traceId,
    status: input.status,
    ...(input.correctedLabel !== undefined ? { corrected_label: input.correctedLabel } : {}),
    ...(input.notes ? { notes: input.notes } : {}),
    reviewed_at: reviewedAt,
  };
  await appendFeedbackJsonl(resolveFeedbackFilePath(input.filePath), feedbackRecord);

  const feedback: HumanFeedback = {
    status: input.status,
    ...(input.correctedLabel !== undefined ? { corrected_label: input.correctedLabel } : {}),
    ...(input.notes ? { notes: input.notes } : {}),
    reviewed_at: reviewedAt,
  };
  return {
    ...current,
    human_feedback: feedback,
  };
}
