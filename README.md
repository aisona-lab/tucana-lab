# tucana-lab

> Local-first evaluation, calibration (ECE / Brier), active learning, and fine-tune dataset export workbench for System 1 AI decisions.

Part of the **Tucana Suite** alongside [`tucana-code`](../tucana-code), sharing `schemas/decision-trace.schema.json` (`v0.1.0`). MIT licensed, zero telemetry, zero cloud dependencies.

## Features (v0.1.0)

- **Trace Loader & Inspector:** Open any `decision-trace.jsonl` produced by `tucana-code` (defaults to `TUCANA_TRACE_FILE` or `~/.tucana-code/traces/decision-trace.jsonl`).
- **Calibration Workbench:** Computes Brier score, Expected Calibration Error (ECE), accuracy, and renders a 10-bin **Reliability Diagram**.
- **Active Learning Queue:** Sorts unreviewed traces by uncertainty so you label the highest-leverage edge cases first (`A` Approve, `O` Override, `S` Skip, `J`/`K` next/prev) with append-only `feedback.jsonl` persistence (keeping `decision-trace.jsonl` immutable).
- **Policy & Fine-Tune Export:** Export calibrated thresholds and human-approved `System 0` rules to `policy-calibration.json`, or export chat-style SFT JSONL datasets (`messages` + `metadata`) ready for Qwen / Llama / Mistral fine-tuning.

## Quickstart

```bash
corepack pnpm install
corepack pnpm run build
corepack pnpm run start
# Open http://127.0.0.1:3774
```

During development:

```bash
corepack pnpm run dev
# API server: http://127.0.0.1:3774
# Web UI:     http://127.0.0.1:5734
```

### Python Worker CLI

```bash
python3 python/tucana_lab_worker/cli.py validate-traces ~/.tucana-code/traces/decision-trace.jsonl
python3 python/tucana_lab_worker/cli.py calibration-metrics ~/.tucana-code/traces/decision-trace.jsonl --bins 10
python3 python/tucana_lab_worker/cli.py reliability-bins ~/.tucana-code/traces/decision-trace.jsonl --bins 10
python3 python/tucana_lab_worker/cli.py export-finetune ~/.tucana-code/traces/decision-trace.jsonl --only-reviewed --out finetune.jsonl
```
