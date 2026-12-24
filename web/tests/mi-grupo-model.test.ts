import { describe, expect, it } from "vitest";
import {
  attendanceMarkOf,
  attendanceStatusOf,
  attendanceTotals,
  canSaveUsaerBap,
  classDaysIn,
  fieldAverages,
  absenceIndex,
  isClassDay,
  lateIndex,
  monthRange,
  monthlyDelivery,
  periodOf,
  recordsOnNonClassDays,
} from "../src/acenta/grupo";
import { MemoryGroupRepository, TODAY, buildGroupState } from "../src/acenta/grupo/demo";

describe("Mi grupo — modelo, ciclo escolar (#158) y pantallas (#159)", () => {
  it("calculates class days, trimestres, and preserves flagged records when marking a day non-class", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    const initial = repo.snapshot();
    expect(isClassDay(TODAY, initial.schoolYear)).toBe(true);
    expect(periodOf(TODAY, initial.schoolYear)?.n).toBe(2);

    const decRange = { start: "2026-12-01", end: TODAY };
    const beforeCount = classDaysIn(decRange, initial.schoolYear).length;
    expect(beforeCount).toBeGreaterThan(0);

    // Mark TODAY as CTE (a day that already has attendance & annex records)
    repo.setNonClassDay(TODAY, "cte", "CTE extraordinario");
    const after = repo.snapshot();
    expect(isClassDay(TODAY, after.schoolYear)).toBe(false);
    expect(classDaysIn(decRange, after.schoolYear).length).toBe(beforeCount - 1);

    // Existing records are NOT deleted — they are flagged so the teacher can review them
    const flagged = recordsOnNonClassDays(after);
    const todayFlag = flagged.find((f) => f.date === TODAY);
    expect(todayFlag).toBeDefined();
    expect(todayFlag!.reason).toBe("cte");
    expect(todayFlag!.total).toBeGreaterThan(0);
    expect(after.attendance.some((r) => r.date === TODAY)).toBe(true);
  });

  it("enforces cycle-end guard on USAER/BAP and clears USAER/BAP on cycle archive", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    const first = repo.snapshot().students[0]!;
    expect(canSaveUsaerBap(repo.snapshot().schoolYear)).toBe(true);

    // Clear cycle end date -> USAER/BAP must not be saved
    repo.updateSchoolYearBounds(repo.snapshot().schoolYear.start, "");
    expect(canSaveUsaerBap(repo.snapshot().schoolYear)).toBe(false);
    const blocked = repo.updateStudentProfile(first.id, { usaerBap: "USAER · Apoyo en lectura" });
    expect(blocked.ok).toBe(false);

    // Restore end date -> USAER/BAP saves cleanly
    repo.updateSchoolYearBounds("2026-08-31", "2027-07-16");
    const allowed = repo.updateStudentProfile(first.id, { usaerBap: "USAER · Apoyo en lectura" });
    expect(allowed.ok).toBe(true);
    expect(repo.snapshot().students.find((s) => s.id === first.id)?.usaerBap).toBe(
      "USAER · Apoyo en lectura",
    );

    // Archiving the cycle clears USAER/BAP fields (decision 8) and locks read-only
    repo.archiveSchoolYear();
    const archived = repo.snapshot();
    expect(archived.schoolYear.status).toBe("archived");
    expect(repo.readOnly()).toBe(true);
    expect(archived.students.every((s) => !s.usaerBap)).toBe(true);
  });

  it("supports 3-state attendance (present, absent, late) where late counts as attended", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    const student = repo.snapshot().students[0]!;
    const decRange = { start: "2026-12-01", end: TODAY };

    repo.setAttendanceStatus(student.id, TODAY, "late");
    expect(attendanceStatusOf(repo.snapshot().attendance, student.id, TODAY)).toBe("late");
    const summaryLate = attendanceTotals(repo.snapshot().students, repo.snapshot(), decRange).rows.find((r) => r.studentId === student.id)!;
    expect(summaryLate.late).toBeGreaterThanOrEqual(1);

    repo.setAttendanceStatus(student.id, TODAY, "absent");
    expect(attendanceStatusOf(repo.snapshot().attendance, student.id, TODAY)).toBe("absent");
    const summaryAbsent = attendanceTotals(repo.snapshot().students, repo.snapshot(), decRange).rows.find((r) => r.studentId === student.id)!;
    expect(summaryAbsent.absent).toBe(summaryLate.absent + 1);
    expect(summaryAbsent.present).toBe(summaryLate.present - 1);
  });

  it("supports 4-level rubrics, checklists, and 4-level rating scales without 5-10 auto-conversion", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    const contentId = repo.snapshot().contents[0]!.id;
    const createdId = repo.createInstrument(
      "checklist",
      "Lista de cotejo: mapa de mi comunidad",
      "Mi comunidad en el mapa",
    );
    repo.toggleInstrumentContent(createdId, contentId);

    const student = repo.snapshot().students[0]!;
    repo.setGrade(createdId, student.id, contentId, 2, TODAY);
    expect(
      repo.snapshot().grades.find(
        (g) => g.instrumentId === createdId && g.studentId === student.id && g.contentId === contentId,
      )?.score,
    ).toBe(2);

    // Field averages stay in qualitative 1–4 scale (never auto-converted to 5–10)
    const avgs = fieldAverages(
      repo.snapshot().students.map((s) => s.id),
      repo.snapshot().instruments,
      repo.snapshot().grades,
      monthRange("2026-11"),
    );
    for (const v of Object.values(avgs)) {
      if (v !== null && v !== undefined) {
        expect(v).toBeGreaterThanOrEqual(1);
        expect(v).toBeLessThanOrEqual(4);
      }
    }

    // Snapshot restore works cleanly for Undo/Revert flows
    const beforeUndo = repo.snapshot();
    repo.setGrade(createdId, student.id, contentId, 1, TODAY);
    expect(
      repo.snapshot().grades.find(
        (g) => g.instrumentId === createdId && g.studentId === student.id && g.contentId === contentId,
      )?.score,
    ).toBe(1);
    repo.restore(beforeUndo);
    expect(
      repo.snapshot().grades.find(
        (g) => g.instrumentId === createdId && g.studentId === student.id && g.contentId === contentId,
      )?.score,
    ).toBe(2);
  });

  it("builds monthly delivery cleanly with synthetic group data and zero product branding", () => {
    const state = buildGroupState();
    const delivery = monthlyDelivery(state, "2026-11");
    expect(delivery.attendance.classDays).toBeGreaterThan(0);
    expect(delivery.students).toHaveLength(30);
    expect(delivery.instruments.length).toBeGreaterThanOrEqual(2);

    const serialized = JSON.stringify(delivery);
    expect(serialized).not.toMatch(/acenta|aulalista/i);
  });
});

describe("Asistencia: lista cerrada o abierta", () => {
  it("los días anteriores a hoy vienen cerrados y hoy abierto, con sus faltas anotadas", () => {
    const state = buildGroupState();
    expect(state.attendanceTaken).not.toContain(TODAY);
    expect(state.attendanceTaken).toContain("2026-12-02");
    expect(state.attendanceTaken.every((d) => d < TODAY)).toBe(true);
    const absent = state.students.filter((s) => attendanceMarkOf(state, s.id, TODAY) === "absent");
    expect(absent).toHaveLength(3);
    expect(attendanceMarkOf(state, "s01", TODAY)).toBe("pending");
    expect(attendanceMarkOf(state, "s01", "2026-12-02")).toBe("present");
  });

  it("attendanceMarkOf distingue sin marcar, asistió explícito, falta y retardo", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    repo.setAttendanceStatus("s01", TODAY, "present");
    repo.setAttendanceStatus("s02", TODAY, "late");
    const state = repo.snapshot();
    expect(attendanceMarkOf(state, "s01", TODAY)).toBe("present");
    expect(attendanceMarkOf(state, "s02", TODAY)).toBe("late");
    expect(attendanceMarkOf(state, "s03", TODAY)).toBe("absent");
    expect(attendanceMarkOf(state, "s05", TODAY)).toBe("pending");
  });

  it("una fila «Asistió» explícita no cuenta como falta ni como retardo", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    const before = repo.snapshot();
    const range = { start: "2026-12-01", end: TODAY };
    const totalsBefore = attendanceTotals(before.students, before, range);
    repo.setAttendanceStatus("s01", TODAY, "present");
    repo.setAttendanceStatus("s05", TODAY, "present");
    const after = repo.snapshot();
    expect(after.attendance.filter((r) => r.date === TODAY && r.status === "present")).toHaveLength(2);
    expect(absenceIndex(after.attendance).has(`s01|${TODAY}`)).toBe(false);
    expect(lateIndex(after.attendance).has(`s01|${TODAY}`)).toBe(false);
    const totalsAfter = attendanceTotals(after.students, after, range);
    // La lista de hoy sigue abierta: sólo suman los dos que ya tienen marca.
    const { present, absent, late } = totalsBefore.group;
    expect(totalsAfter.group).toMatchObject({ present: present + 2, absent, late });
    expect(monthlyDelivery(after, "2026-12").attendance.group).toMatchObject({ present: present + 2, absent, late });
  });

  it("un día sin lista no cuenta como asistencia, ni en la pantalla ni en la entrega", () => {
    const base = buildGroupState();
    const none = { ...base, attendance: [], attendanceTaken: [], behavior: [] };
    const range = monthRange("2026-11");
    const totals = attendanceTotals(none.students, none, range);
    expect(totals.classDays).toBeGreaterThan(0);
    expect(totals.group).toEqual({ present: 0, absent: 0, late: 0, rate: null });
    expect(totals.rows.every((r) => r.present === 0 && r.rate === null)).toBe(true);
    expect(monthlyDelivery(none, "2026-11").status).toMatchObject({ attendance: "empty", behavior: "empty" });

    // Una lista cerrada y otro día con una sola falta: 2 de esos días cuentan para quien faltó, 1 para el resto.
    const [first, second] = classDaysIn(range, base.schoolYear);
    const some = {
      ...none,
      attendanceTaken: [first!],
      attendance: [{ studentId: "s01", date: second!, status: "absent" as const, present: false }],
    };
    const rows = new Map(attendanceTotals(some.students, some, range).rows.map((r) => [r.studentId, r]));
    expect(rows.get("s01")).toMatchObject({ days: 2, present: 1, absent: 1, rate: 0.5 });
    expect(rows.get("s02")).toMatchObject({ days: 1, present: 1, absent: 0, rate: 1 });
    expect(monthlyDelivery(some, "2026-11").status.attendance).toBe("partial");
  });

  it("completeAttendance cierra el día, es idempotente y deja lo no marcado como asistió", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    let calls = 0;
    repo.subscribe(() => calls++);
    repo.completeAttendance(TODAY);
    repo.completeAttendance(TODAY);
    const state = repo.snapshot();
    expect(calls).toBe(1);
    expect(state.attendanceTaken.filter((d) => d === TODAY)).toHaveLength(1);
    expect(attendanceMarkOf(state, "s01", TODAY)).toBe("present");
    expect(attendanceMarkOf(state, "s03", TODAY)).toBe("absent");
  });

  it("con la lista cerrada, corregir a «Asistió» quita la fila de excepción", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    repo.completeAttendance(TODAY);
    repo.setAttendanceStatus("s03", TODAY, "present");
    const state = repo.snapshot();
    expect(state.attendance.some((r) => r.studentId === "s03" && r.date === TODAY)).toBe(false);
    expect(attendanceMarkOf(state, "s03", TODAY)).toBe("present");
  });
});
