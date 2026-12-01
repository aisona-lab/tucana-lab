# AGENTS — `tucana-lab`

Guide for coding agents working in `tucana-lab`.

## Core Invariants

1. **Zero Effect / Minimal Stack:** Keep `tucana-lab` on clean Node/TypeScript (`tsc`), Vite + React 19, and Python 3 stdlib (`python/tucana_lab_worker/cli.py`). Never re-introduce `effect`, `@effect/*`, Clerk auth, or t3code branding.
2. **Schema Parity (`v0.1.0`):** `schemas/decision-trace.schema.json` MUST remain byte-identical with `../tucana-code/schemas/decision-trace.schema.json`.
3. **Python Compatibility:** `python/tucana_lab_worker/cli.py` must run cleanly on Python 3.9+ using only the standard library (`from __future__ import annotations`, no third-party pip packages required).
4. **Zero Telemetry:** Never add outbound analytics, error-reporting beacons, or remote storage calls. Trace writes and exports stay strictly local.

## Verification Commands

```bash
corepack pnpm install
corepack pnpm run build
corepack pnpm run typecheck
corepack pnpm run test
python3 python/tucana_lab_worker/cli.py validate-traces <path-to-decision-trace.jsonl>
```
