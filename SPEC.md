# SPEC — `tucana-lab` (v0.1.0)

`tucana-lab` is the **local-first calibration, evaluation, and active-learning workbench** for System 1 primitives (`Noul`, `Choice`, `Score`, `Box`) emitted by [`tucana-code`](../tucana-code) or external harnesses.

## 1. Architecture (Clean Option B — Zero Effect)

- **Workspace:** Pure Node/TypeScript + React 19 + Python 3 stdlib worker (`$0` infra, local-only, MIT licensed).
- **Server (`apps/server`, `@tucana/lab-server`, port `3774`):** Zero-framework Node HTTP server (`node:http` + `node:child_process`) serving `/api/*` endpoints and bundled `apps/web/dist` static assets, persisting human reviews to append-only sibling `feedback.jsonl` files without mutating `decision-trace.jsonl`.
- **Web (`apps/web`, `@tucana/lab-web`, port `5734` in dev):** Lightweight Vite + React 19 + TypeScript UI featuring:
  1. **Traces & Loader** — Load local `.jsonl` files, inspect System 0 / System 1 verdicts, latency, and USD spend.
  2. **Calibration** — Live Expected Calibration Error (ECE), Brier score, and an SVG Reliability Diagram across confidence bins.
  3. **Active Learning** — Uncertainty-sorted review queue (`A` approve, `O` override, `S` skip, `J`/`K` navigate) + one-click fine-tune JSONL export.
- **Scientific Worker (`python/tucana_lab_worker/cli.py`):** Stdlib-only Python CLI (`validate-traces`, `calibration-metrics`, `reliability-bins`, `export-finetune`).
- **Shared Contract (`@tucana/jev-core` + `schemas/decision-trace.schema.json`):** Byte-identical `v0.1.0` schema shared with `tucana-code`.

## 2. Out of Scope (v0.1.0)

- No Effect 4 runtime, no t3code fork baggage, no cloud database, no outbound telemetry.
- Live cloud training orchestration is externalized; `tucana-lab` exports clean chat JSONL datasets locally.
