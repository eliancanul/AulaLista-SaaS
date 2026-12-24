import { expect, it } from "vitest";
import { enrolledOn, type AttendanceStatus } from "../src/acenta/grupo";
import { TODAY, buildGroupState } from "../src/acenta/grupo/demo";
import { displayFirstName } from "../src/acenta/luna/lunaEngine";
import { answerAttendance } from "../src/acenta/luna/attendanceQuestion";

const base = buildGroupState();
const people = base.students.filter((s) => enrolledOn(s, TODAY));
const single = people.filter((s) => people.filter((o) => o.name.includes(displayFirstName(s))).length === 1);
const [a, b] = single as [(typeof people)[0], (typeof people)[0]];
const A = displayFirstName(a);
const B = displayFirstName(b);

const state = (marks: [string, AttendanceStatus][], taken = true) => ({
  ...structuredClone(base),
  attendance: marks.map(([studentId, status]) => ({ studentId, date: TODAY, status, present: status !== "absent" })),
  attendanceTaken: taken ? [TODAY] : [],
});
const ask = (text: string, s: ReturnType<typeof state>) => answerAttendance(text, s)?.assistantText;

it("contesta de un alumno con lo que dice la lista", () => {
  const s = state([[a.id, "absent"]]);
  for (const text of [`¿Faltó ${A}?`, `¿${A} vino hoy?`, `Oye Luna, ¿faltó ${A} hoy?`, `¿Faltó el ${a.listNumber}?`, `falto ${A}?`])
    expect(ask(text, s), text).toContain(`${A} faltó el`);
  expect(ask(`¿Faltó ${B}?`, s)).toContain(`${B} sí vino el`);
  expect(ask(`¿Llegó tarde ${B}?`, state([[b.id, "late"]]))).toContain(`${B} llegó tarde el`);
});

it("sin lista de ese día lo dice en vez de suponer que vino", () => {
  expect(ask(`¿Faltó ${A}?`, state([], false))).toContain("Todavía no pasas lista");
  expect(ask("¿Quién faltó hoy?", state([], false))).toContain("Todavía no pasas lista");
  expect(ask("¿Quién faltó hoy?", state([[b.id, "present"], [a.id, "late"]], false))).toContain("no hay faltas anotadas");
});

it("contesta quién faltó", () => {
  const text = ask("¿Quiénes faltaron hoy?", state([[a.id, "absent"], [b.id, "absent"]]))!;
  expect(text).toContain("faltaron 2:");
  expect(text).toContain(A);
  expect(text).toContain(B);
  expect(ask("quién faltó", state([]))).toContain("no faltó nadie");
});

it("no toma una orden ni otra pregunta por esta consulta", () => {
  const s = state([]);
  for (const text of [`Faltó ${A}`, `Hoy faltaron ${A} y ${B}`, `¿Faltó ${A} o ${B}?`, `¿Faltó ${A} el lunes?`, "¿Quién lleva más faltas?", "¿Quién no trajo el anexo 1?", `¿A ${A} le faltó el anexo 1?`])
    expect(answerAttendance(text, s), text).toBeNull();
});
