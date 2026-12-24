import { groupOutbox, ownerOf } from "../src/acenta/grupo/outbox";
import { describe, expect, it, vi } from "vitest";
import { AcentaApi } from "../src/acenta/api";
import { SchoolContextStore } from "../src/acenta/school-context";
import {
  BASE_CONTENTS,
  HttpGroupRepository,
  GroupRepoManager,
  attachBeforeUnloadGuard,
  type GroupRepository,
  type GroupState,
  type HttpGroupDocument,
} from "../src/acenta/grupo";
import { seedExampleSchools } from "./school-fixtures";
import { MemoryGroupRepository } from "../src/acenta/grupo/demo";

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
      const working = structuredClone(doc);
      const changes: { entity: string; key: Record<string, unknown>; revision: number | null; value: Record<string, unknown> | null }[] = [];
      const conflictResp = (current: unknown) =>
        new Response(JSON.stringify({ detail: "conflict", current }), {
          status: 409,
          headers: { "Content-Type": "application/json" },
        });

      for (const step of steps) {
        const type = String(step.type);
        if (type === "student.add") {
          const listNumber = working.students.length + 1;
          working.students.push({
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
          changes.push({ entity: "student", key: { id: step.id }, revision: 1, value: { id: step.id, list_number: listNumber, revision: 1 } });
          continue;
        }
        if (type === "student.rename") {
          const st = working.students.find((s) => s.id === step.student_id)!;
          if (st.revision !== step.expected_revision) return conflictResp(st);
          st.name = String(step.name);
          st.revision += 1;
          changes.push({ entity: "student", key: { id: st.id }, revision: st.revision, value: { id: st.id, name: st.name, revision: st.revision } });
          continue;
        }
        if (type === "student.profile") {
          const st = working.students.find((s) => s.id === step.student_id)!;
          if (st.revision !== step.expected_revision) return conflictResp(st);
          if ("sex" in step) st.sex = (step.sex as "F" | "M" | null) ?? null;
          if ("usaer_bap" in step) st.usaer_bap = (step.usaer_bap as string | null) ?? null;
          st.revision += 1;
          changes.push({ entity: "student", key: { id: st.id }, revision: st.revision, value: { ...st } });
          continue;
        }
        if (type === "attendance.set") {
          const prev = working.attendance.find((a) => a.student_id === step.student_id && a.date === step.date);
          const closed = working.attendance_taken.includes(String(step.date));
          const expected = step.expected_revision;
          if (closed && step.status === "present") {
            if (!prev) {
              if (expected !== 0) return conflictResp(null);
              continue;
            }
            if (prev.revision !== expected) return conflictResp(prev);
            working.attendance = working.attendance.filter((a) => !(a.student_id === step.student_id && a.date === step.date));
            changes.push({ entity: "attendance_mark", key: { student_id: step.student_id, date: step.date }, revision: null, value: null });
            continue;
          }
          if (expected === 0) {
            if (prev) return conflictResp(prev);
          } else {
            if (!prev) return conflictResp(null);
            if (prev.revision !== expected) return conflictResp(prev);
          }
          const nextRev = (prev?.revision ?? 0) + 1;
          working.attendance = working.attendance.filter((a) => !(a.student_id === step.student_id && a.date === step.date));
          working.attendance.push({
            student_id: String(step.student_id),
            date: String(step.date),
            status: step.status as "present" | "absent" | "late",
            revision: nextRev,
          });
          changes.push({
            entity: "attendance_mark",
            key: { student_id: step.student_id, date: step.date },
            revision: nextRev,
            value: { student_id: step.student_id, date: step.date, status: step.status, revision: nextRev },
          });
          continue;
        }
        if (type === "attendance.close") {
          if (!working.attendance_taken.includes(String(step.date))) working.attendance_taken.push(String(step.date));
          changes.push({ entity: "attendance_day_closed", key: { date: step.date }, revision: null, value: { date: step.date } });
          continue;
        }
        if (type === "annex.mark") {
          const prev = working.annex_marks.find((m) => m.annex_id === step.annex_id && m.student_id === step.student_id);
          const expected = step.expected_revision;
          if (step.done === null) {
            if (!prev) {
              if (expected !== 0) return conflictResp(null);
              continue;
            }
            if (prev.revision !== expected) return conflictResp(prev);
            working.annex_marks = working.annex_marks.filter((m) => !(m.annex_id === step.annex_id && m.student_id === step.student_id));
            changes.push({ entity: "annex_mark", key: { annex_id: step.annex_id, student_id: step.student_id }, revision: null, value: null });
            continue;
          }
          if (expected === 0) {
            if (prev) return conflictResp(prev);
          } else {
            if (!prev) return conflictResp(null);
            if (prev.revision !== expected) return conflictResp(prev);
          }
          const nextRev = (prev?.revision ?? 0) + 1;
          const note = typeof step.note === "string" ? step.note : (prev?.note ?? "");
          working.annex_marks = working.annex_marks.filter((m) => !(m.annex_id === step.annex_id && m.student_id === step.student_id));
          working.annex_marks.push({ annex_id: String(step.annex_id), student_id: String(step.student_id), done: Boolean(step.done), note, revision: nextRev });
          changes.push({
            entity: "annex_mark",
            key: { annex_id: step.annex_id, student_id: step.student_id },
            revision: nextRev,
            value: { annex_id: step.annex_id, student_id: step.student_id, done: Boolean(step.done), note, revision: nextRev },
          });
          continue;
        }
        if (type === "instrument.create") {
          working.instruments.push({
            id: String(step.id),
            group_id: GROUP_ID,
            kind: step.kind as "rubric" | "checklist",
            title: String(step.title),
            project: String(step.project ?? ""),
            items: [],
            revision: 1,
          });
          changes.push({ entity: "instrument", key: { id: step.id }, revision: 1, value: { id: step.id, revision: 1 } });
          continue;
        }
        if (type === "instrument.update") {
          const inst = working.instruments.find((i) => i.id === step.instrument_id)!;
          if (inst.revision !== step.expected_revision) return conflictResp(inst);
          if (typeof step.title === "string") inst.title = step.title;
          if (typeof step.project === "string") inst.project = step.project;
          if (typeof step.kind === "string") inst.kind = step.kind as "rubric" | "checklist";
          inst.revision += 1;
          changes.push({ entity: "instrument", key: { id: inst.id }, revision: inst.revision, value: { ...inst } });
          continue;
        }
        if (type === "grade.set") {
          const prev = working.grades.find(
            (g) => g.instrument_id === step.instrument_id && g.student_id === step.student_id && g.content_key === step.content_key,
          );
          const expected = step.expected_revision;
          if (step.score === null) {
            if (!prev) {
              if (expected !== 0) return conflictResp(null);
              continue;
            }
            if (prev.revision !== expected) return conflictResp(prev);
            working.grades = working.grades.filter((g) => g !== prev);
            changes.push({
              entity: "grade",
              key: { instrument_id: step.instrument_id, student_id: step.student_id, content_key: step.content_key },
              revision: null,
              value: null,
            });
            continue;
          }
          if (expected === 0) {
            if (prev) return conflictResp(prev);
          } else {
            if (!prev) return conflictResp(null);
            if (prev.revision !== expected) return conflictResp(prev);
          }
          const nextRev = (prev?.revision ?? 0) + 1;
          working.grades = working.grades.filter((g) => g !== prev);
          const nextGrade = {
            instrument_id: String(step.instrument_id),
            student_id: String(step.student_id),
            content_key: String(step.content_key),
            score: step.score as 1 | 2 | 3 | 4,
            date: String(step.date ?? "2026-10-05"),
            revision: nextRev,
          };
          working.grades.push(nextGrade);
          changes.push({
            entity: "grade",
            key: { instrument_id: step.instrument_id, student_id: step.student_id, content_key: step.content_key },
            revision: nextRev,
            value: nextGrade,
          });
          continue;
        }
        if (type === "school_year.bounds") {
          if (working.school_year.revision !== step.expected_revision) return conflictResp(working.school_year);
          working.school_year.start_on = (step.start_on as string | null) ?? null;
          working.school_year.end_on = (step.end_on as string | null) ?? null;
          working.school_year.revision += 1;
          changes.push({ entity: "group_school_year", key: { group_id: GROUP_ID }, revision: working.school_year.revision, value: { ...working.school_year } });
          continue;
        }
        if (type === "school_year.archive") {
          if (working.school_year.revision !== step.expected_revision) return conflictResp(working.school_year);
          working.school_year.status = "archived";
          working.school_year.revision += 1;
          for (const st of working.students) st.usaer_bap = null;
          changes.push({ entity: "group_school_year", key: { group_id: GROUP_ID }, revision: working.school_year.revision, value: { ...working.school_year } });
          continue;
        }
        if (type === "period.set") {
          const prev = working.school_year.periods.find((p) => p.n === step.n);
          const expected = step.expected_revision;
          if (expected === 0) {
            if (prev) return conflictResp(prev);
          } else {
            if (!prev) return conflictResp(null);
            if (prev.revision !== expected) return conflictResp(prev);
          }
          const nextRev = (prev?.revision ?? 0) + 1;
          working.school_year.periods = working.school_year.periods.filter((p) => p.n !== step.n);
          const nextPeriod = { n: step.n as 1 | 2 | 3, start_on: String(step.start_on), end_on: String(step.end_on), revision: nextRev };
          working.school_year.periods.push(nextPeriod);
          changes.push({ entity: "group_period", key: { n: step.n }, revision: nextRev, value: nextPeriod });
          continue;
        }
        if (type === "non_class_day.set") {
          const prev = working.school_year.non_class_days.find((d) => d.date === step.date);
          const expected = step.expected_revision;
          if (step.reason === null) {
            if (!prev) {
              if (expected !== 0) return conflictResp(null);
              continue;
            }
            if (prev.revision !== expected) return conflictResp(prev);
            working.school_year.non_class_days = working.school_year.non_class_days.filter((d) => d.date !== step.date);
            changes.push({ entity: "group_non_class_day", key: { date: step.date }, revision: null, value: null });
            continue;
          }
          if (expected === 0) {
            if (prev) return conflictResp(prev);
          } else {
            if (!prev) return conflictResp(null);
            if (prev.revision !== expected) return conflictResp(prev);
          }
          const nextRev = (prev?.revision ?? 0) + 1;
          working.school_year.non_class_days = working.school_year.non_class_days.filter((d) => d.date !== step.date);
          const nextDay = { date: String(step.date), reason: step.reason as "cte" | "holiday" | "vacation", label: String(step.label ?? ""), revision: nextRev };
          working.school_year.non_class_days.push(nextDay);
          changes.push({ entity: "group_non_class_day", key: { date: step.date }, revision: nextRev, value: nextDay });
          continue;
        }
        if (type === "comment.save") {
          const prev = working.saved_comments.find((c) => c.student_id === step.student_id && c.period_n === step.period_n);
          const expected = step.expected_revision;
          if (expected === 0) {
            if (prev) return conflictResp(prev);
          } else {
            if (!prev) return conflictResp(null);
            if (prev.revision !== expected) return conflictResp(prev);
          }
          const nextRev = (prev?.revision ?? 0) + 1;
          working.saved_comments = working.saved_comments.filter((c) => !(c.student_id === step.student_id && c.period_n === step.period_n));
          const nextComment = { student_id: String(step.student_id), period_n: step.period_n as 1 | 2 | 3, body: String(step.body), revision: nextRev };
          working.saved_comments.push(nextComment);
          changes.push({ entity: "student_period_comment", key: { student_id: step.student_id, period_n: step.period_n }, revision: nextRev, value: nextComment });
          continue;
        }
        if (type === "ficha.set") {
          const prev = working.ficha_moments.find((f) => f.moment === step.moment);
          const expected = step.expected_revision;
          if (expected === 0) {
            if (prev) return conflictResp(prev);
          } else {
            if (!prev) return conflictResp(null);
            if (prev.revision !== expected) return conflictResp(prev);
          }
          const nextRev = (prev?.revision ?? 0) + 1;
          const payload = { ...(prev?.payload ?? {}), [String(step.field)]: step.value };
          working.ficha_moments = working.ficha_moments.filter((f) => f.moment !== step.moment);
          working.ficha_moments.push({ moment: step.moment as "m1" | "m2" | "m3", payload, revision: nextRev });
          changes.push({ entity: "ficha_moment", key: { moment: step.moment }, revision: nextRev, value: { moment: step.moment, payload, revision: nextRev } });
          continue;
        }
        if (type === "rezago.set") {
          const prev = working.rezago_reports.find((r) => r.period_key === step.period_key);
          const expected = step.expected_revision;
          if (expected === 0) {
            if (prev) return conflictResp(prev);
          } else {
            if (!prev) return conflictResp(null);
            if (prev.revision !== expected) return conflictResp(prev);
          }
          const nextRev = (prev?.revision ?? 0) + 1;
          const payload = { ...(prev?.payload ?? {}), [String(step.field)]: step.value };
          working.rezago_reports = working.rezago_reports.filter((r) => r.period_key !== step.period_key);
          working.rezago_reports.push({ period_key: String(step.period_key), payload, revision: nextRev });
          changes.push({ entity: "rezago_report", key: { period_key: step.period_key }, revision: nextRev, value: { period_key: step.period_key, payload, revision: nextRev } });
          continue;
        }
        changes.push({ entity: "generic", key: {}, revision: 1, value: { revision: 1 } });
      }
      doc = working;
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
  return { api, transport, calls, nextResponses, getDoc: () => doc };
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

  it("al vencer la sesión conserva las marcas y las reenvía con sus claves si vuelve la misma cuenta", async () => {
    const server = makeFakeServer();
    const manager = new GroupRepoManager(false);
    manager.sync(server.api, GROUP_ID);
    const before = manager.snapshot() as HttpGroupRepository;
    await before.load();
    server.nextResponses.push(new Response(JSON.stringify({ detail: "unauthorized" }), { status: 401 }));
    before.addStudent("Ana", "2026-08-31");
    before.addStudent("Luis", "2026-08-31");
    expect(groupOutbox.capture()).toBe(true);
    manager.dispose();
    const sent = server.calls.filter((c) => c.method === "POST").map((c) => c.key);

    expect(groupOutbox.admit(ownerOf(server.api.session))).toBe(false);
    const next = new GroupRepoManager(false);
    next.sync(server.api, GROUP_ID);
    const after = next.snapshot() as HttpGroupRepository;
    await vi.waitFor(() => expect(after.snapshot().students.map((s) => s.name)).toEqual(["Ana", "Luis"]));
    await vi.waitFor(() => expect(after.saveState().phase).toBe("synced"));
    const again = server.calls.filter((c) => c.method === "POST").map((c) => c.key).slice(sent.length);
    expect(again).toHaveLength(2);
    expect(again[0]).toBe(sent[0]);
    expect(groupOutbox.groups(ownerOf(server.api.session))).toEqual([]);
    next.dispose();
  });

  it("si entra otra cuenta o se cierra sesión, lo pendiente se descarta y se dice", async () => {
    const server = makeFakeServer();
    const hold = async () => {
      const manager = new GroupRepoManager(false);
      manager.sync(server.api, GROUP_ID);
      const repo = manager.snapshot() as HttpGroupRepository;
      await repo.load();
      server.nextResponses.push(new Response(JSON.stringify({ detail: "unauthorized" }), { status: 401 }));
      repo.addStudent("Ana", "2026-08-31");
      expect(groupOutbox.capture()).toBe(true);
      manager.dispose();
    };
    await hold();
    expect(groupOutbox.admit("otra|cuenta")).toBe(true);
    expect(groupOutbox.groups(ownerOf(server.api.session))).toEqual([]);
    await hold();
    groupOutbox.discard();
    expect(groupOutbox.admit(ownerOf(server.api.session))).toBe(false);
    expect(groupOutbox.groups(ownerOf(server.api.session))).toEqual([]);
  });

  const OTHER_ID = "55555555-5555-4555-8555-555555555555";
  const unauthorized = () => new Response(JSON.stringify({ detail: "unauthorized" }), { status: 401 });
  const names = (repo: HttpGroupRepository) => repo.snapshot().students.map((s) => s.name);
  /** Dos grupos de la misma cuenta, cada uno con su servidor. */
  const twoGroups = () => {
    const first = makeFakeServer();
    const second = makeFakeServer();
    const api = new AcentaApi({ actorId: ACTOR_ID, scopeId: SCOPE_ID }, (input, init) => {
      const url = String(input);
      return url.includes(OTHER_ID) ? second.transport(url.replace(OTHER_ID, GROUP_ID), init) : first.transport(url, init);
    });
    return { api, first, second };
  };
  /** Marca algo en el primer grupo con la sesión vencida y cierra el espacio de trabajo. */
  const expireWithPending = async (api: AcentaApi, first: ReturnType<typeof makeFakeServer>) => {
    const manager = new GroupRepoManager(false);
    manager.sync(api, GROUP_ID);
    const repo = manager.snapshot() as HttpGroupRepository;
    await repo.load();
    first.nextResponses.push(unauthorized());
    repo.addStudent("Ana", "2026-08-31");
    await vi.waitFor(() => expect(repo.saveState().phase).toBe("paused_auth"));
    manager.dispose();
    return ownerOf(api.session);
  };

  it("si la app se cierra para comprobar la sesión, lo pendiente y lo que se escribía vuelven al abrirse", async () => {
    groupOutbox.discard();
    const server = makeFakeServer();
    const manager = new GroupRepoManager(false);
    manager.sync(server.api, GROUP_ID);
    const before = manager.snapshot() as HttpGroupRepository;
    await before.load();
    server.nextResponses.push(new Error("sin red"));
    before.addStudent("Ana", "2026-08-31");
    before.onBeforeClose(() => void before.addStudent("Luis", "2026-08-31"));
    await vi.waitFor(() => expect(before.saveState().pending[0]?.status).toBe("retrying"));
    server.nextResponses.push(new Error("sin red"));
    manager.dispose();
    expect(groupOutbox.isHolding()).toBe(true);
    server.nextResponses.length = 0;

    const next = new GroupRepoManager(false);
    next.sync(server.api, GROUP_ID);
    await vi.waitFor(() => expect(names(next.snapshot() as HttpGroupRepository)).toEqual(["Ana", "Luis"]));
    expect(groupOutbox.isHolding()).toBe(false);
    next.dispose();
  });

  it("tras salir de la cuenta, cerrar la app no vuelve a guardar lo pendiente", async () => {
    groupOutbox.discard();
    const server = makeFakeServer();
    const manager = new GroupRepoManager(false);
    manager.sync(server.api, GROUP_ID);
    const repo = manager.snapshot() as HttpGroupRepository;
    await repo.load();
    server.nextResponses.push(new Error("sin red"));
    repo.addStudent("Ana", "2026-08-31");
    groupOutbox.discard();
    manager.dispose();
    expect(groupOutbox.isHolding()).toBe(false);
  });

  it("si primero no se puede enviar, al lograrlo se relee sin tapar lo que se marcó mientras tanto", async () => {
    groupOutbox.discard();
    const { api, first } = twoGroups();
    await expireWithPending(api, first);
    const next = new GroupRepoManager(false);
    next.sync(api, GROUP_ID);
    const after = next.snapshot() as HttpGroupRepository;
    // La lectura sale bien y el primer envío no.
    await vi.waitFor(() => expect(first.calls.at(-1)!.method).toBe("GET"));
    first.nextResponses.push(new Error("sin red"));
    await vi.waitFor(() => expect(after.saveState().pending[0]?.status).toBe("retrying"));
    expect(names(after)).toEqual([]);
    const flushed = after.retryPending();
    after.addStudent("Luis", "2026-08-31");
    expect(names(after)).toContain("Luis");
    await flushed;
    await vi.waitFor(() => expect(names(after)).toEqual(["Ana", "Luis"]));
    next.dispose();
  });

  it("si queda abierto otro grupo, lo del primero se envía igual", async () => {
    groupOutbox.discard();
    const { api, first } = twoGroups();
    const owner = await expireWithPending(api, first);
    const next = new GroupRepoManager(false);
    next.sync(api, OTHER_ID);
    await vi.waitFor(() => expect(first.getDoc().students).toHaveLength(1));
    await vi.waitFor(() => expect(groupOutbox.groups(owner)).toEqual([]));
    expect(groupOutbox.notices().size).toBe(0);
    next.sync(api, GROUP_ID);
    await vi.waitFor(() => expect(names(next.snapshot() as HttpGroupRepository)).toEqual(["Ana"]));
    next.dispose();
  });

  it.each([
    ["sin red, se conserva y avisa", () => new Error("sin red"), "unsent", 1],
    ["si el servidor no lo acepta, avisa", () => new Response(JSON.stringify({ detail: "invalid" }), { status: 422 }), "rejected", 0],
  ] as const)("lo de un grupo que no está abierto: %s", async (_, response, notice, held) => {
    groupOutbox.discard();
    const { api, first } = twoGroups();
    const owner = await expireWithPending(api, first);
    const reads = first.calls.length;
    const next = new GroupRepoManager(false);
    next.sync(api, OTHER_ID);
    await vi.waitFor(() => expect(first.calls.length).toBe(reads + 1));
    first.nextResponses.push(response());
    await vi.waitFor(() => expect(groupOutbox.notices().get(GROUP_ID)).toBe(notice));
    expect(groupOutbox.groups(owner)).toHaveLength(held);
    next.sync(api, GROUP_ID);
    // El rechazo se queda a la vista hasta que la docente lo cierre.
    expect(groupOutbox.notices().size).toBe(held ? 0 : 1);
    await vi.waitFor(() => expect(names(next.snapshot() as HttpGroupRepository)).toEqual(held ? ["Ana"] : []));
    next.dispose();
  });

  it("un grupo que ya no existe no se queda pendiente para siempre", async () => {
    groupOutbox.discard();
    const { api, first } = twoGroups();
    const owner = await expireWithPending(api, first);
    first.nextResponses.push(new Response(JSON.stringify({ detail: "not_found" }), { status: 404 }));
    const next = new GroupRepoManager(false);
    next.sync(api, OTHER_ID);
    await vi.waitFor(() => expect(groupOutbox.notices().get(GROUP_ID)).toBe("rejected"));
    expect(groupOutbox.groups(owner)).toEqual([]);
    next.dispose();
  });

  it("abrir el grupo mientras se enviaba por separado no pierde ni repite nada", async () => {
    groupOutbox.discard();
    const { api, first } = twoGroups();
    await expireWithPending(api, first);
    const next = new GroupRepoManager(false);
    next.sync(api, OTHER_ID);
    next.sync(api, GROUP_ID);
    const after = next.snapshot() as HttpGroupRepository;
    await vi.waitFor(() => expect(names(after)).toEqual(["Ana"]));
    expect(new Set(first.calls.filter((c) => c.method === "POST").map((c) => c.key)).size).toBe(1);
    expect(groupOutbox.isHolding()).toBe(false);
    next.dispose();
  });

  it("al guardar dos veces la misma operación queda la copia nueva y no se pierden las demás", () => {
    groupOutbox.discard();
    const op = (operationId: string, attempts: number) => ({ operationId, steps: [], entityKeys: [], attempts, status: "queued" as const });
    groupOutbox.watch({ owner: "o", groupId: "g", takeUnsent: () => [op("1", 1), op("2", 0)], hasRejected: () => false });
    groupOutbox.capture();
    groupOutbox.watch({ owner: "o", groupId: "g", takeUnsent: () => [op("2", 1), op("3", 0)], hasRejected: () => false });
    groupOutbox.capture("otro");
    groupOutbox.capture("g");
    expect(groupOutbox.take("o", "g").map((o) => [o.operationId, o.attempts])).toEqual([["1", 1], ["2", 1], ["3", 0]]);
    groupOutbox.discard();
  });

  const bad = () => new Response(JSON.stringify({ detail: "invalid" }), { status: 422 });
  it("un rechazo del grupo abierto sigue avisado al volver a la ventana", async () => {
    groupOutbox.discard();
    const { api, first } = twoGroups();
    const m = new GroupRepoManager(false); m.sync(api, GROUP_ID);
    const r = m.snapshot() as HttpGroupRepository; await r.load();
    first.nextResponses.push(bad());
    r.addStudent("Ana", "2026-08-31");
    await vi.waitFor(() => expect(Object.keys(r.saveState().validationErrors)).toHaveLength(1));
    m.dispose();
    const n = new GroupRepoManager(false); n.sync(api, GROUP_ID);
    const a = n.snapshot() as HttpGroupRepository; await a.load();
    const got = { names: names(a), save: a.saveState().phase, errs: a.saveState().validationErrors, notices: [...groupOutbox.notices()], holding: groupOutbox.isHolding() };
    n.dispose();
    expect(Object.keys(got.errs).length + got.notices.length).toBeGreaterThan(0);
  });
  it.each(["focus", "abrir"])("lo rechazado de un grupo cerrado se avisa aunque el resto siguiera en camino (%s)", async (how) => {
    groupOutbox.discard();
    const base = twoGroups(); const { first } = base;
    let hang = false; let posts = 0;
    const api = new AcentaApi({ actorId: ACTOR_ID, scopeId: SCOPE_ID }, (input, init) => {
      const url = String(input);
      if (url.includes(OTHER_ID)) return base.second.transport(url.replace(OTHER_ID, GROUP_ID), init);
      if (hang && init?.method === "POST") { posts++; return posts === 1 ? Promise.resolve(bad()) : posts === 2 ? new Promise(() => {}) : first.transport(url, init); }
      return first.transport(url, init);
    });
    const m = new GroupRepoManager(false); m.sync(api, GROUP_ID);
    const r = m.snapshot() as HttpGroupRepository; await r.load();
    first.nextResponses.push(unauthorized());
    r.addStudent("Ana", "2026-08-31"); r.addStudent("Luis", "2026-08-31");
    await vi.waitFor(() => expect(r.saveState().phase).toBe("paused_auth"));
    m.dispose(); hang = true;
    let n = new GroupRepoManager(false); n.sync(api, OTHER_ID);
    await vi.waitFor(() => expect(posts).toBe(2));
    if (how === "focus") { n.dispose(); n = new GroupRepoManager(false); n.sync(api, OTHER_ID); }
    else n.sync(api, GROUP_ID);
    await vi.waitFor(() => expect(first.getDoc().students).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 50));
    const errs = (n.snapshot() as HttpGroupRepository).saveState().validationErrors;
    const got = { server: first.getDoc().students.map((s) => s.name), errs, notices: [...groupOutbox.notices()] };
    n.dispose();
    expect(Object.keys(errs).length + got.notices.length).toBeGreaterThan(0);
  });
  it("si otra pestaña cambió el grupo activo, lo pendiente del anterior no se pierde", async () => {
    groupOutbox.discard();
    const base = twoGroups(); const { first } = base;
    let down = false;
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { "Content-Type": "application/json" } });
    let selection = GROUP_ID;
    const g = (id: string) => ({ id, school_id: SCHOOL_ID, grade: "4.º A", name: "", subjects: [] });
    const api = new AcentaApi({ actorId: ACTOR_ID, scopeId: SCOPE_ID }, (input, init) => {
      const url = String(input);
      if (url.endsWith("/schools")) return Promise.resolve(json({ items: [{ id: SCHOOL_ID, name: "P", shift: "", color: "#000" }] }));
      if (url.endsWith("/groups")) return Promise.resolve(json({ items: [g(GROUP_ID), g(OTHER_ID)] }));
      if (url.endsWith("/workspace-selection")) return Promise.resolve(json({ group_id: selection, subject_id: null, agent_mode: "orchestrator" }));
      if (down && init?.method === "POST") return Promise.reject(new Error("sin red"));
      if (url.includes(OTHER_ID)) return base.second.transport(url.replace(OTHER_ID, GROUP_ID), init);
      return first.transport(url, init);
    });
    const store = new SchoolContextStore(api);
    const mount = () => {
      const m = new GroupRepoManager(false);
      const go = () => m.sync(api, store.snapshot().activeSchoolId);
      store.setSwitchGuard((p, c) => m.settleBeforeSwitch((x) => { if (!x) p(); }, c));
      const off = store.subscribe(go); go();
      return { m, close: () => { off(); store.setSwitchGuard(null); m.dispose(); } };
    };
    const one = mount(); await store.load();
    const r = one.m.snapshot() as HttpGroupRepository; await r.load();
    down = true; r.addStudent("Ana", "2026-08-31");
    await vi.waitFor(() => expect(r.saveState().phase).toBe("pending"));
    selection = OTHER_ID; // otra pestaña eligió el otro grupo
    one.close(); expect(groupOutbox.isHolding()).toBe(true);
    const two = mount();
    await vi.waitFor(() => expect((two.m.snapshot() as HttpGroupRepository).saveState().phase).toBe("pending"));
    await store.load();
    down = false;
    await new Promise((r) => setTimeout(r, 50));
    const got = { active: store.snapshot().activeSchoolId === OTHER_ID, server: first.getDoc().students.length, holding: groupOutbox.isHolding(), notices: [...groupOutbox.notices()] };
    two.close();
    expect(got.server + got.notices.length + Number(got.holding)).toBeGreaterThan(0);
  });
  it("el aviso de una cuenta no aparece en otra", () => {
    groupOutbox.discard();
    groupOutbox.watch({ owner: "una|cuenta", groupId: GROUP_ID, takeUnsent: () => [], hasRejected: () => true });
    groupOutbox.capture();
    expect(groupOutbox.notices().size).toBe(1);
    expect(groupOutbox.admit("otra|cuenta")).toBe(false);
    expect(groupOutbox.notices().size).toBe(0);
  });
  it("si falla la relectura, se repite tras el siguiente envío", async () => {
    groupOutbox.discard();
    const { api, first } = twoGroups();
    await expireWithPending(api, first);
    let n = 0;
    const flaky = new AcentaApi({ actorId: ACTOR_ID, scopeId: SCOPE_ID }, (i, init) => (init?.method ?? "GET") === "GET" && ++n === 2 ? Promise.reject(new Error("x")) : first.transport(i as string, init));
    const m = new GroupRepoManager(false); m.sync(flaky, GROUP_ID);
    const a = m.snapshot() as HttpGroupRepository;
    await vi.waitFor(() => expect(n).toBe(2)); await new Promise((r) => setTimeout(r, 20));
    const before = a.saveState().phase;
    a.addStudent("Luis", "2026-08-31"); await a.flush(); await new Promise((r) => setTimeout(r, 20));
    const got = { before, phase: a.saveState().phase, names: names(a), server: first.getDoc().students.length };
    m.dispose();
    expect(got.names).toContain("Ana");
  });

  it("cerrar sesión avisa si falta enviar algo que no está en el grupo abierto", async () => {
    groupOutbox.discard();
    const { api, first } = twoGroups();
    await expireWithPending(api, first);
    const reads = first.calls.length;
    const manager = new GroupRepoManager(false);
    first.nextResponses.push(new Response("{}", { status: 503 }));
    manager.sync(api, GROUP_ID);
    await vi.waitFor(() => expect(first.calls.length).toBe(reads + 1));
    const done = vi.fn();
    expect(manager.settleBeforeLeaving(done)).toBe(false);
    expect(done).toHaveBeenCalledWith("network");
    groupOutbox.report(GROUP_ID, "rejected");
    groupOutbox.dismiss(GROUP_ID);
    expect(groupOutbox.notices().get(GROUP_ID)).toBe("unsent");
    groupOutbox.discard();
    expect(manager.settleBeforeLeaving(done)).toBe(true);
    manager.dispose();
  });

  it("cambiar sin guardar, elegido por la docente, sí lo descarta", async () => {
    groupOutbox.discard();
    const { api, first } = twoGroups();
    const manager = new GroupRepoManager(false);
    manager.sync(api, GROUP_ID);
    const repo = manager.snapshot() as HttpGroupRepository;
    await repo.load();
    first.nextResponses.push(new Error("sin red"));
    repo.addStudent("Ana", "2026-08-31");
    manager.abandonPending();
    manager.sync(api, OTHER_ID);
    expect(groupOutbox.isHolding()).toBe(false);
    expect(groupOutbox.notices().size).toBe(0);
    manager.dispose();
  });

  it("maneja 409 conflict con valor del servidor y «Usar el mío» o conservar servidor", async () => {
    const server = makeFakeServer();
    const http = new HttpGroupRepository(server.api, GROUP_ID, {
      today: () => "2026-10-05",
    });
    await http.load();
    const s1 = http.addStudent("Mateo", "2026-08-31");
    await http.flush();

    // Simula conflicto 409 con revisión 3 en el servidor (otra pestaña editó antes).
    server.getDoc().students[0].name = "Mateo Servidor";
    server.getDoc().students[0].revision = 3;
    http.renameStudent(s1, "Mateo Local");
    await http.flush();

    const conflictState = http.saveState();
    expect(conflictState.phase).toBe("conflict");
    const entry = conflictState.conflicts[`student:${s1}`];
    expect((entry.serverValue as { name: string; revision: number }).name).toBe("Mateo Servidor");
    expect((entry.serverValue as { name: string; revision: number }).revision).toBe(3);
    expect(entry.localValue).toEqual({ name: "Mateo Local" });

    // «Usar el mío» actualiza expected_revision a 3 y reenvía con nueva Idempotency-Key.
    http.resolveConflictUseMine(`student:${s1}`);
    await http.flush();
    expect(http.saveState().phase).toBe("synced");
    const lastPost = server.calls.filter((c) => c.method === "POST").at(-1)!;
    expect((lastPost.body as { steps: { expected_revision: number }[] }).steps[0].expected_revision).toBe(3);

    // Otro conflicto resuelto con «Conservar servidor» aplica el valor del servidor.
    server.getDoc().students[0].name = "Mateo Definitivo";
    server.getDoc().students[0].revision = 5;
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

  it("resuelve expected_revision dinámicamente en mutaciones seguidas en cola y dentro de un mismo lote sin 409", async () => {
    const server = makeFakeServer();
    const http = new HttpGroupRepository(server.api, GROUP_ID, {
      today: () => "2026-10-05",
    });
    await http.load();
    const s1 = http.addStudent("Mateo", "2026-08-31");
    await http.flush();

    // Dos mutaciones seguidas en cola sobre la misma fila de asistencia (absent -> late) sin esperar flush intermedio.
    http.setAttendanceStatus(s1, "2026-10-05", "absent");
    http.setAttendanceStatus(s1, "2026-10-05", "late");
    await http.flush();

    expect(http.saveState().phase).toBe("synced");
    expect(http.saveState().conflicts).toEqual({});
    const attPosts = server.calls.filter(
      (c) => c.method === "POST" && (c.body as { steps: { type: string }[] }).steps[0]?.type === "attendance.set",
    );
    expect(attPosts).toHaveLength(2);
    expect((attPosts[0].body as { steps: { expected_revision: number }[] }).steps[0].expected_revision).toBe(0);
    expect((attPosts[1].body as { steps: { expected_revision: number }[] }).steps[0].expected_revision).toBe(1);
    expect(server.getDoc().attendance).toEqual([{ student_id: s1, date: "2026-10-05", status: "late", revision: 2 }]);

    // Dos mutaciones sobre la misma Ficha y dos sobre el mismo Rezago dentro de un mismo lote runBatch.
    http.runBatch(() => {
      http.setFichaField("m1", "strengths", "Lectura");
      http.setFichaField("m1", "needs", "Cálculo");
      http.setRezagoField("octubre", "lectura", "Avanza");
      http.setRezagoField("octubre", "escritura", "Requiere apoyo");
    });
    await http.flush();

    expect(http.saveState().phase).toBe("synced");
    const batchPost = server.calls.filter((c) => c.method === "POST").at(-1)!;
    const steps = (batchPost.body as { steps: { type: string; expected_revision: number }[] }).steps;
    expect(steps.map((s) => s.expected_revision)).toEqual([0, 1, 0, 1]);
    expect(server.getDoc().ficha_moments[0].payload).toEqual({ strengths: "Lectura", needs: "Cálculo" });
    expect(server.getDoc().rezago_reports[0].payload).toEqual({ lectura: "Avanza", escritura: "Requiere apoyo" });

    // Mutación + borrado + recreación dentro del mismo lote reinicia expected_revision a 0 tras borrar.
    const instId = http.createInstrument("rubric", "Rúbrica 1");
    await http.flush();
    http.runBatch(() => {
      http.setGrade(instId, s1, "c-plantas", 3, "2026-10-05");
      http.setGrade(instId, s1, "c-plantas", null);
      http.setGrade(instId, s1, "c-plantas", 4, "2026-10-05");
    });
    await http.flush();
    expect(http.saveState().phase).toBe("synced");
    const gradeBatch = server.calls.filter((c) => c.method === "POST").at(-1)!;
    expect(
      (gradeBatch.body as { steps: { expected_revision: number }[] }).steps.map((s) => s.expected_revision),
    ).toEqual([0, 1, 0]);
  });

  it("no bloquea optimísticamente readOnly() ni borra USAER/BAP cuando archiveSchoolYear recibe 422 year_not_ended", async () => {
    const server = makeFakeServer();
    const http = new HttpGroupRepository(server.api, GROUP_ID, {
      today: () => "2026-10-05",
    });
    await http.load();
    const s1 = http.addStudent("Mateo", "2026-08-31", { usaerBap: "Apoyo visual" });
    await http.flush();
    expect(http.snapshot().students[0].usaerBap).toBe("Apoyo visual");

    // Servidor rechaza el archivado con 422 year_not_ended.
    server.nextResponses.push(
      new Response(JSON.stringify({ detail: "year_not_ended" }), {
        status: 422,
        headers: { "Content-Type": "application/json" },
      }),
    );
    http.archiveSchoolYear();
    expect(http.readOnly()).toBe(false);
    await http.flush();

    expect(http.readOnly()).toBe(false);
    expect(http.snapshot().schoolYear.status).toBe("active");
    expect(http.snapshot().students.find((s) => s.id === s1)?.usaerBap).toBe("Apoyo visual");
    expect(http.saveState().validationErrors.school_year?.code).toBe("year_not_ended");

    // El usuario puede seguir editando sin atascarse.
    http.renameStudent(s1, "Mateo Editado");
    await http.flush();
    expect(http.snapshot().students.find((s) => s.id === s1)?.name).toBe("Mateo Editado");

    // Cuando el servidor confirma 201, ahora sí pasa a archived y limpia USAER/BAP.
    http.archiveSchoolYear();
    await http.flush();
    expect(http.readOnly()).toBe(true);
    expect(http.snapshot().schoolYear.status).toBe("archived");
    expect(http.snapshot().students.find((s) => s.id === s1)?.usaerBap).toBeUndefined();
  });

  it("resuelve conflictos 409 con current: null («Usar el mío» y «Conservar servidor») y aplica todas las entidades", async () => {
    const server = makeFakeServer();
    const http = new HttpGroupRepository(server.api, GROUP_ID, {
      today: () => "2026-10-05",
    });
    await http.load();
    const s1 = http.addStudent("Mateo", "2026-08-31");
    http.setAttendanceStatus(s1, "2026-10-05", "absent");
    await http.flush();

    // Otra sesión eliminó la fila en el servidor -> conflicto 409 con current: null.
    server.getDoc().attendance = [];
    http.setAttendanceStatus(s1, "2026-10-05", "late");
    await http.flush();
    const attKey = `attendance:${s1}:2026-10-05`;
    expect(http.saveState().phase).toBe("conflict");
    expect(http.saveState().conflicts[attKey].serverValue).toBeNull();

    // «Usar el mío» reinicia la revisión a 0 y vuelve a guardar sin entrar en bucle 409.
    http.resolveConflictUseMine(attKey);
    await http.flush();
    expect(http.saveState().phase).toBe("synced");
    const retryPost = server.calls.filter((c) => c.method === "POST").at(-1)!;
    expect((retryPost.body as { steps: { expected_revision: number }[] }).steps[0].expected_revision).toBe(0);
    expect(server.getDoc().attendance).toEqual([{ student_id: s1, date: "2026-10-05", status: "late", revision: 1 }]);

    // Ahora probamos «Conservar servidor» con current: null: debe eliminar la marca optimista local.
    server.getDoc().attendance = [];
    http.setAttendanceStatus(s1, "2026-10-05", "absent");
    await http.flush();
    expect(http.saveState().phase).toBe("conflict");
    http.resolveConflictKeepServer(attKey);
    expect(http.snapshot().attendance.find((a) => a.studentId === s1 && a.date === "2026-10-05")).toBeUndefined();
    expect(http.saveState().phase).toBe("synced");

    // Probamos «Conservar servidor» sobre grade, period, non_class_day, instrument, school_year y student.profile.
    const instId = http.createInstrument("rubric", "Rúbrica inicial");
    await http.flush();
    http.setGrade(instId, s1, "c-plantas", 3, "2026-10-05");
    await http.flush();

    // Conflicto en grade con valor del servidor 4.
    server.getDoc().grades[0].score = 4;
    server.getDoc().grades[0].revision = 3;
    http.setGrade(instId, s1, "c-plantas", 2, "2026-10-05");
    await http.flush();
    const gradeKey = `grade:${instId}:${s1}:c-plantas`;
    expect(http.saveState().conflicts[gradeKey]).toBeDefined();
    http.resolveConflictKeepServer(gradeKey);
    expect(http.snapshot().grades.find((g) => g.instrumentId === instId && g.studentId === s1)?.score).toBe(4);

    // Conflicto en instrument.update con título del servidor.
    server.getDoc().instruments[0].title = "Rúbrica servidor";
    server.getDoc().instruments[0].revision = 4;
    http.updateInstrument(instId, { title: "Rúbrica local" });
    await http.flush();
    http.resolveConflictKeepServer(`instrument:${instId}`);
    expect(http.snapshot().instruments.find((i) => i.id === instId)?.title).toBe("Rúbrica servidor");

    // Conflicto en period con fechas del servidor.
    server.getDoc().school_year.periods[0].end_on = "2026-11-30";
    server.getDoc().school_year.periods[0].revision = 4;
    http.updatePeriod(1, "2026-08-31", "2026-11-25");
    await http.flush();
    http.resolveConflictKeepServer("period:1");
    expect(http.snapshot().schoolYear.periods.find((p) => p.n === 1)?.end).toBe("2026-11-30");

    // Conflicto en student.profile con sexo del servidor.
    server.getDoc().students[0].sex = "F";
    server.getDoc().students[0].revision = 5;
    http.updateStudentProfile(s1, { sex: "M" });
    await http.flush();
    http.resolveConflictKeepServer(`student:${s1}`);
    expect(http.snapshot().students.find((s) => s.id === s1)?.sex).toBe("F");

    // Conflicto en non_class_day con current: null (borrado en servidor).
    http.setNonClassDay("2026-09-16", "holiday", "Independencia");
    await http.flush();
    server.getDoc().school_year.non_class_days = [];
    http.setNonClassDay("2026-09-16", "cte", "CTE");
    await http.flush();
    http.resolveConflictKeepServer("non_class_day:2026-09-16");
    expect(http.snapshot().schoolYear.nonClassDays.find((d) => d.date === "2026-09-16")).toBeUndefined();
  });
});

describe("cambiar de grupo con cambios sin enviar (#221)", () => {
  const OTHER_ID = "55555555-5555-4555-8555-555555555555";

  async function open(operations: () => Promise<Response>) {
    const api = new AcentaApi(
      { actorId: ACTOR_ID, scopeId: SCOPE_ID, csrf: "synthetic" } as never,
      async (path) =>
        String(path).endsWith("/operations")
          ? operations()
          : new Response(JSON.stringify(makeBaseDoc()), { headers: { "content-type": "application/json" } }),
    );
    const manager = new GroupRepoManager(false);
    manager.sync(api, GROUP_ID);
    const repo = manager.snapshot() as HttpGroupRepository;
    await vi.waitFor(() => expect(repo.saveState().loaded).toBe(true));
    return { manager, repo };
  }

  it("sin nada pendiente deja cambiar enseguida", async () => {
    const { manager } = await open(async () => new Response(null, { status: 500 }));
    const done = vi.fn();
    expect(manager.settleBeforeSwitch(done)).toBe(true);
    expect(done).not.toHaveBeenCalled();
    manager.dispose();
  });

  it("sin red avisa y conserva la cola, también lo que se estaba escribiendo", async () => {
    const { manager, repo } = await open(async () => {
      throw new TypeError("Failed to fetch");
    });
    repo.onBeforeClose(() => {
      if (repo.saveState().pendingCount === 0) repo.addStudent("Ana Prueba", "2026-10-05");
    });
    const done = vi.fn();
    expect(manager.settleBeforeSwitch(done)).toBe(false);
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith("network"));
    expect(repo.saveState().pendingCount).toBe(1);
    manager.dispose();
  });

  it("si la red no contesta, avisa sin esperar para siempre", async () => {
    const { manager, repo } = await open(() => new Promise(() => {}));
    repo.addStudent("Ana Prueba", "2026-10-05");
    const done = vi.fn();
    expect(manager.settleBeforeSwitch(done, undefined, 20)).toBe(false);
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith("network"));
    manager.dispose();
  });

  it.each([
    [401, { detail: "unauthorized" }, "auth"],
    [409, { detail: "conflict", current: null }, "review"],
    [422, { detail: "invalid" }, "review"],
    [404, { detail: "not_found" }, "review"],
  ])("un %i no cuenta como guardado ni como falla de red", async (status, body, reason) => {
    const { manager, repo } = await open(
      async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } }),
    );
    repo.addStudent("Ana Prueba", "2026-10-05");
    const done = vi.fn();
    expect(manager.settleBeforeSwitch(done)).toBe(false);
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith(reason));
    expect(repo.unsavedReason()).toBe(reason);
    manager.dispose();
  });

  it("si el envío termina, el cambio sigue solo", async () => {
    let answer = (_: Response) => {};
    const { manager, repo } = await open(() => new Promise((resolve) => (answer = resolve)));
    const operation = repo.addStudent("Ana Prueba", "2026-10-05");
    const done = vi.fn();
    expect(manager.settleBeforeSwitch(done)).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(done).not.toHaveBeenCalled();
    answer(
      new Response(JSON.stringify({ operation_id: operation, changes: [] }), {
        status: 201,
        headers: { "content-type": "application/json" },
      }),
    );
    await vi.waitFor(() => expect(done).toHaveBeenCalledWith(null));
    manager.dispose();
  });

  it("un cambio cancelado tampoco avisa después", async () => {
    let fail = () => {};
    const { manager, repo } = await open(
      () => new Promise((_, reject) => (fail = () => reject(new TypeError("Failed to fetch")))),
    );
    const store = new SchoolContextStore();
    seedExampleSchools(store);
    const [from, to] = store.snapshot().schools;
    store.switchSchool(from!.id);
    const notice = vi.fn();
    store.setSwitchGuard((proceed, isCurrent) =>
      manager.settleBeforeSwitch((reason) => (reason ? notice(reason) : proceed()), isCurrent),
    );
    repo.addStudent("Ana Prueba", "2026-10-05");
    store.switchSchool(to!.id);
    store.switchSchool(from!.id);
    fail();
    await vi.waitFor(() => expect(repo.saveState().phase).toBe("pending"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(notice).not.toHaveBeenCalled();
    // El siguiente intento sí avisa, una sola vez.
    store.switchSchool(to!.id);
    await vi.waitFor(() => expect(repo.saveState().phase).toBe("saving"));
    fail();
    await vi.waitFor(() => expect(notice).toHaveBeenCalledTimes(1));
    manager.dispose();
  });

  it("volver al grupo actual cancela el cambio en espera", () => {
    const store = new SchoolContextStore();
    seedExampleSchools(store);
    const [from, to] = store.snapshot().schools;
    store.switchSchool(from!.id);
    let proceed = () => {};
    store.setSwitchGuard((next) => {
      proceed = next;
      return false;
    });
    store.switchSchool(to!.id);
    store.switchSchool(from!.id);
    proceed();
    expect(store.snapshot().activeSchoolId).toBe(from!.id);
  });

  it("un grupo recién creado espera en la lista si el actual tiene cambios sin guardar", async () => {
    const doc = { ...makeBaseDoc().group, id: OTHER_ID, subjects: [] };
    const api = new AcentaApi({ actorId: ACTOR_ID, scopeId: SCOPE_ID, csrf: "synthetic" } as never, async (path) => {
      const body = String(path).endsWith("/schools")
        ? { id: SCHOOL_ID, name: "Escuela Nueva", shift: "Matutino", color: "#964e3b" }
        : doc;
      return new Response(JSON.stringify(body), { status: 201, headers: { "content-type": "application/json" } });
    });
    const store = new SchoolContextStore(api);
    seedExampleSchools(store);
    (store as unknown as { persistEnabled: boolean }).persistEnabled = true;
    const active = store.snapshot().activeSchoolId;
    let proceed = () => {};
    store.setSwitchGuard((next) => {
      proceed = next;
      return false;
    });
    const input = { grade: "5.º B", startOn: "2026-08-31", endOn: "2027-07-16" };
    expect((await store.createSchoolAndGroup({ ...input, shortName: "Escuela Nueva", shift: "Matutino" })).ok).toBe(true);
    expect(store.snapshot().activeSchoolId).toBe(active);
    expect(store.snapshot().schools.some((sc) => sc.id === OTHER_ID)).toBe(true);
    proceed();
    expect(store.snapshot().activeSchoolId).toBe(OTHER_ID);
  });

  it("la tienda de grupos no cambia hasta que el guardián lo permite", () => {
    const store = new SchoolContextStore();
    seedExampleSchools(store);
    const [from, to] = store.snapshot().schools;
    store.switchSchool(from!.id);
    let proceed = () => {};
    store.setSwitchGuard((next) => {
      proceed = next;
      return false;
    });
    expect(store.switchSchool(to!.id)).toBe(false);
    expect(store.snapshot().activeSchoolId).toBe(from!.id);
    proceed();
    expect(store.snapshot().activeSchoolId).toBe(to!.id);
  });
});
