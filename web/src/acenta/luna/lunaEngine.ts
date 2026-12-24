import {
  attendanceMarkOf,
  attendanceStatusOf,
  attendanceTotals,
  byList,
  captureDayAtOrBefore,
  enrolledOn,
  formatLong,
  localTodayISO,
  schoolYearRange,
  type AttendanceStatus,
  type GroupRepository,
  type GroupState,
  type ISODate,
  type Instrument,
  type InstrumentKind,
  type Student,
} from "../grupo";
import type {
  DisambiguationChoice,
  FichaMomentId,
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
export function studentTokens(student: Student): {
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
  today: ISODate = localTodayISO(),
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

/** Mención ya reconocida en el mensaje, con quiénes puede ser. `start` es -1 si no se ubica en el texto. */
export interface GivenMention {
  raw: string;
  start: number;
  end: number;
  candidates: string[];
}

/** Lo que pidió la docente, ya entendido por la IA y comprobado contra el grupo (spec 0023). */
export type LunaOrder =
  | { kind: "absent" | "late" | "present"; students: GivenMention[]; date: ISODate }
  | { kind: "all-present"; date: ISODate }
  | { kind: "annex-done" | "annex-not-done"; students: GivenMention[]; annexNumber: number }
  | {
      kind: "instrument";
      query: string;
      preferred: InstrumentKind;
      students: GivenMention[];
      /** El ya elegido; sin él se busca por `query`. */
      instrumentId?: string;
    }
  | { kind: "absences" | "no-messages" | "no-conversion" }
  | { kind: "ficha"; moment: FichaMomentId }
  | { kind: "rezago"; period: string }
  | { kind: "printer"; copies: number | null; time: string | null };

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
    /** Con menciones ya reconocidas no se interpreta el texto. */
    given?: readonly GivenMention[];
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

  if (context.given) {
    // Primero quien no se confunde: en «Ana y Ana López», la otra Ana es la primera.
    const clearFirst = [...context.given].sort((a, b) => a.candidates.length - b.candidates.length);
    for (const mention of clearFirst) {
      const matches = active.filter((s) => mention.candidates.includes(s.id));
      const free = matches.filter((s) => !picked.has(s.id));
      if (!free.length) continue;
      const { chosen, reason } = chooseCandidate(free);
      picked.add(chosen.id);
      const ambiguous = matches.length > 1;
      const candidates = matches.map((s) => s.id);
      resolved.push({ studentId: chosen.id, mention: mention.raw, ambiguous, candidates, reason });
      if (mention.start >= 0) mentions.push({ ...mention, studentId: chosen.id, ambiguous, candidates });
    }
    mentions.sort((a, b) => a.start - b.start);
    return { resolved, mentions };
  }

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

/** «Hazme una rúbrica para…» pide un material nuevo; no es calificar uno que ya existe. */
const asksForNewInstrument = (n: string) =>
  /\b(haz|hazme|elabora|elaborame|crea|creame|prepara|preparame|arma|armame|genera|generame|disena|dame|quiero|necesito)\s+(una|otra)( nueva)? (rubrica|lista de cotejo|escala valorativa)\b/.test(n) &&
  !/\b(todo en si|califica)\b/.test(n);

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
    (!asksForNewInstrument(n) &&
      (/\b(califica|calificar|rubrica)\b/.test(n) ||
        /\b(lista de cotejo|todo en si)\b/.test(n) ||
        /\b(escala valorativa|trabajo en equipo de la rampa)\b/.test(n))) ||
    /\b(quien lleva mas faltas|mas faltas|faltas del grupo|asistencia del grupo|asistencia en el ciclo)\b/.test(n) ||
    /\b\d+\s*copias?\b/.test(n) ||
    /\ba las\s*\d{1,2}(?::\d{2})?\b/.test(n) ||
    /\b(ficha de grupo|arma la ficha)\b/.test(n) ||
    /\b(informe de rezago|rezago de)\b/.test(n) ||
    /\b(whatsapp|envia.*correo|manda.*papas|manda.*familias|manda.*mensaje|convierte.*calificacion(?:es)?|boleta automatica)\b/.test(n)
  );
}

/** Anexo guardado con ese número exacto: «Anexo 1» no es «Anexo 10». */
export function findAnnexByNumber(state: GroupState, number: number, date?: ISODate) {
  const title = new RegExp(`\\banexo\\s*0*${number}\\b`);
  return state.annexes.find((a) => (!date || a.date === date) && title.test(normalizeText(a.title)));
}

/** Instrumento que nombra la orden; `null` si nombra uno que no existe, para no abrir otro. */
export function orderedInstrument(instruments: Instrument[], query: string, preferred: InstrumentKind): Instrument | null {
  const words = normalizeText(query).split(/[^a-z0-9ñ]+/).filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  const ofKind = instruments.filter((i) => i.kind === preferred);
  if (!words.length) return ofKind[0] ?? instruments[0] ?? null;
  const score = (inst: Instrument) => {
    const hay = normalizeText(`${inst.title} ${inst.project ?? ""}`);
    return words.filter((w) => hay.includes(w)).length;
  };
  const best = [...ofKind, ...instruments].reduce<Instrument | null>(
    (top, inst) => (score(inst) > (top ? score(top) : 0) ? inst : top),
    null,
  );
  return best;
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
  const totals = attendanceTotals(active, state, range);
  const byId = new Map(active.map((s) => [s.id, s]));

  const rows = totals.rows
    .map((r) => {
      const s = byId.get(r.studentId)!;
      const ratePct = r.rate !== null ? Math.round(r.rate * 1000) / 10 : null;
      return {
        studentId: s.id,
        listNumber: s.listNumber,
        name: displayShortStudent(s),
        absences: r.absent,
        lates: r.late,
        days: r.days,
        ratePct,
        belowThreshold: ratePct !== null && ratePct < 80,
      };
    })
    .sort((a, b) => b.absences - a.absences || (a.ratePct ?? 101) - (b.ratePct ?? 101))
    .slice(0, 6);

  const atRiskCount = rows.filter((r) => r.belowThreshold).length;

  return {
    id: nextTurnId(),
    createdAt: formatClock(),
    userText,
    mentions: [],
    assistantText:
      totals.group.rate === null
        ? "Aún no hay asistencia registrada en este ciclo. En cuanto pases lista, te digo quién acumula faltas."
        : atRiskCount > 0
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

/** Aviso sin cambios en el grupo: qué no se pudo hacer y cómo pedirlo. */
export function buildNoticeTurn(
  userText: string,
  assistantText: string,
  reason: string,
  suggestions: { label: string; prompt: string }[],
  view: "alumnos" | "bitacora" | "evaluar",
): LunaTurn {
  const label = { alumnos: "Abrir en Alumnos", bitacora: "Abrir en Bitácora", evaluar: "Abrir en Evaluar" }[view];
  return {
    id: nextTurnId(),
    createdAt: formatClock(),
    userText,
    mentions: [],
    assistantText,
    status: "query",
    hasDirectControls: false,
    openTarget: { view, label },
    payload: { kind: "limits", reason, suggestions },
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
  options?: {
    offline?: boolean;
    order?: LunaOrder;
    /** Alumnos ya reconocidos en el mensaje; sin esto se buscan palabra por palabra. */
    given?: readonly GivenMention[];
    /** Qué contestar si las reglas de texto fueran a dar el anexo por entregado a todos sin que la frase lo diga. */
    insteadOfAnnexForAll?: () => LunaExecutionResult;
  },
): LunaExecutionResult {
  const text = rawText.trim();
  const norm = normalizeText(text);
  const before = repo.snapshot();
  const order = options?.order;
  const date =
    order && "date" in order ? order.date : (captureDayAtOrBefore(before.today, before.schoolYear) ?? before.today);
  const ofDay = date === before.today ? "de hoy" : `del ${formatLong(date).toLowerCase()}`;
  const given = order && "students" in order ? order.students : options?.given;
  const annexNumberAsked = order && "annexNumber" in order ? order.annexNumber : undefined;
  /** Con una orden ya entendida manda la orden; sin ella, las reglas de texto (respaldo). */
  const asks = (rule: RegExp, ...kinds: LunaOrder["kind"][]) => (order ? kinds.includes(order.kind) : rule.test(norm));
  const offline = Boolean(options?.offline);

  // 1. Out-of-scope / limits checks (never send outside Acenta, never auto-convert grades)
  if (asks(/\b(whatsapp|envia.*correo|manda.*papas|manda.*familias|manda.*mensaje|sms|telegram)\b/, "no-messages")) {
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
            { label: "Registrar asistencia de hoy", prompt: "Hoy faltaron #1 y #2" },
            { label: "Consultar faltas del ciclo", prompt: "¿Quién lleva más faltas?" },
            { label: "Ajustar impresora", prompt: "2 copias, a las 7" },
          ],
        },
      },
    };
  }

  if (
    asks(
      /\b(convierte.*calificacion(?:es)?|convierte.*niveles|boleta automatica|pon.*calificacion(?:es)?.*boleta)\b/,
      "no-conversion",
    )
  ) {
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
  const printerText =
    order?.kind === "printer" ? `${order.copies ?? "-"} copias a las ${order.time ?? "-"}` : order ? "" : norm;
  const copiesMatch = printerText.match(/\b(\d{1,2})\s*copias?\b/);
  const timeMatch = printerText.match(/\ba las\s*(\d{1,2})(?::(\d{2}))?\b/);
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
  if (
    asks(
      /\b(quien lleva mas faltas|mas faltas|faltas del grupo|asistencia del grupo|asistencia en el ciclo)\b/,
      "absences",
    )
  ) {
    return { turn: buildAbsencesQueryTurn(before, text) };
  }

  // 4. Attendance correction: "{nombre} sí vino" / "{nombre} sí asistió"
  const runCardBatch = (fn: () => void): string | null =>
    repo.runBatch ? repo.runBatch(fn) : (fn(), null);

  if (order?.kind === "all-present") {
    const active = before.students.filter((s) => enrolledOn(s, date)).sort(byList);
    const changed = active.filter((s) => attendanceStatusOf(before.attendance, s.id, date) !== "present");
    const undoOperationId = runCardBatch(() => {
      for (const s of changed) repo.setAttendanceStatus(s.id, date, "present");
      repo.completeAttendance(date);
    });
    return {
      replacesKind: "attendance",
      turn: {
        id: nextTurnId(),
        createdAt: formatClock(),
        userText: text,
        mentions: [],
        assistantText: `Pasé la lista ${ofDay}: todo el grupo quedó en «Asistió».`,
        status: "saved",
        hasDirectControls: true,
        undoOperationId,
        openTarget: { view: "bitacora", label: "Abrir en Bitácora" },
        payload: {
          kind: "attendance",
          date,
          affectedIds: (changed.length ? changed : active.slice(0, 5)).map((s) => s.id),
          disambiguations: [],
        },
      },
    };
  }

  if (asks(/\b(si vino|si vinieron|si asistio|si asistieron)\b/, "present")) {
    const { resolved, mentions } = resolveStudentsInText(text, before, { mode: "present", date, given });
    if (resolved.length > 0) {
      const target = resolved[0]!;
      const prevStatus = attendanceMarkOf(before, target.studentId, date);
      const undoOperationId = !offline
        ? runCardBatch(() => {
            for (const r of resolved) repo.setAttendanceStatus(r.studentId, date, "present");
          })
        : null;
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
          assistantText: `${prevStatus === "pending" ? "Anoté" : "Corregí"} la asistencia de ${displayShortStudent(student)}: quedó como «Asistió».`,
          status: offline ? "pending" : disambiguations.length > 0 ? "suggestion" : "corrected",
          hasDirectControls: true,
          undoOperationId,
          openTarget: { view: "bitacora", label: "Abrir en Bitácora" },
          retryCount: offline ? 1 : undefined,
          lastAttemptAt: offline ? formatClock() : undefined,
          payload: {
            kind: "attendance",
            date,
            affectedIds: resolved.map((r) => r.studentId),
            disambiguations,
            // Sin registro previo no hay nada que corregir.
            ...(prevStatus === "pending" ? {} : { correctionDiff: { studentId: target.studentId, from: prevStatus, to: "present" as const } }),
          },
        },
      };
    }
  }

  // 5. Attendance late: "{nombre} llegó tarde" / "retardo"
  if (asks(/\b(llego tarde|llegaron tarde|retardo)\b/, "late")) {
    const { resolved, mentions } = resolveStudentsInText(text, before, { mode: "late", date, given });
    if (resolved.length > 0) {
      const undoOperationId = !offline
        ? runCardBatch(() => {
            for (const r of resolved) repo.setAttendanceStatus(r.studentId, date, "late");
          })
        : null;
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
          undoOperationId,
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
  if (asks(/\b(faltaron|falto|no vinieron|no vino)\b/, "absent")) {
    const { resolved, mentions } = resolveStudentsInText(text, before, { mode: "absent", date, given });
    if (resolved.length > 0) {
      const undoOperationId = !offline
        ? runCardBatch(() => {
            for (const r of resolved) repo.setAttendanceStatus(r.studentId, date, "absent");
            // «Faltaron X»: el resto del grupo queda en «Asistió», así que la lista del día queda cerrada.
            repo.completeAttendance(date);
          })
        : null;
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
              ? `Registré las faltas ${ofDay} (${names}). Hay un nombre repetido en el grupo: apliqué la mejor coincidencia y puedes cambiarla si era otra.`
              : `Registré las faltas ${ofDay} (${names}). El resto del grupo quedó en «Asistió».`,
          status: offline ? "pending" : disambiguations.length > 0 ? "suggestion" : "saved",
          hasDirectControls: true,
          undoOperationId,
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
  if (asks(/\b(si lo entrego|si entrego|si lo hizo)\b/, "annex-done")) {
    const annexNumber = annexNumberAsked ?? norm.match(/anexo\s*(\d+)/)?.[1];
    const dayAnnexes = before.annexes.filter((a) => a.date === date);
    const targetAnnex =
      (annexNumber ? findAnnexByNumber(before, Number(annexNumber)) : null) ??
      dayAnnexes[0] ?? before.annexes[0];

    if (targetAnnex) {
      const { resolved, mentions } = resolveStudentsInText(text, before, {
        mode: "annex-done",
        date: targetAnnex.date,
        annexId: targetAnnex.id,
        given,
      });
      if (resolved.length > 0) {
        const undoOperationId = !offline
          ? runCardBatch(() => {
              for (const r of resolved) repo.setAnnexMark(targetAnnex.id, r.studentId, true);
            })
          : null;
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
            undoOperationId,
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
  const annexNumber = order
    ? order.kind === "annex-not-done" && order.annexNumber
    : Number(norm.match(/\banexo\s*(\d+)\b/)?.[1]);
  if (annexNumber) {
    const targetAnnex = findAnnexByNumber(before, annexNumber, date) ?? findAnnexByNumber(before, annexNumber);
    const baseDate = targetAnnex?.date ?? date;
    const { resolved, mentions } = resolveStudentsInText(text, before, {
      mode: "annex-not-done",
      date: baseDate,
      annexId: targetAnnex?.id,
      given,
    });
    if (!order && !resolved.length && options?.insteadOfAnnexForAll) return options.insteadOfAnnexForAll();
    let annexId = targetAnnex?.id ?? "";
    const undoOperationId = !offline
      ? runCardBatch(() => {
          if (!targetAnnex) {
            const existingProject = before.annexes.find((a) => a.project)?.project ?? "";
            annexId = repo.addAnnex(date, {
              title: `Anexo ${annexNumber} · Actividad del cronograma`,
              subject: "Lenguajes",
              ...(existingProject ? { project: existingProject } : {}),
            });
          }
          if (annexId) {
            const seenExceptions = new Set<string>();
            for (const r of resolved) {
              if (seenExceptions.has(r.studentId)) continue;
              seenExceptions.add(r.studentId);
              repo.setAnnexMark(annexId, r.studentId, false);
            }
            repo.markAllDone(annexId);
          }
        })
      : null;
    const snap = repo.snapshot();
    const resolvedAnnex = snap.annexes.find((a) => a.id === annexId) ?? snap.annexes.find((a) => a.date === date);
    if (resolvedAnnex) {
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
          undoOperationId,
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

  const ordered =
    order?.kind === "instrument"
      ? (before.instruments.find((i) => i.id === order.instrumentId) ??
        orderedInstrument(before.instruments, order.query, order.preferred))
      : null;
  if (order?.kind === "instrument" && !ordered) {
    return {
      turn: buildNoticeTurn(
        text,
        order.query
          ? `No encontré «${order.query}» entre tus instrumentos.`
          : "Todavía no tienes instrumentos para calificar.",
        "Créalo en Evaluar y después dime «Califica…» con su nombre. No cambié ninguna calificación.",
        [],
        "evaluar",
      ),
    };
  }
  /** Instrumento que abre cada tarjeta: el de la orden manda por su tipo real. */
  const instrumentFor = (rule: RegExp, kind: InstrumentKind) =>
    order
      ? ordered?.kind === kind
        ? ordered
        : null
      : rule.test(norm) && !asksForNewInstrument(norm)
        ? findInstrument(before.instruments, text, kind)
        : null;

  // 9. Instruments in chat (#153): Lista de cotejo
  const checklist = instrumentFor(/\b(lista de cotejo|todo en si)\b/, "checklist");
  if (checklist) {
    // Llenarla exige una orden comprobada (`runDecision`): aquí no se sabe a qué lista ni a quién excluir.
    const defaultedYes = Boolean(order) && /\btodo en si\b/.test(norm);
    const firstContent = checklist.items[0]?.contentId ?? before.contents[0]!.id;
    const undoOperationId =
      defaultedYes && !offline
        ? runCardBatch(() => {
            const activeStudents = before.students.filter((s) => enrolledOn(s, date));
            // Excepciones («menos Diego») reciben No (0) en el primer criterio y se omiten de «todo en sí» (1).
            const { resolved } = resolveStudentsInText(text, before, { mode: "annex-not-done", date, given });
            const exceptionIds = new Set(resolved.map((r) => r.studentId));
            for (const item of checklist.items) {
              for (const st of activeStudents) {
                if (attendanceStatusOf(before.attendance, st.id, date) === "absent") continue;
                if (item.contentId === firstContent && exceptionIds.has(st.id)) {
                  repo.setGrade(checklist.id, st.id, firstContent, 0, date);
                  continue;
                }
                repo.setGrade(checklist.id, st.id, item.contentId, 1, date);
              }
            }
          })
        : null;
    return {
      turn: {
        id: nextTurnId(),
        createdAt: formatClock(),
        userText: text,
        mentions: [],
        assistantText: defaultedYes
          ? `Apliqué «Sí» a los presentes en ${checklist.title} y dejé las casillas listas para ajustar de un toque.`
          : `Abrí ${checklist.title}. Toca cualquier casilla para marcar Sí o No; cada toque se guarda al instante.`,
        status: offline ? "pending" : "saved",
        hasDirectControls: true,
        undoOperationId,
        openTarget: { view: "evaluar", label: "Abrir en Evaluar" },
        payload: {
          kind: "instrument",
          instrumentId: checklist.id,
          instrumentKind: "checklist",
          activeContentId: firstContent,
          activeStudentIndex: 0,
          defaultedYes,
        },
      },
    };
  }

  // 10. Instruments in chat (#153): Escala valorativa
  const scale = instrumentFor(/\b(escala valorativa|trabajo en equipo|rampa)\b/, "scale");
  if (scale) {
    return {
      turn: {
        id: nextTurnId(),
        createdAt: formatClock(),
        userText: text,
        mentions: [],
        assistantText: `Abrí ${scale.title} (escala valorativa de 4 grados). Usa las teclas 1–4 o toca el grado; quienes faltaron hoy quedan para después.`,
        status: offline ? "pending" : "saved",
        hasDirectControls: true,
        openTarget: { view: "evaluar", label: "Abrir en Evaluar" },
        payload: {
          kind: "instrument",
          instrumentId: scale.id,
          instrumentKind: "scale",
          activeContentId: scale.items[0]?.contentId ?? before.contents[0]!.id,
          activeStudentIndex: 0,
        },
      },
    };
  }

  // 11. Instruments in chat (#153): Rúbrica 4 niveles ("Califica el periódico mural")
  const rubric = instrumentFor(/\b(califica|calificar|rubrica)\b/, "rubric");
  if (rubric) {
    return {
      turn: {
        id: nextTurnId(),
        createdAt: formatClock(),
        userText: text,
        mentions: [],
        assistantText: `Vamos con ${rubric.title}. Un alumno a la vez con las teclas 1–4; cada nivel se guarda al elegirlo y quienes faltaron quedan pendientes.`,
        status: offline ? "pending" : "saved",
        hasDirectControls: true,
        openTarget: { view: "evaluar", label: "Abrir en Evaluar" },
        payload: {
          kind: "instrument",
          instrumentId: rubric.id,
          instrumentKind: "rubric",
          activeContentId: rubric.items[0]?.contentId ?? before.contents[0]!.id,
          activeStudentIndex: 0,
        },
      },
    };
  }

  // 12. Ficha de grupo de zona (#160): "arma la ficha de grupo"
  if (order?.kind === "ficha") return { turn: buildFichaGrupoTurn(before, order.moment, text) };
  if (!order && /\b(ficha de grupo|arma la ficha)\b/.test(norm)) {
    const moment: FichaMomentId =
      norm.includes("tercer") || norm.includes("3er") || norm.includes("junio")
        ? "m3"
        : norm.includes("segundo") || norm.includes("2o") || norm.includes("abril") || norm.includes("mayo")
          ? "m2"
          : "m1";
    return { turn: buildFichaGrupoTurn(before, moment, text) };
  }

  // 13. Informe de rezago (#161): "informe de rezago" / "rezago de noviembre" / "rezago del 1er trimestre"
  if (asks(/\b(informe de rezago|rezago de|rezago del|reporte de rezago)\b/, "rezago")) {
    const period = order?.kind === "rezago" ? normalizeText(order.period) : norm;
    const monthMatch = period.match(
      /\b(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/,
    );
    const trimesterMatch = period.match(
      /\b((?:primer|1\.?er|1o|1º|segundo|2\.?o|2\.?º|2o|2º|tercer|3\.?er|3o|3º)\s*trimestre)\b/,
    );
    const periodLabel = monthMatch
      ? monthMatch[1]!
      : trimesterMatch
        ? trimesterMatch[1]!
        : /\bciclo\b/.test(period)
          ? "ciclo"
          : defaultRezagoPeriodLabel(before);
    return { turn: buildInformeRezagoTurn(before, periodLabel, text) };
  }

  // 14. Fallback limits response (Spec 0016: honest limits + available tools, never simulates)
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
          { label: "Pasar lista", prompt: "Hoy faltaron #1 y #2" },
          { label: "Anexo del día", prompt: "El anexo 1 no lo hicieron #3 y #4" },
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
): LunaExecutionResult {
  const state = repo.snapshot();
  const date = captureDayAtOrBefore(state.today, state.schoolYear) ?? state.today;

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

export { schoolYearRange };
