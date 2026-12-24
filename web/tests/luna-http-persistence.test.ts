import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AcentaApi } from "../src/acenta/api";
import { AcentaController } from "../src/acenta/controller";
import { Chat } from "../src/acenta/Chat";
import {
  HttpGroupRepository,
  type HttpGroupDocument,
} from "../src/acenta/grupo";
import {
  DEFAULT_PRINTER_PREFS,
  createInitialFichaPayload,
  createInitialRezagoPayload,
  rezagoPeriodKey,
  runLocalCommand,
  runLunaCommand,
} from "../src/acenta/luna";
import { appendTurn, canReplay, replayPendingTurns } from "../src/acenta/luna/retry";
import { DocumentFieldDebouncer } from "../src/acenta/luna/document-persistence";
import { json, session } from "./acenta-fixtures";
import { ChatServer } from "./chat-fixtures";

const observedSnapshots: { subscribe: unknown; getSnapshot: () => unknown }[] = [];
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useSyncExternalStore: <T,>(subscribe: unknown, getSnapshot: () => T) => {
      observedSnapshots.push({ subscribe, getSnapshot });
      return getSnapshot();
    },
  };
});

const GROUP_ID = "33333333-3333-4333-8333-333333333333";
const SCHOOL_ID = "44444444-4444-4444-8444-444444444444";
const CHECKLIST_ID = "66666666-6666-4666-8666-666666666601";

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
      {
        id: "55555555-5555-4555-8555-555555555503",
        group_id: GROUP_ID,
        list_number: 3,
        name: "Ríos Peña, Diego",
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
    ],
    attendance: [],
    attendance_taken: [],
    participations: [],
    behavior_notes: [],
    annexes: [],
    annex_marks: [],
    custom_contents: [],
    instruments: [
      {
        id: CHECKLIST_ID,
        group_id: GROUP_ID,
        kind: "checklist",
        title: "Lista de cotejo · Obra artística",
        project: "",
        items: [{ content_key: "c-resumen", custom_content_id: null, position: 0 }],
        revision: 1,
      },
    ],
    grades: [],
    attachments: [],
    saved_comments: [],
    ficha_moments: [],
    rezago_reports: [],
  };
}

/** Servidor falso con validación real de `expected_revision` y `checklist score <= 1`. */
function makeValidatingServer(initialDoc = makeDoc()) {
  let doc = structuredClone(initialDoc);
  const postedOps: { key: string; steps: Record<string, unknown>[] }[] = [];
  const undoCalls: string[] = [];
  const scriptedResponses: Array<Response | Error> = [];
  let undoShouldConflict: boolean | "full" = false;

  const api = new AcentaApi(session, async (rawPath, init) => {
    const path = String(rawPath);
    const method = init?.method ?? "GET";
    const headers = (init?.headers ?? {}) as Record<string, string>;

    if (scriptedResponses.length > 0 && method === "POST" && path.endsWith(`/groups/${GROUP_ID}/operations`)) {
      const next = scriptedResponses.shift()!;
      if (next instanceof Error) throw next;
      return next;
    }

    if (method === "GET" && path.endsWith(`/groups/${GROUP_ID}`)) {
      return json(doc);
    }

    if (method === "POST" && path.endsWith(`/groups/${GROUP_ID}/operations`)) {
      const body = JSON.parse(String(init?.body)) as { steps: Record<string, unknown>[] };
      const key = headers["Idempotency-Key"] ?? "";
      const working = structuredClone(doc);
      const changes: { entity: string; key: Record<string, unknown>; revision: number | null; value: Record<string, unknown> | null }[] = [];

      const conflict = (current: unknown) => json({ detail: "conflict", current }, 409);

      for (const step of body.steps) {
        const type = String(step.type);
        if (type === "attendance.set") {
          const prev = working.attendance.find((a) => a.student_id === step.student_id && a.date === step.date);
          const expected = step.expected_revision;
          if (expected === 0 ? Boolean(prev) : !prev || prev.revision !== expected) {
            return conflict(prev ?? null);
          }
          const nextRev = (prev?.revision ?? 0) + 1;
          working.attendance = working.attendance.filter((a) => a !== prev);
          const row = {
            student_id: String(step.student_id),
            date: String(step.date),
            status: step.status as "present" | "absent" | "late",
            revision: nextRev,
          };
          working.attendance.push(row);
          changes.push({ entity: "attendance_mark", key: { student_id: row.student_id, date: row.date }, revision: nextRev, value: row });
          continue;
        }
        if (type === "attendance.close") {
          const d = String(step.date);
          if (!working.attendance_taken.includes(d)) working.attendance_taken.push(d);
          changes.push({ entity: "attendance_day_closed", key: { date: d }, revision: 1, value: { date: d } });
          continue;
        }
        if (type === "annex.add") {
          working.annexes.push({
            id: String(step.id),
            group_id: GROUP_ID,
            date: String(step.date),
            title: String(step.title),
            subject: String(step.subject ?? ""),
            project: String(step.project ?? ""),
            drive_url: (step.drive_url as string | null) ?? null,
            printable_annex_id: null,
            revision: 1,
          });
          changes.push({ entity: "annex", key: { id: step.id }, revision: 1, value: { id: step.id, revision: 1 } });
          continue;
        }
        if (type === "annex.mark") {
          const prev = working.annex_marks.find((m) => m.annex_id === step.annex_id && m.student_id === step.student_id);
          const expected = step.expected_revision;
          if (expected === 0 ? Boolean(prev) : !prev || prev.revision !== expected) {
            return conflict(prev ?? null);
          }
          const nextRev = (prev?.revision ?? 0) + 1;
          working.annex_marks = working.annex_marks.filter((m) => m !== prev);
          const row = {
            annex_id: String(step.annex_id),
            student_id: String(step.student_id),
            done: Boolean(step.done),
            note: String(step.note ?? ""),
            revision: nextRev,
          };
          working.annex_marks.push(row);
          changes.push({ entity: "annex_mark", key: { annex_id: row.annex_id, student_id: row.student_id }, revision: nextRev, value: row });
          continue;
        }
        if (type === "annex.mark_all_done") {
          const annex = working.annexes.find((a) => a.id === step.annex_id)!;
          for (const st of working.students) {
            const absent = working.attendance.some((a) => a.student_id === st.id && a.date === annex.date && a.status === "absent");
            const marked = working.annex_marks.some((m) => m.annex_id === annex.id && m.student_id === st.id);
            if (!absent && !marked) {
              const row = { annex_id: annex.id, student_id: st.id, done: true, note: "", revision: 1 };
              working.annex_marks.push(row);
              changes.push({ entity: "annex_mark", key: { annex_id: annex.id, student_id: st.id }, revision: 1, value: row });
            }
          }
          continue;
        }
        if (type === "grade.set") {
          const inst = working.instruments.find((i) => i.id === step.instrument_id)!;
          if (inst.kind === "checklist" && typeof step.score === "number" && step.score > 1) {
            return json({ detail: "invalid_request" }, 422);
          }
          const prev = working.grades.find(
            (g) => g.instrument_id === step.instrument_id && g.student_id === step.student_id && g.content_key === step.content_key,
          );
          const expected = step.expected_revision;
          if (expected === 0 ? Boolean(prev) : !prev || prev.revision !== expected) {
            return conflict(prev ?? null);
          }
          const nextRev = (prev?.revision ?? 0) + 1;
          working.grades = working.grades.filter((g) => g !== prev);
          const row = {
            instrument_id: String(step.instrument_id),
            student_id: String(step.student_id),
            content_key: String(step.content_key),
            score: step.score as 0 | 1 | 2 | 3 | 4,
            date: String(step.date ?? "2026-12-03"),
            revision: nextRev,
          };
          working.grades.push(row);
          changes.push({
            entity: "grade",
            key: { instrument_id: row.instrument_id, student_id: row.student_id, content_key: row.content_key },
            revision: nextRev,
            value: row,
          });
          continue;
        }
        if (type === "ficha.set") {
          const prev = working.ficha_moments.find((f) => f.moment === step.moment);
          const expected = step.expected_revision;
          if (expected === 0 ? Boolean(prev) : !prev || prev.revision !== expected) {
            return conflict(prev ?? null);
          }
          const nextRev = (prev?.revision ?? 0) + 1;
          const payload = { ...(prev?.payload ?? {}), [String(step.field)]: step.value };
          working.ficha_moments = working.ficha_moments.filter((f) => f !== prev);
          working.ficha_moments.push({ moment: step.moment as "m1" | "m2" | "m3", payload, revision: nextRev });
          changes.push({ entity: "ficha_moment", key: { moment: step.moment }, revision: nextRev, value: { moment: step.moment, payload, revision: nextRev } });
          continue;
        }
        if (type === "rezago.set") {
          const prev = working.rezago_reports.find((r) => r.period_key === step.period_key);
          const expected = step.expected_revision;
          if (expected === 0 ? Boolean(prev) : !prev || prev.revision !== expected) {
            return conflict(prev ?? null);
          }
          const nextRev = (prev?.revision ?? 0) + 1;
          const payload = { ...(prev?.payload ?? {}), [String(step.field)]: step.value };
          working.rezago_reports = working.rezago_reports.filter((r) => r !== prev);
          working.rezago_reports.push({ period_key: String(step.period_key), payload, revision: nextRev });
          changes.push({ entity: "rezago_report", key: { period_key: step.period_key }, revision: nextRev, value: { period_key: step.period_key, payload, revision: nextRev } });
          continue;
        }
      }

      doc = working;
      postedOps.push({ key, steps: body.steps });
      return json(
        {
          operation_id: key,
          group_revision: postedOps.length + 1,
          kind: body.steps.length === 1 ? body.steps[0]!.type : "batch",
          undoes: null,
          created_at: "2026-12-03T12:00:00Z",
          changes,
        },
        201,
      );
    }

    if (method === "POST" && /\/operations\/[^/]+\/undo$/.test(path)) {
      const opId = path.split("/").slice(-2, -1)[0]!;
      undoCalls.push(opId);
      if (undoShouldConflict) {
        return undoShouldConflict === "full" ? json({ detail: "limit_reached" }, 422) : json({ detail: "undo_conflict" }, 409);
      }
      doc.attendance = [];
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

  return {
    api,
    postedOps,
    undoCalls,
    scriptedResponses,
    getDoc: () => doc,
    setUndoConflict: (val: boolean | "full") => {
      undoShouldConflict = val;
    },
  };
}

describe("Luna sobre HttpGroupRepository (#190)", () => {
  it("un turno pendiente espera a que su grupo cargue y entonces se envía una sola vez", async () => {
    const server = makeValidatingServer();
    const today = () => "2026-12-03";
    const before = new HttpGroupRepository(server.api, GROUP_ID, { today });
    await before.load();
    const pending = runLunaCommand("Hoy faltó Mateo", before, DEFAULT_PRINTER_PREFS, { offline: true }).turn;
    expect(pending.status).toBe("pending");
    before.close();

    // Al volver al grupo hay un repositorio nuevo, todavía vacío: reintentar ahí perdería la falta.
    const repo = new HttpGroupRepository(server.api, GROUP_ID, { today });
    expect(canReplay(repo, true)).toBe(false);
    await repo.load();
    expect(canReplay(repo, false)).toBe(false);
    expect(canReplay(repo, true)).toBe(true);
    const { turns } = replayPendingTurns([pending], repo, DEFAULT_PRINTER_PREFS);
    expect(turns[0]).toMatchObject({ id: pending.id, status: "saved" });
    expect(replayPendingTurns(turns, repo, DEFAULT_PRINTER_PREFS).turns[0]).toBe(turns[0]);
    await repo.flush();
    expect(server.postedOps.map((op) => op.steps.map((s) => s.type))).toEqual([["attendance.set", "attendance.close"]]);
    repo.close();
  });

  it("sin red, una corrección no descarta lo pendiente: ambos se envían en orden", async () => {
    const server = makeValidatingServer();
    const repo = new HttpGroupRepository(server.api, GROUP_ID, { today: () => "2026-12-03" });
    await repo.load();
    const offline = { offline: true };
    let turns = appendTurn([], runLunaCommand("Hoy faltaron Mateo y Ximena", repo, DEFAULT_PRINTER_PREFS, offline));
    turns = appendTurn(turns, runLunaCommand("Ximena sí vino", repo, DEFAULT_PRINTER_PREFS, offline));
    expect(turns.map((t) => t.status)).toEqual(["pending", "pending"]);
    const sent = replayPendingTurns(turns, repo, DEFAULT_PRINTER_PREFS).turns;
    expect(sent.map((t) => t.status)).toEqual(["replaced", "corrected"]);
    await repo.flush();
    const marks = repo.snapshot().attendance.filter((a) => a.date === "2026-12-03" && a.status === "absent");
    expect(marks).toHaveLength(1);
    expect(repo.snapshot().attendanceTaken).toContain("2026-12-03");
    repo.close();
  });

  it("dos avisos de carga antes de la primera respuesta hacen una sola petición", async () => {
    const server = makeValidatingServer();
    const repo = new HttpGroupRepository(server.api, GROUP_ID, { today: () => "2026-12-03" });
    expect(repo.load()).toBe(repo.load());
    expect(await repo.load()).toBe(true);
    repo.close();
  });

  it("envía operaciones atómicas válidas para asistencia, anexos con excepciones y lista de cotejo «todo en sí»", async () => {
    const server = makeValidatingServer();
    const repo = new HttpGroupRepository(server.api, GROUP_ID, { today: () => "2026-12-03" });
    await repo.load();

    // 1. Tarjeta de asistencia con 2 alumnos -> exactamente UNA operación atómica con 2 faltas + cierre del día (#172)
    const att = runLunaCommand("Hoy faltaron Mateo y Ximena", repo, DEFAULT_PRINTER_PREFS);
    await repo.flush();
    expect(att.turn.undoOperationId).toBeTruthy();
    expect(server.postedOps).toHaveLength(1);
    expect(server.postedOps[0]!.key).toBe(att.turn.undoOperationId);
    expect(server.postedOps[0]!.steps).toHaveLength(3);
    expect(server.postedOps[0]!.steps.map((s) => s.type)).toEqual([
      "attendance.set",
      "attendance.set",
      "attendance.close",
    ]);
    expect(server.getDoc().attendance_taken).toContain("2026-12-03");

    // 2. Deshacer por operationId llama POST /operations/{id}/undo
    const undoOk = await repo.undo(att.turn.undoOperationId!);
    expect(undoOk).toEqual({ ok: true });
    expect(server.undoCalls).toEqual([att.turn.undoOperationId!]);

    // 3. 409 undo_conflict devuelve razón clara sin explotar
    server.setUndoConflict(true);
    const undoConflict = await repo.undo(att.turn.undoOperationId!);
    expect(undoConflict.ok).toBe(false);
    if (!undoConflict.ok) {
      expect(undoConflict.reason).toMatch(/cambio posterior/i);
    }
    server.setUndoConflict("full");
    expect(await repo.undo(att.turn.undoOperationId!)).toEqual({ ok: false, reason: expect.stringMatching(/grupo ya está lleno/) });

    // 4. Tarjeta de anexo nuevo con 2 excepciones -> excepciones ANTES de mark_all_done (sin 409)
    const annex = runLunaCommand("El anexo 10 no lo hicieron Mateo y Ximena", repo, DEFAULT_PRINTER_PREFS);
    await repo.flush();
    expect(repo.saveState().phase).toBe("synced");
    expect(annex.turn.undoOperationId).toBeTruthy();
    expect(server.postedOps).toHaveLength(2);
    expect(server.postedOps[1]!.steps.map((s) => s.type)).toEqual([
      "annex.add",
      "annex.mark",
      "annex.mark",
      "annex.mark_all_done",
    ]);
    // Diego quedó en done: true y Mateo/Ximena en done: false
    expect(server.getDoc().annex_marks.find((m) => m.student_id.endsWith("501"))?.done).toBe(false);
    expect(server.getDoc().annex_marks.find((m) => m.student_id.endsWith("502"))?.done).toBe(false);
    expect(server.getDoc().annex_marks.find((m) => m.student_id.endsWith("503"))?.done).toBe(true);

    // 5. Lista de cotejo «todo en sí, menos Diego» -> score <= 1 (1=Sí, 0=No) y sin celdas duplicadas
    const chk = runLocalCommand("Lista de cotejo: todo en sí, menos Diego", repo, DEFAULT_PRINTER_PREFS);
    await repo.flush();
    expect(chk.turn.undoOperationId).toBeTruthy();
    expect(repo.saveState().phase).toBe("synced");
    expect(server.postedOps).toHaveLength(3);
    const gradeSteps = server.postedOps[2]!.steps;
    expect(gradeSteps).toHaveLength(3);
    expect(gradeSteps.every((s) => s.type === "grade.set" && typeof s.score === "number" && s.score <= 1)).toBe(true);
    // Sin celdas duplicadas (cada alumno aparece una sola vez)
    expect(new Set(gradeSteps.map((s) => s.student_id)).size).toBe(3);
    expect(server.getDoc().grades.find((g) => g.student_id.endsWith("501"))?.score).toBe(1);
    expect(server.getDoc().grades.find((g) => g.student_id.endsWith("502"))?.score).toBe(1);
    expect(server.getDoc().grades.find((g) => g.student_id.endsWith("503"))?.score).toBe(0);
    repo.close();
  });

  it("persiste campos de Ficha y Rezago con debounce, flushAll multi-campo sin 409 y onBeforeClose antes de close()", async () => {
    vi.useFakeTimers();
    try {
      const server = makeValidatingServer();
      const repo = new HttpGroupRepository(server.api, GROUP_ID, { today: () => "2026-12-03" });
      await repo.load();
      const debouncer = new DocumentFieldDebouncer(800);
      const detachBeforeClose = repo.onBeforeClose(() => debouncer.flushAll());

      // Opt-in USAER/BAP es inmediato
      const f0 = createInitialFichaPayload(repo.snapshot(), "m1");
      const f1 = { ...f0, includeUsaerbap: true };
      debouncer.persistFichaDiff(repo, f0, f1);
      await repo.flush();
      expect(repo.saveState().phase).toBe("synced");

      // 2 campos de texto de la misma Ficha editados juntos y vaciados con flushAll -> expected_revision 1, 2 sin 409
      const f2 = {
        ...f1,
        strengths: "Buen avance en lectura compartida.",
        opportunities: "Reforzar cálculo mental.",
      };
      debouncer.persistFichaDiff(repo, f1, f2);
      expect(server.postedOps).toHaveLength(1);
      debouncer.flushAll();
      await repo.flush();
      expect(repo.saveState().phase).toBe("synced");
      expect(server.postedOps).toHaveLength(2);
      expect(server.postedOps[1]!.steps.map((s) => [s.field, s.expected_revision])).toEqual([
        ["strengths", 1],
        ["opportunities", 2],
      ]);
      expect(server.getDoc().ficha_moments[0]!.payload).toMatchObject({
        includeUsaerbap: true,
        strengths: "Buen avance en lectura compartida.",
        opportunities: "Reforzar cálculo mental.",
      });

      // Rezago con debounce pendiente al cerrar el grupo: onBeforeClose ejecuta flushAll ANTES de close()
      expect(rezagoPeriodKey("1.er Trimestre / Dic")).toBe("1_er_trimestre_dic");
      const r0 = createInitialRezagoPayload(repo.snapshot(), "Diciembre");
      const r1 = {
        ...r0,
        manualFields: {
          ...r0.manualFields,
          calculoMental: "18 de 25 alumnos en esperado.",
          intervencion: "Club de lectura los jueves.",
        },
      };
      debouncer.persistRezagoDiff(repo, r0, r1);
      expect(server.postedOps).toHaveLength(2);

      // Simula cambio de grupo: repo.close() dispara onBeforeClose -> debouncer.flushAll() antes de cerrar
      repo.close();
      await Promise.resolve();
      await Promise.resolve();
      expect(server.postedOps).toHaveLength(3);
      expect(server.postedOps[2]!.steps.map((s) => [s.field, s.expected_revision])).toEqual([
        ["calculoMental", 0],
        ["intervencion", 1],
      ]);
      expect(server.getDoc().rezago_reports[0]!.payload).toEqual({
        calculoMental: "18 de 25 alumnos en esperado.",
        intervencion: "Club de lectura los jueves.",
      });
      detachBeforeClose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("Chat se suscribe a groupRepo.saveState y re-renderiza banners de pendiente, 401, 409 y 422", async () => {
    const server = makeValidatingServer();
    const repo = new HttpGroupRepository(server.api, GROUP_ID, {
      today: () => "2026-12-03",
      retryDelayMs: () => 60_000,
    });
    await repo.load();

    const chatServer = new ChatServer();
    const controller = new AcentaController(new AcentaApi(session, chatServer.transport));
    const renderChat = () =>
      renderToStaticMarkup(
        createElement(Chat, {
          controller,
          groupRepo: repo,
          onPlan: () => {},
          onContext: () => {},
        }),
      );

    // Verifica que Chat suscriba explícitamente a repo.saveState con referencia estable
    observedSnapshots.length = 0;
    renderChat();
    const saveSub = observedSnapshots.find((s) => s.subscribe === repo.subscribe && s.getSnapshot === repo.saveState);
    expect(saveSub).toBeDefined();
    expect(repo.saveState()).toBe(repo.saveState()); // referencia memoizada estable entre emisiones

    // 1. Pendiente de enviar (sin red) -> cambia referencia de saveState aunque snapshot() ya mutó
    server.scriptedResponses.push(new TypeError("offline"));
    const prevSaveRef = repo.saveState();
    repo.setAttendanceStatus("55555555-5555-4555-8555-555555555501", "2026-12-03", "absent");
    const stateBeforeFlush = repo.snapshot();
    await repo.flush();
    expect(repo.snapshot()).toBe(stateBeforeFlush); // snapshot() no cambió en el error...
    expect(repo.saveState()).not.toBe(prevSaveRef); // ...pero saveState() SÍ cambió de referencia!
    expect(renderChat()).toContain("Pendiente de enviar");

    // 2. 401 -> paused_auth
    server.scriptedResponses.push(json({ detail: "unauthorized" }, 401));
    const refBefore401 = repo.saveState();
    await repo.retryPending();
    expect(repo.saveState()).not.toBe(refBefore401);
    expect(renderChat()).toContain("Tu sesión venció");

    // 3. 409 -> conflict
    server.scriptedResponses.push(
      json(
        {
          detail: "conflict",
          current: { student_id: "55555555-5555-4555-8555-555555555501", date: "2026-12-03", status: "late", revision: 2 },
        },
        409,
      ),
    );
    const refBefore409 = repo.saveState();
    await repo.resumeAfterAuth();
    expect(repo.saveState()).not.toBe(refBefore409);
    const html409 = renderChat();
    expect(html409).toContain("Este dato cambió en otro dispositivo");
    expect(html409).toContain("Usar el mío");
    expect(html409).toContain("Conservar servidor");

    // 4. 422 -> validationErrors
    repo.resolveConflictKeepServer("attendance:55555555-5555-4555-8555-555555555501:2026-12-03");
    server.scriptedResponses.push(json({ detail: "not_class_day" }, 422));
    const refBefore422 = repo.saveState();
    repo.setAttendanceStatus("55555555-5555-4555-8555-555555555501", "2026-12-06", "absent");
    await repo.flush();
    expect(repo.saveState()).not.toBe(refBefore422);
    expect(renderChat()).toContain("Esta fecha no es un día de clase.");
    repo.close();
  });
});
