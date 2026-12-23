/**
 * Frases de todos los días que hablan del grupo y de Regina, con lo que pasó con ella. Cada una se cruza
 * con todas las decisiones posibles: sólo la correcta se guarda; con otra, se pregunta.
 */
import { describe, expect, it } from "vitest";
import { MemoryGroupRepository, TODAY, buildGroupState } from "../src/acenta/grupo/demo";
import { DEFAULT_PRINTER_PREFS, maskStudents, runDecision, type GroupDecision } from "../src/acenta/luna";

const PHRASES = {
  "faltó": [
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
    "Todos llegaron temprano, Regina llegó tarde",
    "Todos a tiempo menos Regina que llegó tarde",
    "Llegó tarde Regina, todos los demás a tiempo",
    "Todos puntuales, Regina con retardo",
  ],
  "vino o entregó": [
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
