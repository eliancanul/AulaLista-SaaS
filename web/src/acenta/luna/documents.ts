/**
 * Derivaciones puras, exportación en texto plano e impresión en hoja carta blanca
 * para la Ficha de grupo de zona (#160) y el Informe de rezago (#161).
 *
 * Reglas de Spec 0016:
 * - Documentos sin marca (#162): cero menciones de Acenta o AulaLista en texto, título o HTML.
 * - Privacidad: USAER/BAP excluido por defecto; solo se incluye si la docente lo activa explícitamente.
 * - Decisión 7: los niveles cualitativos 1–4 nunca se convierten automáticamente en calificaciones 5–10.
 * - Cada dato del informe indica explícitamente de dónde salió.
 */

import {
  FIELDS,
  attendanceStatusOf,
  attendanceTotals,
  byList,
  clampRange,
  daysIn,
  enrolledOn,
  fieldAverages,
  formatGroupLabel,
  formatLong,
  inRange,
  monthName,
  monthOf,
  monthRange,
  monthsIn,
  periodName,
  periodOf,
  schoolYearRange,
  type DateRange,
  type Field,
  type GroupState,
  type MonthKey,
  type Period,
  type SisatLevel,
  type Student,
} from "../grupo";
import type {
  FichaCardPayload,
  FichaGradeRanges,
  FichaMomentId,
  FichaTriplet,
  FichaWritingManual,
  RezagoCardPayload,
} from "./types";

export const FICHA_MOMENTS: Record<
  FichaMomentId,
  {
    id: FichaMomentId;
    label: string;
    shortLabel: string;
    periodRange: string;
    cteNote: string;
    trimester: 1 | 2 | 3;
    months: number[];
  }
> = {
  m1: {
    id: "m1",
    label: "1.er momento · Octubre–noviembre",
    shortLabel: "Oct–nov",
    periodRange: "Octubre–noviembre",
    cteNote: "Se analiza en el CTE de cierre del 1.er momento",
    trimester: 1,
    months: [10, 11],
  },
  m2: {
    id: "m2",
    label: "2.º momento · Abril–mayo",
    shortLabel: "Abr–may",
    periodRange: "Abril–mayo",
    cteNote: "Se analiza en el CTE del 2.º momento",
    trimester: 2,
    months: [4, 5],
  },
  m3: {
    id: "m3",
    label: "3.er momento · Junio",
    shortLabel: "Junio",
    periodRange: "Junio",
    cteNote: "Se analiza en el CTE de cierre de ciclo",
    trimester: 3,
    months: [6],
  },
};

export interface FichaSectionTile {
  id: string;
  title: string;
  summary: string;
  source: string;
  status: "ok" | "clay" | "wait";
}

export interface FichaRiskStudent {
  studentId: string;
  listNumber: number;
  name: string;
  reasons: string[];
  suggestedSupport: string;
}

export interface FichaSisatSummary {
  esperado: number;
  enDesarrollo: number;
  requiereApoyo: number;
  /** Alumnos activos con dato capturado en Alumnos. */
  captured: number;
  /** True cuando el conteo sale de Alumnos (y no de captura manual en la tarjeta). */
  fromAlumnos: boolean;
  /** True cuando no existe captura en Alumnos ni captura manual en la tarjeta. */
  missing: boolean;
}

export interface FichaSnapshot {
  moment: (typeof FICHA_MOMENTS)[FichaMomentId];
  trimesterNumber: 1 | 2 | 3;
  trimesterLabel: string;
  schoolLabel: string;
  groupLabel: string;
  cycleLabel: string;
  cutoffDate: string;
  activeCount: number;
  girlsCount: number;
  boysCount: number;
  repeatersCount: number;
  usaerCount: number;
  bapCount: number;
  ownName: { si: number; enProceso: number; no: number };
  sisatLectura: { esperado: number; enDesarrollo: number; requiereApoyo: number };
  sisatProduccion: FichaSisatSummary;
  sisatCalculo: FichaSisatSummary;
  notebooks: { alDia: number; incompletas: number; sinTrabajo: number };
  attendanceRanges: { below60: number; between60And80: number; above80: number };
  writingCounts: {
    alfabetico: number;
    silabicoAlfabetico: number;
    silabico: number;
    presilabico: number;
  };
  /** Alumnos activos que ya cuentan con nivel de escritura registrado para el momento pedido. */
  writingCaptured: number;
  /** True cuando no existe captura para el momento pedido (ni en Alumnos ni manual en la tarjeta). */
  writingMissing: boolean;
  /** Número de alumnos activos distintos con al menos una nota de conducta (excluye bajas). */
  behaviorCount: number;
  participationCount: number;
  annexCompliancePct: number;
  /**
   * Promedio de niveles cualitativos 1–4 por campo formativo en el trimestre resuelto,
   * mostrado únicamente como apoyo para la docente (Decisión 7 de Spec 0016; nunca se convierte a 5–10).
   */
  levelAveragesByField: Record<Field, number | null>;
  riskStudents: FichaRiskStudent[];
  tiles: FichaSectionTile[];
  completedCount: number;
  totalSections: number;
}

const GAP_MARKER = "[Por completar]";

/**
 * Resuelve el trimestre que corresponde al momento CTE usando `periodOf` (#158)
 * sobre las fechas reales del momento dentro del ciclo escolar configurado.
 */
function resolveTrimesterForMoment(
  state: GroupState,
  momentId: FichaMomentId,
): { period: Period | null; n: 1 | 2 | 3; label: string; range: DateRange } {
  const sy = state.schoolYear;
  const moment = FICHA_MOMENTS[momentId];
  const syRange = schoolYearRange(sy);
  const matchingMonths = monthsIn(syRange).filter((mk) =>
    moment.months.includes(Number(mk.slice(5, 7))),
  );

  if (matchingMonths.length > 0) {
    const firstRange = monthRange(matchingMonths[0]!);
    const lastRange = monthRange(matchingMonths[matchingMonths.length - 1]!);
    const momentRange = clampRange({ start: firstRange.start, end: lastRange.end }, syRange);
    const counts = new Map<1 | 2 | 3, { period: Period; days: number }>();
    for (const day of daysIn(momentRange)) {
      const p = periodOf(day, sy);
      if (!p) continue;
      const prev = counts.get(p.n);
      counts.set(p.n, { period: p, days: (prev?.days ?? 0) + 1 });
    }
    const best = [...counts.values()].sort((a, b) => b.days - a.days || a.period.n - b.period.n)[0];
    if (best) {
      return {
        period: best.period,
        n: best.period.n,
        label: periodName(best.period.n),
        range: { start: best.period.start, end: best.period.end },
      };
    }
  }

  const todayPeriod = periodOf(state.today, sy);
  if (todayPeriod) {
    return {
      period: todayPeriod,
      n: todayPeriod.n,
      label: periodName(todayPeriod.n),
      range: { start: todayPeriod.start, end: todayPeriod.end },
    };
  }

  const fallbackN = moment.trimester;
  const fallbackPeriod = sy.periods.find((p) => p.n === fallbackN) ?? sy.periods[0] ?? null;
  return {
    period: fallbackPeriod,
    n: fallbackPeriod?.n ?? fallbackN,
    label: periodName(fallbackPeriod?.n ?? fallbackN),
    range: fallbackPeriod
      ? { start: fallbackPeriod.start, end: fallbackPeriod.end }
      : { start: sy.start, end: state.today },
  };
}

function emptyWritingManual(): FichaWritingManual {
  return { alfabetico: "", silabicoAlfabetico: "", silabico: "", presilabico: "" };
}

function writingManualFilled(w?: FichaWritingManual): boolean {
  if (!w) return false;
  return Boolean(
    w.alfabetico.trim() ||
      w.silabicoAlfabetico.trim() ||
      w.silabico.trim() ||
      w.presilabico.trim(),
  );
}

function parseManualCount(raw: string): number {
  const n = Number.parseInt(raw.trim(), 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function normalizeSubject(subject?: string): string {
  return (subject ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

function tripletFilled(t: FichaTriplet): boolean {
  return Boolean(t.apoyo.trim() || t.desarrollo.trim() || t.esperado.trim());
}

function gradeRowFilled(g: FichaGradeRanges): boolean {
  return Boolean(g.r56.trim() || g.r78.trim() || g.r910.trim());
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatNameShort(s: Student): string {
  return s.name;
}

/** Clave canónica de periodo para `rezago.set` (`^[a-z0-9_-]{1,32}$`). */
export function rezagoPeriodKey(periodLabel: string): string {
  const cleaned = periodLabel
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 32);
  return cleaned || "periodo";
}

function hydrateTriplet(raw: unknown): FichaTriplet {
  if (!raw || typeof raw !== "object") return { apoyo: "", desarrollo: "", esperado: "" };
  const obj = raw as Record<string, unknown>;
  return {
    apoyo: typeof obj.apoyo === "string" ? obj.apoyo : "",
    desarrollo: typeof obj.desarrollo === "string" ? obj.desarrollo : "",
    esperado: typeof obj.esperado === "string" ? obj.esperado : "",
  };
}

function hydrateWriting(raw: unknown): FichaWritingManual {
  if (!raw || typeof raw !== "object") return emptyWritingManual();
  const obj = raw as Record<string, unknown>;
  return {
    alfabetico: typeof obj.alfabetico === "string" ? obj.alfabetico : "",
    silabicoAlfabetico: typeof obj.silabicoAlfabetico === "string" ? obj.silabicoAlfabetico : "",
    silabico: typeof obj.silabico === "string" ? obj.silabico : "",
    presilabico: typeof obj.presilabico === "string" ? obj.presilabico : "",
  };
}

export function createInitialFichaPayload(
  state: GroupState,
  moment: FichaMomentId = "m1",
): FichaCardPayload {
  const active = state.students.filter((s) => enrolledOn(s, state.today)).sort(byList);
  const att = attendanceTotals(active, state, { start: state.schoolYear.start, end: state.today });
  const measured = att.rows.filter((r) => r.rate !== null);
  const above80 = measured.filter((r) => r.rate! > 0.8).length;
  const writingCaptured = active.filter((s) => Boolean(s.writingLevel?.[moment])).length;
  const alfabeticos = active.filter((s) => s.writingLevel?.[moment] === "alfabetico").length;
  const lecturaApoyo = active.filter((s) => s.sisat?.lectura === "requiere_apoyo").length;
  const lecturaDes = active.filter((s) => s.sisat?.lectura === "en_desarrollo").length;

  const saved = (state.fichaMoments?.[moment] ?? {}) as Record<string, unknown>;
  const emptyGrade = (): FichaGradeRanges => ({ r56: "", r78: "", r910: "" });
  const savedGrades = (saved.gradesByField && typeof saved.gradesByField === "object"
    ? saved.gradesByField
    : {}) as Record<string, Record<string, unknown>>;
  const pickGrade = (f: Field): FichaGradeRanges => {
    const g = savedGrades[f];
    if (!g || typeof g !== "object") return emptyGrade();
    return {
      r56: typeof g.r56 === "string" ? g.r56 : "",
      r78: typeof g.r78 === "string" ? g.r78 : "",
      r910: typeof g.r910 === "string" ? g.r910 : "",
    };
  };
  const gradesByField: Record<Field, FichaGradeRanges> = {
    lenguajes: pickGrade("lenguajes"),
    saberes: pickGrade("saberes"),
    etica: pickGrade("etica"),
    humano: pickGrade("humano"),
  };

  // Quien no tiene registro no cuenta como si hubiera faltado.
  const attendanceText = !measured.length
    ? ""
    : measured.length === active.length
      ? `${above80} de ${active.length} alumnos mantienen asistencia superior al 80 %`
      : `${above80} de ${measured.length} alumnos con asistencia registrada mantienen más del 80 %`;
  const writingText = writingCaptured
    ? `${alfabeticos} consolidaron el nivel alfabético de escritura (${FICHA_MOMENTS[moment].shortLabel})`
    : "";
  const defaultStrengths = [
    `${[attendanceText, attendanceText ? writingText : writingText.replace(" ", " alumnos ")].filter(Boolean).join(" y ")}.`,
    attendanceText ? "" : "Aún no hay asistencia registrada en el ciclo.",
  ]
    .filter((part) => part && part !== ".")
    .join(" ");
  const defaultOpportunities = `Fortalecer comprensión lectora (${lecturaApoyo} requieren apoyo y ${lecturaDes} están en desarrollo) y acompañar a quienes acumulan más faltas.`;

  const savedActions = (saved.actions && typeof saved.actions === "object"
    ? saved.actions
    : {}) as Record<string, unknown>;
  const savedRisk = (saved.riskSupportNotes && typeof saved.riskSupportNotes === "object"
    ? saved.riskSupportNotes
    : {}) as Record<string, unknown>;
  const riskSupportNotes: Record<string, string> = {};
  for (const [k, v] of Object.entries(savedRisk)) {
    if (typeof v === "string") riskSupportNotes[k] = v;
  }

  return {
    kind: "ficha",
    moment,
    includeUsaerbap: typeof saved.includeUsaerbap === "boolean" ? saved.includeUsaerbap : false,
    sisatProduccion: hydrateTriplet(saved.sisatProduccion),
    sisatCalculo: hydrateTriplet(saved.sisatCalculo),
    expresionOral: hydrateTriplet(saved.expresionOral),
    writingManual: {
      m1: hydrateWriting(state.fichaMoments?.m1?.writingManual),
      m2: hydrateWriting(state.fichaMoments?.m2?.writingManual),
      m3: hydrateWriting(state.fichaMoments?.m3?.writingManual),
    },
    gradesByField,
    strengths: typeof saved.strengths === "string" ? saved.strengths : defaultStrengths,
    opportunities: typeof saved.opportunities === "string" ? saved.opportunities : defaultOpportunities,
    actions: {
      aprendizaje: typeof savedActions.aprendizaje === "string" ? savedActions.aprendizaje : "",
      contexto: typeof savedActions.contexto === "string" ? savedActions.contexto : "",
      ensenanza: typeof savedActions.ensenanza === "string" ? savedActions.ensenanza : "",
    },
    riskSupportNotes,
  };
}

function resolveSisatArea(
  active: Student[],
  getter: (s: Student) => SisatLevel | undefined,
  manual: FichaTriplet,
): FichaSisatSummary {
  if (tripletFilled(manual)) {
    return {
      esperado: parseManualCount(manual.esperado),
      enDesarrollo: parseManualCount(manual.desarrollo),
      requiereApoyo: parseManualCount(manual.apoyo),
      captured: active.length,
      fromAlumnos: false,
      missing: false,
    };
  }
  let esperado = 0;
  let enDesarrollo = 0;
  let requiereApoyo = 0;
  let captured = 0;
  for (const s of active) {
    const lv = getter(s);
    if (!lv) continue;
    captured += 1;
    if (lv === "esperado") esperado += 1;
    else if (lv === "en_desarrollo") enDesarrollo += 1;
    else if (lv === "requiere_apoyo") requiereApoyo += 1;
  }
  return {
    esperado,
    enDesarrollo,
    requiereApoyo,
    captured,
    fromAlumnos: captured > 0,
    missing: captured === 0,
  };
}

function formatSisatSummaryText(s: FichaSisatSummary): string {
  if (s.missing) return GAP_MARKER;
  return `${s.esperado} esperado, ${s.enDesarrollo} en desarrollo, ${s.requiereApoyo} requiere apoyo`;
}

function formatSisatSummaryHtml(s: FichaSisatSummary): string {
  if (s.missing) return `<span class="doc-gap">${GAP_MARKER}</span>`;
  return `Esperado: ${s.esperado} · En desarrollo: ${s.enDesarrollo} · Requiere apoyo: ${s.requiereApoyo}`;
}

export function formatLevelAverageSupport(avg: number | null): string {
  return avg !== null ? `${avg.toFixed(1)} / 4` : "Sin registros";
}

export function computeFichaSnapshot(
  state: GroupState,
  payload: FichaCardPayload,
): FichaSnapshot {
  const moment = FICHA_MOMENTS[payload.moment];
  const trimester = resolveTrimesterForMoment(state, payload.moment);
  const trimesterLabel = trimester.label;
  const active = state.students.filter((s) => enrolledOn(s, state.today)).sort(byList);
  const activeIds = new Set(active.map((s) => s.id));
  const range = { start: state.schoolYear.start, end: state.today };
  const att = attendanceTotals(active, state, range);
  const attByStudent = new Map(att.rows.map((r) => [r.studentId, r]));

  const girlsCount = active.filter((s) => s.sex === "F").length;
  const boysCount = active.filter((s) => s.sex === "M").length;
  const repeatersCount = active.filter((s) => s.repeater).length;

  const usaerCount = active.filter((s) =>
    (s.usaerBap ?? "").toLowerCase().includes("usaer"),
  ).length;
  const bapCount = active.filter(
    (s) => Boolean(s.usaerBap?.trim()) && !(s.usaerBap ?? "").toLowerCase().includes("usaer"),
  ).length;

  const ownName = {
    si: active.filter((s) => s.ownName === "si").length,
    enProceso: active.filter((s) => s.ownName === "en_proceso").length,
    no: active.filter((s) => s.ownName === "no").length,
  };

  const sisatLectura = {
    esperado: active.filter((s) => s.sisat?.lectura === "esperado").length,
    enDesarrollo: active.filter((s) => s.sisat?.lectura === "en_desarrollo").length,
    requiereApoyo: active.filter((s) => s.sisat?.lectura === "requiere_apoyo").length,
  };

  // Lee sisat.escritura (Producción de textos) y sisat.calculo (Cálculo mental) directo de Alumnos (#159/#168).
  const sisatProduccion = resolveSisatArea(active, (s) => s.sisat?.escritura, payload.sisatProduccion);
  const sisatCalculo = resolveSisatArea(active, (s) => s.sisat?.calculo, payload.sisatCalculo);

  const notebooks = {
    alDia: active.filter((s) => s.notebooks === "al_dia").length,
    incompletas: active.filter((s) => s.notebooks === "incompletas").length,
    sinTrabajo: active.filter((s) => s.notebooks === "sin_trabajo").length,
  };

  let below60 = 0;
  let between60And80 = 0;
  let above80 = 0;
  for (const row of att.rows) {
    if (row.rate === null) continue; // Sin lista tomada no hay porcentaje que reportar.
    const pct = row.rate * 100;
    if (pct < 60) below60 += 1;
    else if (pct <= 80) between60And80 += 1;
    else above80 += 1;
  }

  // Estrictamente el momento pedido: nunca se toman datos de m1 cuando falta m2 o m3.
  const writingCounts = {
    alfabetico: 0,
    silabicoAlfabetico: 0,
    silabico: 0,
    presilabico: 0,
  };
  let writingCaptured = 0;
  for (const s of active) {
    const lv = s.writingLevel?.[payload.moment];
    if (!lv) continue;
    writingCaptured += 1;
    if (lv === "alfabetico") writingCounts.alfabetico += 1;
    else if (lv === "silabico_alfabetico") writingCounts.silabicoAlfabetico += 1;
    else if (lv === "silabico") writingCounts.silabico += 1;
    else if (lv === "presilabico") writingCounts.presilabico += 1;
  }

  const manualWriting = payload.writingManual?.[payload.moment];
  const hasManualWriting = writingCaptured === 0 && writingManualFilled(manualWriting);
  if (hasManualWriting && manualWriting) {
    writingCounts.alfabetico = parseManualCount(manualWriting.alfabetico);
    writingCounts.silabicoAlfabetico = parseManualCount(manualWriting.silabicoAlfabetico);
    writingCounts.silabico = parseManualCount(manualWriting.silabico);
    writingCounts.presilabico = parseManualCount(manualWriting.presilabico);
  }
  const writingMissing = writingCaptured === 0 && !hasManualWriting;

  // Conducta cuenta alumnos activos distintos con al menos una nota (excluye bajas).
  const behaviorStudentIds = new Set(
    state.behavior.filter((b) => activeIds.has(b.studentId)).map((b) => b.studentId),
  );
  const behaviorCount = behaviorStudentIds.size;
  const participationCount = state.participation.filter((p) => activeIds.has(p.studentId)).length;

  let totalDone = 0;
  let totalExpected = 0;
  for (const annex of state.annexes) {
    for (const st of active) {
      if (attendanceStatusOf(state.attendance, st.id, annex.date) === "absent") continue;
      totalExpected += 1;
      const mark = state.annexMarks.find((m) => m.annexId === annex.id && m.studentId === st.id);
      if (mark?.done !== false) totalDone += 1;
    }
  }
  const annexCompliancePct =
    totalExpected > 0 ? Math.round((totalDone / totalExpected) * 100) : 100;

  // Promedio de niveles cualitativos 1–4 por campo formativo en el trimestre resuelto (solo apoyo; Decisión 7).
  const rawAvgs = fieldAverages(
    active.map((s) => s.id),
    state.instruments,
    state.grades,
    trimester.range,
  );
  const levelAveragesByField: Record<Field, number | null> = {
    lenguajes: rawAvgs.lenguajes ?? null,
    saberes: rawAvgs.saberes ?? null,
    etica: rawAvgs.etica ?? null,
    humano: rawAvgs.humano ?? null,
  };

  const riskStudents: FichaRiskStudent[] = [];
  for (const s of active) {
    const r = attByStudent.get(s.id);
    const pct = r?.rate !== null && r?.rate !== undefined ? Math.round(r.rate * 100) : 100;
    const reasons: string[] = [];
    if (r && pct < 85) reasons.push(`Asistencia ${pct} % (${r.present} de ${r.days} ${r.days === 1 ? "día" : "días"} con registro)`);
    if (s.sisat?.lectura === "requiere_apoyo") reasons.push("Lectura SISAT: requiere apoyo");
    // Solo usa el nivel de escritura del momento pedido (sin fallback a m1).
    const wl = s.writingLevel?.[payload.moment];
    if (wl === "silabico" || wl === "presilabico") {
      reasons.push(`Escritura: ${wl === "silabico" ? "silábico" : "presilábico"}`);
    }
    if (s.notebooks === "sin_trabajo") reasons.push("Libretas sin trabajo");
    if (reasons.length > 0) {
      const defaultSupport =
        pct < 85
          ? "Seguimiento de asistencia con familia y acompañamiento en actividades pendientes."
          : "Lectura guiada diaria en pareja y trabajo focalizado de escritura.";
      const hasOverride = Object.prototype.hasOwnProperty.call(payload.riskSupportNotes, s.id);
      riskStudents.push({
        studentId: s.id,
        listNumber: s.listNumber,
        name: formatNameShort(s),
        reasons,
        suggestedSupport: hasOverride ? payload.riskSupportNotes[s.id]! : defaultSupport,
      });
    }
  }

  const allGradesFilled = FIELDS.every((f) => gradeRowFilled(payload.gradesByField[f.id]));
  const someGradesFilled = FIELDS.some((f) => gradeRowFilled(payload.gradesByField[f.id]));
  const actionsFilled = Boolean(
    payload.actions.aprendizaje.trim() ||
      payload.actions.contexto.trim() ||
      payload.actions.ensenanza.trim(),
  );

  const writingInProcess =
    writingCounts.silabicoAlfabetico + writingCounts.silabico + writingCounts.presilabico;
  const writingTile: FichaSectionTile = writingMissing
    ? {
        id: "escritura",
        title: "Niveles de escritura",
        summary: `Falta capturar (${moment.shortLabel})`,
        source: `Alumnos · Escritura (${moment.shortLabel})`,
        status: "wait",
      }
    : hasManualWriting
      ? {
          id: "escritura",
          title: "Niveles de escritura",
          summary: `${writingCounts.alfabetico} alfabéticos · ${writingInProcess} en proceso`,
          source: `Captura docente (${moment.shortLabel})`,
          status: "ok",
        }
      : {
          id: "escritura",
          title: "Niveles de escritura",
          summary:
            writingCaptured < active.length
              ? `${writingCounts.alfabetico} alfabéticos · faltan ${active.length - writingCaptured}`
              : `${writingCounts.alfabetico} alfabéticos · ${writingInProcess} en proceso`,
          source: `Alumnos · Escritura (${moment.shortLabel})`,
          status: writingCaptured < active.length ? "wait" : "ok",
        };

  const sisatTileFor = (
    id: string,
    title: string,
    area: FichaSisatSummary,
    alumnosSource: string,
  ): FichaSectionTile =>
    area.missing
      ? {
          id,
          title,
          summary: "Falta capturar",
          source: "Captura docente",
          status: "wait",
        }
      : area.fromAlumnos
        ? {
            id,
            title,
            summary:
              area.captured < active.length
                ? `${area.esperado} · ${area.enDesarrollo} · ${area.requiereApoyo} (faltan ${active.length - area.captured})`
                : `${area.esperado} · ${area.enDesarrollo} · ${area.requiereApoyo} por rango`,
            source: alumnosSource,
            status: area.captured < active.length ? "wait" : "ok",
          }
        : {
            id,
            title,
            summary: `${area.esperado} · ${area.enDesarrollo} · ${area.requiereApoyo} por rango`,
            source: "Captura docente",
            status: "ok",
          };

  const tiles: FichaSectionTile[] = [
    {
      id: "generales",
      title: "Datos generales",
      summary: `${girlsCount} niñas · ${boysCount} niños · ${repeatersCount} repetidor${repeatersCount === 1 ? "" : "es"}`,
      source: "Alumnos · Datos generales",
      status: "ok",
    },
    {
      id: "usaer",
      title: "USAER y BAP",
      summary: payload.includeUsaerbap
        ? `${usaerCount} con USAER · ${bapCount} con BAP (incluido)`
        : "Oculto por privacidad (opt-in)",
      source: "Alumnos · Resguardo docente",
      status: "ok",
    },
    {
      id: "nombre",
      title: "Escribe su nombre",
      summary: `${ownName.si} de ${active.length} consolidado`,
      source: "Alumnos · Diagnóstico",
      status: "ok",
    },
    {
      id: "lectura",
      title: "Lectura (SISAT)",
      summary: `${sisatLectura.esperado} · ${sisatLectura.enDesarrollo} · ${sisatLectura.requiereApoyo} por rango`,
      source: "Alumnos · SISAT lectura",
      status: "ok",
    },
    sisatTileFor("produccion", "Producción de textos", sisatProduccion, "Alumnos · SISAT producción"),
    sisatTileFor("calculo", "Cálculo mental", sisatCalculo, "Alumnos · SISAT cálculo"),
    {
      id: "oral",
      title: "Expresión oral",
      summary: tripletFilled(payload.expresionOral)
        ? `${payload.expresionOral.esperado || "0"} · ${payload.expresionOral.desarrollo || "0"} · ${payload.expresionOral.apoyo || "0"} por rango`
        : "Falta capturar",
      source: "Captura docente",
      status: tripletFilled(payload.expresionOral) ? "ok" : "wait",
    },
    {
      id: "libretas",
      title: "Libretas",
      summary: `${notebooks.alDia} al día · ${notebooks.incompletas} incompletas · ${notebooks.sinTrabajo} sin trabajo`,
      source: "Alumnos · Seguimiento",
      status: "ok",
    },
    {
      id: "asistencia",
      title: "Asistencia",
      summary: `${above80} >80 % · ${between60And80} 60–80 % · ${below60} <60 %`,
      source: "Bitácora · Asistencia",
      status: "ok",
    },
    {
      id: "convivencia",
      title: "Convivencia",
      summary: `${behaviorCount} alumno${behaviorCount === 1 ? "" : "s"} con registro`,
      source: "Bitácora · Conducta",
      status: "ok",
    },
    writingTile,
    {
      id: "riesgo",
      title: "Alumnos en riesgo",
      summary: `${riskStudents.length} con apoyo sugerido`,
      source: "Bitácora + Alumnos",
      status: "ok",
    },
    {
      id: "calificaciones",
      title: "Calificaciones (5–10)",
      summary: allGradesFilled
        ? "4 campos capturados"
        : someGradesFilled
          ? "Captura parcial (manual)"
          : "Falta capturar (manual)",
      source: "Captura docente (nunca de 1–4)",
      status: allGradesFilled ? "ok" : "wait",
    },
    {
      id: "fortalezas",
      title: "Fortalezas",
      summary: payload.strengths.trim() ? "Borrador listo" : "Falta redactar",
      source: "Borrador editable",
      status: payload.strengths.trim() ? "clay" : "wait",
    },
    {
      id: "oportunidades",
      title: "Áreas de oportunidad",
      summary: payload.opportunities.trim() ? "Borrador listo" : "Falta redactar",
      source: "Borrador editable",
      status: payload.opportunities.trim() ? "clay" : "wait",
    },
    {
      id: "acciones",
      title: "Acciones por dimensión",
      summary: actionsFilled ? "Capturadas por dimensión" : "Falta capturar",
      source: "Aprendizaje · Contexto · Enseñanza",
      status: actionsFilled ? "ok" : "wait",
    },
    {
      id: "anexos",
      title: "Anexos entregados",
      summary: `${annexCompliancePct} % de cumplimiento`,
      source: "Bitácora · Anexos",
      status: "ok",
    },
    {
      id: "participacion",
      title: "Participación",
      summary: `${participationCount} registro${participationCount === 1 ? "" : "s"}`,
      source: "Bitácora · Participación",
      status: "ok",
    },
  ];

  const completedCount = tiles.filter((t) => t.status !== "wait").length;

  return {
    moment,
    trimesterNumber: trimester.n,
    trimesterLabel,
    schoolLabel: state.group.school,
    groupLabel: formatGroupLabel(state.group),
    cycleLabel: state.schoolYear.label,
    cutoffDate: formatLong(state.today),
    activeCount: active.length,
    girlsCount,
    boysCount,
    repeatersCount,
    usaerCount,
    bapCount,
    ownName,
    sisatLectura,
    sisatProduccion,
    sisatCalculo,
    notebooks,
    attendanceRanges: { below60, between60And80, above80 },
    writingCounts,
    writingCaptured,
    writingMissing,
    behaviorCount,
    participationCount,
    annexCompliancePct,
    levelAveragesByField,
    riskStudents,
    tiles,
    completedCount,
    totalSections: tiles.length,
  };
}

function formatTripletText(t: FichaTriplet): string {
  if (!tripletFilled(t)) return GAP_MARKER;
  return `${t.esperado || GAP_MARKER} esperado, ${t.desarrollo || GAP_MARKER} en desarrollo, ${t.apoyo || GAP_MARKER} requiere apoyo`;
}

function formatTripletHtml(t: FichaTriplet): string {
  if (!tripletFilled(t)) return `<span class="doc-gap">${GAP_MARKER}</span>`;
  return `Esperado: ${escapeHtml(t.esperado || GAP_MARKER)} · En desarrollo: ${escapeHtml(t.desarrollo || GAP_MARKER)} · Requiere apoyo: ${escapeHtml(t.apoyo || GAP_MARKER)}`;
}

export function fichaToPlainText(state: GroupState, payload: FichaCardPayload): string {
  const s = computeFichaSnapshot(state, payload);
  const writingLine = s.writingMissing
    ? `- Niveles de escritura (${s.moment.shortLabel}): [Por completar: sin captura para este momento]`
    : `- Niveles de escritura (${s.moment.shortLabel}): ${s.writingCounts.alfabetico} alfabético, ${s.writingCounts.silabicoAlfabetico} silábico-alfabético, ${s.writingCounts.silabico} silábico, ${s.writingCounts.presilabico} presilábico`;

  const lines: string[] = [
    `FICHA DE GRUPO · ZONA ESCOLAR`,
    `${s.schoolLabel} · ${s.groupLabel} · Ciclo ${s.cycleLabel}`,
    `Momento CTE: ${s.moment.label} · ${s.trimesterLabel} · Corte al ${s.cutoffDate}`,
    ``,
    `1. DATOS GENERALES`,
    `- Matrícula activa: ${s.activeCount} (${s.girlsCount} niñas, ${s.boysCount} niños)`,
    `- Repetidores: ${s.repeatersCount}`,
    `- Escribe su nombre: ${s.ownName.si} consolidado, ${s.ownName.enProceso} en proceso, ${s.ownName.no} no`,
  ];

  if (payload.includeUsaerbap) {
    lines.push(`- USAER/BAP (incluido por la docente): ${s.usaerCount} USAER, ${s.bapCount} BAP`);
  }

  lines.push(
    ``,
    `2. INDICADORES DEL GRUPO`,
    `- Asistencia: >80 % (${s.attendanceRanges.above80}), 60–80 % (${s.attendanceRanges.between60And80}), <60 % (${s.attendanceRanges.below60})`,
    writingLine,
    `- Lectura SISAT: ${s.sisatLectura.esperado} esperado, ${s.sisatLectura.enDesarrollo} en desarrollo, ${s.sisatLectura.requiereApoyo} requiere apoyo`,
    `- Producción de textos SISAT: ${formatSisatSummaryText(s.sisatProduccion)}`,
    `- Cálculo mental SISAT: ${formatSisatSummaryText(s.sisatCalculo)}`,
    `- Expresión oral: ${formatTripletText(payload.expresionOral)}`,
    `- Libretas: ${s.notebooks.alDia} al día, ${s.notebooks.incompletas} incompletas, ${s.notebooks.sinTrabajo} sin trabajo`,
    `- Convivencia y participación: ${s.behaviorCount} alumno${s.behaviorCount === 1 ? "" : "s"} con notas de conducta · ${s.participationCount} registros de participación · ${s.annexCompliancePct} % cumplimiento en anexos`,
    ``,
    `3. CALIFICACIONES POR CAMPO FORMATIVO (${s.trimesterLabel} · rangos 5–10 capturados por la docente; promedio de niveles 1–4 solo como apoyo)`,
  );

  for (const field of FIELDS) {
    const g = payload.gradesByField[field.id];
    const avg = formatLevelAverageSupport(s.levelAveragesByField[field.id]);
    lines.push(
      `- ${field.label} (prom. niveles 1–4 solo apoyo: ${avg}): 5–6 (${g.r56.trim() || GAP_MARKER}) · 7–8 (${g.r78.trim() || GAP_MARKER}) · 9–10 (${g.r910.trim() || GAP_MARKER})`,
    );
  }

  lines.push(``, `4. ALUMNOS EN RIESGO Y APOYO REQUERIDO`);
  if (s.riskStudents.length === 0) {
    lines.push(`- Sin alumnos identificados en riesgo al corte.`);
  } else {
    for (const r of s.riskStudents) {
      lines.push(
        `- N.º ${r.listNumber} ${r.name} (${r.reasons.join("; ")}): ${r.suggestedSupport.trim() || GAP_MARKER}`,
      );
    }
  }

  lines.push(
    ``,
    `5. ANÁLISIS Y ACCIONES POR DIMENSIÓN`,
    `- Fortalezas: ${payload.strengths.trim() || GAP_MARKER}`,
    `- Áreas de oportunidad: ${payload.opportunities.trim() || GAP_MARKER}`,
    `- Dimensión Aprendizaje: ${payload.actions.aprendizaje.trim() || GAP_MARKER}`,
    `- Dimensión Contexto: ${payload.actions.contexto.trim() || GAP_MARKER}`,
    `- Dimensión Enseñanza: ${payload.actions.ensenanza.trim() || GAP_MARKER}`,
  );

  return lines.join("\n");
}

export function fichaToPrintHtml(state: GroupState, payload: FichaCardPayload): string {
  const s = computeFichaSnapshot(state, payload);
  const gapOr = (val: string) =>
    val.trim() ? escapeHtml(val.trim()) : `<span class="doc-gap">${GAP_MARKER}</span>`;

  const gradeRows = FIELDS.map((f) => {
    const g = payload.gradesByField[f.id];
    const avg = formatLevelAverageSupport(s.levelAveragesByField[f.id]);
    return `<tr><td>${escapeHtml(f.label)}</td><td class="num">${escapeHtml(avg)}</td><td class="num">${gapOr(g.r56)}</td><td class="num">${gapOr(g.r78)}</td><td class="num">${gapOr(g.r910)}</td></tr>`;
  }).join("");

  const riskRows = s.riskStudents.length
    ? s.riskStudents
        .map(
          (r) =>
            `<tr><td class="num">${r.listNumber}</td><td>${escapeHtml(r.name)}</td><td>${escapeHtml(r.reasons.join(" · "))}</td><td>${gapOr(r.suggestedSupport)}</td></tr>`,
        )
        .join("")
    : `<tr><td colspan="4">Sin alumnos identificados en riesgo al corte.</td></tr>`;

  const usaerRow = payload.includeUsaerbap
    ? `<tr><th>USAER / BAP</th><td>${s.usaerCount} con USAER · ${s.bapCount} con BAP</td></tr>`
    : "";

  const writingCell = s.writingMissing
    ? `<span class="doc-gap">[Por completar: sin captura para este momento]</span>`
    : `Alfabético: ${s.writingCounts.alfabetico} · Silábico-alfabético: ${s.writingCounts.silabicoAlfabetico} · Silábico: ${s.writingCounts.silabico} · Presilábico: ${s.writingCounts.presilabico}`;

  return `
    <article class="doc-sheet">
      <header class="doc-head">
        <h1>Ficha de grupo · Zona escolar</h1>
        <p class="doc-sub">${escapeHtml(s.schoolLabel)} · ${escapeHtml(s.groupLabel)} · Ciclo ${escapeHtml(s.cycleLabel)}</p>
        <p class="doc-meta">${escapeHtml(s.moment.label)} · ${escapeHtml(s.trimesterLabel)} · Corte al ${escapeHtml(s.cutoffDate)}</p>
      </header>

      <section class="doc-sec">
        <h2>1. Datos generales y seguimiento</h2>
        <table class="doc-kv">
          <tbody>
            <tr><th>Matrícula activa</th><td>${s.activeCount} alumnos (${s.girlsCount} niñas · ${s.boysCount} niños · ${s.repeatersCount} repetidor${s.repeatersCount === 1 ? "" : "es"})</td></tr>
            ${usaerRow}
            <tr><th>Escribe su nombre</th><td>${s.ownName.si} consolidado · ${s.ownName.enProceso} en proceso · ${s.ownName.no} no</td></tr>
            <tr><th>Asistencia</th><td>&gt;80 %: ${s.attendanceRanges.above80} · 60–80 %: ${s.attendanceRanges.between60And80} · &lt;60 %: ${s.attendanceRanges.below60}</td></tr>
            <tr><th>Niveles de escritura (${escapeHtml(s.moment.shortLabel)})</th><td>${writingCell}</td></tr>
            <tr><th>Lectura (SISAT)</th><td>Esperado: ${s.sisatLectura.esperado} · En desarrollo: ${s.sisatLectura.enDesarrollo} · Requiere apoyo: ${s.sisatLectura.requiereApoyo}</td></tr>
            <tr><th>Producción de textos</th><td>${formatSisatSummaryHtml(s.sisatProduccion)}</td></tr>
            <tr><th>Cálculo mental</th><td>${formatSisatSummaryHtml(s.sisatCalculo)}</td></tr>
            <tr><th>Expresión oral</th><td>${formatTripletHtml(payload.expresionOral)}</td></tr>
            <tr><th>Libretas</th><td>Al día: ${s.notebooks.alDia} · Incompletas: ${s.notebooks.incompletas} · Sin trabajo: ${s.notebooks.sinTrabajo}</td></tr>
            <tr><th>Convivencia y anexos</th><td>${s.behaviorCount} alumno${s.behaviorCount === 1 ? "" : "s"} con notas de conducta · ${s.participationCount} participaciones · ${s.annexCompliancePct} % cumplimiento en anexos</td></tr>
          </tbody>
        </table>
      </section>

      <section class="doc-sec">
        <h2>2. Calificaciones por campo formativo (${escapeHtml(s.trimesterLabel)})</h2>
        <p class="doc-meta">El promedio de niveles cualitativos (1–4) es solo apoyo; la calificación en rangos 5–10 la captura la docente.</p>
        <table class="doc-grid">
          <thead><tr><th>Campo formativo</th><th class="num">Prom. niveles (1–4 · apoyo)</th><th class="num">5–6</th><th class="num">7–8</th><th class="num">9–10</th></tr></thead>
          <tbody>${gradeRows}</tbody>
        </table>
      </section>

      <section class="doc-sec">
        <h2>3. Alumnos en riesgo y apoyo requerido</h2>
        <table class="doc-grid">
          <thead><tr><th class="num">N.º</th><th>Alumno</th><th>Indicadores</th><th>Apoyo requerido</th></tr></thead>
          <tbody>${riskRows}</tbody>
        </table>
      </section>

      <section class="doc-sec">
        <h2>4. Fortalezas, áreas de oportunidad y acciones</h2>
        <p><strong>Fortalezas:</strong> ${gapOr(payload.strengths)}</p>
        <p><strong>Áreas de oportunidad:</strong> ${gapOr(payload.opportunities)}</p>
        <p><strong>Acciones · Aprendizaje:</strong> ${gapOr(payload.actions.aprendizaje)}</p>
        <p><strong>Acciones · Contexto:</strong> ${gapOr(payload.actions.contexto)}</p>
        <p><strong>Acciones · Enseñanza:</strong> ${gapOr(payload.actions.ensenanza)}</p>
      </section>
    </article>
  `;
}

// ---------------------------------------------------------------------------
// Informe de rezago (#161)
// ---------------------------------------------------------------------------

export interface RezagoSource {
  id: number;
  area: string;
  label: string;
  detail: string;
}

export interface ResolvedRezagoPeriod {
  label: string;
  range: DateRange;
  cutoff: string;
  monthKey: MonthKey | null;
  isCycleWide: boolean;
  writingMoment: FichaMomentId;
}

export interface RezagoSnapshot {
  schoolLabel: string;
  groupLabel: string;
  periodLabel: string;
  periodRange: DateRange;
  cutoffDate: string;
  lecturaParagraph: string;
  escrituraParagraph: string;
  /** Texto derivado del anexo más reciente de Matemáticas en el periodo, o null si no existe ninguno. */
  matematicasAuto: string | null;
  matematicasAnnexId: string | null;
  socioemocionalAuto: string;
  /** Alumnos activos distintos con notas de conducta en el periodo (excluye bajas). */
  behaviorStudentCount: number;
  asistenciaAuto: string;
  usaerNote: string | null;
  sourceIds: {
    lectura: number;
    escritura: number | null;
    matematicas: number | null;
    socioemocional: number;
    asistencia: number;
  };
  sources: RezagoSource[];
}

export const REZAGO_GAP_LABELS = {
  matematicasNoAnnex: "[Por completar: sin anexos de Matemáticas registrados en el periodo]",
  escrituraNoCapture: "[Por completar: sin captura de niveles de escritura para este periodo]",
  calculoMental: "[Por completar: resultado de cálculo mental]",
  socioemocional: "[Por completar: observaciones socioemocionales]",
  factoresFamiliares: "[Por completar: factores familiares]",
  intervencion: "[Por completar: acciones de intervención]",
} as const;

const SPANISH_MONTHS = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
] as const;

/** Devuelve el nombre del mes en curso según `state.today` (nunca fijo a «diciembre»). */
export function defaultRezagoPeriodLabel(state: GroupState): string {
  return monthName(monthOf(state.today)).toLowerCase();
}

/**
 * Resuelve el periodo real (`DateRange`, fecha de corte y momento de escritura) del Informe de rezago
 * a partir del mes, trimestre o ciclo solicitado por la docente.
 */
export function resolveRezagoPeriod(
  state: GroupState,
  rawPeriodLabel?: string,
): ResolvedRezagoPeriod {
  const sy = state.schoolYear;
  const syRange = schoolYearRange(sy);
  const labelInput = (rawPeriodLabel ?? "").trim() || defaultRezagoPeriodLabel(state);
  const norm = normalizeSubject(labelInput);

  if (/\bciclo\b/.test(norm)) {
    return {
      label: `ciclo ${sy.label}`,
      range: { start: sy.start, end: state.today },
      cutoff: state.today,
      monthKey: null,
      isCycleWide: true,
      writingMoment: "m1",
    };
  }

  const trimesterMatch =
    /\b(primer|1\.?er|1o|1º)\s*trimestre\b/.test(norm)
      ? (1 as const)
      : /\b(segundo|2\.?o|2\.?º|2o|2º)\s*trimestre\b/.test(norm)
        ? (2 as const)
        : /\b(tercer|3\.?er|3o|3º)\s*trimestre\b/.test(norm)
          ? (3 as const)
          : null;
  if (trimesterMatch) {
    const period = sy.periods.find((p) => p.n === trimesterMatch) ?? null;
    const rawRange: DateRange = period
      ? { start: period.start, end: period.end }
      : { start: sy.start, end: state.today };
    const effectiveEnd =
      rawRange.start <= state.today && rawRange.end > state.today ? state.today : rawRange.end;
    const cutoff = effectiveEnd <= state.today ? effectiveEnd : state.today;
    return {
      label: periodName(trimesterMatch),
      range: { start: rawRange.start, end: effectiveEnd },
      cutoff,
      monthKey: null,
      isCycleWide: false,
      writingMoment: trimesterMatch === 3 ? "m2" : "m1",
    };
  }

  const monthIdx = SPANISH_MONTHS.findIndex((m) => norm.includes(m));
  if (monthIdx >= 0) {
    const monthNum = monthIdx + 1;
    const matchedMk =
      monthsIn(syRange).find((mk) => Number(mk.slice(5, 7)) === monthNum) ??
      (`${state.today.slice(0, 4)}-${String(monthNum).padStart(2, "0")}` as MonthKey);
    const fullMonth = monthRange(matchedMk);
    const bounded =
      fullMonth.end >= syRange.start && fullMonth.start <= syRange.end
        ? clampRange(fullMonth, syRange)
        : fullMonth;
    const effectiveEnd =
      bounded.start <= state.today && bounded.end > state.today ? state.today : bounded.end;
    const cutoff = effectiveEnd <= state.today ? effectiveEnd : state.today;
    const writingMoment: FichaMomentId =
      monthNum === 4 || monthNum === 5 ? "m2" : monthNum === 6 ? "m3" : "m1";
    return {
      label: SPANISH_MONTHS[monthIdx]!,
      range: { start: bounded.start, end: effectiveEnd },
      cutoff,
      monthKey: matchedMk,
      isCycleWide: false,
      writingMoment,
    };
  }

  // Fallback seguro: mes actual de `state.today`.
  const fallbackLabel = defaultRezagoPeriodLabel(state);
  const currentMk = monthOf(state.today);
  const bounded = clampRange(monthRange(currentMk), { start: sy.start, end: state.today });
  return {
    label: fallbackLabel,
    range: bounded,
    cutoff: state.today,
    monthKey: currentMk,
    isCycleWide: false,
    writingMoment: "m1",
  };
}

export function createInitialRezagoPayload(
  state: GroupState,
  periodLabel?: string,
): RezagoCardPayload {
  const period = resolveRezagoPeriod(state, periodLabel);
  const active = state.students.filter((s) => enrolledOn(s, period.cutoff)).sort(byList);
  const att = attendanceTotals(active, state, period.range);
  const topAbsence = [...att.rows]
    .filter((r) => r.absent > 0)
    .sort((a, b) => b.absent - a.absent)[0];
  const topStudent = topAbsence ? active.find((s) => s.id === topAbsence.studentId) : null;
  const studentShort = topStudent
    ? topStudent.name.split(",")[1]?.trim() ?? topStudent.name
    : "los alumnos con mayor inasistencia";

  const key = rezagoPeriodKey(period.label);
  const saved = (state.rezagoReports?.[key] ?? {}) as Record<string, unknown>;
  const savedManual = (saved.manualFields && typeof saved.manualFields === "object"
    ? saved.manualFields
    : {}) as Record<string, unknown>;
  const pickField = (name: "calculoMental" | "socioemocional" | "factoresFamiliares" | "intervencion", fallback: string) => {
    if (typeof saved[name] === "string") return saved[name] as string;
    if (typeof savedManual[name] === "string") return savedManual[name] as string;
    return fallback;
  };

  return {
    kind: "rezago",
    periodLabel: period.label,
    includeUsaerbap: typeof saved.includeUsaerbap === "boolean" ? saved.includeUsaerbap : false,
    manualFields: {
      calculoMental: pickField("calculoMental", ""),
      socioemocional: pickField("socioemocional", ""),
      factoresFamiliares: pickField("factoresFamiliares", ""),
      intervencion: pickField(
        "intervencion",
        `Lectura guiada de 10 minutos diarios en pareja, seguimiento semanal de anexos y reunión con la familia de ${studentShort}.`,
      ),
    },
  };
}

export function computeRezagoSnapshot(
  state: GroupState,
  payload: RezagoCardPayload,
): RezagoSnapshot {
  const period = resolveRezagoPeriod(state, payload.periodLabel);
  const active = state.students.filter((s) => enrolledOn(s, period.cutoff)).sort(byList);
  const activeIds = new Set(active.map((s) => s.id));
  const cycleRange: DateRange = { start: state.schoolYear.start, end: period.cutoff };

  // 1. Lectura (SISAT)
  const lecturaApoyo = active.filter((s) => s.sisat?.lectura === "requiere_apoyo");
  const lecturaDes = active.filter((s) => s.sisat?.lectura === "en_desarrollo");
  const lecturaNames = [...lecturaApoyo, ...lecturaDes]
    .slice(0, 4)
    .map((s) => s.name)
    .join("; ");
  const lecturaTotal = lecturaApoyo.length + lecturaDes.length;
  const lecturaParagraph =
    lecturaTotal > 0
      ? `${lecturaTotal} alumnos leen por debajo de lo esperado para el grado: ${lecturaDes.length} en desarrollo y ${lecturaApoyo.length} requieren apoyo. Destacan ${lecturaNames}.`
      : `Todo el grupo se ubica en el nivel esperado de lectura SISAT al corte.`;

  // 2. Escritura (momento correspondiente al periodo; nunca fabrica desde otro momento si falta captura)
  const wMoment = period.writingMoment;
  const wCaptured = active.filter((s) => Boolean(s.writingLevel?.[wMoment]));
  const silabicoAlf = active.filter((s) => s.writingLevel?.[wMoment] === "silabico_alfabetico");
  const silabico = active.filter((s) => s.writingLevel?.[wMoment] === "silabico");
  const presilabico = active.filter((s) => s.writingLevel?.[wMoment] === "presilabico");
  const alfabetico = active.filter((s) => s.writingLevel?.[wMoment] === "alfabetico");
  const escrituraFocus = [...presilabico, ...silabico, ...silabicoAlf]
    .slice(0, 4)
    .map((s) => s.name)
    .join("; ");
  const hasEscritura = wCaptured.length > 0;
  const escrituraParagraph = !hasEscritura
    ? REZAGO_GAP_LABELS.escrituraNoCapture
    : silabicoAlf.length + silabico.length + presilabico.length > 0
      ? `${silabicoAlf.length} alumnos se encuentran en nivel silábico-alfabético, ${silabico.length} en silábico y ${presilabico.length} en presilábico (${alfabetico.length} consolidaron el nivel alfabético). Requieren acompañamiento focalizado: ${escrituraFocus}.`
      : `Los ${alfabetico.length} alumnos consolidaron el nivel alfabético de escritura.`;

  // 3. Matemáticas (estrictamente anexos con subject «Matemáticas» dentro del periodo pedido; nunca cita otra materia)
  const mathAnnexes = state.annexes
    .map((annex, idx) => ({ annex, idx }))
    .filter(
      ({ annex }) =>
        normalizeSubject(annex.subject) === "matematicas" && inRange(annex.date, period.range),
    )
    .sort((a, b) => b.annex.date.localeCompare(a.annex.date) || b.idx - a.idx);
  const recentAnnex = mathAnnexes[0]?.annex ?? null;
  const missingInAnnex = recentAnnex
    ? state.annexMarks.filter(
        (m) => m.annexId === recentAnnex.id && activeIds.has(m.studentId) && m.done === false,
      )
    : [];
  const missingNames = missingInAnnex
    .map((m) => active.find((s) => s.id === m.studentId)?.name)
    .filter((n): n is string => Boolean(n))
    .slice(0, 4)
    .join("; ");
  const matematicasAuto = recentAnnex
    ? missingInAnnex.length > 0
      ? `En «${recentAnnex.title}», ${missingInAnnex.length} alumno${missingInAnnex.length === 1 ? "" : "s"} no complet${missingInAnnex.length === 1 ? "ó" : "aron"} el ejercicio (${missingNames}).`
      : `En «${recentAnnex.title}», todos los alumnos presentes entregaron el ejercicio.`
    : null;

  // 4. Socioemocional y convivencia (filtrado al periodo pedido; alumnos activos distintos, excluye bajas)
  const behaviorInPeriod = state.behavior.filter(
    (b) => activeIds.has(b.studentId) && inRange(b.date, period.range),
  );
  const behaviorStudentNames = Array.from(
    new Set(
      behaviorInPeriod
        .map((b) => active.find((s) => s.id === b.studentId)?.name)
        .filter((n): n is string => Boolean(n)),
    ),
  );
  const behaviorStudentCount = behaviorStudentNames.length;
  const periodScopeText = period.isCycleWide ? `en el ${period.label}` : `en ${period.label}`;
  const socioemocionalAuto =
    behaviorStudentCount > 0
      ? `Se registra seguimiento de convivencia con ${behaviorStudentCount} alumno${behaviorStudentCount === 1 ? "" : "s"} ${periodScopeText} (${behaviorStudentNames.slice(0, 3).join("; ")}).`
      : `Sin incidencias de convivencia registradas en la bitácora ${periodScopeText}.`;

  // 5. Asistencia (filtrada al periodo pedido + porcentaje acumulado en el ciclo, como mockup 16)
  const periodAtt = attendanceTotals(active, state, period.range);
  const cycleAtt = attendanceTotals(active, state, cycleRange);
  const cycleByStudent = new Map(cycleAtt.rows.map((r) => [r.studentId, r]));
  const topAbsences = [...periodAtt.rows]
    .filter((r) => r.absent > 0)
    .sort((a, b) => b.absent - a.absent || (a.rate ?? 1) - (b.rate ?? 1))
    .slice(0, 3);
  const asistenciaAuto =
    periodAtt.classDays === 0
      ? `Sin días de clase registrados en la bitácora ${periodScopeText}.`
      : topAbsences.length > 0
        ? topAbsences
            .map((r) => {
              const st = active.find((s) => s.id === r.studentId);
              const cycleRow = cycleByStudent.get(r.studentId);
              const cyclePct =
                cycleRow?.rate !== null && cycleRow?.rate !== undefined
                  ? Math.round(cycleRow.rate * 100)
                  : 100;
              return period.isCycleWide
                ? `${st?.name ?? r.studentId} acumula ${r.absent} falta${r.absent === 1 ? "" : "s"} (${cyclePct} % de asistencia en el ciclo)`
                : `${st?.name ?? r.studentId} acumula ${r.absent} falta${r.absent === 1 ? "" : "s"} en ${period.label} y ${cyclePct} % de asistencia en el ciclo`;
            })
            .join("; ") + "."
        : periodAtt.group.rate === null
          ? `Aún no hay asistencia registrada ${periodScopeText}.`
          : `El grupo mantiene asistencia completa en los días capturados ${periodScopeText}.`;

  // Optional USAER/BAP (strictly opt-in)
  const usaerList = active.filter((s) => Boolean(s.usaerBap?.trim()));
  const usaerNote =
    payload.includeUsaerbap && usaerList.length > 0
      ? `Apoyos institucionales (incluido por la docente): ${usaerList.map((s) => `${s.name} (${s.usaerBap})`).join("; ")}.`
      : null;

  const sources: RezagoSource[] = [];
  const pushSource = (area: string, label: string, detail: string): number => {
    const id = sources.length + 1;
    sources.push({ id, area, label, detail });
    return id;
  };

  const lecturaId = pushSource(
    "Lectura",
    "SISAT · Lectura",
    `Alumnos · captura vigente (${active.length} activos)`,
  );
  const escrituraId = hasEscritura
    ? pushSource(
        "Escritura",
        "Niveles de escritura",
        `Alumnos · ${FICHA_MOMENTS[wMoment].label}`,
      )
    : null;
  const matematicasId = recentAnnex
    ? pushSource("Matemáticas", `Bitácora · ${recentAnnex.title}`, formatLong(recentAnnex.date))
    : null;
  const socioemocionalId = pushSource(
    "Socioemocional",
    "Bitácora · Conducta y participación",
    `${behaviorStudentCount} alumno${behaviorStudentCount === 1 ? "" : "s"} con notas ${periodScopeText} (${period.range.start} al ${period.range.end})`,
  );
  const asistenciaId = pushSource(
    "Asistencia",
    "Bitácora · Asistencia",
    `${period.range.start} al ${period.range.end} (${periodAtt.classDays} días de clase ${periodScopeText})`,
  );

  return {
    schoolLabel: state.group.school,
    groupLabel: formatGroupLabel(state.group),
    periodLabel: period.label,
    periodRange: period.range,
    cutoffDate: formatLong(period.cutoff),
    lecturaParagraph,
    escrituraParagraph,
    matematicasAuto,
    matematicasAnnexId: recentAnnex?.id ?? null,
    socioemocionalAuto,
    behaviorStudentCount,
    asistenciaAuto,
    usaerNote,
    sourceIds: {
      lectura: lecturaId,
      escritura: escrituraId,
      matematicas: matematicasId,
      socioemocional: socioemocionalId,
      asistencia: asistenciaId,
    },
    sources,
  };
}

export function rezagoToPlainText(state: GroupState, payload: RezagoCardPayload): string {
  const s = computeRezagoSnapshot(state, payload);
  const calcLine = payload.manualFields.calculoMental.trim() || REZAGO_GAP_LABELS.calculoMental;
  const socioLine = payload.manualFields.socioemocional.trim() || REZAGO_GAP_LABELS.socioemocional;
  const familiaLine =
    payload.manualFields.factoresFamiliares.trim() || REZAGO_GAP_LABELS.factoresFamiliares;
  const intervencionLine =
    payload.manualFields.intervencion.trim() || REZAGO_GAP_LABELS.intervencion;

  const escrituraHeader = s.sourceIds.escritura
    ? `ESCRITURA [${s.sourceIds.escritura}]`
    : `ESCRITURA`;
  const mathHeader = s.sourceIds.matematicas
    ? `MATEMÁTICAS [${s.sourceIds.matematicas}]`
    : `MATEMÁTICAS`;
  const mathBody = s.matematicasAuto
    ? `${s.matematicasAuto} ${calcLine}`
    : `${REZAGO_GAP_LABELS.matematicasNoAnnex} ${calcLine}`;

  const lines: string[] = [
    `INFORME DE REZAGO ACADÉMICO`,
    `${s.schoolLabel} · ${s.groupLabel} · Periodo: ${s.periodLabel} · Corte al ${s.cutoffDate}`,
    ``,
    `LECTURA [${s.sourceIds.lectura}]`,
    s.lecturaParagraph,
    ``,
    escrituraHeader,
    s.escrituraParagraph,
    ``,
    mathHeader,
    mathBody,
    ``,
    `SOCIOEMOCIONAL Y CONVIVENCIA [${s.sourceIds.socioemocional}]`,
    `${s.socioemocionalAuto} ${socioLine}`,
    ``,
    `ASISTENCIA Y FACTORES FAMILIARES [${s.sourceIds.asistencia}]`,
    `${s.asistenciaAuto} ${familiaLine}`,
  ];

  if (s.usaerNote) {
    lines.push(``, `APOYO INSTITUCIONAL`, s.usaerNote);
  }

  lines.push(
    ``,
    `ACCIONES DE INTERVENCIÓN`,
    intervencionLine,
    ``,
    `FUENTES DE LOS DATOS`,
    ...s.sources.map((src) => `[${src.id}] ${src.label} — ${src.detail}`),
  );

  return lines.join("\n");
}

export function rezagoToPrintHtml(state: GroupState, payload: RezagoCardPayload): string {
  const s = computeRezagoSnapshot(state, payload);
  const badge = (n: number) => `<sup class="cite">[${n}]</sup>`;
  const gapOrText = (value: string, placeholder: string) =>
    value.trim()
      ? ` ${escapeHtml(value.trim())}`
      : ` <span class="doc-gap">${escapeHtml(placeholder)}</span>`;

  const escrituraHtml = s.sourceIds.escritura
    ? `${escapeHtml(s.escrituraParagraph)} ${badge(s.sourceIds.escritura)}`
    : `<span class="doc-gap">${escapeHtml(s.escrituraParagraph)}</span>`;

  const mathParagraph = s.matematicasAuto
    ? `${escapeHtml(s.matematicasAuto)}${s.sourceIds.matematicas ? ` ${badge(s.sourceIds.matematicas)}` : ""}${gapOrText(payload.manualFields.calculoMental, REZAGO_GAP_LABELS.calculoMental)}`
    : `<span class="doc-gap">${escapeHtml(REZAGO_GAP_LABELS.matematicasNoAnnex)}</span>${gapOrText(payload.manualFields.calculoMental, REZAGO_GAP_LABELS.calculoMental)}`;

  return `
    <article class="doc-sheet">
      <header class="doc-head">
        <h1>Informe de rezago académico</h1>
        <p class="doc-sub">${escapeHtml(s.schoolLabel)} · ${escapeHtml(s.groupLabel)} · Periodo: ${escapeHtml(s.periodLabel)} · Corte al ${escapeHtml(s.cutoffDate)}</p>
      </header>

      <section class="doc-sec">
        <h2>Lectura</h2>
        <p>${escapeHtml(s.lecturaParagraph)} ${badge(s.sourceIds.lectura)}</p>
      </section>

      <section class="doc-sec">
        <h2>Escritura</h2>
        <p>${escrituraHtml}</p>
      </section>

      <section class="doc-sec">
        <h2>Matemáticas</h2>
        <p>${mathParagraph}</p>
      </section>

      <section class="doc-sec">
        <h2>Socioemocional y convivencia</h2>
        <p>${escapeHtml(s.socioemocionalAuto)} ${badge(s.sourceIds.socioemocional)}${gapOrText(payload.manualFields.socioemocional, REZAGO_GAP_LABELS.socioemocional)}</p>
      </section>

      <section class="doc-sec">
        <h2>Asistencia y factores familiares</h2>
        <p>${escapeHtml(s.asistenciaAuto)} ${badge(s.sourceIds.asistencia)}${gapOrText(payload.manualFields.factoresFamiliares, REZAGO_GAP_LABELS.factoresFamiliares)}</p>
      </section>

      ${s.usaerNote ? `<section class="doc-sec"><h2>Apoyo institucional</h2><p>${escapeHtml(s.usaerNote)}</p></section>` : ""}

      <section class="doc-sec">
        <h2>Acciones de intervención</h2>
        <p>${payload.manualFields.intervencion.trim() ? escapeHtml(payload.manualFields.intervencion.trim()) : `<span class="doc-gap">${escapeHtml(REZAGO_GAP_LABELS.intervencion)}</span>`}</p>
      </section>

      <footer class="doc-sources">
        <h3>Origen de los datos</h3>
        <ol>
          ${s.sources.map((src) => `<li><strong>${escapeHtml(src.label)}:</strong> ${escapeHtml(src.detail)}</li>`).join("")}
        </ol>
      </footer>
    </article>
  `;
}

const UNBRANDED_PRINT_CSS = `
  @page { size: letter portrait; margin: 1.5cm; }
  html, body {
    margin: 0;
    padding: 0;
    background: #ffffff;
    color: #1c1b19;
    font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
    font-size: 11pt;
    line-height: 1.5;
  }
  .doc-sheet { max-width: 100%; }
  .doc-head { border-bottom: 1.5pt solid #1c1b19; padding-bottom: 8pt; margin-bottom: 12pt; }
  .doc-head h1 { margin: 0; font-size: 18pt; font-weight: 600; color: #1c1b19; }
  .doc-sub, .doc-meta { margin: 3pt 0 0; font-size: 9.5pt; color: #4a4842; }
  .doc-sec { margin: 0 0 11pt; break-inside: avoid; }
  .doc-sec h2 { margin: 0 0 4pt; font-size: 11.5pt; font-weight: 600; color: #1c1b19; }
  .doc-sec p { margin: 0 0 5pt; }
  .doc-kv, .doc-grid { width: 100%; border-collapse: collapse; font-size: 9.5pt; }
  .doc-kv th, .doc-kv td, .doc-grid th, .doc-grid td {
    border: 0.75pt solid #c9c4ba;
    padding: 4pt 6pt;
    text-align: left;
    vertical-align: top;
  }
  .doc-kv th { width: 32%; background: #f7f5f0; font-weight: 600; }
  .doc-grid th { background: #f7f5f0; font-weight: 600; }
  .num { text-align: right; font-variant-numeric: tabular-nums; }
  .cite { font-size: 7.5pt; color: #5b574f; font-weight: 600; }
  .doc-gap { display: inline-block; padding: 0 4pt; border: 0.75pt dashed #8c6223; border-radius: 3pt; color: #6e4b14; background: #fcf7eb; }
  .doc-sources { margin-top: 14pt; padding-top: 8pt; border-top: 0.75pt solid #c9c4ba; font-size: 9pt; color: #4a4842; }
  .doc-sources h3 { margin: 0 0 4pt; font-size: 9.5pt; color: #1c1b19; }
  .doc-sources ol { margin: 0; padding-left: 16pt; }
  .doc-sources li { margin: 2pt 0; }
`;

/**
 * Imprime un documento docente en hoja carta blanca sin marca Acenta ni AulaLista.
 * Fuerza `data-theme="light"` y espera `afterprint` (con respaldo de tiempo) para no retirar
 * el iframe antes de que Safari o Firefox capturen la vista previa de impresión.
 */
export function printUnbrandedDocument(title: string, bodyHtml: string): void {
  const frame = document.createElement("iframe");
  frame.title = title;
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  frame.style.cssText = "position:fixed;left:-10000px;top:0;width:8.5in;height:11in;border:0;";
  document.body.append(frame);
  const target = frame.contentDocument;
  const win = frame.contentWindow;
  if (!target || !win) {
    frame.remove();
    return;
  }
  let cleaned = false;
  let fallbackTimer: number | null = null;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (fallbackTimer !== null) {
      window.clearTimeout(fallbackTimer);
      fallbackTimer = null;
    }
    win.removeEventListener("afterprint", cleanup);
    window.removeEventListener("afterprint", cleanup);
    frame.remove();
  };
  try {
    target.open();
    target.write(
      `<!doctype html><html lang="es" data-theme="light"><head><meta charset="utf-8"><title>${escapeHtml(title)}</title><style>${UNBRANDED_PRINT_CSS}</style></head><body>${bodyHtml}</body></html>`,
    );
    target.close();
    win.addEventListener("afterprint", cleanup, { once: true });
    window.addEventListener("afterprint", cleanup, { once: true });
    fallbackTimer = window.setTimeout(cleanup, 60_000);
    win.focus();
    win.print();
  } catch {
    cleanup();
  }
}
