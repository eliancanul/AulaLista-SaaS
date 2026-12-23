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

  it.each(phrases.filter((p) => p.rest === "presente" && !p.bruno && p.regina !== "presente"))("«$text» sí se guarda con la decisión correcta", ({ text, regina }) => {
    const repo = new MemoryGroupRepository(structuredClone(base));
    runDecision({ kind: "asistencia", estado: regina, todos: false, fecha: TODAY, alumnos: ["A1"], no_encontrados: [] }, text, maskStudents(text, base.students), repo, DEFAULT_PRINTER_PREFS);
    expect(attendanceStatusOf(repo.snapshot().attendance, idOf("Regina"), TODAY)).toBe(STATUS[regina]);
  });
});
