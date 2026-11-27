#!/usr/bin/env python3
"""Local-first Python worker CLI for Tucana Lab (zero external dependencies in v0.1 skeleton)."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

REQUIRED_TRACE_FIELDS = (
    "schema_version",
    "trace_id",
    "timestamp",
    "source",
    "model",
    "latency_ms",
    "cost_usd",
    "primitive",
    "schema_name",
    "input_state",
    "prediction",
    "human_feedback",
)
VALID_SOURCES = {"tucana-code", "tucana-lab"}
VALID_PRIMITIVES = {"noul", "choice", "score", "box"}


def validate_trace_record(record: Any, line_number: int) -> list[str]:
    """Validate a single parsed JSON object against the v0.1 decision-trace contract."""
    errors: list[str] = []
    if not isinstance(record, dict):
        return [f"line {line_number}: record must be a JSON object"]
    for field in REQUIRED_TRACE_FIELDS:
        if field not in record:
            errors.append(f"line {line_number}: missing required field '{field}'")
    if record.get("schema_version") != "0.1.0":
        errors.append(f"line {line_number}: schema_version must be '0.1.0'")
    if record.get("source") not in VALID_SOURCES:
        errors.append(f"line {line_number}: invalid source {record.get('source')!r}")
    if record.get("primitive") not in VALID_PRIMITIVES:
        errors.append(f"line {line_number}: invalid primitive {record.get('primitive')!r}")
    prediction = record.get("prediction")
    if not isinstance(prediction, dict) or "value" not in prediction or "probabilities" not in prediction:
        errors.append(f"line {line_number}: prediction must contain 'value' and 'probabilities'")
    return errors


def cmd_validate_traces(path: Path) -> int:
    errors: list[str] = []
    count = 0
    with path.open("r", encoding="utf-8") as fh:
        for idx, raw in enumerate(fh, start=1):
            stripped = raw.strip()
            if not stripped:
                continue
            count += 1
            try:
                record = json.loads(stripped)
            except json.JSONDecodeError as exc:
                errors.append(f"line {idx}: invalid JSON ({exc})")
                continue
            errors.extend(validate_trace_record(record, idx))
    print(json.dumps({"file": str(path), "records": count, "valid": len(errors) == 0, "errors": errors}, indent=2))
    return 0 if not errors else 1


def compute_binary_calibration(records: list[dict[str, Any]], bins: int = 10) -> dict[str, float | int]:
    """Compute Brier score and Expected Calibration Error (ECE) on reviewed binary traces."""
    samples: list[tuple[float, float]] = []
    for rec in records:
        fb = rec.get("human_feedback")
        pred = rec.get("prediction", {})
        probs = pred.get("probabilities")
        if not isinstance(fb, dict) or fb.get("status") not in {"approved", "overridden", "corrected_label"}:
            continue
        if isinstance(probs, (int, float)):
            p = float(probs)
        elif isinstance(probs, dict) and probs:
            p = float(max(probs.values()))
        else:
            continue
        y = 1.0 if fb.get("status") == "approved" else 0.0
        samples.append((min(max(p, 0.0), 1.0), y))

    if not samples:
        return {"reviewed_count": 0, "brier_score": 0.0, "ece": 0.0}

    n = len(samples)
    brier = sum((p - y) ** 2 for p, y in samples) / n
    ece = 0.0
    for b in range(bins):
        lo = b / bins
        hi = (b + 1) / bins
        bucket = [(p, y) for p, y in samples if (lo <= p <= hi if b == bins - 1 else lo <= p < hi)]
        if not bucket:
            continue
        avg_conf = sum(p for p, _ in bucket) / len(bucket)
        avg_acc = sum(y for _, y in bucket) / len(bucket)
        ece += (len(bucket) / n) * abs(avg_acc - avg_conf)

    return {"reviewed_count": n, "brier_score": round(brier, 6), "ece": round(ece, 6)}


def cmd_calibration_metrics(path: Path, bins: int) -> int:
    records: list[dict[str, Any]] = []
    with path.open("r", encoding="utf-8") as fh:
        for raw in fh:
            stripped = raw.strip()
            if stripped:
                records.append(json.loads(stripped))
    metrics = compute_binary_calibration(records, bins=bins)
    print(json.dumps(metrics, indent=2))
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="tucana-lab-worker",
        description="Tucana Lab local scientific Python worker for System 1 evals and calibration.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_val = sub.add_parser("validate-traces", help="Validate a decision-trace.jsonl file.")
    p_val.add_argument("path", type=Path, help="Path to JSONL file")

    p_cal = sub.add_parser("calibration-metrics", help="Compute ECE and Brier score from reviewed traces.")
    p_cal.add_argument("path", type=Path, help="Path to JSONL file")
    p_cal.add_argument("--bins", type=int, default=10, help="Number of calibration bins (default: 10)")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.command == "validate-traces":
        return cmd_validate_traces(args.path)
    if args.command == "calibration-metrics":
        return cmd_calibration_metrics(args.path, args.bins)
    return 2


if __name__ == "__main__":
    sys.exit(main())
