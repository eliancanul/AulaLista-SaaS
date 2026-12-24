import { expect, it } from "vitest";
import { addDays, enrolledOn, isClassDay, type AttendanceStatus } from "../src/acenta/grupo";
import { MemoryGroupRepository, TODAY, buildGroupState } from "../src/acenta/grupo/demo";
import { displayFirstName } from "../src/acenta/luna/lunaEngine";
import { DEFAULT_PRINTER_PREFS, runLocalCommand } from "../src/acenta/luna";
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

it("contesta de varios a la vez y no calla al que no encontró", () => {
  const s = state([[a.id, "absent"], [b.id, "late"]]);
  for (const text of [`¿Faltaron ${A} y ${B}?`, `¿Faltaron ${A} y el ${b.listNumber}?`, `¿Vinieron ${A}, ${B}?`]) {
    expect(ask(text, s), text).toContain(`${A} faltó el`);
    expect(ask(text, s), text).toContain(`${B} llegó tarde el`);
  }
  for (const text of [`¿Faltó la ${a.listNumber}?`, `¿Faltó el #${a.listNumber}?`, `¿Faltó el número ${a.listNumber}?`])
    expect(ask(text, s), text).toContain(`${A} faltó el`);
  expect(ask(`¿Faltaron ${A} y el 99?`, s)).toContain("No encontré");
});

it("«¿quién llegó tarde?» habla de los retardos, no de las faltas", () => {
  const text = ask("¿Quién llegó tarde hoy?", state([[a.id, "absent"], [b.id, "late"]]))!;
  expect(text).toContain(`llegó tarde ${B}.`);
  expect(text).not.toContain(A);
  expect(ask("¿Quiénes llegaron tarde?", state([[a.id, "absent"]]))).toContain("nadie llegó tarde");
  expect(ask("¿Quién llegó tarde?", state([[a.id, "absent"]], false))).toContain("no hay retardos anotados");
});

it("con dos del mismo nombre dice el número de lista", () => {
  const s = state([[a.id, "absent"]]);
  const twin = { ...s.students.find((x) => x.id === a.id)!, id: "otra", listNumber: 77 };
  s.students.push(twin);
  expect(ask("¿Quién faltó?", s)).toContain(`${A} (#${a.listNumber})`);
  expect(ask(`¿Faltó ${A}?`, s)).toContain(`${A} (#77) sí vino`);
});

it("no cuenta a quien ya se dio de baja", () => {
  const s = state([[a.id, "absent"]]);
  Object.assign(s.students.find((x) => x.id === a.id)!, { leftOn: TODAY });
  expect(ask("¿Quién faltó?", s)).not.toContain(A);
  expect(ask(`¿Faltó ${A}?`, s)).toContain("No encontré");
});

it("«ayer» consulta el día anterior", () => {
  const s = state([]);
  const yesterday = addDays(TODAY, -1);
  s.attendance = [{ studentId: a.id, date: yesterday, status: "absent", present: false }];
  s.attendanceTaken = [yesterday];
  const said = isClassDay(yesterday, s.schoolYear) ? `${A} faltó el` : "no fue día de clase";
  expect(ask(`¿Faltó ${A} ayer?`, s)).toContain(said);
  expect(ask(`¿Faltó ${A} hoy?`, s)).toContain("Todavía no pasas lista");
});

it("sin ciclo escolar lo dice, en vez de que no hubo clase", () => {
  const s = state([]);
  Object.assign(s.schoolYear, { start: "", end: "" });
  expect(ask("¿Quién faltó hoy?", s)).toContain("no configuras el ciclo escolar");
});

it.each([`¿Faltó ${A} o ${B}?`, `¿Faltó ${A} por la lluvia?`, `¿${A} sí vino a clases?`, `¿Llegó tarde ${A} otra vez?`, `¿Vino ${A}? `, `Faltó ${A}?`,
  `¿Me puedes decir si faltó ${A}?`, `¿Podrías revisar si faltó ${A}?`, `¿Ya anotaste que faltó ${A}?`, `¿Quedó registrado que faltó ${A}?`,
  `¿Faltaron ${A} y Marcos?`, `¿Faltó ${A} Ponce?`, `¿Faltó ${A}? Gracias`, `¿Faltó ${A}? 😊`, `¿Faltó ${A}? ¿Faltó ${B}?`, `¿Puedes anotar si faltó ${A}?`, `Hoy trabajamos bien. ¿Faltó ${A}?`,
  `¿Faltó el ${a.listNumber} de la lista?`, `¿El ${a.listNumber} de la lista llegó tarde?`, `¿No trajo el anexo 1 el ${a.listNumber} de la lista?`,
  `${A}, ¿trajo el anexo 1?`, `${A}, ¿no trajo el anexo 1?`, `${A}, ¿vino o no vino?`, `Oye y ${A}, ¿llegó tarde?`, `${A}, vino?`, `Faltó ${A}, ${B}?`,
  `${A}, ¿terminó el anexo 1?`, `${A}, ¿cumplió con el anexo 1?`, `${A}, ¿tiene el anexo 1?`, `${A}, ¿debe el anexo 1?`, `${A}, ¿y el anexo 1?`, `${A}, ¿tiene retardo?`, `${A}, ¿retardo?`,
  `Faltó ${A}, sí o no?`, `Faltó ${A}, me puedes decir?`, `Faltó ${A}, ¿sí o no?`, `Faltó ${A}, ¿me puedes decir?`, `Faltó ${A}, ¿verdad?`, `Faltó ${A}, verdad?`, `Faltó ${A}. ¿Y ${B}?`, `Faltó ${A}. ¿Quién más faltó?`, `Faltó ${A}, ¿o llegó tarde?`])(
  "sin IA, «%s» no anota nada",
  (text) => {
    const repo = new MemoryGroupRepository(buildGroupState());
    const before = repo.snapshot();
    runLocalCommand(text, repo, DEFAULT_PRINTER_PREFS);
    expect(repo.snapshot().attendance).toEqual(before.attendance);
    expect(repo.snapshot().annexMarks).toEqual(before.annexMarks);
  },
);

it.each([`¿Puedes anotar que faltó ${A}?`, `¿Me anotas que faltó ${A}?`, `¿Podrías por favor anotar que faltó ${A}?`, `¿Me ayudas a anotar que faltó ${A}?`, `Hoy faltó ${A}, ok?`, `Faltó ${A}, lo anotas?`, `Hoy faltó ${A}, me ayudas con una lectura?`, `Faltó ${A}. ¿Ya llegó el oficio?`, `Faltó ${A}. ¿Qué se hizo ayer?`, `Faltó ${A}. ¿La junta es el 5 de marzo?`, `¿Cómo estás? Hoy faltó ${A}`, `¿Le puedes poner retardo a ${A}?`, `Faltó ${A}. ¿Me ayudas con una lectura?`, `Hoy faltó ${A}, ¿ok?`, `Faltó ${A}, ¿lo guardas?`, `Hoy faltaron ${A} y ${B}. ¿Qué hago mañana?`])(
  "sin IA, «%s» sí se guarda",
  (text) => {
    const repo = new MemoryGroupRepository(buildGroupState());
    const { turn } = runLocalCommand(text, repo, DEFAULT_PRINTER_PREFS);
    expect(turn.payload.kind).toBe("attendance");
  },
);

it("no toma una orden ni otra pregunta por esta consulta", () => {
  const s = state([]);
  for (const text of [`Faltó ${A}`, `Hoy faltaron ${A} y ${B}`, `¿Faltó ${A} o ${B}?`, `¿Faltó ${A} el lunes?`, "¿Faltaron 3 hoy?", "¿Vinieron 20?", "¿Llegaron 25 hoy?", "¿Vinieron el 20?", "¿Quién lleva más faltas?", "¿Quién no trajo el anexo 1?", `¿A ${A} le faltó el anexo 1?`])
    expect(answerAttendance(text, s), text).toBeNull();
});
