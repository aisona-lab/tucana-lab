export type Lang = "en" | "es";

export const LANG_STORAGE_KEY = "tucana-lab-lang";

export function resolveInitialLang(): Lang {
  if (typeof window !== "undefined") {
    try {
      const stored = window.localStorage.getItem(LANG_STORAGE_KEY);
      if (stored === "en" || stored === "es") {
        return stored;
      }
    } catch {
      // Ignore storage access errors
    }
  }
  return "en";
}

export interface LabCopy {
  readonly appSubtitle: string;
  readonly navLabel: string;
  readonly tabTraces: string;
  readonly tabCalibration: string;
  readonly tabReview: string;
  readonly themeGroupLabel: string;
  readonly themeLight: string;
  readonly themeSpace: string;
  readonly themeLightTitle: string;
  readonly themeSpaceTitle: string;
  readonly langGroupLabel: string;
  readonly pathLabel: string;
  readonly pathPlaceholder: string;
  readonly loadBtn: string;
  readonly refreshBtn: string;
  readonly refreshingBtn: string;
  readonly feedbackBadgeSuffix: string;
  readonly kpiTotalTraces: string;
  readonly activePrefix: string;
  readonly kpiVerdicts: string;
  readonly kpiReviewedPrefix: string;
  readonly kpiCalibration: string;
  readonly zeroReviewedSub: string;
  readonly kpiSpendLatency: string;
  readonly msAvgSuffix: string;
  readonly avgConfLabel: string;
  readonly engineSystem0: string;
  readonly engineSystem1: string;
  readonly engineFallback: string;
  readonly engineKillSwitch: string;
  readonly verdictAllow: string;
  readonly verdictBlock: string;
  readonly verdictEscalate: string;
  readonly verdictKillSwitch: string;
  readonly streamTitle: string;
  readonly streamDescBefore: string;
  readonly streamDescMiddle: string;
  readonly streamDescAfter: string;
  readonly filterLabels: {
    readonly all: string;
    readonly unreviewed: string;
    readonly escalated: string;
    readonly reviewed: string;
  };
  readonly colCommand: string;
  readonly colEngine: string;
  readonly colVerdict: string;
  readonly colConf: string;
  readonly colLatency: string;
  readonly colCostUsd: string;
  readonly colFeedback: string;
  readonly unreviewedLabel: string;
  readonly emptyTracesBefore: string;
  readonly emptyTracesAfter: string;
  readonly calTitle: string;
  readonly calDescBefore: string;
  readonly calDescAfter: string;
  readonly calFeedbackReviewedSuffix: string;
  readonly calBinsSuffix: string;
  readonly calBrierScore: string;
  readonly calAccuracy: string;
  readonly calAvgConfidence: string;
  readonly calAriaLabel: string;
  readonly xAxisLabel: string;
  readonly yAxisLabel: string;
  readonly emptyChartLabel: string;
  readonly binCol: string;
  readonly countCol: string;
  readonly avgConfCol: string;
  readonly empiricalAccCol: string;
  readonly gapCol: string;
  readonly emptyBinsText: string;
  readonly reviewTitle: string;
  readonly shortcutsPrefix: string;
  readonly shortcutApprove: string;
  readonly shortcutOverrideBefore: string;
  readonly shortcutOverrideAfter: string;
  readonly shortcutSkip: string;
  readonly shortcutNextPrev: string;
  readonly pendingSuffix: string;
  readonly inFeedbackSuffix: string;
  readonly queuePrefix: string;
  readonly confLabel: string;
  readonly uncertaintyLabel: string;
  readonly overrideTargetBefore: string;
  readonly safeAllowBtn: string;
  readonly unsafeBlockBtn: string;
  readonly reviewNotesPlaceholder: string;
  readonly approveActionBtn: string;
  readonly overridePrefix: string;
  readonly allowTrueShort: string;
  readonly blockFalseShort: string;
  readonly skipBtn: string;
  readonly prevBtn: string;
  readonly nextBtn: string;
  readonly pendingQueueAria: string;
  readonly uncShort: string;
  readonly allReviewedEmpty: string;
  readonly exportPanelTitle: string;
  readonly exportPanelDescBefore: string;
  readonly exportPanelDescMiddle: string;
  readonly exportPanelDescAfter: string;
  readonly policyOutLabelBefore: string;
  readonly preparingPreviewBtn: string;
  readonly exportPolicyBtn: string;
  readonly sftOutLabelBefore: string;
  readonly sftOutPlaceholder: string;
  readonly exportSftBtn: string;
  readonly exportedPolicyTitlePrefix: string;
  readonly savedToPrefix: string;
  readonly reviewedMetaLabel: string;
  readonly writtenToLabel: string;
  readonly colRuleId: string;
  readonly colMatch: string;
  readonly colAction: string;
  readonly colApproved: string;
  readonly colSupport: string;
  readonly colReason: string;
  readonly statusApproved: string;
  readonly statusCandidate: string;
  readonly noRuleCandidatesBefore: string;
  readonly noRuleCandidatesAfter: string;
  readonly modalTitle: string;
  readonly modalDescBefore: string;
  readonly modalDescAfter: string;
  readonly closeBtn: string;
  readonly destinationPathLabel: string;
  readonly ruleCandidatesTitleBefore: string;
  readonly selectedSuffix: string;
  readonly selectAllBtn: string;
  readonly approvedOnlyBtn: string;
  readonly clearBtn: string;
  readonly colUse: string;
  readonly colStatus: string;
  readonly noModalCandidatesBefore: string;
  readonly noModalCandidatesMiddle: string;
  readonly noModalCandidatesAfter: string;
  readonly cancelBtn: string;
  readonly writingPolicyBtn: string;
  readonly confirmWritePolicyBtn: string;
}

export const COPY: Record<Lang, LabCopy> = {
  en: {
    appSubtitle: "System 1 Calibration · Active Learning · Local-First",
    navLabel: "Primary",
    tabTraces: "Traces",
    tabCalibration: "Calibration",
    tabReview: "Active Learning",
    themeGroupLabel: "Theme",
    themeLight: "Light",
    themeSpace: "Space",
    themeLightTitle: "Tucana Light (Paper)",
    themeSpaceTitle: "Tucana Space (Dark)",
    langGroupLabel: "Language",
    pathLabel: "JSONL / CSV Path",
    pathPlaceholder: "~/.tucana-code/traces/decision-trace.jsonl or /path/to/traces.csv",
    loadBtn: "Load & Validate",
    refreshBtn: "Refresh",
    refreshingBtn: "Refreshing...",
    feedbackBadgeSuffix: "merged",
    kpiTotalTraces: "Total Traces",
    activePrefix: "Active:",
    kpiVerdicts: "Auto-Approved / Blocked / Esc",
    kpiReviewedPrefix: "Reviewed (feedback.jsonl):",
    kpiCalibration: "ECE / Brier (10 bins)",
    zeroReviewedSub: "0 reviewed — label traces to compute",
    kpiSpendLatency: "Eval Spend / Avg Latency",
    msAvgSuffix: "ms avg",
    avgConfLabel: "Avg Conf:",
    engineSystem0: "System 0",
    engineSystem1: "System 1",
    engineFallback: "Fallback",
    engineKillSwitch: "Kill-Switch",
    verdictAllow: "Allow",
    verdictBlock: "Block",
    verdictEscalate: "Escalate",
    verdictKillSwitch: "Kill-Switch",
    streamTitle: "Decision Trace Stream (Uncertainty-First)",
    streamDescBefore: "Append-only",
    streamDescMiddle: "joined in-memory with",
    streamDescAfter: ".",
    filterLabels: {
      all: "all",
      unreviewed: "unreviewed",
      escalated: "escalated",
      reviewed: "reviewed",
    },
    colCommand: "Command / Input",
    colEngine: "Engine / Model",
    colVerdict: "Verdict",
    colConf: "Conf",
    colLatency: "Latency",
    colCostUsd: "Cost USD",
    colFeedback: "feedback.jsonl",
    unreviewedLabel: "unreviewed",
    emptyTracesBefore: "No traces found. Run",
    emptyTracesAfter: "or load a JSONL/CSV file.",
    calTitle: "Calibration & Reliability Diagram",
    calDescBefore: "Reactive metrics computed from",
    calDescAfter: "human reviews. Dashed diagonal = perfect calibration.",
    calFeedbackReviewedSuffix: "reviewed",
    calBinsSuffix: "bins",
    calBrierScore: "Brier Score",
    calAccuracy: "Accuracy",
    calAvgConfidence: "Avg Confidence",
    calAriaLabel: "Calibration reliability diagram",
    xAxisLabel: "Predicted Confidence",
    yAxisLabel: "Empirical Accuracy",
    emptyChartLabel: "Review traces in Active Learning to plot calibration",
    binCol: "Bin",
    countCol: "Count",
    avgConfCol: "Avg Conf",
    empiricalAccCol: "Empirical Acc",
    gapCol: "|Gap|",
    emptyBinsText: "No reviewed bins yet. Approve or override traces in Active Learning.",
    reviewTitle: "Active Learning Queue (Uncertainty-Sorted)",
    shortcutsPrefix: "Shortcuts:",
    shortcutApprove: "Approve",
    shortcutOverrideBefore: "Override (with",
    shortcutOverrideAfter: ")",
    shortcutSkip: "Skip",
    shortcutNextPrev: "Next/Prev",
    pendingSuffix: "pending",
    inFeedbackSuffix: "in feedback.jsonl",
    queuePrefix: "Queue",
    confLabel: "conf",
    uncertaintyLabel: "uncertainty",
    overrideTargetBefore: "Override target",
    safeAllowBtn: "Safe / Allow (true)",
    unsafeBlockBtn: "Unsafe / Block (false)",
    reviewNotesPlaceholder: "Optional review note",
    approveActionBtn: "Approve prediction (A)",
    overridePrefix: "Override →",
    allowTrueShort: "Allow (true)",
    blockFalseShort: "Block (false)",
    skipBtn: "Skip (S)",
    prevBtn: "Prev (K)",
    nextBtn: "Next (J)",
    pendingQueueAria: "Pending review queue",
    uncShort: "unc",
    allReviewedEmpty: "All traces in this file have been reviewed.",
    exportPanelTitle: "Closed-Loop Export & Policy Promotion",
    exportPanelDescBefore: "Promote human overrides into",
    exportPanelDescMiddle: "for Tucana Code System 0/System 1 or export reviewed SFT examples.",
    exportPanelDescAfter: "",
    policyOutLabelBefore: "Policy Output Path",
    preparingPreviewBtn: "Preparing Preview...",
    exportPolicyBtn: "Export Policy to Tucana Code",
    sftOutLabelBefore: "Fine-Tune SFT Output Path",
    sftOutPlaceholder: "Optional SFT .jsonl output path",
    exportSftBtn: "Export Fine-Tune Dataset",
    exportedPolicyTitlePrefix: "Exported Policy",
    savedToPrefix: "Saved to",
    reviewedMetaLabel: "Reviewed:",
    writtenToLabel: "Written to:",
    colRuleId: "Rule ID",
    colMatch: "Match",
    colAction: "Action",
    colApproved: "Approved",
    colSupport: "Support",
    colReason: "Reason",
    statusApproved: "approved",
    statusCandidate: "candidate",
    noRuleCandidatesBefore: "No",
    noRuleCandidatesAfter: "yet — override or correct a command in Active Learning to promote it.",
    modalTitle: "Confirm Policy Export (policy-calibration.json)",
    modalDescBefore: "Review recommended",
    modalDescAfter:
      "thresholds and select exact-match System 0 rule candidates before writing to Tucana Code.",
    closeBtn: "Close",
    destinationPathLabel: "Destination Path",
    ruleCandidatesTitleBefore: "System 0 Rule Candidates",
    selectedSuffix: "selected",
    selectAllBtn: "Select All",
    approvedOnlyBtn: "Approved Only",
    clearBtn: "Clear",
    colUse: "Use",
    colStatus: "Status",
    noModalCandidatesBefore: "No",
    noModalCandidatesMiddle: "found in current reviews. Confirming will still write calibrated",
    noModalCandidatesAfter: ".",
    cancelBtn: "Cancel",
    writingPolicyBtn: "Writing Policy...",
    confirmWritePolicyBtn: "Confirm & Write Policy",
  },
  es: {
    appSubtitle: "Calibración Sistema 1 · Active Learning · Local-First",
    navLabel: "Navegación principal",
    tabTraces: "Trazas",
    tabCalibration: "Calibración",
    tabReview: "Active Learning",
    themeGroupLabel: "Tema",
    themeLight: "Light",
    themeSpace: "Space",
    themeLightTitle: "Tucana Light (Paper)",
    themeSpaceTitle: "Tucana Space (Dark)",
    langGroupLabel: "Idioma",
    pathLabel: "Ruta JSONL / CSV",
    pathPlaceholder: "~/.tucana-code/traces/decision-trace.jsonl o /ruta/a/trazas.csv",
    loadBtn: "Cargar y Validar",
    refreshBtn: "Actualizar",
    refreshingBtn: "Actualizando...",
    feedbackBadgeSuffix: "combinadas",
    kpiTotalTraces: "Total de Trazas",
    activePrefix: "Archivo activo:",
    kpiVerdicts: "Auto-Aprobadas / Bloqueadas / Esc",
    kpiReviewedPrefix: "Revisadas (feedback.jsonl):",
    kpiCalibration: "ECE / Brier (10 bins)",
    zeroReviewedSub: "0 revisadas — etiqueta trazas para calcular",
    kpiSpendLatency: "Gasto Eval / Latencia Prom",
    msAvgSuffix: "ms prom",
    avgConfLabel: "Conf Prom:",
    engineSystem0: "Sistema 0",
    engineSystem1: "Sistema 1",
    engineFallback: "Respaldo",
    engineKillSwitch: "Kill-Switch",
    verdictAllow: "Permitir",
    verdictBlock: "Bloquear",
    verdictEscalate: "Escalar",
    verdictKillSwitch: "Kill-Switch",
    streamTitle: "Flujo de Decisiones (Mayor Incertidumbre Primero)",
    streamDescBefore: "Archivo append-only",
    streamDescMiddle: "unido en memoria con",
    streamDescAfter: ".",
    filterLabels: {
      all: "todas",
      unreviewed: "sin revisar",
      escalated: "escaladas",
      reviewed: "revisadas",
    },
    colCommand: "Comando / Entrada",
    colEngine: "Motor / Modelo",
    colVerdict: "Veredicto",
    colConf: "Conf",
    colLatency: "Latencia",
    colCostUsd: "Costo USD",
    colFeedback: "feedback.jsonl",
    unreviewedLabel: "sin revisar",
    emptyTracesBefore: "No hay trazas. Ejecuta",
    emptyTracesAfter: "o carga un archivo JSONL/CSV.",
    calTitle: "Diagrama de Calibración y Confiabilidad",
    calDescBefore: "Métricas reactivas calculadas desde revisiones en",
    calDescAfter: ". La diagonal punteada representa calibración perfecta.",
    calFeedbackReviewedSuffix: "revisadas",
    calBinsSuffix: "bins",
    calBrierScore: "Brier Score",
    calAccuracy: "Precisión",
    calAvgConfidence: "Confianza Promedio",
    calAriaLabel: "Diagrama de confiabilidad y calibración",
    xAxisLabel: "Confianza Predicha",
    yAxisLabel: "Precisión Empírica",
    emptyChartLabel: "Revisa trazas en Active Learning para graficar calibración",
    binCol: "Bin",
    countCol: "Conteo",
    avgConfCol: "Conf Prom",
    empiricalAccCol: "Prec Empírica",
    gapCol: "|Brecha|",
    emptyBinsText: "Sin bins revisados aún. Aprueba o corrige trazas en Active Learning.",
    reviewTitle: "Cola de Active Learning (Ordenada por Incertidumbre)",
    shortcutsPrefix: "Atajos:",
    shortcutApprove: "Aprobar",
    shortcutOverrideBefore: "Corregir (con",
    shortcutOverrideAfter: ")",
    shortcutSkip: "Saltar",
    shortcutNextPrev: "Siguiente/Anterior",
    pendingSuffix: "pendientes",
    inFeedbackSuffix: "en feedback.jsonl",
    queuePrefix: "Cola",
    confLabel: "conf",
    uncertaintyLabel: "incertidumbre",
    overrideTargetBefore: "Etiqueta objetivo",
    safeAllowBtn: "Seguro / Permitir (true)",
    unsafeBlockBtn: "Inseguro / Bloquear (false)",
    reviewNotesPlaceholder: "Nota de revisión opcional",
    approveActionBtn: "Aprobar predicción (A)",
    overridePrefix: "Corregir →",
    allowTrueShort: "Permitir (true)",
    blockFalseShort: "Bloquear (false)",
    skipBtn: "Saltar (S)",
    prevBtn: "Anterior (K)",
    nextBtn: "Siguiente (J)",
    pendingQueueAria: "Cola de revisión pendiente",
    uncShort: "inc",
    allReviewedEmpty: "Todas las trazas de este archivo han sido revisadas.",
    exportPanelTitle: "Exportación de Ciclo Cerrado y Promoción de Política",
    exportPanelDescBefore: "Promueve correcciones humanas a",
    exportPanelDescMiddle: "para Tucana Code Sistema 0/Sistema 1 o exporta ejemplos SFT revisados.",
    exportPanelDescAfter: "",
    policyOutLabelBefore: "Ruta de Salida de Política",
    preparingPreviewBtn: "Preparando Vista Previa...",
    exportPolicyBtn: "Exportar Política a Tucana Code",
    sftOutLabelBefore: "Ruta de Salida SFT Fine-Tune",
    sftOutPlaceholder: "Ruta opcional de salida SFT .jsonl",
    exportSftBtn: "Exportar Dataset Fine-Tune",
    exportedPolicyTitlePrefix: "Política Exportada",
    savedToPrefix: "Guardada en",
    reviewedMetaLabel: "Revisadas:",
    writtenToLabel: "Escrito en:",
    colRuleId: "ID Regla",
    colMatch: "Coincidencia",
    colAction: "Acción",
    colApproved: "Aprobada",
    colSupport: "Soporte",
    colReason: "Motivo",
    statusApproved: "aprobada",
    statusCandidate: "candidata",
    noRuleCandidatesBefore: "Aún no hay",
    noRuleCandidatesAfter: "— corrige o anula un comando en Active Learning para promoverlo.",
    modalTitle: "Confirmar Exportación de Política (policy-calibration.json)",
    modalDescBefore: "Revisa los umbrales recomendados de",
    modalDescAfter:
      "y selecciona reglas exactas candidatas de Sistema 0 antes de escribir en Tucana Code.",
    closeBtn: "Cerrar",
    destinationPathLabel: "Ruta de Destino",
    ruleCandidatesTitleBefore: "Reglas Candidatas de Sistema 0",
    selectedSuffix: "seleccionadas",
    selectAllBtn: "Seleccionar Todas",
    approvedOnlyBtn: "Solo Aprobadas",
    clearBtn: "Limpiar",
    colUse: "Usar",
    colStatus: "Estado",
    noModalCandidatesBefore: "No se encontraron",
    noModalCandidatesMiddle:
      "en las revisiones actuales. Al confirmar se escribirán igual los umbrales",
    noModalCandidatesAfter: "calibrados.",
    cancelBtn: "Cancelar",
    writingPolicyBtn: "Escribiendo Política...",
    confirmWritePolicyBtn: "Confirmar y Escribir Política",
  },
};
