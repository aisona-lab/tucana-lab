<p align="center">
  <img src="./assets/tucana-hero.svg" alt="Tucana Lab — Constellation to Geometric Toucan" width="100%" />
</p>

<h1 align="center">Tucana Lab</h1>

<p align="center">
  <strong>Local-first calibration, Active Learning, and zero-training policy promotion for AI safety decisions.</strong><br/>
  Stop guessing if your System 1 guardrails are overconfident. Measure, label, and promote in 60 seconds.
</p>

<p align="center">
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square" alt="License: MIT" /></a>
  <img src="https://img.shields.io/badge/Telemetry-Zero-1D8A5B?style=flat-square" alt="Zero Telemetry" />
  <img src="https://img.shields.io/badge/UI-React%2019-131C2E?style=flat-square" alt="React 19" />
  <img src="https://img.shields.io/badge/Worker-Python%203%20Stdlib-E5C56B?style=flat-square" alt="Python 3 Stdlib" />
  <a href="https://github.com/aisona-lab/tucana-code"><img src="https://img.shields.io/badge/Companion-Tucana%20Code-6A93B8?style=flat-square" alt="Tucana Code" /></a>
</p>

<p align="center">
  <a href="#60-second-quickstart">Quickstart</a> •
  <a href="#why-tucana-lab">Why Tucana Lab</a> •
  <a href="#closed-loop-workflow">Closed-Loop Workflow</a> •
  <a href="#zero-dependency-python-worker-cli">Python Worker CLI</a> •
  <a href="#contract--verification">Contract &amp; Tests</a>
</p>

---

**Confidence scores from LLMs lie.** A small model can output `0.95` confidence on a destructive shell command and `0.51` on `git status`.

**Tucana Lab** is the visual companion workbench to [**Tucana Code (`aisona-lab/tucana-code`)**](https://github.com/aisona-lab/tucana-code): inspect `decision-trace.jsonl` locally, quantify true calibration (**ECE**, **Brier Score**, **10-bin Reliability Diagram**), review only the highest-uncertainty edge cases in an **Active Learning** queue, and promote human-verified rules straight back into `<1 ms` deterministic **System 0** policies — **with zero cloud accounts and zero GPU training required**.

---

## Why Tucana Lab?

* **Honest Calibration Metrics:** Computes Expected Calibration Error (ECE), Brier Score, Empirical Accuracy, and a 10-bin SVG Reliability Diagram from reviewed traces (`—` when `0 reviewed`, while computing global `Avg Conf` honestly across all loaded traces).
* **Immutable Traces, Append-Only Feedback:** `decision-trace.jsonl` is strictly read-only. Human decisions append to a sibling `feedback.jsonl` (`approved` / `overridden` / `corrected_label` with last-write-wins semantics).
* **Keyboard-First Active Learning:** Triage uncertainty-sorted edge cases in seconds: `A` Approve · `O` Override · `S` Skip · `J`/`K` Next/Previous.
* **Zero-Training Policy Promotion Modal:** Preview recommended `Noul` confidence thresholds (`auto_allow_min`, `auto_block_max`) and selectively approve exact-match (`match_type: "exact"`) `System 0` rules before writing `policy-calibration.json` to `~/.tucana-code/`.
* **One-Click Fine-Tune Dataset Export:** Export reviewed examples into clean chat-style SFT `.jsonl` ready for Qwen, Llama, or Mistral fine-tuning.
* **Tucana Light (Paper) & Tucana Space + EN/ES:** Warm high-legibility Paper default with instant segmented controls (`Light | Space`, `EN | ES`).
* **Zero Cloud, Zero Effect:** Pure Node/TypeScript HTTP server (`3774`), React 19 UI, and zero-dependency Python 3 stdlib worker (`python/tucana_lab_worker`).

---

## 60-Second Quickstart

Requires **Node.js `>=22.16.0`**, **pnpm** (via `corepack`), and **Python 3**.

```bash
git clone https://github.com/aisona-lab/tucana-lab.git
cd tucana-lab
corepack pnpm install
corepack pnpm run build
corepack pnpm run start
# Open http://127.0.0.1:3774
```

For hot-reloaded UI + server development:

```bash
corepack pnpm run dev
# API server: http://127.0.0.1:3774
# Web UI:     http://127.0.0.1:5734
```

By default, Tucana Lab opens `TUCANA_TRACE_FILE` or `~/.tucana-code/traces/decision-trace.jsonl`, or you can load any `.jsonl` / `.csv` trace file directly from the UI bar.

---

## Closed-Loop Workflow

```mermaid
flowchart LR
  T["decision-trace.jsonl<br/>(Immutable, Read-Only)"] --> L["Tucana Lab UI<br/>(http://127.0.0.1:3774)"]
  L -- "A / O / J / K" --> FB["feedback.jsonl<br/>(Append-Only Human Labels)"]
  FB --> Cal["Python Worker<br/>(ECE / Brier / 10-Bin Reliability)"]
  Cal --> Preview["Selective Policy Preview Modal<br/>(Exact-Match Candidates)"]
  Preview -- "Write policy-calibration.json" --> Code["Tucana Code<br/>(&lt;1 ms Instant System 0 Upgrade)"]
  FB -- "Export SFT JSONL" --> SFT["finetune.jsonl<br/>(Qwen / Llama / Mistral)"]
```

<p align="center">
  <img src="./assets/tucana-transformation.svg" alt="Tucana System 1 Logo Transformation — Origin, Vortex, Assemblage, The Tucana" width="100%" />
</p>

Every uncertainty-sorted human review turns chaotic raw agent traces into calibrated, deterministic System 0 instincts.

---

## Zero-Dependency Python Worker CLI

Every calculation in Tucana Lab is backed by a pure Python 3 stdlib CLI (`python/tucana_lab_worker/cli.py`) you can run standalone in CI or scripts:

```bash
# Validate trace records against the v0.1.0 schema
python3 python/tucana_lab_worker/cli.py validate-traces ~/.tucana-code/traces/decision-trace.jsonl

# Compute ECE, Brier score, and accuracy (joining sibling feedback.jsonl)
python3 python/tucana_lab_worker/cli.py calibration-metrics ~/.tucana-code/traces/decision-trace.jsonl --bins 10

# Inspect reliability bins
python3 python/tucana_lab_worker/cli.py reliability-bins ~/.tucana-code/traces/decision-trace.jsonl --bins 10

# Preview or export policy-calibration.json
python3 python/tucana_lab_worker/cli.py export-policy ~/.tucana-code/traces/decision-trace.jsonl --out ~/.tucana-code/policy-calibration.json

# Export reviewed examples as SFT JSONL
python3 python/tucana_lab_worker/cli.py export-finetune ~/.tucana-code/traces/decision-trace.jsonl --only-reviewed --out finetune.jsonl
```

---

## Contract & Verification

Tucana Lab shares strict `v0.1.0` JSON Schemas ([`decision-trace.schema.json`](./schemas/decision-trace.schema.json), [`feedback.schema.json`](./schemas/feedback.schema.json), [`policy-calibration.schema.json`](./schemas/policy-calibration.schema.json)) and `packages/jev-core` parity with [**Tucana Code**](https://github.com/aisona-lab/tucana-code).

```bash
corepack pnpm run typecheck
corepack pnpm run build
python3 -m unittest discover -s python/tests -v
corepack pnpm run test
node --test tests/e2e-loop.test.mjs
node scripts/verify-contract-parity.mjs
```

---

<p align="center">
  Pair <strong>Tucana Lab</strong> with <a href="https://github.com/aisona-lab/tucana-code"><strong>aisona-lab/tucana-code</strong></a> for the complete local-first agent safety loop.<br/>
  MIT Licensed · Zero Telemetry · Zero Cloud Lock-In
</p>
