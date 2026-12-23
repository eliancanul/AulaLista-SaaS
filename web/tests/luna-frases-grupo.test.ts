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
  ],
  "llegó tarde": [
    "A Regina se le hizo tarde, los demás todos a tiempo",
    "Nadie llegó tarde, sólo Regina",
    "Todos llegaron temprano, Regina llegó tarde",
    "Todos a tiempo menos Regina que llegó tarde",
    "Llegó tarde Regina, todos los demás a tiempo",
    "Todos puntuales, Regina con retardo",
  ],
  "vino o entregó": [
    "Vinieron todos, Regina también",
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
