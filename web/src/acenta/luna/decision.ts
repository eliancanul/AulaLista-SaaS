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
    let next = i;
    while (adjacent(next) && PARTICLES.has(words[next + 1]!.key)) next += 1;
    const followedByName = adjacent(next) && known.has(words[next + 1]!.key);
    if (MONTHS.has(word.key) && !followedByName && DATE_BEFORE.test(before)) return false;
    // «Luna, …» le habla a la asistente, salvo que haya una alumna Luna.
    const greeting = /\b(hola|oye|ok|gracias|por favor|buen[oa]s?\s+(d[ií]as?|tardes|noches))[\s,]+$/i.test(before);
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

const nameKey = (word: string) => normalizeText(word).replace(/['’´`]/g, "");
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
const GAVE = "(?:trajo|trajeron|entrego|entregaron|hizo|hicieron|cumplio|cumplieron|termino|terminaron)";
const LATE = "\\s+(?:(?!pero\\b|y\\b)[^\\s,;.]+\\s+){0,4}tarde";
const DONE: Record<Claim, string> = {
  falta: `(?:falto|faltaron|falta|faltan|no\\s+${BRIEF}${CAME}(?!${LATE}))`,
  retardo: `(?:llego|llegaron|entro|entraron)${LATE}|se\\s+les?\\s+hizo\\s+tarde|(?:tuvo|tiene|con)?\\s*retardo`,
  si: `(?:${CAME}(?!${LATE})|${GAVE}|si(?=\\s*(?:[,;.:]|y\\b|$))|no\\s+(?:falto|faltaron|(?:se\\s+les?\\s+)?olvid(?:o|aron)|(?:llego|llegaron)${LATE}))`,
  no_entregaron: `(?:no\\s+${BRIEF}${GAVE}|olvido|olvidaron|debe|deben|se\\s+les?\\s+(?:olvido|paso))`,
};

/** El grupo entero o una parte de él, sin nombres. */
const GROUP =
  /\b(tod(o|a|os|as|itos|itas)|nadie|ningun[oa]?|demas|resto|mundo|much[oa]s|nin[oa]s|mas que|(grupo|salon|clase|asistencia) (enter[oa]|complet[oa]))\b/;

/** A quién le pasó lo que se acaba de decir: en «faltó A, B sí vino» sólo a A. */
const OBJECT = PEOPLE.replace(/\)\*$/, `(?!\\s+(?:si|no|tambien|tampoco|se|con|tuvo|tiene|debe|olvid\\w+|falt\\w+|entro|${CAME.slice(3, -1)}|${GAVE.slice(3, -1)})\\b))*`);

/** «También Regina», «Regina tampoco»: a alguien más le pasó lo mismo; del grupo o de otra persona. */
const SAME_AS_GROUP = new RegExp(
  `\\b(?:tambien|incluid[oa]s?|incluso|hasta|ni(?:\\s+siquiera)?|tampoco)\\s+(?:a\\s+)?(${PEOPLE})|(${SUBJECT})\\s+(?:tambien|tampoco|incluid[oa]s?)\\b`,
  "g",
);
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

/** Del grupo entero: «si» vinieron o cumplieron, «no», o `null` si no se sabe. */
function saysOfGroup(said: string): "si" | "no" | null {
  // «No faltó nadie» es que vinieron todos.
  const plain = said
    .replace(/\bno falt(o|aron) (nadie|ningun[oa]?|tod\w+)\b|\b(nadie|ningun[oa]) falto\b/g, (m) => (/tod/.test(m) ? "todos quizas" : "todos vinieron"))
    .replace(/\b(?:nadie|ningun[oa]) llego tarde\b|\bno llego (?:nadie )?tarde(?: nadie)?\b/g, "todos vinieron")
    .replace(/\bno falt(?:o|aron) mas que\b/g, "todos vinieron menos")
    .replace(/\bnadie mas\b(?! que)/g, " ");
  const denies = (part: string) =>
    /\b(no|nadie|ningun[oa]?|tampoco|sin|falt\w*|olvid\w*|deb\w+|tarde|retardo|ausent\w*|enferm\w*|mal[oa]s|gripa|quizas)\b/.test(part);
  const affirms = (part: string) => new RegExp(`\\b(?:estan|estuvieron|tengo a|${CAME}|${GAVE}|presentes?|si|complet[oa]s?)\\b`).test(part);
  const clause = plain
    .split(new RegExp(`\\b(?:${EXCEPT}|pero|aunque|solo|solamente|nomas|unicamente|y)\\b|[,;.:\\n]`))
    .find((part) => GROUP.test(part) && (denies(part) || affirms(part)));
  // «Todos, menos X, faltaron»: el verbo quedó lejos, así que manda la frase entera.
  const about = clause ?? plain;
  return denies(about) ? "no" : affirms(about) ? "si" : null;
}

/** «Regina no vino, los demás tampoco», «faltó Regina y todos los demás». */
function restDenied(said: string): boolean {
  if (new RegExp(`${PERSON}\\s+y\\s+(?:tod[oa]s(?:\\s+l[oa]s\\s+demas)?|l[oa]s\\s+demas|el\\s+resto)\\s*(?:[,;.]|$)`).test(said)) return true;
  // «Regina faltó, los demás no»: los demás no faltaron. Tras «no vino» sería lo contrario.
  const othersFine = /(?<!\bno )(?<!\bno se les? )\b(?:falto|faltaron|debe|deben|olvido|olvidaron|llego tarde|llegaron tarde)\b/.test(said) && !/\bno (?:vin|asist|llego (?!tarde)|traj|entreg|hizo|hic|cumpl)/.test(said);
  // «Nadie vino, ni Regina»: anotar sólo su falta dejaría a los demás como presentes.
  if (new RegExp(`\\b(?:nadie|ningun[oa])\\s+(?:mas\\s+)?(?:${CAME}(?!${LATE})|${GAVE})\\b|\\bno\\s+(?:${CAME}|${GAVE})(?:\\s+el anexo \\d+)?\\s+(?:nadie|ningun[oa])\\b`).test(said)) return true;
  return said
    .split(/\b(?:pero|aunque|y)\b|[,;.:\n]/)
    .filter((part) => !(othersFine && /^\s*(?:(?:tod[oa]s )?l[oa]s demas|el resto) no\s*$/.test(part.replace(/^\s*a\s+/, ""))))
    .map((part) => part.replace(/\bno (?:falt\w+|(?:llego|llegaron) tarde|(?:se les? )?olvid\w+)/g, ""))
    .some(
      (part) =>
        /\b(tod[oa]s|demas|resto)\b/.test(part) &&
        /\b(no|tampoco|falt\w*|olvid\w*|tarde|retardo)\b/.test(part) &&
        // «No vinieron todos» sólo dice que alguien faltó.
        !/\bno tod[oa]s\b/.test(part) &&
        !/\bno (?:\w+ )?(?:\w+(?:aron|ieron) )(?:el anexo \d+ )?tod/.test(part) &&
        !new RegExp(PERSON).test(part.replace(/anexo\s*#?\d+/g, "")),
    );
}

/**
 * Si el mensaje habla del grupo y de alguien, lo que se guarda de esa persona tiene que estar dicho:
 * de ella, o por contraste con un grupo del que se dijo claramente lo contrario. Lo demás se pregunta.
 */
function isStated(masked: string, claim: Claim, refs: string[]): boolean {
  const said = spellOutSame(
    normalizeText(masked).replace(/\btodo\s+en\s+si\b|\b(?:al|por lo|cuando) menos\b|\bmas o menos\b/g, " "),
  );
  // En un anexo, «sólo faltó Regina» es que no lo entregó.
  const direct = (["falta", "retardo", "si", "no_entregaron"] as const).filter((c) => !(claim === "no_entregaron" && c === "falta"));
  // De alguien se dijo otra cosa: la decisión lo leyó al revés.
  // «Regina no faltó, llegó tarde»: vino, y es un retardo.
  const opposed = refs.some(
    (ref) =>
      !saysOf(said, claim, [ref]) &&
      direct.some((other) => !(claim === "retardo" && other === "si" && lateIsLoose(said, [ref])) && saysOf(said, other, [ref])),
  );
  if (opposed || /\bno es (?:cierto|verdad)\b/.test(said)) return false;
  if (claim === "si" && lateIsLoose(said, refs)) return false;
  // «Regina no faltó, Bruno sí»: ese «sí» es que Bruno faltó.
  const yes = (ref: string) => new RegExp(`\\bno (?:falto|faltaron|llego tarde)[^,;.]*[,;.]?\\s*(?:y |pero )?(?:\\[|#)?${idOf(ref)}\\]?\\s+si\\s*(?:[,;.:]|$)`).test(said);
  if (claim === "si" && refs.some(yes)) return false;
  // «Faltaron Regina y Bruno, Mateo no».
  const someoneDid = new RegExp(`(?<!\\bno )\\b(?:falto|faltaron|llego${LATE}|llegaron${LATE})\\b`).test(said);
  if ((claim === "falta" || claim === "retardo") && someoneDid && refs.some((ref) => saidNo(said, ref)) && saysOfGroup(said) !== "si") return false;
  if (!GROUP.test(said)) return true;
  // Guardar que alguien faltó deja al resto como presente: si al resto le pasó lo mismo, se pregunta.
  if (claim !== "si" && restDenied(said)) return false;
  if (saysOf(said, claim, refs)) return true;
  // «Vinieron todos, Regina también pero tarde»: si sólo se nombra a una persona, ese «tarde» es suyo.
  const named = new Set(idsIn(said.replace(/\banexo\s*#?\d+|\b\d+ (?:minuto|hora)s?/g, "")));
  if (claim === "retardo" && named.size === 1 && lateIsLoose(said, refs)) return true;
  // El contraste sólo vale para quien no tiene nada dicho directamente.
  if (refs.some((ref) => saysOf(said, claim, [ref]))) return false;
  const same = new Set([...said.matchAll(SAME_AS_GROUP)].flatMap((m) => idsIn(m[1] ?? m[2]!)));
  if (refs.some((ref) => same.has(idOf(ref)))) {
    // Sólo «vinieron todos, Regina también», sin que nadie haya faltado: si no, puede ser «también faltó».
    const plain = said.replace(NOBODY_OUT, " todos vinieron ");
    const anyoneOut = new RegExp(`\\b(?:no|falt\\w*|olvid\\w*|deb\\w+|tarde|retardo|enferm\\w*|${EXCEPT}|pero|solo|nomas)\\b`).test(plain);
    const negative = /\b(?:ni|tampoco)\b/.test(said) && !NOBODY_OUT.test(said);
    if (claim === "si") return !anyoneOut && !negative && saysOfGroup(said) === "si" && refs.every((ref) => same.has(idOf(ref)));
    // «No llegaron ni Regina ni Bruno, los demás sí»: es contraste con el grupo.
    if (!negative || /\b(?:tambien|incluid[oa]s?|incluso|hasta)\b/.test(said)) return false;
  }
  if (NOBODY_OUT.test(said)) {
    // «Nadie llegó tarde, felicité a Regina» no la exceptúa; «sólo Regina», sí.
    const but = new RegExp(`\\b(?:${EXCEPT}|solo|solamente|nomas|unicamente)\\s+(?:a\\s+)?(${PEOPLE})(?=\\s*(?:[,;.:]|y\\b|que\\b|porque\\b|falto|llego|$))`, "g");
    const excepted = new Set([...said.matchAll(but)].flatMap((m) => idsIn(m[1]!)));
    if (!refs.some((ref) => excepted.has(idOf(ref)))) return claim === "si" && !/\b(?:enferm|mal[oa]|malit|ausent|no)/.test(said.replace(NOBODY_OUT, ""));
  }
  if (claim === "falta" && /\b(tarde|retardo)\b/.test(said) && !/\bfalt|\bno (vin|asist)/.test(said)) return false;
  if (claim === "retardo" && !/\b(tarde|retardo|tiempo|puntual\w*|temprano)\b/.test(said)) return false;
  return saysOfGroup(said) === (claim === "si" ? "no" : "si");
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
  no_entregaron: "Dime sólo quién no lo entregó, por ejemplo «el anexo 1 no lo trajo #5».",
};
const unclear = (text: string, claim: Claim): LunaExecutionResult => ({
  turn: buildNoticeTurn(text, "No me quedó claro quién sí y quién no, así que no guardé nada.", SAY_IT[claim], SHOW_LIST, "bitacora"),
});

/** Sin IA o sin conexión: las reglas de texto, y «todo en sí» con las mismas garantías que con IA. */
export function runLocalCommand(
  text: string,
  repo: GroupRepository,
  printer: PrinterPrefs,
  { offline = false }: { offline?: boolean } = {},
): LunaExecutionResult {
  const masked = maskStudents(text, repo.snapshot().students);
  const said = normalizeText(masked.text);
  // Los números de lista («#5») no llevan marca, pero se cuidan igual que los nombres.
  const refs = [
    ...Object.keys(masked.marks),
    ...[...said.matchAll(/(?<!anexo\s*)#(\d{1,2})\b|\b(?:el|la|al|numero)\s+(\d{1,2})\b(?!\s+de\b|:)/g)].map((m) => `#${m[1] ?? m[2]}`),
  ];
  const claims = (["falta", "retardo"] as const).some((claim) => refs.length > 0 && saysOf(said, claim, refs));
  if (ALL_YES.test(said) && (!claims || ABOUT_WORK.test(said))) {
    const result = runDecision(fullMarks(text), text, masked, repo, printer, offline);
    if (result) return result;
  }
  // El mismo orden en que las reglas de texto leen la frase.
  const claim: Claim | null = /\bsi (vin|asist)/.test(said)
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
  // «Todos hicieron el anexo 1, sólo faltó Regina»: sin IA se leería como inasistencia.
  const mixed = claim === "falta" && /\banexo\s*\d|\btarde\b|\bretardo\b/.test(said) && GROUP.test(said);
  // «El anexo 1 sólo lo hizo Regina»: las reglas anotarían que no lo entregó.
  // «Faltó Bruno, Regina no»: anotarían a los dos.
  const spared = (ref: string) => claim !== "no_entregaron" && saidNo(spellOutSame(said), ref);
  const contrary =
    claim &&
    refs.some((ref) => spared(ref) || (!saysOf(said, claim, [ref]) && saysOf(said, claim === "si" ? "falta" : "si", [ref])));
  // «Regina sí vino, los demás no»: corregirían sólo a Regina y callarían lo del resto.
  const restOut = claim === "si" && GROUP.test(said) && (restDenied(said) || saysOfGroup(said) === "no");
  if (claim && refs.length && (mixed || contrary || restOut || !isStated(masked.text, claim, refs))) return unclear(text, claim);
  return runLunaCommand(text, repo, printer, { offline });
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
    if (!isStated(masked.text, claim, decision.alumnos)) return unclear(text, claim);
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

const MONTH = [...MONTHS].join("|");
const WEEKDAY = "lunes|martes|miercoles|jueves|viernes|sabado|domingo";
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
