import { describe, expect, it } from "vitest";
import { attendanceStatusOf } from "../src/acenta/grupo";
import { MemoryGroupRepository, TODAY, buildGroupState } from "../src/acenta/grupo/demo";
import {
  DEFAULT_PRINTER_PREFS,
  extractAutocompleteWord,
  normalizeText,
  resolveStudentsInText,
  runLocalCommand,
  runLunaCommand,
  suggestStudents,
} from "../src/acenta/luna";
import { buildImportPlanningTurn } from "../src/acenta/luna/demo-import";

describe("Luna simulada — reglas locales, desambiguación e importación (#151–#154)", () => {
  it("normalizes accents/case and resolves students by given name, surname, and list number", () => {
    expect(normalizeText("Sofía · Llegó")).toBe("sofia · llego");
    const repo = new MemoryGroupRepository(buildGroupState());
    const state = repo.snapshot();

    // List numbers (#1, #19) and surnames without accents
    const byNum = resolveStudentsInText("Hoy faltaron #1 y n.º 19", state, {
      mode: "absent",
      date: TODAY,
    });
    expect(byNum.resolved.map((r) => r.studentId)).toHaveLength(2);
    expect(byNum.resolved.every((r) => !r.ambiguous)).toBe(true);

    const bySurname = resolveStudentsInText("Faltaron Beltran y Dominguez", state, {
      mode: "absent",
      date: TODAY,
    });
    expect(bySurname.resolved).toHaveLength(2);
  });

  it("auto-disambiguates «Sofía» without asking confirmation (Decision 9) using context", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    const sofias = repo.snapshot().students.filter((s) => normalizeText(s.name).includes("sofia"));
    expect(sofias).toHaveLength(2); // #3 Ana Sofía & #19 Sofía

    // Ensure #3 is already absent -> saying "faltó sofia" contextually picks #19 automatically!
    repo.setAttendanceStatus(sofias[0]!.id, TODAY, "absent");
    repo.setAttendanceStatus(sofias[1]!.id, TODAY, "present");

    const res = runLunaCommand("Hoy falto sofia", repo, DEFAULT_PRINTER_PREFS);
    expect(res.turn.status).toBe("suggestion");
    expect(res.turn.hasDirectControls).toBe(true);
    expect(res.turn.payload.kind).toBe("attendance");
    if (res.turn.payload.kind === "attendance") {
      expect(res.turn.payload.disambiguations).toHaveLength(1);
      expect(res.turn.payload.disambiguations[0]!.chosenId).toBe(sofias[1]!.id);
      expect(res.turn.payload.disambiguations[0]!.candidates).toEqual(sofias.map((s) => s.id));
    }
    // Applied immediately in repository (no confirmation needed)
    expect(attendanceStatusOf(repo.snapshot().attendance, sofias[1]!.id, TODAY)).toBe("absent");
  });

  it("handles attendance absences, late arrival, and present corrections", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    const mateo = repo.snapshot().students.find((s) => s.name.includes("Mateo"))!;
    const ximena = repo.snapshot().students.find((s) => s.name.includes("Ximena"))!;

    const r1 = runLunaCommand("Hoy faltaron Mateo y Ximena", repo, DEFAULT_PRINTER_PREFS);
    expect(r1.turn.status).toBe("saved");
    // «Hoy faltaron…»: el resto queda presente, así que la lista del día queda cerrada.
    expect(repo.snapshot().attendanceTaken).toContain(TODAY);
    expect(attendanceStatusOf(repo.snapshot().attendance, mateo.id, TODAY)).toBe("absent");
    expect(attendanceStatusOf(repo.snapshot().attendance, ximena.id, TODAY)).toBe("absent");

    const r2 = runLunaCommand("Mateo sí vino", repo, DEFAULT_PRINTER_PREFS);
    expect(r2.replacesKind).toBe("attendance");
    expect(r2.turn.status).toBe("corrected");
    expect(attendanceStatusOf(repo.snapshot().attendance, mateo.id, TODAY)).toBe("present");
    expect(attendanceStatusOf(repo.snapshot().attendance, ximena.id, TODAY)).toBe("absent");

    const r3 = runLunaCommand("Mateo llegó tarde", repo, DEFAULT_PRINTER_PREFS);
    expect(r3.turn.status).toBe("saved");
    expect(attendanceStatusOf(repo.snapshot().attendance, mateo.id, TODAY)).toBe("late");
  });

  it("handles annexes, rubric, checklist (default yes only when asked), and rating scale", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    const paula = repo.snapshot().students.find((s) => s.name.includes("Paula"))!;

    const a1 = runLunaCommand("El anexo 10 no lo hicieron Diego y Paula", repo, DEFAULT_PRINTER_PREFS);
    expect(a1.turn.payload.kind).toBe("annex");
    if (a1.turn.payload.kind === "annex") {
      const annexId = a1.turn.payload.annexId;
      const mark = repo.snapshot().annexMarks.find(
        (m) => m.annexId === annexId && m.studentId === paula.id,
      );
      expect(mark?.done).toBe(false);
    }

    const a2 = runLunaCommand("Paula sí lo entregó", repo, DEFAULT_PRINTER_PREFS);
    expect(a2.replacesKind).toBe("annex");
    expect(a2.turn.status).toBe("corrected");

    const rub = runLunaCommand("Califica el periódico mural", repo, DEFAULT_PRINTER_PREFS);
    expect(rub.turn.payload.kind).toBe("instrument");
    if (rub.turn.payload.kind === "instrument") {
      expect(rub.turn.payload.instrumentKind).toBe("rubric");
    }

    const chk = runLocalCommand("Lista de cotejo: todo en sí, menos Diego", repo, DEFAULT_PRINTER_PREFS);
    expect(chk.turn.payload.kind).toBe("instrument");
    if (chk.turn.payload.kind === "instrument") {
      expect(chk.turn.payload.instrumentKind).toBe("checklist");
      expect(chk.turn.payload.defaultedYes).toBe(true);
    }

    const scl = runLunaCommand("Escala valorativa del trabajo en equipo de la rampa", repo, DEFAULT_PRINTER_PREFS);
    expect(scl.turn.payload.kind).toBe("instrument");
    if (scl.turn.payload.kind === "instrument") {
      expect(scl.turn.payload.instrumentKind).toBe("scale");
    }
  });

  it("answers absence queries without USAER/BAP and applies printer settings immediately (Decision 9)", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    const q = runLunaCommand("¿Quién lleva más faltas?", repo, DEFAULT_PRINTER_PREFS);
    expect(q.turn.status).toBe("query");
    expect(q.turn.payload.kind).toBe("query");
    const serialized = JSON.stringify(q.turn);
    expect(serialized).not.toMatch(/usaer|bap/i);
    if (q.turn.payload.kind === "query") {
      expect(q.turn.payload.thresholdPct).toBe(80);
      expect(q.turn.payload.source).toMatch(/Bitácora/i);
    }

    const s = runLunaCommand("2 copias, a las 7", repo, DEFAULT_PRINTER_PREFS);
    expect(s.turn.status).toBe("suggestion");
    expect(s.nextPrinter).toEqual({ copies: 2, time: "07:00", duplex: true });
    expect(s.turn.undoPrinterSnapshot).toEqual(DEFAULT_PRINTER_PREFS);
  });

  it("returns honest limits for external messaging and grade auto-conversion", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    const wa = runLunaCommand("Manda un WhatsApp a los papás de Mateo", repo, DEFAULT_PRINTER_PREFS);
    expect(wa.turn.payload.kind).toBe("limits");
    expect(wa.turn.assistantText).toMatch(/no puedo enviar/i);

    const conv = runLunaCommand("Convierte las calificaciones a boleta automáticamente", repo, DEFAULT_PRINTER_PREFS);
    expect(conv.turn.payload.kind).toBe("limits");
    expect(conv.turn.assistantText).toMatch(/5–10/);
  });

  it("handles all Importar planeación scenarios (importar/01–07) respecting schoolYear non-class days", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    // Mark Dec 18 as CTE so calendar collision moves it to previous class day (Dec 17)
    repo.setNonClassDay("2026-12-18", "cte", "CTE");
    const state = repo.snapshot();

    const col = buildImportPlanningTurn(state, "calendar-collision", "Planeación.pdf", null, state);
    expect(col.status).toBe("suggestion");
    expect(col.hasDirectControls).toBe(false); // allows 8 s Deshacer
    if (col.payload.kind === "import") {
      const sig = col.payload.projects[2]!.signals[0]!;
      expect(sig.kind).toBe("calendar-collision");
      expect(sig.appliedDate).toBe("2026-12-17");
    }

    const bad = buildImportPlanningTurn(state, "unreadable", "Cronograma escaneado.jpg", null, state);
    expect(bad.status).toBe("pending");
    if (bad.payload.kind === "import") {
      expect(bad.payload.projects).toHaveLength(0);
      expect(bad.payload.errorSummary).toMatch(/3 títulos/);
    }

    const v2 = buildImportPlanningTurn(state, "new-version", "Planeación v2.pdf", null, state);
    expect(v2.status).toBe("corrected");
    if (v2.payload.kind === "import") {
      expect(v2.payload.changesCount).toBe(2);
    }
  });

  it("suggests students for composer Tab autocomplete", () => {
    const state = buildGroupState();
    const word = extractAutocompleteWord("Hoy faltaron Mateo y Xi");
    expect(word).toEqual({ word: "Xi", start: 21 });
    const matches = suggestStudents(word!.word, state.students, TODAY);
    expect(matches.some((s) => s.name.includes("Ximena"))).toBe(true);
  });

  it("captures Luna attendance on the previous class day when today is a weekend", () => {
    const state = buildGroupState();
    state.today = "2026-12-12"; // Saturday
    const repo = new MemoryGroupRepository(state);
    const mateo = repo.snapshot().students.find((s) => s.name.includes("Mateo"))!;

    const res = runLunaCommand("Hoy faltó Mateo", repo, DEFAULT_PRINTER_PREFS);
    expect(res.turn.payload.kind).toBe("attendance");
    if (res.turn.payload.kind === "attendance") {
      expect(res.turn.payload.date).toBe("2026-12-11"); // Friday
    }
    expect(attendanceStatusOf(repo.snapshot().attendance, mateo.id, "2026-12-11")).toBe("absent");
  });
});
