/**
 * Lee completa una frase que habla del grupo y de alguien: «Vinieron todos menos Regina, Bruno llegó tarde».
 * Es una gramática cerrada: con una sola palabra o combinación que no conoce devuelve `null` y se pregunta.
 */

/** Vino, faltó, llegó tarde, entregó o no entregó. */
export type Fact = "vino" | "falto" | "tarde" | "entrego" | "debe";
export interface GroupPhrase {
  people: Map<string, Fact>;
  /** Los demás; `null` si no se dijo. */
  rest: Fact | null;
}

/** Lo que se predica; «a_tiempo» es venir, pero lo contrario puede ser tarde o falta. */
type Verb = Fact | "a_tiempo";
type Mark =
  | "sep" | "y" | "person" | "all" | "others" | "nobody" | "nobodyElse" | "verb" | "aux" | "fine" | "not" | "yes" | "ya"
  | "some" | "date" | "also" | "neither" | "nor" | "except" | "only" | "skip";
interface Token { mark: Mark; id?: string; verb?: Verb; sick?: boolean; loose?: boolean }

const CAME = "vino|vinieron|llego|llegaron|asistio|asistieron|entro|entraron|aparecio|aparecieron";
const KIDS = "(?:ninos|alumnos|estudiantes|chicos)";
const DELAY = "(?:(?:muy|bien|algo|un poco|un poquito|poquito|hoy|ayer|ya|como|media hora|una hora|\\d+\\s+min(?:utos?)?)\\s+)*";

/** En orden: gana la primera que coincide. */
const WORDS: [Mark, string, Verb?][] = [
  ["skip", "pero nadie (?:me )?(?:aviso|dijo nada)|(?:y )?nadie (?:me )?(?:aviso|dijo nada)(?=[\\s.!]*$)"],
  ["sep", "[,;.:!¡\\n]+|pero|aunque(?= (?:llego )?(?:un poco )?tarde)|mientras que|en cambio"],
  ["person", "\\[(a\\d+)\\]|#\\s*(\\d{1,2})|(?:el|la|al|numero)\\s+(?:numero\\s+)?(\\d{1,2})(?!\\s+de\\b|:)"],
  ["skip", "(?:en|por) la (?:tarde|manana)|buen[oa]s (?:dias|tardes)|(?:al|por lo|cuando) menos|(?:(?:los ejercicios|las (?:copias|preguntas|actividades|hojas)|la (?:actividad|hoja)) )?(?:el|del|en el|con el|al)?\\s*anexo\\s*(?:numero\\s+)?#?\\d+"],
  ["skip", `de (?:tod[oa]s(?: l[oa]s ${KIDS})?|todo el (?:grupo|salon))|de la gripa|(?:a|de) (?:la )?(?:escuela|clases?)`],
  ["only", "(?:(?:fue|es) )?(?:la|el) unic[oa](?: que)?|nada mas(?: que)?|solo|solamente|nomas|unicamente"],
  ["except", "menos|excepto|salvo|exceptuando|(?:a|con) excepcion del?|quitando|sin contar|mas que|fuera de"],
  ["nobodyElse", "nadie mas(?! que)|ningun[oa]? mas(?! que)"],
  ["nobody", "nadie|ningun[oa]?"],
  ["others", `(?:a\\s+)?(?:tod[oa]s\\s+)?l[oa]s (?:demas|otr[oa]s)(?: ${KIDS})?(?: tod[oa]s)?|(?:todo\\s+)?el resto(?: del (?:grupo|salon))?`],
  ["all", `(?:el|mi) (?:grupo|salon)|la clase|(?:casi )?tod[oa]s(?: (?:los|mis) ${KIDS})?|todit[oa]s|(?:casi )?todo (?:el|mi) (?:grupo|salon)|todo (?:el )?mundo|toda la clase`],
  ["some", `(?:much[oa]s|vari[oa]s|algun[oa]s)(?: ${KIDS})?|(?:la mitad|la mayoria)(?: del (?:grupo|salon))?`],
  ["verb", `(?:${CAME})\\s+${DELAY}(?:tarde|con retardo)|se les? hizo ${DELAY}tarde|(?:tuvo|tuvieron|tiene|tienen|con) retardos?(?: de \\d+ minutos)?|retardos?|tarde|tardecito`, "tarde"],
  ["verb", `(?:(?:${CAME})\\s+)?(?:muy )?(?:a tiempo|temprano|puntual(?:es)?)`, "a_tiempo"],
  ["verb", "falt\\w+ (?:de|por) (?:traer|entregar|hacer)|olvido|olvidaron|perdio|perdieron|debe|deben|les? paso", "debe"],
  ["verb", "(?:falto|faltaron) (?:fue|fueron)|falto|faltaron|falta|faltan|ausentes?|enferm[oa]s?|mal[oa]s|mala|malit[oa]s?", "falto"],
  ["verb", "(?:ha|han|pudo|pudieron|quiso|quisieron)\\s+(?:me\\s+)?(?:venido|llegado|asistido|venir|llegar|asistir)|va a venir|van a venir|se presento|se presentaron", "vino"],
  ["verb", `${CAME}|(?<=\\bno )llegan?|tengo a|presentes?`, "vino"],
  ["verb", "(?:me\\s+)?(?:ha|han|pudo|pudieron|quiso|quisieron)\\s+(?:entregado|traido|hecho|dado|entregar|traer|hacer|dar)|trajo|trajeron|dio|dieron|entrego|entregaron|hizo|hicieron|cumplio|cumplieron|termino|terminaron|acabo|acabaron|contesto|contestaron", "entrego"],
  ["aux", "(?:esta|estan|estuvo|estuvieron)(?: aqui)?|aqui|anda|andan"],
  ["fine", "(?:trabaj(?:o|aron) )?(?:muy )?bien|sin problemas?|participo(?: mucho)?|felicite a"],
  ["neither", "tampoco"],
  ["nor", "ni(?: siquiera)?"],
  ["not", "no"],
  ["also", "tambien|igual|incluid[oa]s?|incluso|hasta"],
  ["yes", "si"],
  ["ya", "ya"],
  ["y", "y|e"],
  ["sep", "que"],
  ["skip", "otra vez|a|al|me|lo|la|se les?|les?|con|del?|todavia|aun|de plano|luna|hola|oye|gracias|por favor|(?:anota|registra|marca)(?: que)?|ponles?"],
  ["date", "hoy|ayer|el (?:lunes|martes|miercoles|jueves|viernes)(?: pasado)?"],
];
const LEXER = new RegExp(WORDS.map(([, rule], i) => `(?<w${i}>${/^\[,/.test(rule) ? `[,;.:!¡\\n]+|(?:${rule.slice(rule.indexOf("|") + 1)})\\b` : rule.startsWith("\\[") ? rule : `(?:${rule})\\b`})`).join("|"), "y");

const COMPLETE = /\b(?:la )?asistencia (?:completa|perfecta)\b|\b(?:el )?(?:grupo|salon) complet[oa]\b|\bcomplet[oa]s\b/g;
const REASON = /\b(?:porque|ya que|por estar|por enfermedad)\b[^,;.\n]*/g;

const SOME = "\\[?(?:a|#|el |la )?\\d+\\]?(?:(?:\\s*,\\s*|\\s+y\\s+)(?:a\\s+)?\\[?(?:a|#|el |la )?\\d+\\]?)*";
const COUNTS = ["uno", "dos", "tres", "cuatro", "cinco"];
const BUT = `(?:menos|excepto|salvo|a excepcion de|quitando)\\s+(?:a\\s+)?${SOME}`;
/** «Todos, menos Regina, vinieron» y «Excepto Regina, todos vinieron», en el orden de siempre. */
const inOrder = (said: string) =>
  said
    // «Faltaron 7, 9 y 11»: sólo números, son de la lista. «Vinieron 20 y 5 faltaron», no.
    .replace(/(?<![\w:.#]|\b(?:anexos?|dia|las) |\btarde, )\d{1,2}(?:(?:\s*,\s*|\s+(?:y|ni)\s+)(?:y\s+)?\d{1,2})+(?![\w:]| de\b| nin| alumn| min)/g, (list, at: number, all: string) =>
      /ron\s+$/.test(all.slice(0, at)) && /^\s+(?:no\s+)?\w+ron\b/.test(all.slice(at + list.length)) ? list : list.replace(/\d+/g, "#$&"))
    // «Faltaron dos, Regina y Bruno»: la cuenta sólo se quita si coincide.
    .replace(new RegExp(`\\b(\\w+ron) (\\w+)\\s*[,:]\\s*(?=(${SOME}))`, "g"), (all, verb: string, count: string, who: string) =>
      (COUNTS.indexOf(count) + 1 || Number(count)) === (who.match(/\d+/g) ?? []).length ? `${verb} ` : all)
    // «Regina y Bruno, los dos faltaron»: igual, sólo si son dos.
    .replace(new RegExp(`^(\\s*(?:hoy\\s+)?${SOME})\\s*,?\\s+(?:l[oa]s (dos|tres|cuatro|cinco)|amb[oa]s)\\s+(?=\\w)`, "g"), (all, who: string, count = "dos") =>
      COUNTS.indexOf(count) + 1 === (who.match(/\d+/g) ?? []).length ? `${who} ` : all)
    // «Retardo: Bruno» es de Bruno, no de quien se nombró antes.
    .replace(/\b(retardos?|tarde|falto|faltaron|faltas?|faltan|ausentes?|presentes?|vino|vinieron|entrego|entregaron|debe|deben)\s*:\s*(?=a\s|el\s|la\s|\[|#)/g, (_, verb: string) => `${verb.replace(/^tarde$/, "con retardo").replace("faltas", "faltaron")} `)
    .replace(/\b(?:faltaron|falto) (tod[oa]s) de (?:traer|entregar|hacer)\b/g, "$1 olvidaron")
    .replace(new RegExp(`\\b(tod[oa]s)\\s*,?\\s*(${BUT})\\s*,?\\s+((?:no\\s+)?\\w+ron)\\b(?!\\s+(?:\\[|#|el |la ))`, "g"), "$1 $3, $2")
    .replace(new RegExp(`\\b(tod[oa]s)\\s*,?\\s*(${BUT})\\s*,?\\s+(?=que\\s+(?:no vino|falto|llego tarde)\\b)`, "g"), "$1 presentes, $2 ")
    .replace(new RegExp(`^(${BUT})\\s*,?\\s+((?:tod[oa]s|vinieron|nadie|no)\\s[^\\[#]*)$`), "$2, $1");

function tokens(said: string): Token[] | null {
  // Un motivo que nombra a alguien o dice otra cosa de la asistencia puede cambiar el sentido.
  for (const [why] of said.matchAll(REASON)) if (/\[|\d|\b(?:tod|nadie|demas|resto|no|si|tarde|retardo|falt|vin|lleg)/.test(why)) return null;
  // «No faltó por enfermedad»: ¿vino, o faltó por otra cosa?
  if (/\bno (?:falt|lleg)\w+/.test(said) && new RegExp(REASON.source).test(said)) return null;
  const text = inOrder(said).replace(REASON, " ").replace(COMPLETE, (m) => (/^complet/.test(m) && /\b(?:tod[oa]s|grupo|salon|clase|demas)\b/.test(said) ? "presentes" : "todos presentes"));
  const found: Token[] = [];
  for (let at = 0; at < text.length; ) {
    if (/[ \t"«»]/.test(text[at]!)) { at += 1; continue; }
    LEXER.lastIndex = at;
    const m = LEXER.exec(text);
    if (!m) return null;
    at = LEXER.lastIndex;
    const i = WORDS.findIndex((_, n) => m.groups![`w${n}`] !== undefined);
    const [mark, , verb] = WORDS[i]!;
    // «Ayer faltó Regina, hoy vinieron todos» habla de dos días. Una fecha sólo abre la frase, salvo «Regina faltó hoy, …».
    if (mark === "date") {
      if (found.some((t) => t.mark === "sep" || t.mark === "y") || (m[0] !== "hoy" && found.length)) return null;
      continue;
    }
    if (mark !== "skip") found.push({ mark, verb, sick: /^(?:enferm|mal)/.test(m[0]), loose: m[0] === "tarde", id: mark === "person" ? /a?\d+/.exec(m[0])![0] : undefined });
  }
  return found;
}

/** Lo dicho, con su negación: de ahí salen «también», «tampoco», «los demás sí»… */
interface Said { verb: Verb; not: boolean }
interface Last extends Said {
  about: "people" | "group" | "nobodyYet";
  ids: string[];
  exception?: boolean;
  /** «Todos bien»: están, pero lo contrario no es que faltaron. */
  vague?: boolean;
}
const BAD = new Set<Verb>(["falto", "tarde", "debe"]);
const OPPOSITE = { vino: "falto", falto: "vino", tarde: "vino", entrego: "debe", debe: "entrego" } as const;
/** «No llegó a tiempo» puede ser tarde o falta. */
const factOf = ({ verb, not }: Said): Fact | null => (verb === "a_tiempo" ? (not ? null : "vino") : not ? OPPOSITE[verb] : verb);

export function readGroupPhrase(said: string): GroupPhrase | null {
  const annexes = new Set([...said.matchAll(/\banexo\s*(?:numero\s+)?#?(\d+)/g)].map((m) => m[1]));
  if (annexes.size > 1 || /\banexos\b/.test(said)) return null;
  const annex = annexes.size === 1;
  const good: Verb = annex ? "entrego" : "vino";
  // «Le falta a Regina» habla de un trabajo.
  if (annex ? /\b(?:a|de) (?:la )?(?:escuela|clases?)\b/.test(said) : /\bles? falt/.test(said)) return null;
  // «Buenos días, hoy vinieron todos menos Regina»: el saludo no separa dos días.
  const list = tokens(said.replace(/^(?:(?:hola|oye|luna|buen[oa]s (?:dias|tardes)|(?:ya )?(?:pase|tome) (?:la )?lista(?: y)?)\b[\s,.:!¡]*)+/, ""));
  if (!list) return null;

  // Una parte por cada pausa; «ni…» y «los demás…» también empiezan otra cuando se dictan sin coma.
  const parts: { by: "y" | "sep"; items: Token[] }[] = [{ by: "sep", items: [] }];
  for (const token of list) {
    const now = parts.at(-1)!;
    if (token.mark === "sep" || token.mark === "y") {
      if (now.items.length) parts.push({ by: token.mark, items: [] });
      else if (token.mark === "sep") now.by = "sep";
      continue;
    }
    const said = now.items.some((t) => t.mark === "person") && now.items.some((t) => /^(?:verb|yes|not)$/.test(t.mark));
    const starts = token.mark === "nor" || (token.mark === "except" && !now.items.some((t) => t.mark === "not" || t.mark === "only")) || (token.mark === "others" && said);
    if (starts && now.items.length) parts.push({ by: "sep", items: [token] });
    else now.items.push(token);
  }

  const people = new Map<string, Fact>();
  /** Lo que todavía puede precisarse: «no faltó, llegó tarde», «menos Regina, que llegó tarde». */
  const loose = new Set<string>();
  const onTime = new Set<string>();
  let rest: Fact | null = null;
  let implied: Fact | null = null;
  let partial = false;
  let last = null as Last | null;
  let waiting = null as { ids: string[]; not: boolean } | null;
  /** El verbo anterior no traía sujeto: «…, llegó tarde, Bruno» no dice de quién es. */
  let alone = false;
  let guessed: "y" | "sep" | null = null;
  let evenOne = 0;

  const merge = (before: Fact | null | undefined, next: Fact, open: boolean): Fact | null => {
    if (!before || before === next) return next;
    if (before === "vino" && (next === "tarde" || (next === "falto" && open))) return next;
    if (before === "tarde" && next === "vino") return before;
    return before === "falto" && next === "tarde" && open ? next : null;
  };
  /** Con «faltó» y «no vino» en la misma frase, «los demás no» puede ser cualquiera de los dos. */
  const used = new Set<Verb>();
  const tell = (ids: string[], what: Said, open = false) => {
    const fact = factOf(what);
    if (!fact) return false;
    used.add(what.verb);
    for (const id of ids) {
      const merged = merge(people.get(id), fact, loose.has(id));
      if (!merged) return false;
      // «Llegó tarde… llegó a tiempo»: una de las dos es de otro día o de otra persona.
      if (what.verb === "a_tiempo") onTime.add(id);
      if (merged === "tarde" && onTime.has(id)) return false;
      people.set(id, merged);
      if (open || (what.not && BAD.has(what.verb))) loose.add(id);
      else loose.delete(id);
    }
    return true;
  };
  const tellRest = (what: Said) => {
    const fact = factOf(what);
    const merged = fact && merge(rest, fact, false);
    if (!merged) return false;
    rest = merged;
    return true;
  };
  /** Quien quedó esperando antes de «los demás»: «Regina y los demás vinieron», «ni Regina ni Bruno, los demás sí». */
  const join = (what: Said, by: string) => {
    if (!waiting) return true;
    if (waiting.not) return !what.not && !BAD.has(what.verb) && what.verb !== "a_tiempo" && tell(waiting.ids, { ...what, not: true });
    return by === "y" && tell(waiting.ids, what);
  };
  const except = (what: Said): Said => (what.verb === "a_tiempo" ? { verb: "tarde", not: false } : what.verb === "tarde" ? { verb: "tarde", not: !what.not } : { ...what, not: !what.not });

  for (const { by, items } of parts) {
    const has = (mark: Mark) => items.some((t) => t.mark === mark);
    const count = (mark: Mark) => items.filter((t) => t.mark === mark).length;
    const place = (mark: Mark) => items.findIndex((t) => t.mark === mark);
    if (!items.length) continue;
    if (items.every((t) => t.mark === "yes" || t.mark === "ya" || t.mark === "fine")) {
      if (last) return null;
      continue;
    }
    // Dos sujetos sin pausa, o dos negaciones: no se sabe a quién toca cada cosa.
    const who = items.filter((t) => t.mark === "person").map((t) => t.id!);
    const crowd = (["all", "others", "nobody", "nobodyElse"] as const).filter(has);
    if (who.length > 1 || crowd.length > 1 || crowd.some((c) => count(c) > 1) || count("not") > 1 || count("except") > 1) return null;

    // «Vinieron muchos» no dice quién faltó; «faltaron muchos», que al menos no vinieron todos.
    const some = has("some");
    if (some && (who.length || crowd.length || has("not") || has("except") || !items.some((t) => t.verb && BAD.has(t.verb)))) return null;
    // «…pero tarde los demás presentes», dictado sin pausa: «tarde» es de la persona anterior.
    const subject = items.findIndex((t) => /^(?:person|others|all|nobody|nobodyElse)$/.test(t.mark));
    const late = items.findIndex((t) => t.verb === "tarde" || t.verb === "a_tiempo");
    if (items[0]!.loose && subject > 0) return null;
    if (late >= 0 && late < subject && items.slice(subject).some((t) => t.verb === "vino")) return null;
    // «No sólo faltó Regina»: faltó ella y alguien más.
    if (has("not") && has("only") && place("not") < place("only")) return null;

    // «menos Regina», «sólo Regina», «no vino más que Regina»
    if (has("except")) {
      const at = place("except");
      const before = items.slice(0, at);
      if (items.length !== at + 2 || items[at + 1]!.mark !== "person") return null;
      let what: Said | null = null;
      if (before.length) {
        const verbs = before.filter((t) => t.mark === "verb");
        if (before.length === 2 && before[0]!.mark === "not" && verbs.length === 1) what = { verb: verbs[0]!.verb!, not: true };
        else if (before.length === 3 && before[0]!.mark === "not" && verbs.length === 1 && has("nobody")) what = { verb: verbs[0]!.verb!, not: true };
        else return null;
        if (annex && what.verb === "falto") what.verb = "debe";
        if (last || waiting || !tellRest(what)) return null;
      } else {
        if (!last || last.exception || last.vague || partial || waiting || rest === null || rest !== factOf(last)) return null;
        what = last;
      }
      const other = except(what);
      if (!tell(who, other, true)) return null;
      last = { ...other, about: "people", ids: who, exception: true };
      guessed = null;
      continue;
    }

    const verbs = [...new Set(items.filter((t) => t.mark === "verb").map((t) => t.verb!))];
    let verb: Verb | null = null;
    if (verbs.length === 1) verb = verbs[0]!;
    else if (verbs.length === 2 && verbs.includes("vino") && (verbs.includes("tarde") || verbs.includes("a_tiempo"))) verb = verbs.find((v) => v !== "vino")!;
    else if (verbs.length) return null;
    else if (has("aux")) verb = "vino";
    else if (has("fine")) verb = good;
    if (has("fine") && (has("not") || has("neither") || has("nor") || has("nobody") || (verb !== good && verb !== "vino"))) return null;
    if (annex && verb === "falto") verb = "debe";
    if (verb && annex !== (verb === "entrego" || verb === "debe")) return null;

    const no = has("not") || has("neither") || has("nor") || has("nobody") || has("nobodyElse");
    if ((has("not") && (has("neither") || has("nor"))) || (has("yes") && no)) return null;
    const firstVerb = items.findIndex((t) => t.mark === "verb" || t.mark === "aux");

    if (verb) {
      const what: Said = { verb, not: no };
      if (has("not") && place("not") > firstVerb) return null;
      if (has("yes") && place("yes") > firstVerb) return null;
      if (guessed && who.length && !has("also") && !has("neither") && !has("nor") && place("person") < firstVerb && !(guessed === "y" && by !== "y")) return null;
      const vague = has("fine");
      if (crowd.length || some) {
        // «Faltó Regina, Bruno y los demás sí vinieron»: Bruno puede ir con unos o con otros.
        if (guessed && by === "y") return null;
        if (who.length || has("only") || has("nor")) return null;
        if (!join(what, by)) return null;
        if (has("all") && has("not")) {
          // «No vinieron todos» sólo dice que alguien faltó; «todos no vinieron» no se sabe.
          if (place("all") < place("not") || BAD.has(verb)) return null;
          partial = true;
        } else if (!tellRest(what)) return null;
        last = { ...what, about: "group", ids: [], vague };
      } else if (who.length) {
        const ids = [...(waiting?.ids ?? []), ...who];
        if (waiting && waiting.not && !has("nor")) return null;
        if (!tell(ids, what)) return null;
        // «Vinieron todos, Regina anda malita»: pudo venir así. «Regina está enferma, los demás vinieron», no.
        if (items.some((t) => t.sick) && (!list.some((t) => t.mark === "others") || list.some((t) => t.mark === "all"))) return null;
        if (has("nor") && !waiting) evenOne += 1;
        if (has("only")) implied = factOf(except(what));
        last = { ...what, about: "people", ids, vague };
      } else if (waiting) {
        if (waiting.not && !no) return null;
        if (!tell(waiting.ids, what)) return null;
        last = { ...what, about: "people", ids: waiting.ids };
      } else if (!last) {
        last = { ...what, about: "nobodyYet", ids: [] };
      } else if (guessed) {
        // «Regina: a tiempo, Bruno: tarde»: el verbo es sólo de Bruno.
        return null;
      } else if (last.about === "people") {
        if (!tell(last.ids, what)) return null;
        last = { ...what, about: "people", ids: last.ids };
      } else if (last.about === "group" && !partial) {
        if (!tellRest(what)) return null;
        last = { ...what, about: "group", ids: [] };
      } else return null;
      waiting = null;
      guessed = null;
      alone = !who.length && !crowd.length && !some && last?.about !== "nobodyYet";
      continue;
    }

    // Sin verbo: vale lo que se acaba de decir.
    const group = crowd.length > 0;
    if (!group && !who.length) return null;
    const ids: string[] = [...(waiting?.ids ?? []), ...who];
    const give = (what: Said) => {
      if (group ? !tellRest(what) || !join(what, by) : (waiting?.not && !what.not) || !tell(ids, what)) return false;
      last = { ...what, about: group ? "group" : "people", ids: group ? [] : ids };
      waiting = null;
      guessed = null;
      return true;
    };
    const signs = (["not", "neither", "nor", "yes", "ya", "also", "only"] as const).filter(has)
      .filter((s) => (s !== "ya" || !has("yes")) && (s !== "only" || !has("not")));
    if (signs.length > 1 || (group && has("nobody"))) return null;
    const sign: string | null = has("nobodyElse") ? (signs.length ? null : "nobodyElse") : (signs[0] ?? "bare");
    if (!sign) return null;
    if (guessed && who.length && !["also", "neither", "nor", "bare"].includes(sign) && !(guessed === "y" && by !== "y")) return null;
    // «Vinieron todos, Bruno llegó tarde, Regina no»: ¿no vino o no llegó tarde?
    if (guessed && group && by === "y") return null;
    const unclear: boolean = !!last && last.about === "people" && BAD.has(last.verb) && rest !== null && rest !== factOf(last);

    if (sign === "bare") {
      if (alone || waiting?.not) return null;
      if (group) {
        if (by !== "y" || last?.about !== "people" || last.exception || !give(last)) return null;
      } else if (!last || last.about === "group" || waiting) {
        waiting = { ids, not: false };
      } else {
        const { verb: v, not, about, ids: earlier, exception }: Last = last;
        if (!tell(who, { verb: v, not }, exception)) return null;
        last = { verb: v, not, about: "people", ids: about === "people" ? [...earlier, ...who] : who, exception };
        guessed = by;
      }
      continue;
    }
    if (sign === "nor" && !last) {
      waiting = { ids, not: true };
      evenOne += 1;
      continue;
    }
    if (!last) {
      // «Regina no, los demás sí vinieron»
      if (sign === "only" || sign === "also" || sign === "nor" || sign === "nobodyElse") return null;
      if (!give({ verb: good, not: sign === "not" || sign === "neither" })) return null;
      continue;
    }
    const { verb: v, not, about }: Last = last;
    if (last.vague) return null;
    if (sign === "only") {
      if (about !== "group" || !give(except({ verb: v, not }))) return null;
    } else if (sign === "nobodyElse") {
      if (about !== "people" || not || !give(except({ verb: v, not }))) return null;
    } else if ((unclear && sign !== "also") || (sign === "also" && last.exception && by !== "y")) {
      return null;
    } else if (group && (sign === "not" || not) && BAD.has(v) && used.size > 1) {
      return null;
    } else if (sign === "also") {
      // «Nadie faltó, Regina también»: ¿también vino o también faltó?
      if ((not && BAD.has(v)) || !give({ verb: v, not })) return null;
    } else if (sign === "neither" || sign === "nor") {
      if (sign === "nor" && about === "nobodyYet") evenOne += 1;
      // «Faltó Regina, Bruno tampoco» se dice igual.
      if ((!not && v !== "falto" && v !== "debe") || !give({ verb: v, not })) return null;
    } else if (sign === "not") {
      // «Regina llegó tarde, Bruno no»: ¿llegó a tiempo o no vino?
      if (v === "a_tiempo" || (v === "tarde" && !group) || (BAD.has(v) && not) || !give({ verb: v, not: true })) return null;
    } else {
      // «Faltó Regina, los demás sí» es que vinieron; «no faltó Regina, los demás sí», que faltaron.
      if (sign === "ya" && BAD.has(v) && not) return null;
      if (!give(BAD.has(v) ? (not ? { verb: v, not: false } : { verb: good, not: false }) : { verb: v, not: false })) return null;
    }
  }
  // «No vino ni Regina»: ni siquiera ella, así que tampoco los demás.
  if (waiting || !people.size || (evenOne === 1 && rest === null)) return null;
  return { people, rest: rest ?? (partial ? null : implied) };
}
