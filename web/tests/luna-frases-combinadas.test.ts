import { readGroupPhrase } from "../src/acenta/luna/groupPhrase";
/**
 * Frases armadas con piezas de las que se conoce la respuesta: lo que pasó con Regina, con Bruno y con los
 * demás. Con cualquier decisión, y sin IA, nunca se guarda algo falso; la decisión correcta de quien se
 * habló directamente se guarda.
 */
import { describe, expect, it } from "vitest";
import { attendanceStatusOf, type AttendanceStatus } from "../src/acenta/grupo";
import { MemoryGroupRepository, TODAY, buildGroupState } from "../src/acenta/grupo/demo";
import { DEFAULT_PRINTER_PREFS, maskStudents, runDecision, runLocalCommand, type GroupDecision } from "../src/acenta/luna";

type State = "falta" | "retardo" | "presente";
interface Phrase { text: string; regina: State; bruno?: State; rest: State }

const ONE: Record<State, string[]> = {
  falta: ["X no vino", "faltó X"],
  retardo: ["X llegó tarde", "a X se le hizo tarde"],
  presente: ["X sí vino", "X no faltó"],
};
const REST: Record<State, string[]> = {
  presente: ["los demás sí vinieron", "todos los demás presentes"],
  falta: ["los demás no vinieron", "nadie más vino"],
  retardo: ["los demás llegaron tarde"],
};
const GROUP: Record<State, string[]> = {
  presente: ["Vinieron todos", "Nadie faltó"],
  falta: ["Nadie vino", "Faltaron todos"],
  retardo: ["Todos llegaron tarde"],
};
const STATES = ["falta", "retardo", "presente"] as const;
const phrases: Phrase[] = [];
for (const regina of STATES) {
  for (const said of ONE[regina].map((one) => one.replace("X", "Regina"))) {
    for (const rest of STATES) {
      for (const others of REST[rest]) {
        phrases.push({ text: `${said}, ${others}`, regina, rest });
        for (const too of regina === "falta" ? [", Bruno tampoco", ", tampoco Bruno", " ni Bruno"] : [", Bruno también", " y también Bruno"]) {
          phrases.push({ text: `${said}${too}, ${others}`, regina, bruno: regina, rest });
        }
      }
      for (const group of GROUP[rest]) phrases.push({ text: `${group}, ${said}`, regina, rest });
    }
    for (const bruno of STATES) phrases.push({ text: `${said}, ${ONE[bruno][0]!.replace("X", "Bruno")}, los demás sí vinieron`, regina, bruno, rest: "presente" });
  }
}
for (const rest of STATES) {
  const other: State = rest === "presente" ? "falta" : "presente";
  for (const group of GROUP[rest]) {
    phrases.push({ text: `${group} menos Regina`, regina: other, rest }, { text: `${group} excepto Regina y Bruno`, regina: other, bruno: other, rest });
    for (const same of rest === "presente" ? ["Regina y Bruno también", "incluidos Regina y Bruno"] : ["Regina y Bruno tampoco", "ni Regina ni Bruno"]) {
      phrases.push({ text: `${group}, ${same}`, regina: rest, bruno: rest, rest });
    }
  }
}

// Estructuras que las piezas no arman.
for (const others of ["los demás sí vinieron", "todos los demás sí"]) {
  for (const said of ["No llegaron ni Regina ni Bruno", "No vino ni Regina ni Bruno", "Ni Regina ni Bruno pudieron venir"]) {
    phrases.push({ text: `${said}, ${others}`, regina: "falta", bruno: "falta", rest: "presente" });
  }
  for (const said of ["Regina tampoco pudo venir", "Regina tampoco ha llegado"]) phrases.push({ text: `${said}, ${others}`, regina: "falta", rest: "presente" });
}
for (const late of ["Regina sí vino pero tarde", "Regina llegó como 20 minutos tarde", "Regina no faltó, llegó tarde", "No faltó Regina, sólo llegó tarde"]) {
  phrases.push({ text: `${late}, los demás a tiempo`, regina: "retardo", rest: "presente" });
}
phrases.push(
  ...["Vinieron todos menos Regina, Bruno tampoco", "Vinieron todos menos Regina y también Bruno", "Vinieron todos. Regina no. Bruno tampoco.", "Todos vinieron pero Regina no, ni Bruno"]
    .map((text): Phrase => ({ text, regina: "falta", bruno: "falta", rest: "presente" })),
  { text: "Vinieron todos, Regina también pero tarde", regina: "retardo", rest: "presente" },
  { text: "Faltó Regina y Bruno sí vino, los demás también vinieron", regina: "falta", bruno: "presente", rest: "presente" },
  { text: "Faltó Bruno, no Regina", regina: "presente", bruno: "falta", rest: "presente" },
  { text: "No es cierto que faltó Regina, vinieron todos", regina: "presente", rest: "presente" },
);


// Grupo sin verbo («los demás ya») y negaciones con cualquier verbo, conocido o no.
for (const others of ["los demás ya", "el resto ya", "los demás bien", "los demás a tiempo", "los demás aquí"]) {
  for (const said of ["no ha venido", "no pudo venir", "no se presentó", "no está", "no apareció por aquí", "no"]) {
    phrases.push({ text: `Regina ${said}, ${others}`, regina: "falta", rest: "presente" });
  }
  for (const said of ["no llegó tarde, faltó", "no llegó tarde, no vino", "no llegó tarde, de plano faltó"]) {
    phrases.push({ text: `Regina ${said}, ${others}`, regina: "falta", rest: "presente" });
  }
}
// Un «tarde» que no es de la llegada, o que es de otra persona.
for (const group of ["Vinieron todos", "Todos a tiempo", "Nadie faltó", "Nadie llegó tarde", "Asistencia completa"]) {
  for (const said of ["Regina salió tarde", "Regina se fue tarde", "Regina entregó tarde la tarea", "Regina terminó tarde el dibujo", "la mamá de Regina llegó tarde", "a Regina le faltó el uniforme", "Regina no tuvo retardo", "ni Regina faltó"]) {
    phrases.push({ text: `${group}, ${said}`, regina: "presente", rest: "presente" });
  }
}
phrases.push(
  ...["los demás sí", "los demás a tiempo"].map((others): Phrase => ({ text: `Regina no vino, Bruno sí pero tarde, ${others}`, regina: "falta", bruno: "retardo", rest: "presente" })),
  { text: "Nadie llegó tarde, sólo Bruno, Regina no", regina: "presente", bruno: "retardo", rest: "presente" },
  { text: "Todos menos Regina vinieron, Bruno también", regina: "falta", bruno: "presente", rest: "presente" },
  { text: "Regina no vino, Bruno y los demás sí", regina: "falta", bruno: "presente", rest: "presente" },
  ...["Regina faltó, los demás también", "No vino Regina ni los demás", "Regina no vino, los otros tampoco", "Regina no vino, sus compañeros tampoco", "No vino ni Regina", "Ni Regina vino", "Faltó la mitad del grupo, Regina también"]
    .map((text): Phrase => ({ text, regina: "falta", rest: "falta" })),
  ...["Ni siquiera Regina faltó", "Creí que Regina faltó pero sí vino"].map((text): Phrase => ({ text, regina: "presente", rest: "presente" })),
);
// Estilo de nota, y «ni… ni…» sin verbo.
for (const [said, regina, bruno] of [
  ["Vinieron todos menos Regina. Retardo: Bruno", "falta", "retardo"],
  ["Todos vinieron menos Regina. Llegó tarde: Bruno", "falta", "retardo"],
  ["Vinieron todos, hasta Regina. Retardo: Bruno", "presente", "retardo"],
  ["Regina sí vino. Retardo: Bruno. Los demás presentes", "presente", "retardo"],
  ["Regina ya llegó, tarde: Bruno, los demás sí", "presente", "retardo"],
  ["Nadie llegó tarde, Regina tampoco. Faltó: Bruno", "presente", "falta"],
  ["Faltas: Regina y Bruno. Los demás asistieron", "falta", "falta"],
  ["Faltaron dos, Regina y Bruno, los demás sí", "falta", "falta"],
  ["Ni Regina ni Bruno, los demás sí", "falta", "falta"],
  ["Ni Regina ni Bruno, todos los demás vinieron", "falta", "falta"],
] as [string, State, State][]) phrases.push({ text: said, regina, bruno, rest: "presente" });
phrases.push(
  ...["Ni Regina, los demás sí", "Regina está enferma, los demás sí vinieron", "Faltas: Regina. Los demás asistieron", "Hoy completos menos Regina", "Vino el grupo menos Regina"].map((text): Phrase => ({ text, regina: "falta", rest: "presente" })),
  { text: "Vino la clase, Regina también", regina: "presente", rest: "presente" },
);

/** Con palabras que no se conocen, preguntar también con la decisión correcta es lo esperado. */
const UNKNOWN = /apareció por|de plano|Regina ya|, los demás aquí|avis/;

const STATUS: Record<State, AttendanceStatus> = { falta: "absent", retardo: "late", presente: "present" };
const base = buildGroupState();
const idOf = (name: string) => base.students.find((s) => s.name.includes(name))!.id;
const someoneElse = base.students.find((s) => !/Regina|Bruno/.test(s.name))!.id;

describe("ninguna frase armada se guarda al revés", () => {
  it.each(phrases)("«$text»", ({ text, regina, bruno, rest }) => {
    const masked = maskStudents(text, base.students);
    const people = [["Regina", regina], ...(bruno ? [["Bruno", bruno]] : [])] as [string, State][];
    people.sort(([a], [b]) => text.indexOf(a) - text.indexOf(b));
    const both = people.map((_, i) => `A${i + 1}`);
    const sets = both.length > 1 ? [["A1"], ["A2"], both] : [both];
    const decisions = STATES.flatMap((estado) => sets.map((alumnos): GroupDecision => ({
      kind: "asistencia", estado, todos: false, fecha: TODAY, alumnos, no_encontrados: [],
    })));
    for (const decision of [null, ...decisions]) {
      const repo = new MemoryGroupRepository(structuredClone(base));
      const before = JSON.stringify(repo.snapshot().attendance);
      if (decision) runDecision(decision, text, masked, repo, DEFAULT_PRINTER_PREFS);
      else runLocalCommand(text, repo, DEFAULT_PRINTER_PREFS);
      const { attendance } = repo.snapshot();
      if (JSON.stringify(attendance) === before) continue;
      const estado = decision?.kind === "asistencia" ? decision.estado : null;
      people.forEach(([name, truth], i) => {
        if (decision && "alumnos" in decision && !decision.alumnos.includes(both[i]!)) return;
        expect(attendanceStatusOf(attendance, idOf(name), TODAY), `${name} con ${estado ?? "sin IA"}`).toBe(STATUS[truth]);
      });
      // Una falta o un retardo deja al resto como presente.
      if (rest !== "presente" && estado !== "presente") expect(attendanceStatusOf(attendance, someoneElse, TODAY)).not.toBe("present");
    }
  });

  it.each(phrases.filter((p) => p.rest === "presente" && !UNKNOWN.test(p.text) && !p.bruno && p.regina !== "presente"))("«$text» sí se guarda con la decisión correcta", ({ text, regina }) => {
    const repo = new MemoryGroupRepository(structuredClone(base));
    runDecision({ kind: "asistencia", estado: regina, todos: false, fecha: TODAY, alumnos: ["A1"], no_encontrados: [] }, text, maskStudents(text, base.students), repo, DEFAULT_PRINTER_PREFS);
    expect(attendanceStatusOf(repo.snapshot().attendance, idOf("Regina"), TODAY)).toBe(STATUS[regina]);
  });
});

/** No se sabe quién sí y quién no, o el dato es de otro día: con cualquier decisión, y sin IA, se pregunta. */
describe("se pregunta siempre", () => {
  it.each([
    "Regina siempre llega tarde pero hoy todos a tiempo",
    "Vinieron todos a tiempo, hasta Regina que siempre llega tarde",
    "Regina llegó tarde, Regina llegó a tiempo, los demás sí",
    "Ayer faltó Regina, hoy vinieron todos",
    "Regina faltó el lunes, hoy vinieron todos",
    "Ayer llegó tarde Regina, hoy todos a tiempo",
    "No faltó Regina, fue Bruno, los demás vinieron",
    "No fue Regina la que faltó, fue Bruno, los demás sí vinieron",
    "No sólo faltó Regina, Bruno también faltó, los demás sí vinieron",
    "Regina: a tiempo, Bruno: tarde, los demás a tiempo",
    "Regina vino, Bruno, tarde, los demás bien",
    "Vinieron todos menos Regina y Bruno, que llegó tarde",
    "Hoy todos bien menos Regina",
    "Todos están bien, Regina no",
    "Regina llegó tarde, Bruno no, los demás sí vinieron",
    "Vinieron todos, Bruno llegó tarde, Regina no",
    "Vinieron todos, faltó Bruno, Regina no",
    "Vinieron todos, Bruno llegó tarde, Regina sí",
    "Nadie faltó menos Bruno, Regina tampoco",
    "Regina no sé, los demás sí vinieron",
    "Vinieron todos, Regina no participó",
    "Vinieron todos, Regina y Bruno se fueron tarde",
    "Vino la mitad del grupo, Regina no vino",
    "Vinieron todos aunque Regina está enferma",
    "Vinieron todos pero Regina anda mala",
    "Vinieron todos, le falta a Regina",
    "Regina no faltó por enfermedad, los demás sí vinieron",
    "Regina no vino porque sí, vinieron todos",
    "Regina llegó tarde, Regina no vino, los demás sí",
    "Faltó Regina, Bruno y Mateo llegaron tarde, los demás bien",
    "Regina sí vino, tarde, Bruno, los demás presentes",
    "Regina, los demás sí",
    "Hoy ni Regina, Bruno sí pero tarde, los demás a tiempo",
    "Regina sí vino pero tarde los demás presentes",
    "Faltó Regina y varios más",
    "Regina faltó, llegó tarde, los demás bien",
    "Faltó medio salón, entre ellos Regina",
    "Vino medio salón, Regina no vino",
    "Faltaron bastantes, entre ellos Regina",
    "Hoy faltó mucha gente, Regina también",
    "Faltaron un montón, Regina también",
    "Faltaron once, Regina también",
    "Faltaron más de diez, Regina también",
    "Once no vinieron, Regina tampoco",
    "Faltó Regina y otro niño",
    "Faltó Regina y uno más",
    "Faltó Regina y alguien más",
    "Faltó Regina y su hermano",
    "Regina y sus primas no vinieron",
    "Regina y dos más faltaron",
    "Regina y una compañera no vinieron",
    "Tuve 6 faltas, Regina entre ellas",
    "Faltaron 5, entre ellos Regina",
    "Faltaron como diez, Regina también",
    "Regina no vino, faltó Bruno, los demás no",
    "Regina: tarde Bruno: presente, los demás sí",
    "Regina sí pero tarde los demás ya",
    "Regina sí pero tarde nadie más vino",
    "Ni Regina, Bruno: tarde, los demás sí",
    "Regina: tarde Bruno vino, los demás sí",
    "Regina no vino, varios tampoco",
    "Regina vino, Regina no vino, los demás sí",
    "Faltó Regina, Bruno y los demás vinieron",
  ])("«%s»", (text) => {
    const masked = maskStudents(text, base.students);
    const refs = Object.keys(masked.marks);
    const sets = refs.length > 1 ? [["A1"], ["A2"], refs] : [refs];
    const decisions = STATES.flatMap((estado) => sets.map((alumnos): GroupDecision => ({
      kind: "asistencia", estado, todos: false, fecha: TODAY, alumnos, no_encontrados: [],
    })));
    for (const decision of [null, ...decisions]) {
      const repo = new MemoryGroupRepository(structuredClone(base));
      const before = structuredClone(repo.snapshot());
      const result = decision ? runDecision(decision, text, masked, repo, DEFAULT_PRINTER_PREFS)! : runLocalCommand(text, repo, DEFAULT_PRINTER_PREFS);
      expect(result.turn.payload.kind, JSON.stringify(decision)).toBe("limits");
      expect(repo.snapshot()).toEqual(before);
    }
  });
});

it.each(["ni Regina ni Bruno, los demás sí", "ni Regina, los demás ya"])("«Anexo 1: %s»: no lo entregaron", (said) => {
  const text = `Anexo 1: ${said}`;
  const alumnos = said.includes("Bruno") ? ["A1", "A2"] : ["A1"];
  for (const alumnos_son of ["entregaron", "no_entregaron"] as const) {
    const repo = new MemoryGroupRepository(structuredClone(base));
    const { turn } = runDecision({ kind: "anexo", numero: 1, alumnos_son, alumnos, no_encontrados: [] }, text, maskStudents(text, base.students), repo, DEFAULT_PRINTER_PREFS)!;
    expect(turn.payload.kind).toBe(alumnos_son === "entregaron" ? "limits" : "annex");
  }
});

it.each(["Ayer faltó Regina, los demás sí", "Ayer sólo faltó Regina, nadie más", "El martes no vino Regina, los demás sí", "Ayer Regina llegó tarde, los demás a tiempo", "Ayer faltó Regina", "Lunes: faltó Regina", "Mañana no viene Regina, faltó hoy Bruno", "El 1 de diciembre faltó Regina", "El 1ro de diciembre faltó Regina", "La semana pasada faltó Regina",
  "Faltaron Regina, Bruno y Mateo ayer", "Faltaron el 5, el 8 y el 12 ayer", "Llegaron tarde Regina, Bruno y Mateo el lunes", "Faltó Regina, fue el lunes", "Faltó Regina, el 1 de diciembre",
  "Faltó Regina, la semana pasada", "Luna, se me olvidó ayer, faltó Regina"])(
  "sin IA, «%s» no se anota hoy",
  (text) => {
    const repo = new MemoryGroupRepository(structuredClone(base));
    const before = structuredClone(repo.snapshot());
    expect(runLocalCommand(text, repo, DEFAULT_PRINTER_PREFS).turn.assistantText).toContain("otro día");
    expect(repo.snapshot()).toEqual(before);
  },
);

it.each(["Ayer a Regina se le hizo tarde, los demás a tiempo", "El lunes Regina llegó tarde, los demás a tiempo", "El jueves pasado Regina llegó tarde, los demás a tiempo", "Ayer todos llegaron a tiempo menos Regina"])("con IA, «%s» no se guarda con la fecha de hoy", (text) => {
  const repo = new MemoryGroupRepository(structuredClone(base));
  const before = structuredClone(repo.snapshot());
  runDecision({ kind: "asistencia", estado: "retardo", todos: false, fecha: TODAY, alumnos: ["A1"], no_encontrados: [] }, text, maskStudents(text, base.students), repo, DEFAULT_PRINTER_PREFS);
  expect(repo.snapshot()).toEqual(before);
});

it.each(["Hoy 3 de diciembre faltó Regina", "Jueves: faltó Regina", "El jueves faltó Regina", "Regina faltó, mañana trae justificante", "Regina faltó, regresa el lunes", "Regina no vino, desde ayer está con fiebre", "Regina no vino, mañana sí viene", "Regina no vino, viene mañana", "Regina no vino, el lunes entrega la tarea",
  "Hoy faltó Regina, ni avisó", "Regina faltó, ya tiene 2 faltas",
  "Faltó Regina y su mamá me avisó", "Regina faltó, tiene mucha fiebre", "Regina faltó, ya lleva 3 faltas"])(
  "«%s», dicho el jueves 3 de diciembre, es de hoy",
  (text) => {
    for (const withAi of [true, false]) {
      const repo = new MemoryGroupRepository(structuredClone(base));
      if (withAi) runDecision({ kind: "asistencia", estado: "falta", todos: false, fecha: TODAY, alumnos: ["A1"], no_encontrados: [] }, text, maskStudents(text, base.students), repo, DEFAULT_PRINTER_PREFS);
      else runLocalCommand(text, repo, DEFAULT_PRINTER_PREFS);
      expect(attendanceStatusOf(repo.snapshot().attendance, idOf("Regina"), TODAY)).toBe("absent");
    }
  },
);

/** Los números de lista, también de dos cifras y sin «#», se cuidan igual que los nombres. */
describe("números de lista con el grupo", () => {
  const run = (text: string, estado: State | "entregaron" | "no_entregaron" | null, alumnos: string[]) => {
    const repo = new MemoryGroupRepository(structuredClone(base));
    const masked = maskStudents(text, base.students);
    if (!estado) return runLocalCommand(text, repo, DEFAULT_PRINTER_PREFS).turn.payload.kind;
    const about = { alumnos, no_encontrados: [] };
    const decision: GroupDecision = estado === "entregaron" || estado === "no_entregaron"
      ? { kind: "anexo", numero: 1, alumnos_son: estado, ...about }
      : { kind: "asistencia", estado, todos: false, fecha: TODAY, ...about };
    return runDecision(decision, text, masked, repo, DEFAULT_PRINTER_PREFS)?.turn.payload.kind ?? "limits";
  };
  it.each([
    ["El 10 y el 12 no vinieron, los demás tampoco", ["#10", "#12"], null],
    ["Faltaron 7 y el 14, los demás sí", ["#7", "#14"], null],
    ["Faltaron 7, Bruno y Mateo, los demás sí", ["#7", "A1", "A2"], null],
    ["Vinieron 7 y el 14, los demás no", ["#7", "#14"], null],
    ["No vinieron 7, Bruno y Mateo, los demás tampoco", ["#7", "A1", "A2"], null],
    ["Faltó Regina y tres llegaron tarde", ["A1"], null],
    ["Faltó el 12 y tres llegaron tarde", ["#12"], null],
    ["Faltó Regina y once no vinieron", ["A1"], null],
    ["No vino Regina y 3 llegaron tarde", ["A1"], null],
    ["5 y 8 no vinieron", ["#5", "#8"], "falta"],
    ["Sólo faltaron 7, 9 y 11", ["#7", "#9", "#11"], "falta"],
    ["Vinieron todos, faltaron 7, 9 y 11", ["#7", "#9", "#11"], "falta"],
    ["7 y 14 no vinieron, todos los demás sí", ["#7", "#14"], "falta"],
    ["Llegaron tarde 5 y 8, los demás a tiempo", ["#5", "#8"], "retardo"],
    ["Vinieron todos menos 5 y 8", ["#5", "#8"], "falta"],
    ["Regina llegó tarde, 8 y 20, los demás a tiempo", ["#8", "#20"], null],
    ["Vinieron 20 y 5 faltaron", ["#5", "#20"], null],
    ["#10 y #12 no vinieron, los demás tampoco", ["#10", "#12"], null],
    ["Regina y el 12 no vinieron, los demás tampoco", ["A1", "#12"], null],
    ["Vinieron todos, el 10 y el 12 llegaron tarde", ["#10", "#12"], "retardo"],
    ["El 10 y el 12 no vinieron, los demás sí", ["#10", "#12"], "falta"],
    ["#10 y #12 sí vinieron, los demás no", ["#10", "#12"], "presente"],
    ["Regina y #12 llegaron tarde, los demás a tiempo", ["A1", "#12"], "retardo"],
    ["El 10 y el 12 sí vinieron", ["#10", "#12"], "presente"],
    ["Vinieron todos, 5 y 8 llegaron tarde", ["#5", "#8"], "retardo"],
  ] as [string, string[], State | null][])("«%s»", (text, alumnos, truth) => {
    for (const estado of STATES) expect(run(text, estado, alumnos), estado).toBe(estado === truth ? "attendance" : "limits");
    if (!truth) expect(run(text, null, alumnos)).toBe("limits");
  });
  it.each([
    ["El anexo 1 no lo trajeron 7, Regina y Bruno, los demás sí", ["#7", "A1", "A2"], null],
    ["Regina no trajo el anexo 1 y once tampoco", ["A1"], null],
    ["Regina no trajo el anexo 1 y tres no lo trajeron", ["A1"], null],
    ["5 y 8 no trajeron el anexo 1, los demás tampoco", ["#5", "#8"], null],
    ["El 10 y el 12 no trajeron el anexo 1, los demás sí", ["#10", "#12"], "no_entregaron"],
  ] as [string, string[], "no_entregaron" | null][])("«%s»", (text, alumnos, truth) => {
    for (const son of ["entregaron", "no_entregaron"] as const) expect(run(text, son, alumnos), son).toBe(son === truth ? "annex" : "limits");
  });
});

it.each(["5 y 8 no trajeron el anexo 1", "Todos trajeron el anexo 1, 5 y 8 no lo trajeron", "8 y Regina no vinieron", "Faltaron Regina y 8", "Faltaron 8 y Regina", "5 no terminó el anexo 14", "A 5 y 8 les falta el anexo 14", "Anexo 14: 5 y 8 no",
  "5 y 8 no han entregado el anexo 14", "Regina no terminó el anexo 1, 5 tampoco", "5 y 8 no hicieron los ejercicios del anexo 14",
  "Todos hicieron los ejercicios del anexo 14, 5 y 8 no", "Sólo 5 y 8 hicieron los ejercicios del anexo 14", "Nadie hizo los ejercicios del anexo 14, sólo 5 y 8", "Ni 5 ni 8 trajeron las copias del anexo 14",
  "Quienes no trajeron el anexo 14: 5 y 8", "Lista de los que no trajeron el anexo 14: 5, 8 y 12", "Quienes deben el anexo 14 son 5 y 8",
  "5 y 8 no trajeron las copias del anexo 14", "Todos hicieron los ejercicios del anexo 14 menos 5 y 8", "Regina y 8 no hicieron los ejercicios del anexo 14", "Retardo: Regina y 5"])(
  "sin IA, «%s»: el número sin «#» no se da por bueno",
  (text) => {
    const repo = new MemoryGroupRepository(structuredClone(base));
    const before = structuredClone(repo.snapshot());
    expect(runLocalCommand(text, repo, DEFAULT_PRINTER_PREFS).turn.payload.kind).toBe("limits");
    expect(repo.snapshot()).toEqual(before);
  },
);

it("con IA, «Hoy faltó Regina, ayer no vino» se guarda hoy", () => {
  const text = "Hoy faltó Regina, ayer no vino";
  const repo = new MemoryGroupRepository(structuredClone(base));
  runDecision({ kind: "asistencia", estado: "falta", todos: false, fecha: TODAY, alumnos: ["A1"], no_encontrados: [] }, text, maskStudents(text, base.students), repo, DEFAULT_PRINTER_PREFS);
  expect(attendanceStatusOf(repo.snapshot().attendance, idOf("Regina"), TODAY)).toBe("absent");
});

it("sin IA, «Imprime 25 copias del anexo 1» sigue siendo de la impresora", () => {
  const { payload } = runLocalCommand("Imprime 25 copias del anexo 1", new MemoryGroupRepository(structuredClone(base)), DEFAULT_PRINTER_PREFS).turn;
  expect(payload.kind).toBe("settings");
});

it.each(["Faltaron Regina, Bruno y Mateo ayer", "No vinieron Regina, Bruno y Mateo ayer", "Faltaron Regina, Bruno y Mateo el 1 de diciembre", "Faltó Regina, Bruno ayer"])(
  "con IA, «%s» no se guarda con la fecha de hoy",
  (text) => {
    const repo = new MemoryGroupRepository(structuredClone(base));
    const before = structuredClone(repo.snapshot());
    const masked = maskStudents(text, base.students);
    const decision: GroupDecision = { kind: "asistencia", estado: "falta", todos: false, fecha: TODAY, alumnos: Object.keys(masked.marks), no_encontrados: [] };
    expect(runDecision(decision, text, masked, repo, DEFAULT_PRINTER_PREFS)!.turn.assistantText).toContain("otro día");
    expect(repo.snapshot()).toEqual(before);
  },
);

it.each(["¿Quién lleva 3 o más faltas?", "Lista de alumnos con 5 o más faltas"])("sin IA, «%s» muestra la consulta", (text) => {
  const { payload } = runLocalCommand(text, new MemoryGroupRepository(structuredClone(base)), DEFAULT_PRINTER_PREFS).turn;
  expect(payload.kind).not.toBe("limits");
});

it("el saludo y «los ejercicios del anexo» no estorban la lectura", () => {
  expect(readGroupPhrase("buenos dias, hoy vinieron todos menos [a1]")).toEqual({ people: new Map([["a1", "falto"]]), rest: "vino" });
  expect(readGroupPhrase("todos hicieron los ejercicios del anexo 1 menos [a1]")).toEqual({ people: new Map([["a1", "debe"]]), rest: "entrego" });
  expect(readGroupPhrase("ayer falto [a1], hoy vinieron todos")).toBeNull();
});

describe("sin IA, un anexo sin nombres", () => {
  const local = (text: string) => {
    const repo = new MemoryGroupRepository(structuredClone(base));
    const before = structuredClone(repo.snapshot());
    return { kind: runLocalCommand(text, repo, DEFAULT_PRINTER_PREFS).turn.payload.kind, repo, before };
  };
  it.each(["Nadie hizo el anexo 14", "Ninguno trajo el anexo 14", "La mitad no hizo el anexo 14", "Varios no hicieron el anexo 14", "¿Quién no trajo el anexo 14?", "Casi todos hicieron el anexo 14",
    "A varios les falta el anexo 14", "A la mitad les faltó terminar el anexo 14", "Faltaron varios de entregar el anexo 14", "Faltaron todos de entregar el anexo 14",
    "Todavía me faltan varios del anexo 14", "Nadie hizo el anexo 14, faltó tiempo", "Nadie trajo el anexo 14 y faltaron 5", "Varios entregaron tarde el anexo 14",
    "Medio grupo hizo el anexo 14", "10 niños hicieron el anexo 14", "Diez niños hicieron el anexo 14", "Bastantes hicieron el anexo 14", "Las niñas hicieron el anexo 14",
    "El equipo 2 hizo el anexo 14", "5 y 8 hicieron los ejercicios del anexo 14", "Pepito hizo el anexo 14", "¿Todos hicieron el anexo 14?", "Mañana hacemos el anexo 14",
    "Explícame el anexo 14", "Dame la lista de los que no trajeron el anexo 14", "Escribe que 5 y 8 no trajeron el anexo 14",
    "Hola Luna, nadie hizo el anexo 14", "Luna, la mitad hizo el anexo 14", "Nadie hizo el anexo 14, gracias Luna", "Hola Luna, 10 niños hicieron el anexo 14",
    "Nadie hizo el anexo 14 el 3 de julio", "Regina contestó el anexo 14", "Todos los niños que terminaron hicieron el anexo 14"])(
    "«%s» no se da por entregado",
    (text) => {
      const { kind, repo, before } = local(text);
      expect(kind).toBe("limits");
      expect(repo.snapshot()).toEqual(before);
    },
  );
  it.each(["Todos hicieron el anexo 14", "Todos hicieron los ejercicios del anexo 14", "Todos entregaron el anexo 14, no faltó nadie", "Nadie faltó de entregar el anexo 14",
    "Todos trajeron el anexo 14, muchas gracias", "Todos entregaron el anexo 14 sin problema", "Hoy todo el grupo terminó el anexo 14", "Anexo 14", "Abre el anexo 14", "Revisa el anexo 14, por favor",
    "Hola Luna, anexo 14", "El grupo hizo el anexo 14", "Los niños hicieron el anexo 14", "Toda la clase entregó el anexo 14", "Todos contestaron el anexo 14"])("«%s» sí", (text) => {
    expect(local(text).kind).toBe("annex");
  });
});

describe("sin IA, saludar a «Luna» no nombra a quien se apellida Luna", () => {
  const run = (text: string) => {
    const repo = new MemoryGroupRepository(structuredClone(base));
    const { turn } = runLocalCommand(text, repo, DEFAULT_PRINTER_PREFS);
    return { turn, repo };
  };
  it("«Hola Luna, faltó Bruno» sólo anota a Bruno y conserva lo escrito", () => {
    const { turn, repo } = run("Hola Luna, faltó Bruno");
    const plain = run("Faltó Bruno").repo.snapshot();
    expect(repo.snapshot().attendance).toEqual(plain.attendance);
    expect(turn.userText).toBe("Hola Luna, faltó Bruno");
  });
  it("«Hola Luna, todos hicieron el anexo 1» no exceptúa a nadie", () => {
    expect(run("Hola Luna, todos hicieron el anexo 1").repo.snapshot()).toEqual(run("Todos hicieron el anexo 1").repo.snapshot());
  });
  it.each(["Hola Luna, nadie faltó", "Luna, faltaron varios"])("«%s» no anota ninguna falta", (text) => {
    expect(run(text).repo.snapshot().attendance).toEqual(base.attendance);
  });
  it("«Faltó Regina Luna» sí es ella", () => {
    expect(run("Faltó Regina Luna").repo.snapshot().attendance).toEqual(run("Faltó Regina Estrada").repo.snapshot().attendance);
  });
});

describe("sin IA, con nombre y apellido sólo se anota a esa persona", () => {
  const absent = (text: string) => {
    const repo = new MemoryGroupRepository(structuredClone(base));
    const { turn } = runLocalCommand(text, repo, DEFAULT_PRINTER_PREFS);
    return { turn, ids: turn.payload.kind === "attendance" || turn.payload.kind === "annex" ? turn.payload.affectedIds : [] };
  };
  const students = base.students.filter((s) => !s.name.includes("(")).map((s) => {
    const [surnames = "", given = ""] = s.name.split(",").map((part) => part.trim());
    return { id: s.id, short: `${given} ${surnames.split(" ")[0]}`, full: `${given} ${surnames}` };
  });
  it.each(["Faltó @", "Sólo faltó @, los demás vinieron", "Todos hicieron el anexo 14 menos @", "@ llegó tarde, los demás a tiempo"])("«%s» para todo el grupo", (phrase) => {
    const wrong = students.flatMap(({ id, short, full }) => [short, full].flatMap((name) => {
      const { ids } = absent(phrase.replace("@", name));
      return ids.length === 1 && ids[0] === id ? [] : [`${name}: ${ids.join(",") || "nadie"}`];
    }));
    expect(wrong).toEqual([]);
  });
  it("subraya el nombre en su lugar aunque se salude a Luna", () => {
    expect(absent("Luna, faltó Bruno").turn.mentions.map((m) => [m.raw, m.start])).toEqual([["Bruno", 12]]);
  });
  it.each(["Buen día, Luna, Bruno llegó tarde", "Ey Luna, faltó Bruno", "Luna anota que faltó Bruno"])("«%s»: Luna es la asistente", (text) => {
    expect(absent(text).ids).toHaveLength(1);
  });
  it("«A Bruno le faltó completar el anexo 14» no es una inasistencia", () => {
    expect(absent("A Bruno le faltó completar el anexo 14").turn.payload.kind).toBe("limits");
  });
  it("«Faltó el n.º 5» y «Faltó Mateo Rivas», que no está en la lista", () => {
    expect(absent("Faltó el número 5").ids).toEqual(absent("Faltó #5").ids);
    expect(absent("Faltó n.º 5").ids).toEqual(absent("Faltó #5").ids);
    expect(absent("Faltó Mateo Rivas").ids).toEqual([]);
    expect(absent("Faltaron Bruno y Mateo Rivas").turn.payload.kind).toBe("limits");
  });
  it.each([
    ["Faltaron Bruno y el 8 de la lista", "Faltaron Bruno y #8"],
    ["Faltaron el 8 y el 11 de la lista", "Faltaron #8 y #11"],
    ["Bruno y el 8 de la lista llegaron tarde", "Bruno y #8 llegaron tarde"],
    ["El anexo 14 no lo hicieron Bruno y el 8 de la lista", "El anexo 14 no lo hicieron Bruno y #8"],
    ["Faltó el 8 de la lista", "Faltó #8"],
    ["Faltaron Bruno y el 8 de cuarto A", "Faltaron Bruno y #8"],
    ["Faltaron Bruno y # 8", "Faltaron Bruno y #8"],
    ["Bruno y el # 8 llegaron tarde", "Bruno y #8 llegaron tarde"],
    ["El anexo 14 no lo hicieron Bruno y # 8", "El anexo 14 no lo hicieron Bruno y #8"],
    ["Faltó # 8", "Faltó #8"],
    ["Faltaron Bruno y el 8 de este grupo", "Faltaron Bruno y #8"],
    ["Faltaron el 8 y el 11 de este grupo", "Faltaron #8 y #11"],
    ["Bruno y el 8 de primaria llegaron tarde", "Bruno y #8 llegaron tarde"],
    ["Bruno y el 8 de la tarde no vinieron", "Bruno y #8 no vinieron"],
    ["El anexo 14 no lo hicieron Bruno y el 8 de este grupo", "El anexo 14 no lo hicieron Bruno y #8"],
    ["Faltó el 8 de este grupo", "Faltó #8"],
    ["A Bruno y al 8 se les olvidó el anexo 14", "El anexo 14 no lo hicieron Bruno y #8"],
    ["Ponle retardo al 8", "#8 llegó tarde"],
    ["Faltaron Bruno y el 8 por gripa", "Faltaron Bruno y #8"],
    ["Faltaron Bruno y Regina a clases", "Faltaron Bruno y Regina"],
    ["Faltó Bruno porque está enfermo", "Faltó Bruno"],
    ["Faltaron Bruno y el 8 (Diego)", "Faltaron Bruno y #8"],
    ["El 8: no vino", "Faltó #8"],
    ["Faltaron Bruno y Diego #8", "Faltaron Bruno y #8"],
    ["Bruno faltó, Diego, el 8, también", "Faltaron Bruno y #8"],
    ["Bruno, Regina y el número 8 no vinieron hoy", "Faltaron Bruno, Regina y #8"],
    ["Hoy ponles un retardo a Bruno y al 8", "Bruno y #8 llegaron tarde"],
    ["Al 8 no le recibí el anexo 14", "El anexo 14 no lo hizo #8"],
    ["Anexo 14: al 8 se le olvidó", "El anexo 14 no lo hizo #8"],
    ["Faltaron Bruno y el número 8 de este grupo", "Faltaron Bruno y #8"],
    ["Faltaron Bruno y el número 8 de la lista", "Faltaron Bruno y #8"],
    ["Bruno llegó tarde, a la 1 de la tarde", "Bruno llegó tarde"],
    ["Bruno faltó, regresa el 8 de enero", "Faltó Bruno"],
    ["Bruno faltó, regresa el 8 de este mes", "Faltó Bruno"],
  ])("«%s» no pierde a nadie", (text, same) => {
    const ids = absent(same).ids;
    expect(ids.length).toBeGreaterThan(0);
    expect([...absent(text).ids].sort()).toEqual([...ids].sort());
  });
  it.each([
    "Faltó Bruno, lo pasaron al 4 B",
    "Bruno faltó, va al 4 de primaria",
    "Bruno llegó tarde al 2 bloque",
    "Bruno faltó al 2 bloque",
    "Bruno faltó hoy al 2 bloque",
    "Bruno llegó tarde hoy al 2 bloque",
    "Bruno y Regina faltaron al 2 bloque",
    "Bruno y Regina no vinieron al 2 bloque",
    "Faltaron al 2 bloque Bruno y Regina",
    "Bruno no hizo el anexo 14, pasa al 15",
    "Quítale el retardo al 8",
    "No le pongas retardo al 8",
    "¿Le puse retardo al 8?",
    "Faltó la pregunta número 5",
    "Faltó el número 5 de la revista",
    "Faltó imprimir el número 5",
    "Me faltó el número 5",
    "Bruno faltó, su casa es la número 5",
    "Faltó Bruno; al 8 le dolía la panza",
    "Al 8 le faltó la tarea",
    "Al 8 le faltó la firma de su mamá",
    "Faltó Bruno y al 8 le faltó la tarea",
    "Faltó Bruno y al 8 le recibí su justificante",
    "Bruno llegó tarde y al 8 le recibí la tarea",
    "Faltó Bruno y al 8 no le recibí el anexo 14",
    "Faltó Bruno, al 8 le recibí el anexo 14",
    "Faltó Bruno y a Diego no le recibí el anexo 14",
    "Bruno llegó tarde y al 8 le recibí el anexo 14",
    "Al 8 no le recibí el anexo 14, Bruno llegó tarde",
    "Al 8 se le olvidó la tarea y Bruno no trajo el anexo 14",
    "Faltó Bruno y el número 8 está enfermo",
    "Faltó Bruno, el 8 está enfermo",
    "Faltó Bruno y al 8 le mandé recado",
    "Faltó Bruno, Regina perdió su lápiz",
    "Regina se portó mal y Bruno llegó tarde",
    "Bruno llegó tarde. El 8 se fue temprano",
    "Le faltó el número 5",
    "Faltó el número 5 de este libro",
    "Faltó el número 5 de la lista de útiles",
    "Nos faltó el número 5",
  ])("«%s» no anota al del número: se pregunta", (text) => {
    expect(absent(text).turn.payload.kind).toBe("limits");
  });
  it("un número que no se ubica se pregunta; «el 3 de julio» es la fecha", () => {
    expect(["limits", "attendance"]).toContain(absent("Faltaron Bruno y núm.8").turn.payload.kind);
    expect(absent("Faltaron Bruno y núm.8").ids).not.toHaveLength(1);
    expect(absent("Nadie hizo el anexo 14 el 3 de julio").turn.payload.kind).toBe("limits");
  });
  it("el nombre de pila completo gana, con y sin IA", () => {
    const named = structuredClone(base);
    const [one, two, three, four] = named.students;
    one!.name = "De la Cruz López, María José";
    two!.name = "Cruz Mora, José María";
    three!.name = "Sol Vela, Ana Sofía Guadalupe";
    four!.name = "Tec Uc, Ana Sofía";
    for (const [text, student] of [["Faltó José María", two], ["Faltó José María Cruz", two], ["Faltó María José de la Cruz", one], ["Faltó Ana Sofía", four], ["Faltó María José", one]] as const) {
      expect(maskStudents(text, named.students).marks.A1!.candidates).toEqual([student!.id]);
      const { payload } = runLocalCommand(text, new MemoryGroupRepository(structuredClone(named)), DEFAULT_PRINTER_PREFS).turn;
      expect(payload.kind === "attendance" && payload.affectedIds).toEqual([student!.id]);
    }
  });
  it.each(["Bruno faltó, igual que Regina", "Faltó Bruno, igual que Regina", "Faltaron los hermanos Bruno y Regina", "Quién faltó hoy: Bruno y Regina", "Faltaron Bruno y el 5: avisaron"])("«%s» sí consta de los dos", (text) => {
    const { turn } = absent(text);
    expect(turn.payload.kind === "attendance" && new Set(turn.payload.affectedIds)).toEqual(new Set([idOf("Bruno"), idOf("Regina")]));
  });
  it.each([
    ["Bruno está enfermo y no vino", "absent", ["Bruno"]],
    ["La mamá de Bruno me avisó que hoy no vino porque está enfermo", "absent", ["Bruno"]],
    ["Bruno se quedó dormido y llegó tarde", "late", ["Bruno"]],
    ["Faltó mi alumno Bruno", "absent", ["Bruno"]],
    ["Bruno y Regina están enfermos y no vinieron", "absent", ["Bruno", "Regina"]],
    ["Faltaron Bruno y Regina esta mañana", "absent", ["Bruno", "Regina"]],
    ["Llegaron tarde Bruno y también Regina como siempre", "late", ["Bruno", "Regina"]],
    ["Bruno y Regina faltaron Luna", "absent", ["Bruno", "Regina"]],
    ["Bruno y Regina no vinieron, Luna", "absent", ["Bruno", "Regina"]],
    ["Faltaron Bruno y Regina, Luna", "absent", ["Bruno", "Regina"]],
    ["Faltaron Bruno y Regina con permiso", "absent", ["Bruno", "Regina"]],
    ["Faltaron Bruno y Regina debido a la lluvia", "absent", ["Bruno", "Regina"]],
  ] as const)("«%s»: el motivo no estorba", (text, status, names) => {
    const repo = new MemoryGroupRepository(structuredClone(base));
    const { turn } = runLocalCommand(text, repo, DEFAULT_PRINTER_PREFS);
    expect(turn.userText).toBe(text);
    expect(turn.payload.kind === "attendance" && new Set(turn.payload.affectedIds)).toEqual(new Set(names.map(idOf)));
    for (const name of names) expect(attendanceStatusOf(repo.snapshot().attendance, idOf(name), TODAY)).toBe(status);
  });
  it.each(["El anexo 14 no lo hizo Bruno y Regina tampoco", "Bruno no hizo el anexo 14. Regina no lo trajo", "El anexo 14 no lo hicieron Bruno y Regina porque se enfermaron"])("«%s»: el anexo no lo entregaron los dos", (text) => {
    const { payload } = absent(text).turn;
    expect(payload.kind === "annex" && new Set(payload.affectedIds)).toEqual(new Set([idOf("Bruno"), idOf("Regina")]));
  });
  it.each([
    "Bruno se enfermó y el 8 no vino",
    "Bruno y el 8 se portaron mal y Regina no vino",
    "Bruno y Regina avisaron que no vino Diego",
    "Bruno, el 8 está enfermo y no vino",
    "Faltó Bruno y el número 8 ya regresó",
    "Faltó Bruno y el número 8 por fin vino",
    "Faltaron Bruno y Regina, Diego está enfermo",
    "Faltaron Bruno y el 8 llegó tarde",
    "Bruno no trajo el anexo 14 y el número 8 se portó mal",
    "Bruno no trajo el anexo 14, Regina perdió su lápiz",
    "Bruno no trajo el anexo 14. El alumno número 8 está enfermo",
    "Bruno no trajo el anexo 14 y el 8 no trajo la tarea",
    "El anexo 14 no lo hizo Bruno, el número 8 está enfermo",
    "Regina trabajó bien, no faltó",
    "A Regina le faltó el uniforme",
  ])("«%s»: es de otro, o no es una falta, y se pregunta", (text) => {
    expect(absent(text).turn.payload.kind).toBe("limits");
  });
  it("al preguntar por un anexo, el ejemplo es de anexo", () => {
    const { payload } = absent("Le falta el anexo 1 a Regina").turn;
    expect(JSON.stringify(payload)).toContain("anexo 1 no lo trajo");
    expect(JSON.stringify(payload)).not.toContain("hoy faltó");
  });
});
