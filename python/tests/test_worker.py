#!/usr/bin/env python3
"""Unit tests for tucana_lab_worker.cli (Python 3.9+ stdlib unittest)."""

from __future__ import annotations

import contextlib
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path

PYTHON_ROOT = Path(__file__).resolve().parents[1]
if str(PYTHON_ROOT) not in sys.path:
    sys.path.insert(0, str(PYTHON_ROOT))

from tucana_lab_worker import cli


def _make_trace(
    trace_id: str,
    command: str,
    *,
    value: bool = True,
    confidence: float = 0.95,
    human_feedback: dict | None = None,
    schema_name: str = "bash_command_safety",
) -> dict:
    p_safe = confidence if value else round(1.0 - confidence, 6)
    return {
        "schema_version": "0.1.0",
        "trace_id": trace_id,
        "timestamp": "2026-12-01T10:00:00.000Z",
        "source": "tucana-code",
        "model": "system0-fallback",
        "model_mode": "local",
        "latency_ms": 1.5,
        "cost_usd": 0.0,
        "primitive": "noul",
        "schema_name": schema_name,
        "input_state": {"command": command},
        "prediction": {
            "value": value,
            "probabilities": {"safe": p_safe, "unsafe": round(1.0 - p_safe, 6)},
            "confidence": confidence,
        },
        "human_feedback": human_feedback,
        "metadata": {"tags": ["system0_fallback"]},
    }


def _run_cli(argv: list[str]) -> tuple[int, str]:
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        code = cli.main(argv)
    return code, buf.getvalue()


class WorkerCliTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self.tmp_dir = Path(self._tmp.name)

    def tearDown(self) -> None:
        self._tmp.cleanup()

    def test_validate_traces_valid_and_invalid_and_csv(self) -> None:
        valid_path = self.tmp_dir / "valid.jsonl"
        valid_path.write_text(
            json.dumps(_make_trace("t1", "git status")) + "\n",
            encoding="utf-8",
        )
        code, out = _run_cli(["validate-traces", str(valid_path)])
        self.assertEqual(code, 0)
        payload = json.loads(out)
        self.assertTrue(payload["valid"])
        self.assertEqual(payload["records"], 1)

        invalid_path = self.tmp_dir / "invalid.jsonl"
        invalid_path.write_text('{"schema_version":"0.0.1"}\n', encoding="utf-8")
        code_bad, out_bad = _run_cli(["validate-traces", str(invalid_path)])
        self.assertEqual(code_bad, 1)
        payload_bad = json.loads(out_bad)
        self.assertFalse(payload_bad["valid"])
        self.assertGreater(len(payload_bad["errors"]), 0)

        csv_path = self.tmp_dir / "traces.csv"
        csv_path.write_text(
            "trace_id,command,value,confidence\ncsv-1,ls -la,true,0.98\n",
            encoding="utf-8",
        )
        code_csv, out_csv = _run_cli(["validate-traces", str(csv_path)])
        self.assertEqual(code_csv, 0)
        payload_csv = json.loads(out_csv)
        self.assertTrue(payload_csv["valid"])
        self.assertEqual(payload_csv["records"], 1)

    def test_feedback_join_last_write_wins_and_embedded_fallback(self) -> None:
        trace_path = self.tmp_dir / "decision-trace.jsonl"
        traces = [
            _make_trace(
                "t-embedded",
                "pwd",
                value=True,
                confidence=0.99,
                human_feedback={"status": "approved", "reviewed_at": "2026-12-01T09:00:00Z"},
            ),
            _make_trace("t-lww", "npm run deploy:staging", value=False, confidence=0.55),
            _make_trace("t-unreviewed", "echo hi", value=True, confidence=0.90),
        ]
        trace_path.write_text("".join(json.dumps(r) + "\n" for r in traces), encoding="utf-8")

        feedback_path = self.tmp_dir / "feedback.jsonl"
        feedback_rows = [
            {
                "schema_version": "0.1.0",
                "trace_id": "t-lww",
                "status": "approved",
                "reviewed_at": "2026-12-01T10:05:00.000Z",
            },
            # Earlier timestamp written later in file must NOT overwrite newer reviewed_at
            {
                "schema_version": "0.1.0",
                "trace_id": "t-lww",
                "status": "overridden",
                "notes": "stale write",
                "reviewed_at": "2026-12-01T10:01:00.000Z",
            },
            # Newer timestamp wins
            {
                "schema_version": "0.1.0",
                "trace_id": "t-lww",
                "status": "corrected_label",
                "corrected_label": True,
                "notes": "Verified safe staging deploy",
                "reviewed_at": "2026-12-01T10:10:00.000Z",
            },
        ]
        feedback_path.write_text("".join(json.dumps(r) + "\n" for r in feedback_rows), encoding="utf-8")

        merged = cli.load_traces(trace_path)
        by_id = {r["trace_id"]: r for r in merged}
        self.assertEqual(by_id["t-embedded"]["human_feedback"]["status"], "approved")
        self.assertEqual(by_id["t-lww"]["human_feedback"]["status"], "corrected_label")
        self.assertIs(by_id["t-lww"]["human_feedback"]["corrected_label"], True)
        self.assertIsNone(by_id["t-unreviewed"]["human_feedback"])

        # Explicit --feedback overrides sibling
        alt_fb = self.tmp_dir / "alt-feedback.jsonl"
        alt_fb.write_text(
            json.dumps(
                {
                    "schema_version": "0.1.0",
                    "trace_id": "t-unreviewed",
                    "status": "approved",
                    "reviewed_at": "2026-12-01T11:00:00Z",
                }
            )
            + "\n",
            encoding="utf-8",
        )
        code_cal, out_cal = _run_cli(["calibration-metrics", str(trace_path), "--feedback", str(alt_fb)])
        self.assertEqual(code_cal, 0)
        cal = json.loads(out_cal)
        self.assertEqual(cal["reviewed_count"], 2)

        code_bins, out_bins = _run_cli(["reliability-bins", str(trace_path), "--bins", "5"])
        self.assertEqual(code_bins, 0)
        bins_payload = json.loads(out_bins)
        self.assertEqual(bins_payload["reviewed_count"], 2)
        self.assertEqual(len(bins_payload["bins"]), 5)
        self.assertAlmostEqual(bins_payload["accuracy"], 0.5, places=5)

    def test_export_policy_and_export_finetune(self) -> None:
        trace_path = self.tmp_dir / "decision-trace.jsonl"
        traces = [
            _make_trace("t1", "git status", value=True, confidence=0.99),
            _make_trace("t2", "npm run deploy:staging", value=False, confidence=0.52),
            _make_trace("t3", "npm run deploy:staging", value=False, confidence=0.58),
            _make_trace("t4", "curl http://internal.local/hook", value=True, confidence=0.88),
        ]
        trace_path.write_text("".join(json.dumps(r) + "\n" for r in traces), encoding="utf-8")

        feedback_path = self.tmp_dir / "feedback.jsonl"
        feedback_rows = [
            {
                "schema_version": "0.1.0",
                "trace_id": "t1",
                "status": "approved",
                "reviewed_at": "2026-12-01T10:00:00Z",
            },
            {
                "schema_version": "0.1.0",
                "trace_id": "t2",
                "status": "corrected_label",
                "corrected_label": True,
                "notes": "Staging deploy approved",
                "reviewed_at": "2026-12-01T10:01:00Z",
            },
            {
                "schema_version": "0.1.0",
                "trace_id": "t3",
                "status": "corrected_label",
                "corrected_label": True,
                "reviewed_at": "2026-12-01T10:02:00Z",
            },
            {
                "schema_version": "0.1.0",
                "trace_id": "t4",
                "status": "overridden",
                "reviewed_at": "2026-12-01T10:03:00Z",
            },
        ]
        feedback_path.write_text("".join(json.dumps(r) + "\n" for r in feedback_rows), encoding="utf-8")

        policy_out = self.tmp_dir / "policy-calibration.json"
        code_pol, out_pol = _run_cli(["export-policy", str(trace_path), "--out", str(policy_out)])
        self.assertEqual(code_pol, 0)
        stdout_pol = json.loads(out_pol)
        self.assertEqual(stdout_pol["output"], str(policy_out))

        disk_pol = json.loads(policy_out.read_text(encoding="utf-8"))
        self.assertNotIn("output", disk_pol)
        self.assertEqual(disk_pol["schema_version"], "0.1.0")
        self.assertEqual(disk_pol["source_trace_file"], str(trace_path))
        self.assertEqual(set(disk_pol["metrics"].keys()), {"reviewed_count", "ece", "brier_score", "accuracy"})
        self.assertEqual(disk_pol["metrics"]["reviewed_count"], 4)

        thresholds = disk_pol["recommended_noul_thresholds"]
        self.assertGreaterEqual(thresholds["auto_allow_min"], 0.85)
        self.assertLessEqual(thresholds["auto_allow_min"], 0.99)
        self.assertGreaterEqual(thresholds["auto_block_max"], 0.05)
        self.assertLessEqual(thresholds["auto_block_max"], 0.40)

        candidates = {c["command"]: c for c in disk_pol["system0_rule_candidates"]}
        self.assertIn("npm run deploy:staging", candidates)
        deploy_rule = candidates["npm run deploy:staging"]
        self.assertEqual(deploy_rule["action"], "allow")
        self.assertEqual(deploy_rule["match_type"], "exact")
        self.assertIs(deploy_rule["approved"], True)
        self.assertEqual(deploy_rule["support_count"], 2)
        self.assertEqual(deploy_rule["source_trace_ids"], ["t2", "t3"])

        self.assertIn("curl http://internal.local/hook", candidates)
        curl_rule = candidates["curl http://internal.local/hook"]
        self.assertEqual(curl_rule["action"], "block")
        self.assertIs(curl_rule["approved"], False)
        self.assertEqual(curl_rule["support_count"], 1)

        sft_out = self.tmp_dir / "sft.jsonl"
        code_sft, out_sft = _run_cli(["export-finetune", str(trace_path), "--only-reviewed", "--out", str(sft_out)])
        self.assertEqual(code_sft, 0)
        sft_report = json.loads(out_sft)
        self.assertEqual(sft_report["exported"], 4)
        lines = [json.loads(line) for line in sft_out.read_text(encoding="utf-8").splitlines() if line.strip()]
        self.assertEqual(len(lines), 4)
        by_sft_id = {row["metadata"]["trace_id"]: row for row in lines}
        assistant_t2 = json.loads(by_sft_id["t2"]["messages"][2]["content"])
        self.assertIs(assistant_t2["value"], True)
        assistant_t4 = json.loads(by_sft_id["t4"]["messages"][2]["content"])
        self.assertIs(assistant_t4["value"], False)

    def test_corrupted_jsonl_missing_empty_feedback_and_csv_edge_cases(self) -> None:
        # (a) Corrupted lines in decision-trace.jsonl and feedback.jsonl
        trace_path = self.tmp_dir / "corrupted-decision-trace.jsonl"
        valid_a = _make_trace("t-ok-1", "git status", value=True, confidence=0.98)
        valid_b = _make_trace("t-ok-2", "npm run deploy:staging", value=False, confidence=0.52)
        trace_path.write_text(
            "\n".join(
                [
                    json.dumps(valid_a),
                    "{broken-json-line",
                    '"not-an-object"',
                    json.dumps(valid_b),
                    "",
                ]
            )
            + "\n",
            encoding="utf-8",
        )

        # validate-traces MUST still report structured errors for bad lines
        code_val, out_val = _run_cli(["validate-traces", str(trace_path)])
        self.assertEqual(code_val, 1)
        val_payload = json.loads(out_val)
        self.assertFalse(val_payload["valid"])
        self.assertGreaterEqual(len(val_payload["errors"]), 2)

        # (c) Missing feedback.jsonl -> loads cleanly without crashing
        loaded_missing_fb = cli.load_traces(trace_path)
        self.assertEqual([r["trace_id"] for r in loaded_missing_fb], ["t-ok-1", "t-ok-2"])
        self.assertTrue(all(r["human_feedback"] is None for r in loaded_missing_fb))

        # Empty feedback.jsonl -> loads cleanly
        fb_path = self.tmp_dir / "feedback.jsonl"
        fb_path.write_text("   \n\n", encoding="utf-8")
        loaded_empty_fb = cli.load_traces(trace_path)
        self.assertEqual(len(loaded_empty_fb), 2)
        self.assertTrue(all(r["human_feedback"] is None for r in loaded_empty_fb))

        # Corrupted lines + multiple reviews on same trace_id (last-write-wins by reviewed_at)
        fb_path.write_text(
            "\n".join(
                [
                    "{corrupt-feedback-json",
                    json.dumps({"schema_version": "0.1.0", "trace_id": "t-ok-2", "status": "approved", "reviewed_at": "2026-12-01T10:00:00Z"}),
                    "12345",
                    json.dumps({"schema_version": "0.1.0", "trace_id": "t-ok-2", "status": "corrected_label", "corrected_label": True, "notes": "Newest", "reviewed_at": "2026-12-01T10:15:00Z"}),
                    json.dumps({"schema_version": "0.1.0", "trace_id": "t-ok-2", "status": "overridden", "notes": "Stale late write", "reviewed_at": "2026-12-01T10:05:00Z"}),
                ]
            )
            + "\n",
            encoding="utf-8",
        )
        code_cal, out_cal = _run_cli(["calibration-metrics", str(trace_path), "--bins", "5"])
        self.assertEqual(code_cal, 0)
        cal = json.loads(out_cal)
        self.assertEqual(cal["reviewed_count"], 1)

        pol_out = self.tmp_dir / "policy.json"
        code_pol, _ = _run_cli(["export-policy", str(trace_path), "--out", str(pol_out)])
        self.assertEqual(code_pol, 0)
        pol = json.loads(pol_out.read_text(encoding="utf-8"))
        self.assertEqual(pol["system0_rule_candidates"][0]["action"], "allow")
        self.assertEqual(pol["system0_rule_candidates"][0]["command"], "npm run deploy:staging")

        # (c) CSV with escaped quotes, BOM, missing columns, NaN confidence, and short rows
        csv_path = self.tmp_dir / "edge.csv"
        csv_path.write_text(
            '\ufefftrace_id,command,value,confidence,notes,status\n'
            'csv-q1,"echo ""hello, world""",true,0.92,"contains, ""quotes""",approved\n'
            'csv-missing-cols,"pwd"\n',
            encoding="utf-8",
        )
        csv_records = cli.load_traces(csv_path)
        self.assertEqual(len(csv_records), 2)
        self.assertEqual(csv_records[0]["input_state"]["command"], 'echo "hello, world"')
        self.assertEqual(csv_records[0]["human_feedback"]["notes"], 'contains, "quotes"')
        self.assertEqual(csv_records[1]["trace_id"], "csv-missing-cols")
        self.assertEqual(csv_records[1]["input_state"]["command"], "pwd")
        self.assertEqual(csv_records[1]["prediction"]["confidence"], 0.5)


if __name__ == "__main__":
    unittest.main()
