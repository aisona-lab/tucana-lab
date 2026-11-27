# Tucana Lab

> **Plano de control open-source y local-first para Machine Learning con modelos Sistema 1 (`Jev` / `kev`): diseñar decisiones tipadas, medir calibración real, curar datasets con Active Learning y orquestar experimentos en Git Worktrees.**

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)
[![Telemetry: Zero](https://img.shields.io/badge/Telemetry-Zero-brightgreen.svg)](#transparencia-y-cero-telemetría)

---

## Transparencia y Cero Telemetría

* **Proyecto independiente:** **Tucana Lab** es una distribución open-source bajo licencia **MIT**, no afiliada ni respaldada por *T3 Tools, Inc.* (ver [NOTICE](./NOTICE) y [LICENSE](./LICENSE)).
* **Auditado sin telemetría:** Se eliminó el 100% de ingesta analítica (PostHog), trazas cloud (Axiom / T3 Connect), cuentas alojadas (Clerk) y marcas/activos visuales externos. Todos los experimentos, métricas y datasets permanecen en tu máquina.

---

## Arquitectura en la Suite Tucana

```text
tucana-code (Decisiones Sistema 1 en producción)
    │
    ▼  exporta decision-trace.jsonl
schemas/decision-trace.schema.json
    │
    ▼  importa en tucana-lab (Batch Eval + Calibración + Active Learning)
tucana-lab (apps/server + apps/web + packages/jev-core + python/ uv worker)
```

---

## Pilares MVP v0.1

1. **Núcleo Control Plane ML:** UI React + SQLite + Git Worktrees para aislar experimentos y rubrics + worker científico en Python (`uv`) en [`python/`](./python/).
2. **Estudio de Primitivas Sistema 1 (`packages/jev-core`):** Editor visual y versionado para esquemas `Noul`, `Choice`, `Score` y `Box` con ejecución instantánea y distribución de probabilidades.
3. **Batch Eval & Arena Comparativa:** Importa CSV, JSONL o `decision-trace.jsonl` de `tucana-code` y compara **Jev vs. `kev`/Qwen local vs. LLM clásico** (precisión, latencia p50/p95 y coste).
4. **Panel de Calibración ML Real:** Calcula y grafica **ECE (Expected Calibration Error)**, **Brier Score**, curva de confiabilidad (*reliability diagram*) y matriz de confusión.
5. **Bandeja de *Active Learning* + Export Fine-Tuning:** Filtra registros en zona incierta (p. ej. probabilidad `0.35–0.65`) para etiquetado rápido por teclado y exporta dataset curado (`JSONL`/`Parquet`) para entrenar modelos pequeños (`kev` / LoRA / `JevAny`).

---

## Arranque Local en 60s

Requisitos: Node.js `>=22.16.0`, `corepack` (`pnpm@12.14.0`) y `uv` (Python `>=3.11`).

```bash
cd /Users/carlos/Tucana/tucana-lab
corepack pnpm install
corepack pnpm run typecheck
corepack pnpm run build

# Worker científico Python (uv / python3)
python3 python/tucana_lab_worker/cli.py --help
```

Puertos por defecto desplazados (`3774` server / `5734` web) y estado en `~/.tucana-lab` para ejecutarse en paralelo con `tucana-code` sin conflictos.
