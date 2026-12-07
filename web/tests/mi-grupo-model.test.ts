import { describe, expect, it } from "vitest";
import {
  attendanceStatusOf,
  attendanceTotals,
  canSaveUsaerBap,
  classDaysIn,
  fieldAverages,
  isClassDay,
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
    const summaryLate = attendanceTotals(
      repo.snapshot().students,
      repo.snapshot().attendance,
      decRange,
      repo.snapshot().schoolYear,
    ).rows.find((r) => r.studentId === student.id)!;
    expect(summaryLate.late).toBeGreaterThanOrEqual(1);

    repo.setAttendanceStatus(student.id, TODAY, "absent");
    expect(attendanceStatusOf(repo.snapshot().attendance, student.id, TODAY)).toBe("absent");
    const summaryAbsent = attendanceTotals(
      repo.snapshot().students,
      repo.snapshot().attendance,
      decRange,
      repo.snapshot().schoolYear,
    ).rows.find((r) => r.studentId === student.id)!;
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
