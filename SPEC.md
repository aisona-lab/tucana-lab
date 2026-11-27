# SPEC.md — Tucana Lab (`MVP v0.1` Alcance Congelado)

> **Contrato de alcance para `/Users/carlos/Tucana/tucana-lab`**. Ninguna funcionalidad fuera de la sección **IN** puede agregarse antes de completar y verificar `v0.1`.

---

## 1. Definición del Producto

Plano de control open-source y local-first para **Machine Learning con modelos Sistema 1 (`Jev` / `kev`)**: diseñar decisiones tipadas, medir calibración real, curar datasets con *Active Learning* y orquestar experimentos en Git Worktrees.

* **Licencia:** MIT desde el commit 0.
* **Coste de infraestructura para el creador:** \$0 (local-first, SQLite + worker Python `uv` local).
* **Contrato puente compartido:** [`schemas/decision-trace.schema.json`](./schemas/decision-trace.schema.json) (`schema_version: "0.1.0"`).

---

## 2. ✅ IN — Entra en MVP v0.1

| # | Módulo | Qué hace exactamente | Criterio de "Terminado" |
| :--- | :--- | :--- | :--- |
| **1** | **Núcleo Control Plane ML** | Base Tucana (UI React + SQLite + Git Worktrees para aislar experimentos/rubrics) + **Worker Python (`uv`)** invocado como subproceso para métricas científicas y exportación de datasets. | Levanta UI local y ejecuta un runner Python aislado sin configuración manual compleja. |
| **2** | **Estudio de Primitivas Sistema 1** | Editor visual y versionado para crear esquemas `Noul`, `Choice`, `Score` y `Box`, con pruebas unitarias instantáneas sobre ejemplos individuales. | Puedes crear un esquema, ejecutarlo contra Jev/`kev` y ver latencia + distribución de probabilidades. |
| **3** | **Batch Eval & Arena Comparativa** | Importa CSV, JSONL o directamente `decision-trace.jsonl` de `tucana-code` y ejecuta evaluaciones en paralelo comparando **Jev vs. `kev`/Qwen local vs. LLM clásico** (precisión, latencia p50/p95 y coste). | Tabla comparativa reproducible guardada en SQLite por experimento. |
| **4** | **Panel de Calibración ML Real** | Calcula y grafica **ECE (Expected Calibration Error)**, **Brier Score**, curva de confiabilidad (*reliability diagram*) y matriz de confusión sobre los resultados del batch. | Gráfica interactiva generada desde resultados reales de evaluación. |
| **5** | **Bandeja de *Active Learning* + Export Fine-Tuning** | Filtra automáticamente registros en zona incierta (ej. probabilidad `0.35–0.65`) para etiquetado humano rápido con atajos de teclado, y exporta dataset curado (`JSONL`/`Parquet`) listo para entrenar modelos pequeños (`kev` / LoRA / `JevAny`). | Revisas 20 casos dudosos en `<2 min` y exportas el dataset listo para entrenamiento. |

---

## 3. ❌ OUT — Prohibido en MVP v0.1

* Entrenamiento distribuido multi-GPU en la nube o integración con Kubernetes/Slurm.
* Clon completo de MLflow / Weights & Biases (solo métricas y trazas de Sistema 1 / evals).
* SaaS multi-usuario, autenticación o pagos.
* Pipelines pesados de audio/video (`v0.1` soporta texto, JSON estructurado e imágenes ligeras para `Box`).
