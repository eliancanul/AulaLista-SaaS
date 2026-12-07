import { describe, expect, it, vi } from "vitest";
import { AcentaApi } from "../src/acenta/api";
import {
  HttpGroupRepository,
  type HttpGroupDocument,
} from "../src/acenta/grupo";
import {
  DEFAULT_PRINTER_PREFS,
  createInitialFichaPayload,
  createInitialRezagoPayload,
  rezagoPeriodKey,
  runLunaCommand,
} from "../src/acenta/luna";
import { DocumentFieldDebouncer } from "../src/acenta/luna/document-persistence";
import { json, session } from "./acenta-fixtures";

const GROUP_ID = "33333333-3333-4333-8333-333333333333";
const SCHOOL_ID = "44444444-4444-4444-8444-444444444444";

function makeDoc(): HttpGroupDocument {
  return {
    group: {
      id: GROUP_ID,
      school_id: SCHOOL_ID,
      school: "Primaria Sintética",
      grade: "4.º A",
      name: "",
      revision: 1,
    },
    school_year: {
      group_id: GROUP_ID,
      start_on: "2026-08-31",
      end_on: "2027-07-16",
      status: "active",
      archived_at: null,
      revision: 1,
      periods: [
        { n: 1, start_on: "2026-08-31", end_on: "2026-11-27", revision: 1 },
        { n: 2, start_on: "2026-11-30", end_on: "2027-03-12", revision: 1 },
        { n: 3, start_on: "2027-03-15", end_on: "2027-07-16", revision: 1 },
      ],
      non_class_days: [],
    },
    students: [
      {
        id: "55555555-5555-4555-8555-555555555501",
        group_id: GROUP_ID,
        list_number: 1,
        name: "Acosta Ruiz, Mateo",
        joined_on: "2026-08-31",
        left_on: null,
        voided_at: null,
        sex: "M",
        repeater: false,
        own_name: "si",
        writing_level: { m1: "alfabetico", m2: null, m3: null },
        sisat: { lectura: "esperado", escritura: "esperado", calculo: "esperado" },
        notebooks: "al_dia",
        usaer_bap: null,
        usaer_bap_revision: 0,
        revision: 1,
      },
      {
        id: "55555555-5555-4555-8555-555555555502",
        group_id: GROUP_ID,
        list_number: 2,
        name: "García Ortiz, Ximena",
        joined_on: "2026-08-31",
        left_on: null,
        voided_at: null,
        sex: "F",
        repeater: false,
        own_name: "si",
        writing_level: { m1: "alfabetico", m2: null, m3: null },
        sisat: { lectura: "en_desarrollo", escritura: "esperado", calculo: "esperado" },
        notebooks: "al_dia",
        usaer_bap: null,
        usaer_bap_revision: 0,
        revision: 1,
      },
    ],
    attendance: [],
    attendance_taken: [],
    participations: [],
    behavior_notes: [],
    annexes: [],
    annex_marks: [],
    custom_contents: [],
    instruments: [],
    grades: [],
    attachments: [],
    saved_comments: [],
    ficha_moments: [],
    rezago_reports: [],
  };
}

describe("Luna sobre HttpGroupRepository (#190)", () => {
  it("envía una sola operación atómica por tarjeta con todos sus pasos y expone undoOperationId", async () => {
    const doc = makeDoc();
    const postedOps: { key: string; steps: Record<string, unknown>[] }[] = [];
    const undoCalls: string[] = [];
    let undoShouldConflict = false;

    const api = new AcentaApi(session, async (rawPath, init) => {
      const path = String(rawPath);
      const method = init?.method ?? "GET";
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (method === "GET" && path.endsWith(`/groups/${GROUP_ID}`)) {
        return json(doc);
      }
      if (method === "POST" && path.endsWith(`/groups/${GROUP_ID}/operations`)) {
        const body = JSON.parse(String(init?.body)) as { steps: Record<string, unknown>[] };
        const key = headers["Idempotency-Key"] ?? "";
        postedOps.push({ key, steps: body.steps });
        return json(
          {
            operation_id: key,
            group_revision: postedOps.length + 1,
            kind: "batch",
            undoes: null,
            created_at: "2026-12-03T12:00:00Z",
            changes: [],
          },
          201,
        );
      }
      if (method === "POST" && /\/operations\/[^/]+\/undo$/.test(path)) {
        const opId = path.split("/").slice(-2, -1)[0]!;
        undoCalls.push(opId);
        if (undoShouldConflict) {
          return json({ detail: "undo_conflict" }, 409);
        }
        return json(
          {
            operation_id: headers["Idempotency-Key"] ?? "undo-op",
            group_revision: postedOps.length + 2,
            kind: "undo",
            undoes: opId,
            created_at: "2026-12-03T12:01:00Z",
            changes: [],
          },
          201,
        );
      }
      return json({ detail: "not_found" }, 404);
    });

    const repo = new HttpGroupRepository(api, GROUP_ID, { today: () => "2026-12-03" });
    await repo.load();

    // 1. Tarjeta de asistencia con 2 alumnos -> exactamente UNA operación con 2 pasos
    const att = runLunaCommand("Hoy faltaron Mateo y Ximena", repo, DEFAULT_PRINTER_PREFS);
    await repo.flush();
    expect(att.turn.undoOperationId).toBeTruthy();
    expect(postedOps).toHaveLength(1);
    expect(postedOps[0]!.key).toBe(att.turn.undoOperationId);
    expect(postedOps[0]!.steps).toHaveLength(2);
    expect(postedOps[0]!.steps.map((s) => s.type)).toEqual(["attendance.set", "attendance.set"]);

    // 2. Deshacer por operationId llama POST /operations/{id}/undo
    const undoOk = await repo.undo(att.turn.undoOperationId!);
    expect(undoOk).toEqual({ ok: true });
    expect(undoCalls).toEqual([att.turn.undoOperationId!]);

    // 3. 409 undo_conflict devuelve razón clara sin explotar
    undoShouldConflict = true;
    const undoConflict = await repo.undo(att.turn.undoOperationId!);
    expect(undoConflict.ok).toBe(false);
    if (!undoConflict.ok) {
      expect(undoConflict.reason).toMatch(/cambio posterior/i);
    }

    // 4. Tarjeta de anexo nuevo con 2 excepciones -> UNA sola operación atómica (add + mark_all_done + 2 marks)
    const annex = runLunaCommand("El anexo 10 no lo hicieron Mateo y Ximena", repo, DEFAULT_PRINTER_PREFS);
    await repo.flush();
    expect(annex.turn.undoOperationId).toBeTruthy();
    expect(postedOps).toHaveLength(2);
    expect(postedOps[1]!.steps.map((s) => s.type)).toEqual([
      "annex.add",
      "annex.mark_all_done",
      "annex.mark",
      "annex.mark",
    ]);
    repo.close();
  });

  it("persiste campos de Ficha (ficha.set) e Informe de rezago (rezago.set) con debounce de 800 ms, flush al salir y rehidratación", async () => {
    vi.useFakeTimers();
    try {
      const doc = makeDoc();
      const postedSteps: Record<string, unknown>[] = [];
      const api = new AcentaApi(session, async (rawPath, init) => {
        const path = String(rawPath);
        const method = init?.method ?? "GET";
        if (method === "GET" && path.endsWith(`/groups/${GROUP_ID}`)) return json(doc);
        if (method === "POST" && path.endsWith(`/groups/${GROUP_ID}/operations`)) {
          const body = JSON.parse(String(init?.body)) as { steps: Record<string, unknown>[] };
          postedSteps.push(...body.steps);
          return json(
            {
              operation_id: "op-doc",
              group_revision: postedSteps.length + 1,
              kind: "batch",
              undoes: null,
              created_at: "2026-12-03T12:00:00Z",
              changes: [],
            },
            201,
          );
        }
        return json({ detail: "not_found" }, 404);
      });

      const repo = new HttpGroupRepository(api, GROUP_ID, { today: () => "2026-12-03" });
      await repo.load();
      const debouncer = new DocumentFieldDebouncer(800);

      // Ficha: opt-in USAER/BAP es inmediato; texto fortalezas tiene debounce de 800 ms; flushAll envía al salir
      const f0 = createInitialFichaPayload(repo.snapshot(), "m1");
      const f1 = { ...f0, includeUsaerbap: true };
      debouncer.persistFichaDiff(repo, f0, f1);
      await repo.flush();
      expect(postedSteps).toContainEqual(
        expect.objectContaining({ type: "ficha.set", moment: "m1", field: "includeUsaerbap", value: true }),
      );

      const f2 = { ...f1, strengths: "Buen avance en lectura compartida." };
      debouncer.persistFichaDiff(repo, f1, f2);
      expect(postedSteps.filter((s) => s.field === "strengths")).toHaveLength(0);
      vi.advanceTimersByTime(800);
      await repo.flush();
      expect(postedSteps).toContainEqual(
        expect.objectContaining({
          type: "ficha.set",
          moment: "m1",
          field: "strengths",
          value: "Buen avance en lectura compartida.",
        }),
      );

      // writingManual envía el objeto del momento activo (no el mapa m1/m2/m3 completo)
      const f3 = {
        ...f2,
        writingManual: {
          ...f2.writingManual!,
          m1: { alfabetico: "20", silabicoAlfabetico: "5", silabico: "2", presilabico: "0" },
        },
      };
      debouncer.persistFichaDiff(repo, f2, f3);
      debouncer.flushAll(); // simula onBlur
      await repo.flush();
      expect(postedSteps).toContainEqual(
        expect.objectContaining({
          type: "ficha.set",
          moment: "m1",
          field: "writingManual",
          value: { alfabetico: "20", silabicoAlfabetico: "5", silabico: "2", presilabico: "0" },
        }),
      );

      // Rezago: normaliza period_key y guarda al salir del campo
      expect(rezagoPeriodKey("1.er Trimestre / Dic")).toBe("1_er_trimestre_dic");
      const r0 = createInitialRezagoPayload(repo.snapshot(), "Diciembre");
      const r1 = {
        ...r0,
        manualFields: { ...r0.manualFields, calculoMental: "18 de 25 alumnos en esperado." },
      };
      debouncer.persistRezagoDiff(repo, r0, r1);
      debouncer.flushAll();
      await repo.flush();
      expect(postedSteps).toContainEqual(
        expect.objectContaining({
          type: "rezago.set",
          period_key: "diciembre",
          field: "calculoMental",
          value: "18 de 25 alumnos en esperado.",
        }),
      );

      // Rehidratación tras recargar estado
      const rehydratedFicha = createInitialFichaPayload(repo.snapshot(), "m1");
      expect(rehydratedFicha.includeUsaerbap).toBe(true);
      expect(rehydratedFicha.strengths).toBe("Buen avance en lectura compartida.");
      expect(rehydratedFicha.writingManual?.m1.alfabetico).toBe("20");

      const rehydratedRezago = createInitialRezagoPayload(repo.snapshot(), "Diciembre");
      expect(rehydratedRezago.manualFields.calculoMental).toBe("18 de 25 alumnos en esperado.");
      repo.close();
    } finally {
      vi.useRealTimers();
    }
  });
});
