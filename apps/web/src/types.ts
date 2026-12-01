export type HumanFeedbackStatus = "approved" | "overridden" | "corrected_label";

export interface DecisionTraceRecord {
  readonly schema_version: "0.1.0";
  readonly trace_id: string;
  readonly timestamp: string;
  readonly source: "tucana-code" | "tucana-lab";
  readonly model: string;
  readonly model_mode?: "api" | "local";
  readonly latency_ms: number;
  readonly cost_usd: number;
  readonly primitive: "noul" | "choice" | "score" | "box";
  readonly schema_name: string;
  readonly input_state: Record<string, unknown>;
  readonly prediction: {
    readonly value: unknown;
    readonly probabilities: Record<string, number> | number;
    readonly confidence?: number;
  };
  readonly human_feedback: {
    readonly status: HumanFeedbackStatus;
    readonly corrected_label?: unknown;
    readonly notes?: string;
    readonly reviewed_at?: string;
  } | null;
  readonly metadata?: {
    readonly thread_id?: string;
    readonly tags?: ReadonlyArray<string>;
  };
}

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

export interface ReliabilityBin {
  readonly bin_index: number;
  readonly lower: number;
  readonly upper: number;
  readonly count: number;
  readonly avg_confidence: number | null;
  readonly avg_accuracy: number | null;
  readonly gap: number;
}

export interface CalibrationReport {
  readonly activeTraceFile?: string;
  readonly feedbackFile?: string;
  readonly reviewed_count: number;
  readonly brier_score: number;
  readonly ece: number;
  readonly accuracy: number;
  readonly avg_confidence: number;
  readonly bins: ReadonlyArray<ReliabilityBin>;
}

export interface System0RuleCandidate {
  readonly id: string;
  readonly action: "allow" | "block";
  readonly match_type: "exact";
  readonly command: string;
  readonly approved: boolean;
  readonly support_count: number;
  readonly source_trace_ids: ReadonlyArray<string>;
  readonly reason: string;
}

export interface PolicyCalibration {
  readonly schema_version: "0.1.0";
  readonly generated_at: string;
  readonly source_trace_file?: string;
  readonly metrics: {
    readonly reviewed_count: number;
    readonly ece: number;
    readonly brier_score: number;
    readonly accuracy: number;
  };
  readonly recommended_noul_thresholds: {
    readonly auto_allow_min: number;
    readonly auto_block_max: number;
  };
  readonly system0_rule_candidates: ReadonlyArray<System0RuleCandidate>;
  readonly output?: string;
}
