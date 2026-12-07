import {
  TODAY,
  attendanceStatusOf,
  attendanceTotals,
  byList,
  enrolledOn,
  isClassDay,
  previousClassDay,
  schoolYearRange,
  type AttendanceStatus,
  type GroupRepository,
  type GroupState,
  type ISODate,
  type Instrument,
  type Student,
} from "../grupo";
import type {
  DisambiguationChoice,
  FichaMomentId,
  ImportCardPayload,
  ImportedProject,
  LunaTurn,
  PrinterPrefs,
  QuickToolAction,
  StudentMention,
} from "./types";
import {
  computeFichaSnapshot,
  createInitialFichaPayload,
  createInitialRezagoPayload,
  defaultRezagoPeriodLabel,
} from "./documents";

export const DEFAULT_PRINTER_PREFS: PrinterPrefs = {
  copies: 1,
  time: "06:30",
  duplex: true,
};

let turnSeq = 0;
const nextTurnId = () => `luna-${Date.now().toString(36)}-${(++turnSeq).toString(36)}`;

export function formatClock(date = new Date()): string {
  const h = date.getHours();
  const m = String(date.getMinutes()).padStart(2, "0");
  return `${h}:${m}`;
}

/** Normaliza texto eliminando diacríticos y pasando a minúsculas. */
export function normalizeText(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Extrae nombre de pila y apellidos normalizados de "Apellidos, Nombres". */
function studentTokens(student: Student): {
  givenFull: string;
  givenParts: string[];
  surnameParts: string[];
  allParts: string[];
} {
  const [surnamesRaw = "", givenRaw = ""] = student.name.split(",").map((p) => p.trim());
  const givenFull = normalizeText(givenRaw);
  const givenParts = givenFull.split(/\s+/).filter((p) => p.length >= 2);
  const surnameParts = normalizeText(surnamesRaw).split(/\s+/).filter((p) => p.length >= 2);
  return { givenFull, givenParts, surnameParts, allParts: [...givenParts, ...surnameParts] };
}

export function displayFirstName(student: Student): string {
  const [, given = student.name] = student.name.split(",").map((p) => p.trim());
  return given || student.name;
}

export function displayShortStudent(student: Student): string {
  const [surnames = "", given = ""] = student.name.split(",").map((p) => p.trim());
  const firstSurname = surnames.split(/\s+/)[0] ?? "";
  return given ? `${given} ${firstSurname}` : student.name;
}

/**
 * Autocompletado de nombres en el compositor (chat/11).
 * Busca coincidencias por nombre de pila, apellido o número de lista.
 */
export function suggestStudents(
  queryFragment: string,
  students: Student[],
  today: ISODate = TODAY,
): Student[] {
  const cleaned = normalizeText(queryFragment.replace(/^#/, ""));
  if (cleaned.length < 2 && !/^\d+$/.test(cleaned)) return [];
  const active = students.filter((s) => enrolledOn(s, today)).sort(byList);
  if (/^\d+$/.test(cleaned)) {
    const num = Number(cleaned);
    return active.filter((s) => s.listNumber === num || String(s.listNumber).startsWith(cleaned)).slice(0, 6);
  }
  return active
    .filter((s) => {
      const t = studentTokens(s);
      return (
        t.givenFull.startsWith(cleaned) ||
        t.givenParts.some((p) => p.startsWith(cleaned)) ||
        t.surnameParts.some((p) => p.startsWith(cleaned))
      );
    })
    .slice(0, 6);
}

/** Extrae el último fragmento escribiéndose para activar el menú de autocompletado. */
export function extractAutocompleteWord(draft: string): { word: string; start: number } | null {
  const match = draft.match(/(?:^|[\s,;¿¡(])(#?[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{2,}|#\d{1,2})$/);
  if (!match) return null;
  const word = match[1]!;
  const start = draft.length - word.length;
  return { word, start };
}

export interface ResolvedStudentResult {
  studentId: string;
  mention: string;
  ambiguous: boolean;
  candidates: string[];
  reason: string;
}

const STOP_WORDS = new Set([
  "hoy", "ayer", "faltaron", "falto", "no", "vinieron", "vino", "llego", "llegaron",
  "tarde", "retardo", "si", "asistio", "asistieron", "el", "la", "los", "las", "de",
  "del", "al", "y", "e", "ni", "o", "en", "con", "por", "para", "anexo", "hicieron",
  "hizo", "entrego", "entregaron", "lista", "numero", "num", "califica", "rubrica",
  "cotejo", "escala", "todo", "menos", "que", "te", "dicte", "grupo", "clase",
]);

/**
 * Resuelve menciones de alumnos (nombre de pila, nombre compuesto, apellido o número de lista)
 * exclusivamente contra la lista del grupo activo.
 * Aplica desambiguación contextual automática (Spec 0016 decisión 9): nunca pregunta, elige el mejor candidato.
 */
export function resolveStudentsInText(
  rawText: string,
  state: GroupState,
  context: {
    mode: "absent" | "late" | "present" | "annex-not-done" | "annex-done";
    date: ISODate;
    annexId?: string;
  },
): { resolved: ResolvedStudentResult[]; mentions: StudentMention[] } {
  const active = state.students.filter((s) => enrolledOn(s, context.date)).sort(byList);
  const norm = normalizeText(rawText);
  const picked = new Set<string>();
  const resolved: ResolvedStudentResult[] = [];
  const mentions: StudentMention[] = [];

  const chooseCandidate = (candidates: Student[]): { chosen: Student; reason: string } => {
    if (candidates.length === 1) return { chosen: candidates[0]!, reason: "Coincidencia única" };

    // Contextual filtering per spec 0016
    const filtered = candidates.filter((c) => {
      const att = attendanceStatusOf(state.attendance, c.id, context.date);
      if (context.mode === "absent") return att !== "absent";
      if (context.mode === "late") return att !== "late" && att !== "absent";
      if (context.mode === "present") return att === "absent" || att === "late";
      if (context.mode === "annex-not-done") {
        if (att === "absent") return false;
        if (context.annexId) {
          const mark = state.annexMarks.find((m) => m.annexId === context.annexId && m.studentId === c.id);
          if (mark && mark.done === false) return false;
        }
        return true;
      }
      if (context.mode === "annex-done") {
        if (att === "absent") return false;
        if (context.annexId) {
          const mark = state.annexMarks.find((m) => m.annexId === context.annexId && m.studentId === c.id);
          return !mark || mark.done === false;
        }
        return true;
      }
      return true;
    });

    if (filtered.length === 1) {
      return {
        chosen: filtered[0]!,
        reason: "Elegida según el contexto del día (la otra coincidencia ya tenía estado distinto)",
      };
    }
    const pool = filtered.length > 0 ? filtered : candidates;
    const first = [...pool].sort(byList)[0]!;
    return {
      chosen: first,
      reason: `Primera por número de lista (N.º ${first.listNumber})`,
    };
  };

  // 1. Explicit list numbers: "#3", "número 19", "n.º 19", "el 3", "la 19"
  const numRegex = /(?:n\.?º|numero|núm\.?|#|el\s+|la\s+)\s*(\d{1,2})\b/gi;
  let m: RegExpExecArray | null;
  while ((m = numRegex.exec(rawText)) !== null) {
    const num = Number(m[1]);
    // Avoid matching "anexo 10" or "2 copias" or "a las 7"
    const before = normalizeText(rawText.slice(Math.max(0, m.index - 12), m.index));
    if (/(?:anexo|copias|las)$/.test(before)) continue;
    const student = active.find((s) => s.listNumber === num);
    if (student && !picked.has(student.id)) {
      picked.add(student.id);
      resolved.push({
        studentId: student.id,
        mention: m[0].trim(),
        ambiguous: false,
        candidates: [student.id],
        reason: `Número de lista ${num}`,
      });
      mentions.push({
        raw: m[0].trim(),
        start: m.index,
        end: m.index + m[0].length,
        studentId: student.id,
        ambiguous: false,
        candidates: [student.id],
      });
    }
  }

  // 2. Full compound given name matches first (e.g. "Ana Sofía") so "Ana Sofía" isn't split into "Sofía"
  const consumedSpans: [number, number][] = mentions.map((x) => [x.start, x.end]);
  const overlaps = (s: number, e: number) => consumedSpans.some(([a, b]) => s < b && e > a);

  for (const student of active) {
    const t = studentTokens(student);
    if (t.givenParts.length >= 2) {
      const re = new RegExp(`\\b${escapeRegExp(t.givenFull)}\\b`, "i");
      const found = re.exec(norm);
      if (found && !overlaps(found.index, found.index + found[0].length) && !picked.has(student.id)) {
        const rawSlice = rawText.slice(found.index, found.index + found[0].length);
        picked.add(student.id);
        consumedSpans.push([found.index, found.index + found[0].length]);
        resolved.push({
          studentId: student.id,
          mention: rawSlice,
          ambiguous: false,
          candidates: [student.id],
          reason: "Nombre compuesto exacto",
        });
        mentions.push({
          raw: rawSlice,
          start: found.index,
          end: found.index + found[0].length,
          studentId: student.id,
          ambiguous: false,
          candidates: [student.id],
        });
      }
    }
  }

  // 3. Single token matches (given name part or surname part)
  const wordRegex = /[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{3,}/g;
  while ((m = wordRegex.exec(rawText)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    if (overlaps(start, end)) continue;
    const token = normalizeText(m[0]);
    if (STOP_WORDS.has(token)) continue;

    // Exact match against any student's given name parts or surname parts
    const matches = active.filter((s) => {
      const t = studentTokens(s);
      return t.givenParts.includes(token) || t.surnameParts.includes(token);
    });
    if (matches.length === 0) continue;

    // If multiple students match this token, apply contextual disambiguation automatically
    const { chosen, reason } = chooseCandidate(matches);
    if (picked.has(chosen.id)) continue;

    const ambiguous = matches.length > 1;
    const candidateIds = matches.map((c) => c.id);
    picked.add(chosen.id);
    consumedSpans.push([start, end]);
    resolved.push({
      studentId: chosen.id,
      mention: m[0],
      ambiguous,
      candidates: candidateIds,
      reason,
    });
    mentions.push({
      raw: m[0],
      start,
      end,
      studentId: chosen.id,
      ambiguous,
      candidates: candidateIds,
    });
  }

  mentions.sort((a, b) => a.start - b.start);
  return { resolved, mentions };
}

/** Determina si una frase corresponde a una regla local de Luna (Mi grupo / Impresora / Importar / Ficha / Informe). */
export function matchesLunaRule(rawText: string): boolean {
  const n = normalizeText(rawText);
  if (!n) return false;
  return (
    /\b(faltaron|falto|no vinieron|no vino)\b/.test(n) ||
    /\b(llego tarde|llegaron tarde|retardo)\b/.test(n) ||
    /\b(si vino|si vinieron|si asistio|si asistieron)\b/.test(n) ||
    /\banexo\s*\d+\b/.test(n) ||
    /\b(si lo entrego|si entrego|si lo hizo|no lo hicieron|no lo hizo)\b/.test(n) ||
    /\b(califica|calificar|rubrica)\b/.test(n) ||
    /\b(lista de cotejo|todo en si)\b/.test(n) ||
    /\b(escala valorativa|trabajo en equipo de la rampa)\b/.test(n) ||
    /\b(quien lleva mas faltas|mas faltas|faltas del grupo|asistencia del grupo|asistencia en el ciclo)\b/.test(n) ||
    /\b\d+\s*copias?\b/.test(n) ||
    /\ba las\s*\d{1,2}(?::\d{2})?\b/.test(n) ||
    /\b(importa|importar|cronograma|planeacion.*\.pdf)\b/.test(n) ||
    /\b(ficha de grupo|arma la ficha)\b/.test(n) ||
    /\b(informe de rezago|rezago de)\b/.test(n) ||
    /\b(whatsapp|envia.*correo|manda.*papas|manda.*familias|manda.*mensaje|convierte.*calificacion(?:es)?|boleta automatica)\b/.test(n)
  );
}

/** Busca el instrumento más parecido a una consulta de texto. */
function findInstrument(
  instruments: Instrument[],
  query: string,
  preferredKind?: "rubric" | "checklist" | "scale",
): Instrument | null {
  const q = normalizeText(query);
  const words = q.split(/\s+/).filter((w) => w.length >= 4 && !STOP_WORDS.has(w));
  const pool = preferredKind ? instruments.filter((i) => i.kind === preferredKind) : instruments;
  let best: { inst: Instrument; score: number } | null = null;
  for (const inst of pool) {
    const hay = normalizeText(`${inst.title} ${inst.project ?? ""}`);
    let score = 0;
    for (const w of words) if (hay.includes(w)) score += 2;
    if (score > (best?.score ?? 0)) best = { inst, score };
  }
  if (best && best.score > 0) return best.inst;
  return pool[0] ?? instruments[0] ?? null;
}

/** Construye la tarjeta de consulta de faltas del ciclo (chat/07) sin datos sensibles USAER/BAP. */
export function buildAbsencesQueryTurn(
  state: GroupState,
  userText: string | null,
): LunaTurn {
  const range = { start: state.schoolYear.start, end: state.today };
  const active = state.students.filter((s) => enrolledOn(s, state.today)).sort(byList);
  const totals = attendanceTotals(active, state.attendance, range, state.schoolYear);
  const byId = new Map(active.map((s) => [s.id, s]));

  const rows = totals.rows
    .map((r) => {
      const s = byId.get(r.studentId)!;
      const ratePct = r.rate !== null ? Math.round(r.rate * 1000) / 10 : 100;
      return {
        studentId: s.id,
        listNumber: s.listNumber,
        name: displayShortStudent(s),
        absences: r.absent,
        lates: r.late,
        ratePct,
        belowThreshold: ratePct < 80,
      };
    })
    .sort((a, b) => b.absences - a.absences || a.ratePct - b.ratePct)
    .slice(0, 6);

  const atRiskCount = rows.filter((r) => r.belowThreshold).length;

  return {
    id: nextTurnId(),
    createdAt: formatClock(),
    userText,
    mentions: [],
    assistantText:
      atRiskCount > 0
        ? `Revisé la bitácora del ciclo: hay ${atRiskCount} alumno${atRiskCount === 1 ? "" : "s"} por debajo del umbral de 80 % de asistencia.`
        : "Revisé la bitácora del ciclo: ningún alumno está debajo del 80 % de asistencia. Estos son quienes acumulan más faltas:",
    status: "query",
    hasDirectControls: false,
    openTarget: { view: "bitacora", label: "Abrir en Bitácora" },
    payload: {
      kind: "query",
      title: "Asistencia en el ciclo",
      subtitle: `${state.schoolYear.start} al ${state.today} · ${totals.classDays} días de clase`,
      source: "Fuente: Bitácora · Asistencia (solo registros del grupo activo)",
      thresholdPct: 80,
      rows,
      followUps: [
        { label: "Armar ficha de grupo", prompt: "Arma la ficha de grupo" },
        { label: "Ver informe de rezago", prompt: "Informe de rezago de diciembre" },
      ],
    },
  };
}

/** Construye una tarjeta de importación de planeación (importar/01–08) respetando decisión 9 y ciclo escolar. */
export function buildImportPlanningTurn(
  state: GroupState,
  scenario: ImportCardPayload["scenario"],
  fileName: string,
  userText: string | null,
  previousSnapshot?: GroupState,
): LunaTurn {
  const baseProjects: ImportedProject[] = [
    {
      id: "pj-1",
      title: "Periódico mural de mi comunidad",
      field: "Lenguajes",
      product: "Periódico mural",
      dateRange: "30 nov – 4 dic",
      instrumentLabel: "Rúbrica · 4 niveles",
      instrumentKind: "rubric",
      isCurrent: true,
      todayAnnexes: [10, 11, 12],
      signals: [],
    },
    {
      id: "pj-2",
      title: "Fuerzas y rampas en la escuela",
      field: "Saberes y pensamiento científico",
      product: "Rampa experimental",
      dateRange: "7 – 11 dic",
      instrumentLabel: "Rúbrica y escala valorativa",
      instrumentKind: "scale",
      signals: [],
    },
    {
      id: "pj-3",
      title: "Obra artística comunitaria",
      field: "Ética, naturaleza y sociedades",
      product: "Obra artística",
      dateRange: "14 – 17 dic",
      instrumentLabel: "Lista de cotejo",
      instrumentKind: "checklist",
      signals: [],
    },
  ];

  // Detect real calendar collision from schoolYear (e.g., Dec 18 or any CTE/holiday in December)
  const dec18: ISODate = "2026-12-18";
  const collisionDate = !isClassDay(dec18, state.schoolYear)
    ? dec18
    : state.schoolYear.nonClassDays.find((d) => d.date.startsWith("2026-12"))?.date ?? "2026-12-18";
  const movedTo = previousClassDay(collisionDate, state.schoolYear) ?? "2026-12-17";

  if (scenario === "unreadable") {
    return {
      id: nextTurnId(),
      createdAt: formatClock(),
      userText,
      mentions: [],
      assistantText:
        "No pude leer las fechas ni los anexos del archivo, así que no guardé nada. Puedes adjuntar el PDF original o escribir las fechas en Planeación.",
      status: "pending",
      hasDirectControls: false,
      payload: {
        kind: "import",
        scenario: "unreadable",
        fileName,
        periodLabel: "No se guardó",
        classDaysCount: 0,
        instrumentsCount: 0,
        instrumentsTotal: 0,
        projects: [],
        errorSummary: "Encontré 3 títulos de proyecto, pero ninguna fecha ni anexo legible.",
        errorHint: "Una foto más cercana o el PDF original suelen funcionar.",
      },
    };
  }

  if (scenario === "reading") {
    return {
      id: nextTurnId(),
      createdAt: formatClock(),
      userText,
      mentions: [],
      assistantText: "Leyendo tu planeación… Los proyectos aparecen conforme los leo; puedes seguir escribiendo o cancelar.",
      status: "query",
      hasDirectControls: false,
      payload: {
        kind: "import",
        scenario: "reading",
        fileName,
        periodLabel: "Cronograma listo · instrumentos 5 de 8",
        classDaysCount: 14,
        instrumentsCount: 5,
        instrumentsTotal: 8,
        projects: baseProjects.slice(0, 2),
        progressText: "Leyendo instrumentos de los 3 proyectos…",
      },
    };
  }

  let status: LunaTurn["status"] = "saved";
  let assistantText =
    "Guardé tu planeación de diciembre en el ciclo escolar. Hoy jueves 3 de diciembre tocan los anexos 10, 11 y 12.";
  let instrumentsCount = 8;
  let replacesLabel: string | undefined;
  let changesCount: number | undefined;

  if (scenario === "doubtful-date") {
    status = "suggestion";
    assistantText =
      "Guardé la planeación. El cronograma no precisaba el día del anexo 13, así que lo acomodé el viernes 4 de diciembre; puedes moverlo desde su fila.";
    baseProjects[0]!.signals.push({
      id: "sig-date",
      kind: "doubtful-date",
      message: "Anexo 13 asignado al viernes 4 dic",
      detail: "El cronograma no indicaba el día exacto; queda guardado ahí.",
      appliedDate: "2026-12-04",
    });
  } else if (scenario === "missing-instrument") {
    status = "suggestion";
    assistantText =
      "Guardé los 3 proyectos. Al proyecto de la rampa le falta su rúbrica (no la inventé); puedes adjuntarla o elegir una en Evaluar.";
    instrumentsCount = 7;
    baseProjects[1]!.instrumentLabel = null;
    baseProjects[1]!.signals.push({
      id: "sig-inst",
      kind: "missing-instrument",
      message: "Falta la rúbrica de la rampa",
      detail: "El cronograma la pide para el 11 dic. Proyecto guardado sin instrumento.",
    });
  } else if (scenario === "calendar-collision") {
    status = "suggestion";
    assistantText = `Guardé la planeación. El anexo 37 caía el ${collisionDate} (día sin clase en tu ciclo), así que lo moví al día de clase anterior (${movedTo}).`;
    baseProjects[2]!.dateRange = `14 – ${movedTo.slice(8)} dic`;
    baseProjects[2]!.signals.push({
      id: "sig-cal",
      kind: "calendar-collision",
      message: `Anexo 37 movido de ${collisionDate} a ${movedTo}`,
      detail: "En tu ciclo escolar ese día no hay clase; quedó guardado el día de clase anterior.",
      originalDate: collisionDate,
      appliedDate: movedTo,
    });
  } else if (scenario === "new-version") {
    status = "corrected";
    replacesLabel = "Reemplaza la versión del 28 nov";
    changesCount = 2;
    assistantText =
      "Reemplacé la versión del 28 nov. Cambiaron 2 detalles y todos tus registros de asistencia, anexos y evaluaciones quedaron intactos.";
    baseProjects[0]!.changedSummary = "Anexo 12 pasa del 3 dic al 4 dic";
    baseProjects[2]!.changedSummary = "Cierre ajustado al 17 dic";
  }

  return {
    id: nextTurnId(),
    createdAt: formatClock(),
    userText,
    mentions: [],
    assistantText,
    status,
    hasDirectControls: false,
    undoSnapshot: previousSnapshot,
    undoExpiresAt: Date.now() + 8000,
    openTarget: { view: "bitacora", label: "Abrir en Bitácora" },
    payload: {
      kind: "import",
      scenario,
      fileName,
      periodLabel: replacesLabel
        ? `Nueva versión · ${replacesLabel.toLowerCase()}`
        : "30 nov – 17 dic · 14 días de clase",
      classDaysCount: 14,
      instrumentsCount,
      instrumentsTotal: 8,
      projects: baseProjects,
      replacesLabel,
      changesCount,
    },
  };
}

export interface LunaExecutionResult {
  turn: LunaTurn;
  /** Si esta acción corrige una tarjeta previa del mismo tipo y día, id de tipo a atenuar. */
  replacesKind?: "attendance" | "annex";
  /** Nuevo estado de impresora si se modificó. */
  nextPrinter?: PrinterPrefs;
}

/**
 * Ejecuta una frase de la docente en el motor local de reglas de Luna (sin IA).
 * Aplica los cambios de inmediato en GroupRepository o PrinterPrefs (Spec 0016 decisión 9).
 */
export function runLunaCommand(
  rawText: string,
  repo: GroupRepository,
  printer: PrinterPrefs,
  options?: { offline?: boolean },
): LunaExecutionResult {
  const text = rawText.trim();
  const norm = normalizeText(text);
  const before = repo.snapshot();
  const date = before.today;
  const offline = Boolean(options?.offline);

  // 1. Out-of-scope / limits checks (never send outside Acenta, never auto-convert grades)
  if (
    /\b(whatsapp|envia.*correo|manda.*papas|manda.*familias|manda.*mensaje|sms|telegram)\b/.test(norm)
  ) {
    return {
      turn: {
        id: nextTurnId(),
        createdAt: formatClock(),
        userText: text,
        mentions: [],
        assistantText:
          "No puedo enviar mensajes a familias, WhatsApp ni correos fuera de Acenta (solo puedo enviar anexos a tu impresora configurada).",
        status: "query",
        hasDirectControls: false,
        payload: {
          kind: "limits",
          reason: "Luna no realiza envíos externos ni simula acciones que no puede ejecutar.",
          suggestions: [
            { label: "Registrar asistencia de hoy", prompt: "Hoy faltaron Mateo y Ximena" },
            { label: "Consultar faltas del ciclo", prompt: "¿Quién lleva más faltas?" },
            { label: "Ajustar impresora", prompt: "2 copias, a las 7" },
          ],
        },
      },
    };
  }

  if (/\b(convierte.*calificacion(?:es)?|convierte.*niveles|boleta automatica|pon.*calificacion(?:es)?.*boleta)\b/.test(norm)) {
    return {
      turn: {
        id: nextTurnId(),
        createdAt: formatClock(),
        userText: text,
        mentions: [],
        assistantText:
          "Los niveles cualitativos (1–4) nunca se convierten automáticamente a calificación 5–10; la calificación de boleta la decides tú.",
        status: "query",
        hasDirectControls: false,
        openTarget: { view: "evaluar", label: "Abrir en Evaluar" },
        payload: {
          kind: "limits",
          reason: "Puedo abrir tus rúbricas o listas de cotejo para capturar niveles 1–4 y mostrar el resumen del grupo.",
          suggestions: [
            { label: "Calificar periódico mural", prompt: "Califica el periódico mural" },
            { label: "Lista de cotejo", prompt: "Lista de cotejo de obra artística" },
          ],
        },
      },
    };
  }

  // 2. Printer settings: "{n} copias" and/or "a las {hora}" (instant apply in ochre + Revertir, NO confirmation!)
  const copiesMatch = norm.match(/\b(\d{1,2})\s*copias?\b/);
  const timeMatch = norm.match(/\ba las\s*(\d{1,2})(?::(\d{2}))?\b/);
  if (copiesMatch || timeMatch) {
    const next: PrinterPrefs = { ...printer };
    if (copiesMatch) next.copies = Math.max(1, Math.min(40, Number(copiesMatch[1])));
    if (timeMatch) {
      const hh = String(Math.min(23, Number(timeMatch[1]))).padStart(2, "0");
      const mm = timeMatch[2] ?? "00";
      next.time = `${hh}:${mm}`;
    }
    const changes: string[] = [];
    if (next.copies !== printer.copies) changes.push(`${next.copies} copias`);
    if (next.time !== printer.time) changes.push(`a las ${next.time}`);
    return {
      nextPrinter: next,
      turn: {
        id: nextTurnId(),
        createdAt: formatClock(),
        userText: text,
        mentions: [],
        assistantText: changes.length
          ? `Listo, apliqué el ajuste de impresión (${changes.join(", ")}). Rige desde la siguiente impresión programada.`
          : "Tu impresora ya tenía esos mismos valores configurados.",
        status: offline ? "pending" : "suggestion",
        hasDirectControls: true, // has direct Revertir button -> no 8s Deshacer
        undoPrinterSnapshot: { ...printer },
        retryCount: offline ? 1 : undefined,
        lastAttemptAt: offline ? formatClock() : undefined,
        payload: {
          kind: "settings",
          before: { ...printer },
          after: next,
          note: "Se aplica desde la siguiente impresión programada. La cola de hoy no cambia.",
        },
      },
    };
  }

  // 3. Query: "¿quién lleva más faltas?"
  if (/\b(quien lleva mas faltas|mas faltas|faltas del grupo|asistencia del grupo|asistencia en el ciclo)\b/.test(norm)) {
    return { turn: buildAbsencesQueryTurn(before, text) };
  }

  // 4. Attendance correction: "{nombre} sí vino" / "{nombre} sí asistió"
  if (/\b(si vino|si vinieron|si asistio|si asistieron)\b/.test(norm)) {
    const { resolved, mentions } = resolveStudentsInText(text, before, { mode: "present", date });
    if (resolved.length > 0) {
      const target = resolved[0]!;
      const prevStatus = attendanceStatusOf(before.attendance, target.studentId, date);
      if (!offline) {
        for (const r of resolved) repo.setAttendanceStatus(r.studentId, date, "present");
      }
      const student = before.students.find((s) => s.id === target.studentId)!;
      const disambiguations: DisambiguationChoice[] = resolved
        .filter((r) => r.ambiguous)
        .map((r) => ({
          mention: r.mention,
          chosenId: r.studentId,
          candidates: r.candidates,
          reason: r.reason,
          target: { kind: "attendance", status: "present", date },
        }));
      return {
        replacesKind: "attendance",
        turn: {
          id: nextTurnId(),
          createdAt: formatClock(),
          userText: text,
          mentions,
          assistantText: `Corregí la asistencia de ${displayShortStudent(student)}: quedó como «Asistió».`,
          status: offline ? "pending" : disambiguations.length > 0 ? "suggestion" : "corrected",
          hasDirectControls: true,
          openTarget: { view: "bitacora", label: "Abrir en Bitácora" },
          retryCount: offline ? 1 : undefined,
          lastAttemptAt: offline ? formatClock() : undefined,
          payload: {
            kind: "attendance",
            date,
            affectedIds: resolved.map((r) => r.studentId),
            disambiguations,
            correctionDiff: { studentId: target.studentId, from: prevStatus, to: "present" },
          },
        },
      };
    }
  }

  // 5. Attendance late: "{nombre} llegó tarde" / "retardo"
  if (/\b(llego tarde|llegaron tarde|retardo)\b/.test(norm)) {
    const { resolved, mentions } = resolveStudentsInText(text, before, { mode: "late", date });
    if (resolved.length > 0) {
      if (!offline) {
        for (const r of resolved) repo.setAttendanceStatus(r.studentId, date, "late");
      }
      const disambiguations: DisambiguationChoice[] = resolved
        .filter((r) => r.ambiguous)
        .map((r) => ({
          mention: r.mention,
          chosenId: r.studentId,
          candidates: r.candidates,
          reason: r.reason,
          target: { kind: "attendance", status: "late", date },
        }));
      const names = resolved
        .map((r) => displayShortStudent(before.students.find((s) => s.id === r.studentId)!))
        .join(", ");
      return {
        turn: {
          id: nextTurnId(),
          createdAt: formatClock(),
          userText: text,
          mentions,
          assistantText: `Registré retardo para ${names}. Los demás siguen como estaban.`,
          status: offline ? "pending" : disambiguations.length > 0 ? "suggestion" : "saved",
          hasDirectControls: true,
          openTarget: { view: "bitacora", label: "Abrir en Bitácora" },
          retryCount: offline ? 1 : undefined,
          lastAttemptAt: offline ? formatClock() : undefined,
          payload: {
            kind: "attendance",
            date,
            affectedIds: resolved.map((r) => r.studentId),
            disambiguations,
          },
        },
      };
    }
  }

  // 6. Attendance absences: "faltaron / no vinieron / no vino {nombres}"
  if (/\b(faltaron|falto|no vinieron|no vino)\b/.test(norm)) {
    const { resolved, mentions } = resolveStudentsInText(text, before, { mode: "absent", date });
    if (resolved.length > 0) {
      if (!offline) {
        for (const r of resolved) repo.setAttendanceStatus(r.studentId, date, "absent");
        // «Faltaron X»: el resto del grupo queda en «Asistió», así que la lista del día queda cerrada.
        repo.completeAttendance(date);
      }
      const disambiguations: DisambiguationChoice[] = resolved
        .filter((r) => r.ambiguous)
        .map((r) => ({
          mention: r.mention,
          chosenId: r.studentId,
          candidates: r.candidates,
          reason: r.reason,
          target: { kind: "attendance", status: "absent", date },
        }));
      const names = resolved
        .map((r) => displayShortStudent(before.students.find((s) => s.id === r.studentId)!))
        .join(", ");
      return {
        turn: {
          id: nextTurnId(),
          createdAt: formatClock(),
          userText: text,
          mentions,
          assistantText:
            disambiguations.length > 0
              ? `Registré las faltas de hoy (${names}). Hay un nombre repetido en el grupo: apliqué la mejor coincidencia y puedes cambiarla si era otra.`
              : `Registré las faltas de hoy (${names}). El resto del grupo quedó en «Asistió».`,
          status: offline ? "pending" : disambiguations.length > 0 ? "suggestion" : "saved",
          hasDirectControls: true,
          openTarget: { view: "bitacora", label: "Abrir en Bitácora" },
          retryCount: offline ? 1 : undefined,
          lastAttemptAt: offline ? formatClock() : undefined,
          payload: {
            kind: "attendance",
            date,
            affectedIds: resolved.map((r) => r.studentId),
            disambiguations,
          },
        },
      };
    }
  }

  // 7. Annexes: "{nombre} sí lo entregó" (correction)
  if (/\b(si lo entrego|si entrego|si lo hizo)\b/.test(norm)) {
    const annexNumMatch = norm.match(/anexo\s*(\d+)/);
    const dayAnnexes = before.annexes.filter((a) => a.date === date);
    const targetAnnex =
      (annexNumMatch
        ? before.annexes.find((a) => normalizeText(a.title).includes(`anexo ${annexNumMatch[1]}`))
        : null) ?? dayAnnexes[0] ?? before.annexes[0];

    if (targetAnnex) {
      const { resolved, mentions } = resolveStudentsInText(text, before, {
        mode: "annex-done",
        date: targetAnnex.date,
        annexId: targetAnnex.id,
      });
      if (resolved.length > 0) {
        if (!offline) {
          for (const r of resolved) repo.setAnnexMark(targetAnnex.id, r.studentId, true);
        }
        const firstStudent = before.students.find((s) => s.id === resolved[0]!.studentId)!;
        const numMatch = targetAnnex.title.match(/(\d+)/);
        const annexNumber = numMatch ? Number(numMatch[1]) : 10;
        const disambiguations: DisambiguationChoice[] = resolved
          .filter((r) => r.ambiguous)
          .map((r) => ({
            mention: r.mention,
            chosenId: r.studentId,
            candidates: r.candidates,
            reason: r.reason,
            target: { kind: "annex", annexId: targetAnnex.id, done: true },
          }));
        return {
          replacesKind: "annex",
          turn: {
            id: nextTurnId(),
            createdAt: formatClock(),
            userText: text,
            mentions,
            assistantText: `Corregí ${targetAnnex.title}: ${displayShortStudent(firstStudent)} ahora aparece como «Cumplió».`,
            status: offline ? "pending" : disambiguations.length > 0 ? "suggestion" : "corrected",
            hasDirectControls: true,
            openTarget: { view: "bitacora", label: "Abrir en Bitácora" },
            retryCount: offline ? 1 : undefined,
            lastAttemptAt: offline ? formatClock() : undefined,
            payload: {
              kind: "annex",
              date: targetAnnex.date,
              annexId: targetAnnex.id,
              annexNumber,
              affectedIds: resolved.map((r) => r.studentId),
              disambiguations,
              correctionDiff: {
                studentId: firstStudent.id,
                from: "No lo hizo",
                to: "Cumplió",
              },
            },
          },
        };
      }
    }
  }

  // 8. Annexes: "el anexo {n} no lo hicieron {nombres}"
  const annexMatch = norm.match(/\banexo\s*(\d+)\b/);
  if (annexMatch) {
    const annexNumber = Number(annexMatch[1]);
    let targetAnnex = before.annexes.find(
      (a) => a.date === date && normalizeText(a.title).includes(`anexo ${annexNumber}`),
    );
    if (!targetAnnex) {
      targetAnnex = before.annexes.find((a) => normalizeText(a.title).includes(`anexo ${annexNumber}`));
    }
    let annexId = targetAnnex?.id ?? "";
    if (!targetAnnex && !offline) {
      annexId = repo.addAnnex(date, {
        title: `Anexo ${annexNumber} · Actividad del cronograma`,
        subject: "Lenguajes",
        project: "Periódico mural de mi comunidad",
      });
    }
    const snap = repo.snapshot();
    const resolvedAnnex = snap.annexes.find((a) => a.id === annexId) ?? snap.annexes.find((a) => a.date === date);
    if (resolvedAnnex) {
      const { resolved, mentions } = resolveStudentsInText(text, snap, {
        mode: "annex-not-done",
        date: resolvedAnnex.date,
        annexId: resolvedAnnex.id,
      });
      if (!offline) {
        repo.markAllDone(resolvedAnnex.id);
        for (const r of resolved) repo.setAnnexMark(resolvedAnnex.id, r.studentId, false);
      }
      const disambiguations: DisambiguationChoice[] = resolved
        .filter((r) => r.ambiguous)
        .map((r) => ({
          mention: r.mention,
          chosenId: r.studentId,
          candidates: r.candidates,
          reason: r.reason,
          target: { kind: "annex", annexId: resolvedAnnex.id, done: false },
        }));
      return {
        turn: {
          id: nextTurnId(),
          createdAt: formatClock(),
          userText: text,
          mentions,
          assistantText: resolved.length
            ? `Guardé ${resolvedAnnex.title}: marqué quienes no lo entregaron, los demás presentes quedaron en «Cumplió» y quienes faltaron no cuentan.`
            : `Abrí ${resolvedAnnex.title}. Todos los presentes quedaron en «Cumplió»; toca cualquier alumno para ajustar.`,
          status: offline ? "pending" : disambiguations.length > 0 ? "suggestion" : "saved",
          hasDirectControls: true,
          openTarget: { view: "bitacora", label: "Abrir en Bitácora" },
          retryCount: offline ? 1 : undefined,
          lastAttemptAt: offline ? formatClock() : undefined,
          payload: {
            kind: "annex",
            date: resolvedAnnex.date,
            annexId: resolvedAnnex.id,
            annexNumber,
            affectedIds: resolved.map((r) => r.studentId),
            disambiguations,
            nextAnnexNumber: annexNumber < 12 ? annexNumber + 1 : null,
          },
        },
      };
    }
  }

  // 9. Instruments in chat (#153): Lista de cotejo
  if (/\b(lista de cotejo|todo en si)\b/.test(norm)) {
    const inst = findInstrument(before.instruments, text, "checklist");
    if (inst) {
      const defaultedYes = /\btodo en si\b/.test(norm);
      const firstContent = inst.items[0]?.contentId ?? before.contents[0]!.id;
      if (defaultedYes && !offline) {
        const activeStudents = before.students.filter((s) => enrolledOn(s, date));
        for (const item of inst.items) {
          for (const st of activeStudents) {
            if (attendanceStatusOf(before.attendance, st.id, date) === "absent") continue;
            repo.setGrade(inst.id, st.id, item.contentId, 2, date);
          }
        }
        // If user also named exceptions ("menos Diego"), set them to No (1)
        const { resolved } = resolveStudentsInText(text, before, { mode: "annex-not-done", date });
        for (const r of resolved) {
          repo.setGrade(inst.id, r.studentId, firstContent, 1, date);
        }
      }
      return {
        turn: {
          id: nextTurnId(),
          createdAt: formatClock(),
          userText: text,
          mentions: [],
          assistantText: defaultedYes
            ? `Apliqué «Sí» a los presentes en ${inst.title} y dejé las casillas listas para ajustar de un toque.`
            : `Abrí ${inst.title}. Toca cualquier casilla para marcar Sí o No; cada toque se guarda al instante.`,
          status: offline ? "pending" : "saved",
          hasDirectControls: true,
          openTarget: { view: "evaluar", label: "Abrir en Evaluar" },
          payload: {
            kind: "instrument",
            instrumentId: inst.id,
            instrumentKind: "checklist",
            activeContentId: firstContent,
            activeStudentIndex: 0,
            defaultedYes,
          },
        },
      };
    }
  }

  // 10. Instruments in chat (#153): Escala valorativa
  if (/\b(escala valorativa|trabajo en equipo|rampa)\b/.test(norm)) {
    const inst = findInstrument(before.instruments, text, "scale");
    if (inst) {
      return {
        turn: {
          id: nextTurnId(),
          createdAt: formatClock(),
          userText: text,
          mentions: [],
          assistantText: `Abrí ${inst.title} (escala valorativa de 4 grados). Usa las teclas 1–4 o toca el grado; quienes faltaron hoy quedan para después.`,
          status: offline ? "pending" : "saved",
          hasDirectControls: true,
          openTarget: { view: "evaluar", label: "Abrir en Evaluar" },
          payload: {
            kind: "instrument",
            instrumentId: inst.id,
            instrumentKind: "scale",
            activeContentId: inst.items[0]?.contentId ?? before.contents[0]!.id,
            activeStudentIndex: 0,
          },
        },
      };
    }
  }

  // 11. Instruments in chat (#153): Rúbrica 4 niveles ("Califica el periódico mural")
  if (/\b(califica|calificar|rubrica)\b/.test(norm)) {
    const inst = findInstrument(before.instruments, text, "rubric");
    if (inst) {
      return {
        turn: {
          id: nextTurnId(),
          createdAt: formatClock(),
          userText: text,
          mentions: [],
          assistantText: `Vamos con ${inst.title}. Un alumno a la vez con las teclas 1–4; cada nivel se guarda al elegirlo y quienes faltaron quedan pendientes.`,
          status: offline ? "pending" : "saved",
          hasDirectControls: true,
          openTarget: { view: "evaluar", label: "Abrir en Evaluar" },
          payload: {
            kind: "instrument",
            instrumentId: inst.id,
            instrumentKind: "rubric",
            activeContentId: inst.items[0]?.contentId ?? before.contents[0]!.id,
            activeStudentIndex: 0,
          },
        },
      };
    }
  }

  // 12. Ficha de grupo de zona (#160): "arma la ficha de grupo"
  if (/\b(ficha de grupo|arma la ficha)\b/.test(norm)) {
    const moment: FichaMomentId =
      norm.includes("tercer") || norm.includes("3er") || norm.includes("junio")
        ? "m3"
        : norm.includes("segundo") || norm.includes("2o") || norm.includes("abril") || norm.includes("mayo")
          ? "m2"
          : "m1";
    return { turn: buildFichaGrupoTurn(before, moment, text) };
  }

  // 13. Informe de rezago (#161): "informe de rezago" / "rezago de noviembre" / "rezago del 1er trimestre"
  if (/\b(informe de rezago|rezago de|rezago del|reporte de rezago)\b/.test(norm)) {
    const monthMatch = norm.match(
      /\b(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/,
    );
    const trimesterMatch = norm.match(
      /\b((?:primer|1\.?er|1o|1º|segundo|2\.?o|2\.?º|2o|2º|tercer|3\.?er|3o|3º)\s*trimestre)\b/,
    );
    const periodLabel = monthMatch
      ? monthMatch[1]!
      : trimesterMatch
        ? trimesterMatch[1]!
        : /\bciclo\b/.test(norm)
          ? "ciclo"
          : defaultRezagoPeriodLabel(before);
    return { turn: buildInformeRezagoTurn(before, periodLabel, text) };
  }

  // 14. Importar planeación via prompt
  if (/\b(importa|importar|cronograma|planeacion.*\.pdf)\b/.test(norm)) {
    const scenario: ImportCardPayload["scenario"] =
      norm.includes("ilegible") || norm.includes("escaneado")
        ? "unreadable"
        : norm.includes("nueva version") || norm.includes("v2")
          ? "new-version"
          : norm.includes("cte") || norm.includes("calendario") || norm.includes("choca")
            ? "calendar-collision"
            : norm.includes("falta") || norm.includes("sin rubrica")
              ? "missing-instrument"
              : norm.includes("duda") || norm.includes("dudosa")
                ? "doubtful-date"
                : "clean";
    return {
      turn: buildImportPlanningTurn(
        before,
        scenario,
        scenario === "unreadable" ? "Cronograma escaneado.jpg" : "Planeación de diciembre.pdf",
        text,
        before,
      ),
    };
  }

  // 15. Fallback limits response (Spec 0016: honest limits + available tools, never simulates)
  return {
    turn: {
      id: nextTurnId(),
      createdAt: formatClock(),
      userText: text,
      mentions: [],
      assistantText:
        "Aún no tengo una regla para esa petición en Luna local, así que no modifiqué ningún registro. Puedes usar cualquiera de estas herramientas:",
      status: "query",
      hasDirectControls: false,
      payload: {
        kind: "limits",
        reason: "Luna solo ejecuta herramientas reales del grupo y nunca simula cambios que no realizó.",
        suggestions: [
          { label: "Pasar lista", prompt: "Hoy faltaron Mateo, Ximena y Camila" },
          { label: "Anexo 10 del día", prompt: "El anexo 10 no lo hicieron Diego y Paula" },
          { label: "Calificar rúbrica", prompt: "Califica el periódico mural" },
          { label: "¿Quién lleva más faltas?", prompt: "¿Quién lleva más faltas?" },
          { label: "Arma la ficha de grupo", prompt: "Arma la ficha de grupo" },
          { label: "Informe de rezago", prompt: "Informe de rezago" },
          { label: "Ajustar impresora", prompt: "2 copias, a las 7" },
        ],
      },
    },
  };
}

/** Construye la tarjeta interactiva de Ficha de grupo de zona (#160). */
export function buildFichaGrupoTurn(
  state: GroupState,
  moment: FichaMomentId = "m1",
  userText: string | null = null,
): LunaTurn {
  const payload = createInitialFichaPayload(state, moment);
  const snap = computeFichaSnapshot(state, payload);
  const missing = snap.totalSections - snap.completedCount;
  return {
    id: nextTurnId(),
    createdAt: formatClock(),
    userText,
    mentions: [],
    assistantText: `Llené ${snap.completedCount} de ${snap.totalSections} apartados de la ficha (${snap.moment.label}) con lo que ya está en Bitácora y Alumnos. Me faltan ${missing} apartados que solo tú puedes capturar (USAER/BAP queda oculto por privacidad salvo que lo actives).`,
    status: "suggestion",
    hasDirectControls: true,
    openTarget: { view: "alumnos", label: "Abrir en Alumnos" },
    payload,
  };
}

/** Construye la tarjeta interactiva de Informe de rezago académico (#161). */
export function buildInformeRezagoTurn(
  state: GroupState,
  periodLabel?: string,
  userText: string | null = null,
): LunaTurn {
  const payload = createInitialRezagoPayload(state, periodLabel);
  const resolvedLabel = payload.periodLabel;
  return {
    id: nextTurnId(),
    createdAt: formatClock(),
    userText,
    mentions: [],
    assistantText: `Armé el borrador del informe de rezago de ${resolvedLabel} con tus registros reales del periodo. Cada dato indica de dónde salió y lo que Luna no sabe queda en ocre para que lo completes antes de copiar o imprimir.`,
    status: "query",
    hasDirectControls: true,
    openTarget: { view: "entrega", label: "Abrir en Entrega del mes" },
    payload,
  };
}

/** Abre directamente la tarjeta correspondiente desde el botón `+` sin escribir nada (chat/12). */
export function runQuickTool(
  action: QuickToolAction,
  repo: GroupRepository,
  printer: PrinterPrefs,
): LunaExecutionResult {
  const state = repo.snapshot();
  const date = state.today;

  if (action === "attendance") {
    const absentIds = state.students
      .filter((s) => enrolledOn(s, date) && attendanceStatusOf(state.attendance, s.id, date) !== "present")
      .map((s) => s.id);
    return {
      turn: {
        id: nextTurnId(),
        createdAt: formatClock(),
        userText: null,
        mentions: [],
        assistantText: "Aquí tienes la asistencia de hoy. Toca cualquier alumno para marcar Faltó o Retardo; cada toque se guarda al instante.",
        status: "saved",
        hasDirectControls: true,
        openTarget: { view: "bitacora", label: "Abrir en Bitácora" },
        payload: {
          kind: "attendance",
          date,
          affectedIds: absentIds.length ? absentIds : state.students.slice(0, 5).map((s) => s.id),
          disambiguations: [],
        },
      },
    };
  }
  if (action === "annex") {
    const annex = state.annexes.find((a) => a.date === date) ?? state.annexes[0];
    return {
      turn: {
        id: nextTurnId(),
        createdAt: formatClock(),
        userText: null,
        mentions: [],
        assistantText: annex
          ? `Abrí ${annex.title}. Toca un alumno para cambiar entre Cumplió y No lo hizo.`
          : "No hay anexos registrados para hoy todavía.",
        status: "saved",
        hasDirectControls: true,
        openTarget: { view: "bitacora", label: "Abrir en Bitácora" },
        payload: {
          kind: "annex",
          date,
          annexId: annex?.id ?? "",
          annexNumber: 10,
          affectedIds: state.students.slice(0, 6).map((s) => s.id),
          disambiguations: [],
          nextAnnexNumber: 11,
        },
      },
    };
  }
  if (action === "rubric") return runLunaCommand("Califica el periódico mural", repo, printer);
  if (action === "checklist") return runLunaCommand("Lista de cotejo de obra artística", repo, printer);
  if (action === "scale") return runLunaCommand("Escala valorativa de la rampa", repo, printer);
  if (action === "query-absences") return { turn: buildAbsencesQueryTurn(state, null) };
  if (action === "import-planning") {
    return {
      turn: buildImportPlanningTurn(state, "clean", "Planeación de diciembre.pdf", null, state),
    };
  }
  return runLunaCommand(
    action === "ficha-grupo" ? "Arma la ficha de grupo" : "Informe de rezago de diciembre",
    repo,
    printer,
  );
}

/** Verifica si el archivo adjunto corresponde a un escenario de importación reconocible. */
export function inferImportScenario(fileName: string): ImportCardPayload["scenario"] {
  const n = normalizeText(fileName);
  if (/\.(jpg|jpeg|png|webp)$/.test(n) || n.includes("escaneado") || n.includes("ilegible")) {
    return "unreadable";
  }
  if (n.includes("v2") || n.includes("version") || n.includes("corregida")) return "new-version";
  if (n.includes("cte") || n.includes("calendario") || n.includes("choca")) return "calendar-collision";
  if (n.includes("sin-rubrica") || n.includes("falta")) return "missing-instrument";
  if (n.includes("duda")) return "doubtful-date";
  return "clean";
}

export { schoolYearRange };
