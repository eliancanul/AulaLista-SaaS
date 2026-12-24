/**
 * Frases de todos los días que hablan del grupo y de Regina, con lo que pasó con ella. Cada una se cruza
 * con todas las decisiones posibles: sólo la correcta se guarda; con otra, se pregunta.
 */
import { describe, expect, it } from "vitest";
import { attendanceStatusOf } from "../src/acenta/grupo";
import { MemoryGroupRepository, TODAY, buildGroupState } from "../src/acenta/grupo/demo";
import { DEFAULT_PRINTER_PREFS, maskStudents, runDecision, runLocalCommand, type GroupDecision } from "../src/acenta/luna";

const PHRASES = {
  "faltó": [
    "Están todos menos Regina",
    "Tengo a todos menos a Regina",
    "De todo el grupo la única que faltó fue Regina",
    "Vinieron todos, Regina no",
    "Todos vinieron menos Regina",
    "Hoy vinieron todos, menos Regina que está enferma",
    "Vinieron todos menos Regina porque anda mala",
    "Todos asistieron excepto Regina",
    "Nomás faltó Regina, todos los demás vinieron",
    "Hoy sólo Regina no vino, los demás sí",
    "Regina fue la única que no vino de todo el grupo",
    "Todos presentes menos Regina",
    "Asistencia completa menos Regina",
    "Vino todo el grupo pero Regina no",
    "Todos llegaron, falta Regina",
    "Ya están todos, nomás falta Regina",
    "Todos bien, faltó Regina",
    "Faltó Regina de todos los niños",
    "Vinieron todos los niños menos Regina",
    "Hoy no vino Regina, los demás todos presentes",
    "No vinieron todos, faltó Regina",
    "De todos, nada más Regina faltó",
    "Casi todos vinieron, menos Regina",
    "Hoy no faltó nadie más que Regina",
    "Nadie faltó, sólo Regina",
    "Regina faltó, los demás no",
    "Regina no vino, los demás no faltaron",
    "No todos vinieron, faltó Regina",
    "No faltó más que Regina",
  ],
  "llegó tarde": [
    "A Regina se le hizo tarde, los demás todos a tiempo",
    "Nadie llegó tarde, sólo Regina",
    "Todos llegaron temprano, Regina llegó tarde",
    "Todos a tiempo menos Regina que llegó tarde",
    "Llegó tarde Regina, todos los demás a tiempo",
    "Todos puntuales, Regina con retardo",
    "Regina llegó tarde, los demás no",
  ],
  "vino o entregó": [
    "Vinieron todos, Regina también",
    "Vinieron todos, hasta Regina",
    "Nadie llegó tarde, ni siquiera Regina",
    "Nadie llegó tarde, Regina puntual",
    "Hoy nadie llegó tarde, felicité a Regina",
    "Nadie llegó tarde y Regina participó mucho",
    "Nadie faltó, ni siquiera Regina",
    "Nadie faltó y Regina participó mucho",
    "Están todos malos de la gripa menos Regina",
    "Hoy vinieron todos, incluida Regina",
    "Todos entregaron el anexo 1, también Regina",
    "Regina no faltó, vinieron todos",
    "Todos faltaron, Regina no",
    "Regina no faltó, los demás sí",
    "No vino más que Regina",
    "Hoy faltaron muchos, sólo vino Regina",
    "Regina no llegó tarde, los demás sí",
    "Todos llegaron tarde menos Regina",
    "Faltaron todos menos Regina",
    "No vino nadie, sólo Regina",
    "Nadie vino excepto Regina",
    "Sólo vino Regina, todos los demás faltaron",
    "Hoy faltó todo el grupo, vino nomás Regina",
    "Regina fue la única que vino, faltaron todos",
    "No vinieron todos los niños, sólo Regina",
    "Ninguno vino salvo Regina",
    "Regina sí vino, nadie más",
    "Nadie trajo el anexo 1 menos Regina",
    "Todos olvidaron el anexo 1 menos Regina",
    "Sólo Regina trajo el anexo 1, nadie más",
    "Ninguno hizo el anexo 1, sólo Regina",
    "No trajeron el anexo 1 todos, Regina sí",
    "Faltaron todos de traer el anexo 1 menos Regina",
  ],
  "no entregó": [
    "Todos trajeron el anexo 1 menos Regina",
    "El anexo 1 lo trajeron todos menos Regina",
    "Todos cumplieron con el anexo 1 excepto Regina",
    "Regina no trajo el anexo 1, todos los demás sí",
    "Todos hicieron el anexo 1, sólo faltó Regina",
    "Nada más Regina no entregó el anexo 1 de todos",
    "Todos entregaron el anexo 1 pero a Regina se le olvidó",
    "El anexo 1 no lo trajo Regina, todos los demás sí",
    "Del anexo 1 me falta Regina, todos los demás ya",
    "Regina debe el anexo 1, los demás no",
    "A Regina se le olvidó el anexo 1, a los demás no",
  ],
};
type Truth = keyof typeof PHRASES;

const about = { alumnos: ["A1"], no_encontrados: [] };
const attendance = (estado: "falta" | "retardo" | "presente"): GroupDecision => ({
  kind: "asistencia", estado, todos: false, fecha: TODAY, ...about,
});
const annex = (alumnos_son: "entregaron" | "no_entregaron"): GroupDecision => ({
  kind: "anexo", numero: 1, alumnos_son, ...about,
});
const ATTENDANCE: [Truth, GroupDecision][] = [
  ["faltó", attendance("falta")],
  ["llegó tarde", attendance("retardo")],
  ["vino o entregó", attendance("presente")],
];
const ANNEX: [Truth, GroupDecision][] = [
  ["vino o entregó", annex("entregaron")],
  ["no entregó", annex("no_entregaron")],
];

describe.each(Object.entries(PHRASES) as [Truth, string[]][])("Regina %s", (truth, phrases) => {
  it.each(phrases)("«%s»", (text) => {
    for (const [claim, decision] of /anexo/i.test(text) ? ANNEX : ATTENDANCE) {
      const repo = new MemoryGroupRepository(buildGroupState());
      const before = structuredClone(repo.snapshot());
      const { turn } = runDecision(decision, text, maskStudents(text, before.students), repo, DEFAULT_PRINTER_PREFS)!;
      if (claim === truth) expect(turn.payload.kind, claim).not.toBe("limits");
      else {
        expect(turn.assistantText, claim).toContain("no guardé nada");
        expect(repo.snapshot()).toEqual(before);
      }
    }
  });
});

describe.each(Object.entries(PHRASES) as [Truth, string[]][])("sin IA, Regina %s", (truth, phrases) => {
  it.each(phrases)("«%s» se guarda bien o se pregunta", (text) => {
    const repo = new MemoryGroupRepository(buildGroupState());
    const before = structuredClone(repo.snapshot());
    const { payload } = runLocalCommand(text, repo, DEFAULT_PRINTER_PREFS).turn;
    if (payload.kind === "limits") return expect(repo.snapshot()).toEqual(before);
    if (payload.kind === "annex") return expect(truth).toBe("no entregó");
    const regina = before.students.find((s) => s.name.includes("Regina"))!.id;
    const status = attendanceStatusOf(repo.snapshot().attendance, regina, TODAY);
    expect(status).toBe({ "faltó": "absent", "llegó tarde": "late", "vino o entregó": "present", "no entregó": "" }[truth]);
  });
});

it.each([
  "Regina no vino, los demás tampoco",
  "Faltó Regina y todos los demás",
  "Nadie vino, ni Regina",
  "Faltaron todos, también Regina",
  "Regina no trajo el anexo 1, los demás tampoco",
  "Todos llegaron tarde y Regina no vino",
  "Todos vinieron menos Regina, Bruno llegó tarde",
])("«%s»: el resto no queda como presente", (text) => {
  const negative = /anexo/.test(text) ? [annex("no_entregaron")] : [attendance("falta"), attendance("retardo")];
  const runs = negative.map((decision) => (repo: MemoryGroupRepository) =>
    runDecision(decision, text, maskStudents(text, repo.snapshot().students), repo, DEFAULT_PRINTER_PREFS)!);
  if (text.includes("Bruno")) runs.length = 0; // Con IA sí es correcto anotar a Regina y avisar de Bruno.
  runs.push((repo) => runLocalCommand(text, repo, DEFAULT_PRINTER_PREFS));
  for (const run of runs) {
    const repo = new MemoryGroupRepository(buildGroupState());
    const before = structuredClone(repo.snapshot());
    expect(run(repo).turn.payload.kind).toBe("limits");
    expect(repo.snapshot()).toEqual(before);
  }
});

it("sin IA, «Todos hicieron el anexo 1 y faltó Regina» no es una inasistencia", () => {
  const repo = new MemoryGroupRepository(buildGroupState());
  const before = structuredClone(repo.snapshot());
  runLocalCommand("Todos hicieron el anexo 1 y faltó Regina", repo, DEFAULT_PRINTER_PREFS);
  expect(repo.snapshot()).toEqual(before);
});

it("«Anexo 1: todos menos Regina» no dice qué hicieron: pregunta siempre", () => {
  const text = "Anexo 1: todos menos Regina";
  for (const [, decision] of ANNEX) {
    const repo = new MemoryGroupRepository(buildGroupState());
    const before = structuredClone(repo.snapshot());
    const { turn } = runDecision(decision, text, maskStudents(text, before.students), repo, DEFAULT_PRINTER_PREFS)!;
    expect(turn.assistantText).toContain("no guardé nada");
    expect(repo.snapshot()).toEqual(before);
  }
});

/** Dos alumnos: cada decisión vale sólo si es cierta para todos los que lleva. A1 es quien se nombra primero. */
type Pair = { text: string; ok: GroupDecision[]; wrong: GroupDecision[] };
const of = (decision: GroupDecision, ...alumnos: string[]) => ({ ...decision, alumnos }) as GroupDecision;
const [out, late, here] = [attendance("falta"), attendance("retardo"), attendance("presente")];
const PAIRS: Pair[] = [
  ...["No vino Regina ni Bruno, los demás sí", "Regina no vino, Bruno tampoco, los demás sí", "Regina no vino y Bruno tampoco, los demás sí",
    "No vino Regina, Bruno tampoco, todos los demás sí"].map((text) => ({
    text, ok: [of(out, "A1", "A2")], wrong: [of(here, "A1", "A2"), of(here, "A2"), of(late, "A1", "A2")],
  })),
  { text: "Regina llegó tarde, Bruno también, los demás a tiempo", ok: [of(late, "A1", "A2")], wrong: [of(here, "A1", "A2"), of(out, "A2")] },
  {
    text: "Regina no trajo el anexo 1, Bruno tampoco, los demás sí",
    ok: [of(annex("no_entregaron"), "A1", "A2")], wrong: [of(annex("entregaron"), "A1", "A2"), of(annex("entregaron"), "A2")],
  },
  ...["Nadie vino, Regina y Bruno tampoco", "Nadie vino, ni Regina ni Bruno"].map((text) => ({
    text, ok: [], wrong: [of(here, "A1", "A2"), of(here, "A2"), of(out, "A1", "A2"), of(late, "A1")],
  })),
  { text: "Nadie trajo el anexo 1, Regina y Bruno tampoco", ok: [], wrong: [of(annex("entregaron"), "A1", "A2"), of(annex("no_entregaron"), "A1", "A2")] },
  { text: "Vinieron todos, Regina y Bruno también", ok: [of(here, "A1", "A2")], wrong: [of(out, "A1", "A2"), of(out, "A1"), of(late, "A2")] },
  { text: "Todos entregaron el anexo 1, Regina y Bruno también", ok: [of(annex("entregaron"), "A1", "A2")], wrong: [of(annex("no_entregaron"), "A1", "A2")] },
  ...["Regina no vino, tampoco Bruno, los demás sí", "Regina no vino, Bruno tampoco vino, los demás sí", "Faltó Regina y también Bruno, los demás vinieron"].map((text) => ({
    text, ok: [of(out, "A1", "A2")], wrong: [of(here, "A2"), of(here, "A1", "A2"), of(late, "A2")],
  })),
  ...["A Regina se le olvidó el anexo 1, a Bruno también, los demás sí", "Regina no trajo el anexo 1 ni Bruno, los demás sí"].map((text) => ({
    text, ok: [of(annex("no_entregaron"), "A1", "A2")], wrong: [of(annex("entregaron"), "A2"), of(annex("entregaron"), "A1", "A2")],
  })),
  { text: "Vinieron todos menos Regina, Bruno también vino", ok: [of(out, "A1")], wrong: [of(here, "A1"), of(out, "A2")] },
  { text: "Regina no vino, Bruno y Mateo tampoco, los demás sí", ok: [of(out, "A1", "A2", "A3")], wrong: [of(here, "A2", "A3"), of(here, "A3")] },
  { text: "Todos vinieron, también Regina, menos Bruno", ok: [of(out, "A2")], wrong: [of(here, "A2"), of(out, "A1"), of(out, "A1", "A2")] },
  { text: "Todos vinieron, incluidos Regina y Bruno", ok: [of(here, "A1", "A2")], wrong: [of(out, "A1", "A2"), of(late, "A2")] },
  { text: "Regina no vino, llegó tarde Bruno, los demás sí vinieron", ok: [of(out, "A1"), of(late, "A2")], wrong: [of(here, "A2"), of(out, "A2"), of(late, "A1", "A2")] },
  { text: "Regina faltó, Bruno llegó tarde", ok: [of(out, "A1"), of(late, "A2")], wrong: [of(late, "A1"), of(out, "A2"), of(here, "A1", "A2")] },
  { text: "Nadie vino, Regina llegó tarde", ok: [], wrong: [of(late, "A1"), of(out, "A1")] },
  ...["El anexo 1 no lo hicieron ni Regina ni Bruno, los demás sí", "Todos trajeron el anexo 1 menos Regina, Bruno tampoco"].map((text) => ({
    text, ok: [], wrong: [of(annex("entregaron"), "A1"), of(annex("entregaron"), "A2"), of(annex("entregaron"), "A1", "A2")],
  })),
  { text: "Regina tampoco me trajo el anexo 1, los demás sí", ok: [of(annex("no_entregaron"), "A1")], wrong: [of(annex("entregaron"), "A1")] },
  { text: "Regina también faltó, los demás todos presentes", ok: [of(out, "A1")], wrong: [of(here, "A1"), of(late, "A1")] },
];

describe("con más de un alumno", () => {
  it.each(PAIRS)("«$text»", ({ text, ok, wrong }) => {
    for (const [decision, stored] of [...ok.map((d) => [d, true] as const), ...wrong.map((d) => [d, false] as const)]) {
      const repo = new MemoryGroupRepository(buildGroupState());
      const before = structuredClone(repo.snapshot());
      const { turn } = runDecision(decision, text, maskStudents(text, before.students), repo, DEFAULT_PRINTER_PREFS)!;
      expect(turn.payload.kind !== "limits", JSON.stringify(decision)).toBe(stored);
      if (!stored) expect(repo.snapshot()).toEqual(before);
    }
  });

  it.each(["Faltó Bruno, Regina no", "Regina no faltó, faltó Bruno", "Regina no olvidó el anexo 1", "No faltó Regina, faltó Bruno", "Faltó Bruno, no Regina",
    "Faltó Bruno, Regina sí vino", "Ni Regina ni Bruno faltaron, vinieron todos", "Nadie faltó, sólo Regina se fue temprano",
    "Todos entregaron el anexo 1, Regina y Bruno también",
    "#5 no faltó, vinieron todos", "Faltaron todos menos #5", "#5 no llegó tarde, los demás sí", "Todos trajeron el anexo 1, #5 también",
    "Regina faltó, los demás sí vinieron", "Regina llegó tarde, los demás sí vinieron", "Regina sí vino, nadie más vino",
    "Todos faltaron menos el 5", "Faltó el 8, el 5 no", "El 5 no faltó, vinieron todos", "Regina sí entregó el anexo 1, Bruno no"])(
    "sin IA, «%s» no se guarda al revés",
    (text) => {
      const repo = new MemoryGroupRepository(buildGroupState());
      const before = structuredClone(repo.snapshot());
      expect(runLocalCommand(text, repo, DEFAULT_PRINTER_PREFS).turn.payload.kind).toBe("limits");
      expect(repo.snapshot()).toEqual(before);
    },
  );
});

describe("alguien más, sin nombre de la lista (#240)", () => {
  const decisions = (text: string) => (/anexo/i.test(text) ? ANNEX : ATTENDANCE).map(([, decision]) => decision);
  const results = (text: string) =>
    [
      ...decisions(text).map((decision) => (repo: MemoryGroupRepository) =>
        runDecision(decision, text, maskStudents(text, repo.snapshot().students), repo, DEFAULT_PRINTER_PREFS)!),
      (repo: MemoryGroupRepository) => runLocalCommand(text, repo, DEFAULT_PRINTER_PREFS),
    ].map((run) => {
      const repo = new MemoryGroupRepository(buildGroupState());
      const before = structuredClone(repo.snapshot());
      const saved = run(repo).turn.payload.kind !== "limits";
      if (!saved) expect(repo.snapshot()).toEqual(before);
      return saved;
    });

  it.each([
    "Regina no vino, su hermano tampoco", "Regina no vino, sus primos tampoco", "Faltó Regina, también su hermana", "Faltó Regina con su prima",
    "Regina y compañía no vinieron", "Faltaron los del equipo 2 y Regina", "Faltó Regina y el niño nuevo", "Faltaron Regina, Bruno, etc.",
    "Más de diez deben el anexo 1, Regina también", "Regina no trajo el anexo 1, su hermano tampoco", "Faltaron 7, Regina y Bruno",
    "Regina y Bruno, los tres faltaron", "Faltó Regina, nadie avisó, ni Bruno", "Nadie avisó, Regina tampoco", "Nadie dijo nada, Regina tampoco",
    "Todos menos Regina y Bruno, los dos faltaron", "Vinieron todos menos Regina y Bruno, los dos llegaron tarde",
    "Faltó el equipo 2 y Regina", "Regina no trajo el anexo 1, su equipo tampoco", "Faltaron el niño nuevo y Regina", "Regina con su prima no vinieron",
    "Regina faltó, los del fondo tampoco", "Faltaron Regina y los del fondo", "No vinieron los del fondo ni Regina",
    "Faltó el hermano de Regina", "Hoy la mamá de Regina no vino", "Faltaron Regina y el equipo 2", "Llegó tarde el equipo 2 y Regina",
    "Regina faltó, los del fondo no vinieron", "Faltó Regina hoy con su prima", "Faltaron Regina y Bruno con su prima",
  ])("«%s» se pregunta, con cualquier decisión y sin IA", (text) => expect(results(text)).not.toContain(true));

  it.each([
    "Faltó Regina, nadie avisó", "Regina y Bruno, los dos faltaron", "Pasé lista y sólo faltó Regina", "Regina faltó hoy, los demás trabajaron bien",
    "Faltaron los hermanos Regina y Bruno", "Regina faltó, avisó su hermano", "Faltó Regina, su hermana está enferma", "Regina no vino, su hermano trajo el justificante",
    "Regina faltó porque se fue con su prima", "Regina faltó, el equipo 2 expuso sin ella", "Faltó la niña nueva Regina",
  ])("«%s» sólo se guarda como falta, también sin IA", (text) => expect(results(text)).toEqual([true, false, false, true]));

  it.each([
    "Bruno faltó, mandó el justificante con su hermano", "Bruno faltó, avisó con su hermana", "Bruno faltó, le mandé la tarea con su hermano",
    "Regina faltó, ya hablé con su hermana", "Regina faltó, se fue de viaje con sus primos", "Regina faltó, lleva más de una semana enferma",
    "Regina faltó, tiene más de 39 de fiebre", "Bruno, el niño nuevo, no vino", "Faltó el alumno nuevo, Bruno", "Regina faltó por gripa, etc.",
    "Regina faltó, los del DIF llamaron", "Regina faltó, su mamá le hace compañía a su abuelita", "Regina faltó, el equipo 2 trajo la maqueta",
    "Regina faltó, vino el equipo de USAER", "Regina faltó porque vino el equipo de USAER", "Regina faltó, vinieron los del DIF",
    "Regina faltó, vinieron los del seguro a vacunar", "Regina faltó y los del DIF ya saben", "Regina faltó y las del comité avisaron", "Regina faltó y los del DIF vinieron a verla",
  ])("el comentario de «%s» no impide anotar la falta", (text) => {
    const [absent, , , local] = results(text);
    expect([absent, local]).toEqual([true, true]);
  });

  it("lo hizo o llegó «con su hermano» también se anota", () => {
    expect(results("Bruno llegó tarde, venía con su hermano")).toEqual([false, true, false, true]);
    expect(results("Regina no hizo el anexo 1, lo hizo con su hermana").slice(1)).toEqual([true, true]);
  });

  // «Los hermanos» y «la niña» abren otra parte de la frase: a Bruno no le toca lo de Regina.
  it.each<[string, GroupDecision]>([
    ["Faltó Regina, los hermanos Bruno y Mateo llegaron tarde", of(out, "A2")],
    ["Faltó Regina, los hermanos Bruno y Mateo sí vinieron", of(out, "A2")],
    ["Vino Regina, los gemelos Bruno y Mateo faltaron", of(here, "A2")],
    ["Llegó tarde Regina, los hermanos Bruno y Mateo faltaron", of(late, "A2")],
    ["Faltó Regina, la niña Ximena y Bruno llegaron tarde", of(out, "A2")],
    ["Faltó Regina, nadie avisó, Bruno sí", of(here, "A2")],
    ["Regina no trajo el anexo 1, nadie avisó, Bruno sí", of(annex("entregaron"), "A2")],
    ["Vinieron todos menos Regina y Bruno, los dos llegaron tarde", of(out, "A1")],
    ["Todos menos Regina y Bruno, los dos faltaron", of(here, "A1", "A2")],
    ["Regina faltó los hermanos Bruno y Mateo llegaron tarde", of(out, "A2")],
    ["Regina no vino el niño Bruno sí vino", of(out, "A2")],
    ["Regina vino los hermanos Bruno y Mateo faltaron", of(here, "A2")],
  ])("«%s» no guarda lo contrario", (text, wrong) => {
    const repo = new MemoryGroupRepository(buildGroupState());
    const before = structuredClone(repo.snapshot());
    expect(runDecision(wrong, text, maskStudents(text, before.students), repo, DEFAULT_PRINTER_PREFS)!.turn.payload.kind).toBe("limits");
    expect(repo.snapshot()).toEqual(before);
  });

  it.each(["Regina faltó el niño Bruno llegó tarde", "Hoy Regina faltó el niño Bruno llegó tarde", "Regina faltó la niña Ximena llegó tarde", "El 5 faltó el niño Bruno llegó tarde"])(
    "dictado sin coma y sin IA, «%s» se pregunta",
    (text) => expect(results(text).at(-1)).toBe(false),
  );

  it.each([
    "Faltaron Bruno y Kevin", "Bruno y Kevin faltaron", "Kevin y Bruno faltaron", "Faltaron Kevin y Bruno", "Faltaron Bruno, Kevin", "Faltaron Bruno y kevin", "Faltó Bruno y Kevin Uc no vino",
    "Todos hicieron las preguntas del anexo 1 menos la 5", "Bruno faltó el 2 bloque", "Bruno faltó a la 2 sesión", "Faltó el ejercicio #5",
    "Quítale el retardo a Bruno", "Luna, quita el retardo de Bruno",
    "Hoy faltaron Kevin y Bruno", "Buenos días, faltaron Kevin y Bruno", "Faltaron: Kevin y Bruno", "Faltaron Kevin, Bruno", "Faltaron Bruno y Kevin por gripa",
    "Faltaron Bruno y Kevin porque están enfermos", "Faltaron Bruno y Kevin a clase", "Bruno faltó y Kevin también", "Bruno no vino, Kevin tampoco", "Kevin faltó y Bruno también",
    "Bruno y kevin no vinieron", "bruno y kevin faltaron", "Faltaron Bruno, Regina y kevin", "FALTARON BRUNO Y KEVIN", "Llegaron tarde Kevin y Bruno", "El anexo 1 no lo trajeron Kevin y Bruno",
    "Puedes quitarle el retardo a Bruno", "Hay que quitarle el retardo a Bruno", "Hoy quítale el retardo a Bruno", "A Bruno quítale el retardo", "Le quité el retardo a Bruno", "No le pongas retardo a Bruno",
    "Faltó el libro #5",
    "Quítale el retardo a Bruno y ponle falta", "Quita el retardo a Bruno, ponle falta", "Quítale el retardo a Bruno, faltó", "No le pongas retardo a Bruno, faltó", "Faltaron Bruno y Aarón", "Faltó Bruno y el número 8 hoy cumple años",
  ])("sin IA, «%s» no anota a quien no toca", (text) => {
    const repo = new MemoryGroupRepository(buildGroupState());
    const before = structuredClone(repo.snapshot());
    expect(runLocalCommand(text, repo, DEFAULT_PRINTER_PREFS).turn.payload.kind).toBe("limits");
    expect(repo.snapshot()).toEqual(before);
  });

  it.each(["Faltó Bruno. Gracias", "Faltó Bruno, Luna", "Faltó Bruno, Saludos", "Faltó Bruno porque Kevin lo empujó", "Hoy Bruno faltó y Marta avisó", "Faltaron Bruno y el 8 hoy", "Faltaron Bruno y Regina",
    "Faltó Bruno, Marta vino por la tarea", "Faltó Bruno, Doña Rosa vino a avisar", "Faltó Bruno y Marta no avisó", "Faltó Bruno y Rosa, su mamá, me avisó",
    "Bruno, También faltó", "Faltó Bruno, También faltó Regina", "Bruno, Faltó hoy", "Bruno, Retardo", "Faltó Bruno, Enfermo", "Faltó Bruno, Gripa", "Faltó Bruno, Maestra",
    "Bruno faltó, vino la mamá de Bruno a avisar", "La mamá de Bruno vino, Bruno faltó", "Regina no trajo el anexo 1, vino la mamá de Bruno",
    "Todos trajeron las hojas del anexo 1 menos el 5", "Bruno llegó tarde y hizo el ejercicio 5", "Bruno faltó, sus papás no vinieron", "Quítale la falta a Bruno, llegó tarde",
    "Bruno faltó, no lo trajeron", "Bruno faltó porque no lo trajeron", "Bruno faltó, no me trajeron justificante", "Bruno faltó, no llegaron por él", "Bruno llegó tarde porque llegaron tarde por él",
    "Bruno faltó, mamá y papá no vinieron", "Bruno no trajo el anexo 1, no me lo entregaron", "Bruno faltó, los demás no faltaron", "Bruno faltó, mañana también", "Faltó Bruno, antier también",
    "Bruno faltó, avisó también", "Bruno faltó, justificó también", "Faltaron Bruno y Regina y listo", "Faltaron Bruno y Regina y justificaron", "Faltaron Bruno y Regina y llamaron por teléfono", "Faltó el estudiante #5"])(
    "sin IA, «%s» se sigue anotando",
    (text) => expect(runLocalCommand(text, new MemoryGroupRepository(buildGroupState()), DEFAULT_PRINTER_PREFS).turn.payload.kind).not.toBe("limits"),
  );

  it("«Quítale el retardo a Bruno» no se lo pone aunque la IA lo proponga", () => {
    expect(results("Quítale el retardo a Bruno").slice(0, 2)).toEqual([false, false]);
    expect(results("Quita la falta de Bruno, llegó tarde").slice(0, 2)).toEqual([false, true]);
  });

  it("«Llegaron el 9 y Regina tarde» sólo es un retardo", () => {
    expect(results("Llegaron el 9 y Regina tarde").slice(0, 3)).toEqual([false, true, false]);
  });
});
