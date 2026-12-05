import { describe, expect, it } from "vitest";
import {
  annexCompliance, annexDayTally, annexWeeks, attendanceTotals, classDaysIn, fieldAverages, instrumentTable,
  isClassDay, monthRange, monthlyDelivery, nextClassDay, periodOf, previousClassDay,
  type Annex, type AnnexMark, type Attendance, type Grade, type Instrument, type SchoolYear, type Student,
} from "../src/acenta/grupo/model";
import { MemoryGroupRepository } from "../src/acenta/grupo/store";
import { buildGroupState, schoolYear as fixtureYear } from "./mi-grupo-fixtures";

const sy = (): SchoolYear => ({
  id: "sy", label: "2026–2027", start: "2026-08-31", end: "2027-07-16", status: "active",
  periods: [
    { n: 1, start: "2026-08-31", end: "2026-11-27" },
    { n: 2, start: "2026-11-30", end: "2027-03-12" },
    { n: 3, start: "2027-03-15", end: "2027-07-16" },
  ],
  nonClassDays: [{ date: "2026-12-18", reason: "cte" }, { date: "2026-12-21", reason: "vacation" }],
});
const student = (id: string, n: number, extra: Partial<Student> = {}): Student =>
  ({ id, groupId: "g", listNumber: n, name: `Apellido ${n}, Nombre`, joinedOn: "2026-08-31", ...extra });

describe("ciclo escolar", () => {
  it("periodOf asigna cada fecha a su trimestre", () => {
    expect(periodOf("2026-11-27", sy())?.n).toBe(1);
    expect(periodOf("2026-12-03", sy())?.n).toBe(2);
    expect(periodOf("2027-04-01", sy())?.n).toBe(3);
    expect(periodOf("2026-08-01", sy())).toBeNull();
  });
  it("isClassDay excluye fines de semana, días sin clase y fechas fuera del ciclo", () => {
    expect(isClassDay("2026-12-03", sy())).toBe(true);
    expect(isClassDay("2026-12-05", sy())).toBe(false); // sábado
    expect(isClassDay("2026-12-18", sy())).toBe(false); // CTE
    expect(isClassDay("2026-08-28", sy())).toBe(false); // antes del ciclo
  });
  it("classDaysIn cuenta solo días de clase del rango", () => {
    expect(classDaysIn({ start: "2026-12-01", end: "2026-12-04" }, sy())).toEqual(["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]);
    expect(classDaysIn(monthRange("2026-12"), sy())).toHaveLength(21); // 23 hábiles − CTE 18 − vacaciones 21
  });
  it("navega entre días capturables saltando días sin clase", () => {
    expect(nextClassDay("2026-12-17", sy(), "2026-12-31")).toBe("2026-12-22");
    expect(previousClassDay("2026-12-07", sy())).toBe("2026-12-04");
    expect(nextClassDay("2026-12-03", sy(), "2026-12-03")).toBeNull();
  });
  it("mover la fecha fin de un trimestre reasigna registros sin tocar los datos", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    const before = repo.snapshot().attendance;
    const date = "2026-11-30";
    expect(periodOf(date, repo.snapshot().schoolYear)?.n).toBe(2);
    repo.updatePeriod(1, "2026-08-31", "2026-12-04");
    expect(periodOf(date, repo.snapshot().schoolYear)?.n).toBe(1);
    expect(repo.snapshot().attendance).toEqual(before);
  });
  it("un día sin clase no altera los porcentajes", () => {
    const students = [student("a", 1)];
    const range = { start: "2026-12-14", end: "2026-12-18" };
    const attendance: Attendance[] = [{ studentId: "a", date: "2026-12-18", present: false }];
    const totals = attendanceTotals(students, attendance, range, sy());
    expect(totals.classDays).toBe(4);
    expect(totals.rows[0]).toMatchObject({ days: 4, present: 4, absent: 0, rate: 1 });
  });
});

describe("asistencia", () => {
  it("totaliza por alumno y grupo ignorando días fuera del alta y la baja", () => {
    const students = [student("a", 1), student("b", 2, { joinedOn: "2026-12-02" }), student("c", 3, { leftOn: "2026-12-03" })];
    const attendance: Attendance[] = [
      { studentId: "a", date: "2026-12-01", present: false },
      { studentId: "b", date: "2026-12-01", present: false }, // antes de su alta: no cuenta
      { studentId: "c", date: "2026-12-03", present: false }, // después de su baja: no cuenta
    ];
    const t = attendanceTotals(students, attendance, { start: "2026-12-01", end: "2026-12-04" }, sy());
    expect(t.rows.map((r) => [r.days, r.present, r.absent])).toEqual([[4, 3, 1], [3, 3, 0], [2, 2, 0]]);
    expect(t.group).toMatchObject({ present: 8, absent: 1 });
  });
});

describe("anexos", () => {
  const annexes: Annex[] = [
    { id: "x", groupId: "g", date: "2026-12-01", title: "Uno" },
    { id: "y", groupId: "g", date: "2026-12-02", title: "Dos" },
    { id: "z", groupId: "g", date: "2026-12-18", title: "En CTE" },
  ];
  const students = [student("a", 1), student("b", 2)];
  const marks: AnnexMark[] = [
    { annexId: "x", studentId: "a", done: true },
    { annexId: "y", studentId: "a", done: false },
    { annexId: "y", studentId: "b", done: true },
  ];
  const attendance: Attendance[] = [{ studentId: "b", date: "2026-12-01", present: false }];
  it("excluye a quien no asistió: ni cumple ni incumple", () => {
    const { rows } = annexCompliance(students, annexes, marks, attendance, monthRange("2026-12"), sy());
    expect(rows[0]).toMatchObject({ done: 1, notDone: 1, absent: 0, rate: 0.5 });
    expect(rows[1]).toMatchObject({ done: 1, notDone: 0, absent: 1, rate: 1 });
  });
  it("ignora anexos en días sin clase y cuenta pendientes del día", () => {
    expect(annexCompliance(students, annexes, marks, attendance, monthRange("2026-12"), sy()).annexes.map((a) => a.id)).toEqual(["x", "y"]);
    expect(annexDayTally(annexes[0], students, [], attendance)).toMatchObject({ done: 0, notDone: 0, pending: 1, absent: 1 });
  });
  it("el resumen tiene una fila por alumno sin importar cuántos anexos haya", () => {
    const many = Array.from({ length: 40 }, (_, i): Annex => ({ id: `m${i}`, groupId: "g", date: "2026-12-01", title: `A${i}` }));
    expect(annexCompliance(students, many, [], [], monthRange("2026-12"), sy()).rows).toHaveLength(2);
  });
  it("parte la tabla diaria por semanas lunes–viernes", () => {
    const weeks = annexWeeks([...annexes, { id: "w", groupId: "g", date: "2026-12-08", title: "Tres" }], monthRange("2026-12"), sy());
    expect(weeks.map((w) => w.start)).toEqual(["2026-11-30", "2026-12-07"]);
    expect(weeks[0].days.map((d) => d.date)).toEqual(["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04"]);
  });
});

describe("instrumentos", () => {
  const rubric: Instrument = { id: "r", groupId: "g", kind: "rubric", title: "R", items: [
    { contentId: "c1", field: "lenguajes" }, { contentId: "c2", field: "lenguajes" }, { contentId: "c3", field: "saberes" }] };
  const students = [student("a", 1), student("b", 2)];
  const grades: Grade[] = [
    { instrumentId: "r", studentId: "a", contentId: "c1", score: 3, date: "2026-12-02" },
    { instrumentId: "r", studentId: "a", contentId: "c2", score: 2, date: "2026-12-02" },
    { instrumentId: "r", studentId: "a", contentId: "c3", score: 1, date: "2026-12-02" },
    { instrumentId: "r", studentId: "b", contentId: "c1", score: 1, date: "2026-12-02" },
  ];
  it("calcula puntaje por alumno, contenido y campo formativo", () => {
    const t = instrumentTable(rubric, students, grades);
    expect(t.fields.map((f) => f.field)).toEqual(["lenguajes", "saberes"]);
    expect(t.rows[0]).toMatchObject({ total: 6, graded: 3, byField: { lenguajes: 2.5, saberes: 1 } });
    expect(t.rows[1]).toMatchObject({ total: 1, graded: 1, byField: { lenguajes: 1, saberes: null } });
    expect(t.contentAverages).toEqual({ c1: 2, c2: 2, c3: 1 });
    expect(t.graded).toBe(1);
  });
  it("la lista de cotejo usa Sí 1 / No 0", () => {
    const checklist: Instrument = { ...rubric, id: "k", kind: "checklist" };
    const t = instrumentTable(checklist, students, [{ instrumentId: "k", studentId: "a", contentId: "c1", score: 0, date: "2026-12-02" }]);
    expect(t.max).toBe(1);
    expect(t.rows[0].scores.c1).toBe(0);
  });
  it("promedia campos formativos solo con rúbricas del rango", () => {
    const avg = fieldAverages(["a", "b"], [rubric], grades, monthRange("2026-12"));
    expect(avg.lenguajes).toBeCloseTo(2);
    expect(fieldAverages(["a"], [rubric], grades, monthRange("2026-11")).lenguajes).toBeNull();
  });
});

describe("entrega del mes", () => {
  it("arma las 5 secciones del mes a partir de los datos", () => {
    const data = buildGroupState();
    const nov = monthlyDelivery(data, "2026-11");
    expect(nov.attendance.classDays).toBe(classDaysIn(monthRange("2026-11"), fixtureYear).length);
    expect(nov.planning).toHaveLength(3);
    expect(nov.instruments.map((t) => t.instrument.id)).toEqual(["i-nov-rubrica", "i-nov-cotejo"]);
    expect(nov.weeks.length).toBeGreaterThanOrEqual(4);
    expect(nov.behavior.every((b) => b.date.startsWith("2026-11"))).toBe(true);
    expect(nov.behavior.map((b) => b.date)).toEqual([...nov.behavior.map((b) => b.date)].sort());
    const dec = monthlyDelivery(data, "2026-12");
    expect(dec.instruments.map((t) => t.instrument.id)).toEqual(["i-dic-rubrica"]);
    expect(dec.status.planning).toBe("empty");
  });
  it("un alumno dado de baja sigue en entregas de meses anteriores pero no en las siguientes", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    repo.withdrawStudent("s05", "2026-12-01");
    const s = repo.snapshot();
    expect(monthlyDelivery(s, "2026-11").students.some((x) => x.id === "s05")).toBe(true);
    expect(monthlyDelivery(s, "2027-01").students.some((x) => x.id === "s05")).toBe(false);
  });
});

describe("almacén en memoria", () => {
  it("«Todos cumplieron» respeta excepciones y excluye ausentes", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    const id = repo.addAnnex("2026-12-03", { title: "Nuevo", subject: "Ciencias" });
    repo.setAnnexMark(id, "s01", false);
    repo.markAllDone(id);
    const marks = repo.snapshot().annexMarks.filter((m) => m.annexId === id);
    expect(marks.find((m) => m.studentId === "s01")?.done).toBe(false);
    expect(marks.some((m) => m.studentId === "s03")).toBe(false); // no asistió hoy
    expect(marks).toHaveLength(27);
  });
  it("un ciclo archivado queda en solo lectura", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    repo.archiveSchoolYear();
    const before = repo.snapshot();
    repo.setAbsent("s01", "2026-12-03", true);
    expect(repo.snapshot()).toBe(before);
  });
  it("la participación no baja de cero", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    repo.bumpParticipation("s99", "2026-12-03", -1);
    expect(repo.snapshot().participation.some((p) => p.studentId === "s99")).toBe(false);
  });
});
