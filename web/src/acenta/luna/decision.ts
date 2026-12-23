/** La acción que decidió la IA, comprobada contra el grupo antes de guardar nada (spec 0023). */

import {
  captureDayAtOrBefore,
  enrolledOn,
  formatLong,
  isClassDay,
  type GroupRepository,
  type GroupState,
  type ISODate,
  type Student,
} from "../grupo";
import {
  buildNoticeTurn,
  findAnnexByNumber,
  normalizeText,
  runLunaCommand,
  studentTokens,
  type GivenMention,
  type LunaExecutionResult,
  type LunaOrder,
} from "./lunaEngine";
import type { FichaMomentId, PrinterPrefs } from "./types";

export type GroupDecision =
  | {
      kind: "asistencia";
      estado: "falta" | "retardo" | "presente";
      todos: boolean;
      alumnos: string[];
      no_encontrados: string[];
      fecha: ISODate;
    }
  | {
      kind: "anexo";
      numero: number;
      alumnos_son: "no_entregaron" | "entregaron";
      alumnos: string[];
      no_encontrados: string[];
    }
  | { kind: "calificar"; tipo: "rubrica" | "cotejo" | "escala"; producto: string }
  | { kind: "consultar_faltas" }
  | { kind: "ficha_grupo"; momento: FichaMomentId }
  | { kind: "rezago"; periodo: string }
  | { kind: "impresora"; copias: number | null; hora: string | null }
  | { kind: "fuera_de_alcance"; motivo: "enviar_mensajes" | "convertir_calificaciones" };

/** Mensaje sin nombres de la lista: cada mención viaja como [A1], [A2]… */
export interface MaskedMessage {
  text: string;
  marks: Record<string, GivenMention>;
}

const PARTICLES = new Set(["de", "del", "la", "las", "los"]);
const MONTHS = new Set([
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
]);

/** Palabra con su apóstrofo interno: «O'Brien» es una sola. */
const WORD = /[\p{L}\p{M}]+(?:['’][\p{L}\p{M}]+)*/gu;
const DATE_BEFORE =
  /(\b(el|del|al|desde|hasta|d[ií]a|lunes|martes|mi[eé]rcoles|jueves|viernes)\s+\d{1,2}|\bmes|\brezago)\s+del?\s+$/i;

interface Word {
  key: string;
  start: number;
  end: number;
}

/** Cambia por marcas los nombres de la lista, también los de quien ya no está inscrito. */
export function maskStudents(text: string, students: readonly Student[]): MaskedMessage {
  const roster = students.map((student) => {
    const { givenParts, surnameParts } = studentTokens(student);
    const names = (parts: string[]) => parts.flatMap(wordKeys).filter((p) => !PARTICLES.has(p));
    return { id: student.id, given: new Set(names(givenParts)), all: new Set(names([...givenParts, ...surnameParts])) };
  });
  const known = new Set(roster.flatMap((s) => [...s.all]));
  const words: Word[] = [...text.matchAll(WORD)].map((m) => ({
    key: nameKey(m[0]),
    start: m.index,
    end: m.index + m[0].length,
  }));
  const adjacent = (i: number) => /^[\s-]+$/.test(text.slice(words[i]!.end, words[i + 1]?.start ?? words[i]!.end));
  const lunaIsStudent = roster.some((s) => s.given.has("luna"));
  const isName = (i: number) => {
    const word = words[i];
    if (!word || !known.has(word.key)) return false;
    const before = text.slice(0, word.start);
    // «el 3 de julio», «rezago de abril»: es la fecha. «Julio Soto» nunca lo es.
    const followedByName = adjacent(i) && known.has(words[i + 1]!.key);
    if (MONTHS.has(word.key) && !followedByName && DATE_BEFORE.test(before)) return false;
    // «Luna, …» le habla a la asistente, salvo que haya una alumna Luna.
    const greeting = /^\s*[¿¡]?\s*(hola|oye)[\s,]+$/i.test(before);
    const calls = /^\s*[¿¡]?\s*$/.test(before) && /^\s*[,:]/.test(text.slice(word.end));
    return !(word.key === "luna" && !lunaIsStudent && !followedByName && (greeting || calls));
  };

  const marks: Record<string, GivenMention> = {};
  const byName = new Map<string, string>();
  let masked = "";
  let cursor = 0;
  const mark = (run: Word[], candidates: string[]) => {
    const { start } = run[0]!;
    const { end } = run.at(-1)!;
    const name = run.map((w) => w.key).join(" ");
    let ref = byName.get(name);
    if (!ref) {
      ref = `A${byName.size + 1}`;
      byName.set(name, ref);
      marks[ref] = { raw: text.slice(start, end), start, end, candidates };
    }
    masked += `${text.slice(cursor, start)}[${ref}]`;
    cursor = end;
  };

  for (let i = 0; i < words.length; i += 1) {
    if (!isName(i)) continue;
    let last = i;
    for (let j = i; j + 1 < words.length && adjacent(j); j += 1) {
      if (isName(j + 1)) last = j + 1;
      else if (!PARTICLES.has(words[j + 1]!.key)) break;
    }
    const run = words.slice(i, last + 1);
    for (const part of splitRun(run, roster)) mark(part.words, part.candidates);
    i = last;
  }
  return { text: masked + text.slice(cursor), marks };
}

const nameKey = (word: string) => normalizeText(word).replaceAll("’", "'");
const wordKeys = (part: string) => (part.match(WORD) ?? []).map(nameKey);

/** Un alumno completo, o varios seguidos sin coma («Ana Beto»); si no cuadra, nadie de la lista. */
function splitRun(
  run: Word[],
  roster: { id: string; given: Set<string>; all: Set<string> }[],
): { words: Word[]; candidates: string[] }[] {
  const names = (words: Word[]) => words.filter((w) => !PARTICLES.has(w.key)).map((w) => w.key);
  const parts: { words: Word[]; candidates: string[] }[] = [];
  for (let from = 0; from < run.length; ) {
    let to = run.length;
    let found: string[] = [];
    for (; to > from; to -= 1) {
      const wanted = names(run.slice(from, to));
      found = wanted.length ? roster.filter((s) => wanted.every((n) => s.all.has(n))).map((s) => s.id) : [];
      if (found.length) break;
    }
    const startsWithGiven = from === 0 || roster.some((s) => s.given.has(run[from]!.key));
    if (!found.length || !startsWithGiven) return [{ words: run, candidates: [] }];
    parts.push({ words: run.slice(from, to), candidates: found });
    from = to;
  }
  return parts;
}

const SHOW_LIST = [{ label: "Consultar faltas del ciclo", prompt: "¿Quién lleva más faltas?" }];

/**
 * Ejecuta la decisión con las tarjetas de siempre. `null`: no es una orden clara y el mensaje sigue a
 * Luna como conversación. Lo que no se encuentra se avisa sin guardar nada.
 */
export function runDecision(
  decision: GroupDecision,
  text: string,
  masked: MaskedMessage,
  repo: GroupRepository,
  printer: PrinterPrefs,
): LunaExecutionResult | null {
  const state = repo.snapshot();
  const run = (order: LunaOrder) => runLunaCommand(text, repo, printer, { order });
  const notice = (assistantText: string, reason: string, view: "alumnos" | "bitacora" | "evaluar" = "alumnos") => ({
    turn: buildNoticeTurn(text, assistantText, reason, SHOW_LIST, view),
  });
  const unmask = (value: string) =>
    value.replace(/\[?\b(A\d{1,2})\b\]?/g, (whole, ref: string) => masked.marks[ref]?.raw ?? whole).trim();

  /** Una acción por mensaje: a quien se nombró y quedó fuera se le dice, no se calla. */
  const runNaming = (order: LunaOrder, refs: string[]) => {
    const result = run(order);
    const left = Object.entries(masked.marks).filter(([ref]) => !refs.includes(ref));
    if (!left.length) return result;
    const who = left.map(([, m]) => `«${m.raw}»`).join(", ");
    const assistantText = `${result.turn.assistantText} De ${who} no anoté nada; si falta algo, dímelo en otro mensaje.`;
    return { ...result, turn: { ...result.turn, assistantText } };
  };

  /** Alumnos de la orden inscritos ese día, o el aviso de quién no está. */
  const resolve = (refs: string[], missing: string[], date: ISODate) => {
    const students: GivenMention[] = [];
    const unknown = missing.map(unmask).filter(Boolean);
    for (const ref of new Set(refs)) {
      const given = ref.startsWith("#") ? byListNumber(text, Number(ref.slice(1)), state, date) : masked.marks[ref];
      // Una marca que no pusimos o un número que no escribió: la decisión no habla de este mensaje.
      if (!given) return null;
      const candidates = given.candidates.filter((id) => {
        const student = state.students.find((s) => s.id === id);
        return student && enrolledOn(student, date);
      });
      if (candidates.length) students.push({ ...given, candidates });
      else unknown.push(given.raw);
    }
    if (!unknown.length) return { students };
    const who = unknown.map((name) => `«${name}»`).join(", ");
    return {
      problem: notice(
        `No encontré a ${who} en la lista del grupo, así que no guardé nada.`,
        "Revisa cómo está escrito el nombre o usa su número de lista. Si es de nuevo ingreso, dalo de alta en Alumnos.",
      ),
    };
  };

  switch (decision.kind) {
    case "asistencia": {
      const day = captureDay(decision.fecha, state);
      if (!day && !state.schoolYear.start) {
        return notice(
          "Todavía no configuras tu ciclo escolar, así que no guardé nada de otro día.",
          "Pon las fechas de tu ciclo en Bitácora; mientras tanto puedo anotar la asistencia de hoy.",
          "bitacora",
        );
      }
      if (!day) {
        return notice(
          decision.fecha > state.today
            ? `El ${formatLong(decision.fecha).toLowerCase()} todavía no llega, así que no guardé nada.`
            : `El ${formatLong(decision.fecha).toLowerCase()} no hubo clases en tu ciclo escolar, así que no guardé nada.`,
          "Dime el día en que pasó, por ejemplo «ayer faltó #5».",
          "bitacora",
        );
      }
      const found = resolve(decision.alumnos, decision.no_encontrados, day);
      if (!found) return null;
      if (found.problem) return found.problem;
      if (found.students.length) {
        // «Vinieron todos» y a la vez una lista se contradicen: mejor no adivinar.
        if (decision.todos) return null;
        const kind = { falta: "absent", retardo: "late", presente: "present" } as const;
        return runNaming({ kind: kind[decision.estado], students: found.students, date: day }, decision.alumnos);
      }
      const everyone = decision.todos && decision.estado === "presente" && meansEveryone(text, masked);
      return everyone ? run({ kind: "all-present", date: day }) : null;
    }
    case "anexo": {
      // El modelo siempre debe dar un número; sólo vale el que escribió la docente.
      if (!/\banexos?\b/.test(normalizeText(text)) || !numberIn(text, decision.numero).length) return null;
      const annex = findAnnexByNumber(state, decision.numero);
      const day = annex?.date ?? captureDay(state.today, state) ?? state.today;
      const found = resolve(decision.alumnos, decision.no_encontrados, day);
      if (!found) return null;
      if (found.problem) return found.problem;
      if (!found.students.length) {
        // Sin alumnos sólo vale «todos lo entregaron»; «nadie» no debe marcar a todo el grupo.
        const denies = /\b(no|nadie|ningun[oa]?|falt\w*)\b/.test(normalizeText(text));
        if (denies || !meansEveryone(text, masked)) return null;
        return run({ kind: "annex-not-done", students: [], annexNumber: decision.numero });
      }
      if (decision.alumnos_son === "no_entregaron") {
        return runNaming(
          { kind: "annex-not-done", students: found.students, annexNumber: decision.numero },
          decision.alumnos,
        );
      }
      if (!annex) {
        return notice(
          `Todavía no hay un anexo ${decision.numero} en la Bitácora, así que no guardé nada.`,
          `Primero dime quién no lo entregó, por ejemplo «el anexo ${decision.numero} no lo hizo #5».`,
          "bitacora",
        );
      }
      return runNaming({ kind: "annex-done", students: found.students, annexNumber: decision.numero }, decision.alumnos);
    }
    case "calificar": {
      const students = exceptions(text, state);
      if (typeof students === "string") {
        return notice(
          `No supe a quién dejar fuera con «${students}», así que no califiqué a nadie.`,
          "Escribe su nombre como está en la lista o su número, por ejemplo «todo en sí, menos #5».",
          "evaluar",
        );
      }
      return run({
        kind: "instrument",
        query: unmask(decision.producto),
        preferred: ({ rubrica: "rubric", cotejo: "checklist", escala: "scale" } as const)[decision.tipo],
        students,
      });
    }
    case "consultar_faltas":
      return run({ kind: "absences" });
    case "ficha_grupo":
      return run({ kind: "ficha", moment: decision.momento });
    case "rezago":
      return run({ kind: "rezago", period: unmask(decision.periodo) });
    case "impresora":
      if (decision.copias === null && decision.hora === null) return null;
      return run({ kind: "printer", copies: decision.copias, time: decision.hora });
    case "fuera_de_alcance":
      return run({ kind: decision.motivo === "enviar_mensajes" ? "no-messages" : "no-conversion" });
    default:
      // Acción de un servidor más nuevo que esta página.
      return null;
  }
}

/** Hoy en un día sin clase se anota en el último día de clase, como siempre; otra fecha debe ser exacta. */
function captureDay(date: ISODate, state: GroupState): ISODate | null {
  if (date === state.today) return captureDayAtOrBefore(date, state.schoolYear) ?? date;
  return date < state.today && isClassDay(date, state.schoolYear) ? date : null;
}

const UNITS = ["uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve"];
const NUMBER_WORDS = [
  ...UNITS, "diez", "once", "doce", "trece", "catorce", "quince",
  "dieciseis", "diecisiete", "dieciocho", "diecinueve", "veinte",
  ...UNITS.map((u) => `veinti${u}`), "treinta", ...UNITS.map((u) => `treinta y ${u}`), "cuarenta",
];

/** Dónde escribió la docente ese número, con cifras o con letra. */
function numberIn(text: string, number: number): { start: number; end: number }[] {
  const word = NUMBER_WORDS[number - 1];
  const written = word ? `0*${number}|${word}(?! y \\w)` : `0*${number}`;
  return [...normalizeText(text).matchAll(new RegExp(`(?<![\\w:.])(?:${written})(?![\\w:])`, "g"))].map((m) => ({
    start: m.index,
    end: m.index + m[0].length,
  }));
}

/** Alumno por número de lista: «#5», «el 5», «5, 8 y 12». «5 niños», «anexo 5» o «el 5 de mayo» no lo son. */
function byListNumber(text: string, number: number, state: GroupState, date: ISODate): GivenMention | null {
  const said = normalizeText(text);
  const digits = "(?:#\\s*)?\\d{1,2}";
  const place = numberIn(text, number).find(({ start, end }) => {
    const before = said.slice(0, start);
    const after = said.slice(end);
    if (/\banexos?\s*(\d+\s*(,|y|e)\s*)*(#|numero|n\.?[º°o])?\s*$/.test(before) || /\b(a las|dia|lunes|martes|miercoles|jueves|viernes)\s*$/.test(before)) return false;
    if (/^\s*(de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)|nin[oa]s?|alumn\w*|estudiantes?|chic\w*|copias?|veces|dias?|anos?|minutos?|horas?)\b/.test(after)) return false;
    if (/(#|\bnumeros?|\bn\.?[º°]|\bno\.|\b(el|la|al|del|los|las))\s*$/.test(before)) return true;
    return (
      new RegExp(`${digits}\\s*(,|\\by\\b|\\be\\b|\\bni\\b)+\\s*$`).test(before) ||
      new RegExp(`^\\s*(,|\\by\\b|\\be\\b|\\bni\\b)+\\s*(?:el |la )?${digits}\\b`).test(after)
    );
  });
  if (!place) return null;
  return {
    raw: text.slice(place.start, place.end),
    ...place,
    candidates: state.students.filter((s) => s.listNumber === number && enrolledOn(s, date)).map((s) => s.id),
  };
}

/** «Todos» sin excepciones ni alumnos nombrados; si no, marcar al grupo entero borraría lo que sí dijo. */
function meansEveryone(text: string, masked: MaskedMessage): boolean {
  const said = normalizeText(text);
  return (
    /\b(tod[oa]s?|nadie|complet[oa]s?)\b/.test(said) &&
    !Object.keys(masked.marks).length &&
    !/\d|\b(menos|excepto|salvo|excepcion|pero|sino|sol[oa]|solamente|casi)\b/.test(said.replace(/\banexo\s*\d+/g, "")) &&
    !/\bno\s+(vin|lleg|asist|estuv|tod)/.test(said)
  );
}

/** Alumnos de «todo en sí, menos…»; si algo de la excepción no se reconoce, devuelve ese texto. */
function exceptions(text: string, state: GroupState): GivenMention[] | string {
  const said = normalizeText(text);
  const from = /\btodo en si\b/.test(said) ? /\b(menos|excepto|salvo)\b/.exec(said) : null;
  if (!from) return [];
  const start = from.index + from[0].length;
  const tail = text.slice(start).split(/,?\s+(?:que|porque|pues)\s|[.;]/)[0]!;
  const found: GivenMention[] = [];
  const inTail = maskStudents(tail, state.students);
  for (const mention of Object.values(inTail.marks)) found.push({ ...mention, start: -1, end: -1 });
  const rest = inTail.text.replace(/\[A\d+\]/g, " ").replace(/(?:#\s*)?\b(\d{1,2})\b/g, (_whole, n: string) => {
    const candidates = state.students.filter((s) => s.listNumber === Number(n)).map((s) => s.id);
    found.push({ raw: `#${n}`, start: -1, end: -1, candidates });
    return " ";
  });
  const unknown = normalizeText(rest).replace(/\b(y|e|ni|a|al|el|la|los|las|numeros?)\b|[^\p{L}\p{N}]+/gu, "");
  const here = found.every((m) => m.candidates.some((id) => enrolledOn(state.students.find((s) => s.id === id)!, state.today)));
  return unknown || !found.length || !here ? tail.trim() : found;
}
