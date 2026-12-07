import { describe, expect, it, vi } from "vitest";
import { AcentaApi } from "../src/acenta/api";
import {
  BASE_CONTENTS,
  HttpGroupRepository,
  MemoryGroupRepository,
  attachBeforeUnloadGuard,
  type GroupRepository,
  type GroupState,
  type HttpGroupDocument,
} from "../src/acenta/grupo";

const ACTOR_ID = "11111111-1111-4111-8111-111111111111";
const SCOPE_ID = "22222222-2222-4222-8222-222222222222";
const GROUP_ID = "33333333-3333-4333-8333-333333333333";
const SCHOOL_ID = "44444444-4444-4444-8444-444444444444";

function makeBaseDoc(): HttpGroupDocument {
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
      ],
      non_class_days: [],
    },
    students: [],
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

function makeMemoryState(): GroupState {
  return {
    today: "2026-10-05",
    group: { id: GROUP_ID, schoolYearId: GROUP_ID, school: "Primaria Sintética", grade: "4.º A", name: "" },
    schoolYear: {
      id: GROUP_ID,
      label: "2026–2027",
      start: "2026-08-31",
      end: "2027-07-16",
      status: "active",
      periods: [{ n: 1, start: "2026-08-31", end: "2026-11-27" }],
      nonClassDays: [],
    },
    students: [],
    attendance: [],
    attendanceTaken: [],
    participation: [],
    behavior: [],
    annexes: [],
    annexMarks: [],
    contents: [...BASE_CONTENTS],
    instruments: [],
    grades: [],
    attachments: [],
    savedComments: {},
    fichaMoments: {},
    rezagoReports: {},
    drafts: { student: {}, studentFallback: "", group: "" },
  };
}

interface RecordedCall {
  method: string;
  url: string;
  key: string | null;
  body: unknown;
}

function makeFakeServer(initialDoc = makeBaseDoc()) {
  let doc = structuredClone(initialDoc);
  const calls: RecordedCall[] = [];
  const nextResponses: Array<Response | Error> = [];
  let revCounter = 1;

  const transport = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    const method = init?.method ?? "GET";
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const key = headers["Idempotency-Key"] ?? null;
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ method, url, key, body });

    if (nextResponses.length > 0) {
      const scripted = nextResponses.shift()!;
      if (scripted instanceof Error) throw scripted;
      return scripted;
    }

    if (method === "GET" && url.endsWith(`/groups/${GROUP_ID}`)) {
      return new Response(JSON.stringify(doc), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    if (method === "POST" && url.endsWith(`/groups/${GROUP_ID}/operations`)) {
      const steps = (body as { steps: Record<string, unknown>[] }).steps;
      const changes = steps.map((step) => {
        const type = String(step.type);
        if (type === "student.add") {
          const listNumber = doc.students.length + 1;
          doc.students.push({
            id: String(step.id),
            group_id: GROUP_ID,
            list_number: listNumber,
            name: String(step.name),
            joined_on: String(step.joined_on),
            left_on: null,
            voided_at: null,
            sex: (step.sex as "F" | "M" | null) ?? null,
            repeater: (step.repeater as boolean | null) ?? null,
            own_name: null,
            writing_level: { m1: null, m2: null, m3: null },
            sisat: { lectura: null, escritura: null, calculo: null },
            notebooks: null,
            usaer_bap: (step.usaer_bap as string | null) ?? null,
            usaer_bap_revision: step.usaer_bap ? 1 : 0,
            revision: 1,
          });
          return { entity: "student", key: { id: step.id }, revision: 1, value: { id: step.id, list_number: listNumber, revision: 1 } };
        }
        if (type === "student.rename") {
          const st = doc.students.find((s) => s.id === step.student_id)!;
          st.name = String(step.name);
          st.revision += 1;
          return { entity: "student", key: { id: st.id }, revision: st.revision, value: { id: st.id, name: st.name, revision: st.revision } };
        }
        if (type === "attendance.set") {
          const prev = doc.attendance.find((a) => a.student_id === step.student_id && a.date === step.date);
          const nextRev = (prev?.revision ?? 0) + 1;
          doc.attendance = doc.attendance.filter((a) => !(a.student_id === step.student_id && a.date === step.date));
          doc.attendance.push({
            student_id: String(step.student_id),
            date: String(step.date),
            status: step.status as "present" | "absent" | "late",
            revision: nextRev,
          });
          return {
            entity: "attendance_mark",
            key: { student_id: step.student_id, date: step.date },
            revision: nextRev,
            value: { student_id: step.student_id, date: step.date, status: step.status, revision: nextRev },
          };
        }
        if (type === "attendance.close") {
          if (!doc.attendance_taken.includes(String(step.date))) doc.attendance_taken.push(String(step.date));
          return { entity: "attendance_day_closed", key: { date: step.date }, revision: null, value: { date: step.date } };
        }
        if (type === "ficha.set") {
          const prev = doc.ficha_moments.find((f) => f.moment === step.moment);
          const nextRev = (prev?.revision ?? 0) + 1;
          const payload = { ...(prev?.payload ?? {}), [String(step.field)]: step.value };
          doc.ficha_moments = doc.ficha_moments.filter((f) => f.moment !== step.moment);
          doc.ficha_moments.push({ moment: step.moment as "m1" | "m2" | "m3", payload, revision: nextRev });
          return { entity: "ficha_moment", key: { moment: step.moment }, revision: nextRev, value: { moment: step.moment, payload, revision: nextRev } };
        }
        return { entity: "generic", key: {}, revision: 1, value: { revision: 1 } };
      });
      revCounter += 1;
      return new Response(
        JSON.stringify({
          operation_id: key,
          group_revision: revCounter,
          kind: steps.length === 1 ? steps[0].type : "batch",
          undoes: null,
          created_at: "2026-10-05T12:00:00+00:00",
          changes,
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }
    if (method === "POST" && url.endsWith("/undo")) {
      doc.attendance = [];
      doc.attendance_taken = [];
      revCounter += 1;
      return new Response(
        JSON.stringify({
          operation_id: key,
          group_revision: revCounter,
          kind: "undo",
          undoes: "target",
          created_at: "2026-10-05T12:00:01+00:00",
          changes: [],
        }),
        { status: 201, headers: { "Content-Type": "application/json" } },
      );
    }
    return new Response(JSON.stringify({ detail: "not_found" }), { status: 404, headers: { "Content-Type": "application/json" } });
  };

  const api = new AcentaApi(
    { actorId: ACTOR_ID, scopeId: SCOPE_ID },
    transport,
  );
  return { api, calls, nextResponses, getDoc: () => doc };
}

async function runCommonScenario(repo: GroupRepository) {
  const s1 = repo.addStudent("Mateo Pérez", "2026-08-31", { sex: "M" });
  const s2 = repo.addStudent("Ximena Ruiz", "2026-08-31", { sex: "F" });
  repo.setAttendanceStatus(s1, "2026-10-05", "absent");
  repo.completeAttendance?.("2026-10-05");
  repo.bumpParticipation(s2, "2026-10-05", 1);
  repo.addBehaviorNote(s1, "2026-10-05", "Ayudó al equipo.");
  const annexId = repo.addAnnex("2026-10-05", { title: "Anexo 1", subject: "Matemáticas" });
  repo.markAllDone(annexId);
  const customId = repo.addCustomContent("saberes", "Huerto escolar");
  const instId = repo.createInstrument("rubric", "Rúbrica 1");
  repo.toggleInstrumentContent(instId, "c-plantas");
  repo.toggleInstrumentContent(instId, customId);
  repo.setGrade(instId, s2, "c-plantas", 4, "2026-10-05");
  repo.addAttachment("2026-10", "Planeación octubre", "https://drive.google.com/file/d/1");
  repo.saveComment(`${s2}:p1`, "Buen desempeño en ciencias.");
  repo.setFichaField?.("m1", "strengths", "Lectura constante.");
  repo.setRezagoField?.("octubre", "calculoMental", "Práctica diaria.");

  const snap = repo.snapshot();
  expect(snap.students.map((s) => s.name)).toEqual(["Mateo Pérez", "Ximena Ruiz"]);
  expect(snap.attendance).toHaveLength(1);
  expect(snap.attendanceTaken).toEqual(["2026-10-05"]);
  expect(snap.participation).toEqual([{ studentId: s2, date: "2026-10-05", count: 1 }]);
  expect(snap.behavior).toHaveLength(1);
  expect(snap.annexMarks).toEqual([{ annexId, studentId: s2, done: true }]);
  expect(snap.instruments[0].items.map((i) => i.contentId)).toEqual(["c-plantas", customId]);
  expect(snap.grades).toEqual([{ instrumentId: instId, studentId: s2, contentId: "c-plantas", score: 4, date: "2026-10-05" }]);
  expect(snap.attachments).toHaveLength(1);
  expect(snap.savedComments[`${s2}:p1`]).toBe("Buen desempeño en ciencias.");
  expect(snap.fichaMoments?.m1).toEqual({ strengths: "Lectura constante." });
  expect(snap.rezagoReports?.octubre).toEqual({ calculoMental: "Práctica diaria." });
}

describe("HttpGroupRepository y cola en memoria (#187)", () => {
  it("pasa el mismo conjunto de operaciones que MemoryGroupRepository", async () => {
    const memory = new MemoryGroupRepository(makeMemoryState());
    await runCommonScenario(memory);

    const server = makeFakeServer();
    const http = new HttpGroupRepository(server.api, GROUP_ID, {
      today: () => "2026-10-05",
      retryDelayMs: () => 5,
    });
    expect(await http.load()).toBe(true);
    await runCommonScenario(http);
    await http.flush();
    expect(http.saveState().phase).toBe("synced");
    expect(http.saveState().pendingCount).toBe(0);
  });

  it("conserva el mismo Idempotency-Key ante red caída/503 y guarda al reintentar", async () => {
    const server = makeFakeServer();
    const http = new HttpGroupRepository(server.api, GROUP_ID, {
      today: () => "2026-10-05",
      retryDelayMs: () => 60_000,
    });
    await http.load();

    // Dos fallos: red caída y 503.
    server.nextResponses.push(new TypeError("network down"));
    server.nextResponses.push(new Response(JSON.stringify({ detail: "unavailable" }), { status: 503 }));

    http.addStudent("Sofía", "2026-08-31");
    await http.flush();
    expect(http.saveState().phase).toBe("pending");
    expect(http.saveState().pendingCount).toBe(1);
    expect(http.saveState().hasUnsavedChanges).toBe(true);

    // Primer reintento manual recibe 503 y conserva la misma clave.
    await http.retryPending();
    expect(http.saveState().phase).toBe("pending");

    // Segundo reintento manual tiene éxito con la MISMA Idempotency-Key.
    await http.retryPending();
    expect(http.saveState().phase).toBe("synced");
    expect(http.saveState().hasUnsavedChanges).toBe(false);

    const postCalls = server.calls.filter((c) => c.method === "POST");
    expect(postCalls).toHaveLength(3);
    expect(new Set(postCalls.map((c) => c.key)).size).toBe(1);
  });

  it("pausa la cola ante 401 y maneja reanudación con misma cuenta o cuenta distinta (404)", async () => {
    const server = makeFakeServer();
    const http = new HttpGroupRepository(server.api, GROUP_ID, {
      today: () => "2026-10-05",
    });
    await http.load();

    server.nextResponses.push(new Response(JSON.stringify({ detail: "unauthorized" }), { status: 401 }));
    http.addStudent("Ana", "2026-08-31");
    await http.flush();

    expect(http.saveState().phase).toBe("paused_auth");
    const pausedKey = http.saveState().pending[0].operationId;

    // Reanudar con la misma cuenta reenvía la misma clave y guarda.
    await http.resumeAfterAuth();
    expect(http.saveState().phase).toBe("synced");
    const postCalls = server.calls.filter((c) => c.method === "POST");
    expect(postCalls.map((c) => c.key)).toEqual([pausedKey, pausedKey]);

    // Si tras 401 el usuario entra con otra cuenta, 404 deja el cambio marcado sin guardar.
    server.nextResponses.push(new Response(JSON.stringify({ detail: "unauthorized" }), { status: 401 }));
    server.nextResponses.push(new Response(JSON.stringify({ detail: "not_found" }), { status: 404 }));
    http.addStudent("Luis", "2026-08-31");
    await http.flush();
    expect(http.saveState().phase).toBe("paused_auth");
    await http.resumeAfterAuth();
    expect(http.saveState().phase).toBe("error");
    expect(http.saveState().hasUnsavedChanges).toBe(true);
    expect(http.saveState().pending[0].status).toBe("rejected");
    expect(http.saveState().pending[0].errorCode).toBe("not_found");
  });

  it("maneja 409 conflict con valor del servidor y «Usar el mío» o conservar servidor", async () => {
    const server = makeFakeServer();
    const http = new HttpGroupRepository(server.api, GROUP_ID, {
      today: () => "2026-10-05",
    });
    await http.load();
    const s1 = http.addStudent("Mateo", "2026-08-31");
    await http.flush();

    // Simula conflicto 409 con revisión 3 en el servidor.
    server.nextResponses.push(
      new Response(
        JSON.stringify({
          detail: "conflict",
          current: { id: s1, name: "Mateo Servidor", revision: 3 },
        }),
        { status: 409, headers: { "Content-Type": "application/json" } },
      ),
    );
    http.renameStudent(s1, "Mateo Local");
    await http.flush();

    const conflictState = http.saveState();
    expect(conflictState.phase).toBe("conflict");
    const entry = conflictState.conflicts[`student:${s1}`];
    expect(entry.serverValue).toEqual({ id: s1, name: "Mateo Servidor", revision: 3 });
    expect(entry.localValue).toEqual({ name: "Mateo Local" });

    // «Usar el mío» actualiza expected_revision a 3 y reenvía con nueva Idempotency-Key.
    http.resolveConflictUseMine(`student:${s1}`);
    await http.flush();
    expect(http.saveState().phase).toBe("synced");
    const lastPost = server.calls.filter((c) => c.method === "POST").at(-1)!;
    expect((lastPost.body as { steps: { expected_revision: number }[] }).steps[0].expected_revision).toBe(3);

    // Otro conflicto resuelto con «Conservar servidor» aplica el valor del servidor.
    server.nextResponses.push(
      new Response(
        JSON.stringify({
          detail: "conflict",
          current: { id: s1, name: "Mateo Definitivo", revision: 5 },
        }),
        { status: 409, headers: { "Content-Type": "application/json" } },
      ),
    );
    http.renameStudent(s1, "Mateo Descartado");
    await http.flush();
    http.resolveConflictKeepServer(`student:${s1}`);
    expect(http.snapshot().students.find((s) => s.id === s1)?.name).toBe("Mateo Definitivo");
    expect(http.saveState().phase).toBe("synced");
  });

  it("conserva lo escrito y expone error en texto ante 422, sin ciclar reintentos", async () => {
    const server = makeFakeServer();
    const http = new HttpGroupRepository(server.api, GROUP_ID, {
      today: () => "2026-10-05",
    });
    await http.load();
    const s1 = http.addStudent("Mateo", "2026-08-31");
    await http.flush();

    server.nextResponses.push(
      new Response(JSON.stringify({ detail: "not_class_day" }), {
        status: 422,
        headers: { "Content-Type": "application/json" },
      }),
    );
    http.setAttendanceStatus(s1, "2026-09-16", "absent");
    await http.flush();

    expect(http.snapshot().attendance.some((a) => a.studentId === s1 && a.date === "2026-09-16")).toBe(true);
    const err = http.saveState().validationErrors[`attendance:${s1}:2026-09-16`];
    expect(err.code).toBe("not_class_day");
    expect(err.message).toContain("día de clase");
    expect(http.saveState().pendingCount).toBe(0);
  });

  it("agrupa lotes atómicos con runBatch, deshace por operationId y protege beforeunload sin usar storage", async () => {
    const server = makeFakeServer();
    const http = new HttpGroupRepository(server.api, GROUP_ID, {
      today: () => "2026-10-05",
      retryDelayMs: () => 60_000,
    });
    await http.load();
    const s1 = http.addStudent("Mateo", "2026-08-31");
    await http.flush();

    // Verificar cero escrituras a storage o history incluso si existen en globalThis.
    const setItemSpy = vi.fn();
    const pushStateSpy = vi.fn();
    const replaceStateSpy = vi.fn();
    vi.stubGlobal("localStorage", { setItem: setItemSpy, getItem: vi.fn(), removeItem: vi.fn() });
    vi.stubGlobal("sessionStorage", { setItem: setItemSpy, getItem: vi.fn(), removeItem: vi.fn() });
    vi.stubGlobal("history", { pushState: pushStateSpy, replaceState: replaceStateSpy });
    try {
      const opId = http.runBatch(() => {
        http.setAttendanceStatus(s1, "2026-10-05", "absent");
        http.completeAttendance("2026-10-05");
      });
      expect(opId).toBeTruthy();
      await http.flush();

      const batchPost = server.calls.filter((c) => c.method === "POST").at(-1)!;
      expect(batchPost.key).toBe(opId);
      expect((batchPost.body as { steps: unknown[] }).steps).toHaveLength(2);

      const undoRes = await http.undo(opId!);
      expect(undoRes).toEqual({ ok: true });
      expect(http.snapshot().attendance).toEqual([]);
      expect(http.snapshot().attendanceTaken).toEqual([]);

      // beforeunload avisa si hay pendientes y permite salir cuando está sincronizado.
      const listeners: Record<string, (ev: Event) => void> = {};
      const detach = attachBeforeUnloadGuard(http, {
        addEventListener: ((type: string, fn: EventListenerOrEventListenerObject) => {
          listeners[type] = fn as (ev: Event) => void;
        }) as Window["addEventListener"],
        removeEventListener: ((type: string) => {
          delete listeners[type];
        }) as Window["removeEventListener"],
      });
      const cleanEvent = new Event("beforeunload", { cancelable: true });
      listeners.beforeunload(cleanEvent);
      expect(cleanEvent.defaultPrevented).toBe(false);

      server.nextResponses.push(new TypeError("offline"));
      http.setFichaField("m1", "strengths", "Pendiente");
      await http.flush();
      const dirtyEvent = new Event("beforeunload", { cancelable: true });
      listeners.beforeunload(dirtyEvent);
      expect(dirtyEvent.defaultPrevented).toBe(true);
      detach();

      expect(setItemSpy).not.toHaveBeenCalled();
      expect(pushStateSpy).not.toHaveBeenCalled();
      expect(replaceStateSpy).not.toHaveBeenCalled();
      http.close();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
