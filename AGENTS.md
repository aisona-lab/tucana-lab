# AGENTS.md — Reglas para Agentes de Desarrollo (`tucana-lab`)

Este repositorio (`/Users/carlos/Tucana/tucana-lab`) implementa **Tucana Lab**, un plano de control local-first para Machine Learning con **Sistema 1 (`Jev` / `kev`)**.

---

## 1. Reglas de Alcance (Anti-Scope Creep)

1. **Contrato congelado:** Antes de implementar una feature, verifica que pertenezca a los **5 módulos IN** de [`SPEC.md`](./SPEC.md). Si cae en la sección **OUT** (entrenamiento multi-GPU en la nube, clon generalista de MLflow/W&B, SaaS/pagos, pipelines pesados de audio/video), **recházala**.
2. **Separación de dominios:** No agregues bots de Telegram ni orquestación de agentes de programación de uso general aquí; la interacción con `tucana-code` ocurre vía [`schemas/decision-trace.schema.json`](./schemas/decision-trace.schema.json).

---

## 2. Invariantes de Seguridad, Privacidad y Marca

1. **Cero Telemetría (Invariante Estricto):**
   * Prohibido reintroducir PostHog, Axiom, Sentry, endpoints de ingesta externos o envío de analíticas.
   * `apps/server/src/telemetry/AnalyticsService.ts` y `apps/server/src/telemetry/Identify.ts` deben permanecer como *no-ops* sin red.
2. **Higiene de Marca y Licencia (MIT):**
   * Conserva intactos [`LICENSE`](./LICENSE) y [`NOTICE`](./NOTICE) (incluyendo la atribución upstream a *T3 Tools Inc.*).
   * Prohibido usar nombres, logos, SVGs, favicons o dominios de `T3 Code`, `T3 Connect`, `t3.codes`, `T3Wordmark` o `@t3tools/*`. Usa el scope `@tucana/*` y la marca `Tucana Lab`.

---

## 3. Arquitectura TypeScript + Worker Python (`uv`)

* `apps/server` (`@tucana/server`, binario `tucana-lab`, puerto por defecto `3774`, estado `~/.tucana-lab`): Servidor local-first + SQLite + Git Worktrees + invocación de subprocesos Python.
* `apps/web` (`@tucana/web`, puerto dev `5734`): Estudio visual de primitivas, Arena comparativa, gráficas de calibración y bandeja de Active Learning.
* `packages/jev-core` (`@tucana/jev-core`): Tipos y adaptador unificado para `Noul`, `Choice`, `Score`, `Box`.
* `python/` (`tucana-lab-worker`): Worker científico en Python gestionado con `uv` para cálculo exacto de ECE, Brier Score, validación de trazas y exportación `JSONL`/`Parquet`.
* `schemas/decision-trace.schema.json`: Contrato puente compartido con `tucana-code`. **Cualquier cambio en este esquema debe mantenerse idéntico byte-a-byte en ambos repositorios.**

---

## 4. Verificación Obligatoria Antes de Cerrar Tareas

```bash
corepack pnpm run typecheck
corepack pnpm run build
python3 python/tucana_lab_worker/cli.py --help
```

Y verificar que el grep de telemetría/marcas siga devolviendo 0 coincidencias en código de producción.
