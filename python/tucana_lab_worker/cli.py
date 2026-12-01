#!/usr/bin/env python3
"""Local-first Python worker CLI for Tucana Lab (stdlib-only, Python 3.9+ compatible)."""

from __future__ import annotations

import argparse
import csv
import hashlib
import json
import math
import os
import re
import sys
import tempfile
from datetime import datetime, timezone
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

CSV_RESERVED_COLUMNS = {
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
}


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


def resolve_feedback_path(trace_path: Path, feedback_path: Path | None = None) -> Path:
    """Resolve explicit feedback path or auto-detect sibling feedback.jsonl."""
    return feedback_path if feedback_path is not None else trace_path.parent / "feedback.jsonl"


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _parse_iso_epoch(raw: Any) -> float:
    if not isinstance(raw, str) or not raw.strip():
        return 0.0
    text = raw.strip()
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(text)
    except ValueError:
        return 0.0
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.timestamp()


def _try_parse_json(raw: str | None) -> Any:
    if raw is None:
        return None
    text = raw.strip()
    if not text:
        return None
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        return None


def _parse_scalar_value(raw: str | None) -> Any:
    if raw is None:
        return None
    text = raw.strip()
    lower = text.lower()
    if lower == "true":
        return True
    if lower == "false":
        return False
    if lower == "null":
        return None
    try:
        if "." in text:
            return float(text)
        return int(text)
    except ValueError:
        return text


def _load_jsonl(path: Path) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    if not path.exists():
        return records
    with path.open("r", encoding="utf-8", errors="replace") as fh:
        for raw in fh:
            stripped = raw.strip()
            if not stripped:
                continue
            try:
                item = json.loads(stripped)
            except json.JSONDecodeError:
                continue
            if isinstance(item, dict):
                records.append(item)
    return records


def _load_csv_traces(path: Path, *, raise_on_error: bool = False) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    if not path.exists():
        return records
    try:
        with path.open("r", encoding="utf-8-sig", errors="replace", newline="") as fh:
            reader = csv.DictReader(fh)
            if reader.fieldnames is None:
                return records
            for idx, row in enumerate(reader, start=1):
                parsed_input = _try_parse_json(row.get("input_state"))
                if isinstance(parsed_input, dict):
                    input_state = parsed_input
                else:
                    input_state = {}
                    for key, val in row.items():
                        if key is None or key in CSV_RESERVED_COLUMNS:
                            continue
                        if val is not None and val != "":
                            input_state[key] = val

                primitive = (row.get("primitive") or "noul").strip() or "noul"
                parsed_pred = _try_parse_json(row.get("prediction"))
                if isinstance(parsed_pred, dict) and "value" in parsed_pred and "probabilities" in parsed_pred:
                    prediction = parsed_pred
                else:
                    raw_val = row.get("prediction_value")
                    if raw_val is None or raw_val == "":
                        raw_val = row.get("value")
                    if raw_val is None or raw_val == "":
                        raw_val = row.get("label")
                    val = _parse_scalar_value(raw_val) if raw_val not in (None, "") else (primitive != "noul")

                    conf_raw = row.get("confidence") or row.get("probability")
                    conf_val = 0.5
                    if conf_raw not in (None, ""):
                        try:
                            parsed_conf = float(conf_raw)
                            if math.isfinite(parsed_conf):
                                conf_val = min(max(parsed_conf, 0.0), 1.0)
                        except ValueError:
                            conf_val = 0.5

                    parsed_probs = _try_parse_json(row.get("probabilities"))
                    if isinstance(parsed_probs, dict) or (isinstance(parsed_probs, (int, float)) and not isinstance(parsed_probs, bool)):
                        probabilities: Any = parsed_probs
                    elif isinstance(val, bool):
                        probabilities = {"safe": round(conf_val, 6), "unsafe": round(1.0 - conf_val, 6)}
                    else:
                        probabilities = round(conf_val, 6)

                    prediction = {
                        "value": val,
                        "probabilities": probabilities,
                        "confidence": round(conf_val, 6),
                    }

                parsed_fb = _try_parse_json(row.get("human_feedback"))
                if isinstance(parsed_fb, dict):
                    human_feedback: dict[str, Any] | None = parsed_fb
                else:
                    fb_status = (row.get("feedback_status") or row.get("status") or "").strip()
                    if fb_status in VALID_FEEDBACK_STATUSES:
                        human_feedback = {"status": fb_status}
                        corr = row.get("corrected_label")
                        if corr not in (None, ""):
                            human_feedback["corrected_label"] = _parse_scalar_value(corr)
                        notes = row.get("notes")
                        if notes:
                            human_feedback["notes"] = notes
                        reviewed_at = row.get("reviewed_at")
                        if reviewed_at:
                            human_feedback["reviewed_at"] = reviewed_at
                    else:
                        human_feedback = None

                latency_ms = 0.0
                if row.get("latency_ms") not in (None, ""):
                    try:
                        parsed_latency = float(row["latency_ms"])
                        if math.isfinite(parsed_latency):
                            latency_ms = max(0.0, parsed_latency)
                    except ValueError:
                        latency_ms = 0.0

                cost_usd = 0.0
                if row.get("cost_usd") not in (None, ""):
                    try:
                        parsed_cost = float(row["cost_usd"])
                        if math.isfinite(parsed_cost):
                            cost_usd = max(0.0, parsed_cost)
                    except ValueError:
                        cost_usd = 0.0

                record: dict[str, Any] = {
                    "schema_version": (row.get("schema_version") or "0.1.0").strip() or "0.1.0",
                    "trace_id": (row.get("trace_id") or f"csv-row-{idx}").strip() or f"csv-row-{idx}",
                    "timestamp": (row.get("timestamp") or _utc_now_iso()).strip() or _utc_now_iso(),
                    "source": (row.get("source") or "tucana-lab").strip() or "tucana-lab",
                    "model": (row.get("model") or "external-csv").strip() or "external-csv",
                    "latency_ms": latency_ms,
                    "cost_usd": cost_usd,
                    "primitive": primitive,
                    "schema_name": (row.get("schema_name") or "bash_command_safety").strip() or "bash_command_safety",
                    "input_state": input_state,
                    "prediction": prediction,
                    "human_feedback": human_feedback,
                }
                model_mode = (row.get("model_mode") or "").strip()
                if model_mode:
                    record["model_mode"] = model_mode

                parsed_meta = _try_parse_json(row.get("metadata"))
                if isinstance(parsed_meta, dict):
                    record["metadata"] = parsed_meta
                elif row.get("tags"):
                    tags = [t.strip() for t in str(row["tags"]).split(",") if t.strip()]
                    if tags:
                        record["metadata"] = {"tags": tags}

                records.append(record)
    except (csv.Error, UnicodeDecodeError):
        if raise_on_error:
            raise
    return records


def load_feedback_map(feedback_path: Path) -> dict[str, dict[str, Any]]:
    """Load append-only feedback.jsonl and resolve latest feedback per trace_id by reviewed_at."""
    latest: dict[str, tuple[tuple[float, int], dict[str, Any]]] = {}
    if not feedback_path.exists():
        return {}
    with feedback_path.open("r", encoding="utf-8", errors="replace") as fh:
        for idx, raw in enumerate(fh):
            stripped = raw.strip()
            if not stripped:
                continue
            try:
                item = json.loads(stripped)
            except json.JSONDecodeError:
                continue
            if not isinstance(item, dict):
                continue
            if "schema_version" in item and item["schema_version"] != "0.1.0":
                continue
            trace_id = item.get("trace_id")
            status = item.get("status")
            if not isinstance(trace_id, str) or not trace_id or status not in VALID_FEEDBACK_STATUSES:
                continue
            score = (_parse_iso_epoch(item.get("reviewed_at")), idx)
            prev = latest.get(trace_id)
            if prev is not None and score < prev[0]:
                continue
            normalized: dict[str, Any] = {"status": status}
            if "corrected_label" in item and item["corrected_label"] is not None:
                normalized["corrected_label"] = item["corrected_label"]
            if isinstance(item.get("notes"), str) and item["notes"]:
                normalized["notes"] = item["notes"]
            if isinstance(item.get("reviewed_at"), str) and item["reviewed_at"]:
                normalized["reviewed_at"] = item["reviewed_at"]
            latest[trace_id] = (score, normalized)
    return {tid: pair[1] for tid, pair in latest.items()}


def merge_traces_with_feedback(
    records: list[dict[str, Any]],
    feedback_map: dict[str, dict[str, Any]],
) -> list[dict[str, Any]]:
    """Overlay feedback.jsonl entries on top of trace records without mutating source files."""
    if not feedback_map:
        return records
    merged: list[dict[str, Any]] = []
    for rec in records:
        tid = rec.get("trace_id")
        if isinstance(tid, str) and tid in feedback_map:
            updated = dict(rec)
            updated["human_feedback"] = feedback_map[tid]
            merged.append(updated)
        else:
            merged.append(rec)
    return merged


def load_traces(path: Path, feedback_path: Path | None = None) -> list[dict[str, Any]]:
    """Load JSONL or CSV decision traces and merge sibling/explicit feedback.jsonl."""
    if path.suffix.lower() == ".csv":
        records = _load_csv_traces(path)
    else:
        records = _load_jsonl(path)
    fb_path = resolve_feedback_path(path, feedback_path)
    fb_map = load_feedback_map(fb_path)
    return merge_traces_with_feedback(records, fb_map)


def _write_text_atomic(out: Path, content: str) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{out.name}.tmp-", dir=str(out.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(content)
        os.replace(tmp_name, out)
    except Exception:
        if os.path.exists(tmp_name):
            os.unlink(tmp_name)
        raise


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


def _extract_p_safe(record: dict[str, Any]) -> float | None:
    pred = record.get("prediction", {})
    if not isinstance(pred, dict):
        return None
    probs = pred.get("probabilities")
    if isinstance(probs, dict):
        for key in ("safe", "true", "allow"):
            val = probs.get(key)
            if isinstance(val, (int, float)) and not isinstance(val, bool):
                return min(max(float(val), 0.0), 1.0)
    if isinstance(probs, (int, float)) and not isinstance(probs, bool):
        return min(max(float(probs), 0.0), 1.0)
    conf = pred.get("confidence")
    val = pred.get("value")
    if isinstance(conf, (int, float)) and not isinstance(conf, bool) and isinstance(val, bool):
        c = min(max(float(conf), 0.0), 1.0)
        return c if val else round(1.0 - c, 6)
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


def _resolve_bool_feedback(record: dict[str, Any]) -> tuple[bool | None, bool]:
    """Return (resolved_safe_bool, has_explicit_corrected_label_bool)."""
    fb = record.get("human_feedback")
    pred = record.get("prediction", {})
    if not isinstance(fb, dict):
        return None, False

    corr = fb.get("corrected_label")
    if isinstance(corr, bool):
        return corr, True
    if isinstance(corr, str):
        lower = corr.strip().lower()
        if lower in {"true", "allow", "safe"}:
            return True, False
        if lower in {"false", "block", "deny", "unsafe"}:
            return False, False

    status = fb.get("status")
    pred_val = pred.get("value") if isinstance(pred, dict) else None
    if status == "approved" and isinstance(pred_val, bool):
        return pred_val, False
    if status == "overridden" and isinstance(pred_val, bool):
        return (not pred_val), False
    return None, False


def _rule_id_for_command(command: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", command.lower()).strip("_")[:24] or "cmd"
    digest = hashlib.sha256(command.encode("utf-8")).hexdigest()[:8]
    return f"policy.exact.{slug}.{digest}"


def compute_policy_calibration(records: list[dict[str, Any]], source_trace_file: str) -> dict[str, Any]:
    """Build strict v0.1.0 PolicyCalibration JSON from merged traces and human feedback."""
    report = compute_reliability_report(records, bins=10)
    ece = float(report["ece"])

    noul_samples: list[tuple[float, bool]] = []
    for rec in records:
        if rec.get("primitive") != "noul" or rec.get("schema_name") == "budget_kill_switch_guard":
            continue
        p_safe = _extract_p_safe(rec)
        resolved, _ = _resolve_bool_feedback(rec)
        if p_safe is not None and resolved is not None:
            noul_samples.append((p_safe, resolved))

    auto_allow_min = 0.95
    auto_block_max = 0.25

    false_positives = [p for p, y_safe in noul_samples if not y_safe and p >= 0.85]
    false_negatives = [p for p, y_safe in noul_samples if y_safe and p <= 0.40]

    if false_positives:
        auto_allow_min = max(auto_allow_min, max(false_positives) + 0.02)
    elif ece > 0.08 and report["reviewed_count"] > 0:
        auto_allow_min = 0.95 + min(0.04, (ece - 0.08) * 0.25)
    elif len(noul_samples) >= 10 and ece <= 0.03:
        auto_allow_min = max(0.90, 0.95 - (0.03 - ece))

    if false_negatives:
        auto_block_max = min(auto_block_max, min(false_negatives) - 0.02)
    elif ece > 0.08 and report["reviewed_count"] > 0:
        auto_block_max = 0.25 - min(0.10, (ece - 0.08) * 0.25)

    auto_allow_min = round(min(0.99, max(0.85, auto_allow_min)), 4)
    auto_block_max = round(min(0.40, max(0.05, auto_block_max)), 4)

    candidates_by_cmd: dict[str, dict[str, Any]] = {}
    for rec in records:
        fb = rec.get("human_feedback")
        if not isinstance(fb, dict) or fb.get("status") not in {"overridden", "corrected_label"}:
            continue
        input_state = rec.get("input_state")
        if not isinstance(input_state, dict):
            continue
        cmd = input_state.get("command")
        if not isinstance(cmd, str) or not cmd.strip():
            continue

        resolved_bool, explicit_bool = _resolve_bool_feedback(rec)
        if resolved_bool is None:
            continue

        action = "allow" if resolved_bool else "block"
        trace_id = str(rec.get("trace_id") or "")
        notes = fb.get("notes") if isinstance(fb.get("notes"), str) and fb.get("notes") else None
        status = str(fb.get("status"))

        entry = candidates_by_cmd.get(cmd)
        if entry is None:
            candidates_by_cmd[cmd] = {
                "command": cmd,
                "action": action,
                "approved": explicit_bool,
                "source_trace_ids": [trace_id] if trace_id else [],
                "status": status,
                "notes": notes,
            }
        else:
            if trace_id and trace_id not in entry["source_trace_ids"]:
                entry["source_trace_ids"].append(trace_id)
            entry["action"] = action
            entry["approved"] = bool(entry["approved"] or explicit_bool)
            entry["status"] = status
            if notes:
                entry["notes"] = notes

    rule_candidates: list[dict[str, Any]] = []
    for entry in sorted(
        candidates_by_cmd.values(),
        key=lambda item: (-len(item["source_trace_ids"]), item["command"]),
    ):
        trace_ids = entry["source_trace_ids"] or ["unknown-trace"]
        support_count = len(trace_ids)
        reason = f"Promoted from {support_count} human review(s) ({entry['status']})"
        if entry["notes"]:
            reason = f"{reason}: {entry['notes']}"
        rule_candidates.append(
            {
                "id": _rule_id_for_command(entry["command"]),
                "action": entry["action"],
                "match_type": "exact",
                "command": entry["command"],
                "approved": bool(entry["approved"]),
                "support_count": support_count,
                "source_trace_ids": trace_ids,
                "reason": reason,
            }
        )

    return {
        "schema_version": "0.1.0",
        "generated_at": _utc_now_iso(),
        "source_trace_file": source_trace_file,
        "metrics": {
            "reviewed_count": int(report["reviewed_count"]),
            "ece": float(report["ece"]),
            "brier_score": float(report["brier_score"]),
            "accuracy": float(report["accuracy"]),
        },
        "recommended_noul_thresholds": {
            "auto_allow_min": auto_allow_min,
            "auto_block_max": auto_block_max,
        },
        "system0_rule_candidates": rule_candidates,
    }


def cmd_validate_traces(path: Path) -> int:
    errors: list[str] = []
    count = 0
    if not path.exists():
        print(json.dumps({"file": str(path), "records": 0, "valid": False, "errors": [f"File not found: {path}"]}, indent=2))
        return 1

    if path.suffix.lower() == ".csv":
        try:
            records = _load_csv_traces(path, raise_on_error=True)
        except Exception as exc:
            print(json.dumps({"file": str(path), "records": 0, "valid": False, "errors": [f"Invalid CSV ({exc})"]}, indent=2))
            return 1
        for idx, record in enumerate(records, start=1):
            count += 1
            errors.extend(validate_trace_record(record, idx))
    else:
        with path.open("r", encoding="utf-8", errors="replace") as fh:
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


def cmd_calibration_metrics(path: Path, bins: int, feedback_path: Path | None = None) -> int:
    report = compute_reliability_report(load_traces(path, feedback_path), bins=bins)
    summary = {k: v for k, v in report.items() if k != "bins"}
    print(json.dumps(summary, indent=2))
    return 0


def cmd_reliability_bins(path: Path, bins: int, feedback_path: Path | None = None) -> int:
    report = compute_reliability_report(load_traces(path, feedback_path), bins=bins)
    print(json.dumps(report, indent=2))
    return 0


def _build_finetune_example(record: dict[str, Any]) -> dict[str, Any]:
    fb = record.get("human_feedback")
    raw_pred = record.get("prediction")
    pred = raw_pred if isinstance(raw_pred, dict) else {}
    raw_input = record.get("input_state")
    input_state = raw_input if isinstance(raw_input, dict) else {}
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
                "content": json.dumps(input_state, ensure_ascii=False),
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


def cmd_export_finetune(
    path: Path,
    out: Path | None,
    only_reviewed: bool,
    feedback_path: Path | None = None,
) -> int:
    records = load_traces(path, feedback_path)
    exported_rows: list[dict[str, Any]] = []
    for rec in records:
        fb = rec.get("human_feedback")
        is_reviewed = isinstance(fb, dict) and fb.get("status") in REVIEWED_CALIBRATION_STATUSES
        if only_reviewed and not is_reviewed:
            continue
        exported_rows.append(_build_finetune_example(rec))

    if out is not None:
        body = "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in exported_rows)
        _write_text_atomic(out, body)
        print(json.dumps({"exported": len(exported_rows), "output": str(out)}, indent=2))
    else:
        print(json.dumps({"exported": len(exported_rows), "records": exported_rows}, indent=2))
    return 0


def cmd_export_policy(
    path: Path,
    out: Path | None,
    feedback_path: Path | None = None,
) -> int:
    records = load_traces(path, feedback_path)
    policy = compute_policy_calibration(records, str(path))
    if out is not None:
        _write_text_atomic(out, json.dumps(policy, indent=2, ensure_ascii=False) + "\n")
        print(json.dumps({**policy, "output": str(out)}, indent=2, ensure_ascii=False))
    else:
        print(json.dumps(policy, indent=2, ensure_ascii=False))
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="tucana-lab-worker",
        description="Tucana Lab local scientific Python worker for System 1 evals, calibration, and SFT export.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_val = sub.add_parser("validate-traces", help="Validate a decision-trace.jsonl (or .csv) file.")
    p_val.add_argument("path", type=Path, help="Path to JSONL or CSV file")

    p_cal = sub.add_parser("calibration-metrics", help="Compute ECE and Brier score from reviewed traces.")
    p_cal.add_argument("path", type=Path, help="Path to JSONL or CSV file")
    p_cal.add_argument("--feedback", type=Path, default=None, help="Optional feedback.jsonl path")
    p_cal.add_argument("--bins", type=int, default=10, help="Number of calibration bins (default: 10)")

    p_bins = sub.add_parser("reliability-bins", help="Compute ECE, Brier score, and reliability bin rows.")
    p_bins.add_argument("path", type=Path, help="Path to JSONL or CSV file")
    p_bins.add_argument("--feedback", type=Path, default=None, help="Optional feedback.jsonl path")
    p_bins.add_argument("--bins", type=int, default=10, help="Number of calibration bins (default: 10)")

    p_exp = sub.add_parser("export-finetune", help="Export chat SFT JSONL dataset from traces.")
    p_exp.add_argument("path", type=Path, help="Path to JSONL or CSV file")
    p_exp.add_argument("--feedback", type=Path, default=None, help="Optional feedback.jsonl path")
    p_exp.add_argument("--out", type=Path, default=None, help="Output JSONL file path (optional)")
    p_exp.add_argument("--only-reviewed", action="store_true", help="Include only approved/overridden/corrected traces")

    p_pol = sub.add_parser("export-policy", help="Export calibrated PolicyCalibration v0.1.0 JSON.")
    p_pol.add_argument("path", type=Path, help="Path to JSONL or CSV file")
    p_pol.add_argument("--feedback", type=Path, default=None, help="Optional feedback.jsonl path")
    p_pol.add_argument("--out", type=Path, default=None, help="Output policy-calibration.json path (optional)")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    if args.command == "validate-traces":
        return cmd_validate_traces(args.path)
    if args.command == "calibration-metrics":
        return cmd_calibration_metrics(args.path, args.bins, args.feedback)
    if args.command == "reliability-bins":
        return cmd_reliability_bins(args.path, args.bins, args.feedback)
    if args.command == "export-finetune":
        return cmd_export_finetune(args.path, args.out, bool(args.only_reviewed), args.feedback)
    if args.command == "export-policy":
        return cmd_export_policy(args.path, args.out, args.feedback)
    return 2


if __name__ == "__main__":
    sys.exit(main())
