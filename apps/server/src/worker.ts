import { execFile } from "node:child_process";
import * as NodePath from "node:path";
import { promisify } from "node:util";
import type { PolicyCalibration } from "@tucana/jev-core";

const execFileAsync = promisify(execFile);

export interface ValidationReport {
  readonly file: string;
  readonly records: number;
  readonly valid: boolean;
  readonly errors: ReadonlyArray<string>;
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
  readonly reviewed_count: number;
  readonly brier_score: number;
  readonly ece: number;
  readonly accuracy: number;
  readonly avg_confidence: number;
  readonly bins: ReadonlyArray<ReliabilityBin>;
}

export interface FineTuneExportReport {
  readonly exported: number;
  readonly output?: string;
  readonly records?: ReadonlyArray<unknown>;
}

export type PolicyCalibrationReport = PolicyCalibration & {
  readonly output?: string;
};

export function resolvePythonWorkerPath(): string {
  if (process.env.TUCANA_LAB_PYTHON_WORKER) {
    return process.env.TUCANA_LAB_PYTHON_WORKER;
  }
  return NodePath.resolve(import.meta.dirname, "../../../python/tucana_lab_worker/cli.py");
}

function resolvePythonBin(): string {
  return process.env.TUCANA_LAB_PYTHON_BIN || "python3";
}

async function runWorkerJson<T>(args: ReadonlyArray<string>, allowNonZeroJson = false): Promise<T> {
  const script = resolvePythonWorkerPath();
  const pythonBin = resolvePythonBin();
  try {
    const { stdout } = await execFileAsync(pythonBin, [script, ...args], {
      maxBuffer: 16 * 1024 * 1024,
    });
    return JSON.parse(stdout) as T;
  } catch (error) {
    if (allowNonZeroJson && error && typeof error === "object" && "stdout" in error) {
      const stdout = String((error as { stdout?: unknown }).stdout ?? "").trim();
      if (stdout.startsWith("{")) {
        return JSON.parse(stdout) as T;
      }
    }
    throw error;
  }
}

export function validateTracesWithWorker(traceFilePath: string): Promise<ValidationReport> {
  return runWorkerJson<ValidationReport>(["validate-traces", traceFilePath], true);
}

export function computeCalibrationWithWorker(
  traceFilePath: string,
  bins = 10,
  feedbackFilePath?: string,
): Promise<CalibrationReport> {
  const args = ["reliability-bins", traceFilePath, "--bins", String(bins)];
  if (feedbackFilePath) {
    args.push("--feedback", feedbackFilePath);
  }
  return runWorkerJson<CalibrationReport>(args);
}

export function exportFineTuneWithWorker(input: {
  readonly traceFilePath: string;
  readonly outPath?: string;
  readonly onlyReviewed?: boolean;
  readonly feedbackFilePath?: string;
}): Promise<FineTuneExportReport> {
  const args = ["export-finetune", input.traceFilePath];
  if (input.feedbackFilePath) {
    args.push("--feedback", input.feedbackFilePath);
  }
  if (input.outPath) {
    args.push("--out", input.outPath);
  }
  if (input.onlyReviewed) {
    args.push("--only-reviewed");
  }
  return runWorkerJson<FineTuneExportReport>(args);
}

export function exportPolicyWithWorker(input: {
  readonly traceFilePath: string;
  readonly outPath?: string;
  readonly feedbackFilePath?: string;
}): Promise<PolicyCalibrationReport> {
  const args = ["export-policy", input.traceFilePath];
  if (input.feedbackFilePath) {
    args.push("--feedback", input.feedbackFilePath);
  }
  if (input.outPath) {
    args.push("--out", input.outPath);
  }
  return runWorkerJson<PolicyCalibrationReport>(args);
}
