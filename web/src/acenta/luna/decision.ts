/** La acción que decidió la IA, comprobada contra el grupo antes de guardar nada (spec 0023). */

import {
  captureDayAtOrBefore,
  enrolledOn,
  formatLong,
  isClassDay,
  type GroupRepository,
  type GroupState,
  type Instrument,
  type ISODate,
  type Student,
} from "../grupo";
import {
  buildNoticeTurn,
  findAnnexByNumber,
  normalizeText,
  orderedInstrument,
  runLunaCommand,
  studentTokens,
  type GivenMention,
  type LunaExecutionResult,
  type LunaOrder,
} from "./lunaEngine";
import { readGroupPhrase, type Fact } from "./groupPhrase";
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
const WORD = /[\p{L}\p{M}]+(?:['’´`][\p{L}\p{M}]+)*/gu;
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
    return { id: student.id, fullGiven: names(givenParts).join(" "), given: new Set(names(givenParts)), all: new Set(names([...givenParts, ...surnameParts])) };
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
    let next = i;
    while (adjacent(next) && PARTICLES.has(words[next + 1]!.key)) next += 1;
    const followedByName = adjacent(next) && known.has(words[next + 1]!.key);
    if (MONTHS.has(word.key) && !followedByName && DATE_BEFORE.test(before)) return false;
    // «Luna, …» le habla a la asistente, salvo que haya una alumna Luna.
    const greeting = /\b(hola|oye|ok|gracias|por favor|ey|buen(?:[oa]s)?\s+(d[ií]as?|tardes|noches))[\s,]+$/i.test(before);
    const calls = /^\s*[¿¡]?\s*$/.test(before) && /^\s*(?:[,:]|(?:anota|apunta|registra|marca|anexo)\b)/i.test(text.slice(word.end));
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

const nameKey = (word: string) => normalizeText(word).replace(/['’´`]/g, "");
const wordKeys = (part: string) => (part.match(WORD) ?? []).map(nameKey);

/** Un alumno completo, o varios seguidos sin coma («Ana Beto»); si no cuadra, nadie de la lista. */
function splitRun(
  run: Word[],
  roster: { id: string; fullGiven: string; given: Set<string>; all: Set<string> }[],
): { words: Word[]; candidates: string[] }[] {
  const names = (words: Word[]) => words.filter((w) => !PARTICLES.has(w.key)).map((w) => w.key);
  const parts: { words: Word[]; candidates: string[] }[] = [];
  for (let from = 0; from < run.length; ) {
    let to = run.length;
    let found: string[] = [];
    for (; to > from; to -= 1) {
      const wanted = names(run.slice(from, to));
      found = wanted.length ? roster.filter((s) => wanted.every((n) => s.all.has(n))).map((s) => s.id) : [];
      if (found.length) {
        // «José María» y «José María Cruz» son él y no María José de la Cruz; «Ana Sofía», no Ana Sofía Guadalupe.
        const exact = wanted.length > 1 ? roster.filter((s) => found.includes(s.id) && `${wanted.join(" ")} `.startsWith(`${s.fullGiven} `)).map((s) => s.id) : [];
        if (exact.length) found = exact;
        break;
      }
    }
    const startsWithGiven = from === 0 || roster.some((s) => s.given.has(run[from]!.key));
    if (!found.length || !startsWithGiven) return [{ words: run, candidates: [] }];
    parts.push({ words: run.slice(from, to), candidates: found });
    from = to;
  }
  return parts;
}

const ALL_YES = /\btodo\s+en\s+si\b/;
/** «Faltó de terminar», «llegó tarde con el trabajo»: del trabajo, no de la asistencia. */
const WORK = "(?:trabajos?|tareas?|proyectos?|anexos?|lecturas?|productos?|materiales|material|experimentos?|cuadernos?|maquetas?|dibujos?|libros?|investigacion|actividad(?:es)?|cartel(?:es)?|exposicion|ejercicios?)";
const ABOUT_WORK = new RegExp(
  `\\bfalt\\w+ (?:a|de) (?!ayer\\b)\\w+r\\b|\\bfalt\\w+ por (?:(?:termin|entreg|copi|escrib|color|le|resolv|complet|contest)[aei]r|hacer (?:el |la |l[oa]s |sus? )?${WORK})\\b|\\btarde (?:con )?(?:el|la|l[oa]s|sus?) ${WORK}\\b`,
);
/** Qué se dice de los alumnos nombrados: faltaron, llegaron tarde, vinieron/entregaron o no entregaron. */
type Claim = "falta" | "retardo" | "si" | "no_entregaron";

const PERSON = "(?:\\[a\\d+\\]|(?:#|\\b(?:el|la|al|numero)\\s+)?\\b\\d{1,2}\\b)";
const PEOPLE = `${PERSON}(?:(?:\\s*,\\s*|\\s+(?:y|e|ni)\\s+)(?:a\\s+)?${PERSON})*`;
/** Quién hace lo que sigue: «A, B y C no vinieron»; en «menos A, B vino» sólo B. */
const SUBJECT = `${PERSON}(?:(?:\\s*,\\s*${PERSON})*\\s*,?\\s+(?:y|e|ni)\\s+(?:a\\s+)?${PERSON})?`;
const EXCEPT = "(?:menos|excepto|salvo|exceptuando|excepcion del?|quitando|sin contar|mas que|fuera de)";
const BRIEF = "(?:(?:hoy|ayer|ya|si|siempre|tambien|solo|me|lo|la|los|las)\\s+)*";
const CAME = "(?:vino|vinieron|llego|llegaron|asistio|asistieron)";
const GAVE = "(?:trajo|trajeron|entrego|entregaron|hizo|hicieron|cumplio|cumplieron|termino|terminaron|contesto|contestaron)";
const LATE = "\\s+(?:(?!pero\\b|y\\b)[^\\s,;.]+\\s+){0,4}tarde";
const DONE: Record<Claim, string> = {
  falta: `(?:falto|faltaron|falta|faltan|no\\s+${BRIEF}${CAME}(?!${LATE}))`,
  retardo: `(?:llego|llegaron|entro|entraron)${LATE}|se\\s+les?\\s+hizo\\s+tarde|(?:tuvo|tiene|con)?\\s*retardo`,
  si: `(?:${CAME}(?!${LATE})|${GAVE}|si(?=\\s*(?:[,;.:]|y\\b|$))|no\\s+(?:falto|faltaron|(?:se\\s+les?\\s+)?olvid(?:o|aron)|(?:llego|llegaron)${LATE}))`,
  no_entregaron: `(?:no\\s+${BRIEF}${GAVE}|olvido|olvidaron|debe|deben|se\\s+les?\\s+(?:olvido|paso))`,
};

/** «Faltaron 5», «vinieron más de diez», «once no vinieron», «y dos más»: cuántos, no quién. «Faltaron 5 y Regina» sí es la número 5. */
const WORD_COUNT = "(?:un[oa]?s?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieci\\w+|veint\\w+|treinta|cuarenta)";
const COUNT = `(?:\\d+|${WORD_COUNT})`;
const DID_HOW_MANY = `\\w+ron (?:como |casi |solo |mas de |menos de |cerca de |alrededor de )?${COUNT}\\b(?!\\s*(?:(?:,|y|ni)?\\s*#?\\d|(?:y|ni)?\\s*\\[))`;
/** «El 12 no vino» es alguien; «5 y 8 no vinieron», al empezar, también; «faltó Regina y 3 llegaron tarde» son tres. */
const LISTED = "(?:el|la|#|numero|anexo) ?|\\d|(?:^|[.;:]\\s*|\\bhoy\\s+)(?:(?:el |la |#)?\\[?a?\\d+\\]?\\s*(?:,|y|e|ni)\\s*(?:y\\s+)?)+";
const THEN_DID = "(?:(?:no|si|me|lo|la) )*\\w+ron";
const HOW_MANY = `${DID_HOW_MANY}|${WORD_COUNT} ${THEN_DID}|(?<!${LISTED})\\d+ ${THEN_DID}|${WORD_COUNT} (?:tampoco|tambien)|${COUNT} mas|(?<!(?:lleva|tiene) )${COUNT} faltas`;
/**
 * «Su hermano tampoco», «y el niño nuevo», «y compañía», «A, B, etc.»: alguien más, sin nombre.
 * Sólo donde puede haber otro alumno: «avisó con su hermana» o «los del DIF llamaron» son comentarios.
 */
const KIN = "(?:herman|prim|gemel|cuat|amig|vecin|companer)\\w+";
const ATTENDED = "(?:falt|vin|lleg|asist)\\w+";
const RELATIVE = `(?:${KIN}|mama|papa|abuel\\w+|ti[oa]s?|tutor\\w*)`;
const MISSED = `(?:falt\\w+|no ${ATTENDED})`;
const OUT = `(?:${MISSED}|lleg\\w+ tarde)`;
const NEW_KID = "(?:nin|alumn|chic|companer)[oa] nuev[oa]";
const UNNAMED = [
  `sus? (?:${KIN}|equipo) (?:tampoco|tambien|igual)`,
  `(?:tambien|tampoco) (?:(?:falto|vino|llego|a) )?sus? ${KIN}`,
  `${ATTENDED} (?:hoy )?(?:a )?${PEOPLE} (?:hoy )?con sus? ${KIN}`,
  // «Faltó el hermano de Regina», «la mamá de Regina no vino»: no es Regina.
  `${OUT} (?:hoy )?(?:el|la|l[oa]s) ${RELATIVE} de(?=\\s+${PERSON})`,
  `(?<=^\\W*(?:hoy )?)(?:el|la|l[oa]s) ${RELATIVE} de ${PERSON} ${OUT}`,
  `(?<=(?:\\]|\\d) )con sus? ${KIN} (?:(?:no|si|tampoco|tambien) )*${ATTENDED}`,
  "y compania",
  "(?<=(?:\\]|\\d)\\s*,?\\s*(?:y\\s+)?)etc(?:etera)?",
  `(?:y|e|ni|con) (?:(?:el|la|un|una) )?${NEW_KID}(?! \\[)`,
  `${NEW_KID} (?:y|e|ni|tampoco|tambien)`,
  // «Vino el equipo de USAER» o «y los del DIF ya saben» es una visita o un aviso.
  `${OUT} (?:l[oa]s del|(?:tod[oa] )?el equipo(?! de\\b))|l[oa]s del equipo(?! de\\b)`,
  `l[oa]s del \\w+ (?:tampoco|tambien|${MISSED})|(?:y|ni) (?:l[oa]s del \\w+|el equipo \\w+)(?=\\s*(?:[,;.]|$))`,
  `(?<!\\bdel )equipo \\w+ (?:tampoco|tambien|(?:(?:no|si) )?${ATTENDED})`,
  `mas de ${COUNT} (?:deben|faltan)`,
].join("|");
const OPENS = `(?<=(?:^|[,;.:]|\\bpero\\b)\\s*(?:(?:hoy\\s+)?(?:no\\s+)?${ATTENDED}\\s+)?(?<![,;.:]\\s*|\\bpero\\s+))`;
/** El grupo entero, una parte de él o alguien sin nombre: al guardar, los demás quedarían como presentes. */
const GROUP = new RegExp(
  "\\b(?:tod(?:o|a|os|as|itos|itas)|nadie|ningun[oa]?|demas|resto|mundo|vari[oa]s|algun[oa]s|otr[oa]s?(?! vez)|poc[oa]s|poquit[oa]s|unic[oa]s?|ni(?! avis)|mitad|tercio|mayoria|parte del|" +
    "much[oa]s|mucha gente|muchisim[oa]s|bastantes?|monton|gente|tant[oa]s|cuant[oa]s|nin[oa]s|alumn[oa]s|companer[oa]s?|un[oa]? (?:nin|alumn|chic)[oa]|(?:mas|solo) que|(?:alguien|quien) mas|y sus? \\w+(?! (?:me |nos |ya )*(?:avis|dij|mand|habl|llam|escrib|trajo un|justific))|los de|pur[oa]s?|solo|complet[oa]s?|" +
    `(?:el|mi|la|medi[oa]) (?:grupo|salon|clase)|(?:grupo|salon|clase) (?:enter|complet)[oa]|${UNNAMED}|${HOW_MANY})\\b`,
);

/** A quién le pasó lo que se acaba de decir: en «faltó A, B sí vino» sólo a A. */
const OBJECT = PEOPLE.replace(/\)\*$/, `(?!\\s+(?:si|no|tambien|tampoco|se|con|tuvo|tiene|debe|olvid\\w+|falt\\w+|entro|${CAME.slice(3, -1)}|${GAVE.slice(3, -1)})\\b))*`);

const idsIn = (part: string) => part.match(/a\d+|\d+/g) ?? [];
const idOf = (ref: string) => ref.replace("#", "").toLowerCase();

/**
 * «Regina no vino, Bruno tampoco»: a Bruno le pasó lo que a Regina, no lo que al grupo.
 * Sólo si antes se habló de alguien y no del grupo; si no se reconoce, la frase queda igual y se pregunta.
 */
function spellOutSame(said: string): string {
  const end = "(?=\\s*(?:[,;.:\\n]|y\\b|$))";
  const same = new RegExp(
    `(?<before>[^,;.:\\n]+?)(?<link>[,;]\\s*(?:y\\s+)?|\\s+y\\s+|\\s+(?=ni\\s))(?:(?:a\\s+)?(?<who>${SUBJECT})\\s+(?:tambien|tampoco)|(?:tambien|tampoco|ni)\\s+(?:a\\s+)?(?<whom>${SUBJECT}))${end}`,
    "g",
  );
  let text = said
    .replace(new RegExp(`\\bni\\s+(${PERSON})\\s+ni\\s+(${PERSON})\\s+(?=falt|lleg|vin|asist|traj|entreg|hic|olvid)`, "g"), "$1 y $2 no ")
    // «Faltaron los hermanos Regina y Bruno», «llegaron Bruno y Regina tarde».
    // Sólo al inicio o tras un verbo que abre: en «Faltó A, los hermanos B y C…» y «A faltó el niño B…» ahí empieza otra persona.
    .replace(new RegExp(`${OPENS}l[oa]s\\s+(?:numeros?|herman[oa]s|gemel[oa]s|prim[oa]s)\\s+(?=${PERSON})`, "g"), "")
    .replace(new RegExp(`${OPENS}(?:el|la)\\s+(?:nin|alumn|chic|companer)[oa]\\s+(?:nuev[oa]\\s+)?(?=\\[a\\d+\\])`, "g"), "")
    .replace(new RegExp(`\\b(llego|llegaron)\\s+(${PEOPLE})\\s+tarde\\b`, "g"), "$2 $1 tarde")
    .replace(new RegExp(`(${PERSON})\\s+tampoco\\s+(?=(?:falt|lleg|vin|asist|traj|entreg|hizo|hic|olvid|cumpl|termin))`, "g"), "$1 no ");
  for (let turn = 0; turn < 5; turn += 1) {
    const next = text.replace(same, (whole, ...rest) => {
      const { before, link, who, whom } = rest.at(-1) as Record<string, string>;
      const did = before!
        .replace(new RegExp(`^\\s*(?:y\\s+)?(?:hoy\\s+|ayer\\s+)?(?:a\\s+)?${PEOPLE}(?:\\s+|$)`), "")
        .replace(new RegExp(`\\s+(?:a\\s+)?${PEOPLE}\\s*$`), (tail, at: number, all: string) => (/anexo\s*#?$/.test(all.slice(0, at)) ? tail : ""))
        .trim();
      if (GROUP.test(before!) || !did || did === before!.trim()) return whole;
      return `${before}${link!.trim() ? link : ", "}${who ?? whom} ${did}`;
    });
    if (next === text) return text;
    text = next;
  }
  return text;
}

/** «Nadie faltó», «no llegó tarde nadie»: todos vinieron a tiempo, salvo a quien se exceptúe. */
const NOBODY_OUT =
  /\b(?:nadie|ningun[oa]) (?:falto|llego tarde|olvido)\b|\bno falt(?:o|aron) (?:nadie|ningun[oa])\b|\bno llego (?:nadie tarde|tarde nadie)\b/;

const ENDS_IN_VERB = new RegExp(`\\b(?:falto|faltaron|falta|faltan|tarde|retardo|${CAME.slice(3, -1)}|${GAVE.slice(3, -1)})\\s+(?:hoy\\s+|ayer\\s+|a\\s+)?$`);

/** Un «tarde» que no es del grupo, ni de otra persona, ni negado: puede ser de quien se guarda como presente. */
function lateIsLoose(said: string, refs: string[]): boolean {
  const others = [...new Set(idsIn(said.replace(/\banexo\s*#?\d+/g, "")))].filter((id) => !refs.some((ref) => idOf(ref) === id));
  return said
    .replace(NOBODY_OUT, " ")
    .replace(new RegExp(`\\bno\\s+(?:llego|llegaron|se\\s+les?\\s+hizo)${LATE}`, "g"), " ")
    .split(/\b(?:pero|aunque|menos|excepto|salvo|y)\b|[,;.:\n]/)
    .some((part) => /\b(?:tarde|retardo)\b/.test(part) && !GROUP.test(part) && !others.some((id) => saysOf(part, "retardo", [id])));
}

/** «Faltó Bruno, Regina no», «Faltó Bruno, no Regina»: de Regina se dijo que no. */
const saidNo = (said: string, ref: string) =>
  new RegExp(`(?:\\[|#|\\b)${idOf(ref)}\\]?\\s+(?:tampoco|no)\\s*(?:[,;.:]|y\\b|pero\\b|$)|(?:^|[,;.:]|\\bpero|\\by)\\s*(?:no|tampoco)\\s+(?:a\\s+)?(?:\\[|#)?${idOf(ref)}\\b`).test(said);

/** «Faltó [A1]», «[A1] y [A2] no vinieron»: lo dice de ellos, sin tener que deducirlo del grupo. */
function saysOf(said: string, claim: Claim, refs: string[]): boolean {
  const verb = DONE[claim];
  const subject = `(${SUBJECT})`;
  // «Todos menos [A1] faltaron» habla de todos; «menos [A1], que faltó», de ella.
  const after = new RegExp(`(?<!\\b${EXCEPT}\\s+(?:a\\s+)?(?:el\\s+|la\\s+|#)?)${subject}\\s+${BRIEF}(?:${verb})\\b`, "g");
  const which = new RegExp(`${subject}(?:\\s+(?:es|fue)\\s+(?:el|la)\\s+unic[oa])?\\s*,?\\s*(?:que|porque)\\s+${BRIEF}(?:${verb})\\b`, "g");
  const notLed = claim === "si" ? "(?<!\\bno\\s+(?:lo\\s+|la\\s+|me\\s+)?)" : "(?<!\\bles?\\s+)(?<!\\bno\\s+)";
  const object = claim === "si" || claim === "no_entregaron" ? "(?:\\s+(?:el\\s+)?anexo\\s+#?\\d+)?" : "";
  const led = claim === "no_entregaron" ? `no\\s+${BRIEF}${GAVE}|olvidaron|olvido|me\\s+faltan?` : claim === "falta" ? `falto(?:\\s+fue)?|faltaron(?:\\s+fueron)?|falta|faltan|no\\s+${BRIEF}${CAME}` : verb;
  const before = new RegExp(`${notLed}\\b(?:${led})${object}\\s+(?:(?:hoy|ayer|a|solo)\\s+)*(${OBJECT})`, "g");
  const named = new Set(
    [after, which, before].flatMap((rule) =>
      [...said.matchAll(rule)].flatMap((m) => {
        const ids = idsIn(m[1]!);
        // «Faltó Regina y Bruno sí vino»: vino Bruno; Regina es de quien se habló antes.
        return rule === after && ENDS_IN_VERB.test(said.slice(0, m.index)) ? ids.slice(-1) : ids;
      }),
    ),
  );
  return refs.every((ref) => named.has(idOf(ref)));
}

/** Lo que se dice aparte de pedir que se quite, o no se ponga, una falta o un retardo. */
const withoutRemoval = (said: string) =>
  said.replace(/\b(?:(?:quit|borr|elimin|cancel)\w*|no les? (?:pong|marqu|anot)\w+)\b[^,;.]*?\b(?:faltas?|retardos?)\b/g, " ");

/**
 * Si el mensaje habla del grupo y de alguien, la frase se tiene que entender completa
 * y decir de esa persona justo lo que se guarda. Lo demás se pregunta.
 */
function isStated(masked: string, claim: Claim, refs: string[]): boolean {
  const told = normalizeText(masked).replace(/\btodo\s+en\s+si\b|\b(?:al|por lo|cuando) menos\b|\bmas o menos\b/g, " ");
  // «Quítale el retardo a Bruno» no es ponérselo; «quita la falta de Bruno, llegó tarde» sí es un retardo.
  const plain = withoutRemoval(told);
  if (plain !== told && ((claim === "falta" && !/\bfalt|\bno vin/.test(plain)) || (claim === "retardo" && !/\btarde\b|\bretardo/.test(plain)))) return false;
  const read = readGroupPhrase(plain);
  if (read) {
    const fact: Fact = claim === "si" ? (/\banexo\s*#?\d/.test(plain) ? "entrego" : "vino") : ({ falta: "falto", retardo: "tarde", no_entregaron: "debe" } as const)[claim];
    if (!refs.every((ref) => read.people.get(idOf(ref)) === fact)) return false;
    // Guardar que alguien faltó deja al resto como presente: si al resto le pasó lo mismo, se pregunta.
    return claim === "si" || read.rest === null || read.rest === "vino" || read.rest === "entrego";
  }
  if (GROUP.test(plain)) return false;
  const said = spellOutSame(plain);
  // En un anexo, «sólo faltó Regina» es que no lo entregó.
  const direct = (["falta", "retardo", "si", "no_entregaron"] as const).filter((c) => !(claim === "no_entregaron" && c === "falta"));
  // De alguien se dijo otra cosa: la decisión lo leyó al revés.
  // «Regina no faltó, llegó tarde»: vino, y es un retardo.
  const opposed = refs.some(
    (ref) =>
      !saysOf(said, claim, [ref]) &&
      direct.some((other) => !(claim === "retardo" && other === "si" && lateIsLoose(said, [ref])) && saysOf(said, other, [ref])),
  );
  if (opposed || /\bno es (?:cierto|verdad|que)\b|\b(?:crei|pense) que\b/.test(said)) return false;
  if (claim === "si" && lateIsLoose(said, refs)) return false;
  // «Regina no faltó, Bruno sí»: ese «sí» es que Bruno faltó.
  const yes = (ref: string) => new RegExp(`\\bno (?:falto|faltaron|llego tarde)[^,;.]*[,;.]?\\s*(?:y |pero )?(?:\\[|#)?${idOf(ref)}\\]?\\s+si\\s*(?:[,;.:]|$)`).test(said);
  if (claim === "si" && refs.some(yes)) return false;
  // «Faltaron Regina y Bruno, Mateo no».
  const someoneDid = new RegExp(`(?<!\\bno )\\b(?:falto|faltaron|llego${LATE}|llegaron${LATE})\\b`).test(said);
  if ((claim === "falta" || claim === "retardo") && someoneDid && refs.some((ref) => saidNo(said, ref))) return false;
  return true;
}

const fullMarks = (text: string): GroupDecision => {
  const said = normalizeText(text);
  const tipo = /\bcotejo\b/.test(said) ? "cotejo" : /\brubrica\b/.test(said) ? "rubrica" : /\bescala\b/.test(said) ? "escala" : "cotejo";
  return { kind: "calificar", tipo, producto: "" };
};

const SAY_IT: Record<Claim, string> = {
  falta: "Dime sólo quién faltó, por ejemplo «hoy faltó #5».",
  retardo: "Dime sólo quién llegó tarde, por ejemplo «#5 llegó tarde».",
  si: "Dime sólo quién no, por ejemplo «hoy faltó #5» o «el anexo 1 no lo trajo #5».",
  no_entregaron: "Dime sólo quién no lo entregó, por ejemplo «el anexo 1 no lo trajo #5», o «todos hicieron el anexo 1».",
};
const unclear = (text: string, claim: Claim): LunaExecutionResult => ({
  turn: buildNoticeTurn(text, "No me quedó claro quién sí y quién no, así que no guardé nada.", SAY_IT[claim], SHOW_LIST, "bitacora"),
});

/** «Imprime 25 copias», «haz 10 preguntas»: pide algo, no cuenta qué pasó. */
const REQUEST = /\b(?:imprim\w+|dame|haz|hazme|crea|genera|prepara|escribe)\b/;
/** Alguien no cumplió, o sólo algunos sí. */
const NOT_ALL =
  /\b(?:no|nadie|ningun[oa]?|ni|tampoco|solo|solamente|nomas|unic[oa]s?|sin|falt\w+|deben?|pendientes?|olvid\w+|menos|excepto|salvo|mitad|mayoria|algun[oa]s|vari[oa]s|much[oa]s|poc[oa]s|casi|quien(?:es)?|cuant[oa]s|perdi\w+)\b/;
/** «¿Quién lleva 3 o más faltas?» es una consulta. */
const ASKS = (said: string) =>
  REQUEST.test(said) ||
  (/\bfaltas\b/.test(said) && /[?¿]|\b(?:quien(?:es)?|cuant[oa]s|lista)\b/.test(said) && !/\banexo\b/.test(said)) ||
  (/\b(?:copias?|juegos|ideas?|preguntas?|ejercicios?)\b/.test(said) && !NOT_ALL.test(said));
const looseNumber = (said: string) =>
  !ASKS(said) &&
  /\d/.test(
    said
      .replace(new RegExp(`\\b${DID_HOW_MANY}`, "g"), " ")
      .replace(/\[a\d+\]|\banexos?\s*(?:numero\s+)?#?\d+|#\s*\d+|\b(?:el|la|al|numero|dia|a las|equipo)\s+\d+(?::\d+)?/g, " ")
      .replace(/\b\d+ (?:de (?!l)\w+|nin\w+|alumn\w+|min\w*|horas?|faltas|dias?|veces|anos?|mas)\b/g, " "),
  );

const WEEKDAY = "lunes|martes|miercoles|jueves|viernes|sabado|domingo";
const WEEKDAYS = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"];
const DAY = "lunes|martes|miercoles|jueves|viernes";
const OTHER_DAY = new RegExp(
  `\\b(?:ayer|antier|antes de ayer|anteayer|(?<!\\b(?:la|esta) )manana|(?:semana|mes) pasad[oa]|(?:el|este) (?:${DAY})|\\d{1,2}(?:ro|ero)? de (?:${[...MONTHS].join("|")}))\\b|^(?:${DAY})\\b`,
);
/** La frase habla de un día que no es hoy. «Mañana trae justificante» o «regresa el lunes» no cambian el día de la falta. */
function isOtherDay(said: string, today: ISODate): boolean {
  const date = new Date(`${today}T12:00:00`);
  // «Regina no vino, desde ayer está con fiebre»: el comentario no dice cuándo faltó.
  const parts = said.replace(/\bporque\b[^,;.]*|\bdesde (?:ayer|antier|el \w+)/g, " ").split(/[,;.]|\bpero\b/);
  const tells = (part: string) => /\b(?:falt[oa]|faltaron|(?:no|si) (?:vin|asist|llego)|vinieron|tarde|retardo)/.test(part);
  const first = parts.findIndex(tells);
  // Cuentan lo de antes de la falta, quien siga en la lista («…, Bruno y Mateo ayer») y una fecha a solas («…, fue el lunes»).
  const alone = new RegExp(`^\\s*(?:(?:eso |esto )?(?:fue|era) |lo de )?(?:(?:el|la|este) )?(?:${OTHER_DAY.source})(?: pasad[oa])?\\s*$`);
  const fact = parts.filter((part, n) => first < 0 || n <= first || tells(part) || new RegExp(PERSON).test(part.replace(/\d{1,2}(?:ro|ero)? de \w+/g, " ")) || alone.test(part)).join(", ");
  const rest = fact
    .replace(new RegExp(`\\b(?:manana|el (?:${DAY})) (?:ya )?(?:trae|regresa|vuelve)\\b|\\b(?:trae|regresa|vuelve|(?<!no )viene)[^,;.]*? (?:manana|el (?:${DAY}))\\b`, "g"), " ")
    .replace(new RegExp(`\\b${date.getDate()} de ${[...MONTHS][date.getMonth()]}\\b`, "g"), " ")
    .replace(new RegExp(`(?:\\b(?:el|este) |^)${WEEKDAYS[date.getDay()]}\\b(?! pasado)`, "g"), " ");
  return OTHER_DAY.test(rest);
}
const otherDay = (text: string): LunaExecutionResult => ({
  turn: buildNoticeTurn(text, "Eso es de otro día, así que no guardé nada en el de hoy.", "Anótalo en la Bitácora en su fecha, o dime sólo lo de hoy.", SHOW_LIST, "bitacora"),
});

/** «Al 8» sólo es de la lista en «al 8 se le olvidó…» o «ponle retardo al 8»; «al 2 bloque», «al 4 B» o «quítale el retardo al 8» se preguntan. */
const TO_SOMEONE = new RegExp(
  `(?<=^|[,;.:]\\s*|\\b(?:y|e|ni|hoy)\\s+)al\\s+(\\d{1,2})(?:(?:\\s*,\\s*|\\s+(?:y|e|ni)\\s+)(?:a\\s+)?${PERSON})*\\s+(?:no\\s+)?(?:se\\s+)?les?\\s+(?:hizo\\s+tarde\\b|(?:falt|olvid|recib)\\w*(?=(?:(?!\\sy\\s)[^,.;])*\\banexo\\b|\\s*(?:[,;.]|$)))` +
    `|(?<=^(?:hoy\\s+)?(?:pon|marca|anota|apunta|registra)(?:les?|me)?\\s+(?:una?\\s+)?(?:falta|retardo)\\s+(?:(?:a\\s+)?${PEOPLE}\\s+(?:y\\s+)?)?)al\\s+(\\d{1,2})(?=\\s*(?:[,;.]|y\\b|$))`,
  "g",
);
/** «Faltó Bruno, el 8 está enfermo»: tras la lista empieza otra cosa, y es del último. «Faltaron Bruno y el 8 por gripa» no. */
const OTHER_STORY = new RegExp(
  `\\b(?:falto|faltaron|no\\s+${BRIEF}${CAME}|tarde|retardo)\\s+(?:(?:hoy|ayer|a|solo)\\s+)*${PEOPLE}(?:\\s*,\\s*(?:y\\s+)?|\\s+(?:y|e|ni)\\s+)(?:a\\s+)?${PERSON}\\s+` +
    "(?!(?:falto|faltaron|hoy(?!\\s+(?:se|no|si|ya|cumpl\\w+|esta|anda|fue|tiene|trajo|expuso)\\b)|ayer|otra|por(?!\\s+fin\\b)|porque|pues|ya(?=\\s+avis)|debido|l[oa]s dos|ambos|el dia|de|del|en|con|sin|y|e|ni|pero|aunque|todavia|tambien|tampoco|nuevamente|desde|juntos|solamente|nada|nomas|a la|a las|a clases?|a la escuela)\\b)[a-z]",
);
/** «Bruno no trajo el anexo 14 y el 8 se portó mal»: lo del 8 es otra cosa. */
const AFTER_ANNEX = new RegExp(
  `(?:\\banexo\\s*(?:numero\\s*)?#?\\d+|\\bno\\s+(?:lo\\s+|la\\s+)?(?:trajo|entrego|hizo|cumplio|termino|contesto)\\s+(?:a\\s+)?${PERSON})(?:\\s*[,;.]\\s*(?:y\\s+)?|\\s+y\\s+)(?:a\\s+)?${PERSON}\\s+` +
    "(?!(?:y|e|ni|(?:el\\s+)?anexo|no(?!\\s+(?:trajo|hizo|entrego|termino)\\s+(?:el|la|los|las|su|sus)\\s+(?!anexo))|si|tampoco|tambien|igual|nunca|lo|la|(?:se\\s+)?les?\\s+(?:falt|olvid|hizo falta|paso)\\w*|olvid\\w+|falt\\w+|por|porque|hoy|debe|deben)\\b)[a-z]",
);
/** «Bruno y Regina faltaron»: quién y qué, sin nada pendiente. */
const CLOSED = new RegExp(`${PERSON}\\s+${BRIEF}(?:falto|faltaron|no\\s+${BRIEF}${CAME}|(?:llego|llegaron)\\s+tarde)$`);
/** «El número 5»: de la lista. «La pregunta número 5», «el número 5 de la revista», «su casa es la número 5»: no se sabe. */
const NUMBERED =
  /(?<=(?:^|[,;.:]\s*|\b(?:y|e|ni|hoy|(?<!\b(?:me|les?|nos)\s+)falto|faltaron|vino|vinieron|tarde|retardo|hizo|hicieron|trajo|trajeron|entrego|entregaron|menos|excepto|salvo|solo|olvido|alumn[oa]|nin[oa])\s+)(?:a\s+)?(?:al\s+|el\s+)?)numero\s+(\d{1,2})\b(?!\s+del?\s+(?!la\s+lista\b(?!\s+de)|(?:este|mi)\s+(?:grupo|salon)\b))/g;
/** «Faltó el ejercicio #5», «el 2 bloque», «las preguntas… menos la 5»: el número es del trabajo o del horario. */
const TASK_NUMBER = new RegExp(
  `\\bfalt\\w+ (?:el|la) (?!numero|nin|alumn|chic|companer|estudiante|joven|senorita|dia|${WEEKDAY})[a-z]+ (?:numero )?#?\\s*\\d|` +
    `\\b(?:preguntas|actividades|paginas|hojas|lecciones)\\b.*\\b${EXCEPT}\\s+la\\s+\\d|\\b(?:ejercicios|problemas)\\b.*\\b${EXCEPT}\\s+el\\s+\\d|` +
    "\\b(?:el|la)\\s+\\d{1,2}\\s+(?:bloque|sesion|clase|hora|modulo|recreo|turno|periodo|trimestre)\\b",
);
/** Un número con «al» o «número» del que no consta que sea de alguien. */
function strayNumber(said: string): boolean {
  if (TASK_NUMBER.test(said)) return true;
  const mentions = (rule: RegExp) => [...said.matchAll(rule)].length;
  return mentions(/\bal\s+\d{1,2}\b/g) > mentions(TO_SOMEONE) || mentions(/\bnumero\s+\d{1,2}\b/g) > mentions(NUMBERED) + mentions(/\banexo\s+numero\s+\d{1,2}\b/g);
}
/** «¿Me anotas…?», «¿puedes poner…?». «¿Ya anotaste…?» y «¿me puedes decir si…?» sólo preguntan. */
const ASKS_TO_RECORD =
  /^[\s¿]*(?:(?:oye|hola|luna|por favor|porfa)[\s,]+)*(?:(?:me|nos|les?|lo|la)\s+)?(?:(?:(?:pued|podri)\w+\s+(?:por favor\s+)?(?:me\s+)?|ayudas\s+a\s+)(?:anotar|apuntar|poner|marcar|registrar|guardar)(?:me|les?|nos|lo|la)?|(?:(?:les?|lo|la)\s+)?(?:anotas|apuntas|pones|marcas|registras|guardas))\b(?!\s+si\b)/;
const MONTH = [...MONTHS].join("|");
/** Lo que va entre «¿» y «?», o la oración que termina en «?». */
const QUESTIONS = /¿[^?]*\??|[^.!;¿?]+\?/g;
/** Sin «¿»: en «Faltó Mateo, lo anotas?» sólo pregunta lo último. */
const TAG = /,\s*(?:ok|okey|s[ií]|va|sale|verdad|cierto|no|o|lo|la|los|me|puedes|podr[ií]as|por favor)(?![\p{L}])[^,]*$/iu;
/** Pone en duda lo que se dijo o pregunta por alguien más: «¿Y Regina?», «¿sí o no?», «¿quién más faltó?». */
const DOUBTS = new RegExp(
  `\\[a\\d+\\]|(?:#\\s*|\\b(?:el|la|al|numero)\\s+)\\d{1,2}\\b(?!\\s+de\\s+(?:${MONTH})\\b)|` +
    "\\bfalt\\w+|\\bvin(?:o|ieron)\\b|\\basisti\\w+|\\blleg\\w+ tarde\\b|\\bretardos?\\b|\\bo no\\b|\\b(?:decir\\w*|dices|saber|revisar|verdad|cierto)\\b|^\\W*(?:o|no)\\b",
);
/** Lo que el mensaje afirma, sin sus preguntas; null si alguna pone en duda lo demás. «¿Me anotas…?» se queda: lo pide. */
function withoutQuestions(text: string, students: readonly Student[]): string | null {
  let doubtful = false;
  const stated = text.normalize("NFC").replace(QUESTIONS, (part) => {
    const asked = part.startsWith("¿") ? part : TAG.exec(part)?.[0] ?? part;
    const said = normalizeText(maskStudents(asked, students).text).replace(/^[\s,]+/, "");
    if (ASKS_TO_RECORD.test(said)) return part;
    doubtful ||= DOUBTS.test(said);
    return part.slice(0, part.length - asked.length);
  });
  return doubtful ? null : stated;
}
/** Qué asunto leerían las reglas de texto, en el mismo orden que ellas. */
const claimOf = (said: string): Claim | null =>
  /\bsi (vin|asist)/.test(said)
    ? "si"
    : /\bfalt|\bno vin/.test(said)
      ? "falta"
      : /\btarde\b|\bretardo\b/.test(said)
        ? "retardo"
        : /\bsi (lo (entrego|hizo)|entrego)\b/.test(said)
          ? "si"
          : /\banexo\s*\d/.test(said)
            ? "no_entregaron"
            : null;
const PLURAL = `(?:faltaron|no\\s+${BRIEF}(?:vinieron|llegaron|asistieron|trajeron|entregaron|hicieron)|llegaron\\s+tarde)`;
/** «Faltaron Bruno y Kevin»: el verbo habla de varios, Bruno es uno de ellos y no hay otro en la lista. «Bruno faltó, no lo trajeron» no. */
const SEVERAL = new RegExp(
  `\\b${PLURAL}(?:\\s+hoy)?\\s*:?\\s+(?:a\\s+)?(?:[a-z]+(?:\\s*,\\s*|\\s+(?:y|e)\\s+)){0,2}${PERSON}|` +
    `\\b[a-z]+(?:\\s*,\\s*|\\s+(?:y|e)\\s+)${PERSON}\\s+${PLURAL}\\b|${PERSON}(?:\\s*,\\s*|\\s+(?:y|e)\\s+)[a-z]+(?:\\s[a-z]+)?\\s+${PLURAL}\\b`,
);
const NOT_A_NAME =
  "(?!(?:hoy|ayer|antier|anteayer|manana|siempre|ahora|aqui|no|si|ya|yo|el|ella|ellos|eso|esta|gracias|tambien|tampoco|luna|listo|punto|aviso|justifico|llamo|hablo|mando|(?!aaron)[a-z]+(?:aron|ieron))\\b)";
/** «Faltaron A, B y kevin»; «A no vino, Kevin tampoco». */
const ONE_MORE = new RegExp(
  `\\b(?:faltaron|vinieron|llegaron)\\b[^;.]*${PERSON}\\s+(?:y|e)\\s+${NOT_A_NAME}[a-z]{3,}\\s*(?:[,;.]|$|(?:hoy|por|porque)\\b)|(?:^|,|\\by)\\s*${NOT_A_NAME}[a-z]{3,}\\s+(?:tambien|tampoco)\\s*(?:[,;.]|$)|^\\W*${NOT_A_NAME}[a-z]{3,}\\s+(?:falto|no\\s+vino|llego\\s+tarde)\\s*(?:,|y\\b)`,
);
/** Con el verbo en singular sólo la mayúscula dice que es un nombre: «Faltó A y Kevin», «… y Kevin Uc no vino». */
const NAMED_MORE = /\]\s+(?:y|e)\s+(?!(?:Hoy|Ayer|Luna|Gracias)\b)\p{Lu}\p{Ll}+(?:\s+\p{Lu}\p{Ll}+)*(?=[\s.]*$|\s+(?:falt[oó]|no\s+vino|lleg[oó]\s+tarde)(?!\p{L}))/u;
const someoneElse = (said: string, masked: string, people: number) =>
  (people === 1 && SEVERAL.test(said)) || ONE_MORE.test(said) || NAMED_MORE.test(masked);
/** Sin IA o sin conexión: las reglas de texto, y «todo en sí» con las mismas garantías que con IA. */
export function runLocalCommand(
  text: string,
  repo: GroupRepository,
  printer: PrinterPrefs,
  { offline = false }: { offline?: boolean } = {},
): LunaExecutionResult {
  // «Bruno y Regina faltaron Luna»: ya se dijo quién; al final le habla a Luna y no es un apellido.
  const spoken = /^(.*[^\s,])(\s*,)?\s+luna[\s.!]*$/is.exec(text);
  if (spoken) {
    const before = normalizeText(maskStudents(spoken[1]!, repo.snapshot().students).text);
    // «Faltaron Bruno y Regina, Luna»: tras «y», la coma ya cerró la lista.
    if (CLOSED.test(before) || (spoken[2] && new RegExp(`\\s(?:y|e)\\s+${PERSON}$`).test(before))) {
      const result = runLocalCommand(spoken[1]!, repo, printer, { offline });
      return { ...result, turn: { ...result.turn, userText: text } };
    }
  }
  const masked = maskStudents(text, repo.snapshot().students);
  // «N.º 5» y «núm. 5» son «#5».
  const said = normalizeText(masked.text).replace(/(?<!\banexo\s*)(?<!\w)(?:num\.?|n\.?\s*[º°]|no\.)\s*(?=\d)/g, "#");
  // Los números de lista («#5») no llevan marca, pero se cuidan igual que los nombres.
  const refs = [
    ...Object.keys(masked.marks),
    ...[...said.matchAll(new RegExp(`(?<!anexo\\s*)#\\s*(\\d{1,2})\\b|(?<!\\ba\\s+(?=la\\s+\\d+\\s+de\\s+la\\s+(?:tarde|manana|noche)\\b))\\b(?:el|la|al|numero)\\s+(\\d{1,2})\\b(?!\\s+de\\s+(?:${MONTH}|este\\s+(?:mes|ano))\\b|:\\d)`, "g"))].map((m) => `#${m[1] ?? m[2]}`),
  ];
  const claims = (["falta", "retardo"] as const).some((claim) => refs.length > 0 && saysOf(said, claim, refs));
  // «Mateo, ¿terminó el anexo 1?» no cuenta nada; «Faltó Mateo. ¿Me ayudas?» cuenta que faltó.
  const asserted = refs.length && claimOf(said) ? withoutQuestions(text, repo.snapshot().students) : text;
  if (asserted !== text) {
    if (asserted === null || !claimOf(normalizeText(asserted))) return unclear(text, claimOf(said)!);
    const result = runLocalCommand(asserted, repo, printer, { offline });
    return { ...result, turn: { ...result.turn, userText: text } };
  }
  if (ALL_YES.test(said) && (!claims || ABOUT_WORK.test(said))) {
    const result = runDecision(fullMarks(text), text, masked, repo, printer, offline);
    if (result) return result;
  }
  const kept = withoutRemoval(said);
  const claim = claimOf(kept) ?? claimOf(said);
  // Las reglas de texto leen el mensaje entero: sólo aciertan en «quítale la falta, llegó tarde» o «…, sí vino».
  if (claim && kept !== said && (claim === "falta" || /\bretardos?\b/.test(said))) return unclear(text, claim);
  // «Todos hicieron el anexo 1, sólo faltó Regina»: sin IA se leería como inasistencia.
  // «A Bruno le faltó completar el anexo 1» tampoco lo es.
  const about: Claim = claim === "falta" && /\banexo\b/.test(said) ? "no_entregaron" : claim ?? "falta";
  // «Faltó Bruno y al 8 no le recibí el anexo 14»: son dos asuntos; al 8 no le toca la falta.
  const mixed =
    ((claim === "falta" || claim === "retardo") && /\bles? recib\w+/.test(said) && /\banexo\b/.test(said)) ||
    (claim === "falta" &&
      ((/\bles? falt\w+/.test(said) && /\banexo\b/.test(said)) ||
      /\bfalt\w+ .*\b(?:de|por) (?:traer|entregar|hacer) .*\banexo\b/.test(said) ||
      (/\banexo\s*\d|\btarde\b|\bretardo\b/.test(said) && GROUP.test(said))));
  // «El anexo 1 sólo lo hizo Regina»: las reglas anotarían que no lo entregó.
  // «Faltó Bruno, Regina no»: anotarían a los dos.
  const spared = (ref: string) => claim !== "no_entregaron" && saidNo(spellOutSame(said), ref);
  const contrary =
    claim &&
    refs.some((ref) => spared(ref) || (!saysOf(said, claim, [ref]) && saysOf(said, claim === "si" ? "falta" : "si", [ref])));
  // «Faltó Bruno y el número 8 está enfermo»: de cada uno tiene que constar lo que se guarda, no sólo aparecer en la frase.
  // «El 8 (Diego)», «Diego #8»: es una sola persona, dicha dos veces; «el 8: no vino» también habla del 8.
  const state = repo.snapshot();
  const located = (ref: string) => (ref.startsWith("#") ? byListNumber(text, masked.text, Number(ref.slice(1)), state, state.today) : masked.marks[ref]);
  const twins = refs.filter((ref) => ref.startsWith("#") && Object.values(masked.marks).some((mark) => mark.candidates.length === 1 && located(ref)?.candidates.includes(mark.candidates[0]!)));
  const once = twins.reduce(
    (now, ref) =>
      now
        .replace(new RegExp(`(?:\\b(?:el|la)\\s+)?#?\\b${idOf(ref)}\\s*\\(\\s*(\\[a\\d+\\])\\s*\\)`, "g"), "$1")
        .replace(new RegExp(`(\\[a\\d+\\])\\s*,?\\s*(?:(?:el|la)\\s+)?#?\\b${idOf(ref)}\\b(?:\\s*,(?=\\s*(?:no|si|tambien|tampoco)\\b))?`, "g"), "$1"),
    said,
  );
  const each = spellOutSame(
    once
      // «Faltaron Bruno y el 5: avisaron»: lo que sigue a los dos puntos es el motivo; en «el 8: no vino», lo que se dice de él.
      .replace(/(?<!anexo\s*(?:numero\s+)?#?)(?<=\[a\d+\]|(?:#|\b(?:el|la|numero)\s+)\d{1,2}):(\s*(?:no|si|falt|lleg|vin|tarde|retardo))?/g, (_, says?: string) => says ?? ",")
      .replace(/:\s*-\s*(?=\[|#|\d)/g, " ").replace(/(?<=\]|\d)\s+-\s*(?=\[|#|\d)/g, ", ")
      .replace(new RegExp(`\\btanto\\s+(?:a\\s+)?(${PERSON})\\s+como\\s+(?:a\\s+)?(?=${PERSON})`, "g"), "$1 y ")
      .replace(new RegExp(`(?<=\\]|\\d)\\s+y\\s+(?:tambien|luego)\\s+(?=${PERSON})`, "g"), " y ")
      .replace(/\s+con\s+(?:permiso|justificante|aviso)\b/g, "")
      .replace(/^(\s*)quien(?:es)?\s+(falto|faltaron)(?:\s+hoy)?\s*:/, "$1$2")
      .replace(/\b(?:l[oa]s\s+(?:(?:herman|gemel|alumn|nin)[oa]s)|(?:el|la)\s+(?:nin|alumn)[oa])\s+(?=\[a\d+\])/g, "")
      .replace(new RegExp(`,?\\s+(?:al\\s+)?igual\\s+que\\s+(?:a\\s+)?(${PERSON})(?=\\s*(?:[,;.]|$))`, "g"), ", $1 tambien")
      .replace(/(?:\b(?:el|la|al)\s+)?(?:\b(?:alumn|nin)[oa]\s+)?(?:(?:\bnumero\s+)?#+\s*|\bnumero\s+)(?=\d)/g, "#")
      .replace(/(?<=(?:#|\b(?:el|la)\s+)\d{1,2})\s+de\s+(?:la lista(?! de)|(?:este|mi) (?:grupo|salon)|primaria|secundaria|preescolar|kinder|prepa|la (?:tarde|manana)|(?:primero|segundo|tercero|cuarto|quinto|sexto)(?: [a-f])?)\b/g, ""),
  );
  // «Bruno está enfermo y no vino», «Bruno y Regina se enfermaron y faltaron»: si la frase sólo habla de ellos, no hay a quién confundir.
  const others = refs.filter((ref) => !twins.includes(ref));
  const opening = new RegExp(`^\\W*(?:(?:hoy|hola|oye|luna|buen[oa]s (?:dias|tardes))[\\s,.!]+)*(${PEOPLE})\\s+(?!no\\b|si\\b|tampoco\\b|tambien\\b)`).exec(each)?.[1] ?? "";
  const together = new Set<string>(/\s(?:y|e)\s/.test(opening) ? idsIn(opening) : []);
  // «Regina trabajó bien, no faltó», «a Regina le faltó el uniforme»: ahí la palabra está, pero no es una falta.
  const denied = /\bno\s+(?:\S+\s+)?falt|\bles?\s+falt|\bno\s+(?:llego|llegaron|se\s+les?\s+hizo)\s+tarde\b/.test(said);
  // «Faltaron Bruno y Regina esta mañana»: el plural ya dice que son los dos.
  const both = others.length === 2 && new RegExp(`\\b(?:${claim === "retardo" ? "llegaron\\s+tarde" : `faltaron|no\\s+${BRIEF}(?:vinieron|llegaron|asistieron)`})\\s+(?:hoy\\s+)?(${PERSON}(?:\\s*,\\s*|\\s+(?:y|e)\\s+)${PERSON})`).exec(each)?.[1];
  const alone = !denied && (others.length < 2 || (both && others.every((ref) => idsIn(both).some((id) => id === idOf(ref)))) || others.every((ref) => together.has(idOf(ref))));
  const unsaid =
    claim === "no_entregaron"
      ? others.length > 1 && AFTER_ANNEX.test(each)
      : claim && !alone && !readGroupPhrase(said) && (OTHER_STORY.test(each) || others.some((ref) => !saysOf(each, claim, [ref])));
  // «Regina sí vino, los demás no»: corregirían sólo a Regina y callarían lo del resto.
  const restOut = claim === "si" && GROUP.test(said) && ["falto", "tarde", "debe"].includes(readGroupPhrase(said)?.rest ?? "");
  // Las reglas de texto siempre anotan hoy.
  if (claim && claim !== "no_entregaron" && refs.length && isOtherDay(said, repo.snapshot().today) && !/\banexo\b/.test(said)) return otherDay(text);
  // «5 y 8 no trajeron el anexo 1»: las reglas de texto no ven un número sin «#» y lo darían por bueno.
  if (claim && looseNumber(said)) return unclear(text, claim);
  if (claim && refs.length && (mixed || contrary || unsaid || restOut || !isStated(said, claim, refs))) return unclear(text, about);
  // «Nadie hizo el anexo 14», «10 niños hicieron el anexo 14»: sin un nombre, las reglas de texto se lo darían por entregado a todos.
  const everyone = opensAnnex(said) || everyoneDidAnnex(masked.text, repo.snapshot());
  // «Faltó Pablo Ruiz», «Hola Luna, faltó Bruno»: quién es ya se sabe; leído palabra por palabra, el apellido sería también de otro.
  const given = refs.flatMap((ref) => located(ref) ?? []);
  // «Faltaron Bruno y Mateo Rivas», que no está en la lista: anotar sólo a Bruno callaría al otro.
  // Lo mismo con un número que no se ubica: «Bruno y el 8…» no puede quedar sólo en Bruno.
  if (claim && ((refs.length && (strayNumber(said) || someoneElse(said, masked.text, others.length))) || given.length < refs.length || given.some((mention) => !mention.candidates.length))) return unclear(text, about);
  return runLunaCommand(text, repo, printer, {
    offline,
    given,
    ...(everyone ? {} : { insteadOfAnnexForAll: () => unclear(text, "no_entregaron") }),
  });
}

/** «Anexo 14», «abre el anexo 14»: lo abre con todos en «Cumplió», listo para ajustar. */
const opensAnnex = (said: string) =>
  /^[\s¡]*(?:(?:hoy|hola|oye|luna|buen[oa]s (?:dias|tardes)|por favor)[\s,.!]+)*(?:(?:abre|abrir|abreme|ver|revisa|revisar|revisemos|muestra|muestrame|registra|registrar|marca|captura|checa)\s+)?(?:el\s+)?anexo\s*(?:numero\s+)?#?\d+(?:[\s,]+(?:hoy|por favor|gracias|luna))*[\s.!]*$/.test(said);

/** «Todos hicieron los ejercicios del anexo 14, no faltó nadie»: lo dice de todos, sin nada que no se entienda. */
function everyoneDidAnnex(masked: string, state: GroupState): boolean {
  const plain = normalizeText(masked)
    .replace(/\b(?:los ejercicios|las copias|las preguntas|las actividades|la actividad|la hoja|las hojas) del (?=anexo\b)/g, "el ")
    .replace(/\bno falto (?:nadie|ningun[oa])\b|\b(?:muchas gracias|muy bien|sin problemas?)\b/g, " ")
    .replace(/\b(?:nadie|ningun[oa]) falto de (?:entregar|hacer|traer)\b/g, "todos entregaron")
    .replace(/\b(?:contest|complet|acab)(?:aron|o)\b/g, "hicieron")
    .replace(/(?<!\btodo )\bel grupo\b|(?<!\btodos )\blos (?:ninos|alumnos)\b|\btoda la clase\b/g, "todos");
  return !/\bque\b/.test(plain) && meansEveryone(plain, "anexo", state, state.today);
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
  offline = false,
): LunaExecutionResult | null {
  const state = repo.snapshot();
  const run = (order: LunaOrder) => runLunaCommand(text, repo, printer, { order, offline });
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
      const given = ref.startsWith("#") ? byListNumber(text, masked.text, Number(ref.slice(1)), state, date) : masked.marks[ref];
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

  // «Todo en sí» sólo existe en una lista de cotejo; tomado como asistencia borraría una falta.
  const allYes = ALL_YES.test(normalizeText(text));
  if (allYes && decision.kind === "asistencia") {
    const absent = decision.estado !== "presente" && decision.alumnos.length > 0;
    // «Le faltó la conclusión» o «entregó tarde» hablan del trabajo, no de la asistencia.
    if (!absent || ABOUT_WORK.test(normalizeText(text)) || !saysOf(normalizeText(masked.text), decision.estado as Claim, decision.alumnos)) {
      return runDecision(fullMarks(text), text, masked, repo, printer, offline);
    }
    // «Faltó Regina y todo en sí…»: la falta es válida; la lista de cotejo va en otro mensaje.
    const result = runDecision(decision, text.replace(/todo\s+en\s+s[ií]/gi, (m) => " ".repeat(m.length)), masked, repo, printer, offline);
    if (!result || result.turn.payload.kind === "limits") return result;
    const assistantText = `${result.turn.assistantText} La lista de cotejo quedó igual; dímelo en otro mensaje.`;
    return { ...result, turn: { ...result.turn, userText: text, assistantText } };
  }

  if ("alumnos" in decision && decision.alumnos.length && !("todos" in decision && decision.todos)) {
    const claim: Claim =
      decision.kind === "anexo"
        ? decision.alumnos_son === "entregaron" ? "si" : "no_entregaron"
        : decision.estado === "presente" ? "si" : decision.estado;
    // «Faltaron 5 niños», «anexo 5»: ese número no es de nadie; más abajo no se encuentra y sigue como conversación.
    const named = decision.alumnos.every((ref) =>
      ref.startsWith("#") ? byListNumber(text, masked.text, Number(ref.slice(1)), state, state.today) : masked.marks[ref],
    );
    if (named && !isStated(masked.text, claim, decision.alumnos)) return unclear(text, claim);
  }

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
      // La frase dice «ayer» o «el lunes» y la decisión trae hoy.
      const said = normalizeText(masked.text);
      if (decision.fecha === state.today && !/\bhoy\b/.test(said) && isOtherDay(said, state.today)) return otherDay(text);
      if (found.problem) return found.problem;
      if (found.students.length) {
        // «Vinieron todos» y a la vez una lista se contradicen: mejor no adivinar.
        if (decision.todos) return null;
        const kind = { falta: "absent", retardo: "late", presente: "present" } as const;
        return runNaming({ kind: kind[decision.estado], students: found.students, date: day }, decision.alumnos);
      }
      const everyone = decision.todos && decision.estado === "presente" && meansEveryone(masked.text, "asistencia", state, day);
      return everyone ? run({ kind: "all-present", date: day }) : null;
    }
    case "anexo": {
      // El modelo siempre debe dar un número; sólo vale el que escribió la docente.
      if (!namesAnnex(text, decision.numero)) return null;
      const annex = findAnnexByNumber(state, decision.numero);
      const day = annex?.date ?? captureDay(state.today, state) ?? state.today;
      const found = resolve(decision.alumnos, decision.no_encontrados, day);
      if (!found) return null;
      if (found.problem) return found.problem;
      if (!found.students.length) {
        // Sin alumnos sólo vale «todos lo entregaron».
        if (!meansEveryone(masked.text, "anexo", state, day)) return null;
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
      const query = unmask(decision.producto);
      const said = normalizeText(text);
      const otherKind = /\b(rubrica|escala)\b/.test(said) && !/\bcotejo\b/.test(said);
      const picked = allYes && !otherKind ? pickChecklist(text, query, state) : null;
      if (Array.isArray(picked)) {
        return picked.length
          ? notice(
              `¿En cuál lista de cotejo? Tienes ${picked.map((i) => `«${i.title}»`).join(", ")}. No califiqué a nadie.`,
              "Repite la orden con su nombre, por ejemplo «lista de cotejo de lectura: todo en sí».",
              "evaluar",
            )
          : notice(
              "Todavía no tienes una lista de cotejo, así que no guardé nada.",
              "Créala en Evaluar y después dime «todo en sí».",
              "evaluar",
            );
      }
      // Si la frase nombra una rúbrica o una escala, no se llena una lista de cotejo.
      const tipo = otherKind ? (/\brubrica\b/.test(said) ? "rubrica" : "escala") : decision.tipo;
      const preferred = ({ rubrica: "rubric", cotejo: "checklist", escala: "scale" } as const)[tipo];
      const instrument = picked ?? orderedInstrument(state.instruments, query, preferred);
      if (allYes && otherKind && instrument?.kind !== preferred) {
        return notice(
          `Todavía no tienes una ${tipo === "rubrica" ? "rúbrica" : "escala"}, así que no guardé nada.`,
          "Créala en Evaluar. Si era una lista de cotejo, dime «lista de cotejo: todo en sí».",
          "evaluar",
        );
      }
      const students = instrument ? exceptions(text, state, instrument) : [];
      if (!students) {
        return notice(
          "No me quedó claro a quién poner «Sí» y a quién «No», así que no califiqué a nadie.",
          "Para todo el grupo di «todo en sí»; con excepciones, «todo en sí, menos #5» o el nombre como está en la lista.",
          "evaluar",
        );
      }
      return run({ kind: "instrument", query, preferred, students, instrumentId: picked?.id });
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

const NUMBER_MARK = "(?:numero|num\\.?|n\\.?\\s*[º°o]\\.?|no\\.|#)";

/** El número con cifras o con letra, como parte de una expresión regular sobre texto normalizado. */
const written = (number: number) => {
  const word = NUMBER_WORDS[number - 1];
  const alone = number === 30 ? `(?! y (?:${UNITS.join("|")})\\b)` : "";
  return `(?:0*${number}${word ? `|${word}${alone}` : ""})(?!\\w|:\\d|\\s*\\.?[º°])`;
};

/** El número va junto a «anexo»; el de un alumno o un día no cuenta, y dos anexos a la vez no son una orden. */
function namesAnnex(text: string, number: number): boolean {
  // «Anexos 3, 4 y 5»: anotar sólo uno callaría los demás.
  const other = `(?:\\d|(?:${NUMBER_WORDS.join("|")})\\b)`;
  const several = `\\banexos\\s*[\\d\\w]+\\s*(?:,|y|e|ni|al?)\\s*(?:el\\s+)?${other}|\\banexo\\s*\\d+\\s*,\\s*\\d`;
  if (new RegExp(several).test(normalizeText(text))) return false;
  return new RegExp(`\\banexos?\\s*${NUMBER_MARK}?\\s*${written(number)}(?!\\s*(?:y|e|ni)\\s+(?:el\\s+)?(?:anexo\\s*)?\\d)`).test(
    normalizeText(text),
  );
}

/**
 * Alumno por número de lista: «#5», «el alumno 5», «5, 8 y Regina». No lo son una cantidad
 * («faltaron 5», «5 niños»), un anexo, una hora ni una fecha.
 */
function byListNumber(text: string, masked: string, number: number, state: GroupState, date: ISODate): GivenMention | null {
  const said = normalizeText(masked);
  const pattern = () => new RegExp(`(?<![\\w:.])${written(number)}`, "g");
  const item = "(?:\\[a\\d+\\]|#?\\d{1,2})";
  const link = "(?:\\s*,\\s*|\\s+)(?:(?:y|e|ni)\\s+)?(?:a\\s+)?(?:el\\s+|la\\s+)?";
  const index = [...said.matchAll(pattern())].findIndex((m) => {
    const before = said.slice(0, m.index);
    const after = said.slice(m.index + m[0].length);
    if (new RegExp(`\\banexos?\\s*${NUMBER_MARK}?\\s*(?:\\d+\\s*(?:,|y|e)\\s*)*$`).test(before)) return false;
    if (new RegExp(`\\b(?:a las|dia|${WEEKDAY})\\s*$`).test(before)) return false;
    if (
      new RegExp(
        `^\\s*(?:de\\s+(?:${MONTH})|nin[oa]s?|alumn\\w*|estudiantes?|chic\\w*|copias?|juegos?|veces|vez|dias?|anos?|minutos?|horas?)\\b`,
      ).test(after)
    ) {
      return false;
    }
    if (new RegExp(`(?:${NUMBER_MARK}|\\b(?:el|la|al|del))\\s*$`).test(before)) return true;
    if (m[0] === "uno") return false;
    const listed = new RegExp(`${item}${link}$`).test(before) || new RegExp(`^${link}${item}`).test(after);
    return listed || !/\b(?:\w+(?:aron|ieron)|son|hay|hubo|tengo|tuve|solo|casi|como|unos|otros|los|las|de)\s*$/.test(before);
  });
  if (index < 0) return null;
  // Las marcas no llevan números sueltos: la misma aparición está en el texto original.
  const place = [...normalizeText(text).matchAll(pattern())][index];
  const start = place?.index ?? -1;
  const end = place ? start + place[0].length : -1;
  return {
    raw: place ? text.slice(start, end) : `#${number}`,
    start,
    end,
    candidates: state.students.filter((s) => s.listNumber === number && enrolledOn(s, date)).map((s) => s.id),
  };
}

const EVERYONE_WORDS = new Set(
  (
    "hoy ayer antier anteayer luna hola oye gracias buenos buenas dias tardes noches por favor ya y a al el los la de del que " +
    "si siempre mi mis me se su sus lo aqui en con tuve tengo hubo hay esta estan estuvo estuvieron fue pase paso pon ponles marca marcales registra anota " +
    "todo todos todas mundo cero grupo salon clase alumnos ninos completo completa completos lista asistencia presente presentes tiempo " +
    "vino vinieron llego llegaron asistio asistieron no nadie ninguno ninguna falto faltaron falta faltas sin " +
    "anexo tarea entrego entregaron trajo trajeron hizo hicieron cumplio cumplieron termino terminaron"
  ).split(" "),
);

/**
 * El grupo entero, sin excepciones. Se reconoce la frase completa: con una palabra de más («las niñas»,
 * «quitando a…», «olvidaron») marcar a todos podría anotar lo contrario de lo que dijo.
 */
function meansEveryone(masked: string, about: "asistencia" | "anexo", state: GroupState, date: ISODate): boolean {
  const total = state.students.filter((s) => enrolledOn(s, date)).length;
  let said = normalizeText(masked)
    .replace(new RegExp(`\\b(?:${WEEKDAY})(?:\\s+\\d{1,2})?\\b|\\b\\d{1,2}\\s+de\\s+(?:${MONTH})\\b|\\bde\\s+(?:${MONTH})\\b`, "g"), " ")
    .replace(new RegExp(`\\blos\\s+${total}\\b`, "g"), "todos");
  if (about === "anexo") {
    said = said.replace(new RegExp(`\\banexo\\s*${NUMBER_MARK}?\\s*(?:\\d{1,2}|${NUMBER_WORDS.join("|")})\\b`, "g"), "anexo");
  }
  const words = said.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (!words.every((w) => EVERYONE_WORDS.has(w))) return false;
  const has = (rule: RegExp) => rule.test(said);
  if (/[¿?]/.test(masked)) return false;
  const everyone = has(/\b(todos|todas|todo (el|mi) (grupo|salon)|todo (el )?mundo|toda la clase|complet[oa]s?)\b/);
  if (about === "anexo") {
    return everyone && !has(/\b(no|nadie|ningun[oa]|falt\w*|sin)\b/) && has(/\b(entreg|traj|hizo|hicieron|cumpl|termin)/);
  }
  // «Todos los que vinieron llegaron a tiempo» habla de una parte del grupo.
  if (has(/(?<!\b(marca|pon|registra|anota)) que\b|\b(los|alumnos|ninos) presentes\b/)) return false;
  if (has(/\bno falt(o|aron)( hoy| ayer)? tod/)) return false;
  // «No faltó nadie» y «sin faltas» también son todos; «nadie vino» o «faltaron todos», lo contrario.
  const noAbsences = has(/\b(no falt(o|aron)|no hubo faltas?|(sin|cero) faltas?|(nadie|ningun[oa]) falto)\b/);
  const rest = said.replace(/\b(no falt(o|aron)( (nadie|ningun[oa]))?|no hubo faltas?|(sin|cero) faltas?|(nadie|ningun[oa]) falto)\b/g, " ");
  if (/\b(no|nadie|ningun[oa]|falt\w*|sin|cero|anexo|tarea|entreg\w*|traj\w*)\b/.test(rest)) return false;
  return everyone || noAbsences;
}

const FULL_MARKS_WORDS = new Set(
  (
    "lista cotejo rubrica escala valorativa proyecto califica calificar calificame evalua evaluar evaluemos " +
    "pon poner pones ponle ponles ponme marca marcar marcales registra registrar llena llenar abre abrir haz usa aplica aplicar " +
    "voy vamos quiero necesito puedes ayudame terminamos pongas que me mi mis lo la el los en con para a al y ya de del hoy por favor " +
    "luna hola oye ok gracias buenos buenas dias tardes noches todo todos todas grupo salon clase alumnos ninos"
  ).split(" "),
);

/**
 * Lista de cotejo de un «todo en sí»: la única que nombró, o la única que hay. Si no se sabe cuál,
 * devuelve las opciones; `null` si nombró algo que no es una lista de cotejo.
 */
function pickChecklist(text: string, query: string, state: GroupState): Instrument | Instrument[] | null {
  const people = new Set(state.students.flatMap((s) => studentTokens(s).allParts));
  const useful = (part: string) =>
    (normalizeText(part).match(/[\p{L}\p{N}]+/gu) ?? []).filter(
      (w) => w.length > 2 && !FULL_MARKS_WORDS.has(w) && !/^(menos|excepto|salvo|excepcion|quitando|instrumento|si)$/.test(w),
    );
  // Lo que sigue a la excepción («porque no trajo agua», «, le faltó la lectura») no nombra una lista.
  const [head = "", tail = ""] = normalizeText(text).split(/\btodo\s+en\s+si\b/, 2);
  const order = `${head} ${tail.split(/[;.\n]|,(?!\s*(?:menos|excepto|salvo|quitando|en)\b)|\b(?:que|porque|pues|por|ya)\b/)[0]}`;
  const said = new Set([...useful(query), ...useful(order).filter((w) => !people.has(w))]);
  const lists = state.instruments.filter((i) => i.kind === "checklist");
  const score = (list: Instrument) => {
    const title = new Set(useful(`${list.title} ${list.project ?? ""}`));
    return [...said].filter((w) => title.has(w)).length;
  };
  const best = Math.max(0, ...lists.map(score));
  const top = lists.filter((list) => score(list) === best);
  if (!best && useful(query).some((w) => !people.has(w))) return null;
  return top.length === 1 ? top[0]! : top;
}

/**
 * Alumnos de «todo en sí, menos…». `null` si la frase dice algo más («para las niñas», «Kevin pendiente»):
 * calificaría a todo el grupo sin que lo pidiera.
 */
function exceptions(text: string, state: GroupState, instrument: Instrument): GivenMention[] | null {
  const said = normalizeText(text);
  const all = /\btodo en si\b/.exec(said);
  if (!all) return [];
  // Del título sólo valen sus palabras; «a Regina» o «el 2» señalan a alguien aunque el título los incluya.
  const title = new Set(normalizeText(`${instrument.title} ${instrument.project ?? ""}`).match(/[\p{L}\p{N}]+/gu));
  const people = new Set(state.students.flatMap((s) => studentTokens(s).allParts));
  const understood = (part: string) => {
    const words = part.match(/[\p{L}\p{N}]+/gu) ?? [];
    return words.every((w, i) => {
      if (w === "luna" && /^(a|al)$/.test(words[i - 1] ?? "")) return false;
      if (FULL_MARKS_WORDS.has(w)) return true;
      const pointsAt = (people.has(w) || /\d/.test(w)) && /^(a|al|el|la|equipo)$/.test(words[i - 1] ?? "");
      return title.has(w) && !pointsAt;
    });
  };
  const after = all.index + all[0].length;
  const from = /\b(menos|excepto|salvo|exceptuando|quitando|excepcion de)(?=l?\b)/.exec(said.slice(after));
  const between = from ? said.slice(after, after + from.index) : said.slice(after);
  if (/[¿?]/.test(text) || !understood(said.slice(0, all.index)) || !understood(between)) return null;
  if (!from) return [];

  const start = after + from.index + from[0].length;
  const reason = /,?\s+(?:que|porque|pues)\s|;|\.(?=\s|$)/.exec(text.slice(start));
  // «…, Luna» le habla a la asistente sólo si nadie del grupo se llama así.
  const lunaIsStudent = state.students.some((s) => studentTokens(s).givenParts.includes("luna"));
  const courtesy = "[\\s,.¡]+(?:(?:muchas\\s+)?gracias|por favor|porfa(?:vor)?)(?:[\\s,]+luna)?";
  const tail = (reason ? text.slice(start, start + reason.index) : text.slice(start)).replace(
    new RegExp(`(?:${courtesy}${lunaIsStudent ? "" : "|\\s*,\\s*luna"})+[^\\p{L}\\p{N}]*$`, "iu"),
    "",
  );
  if (reason) {
    // El motivo no se interpreta: si podría sumar a alguien más, mejor preguntar de nuevo.
    const why = text.slice(start + reason.index);
    if (Object.keys(maskStudents(why, state.students).marks).length) return null;
    if (/\b(y|e|ni|tampoco|menos|tambien)\b|\d/.test(normalizeText(why))) return null;
  }

  const named = maskStudents(tail, state.students);
  // «menos el equipo 2»: habla de un equipo, no de la alumna 2.
  if (/\bequipos?\s+(de\s+)?(\[|#|\d)/i.test(named.text)) return null;
  const found: GivenMention[] = Object.values(named.marks).map((m) => {
    // Esta tarjeta no deja cambiar de alumna: «Luna» es quien se llama así antes que quien se apellida así.
    const byGivenName = m.candidates.filter((id) =>
      studentTokens(state.students.find((s) => s.id === id)!).givenParts.includes(normalizeText(m.raw)),
    );
    return { raw: m.raw, start: -1, end: -1, candidates: byGivenName.length ? byGivenName : m.candidates };
  });
  const rest = normalizeText(named.text.replace(/\[A\d+\]/g, " "))
    .replace(new RegExp(`${NUMBER_MARK}(?=\\s*\\d)`, "g"), " ")
    .replace(/\b\d{1,2}\b/g, (n) => {
      const candidates = state.students.filter((s) => s.listNumber === Number(n)).map((s) => s.id);
      found.push({ raw: `#${Number(n)}`, start: -1, end: -1, candidates });
      return " ";
    });
  // «menos Regina en el huerto»: el producto puede ir al final.
  const unknown = (rest.match(/[\p{L}\p{N}]+/gu) ?? []).some(
    (w) => !/^(y|e|ni|a|al|l|el|la|los|las|numeros?|en|de|del|hoy)$/.test(w) && !title.has(w),
  );
  const enrolled = (id: string) => enrolledOn(state.students.find((s) => s.id === id)!, state.today);
  return unknown || !found.length || !found.every((m) => m.candidates.some(enrolled)) ? null : found;
}
