#!/usr/bin/env python3
"""Local-first Python worker CLI for Tucana Lab (stdlib-only, Python 3.9+ compatible)."""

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
ALLOWED_TRACE_FIELDS = set(REQUIRED_TRACE_FIELDS) | {"model_mode", "metadata"}
VALID_SOURCES = {"tucana-code", "tucana-lab"}
VALID_PRIMITIVES = {"noul", "choice", "score", "box"}
VALID_MODES = {"api", "local"}
VALID_FEEDBACK_STATUSES = {"approved", "overridden", "corrected_label"}
REVIEWED_CALIBRATION_STATUSES = {"approved", "overridden", "corrected_label"}


def validate_trace_record(record: Any, line_number: int) -> list[str]:
    """Validate a single parsed JSON object against the v0.1.0 decision-trace contract."""
    errors: list[str] = []
    if not isinstance(record, dict):
        return [f"line {line_number}: record must be a JSON object"]

    unknown = sorted(set(record.keys()) - ALLOWED_TRACE_FIELDS)
    if unknown:
        errors.append(f"line {line_number}: unknown top-level fields: {', '.join(unknown)}")

    for field in REQUIRED_TRACE_FIELDS:
        if field not in record:
            errors.append(f"line {line_number}: missing required field '{field}'")

    if record.get("schema_version") != "0.1.0":
        errors.append(f"line {line_number}: schema_version must be '0.1.0'")
    if record.get("source") not in VALID_SOURCES:
        errors.append(f"line {line_number}: invalid source {record.get('source')!r}")
    if "model_mode" in record and record.get("model_mode") not in VALID_MODES:
        errors.append(f"line {line_number}: invalid model_mode {record.get('model_mode')!r}")
    if record.get("primitive") not in VALID_PRIMITIVES:
        errors.append(f"line {line_number}: invalid primitive {record.get('primitive')!r}")

    prediction = record.get("prediction")
    if not isinstance(prediction, dict) or "value" not in prediction or "probabilities" not in prediction:
        errors.append(f"line {line_number}: prediction must contain 'value' and 'probabilities'")

    feedback = record.get("human_feedback")
    if feedback is not None:
        if not isinstance(feedback, dict):
            errors.append(f"line {line_number}: human_feedback must be null or an object")
        elif feedback.get("status") not in VALID_FEEDBACK_STATUSES:
            errors.append(f"line {line_number}: invalid human_feedback.status {feedback.get('status')!r}")

    return errors


def _load_jsonl(path: Path) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    if not path.exists():
        return records
    with path.open("r", encoding="utf-8") as fh:
        for raw in fh:
            stripped = raw.strip()
            if stripped:
                records.append(json.loads(stripped))
    return records


def _extract_confidence(record: dict[str, Any]) -> float | None:
    pred = record.get("prediction", {})
    if not isinstance(pred, dict):
        return None
    probs = pred.get("probabilities")
    if isinstance(probs, (int, float)) and not isinstance(probs, bool):
        return min(max(float(probs), 0.0), 1.0)
    if isinstance(probs, dict) and probs:
        numeric_vals = [float(v) for v in probs.values() if isinstance(v, (int, float)) and not isinstance(v, bool)]
        if numeric_vals:
            return min(max(max(numeric_vals), 0.0), 1.0)
    conf = pred.get("confidence")
    if isinstance(conf, (int, float)) and not isinstance(conf, bool):
        return min(max(float(conf), 0.0), 1.0)
    return None


def compute_reliability_report(records: list[dict[str, Any]], bins: int = 10) -> dict[str, Any]:
    """Compute Brier score, Expected Calibration Error (ECE), accuracy, and bin breakdown."""
    num_bins = max(1, min(50, bins))
    samples: list[tuple[float, float]] = []

    for rec in records:
        fb = rec.get("human_feedback")
        if not isinstance(fb, dict) or fb.get("status") not in REVIEWED_CALIBRATION_STATUSES:
            continue
        p = _extract_confidence(rec)
        if p is None:
            continue
        y = 1.0 if fb.get("status") == "approved" else 0.0
        samples.append((p, y))

    bin_rows: list[dict[str, Any]] = []
    for b in range(num_bins):
        lo = round(b / num_bins, 4)
        hi = round((b + 1) / num_bins, 4)
        bucket = [
            (p, y)
            for p, y in samples
            if ((lo <= p <= hi) if b == num_bins - 1 else (lo <= p < hi))
        ]
        if bucket:
            avg_conf = sum(p for p, _ in bucket) / len(bucket)
            avg_acc = sum(y for _, y in bucket) / len(bucket)
            bin_rows.append(
                {
                    "bin_index": b,
                    "lower": lo,
                    "upper": hi,
                    "count": len(bucket),
                    "avg_confidence": round(avg_conf, 6),
                    "avg_accuracy": round(avg_acc, 6),
                    "gap": round(abs(avg_acc - avg_conf), 6),
                }
            )
        else:
            bin_rows.append(
                {
                    "bin_index": b,
                    "lower": lo,
                    "upper": hi,
                    "count": 0,
                    "avg_confidence": None,
                    "avg_accuracy": None,
                    "gap": 0.0,
                }
            )

    if not samples:
        return {
            "reviewed_count": 0,
            "brier_score": 0.0,
            "ece": 0.0,
            "accuracy": 0.0,
            "avg_confidence": 0.0,
            "bins": bin_rows,
        }

    n = len(samples)
    brier = sum((p - y) ** 2 for p, y in samples) / n
    accuracy = sum(y for _, y in samples) / n
    avg_conf_total = sum(p for p, _ in samples) / n
    ece = sum((row["count"] / n) * row["gap"] for row in bin_rows if row["count"] > 0)

    return {
        "reviewed_count": n,
        "brier_score": round(brier, 6),
        "ece": round(ece, 6),
        "accuracy": round(accuracy, 6),
        "avg_confidence": round(avg_conf_total, 6),
        "bins": bin_rows,
    }


def cmd_validate_traces(path: Path) -> int:
    errors: list[str] = []
    count = 0
    if not path.exists():
        print(json.dumps({"file": str(path), "records": 0, "valid": False, "errors": [f"File not found: {path}"]}, indent=2))
        return 1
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


def cmd_calibration_metrics(path: Path, bins: int) -> int:
    report = compute_reliability_report(_load_jsonl(path), bins=bins)
    summary = {k: v for k, v in report.items() if k != "bins"}
    print(json.dumps(summary, indent=2))
    return 0


def cmd_reliability_bins(path: Path, bins: int) -> int:
    report = compute_reliability_report(_load_jsonl(path), bins=bins)
    print(json.dumps(report, indent=2))
    return 0


def _build_finetune_example(record: dict[str, Any]) -> dict[str, Any]:
    fb = record.get("human_feedback")
    pred = record.get("prediction", {})
    status = fb.get("status") if isinstance(fb, dict) else "unreviewed"

    if isinstance(fb, dict) and "corrected_label" in fb and fb["corrected_label"] is not None:
        target_value = fb["corrected_label"]
    elif status == "overridden" and isinstance(pred.get("value"), bool):
        target_value = not pred["value"]
    else:
        target_value = pred.get("value")

    return {
        "messages": [
            {
                "role": "system",
                "content": f"Tucana System 1 ({record.get('primitive')}) calibrated decision evaluator for {record.get('schema_name')}. Return JSON.",
            },
            {
                "role": "user",
                "content": json.dumps(record.get("input_state", {}), ensure_ascii=False),
            },
            {
                "role": "assistant",
                "content": json.dumps(
                    {
                        "value": target_value,
                        "probabilities": pred.get("probabilities", {}),
                    },
                    ensure_ascii=False,
                ),
            },
        ],
        "metadata": {
            "trace_id": record.get("trace_id"),
            "source": record.get("source"),
            "primitive": record.get("primitive"),
            "schema_name": record.get("schema_name"),
            "feedback_status": status,
        },
    }


def cmd_export_finetune(path: Path, out: Path | None, only_reviewed: bool) -> int:
    records = _load_jsonl(path)
    exported_rows: list[dict[str, Any]] = []
    for rec in records:
        fb = rec.get("human_feedback")
        is_reviewed = isinstance(fb, dict) and fb.get("status") in REVIEWED_CALIBRATION_STATUSES
        if only_reviewed and not is_reviewed:
            continue
        exported_rows.append(_build_finetune_example(rec))

    if out is not None:
        out.parent.mkdir(parents=True, exist_ok=True)
        with out.open("w", encoding="utf-8") as fh:
            for row in exported_rows:
                fh.write(json.dumps(row, ensure_ascii=False) + "\n")
        print(json.dumps({"exported": len(exported_rows), "output": str(out)}, indent=2))
    else:
        print(json.dumps({"exported": len(exported_rows), "records": exported_rows}, indent=2))
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="tucana-lab-worker",
        description="Tucana Lab local scientific Python worker for System 1 evals, calibration, and SFT export.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_val = sub.add_parser("validate-traces", help="Validate a decision-trace.jsonl file.")
    p_val.add_argument("path", type=Path, help="Path to JSONL file")

    p_cal = sub.add_parser("calibration-metrics", help="Compute ECE and Brier score from reviewed traces.")
    p_cal.add_argument("path", type=Path, help="Path to JSONL file")
    p_cal.add_argument("--bins", type=int, default=10, help="Number of calibration bins (default: 10)")

    p_bins = sub.add_parser("reliability-bins", help="Compute ECE, Brier score, and reliability bin rows.")
    p_bins.add_argument("path", type=Path, help="Path to JSONL file")
    p_bins.add_argument("--bins", type=int, default=10, help="Number of calibration bins (default: 10)")

    p_exp = sub.add_parser("export-finetune", help="Export chat SFT JSONL dataset from traces.")
    p_exp.add_argument("path", type=Path, help="Path to JSONL file")
    p_exp.add_argument("--out", type=Path, default=None, help="Output JSONL file path (optional)")
    p_exp.add_argument("--only-reviewed", action="store_true", help="Include only approved/overridden/corrected traces")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.command == "validate-traces":
        return cmd_validate_traces(args.path)
    if args.command == "calibration-metrics":
        return cmd_calibration_metrics(args.path, args.bins)
    if args.command == "reliability-bins":
        return cmd_reliability_bins(args.path, args.bins)
    if args.command == "export-finetune":
        return cmd_export_finetune(args.path, args.out, bool(args.only_reviewed))
    return 2


if __name__ == "__main__":
    sys.exit(main())
