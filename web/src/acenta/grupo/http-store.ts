/**
 * Repositorio HTTP persistente de «Mi grupo» con cola de envío sólo en memoria
 * (spec 0018, decisiones 28 y 29, issue #187).
 *
 * - `snapshot()` es síncrono sobre una copia local actualizada de forma optimista.
 * - Cada operación conserva su `Idempotency-Key` UUID en todos sus reintentos.
 * - Nada se escribe en `localStorage`, `sessionStorage`, `history` ni en la URL.
 * - `today` es la fecha local del dispositivo.
 */

import { groupOutbox, ownerOf } from "./outbox";
import { ApiError, type AcentaApi } from "../api";
import { BASE_CONTENTS } from "./catalog";
import {
  canSaveUsaerBap,
  type Annex,
  type AnnexMark,
  type Attendance,
  type AttendanceStatus,
  type BehaviorNote,
  type Content,
  type Field,
  type Grade,
  type ISODate,
  type Instrument,
  type InstrumentKind,
  type MonthKey,
  type NonClassReason,
  type Participation,
  type Score,
  type Student,
  type StudentProfile,
} from "./model";
import type {
  GroupConflictEntry,
  GroupRepository,
  GroupSaveState,
  GroupState,
  GroupValidationEntry,
  PendingGroupOperation,
} from "./store";

export interface HttpGroupDocument {
  group: {
    id: string;
    school_id: string;
    school: string;
    grade: string;
    name: string;
    revision: number;
  };
  school_year: {
    group_id: string;
    start_on: string | null;
    end_on: string | null;
    status: "active" | "archived";
    archived_at: string | null;
    revision: number;
    periods: { n: 1 | 2 | 3; start_on: string; end_on: string; revision: number }[];
    non_class_days: {
      date: string;
      reason: NonClassReason;
      label: string;
      revision: number;
    }[];
  };
  students: {
    id: string;
    group_id: string;
    list_number: number;
    name: string;
    joined_on: string;
    left_on: string | null;
    voided_at: string | null;
    sex: "F" | "M" | null;
    repeater: boolean | null;
    own_name: "si" | "en_proceso" | "no" | null;
    writing_level: {
      m1: StudentProfile["writingLevel"] extends infer W ? (W extends { m1?: infer T } ? T | null : never) : never;
      m2: StudentProfile["writingLevel"] extends infer W ? (W extends { m2?: infer T } ? T | null : never) : never;
      m3: StudentProfile["writingLevel"] extends infer W ? (W extends { m3?: infer T } ? T | null : never) : never;
    };
    sisat: {
      lectura: "esperado" | "en_desarrollo" | "requiere_apoyo" | null;
      escritura: "esperado" | "en_desarrollo" | "requiere_apoyo" | null;
      calculo: "esperado" | "en_desarrollo" | "requiere_apoyo" | null;
    };
    notebooks: "al_dia" | "incompletas" | "sin_trabajo" | null;
    usaer_bap: string | null;
    usaer_bap_revision: number;
    revision: number;
  }[];
  attendance: { student_id: string; date: string; status: AttendanceStatus; revision: number }[];
  attendance_taken: string[];
  participations: { student_id: string; date: string; count: number; revision: number }[];
  behavior_notes: { id: string; student_id: string; date: string; note: string; revision: number }[];
  annexes: {
    id: string;
    group_id: string;
    date: string;
    title: string;
    subject: string;
    project: string;
    drive_url: string | null;
    printable_annex_id: string | null;
    revision: number;
  }[];
  annex_marks: { annex_id: string; student_id: string; done: boolean; note: string; revision: number }[];
  custom_contents: { id: string; field: Field; title: string }[];
  instruments: {
    id: string;
    group_id: string;
    kind: InstrumentKind;
    title: string;
    project: string;
    items: { content_key: string; custom_content_id: string | null; position: number }[];
    revision: number;
  }[];
  grades: { instrument_id: string; student_id: string; content_key: string; score: Score; date: string; revision: number }[];
  attachments: { id: string; group_id: string; month: MonthKey; title: string; url: string }[];
  saved_comments: { student_id: string; period_n: 1 | 2 | 3; body: string; revision: number }[];
  ficha_moments: { moment: "m1" | "m2" | "m3"; payload: Record<string, unknown>; revision: number }[];
  rezago_reports: { period_key: string; payload: Record<string, unknown>; revision: number }[];
}

interface OperationReceipt {
  operation_id: string;
  group_revision: number;
  kind: string;
  undoes: string | null;
  created_at: string;
  changes: {
    entity: string;
    key: Record<string, unknown>;
    revision: number | null;
    value: Record<string, unknown> | null;
  }[];
}

export interface HttpGroupRepositoryOptions {
  today?: () => ISODate;
  retryDelayMs?: (attempt: number) => number;
  uuid?: () => string;
}

export function localTodayISO(now: Date = new Date()): ISODate {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const VALIDATION_MESSAGES: Record<string, string> = {
  not_class_day: "Esta fecha no es un día de clase.",
  not_enrolled: "El alumno no está inscrito en esa fecha.",
  period_outside_year: "El trimestre queda fuera de las fechas del ciclo escolar.",
  usaer_requires_end_date: "Configura la fecha de fin del ciclo escolar antes de guardar USAER/BAP.",
  kind_locked: "No se puede cambiar el tipo del instrumento cuando ya tiene calificaciones.",
  year_not_ended: "Sólo puedes archivar el ciclo cuando ya pasó su fecha de fin.",
  confirmation_required: "Escribe la confirmación exacta para continuar.",
  limit_reached: "Se alcanzó el límite permitido para este grupo.",
  not_found: "Este grupo ya no pertenece a la sesión activa. Tus marcas quedaron sin guardar.",
  archived: "El ciclo está archivado en sólo lectura.",
  invalid_request: "Revisa los datos capturados antes de continuar.",
};

function humanError(code: string): string {
  return VALIDATION_MESSAGES[code] ?? "No se pudo guardar este cambio. Revisa los datos e intenta de nuevo.";
}

function defaultRetryDelay(attempt: number): number {
  return Math.min(30_000, 1_000 * 2 ** Math.max(0, attempt - 1));
}

function emptyGroupState(groupId: string, today: ISODate): GroupState {
  return {
    today,
    group: { id: groupId, schoolYearId: groupId, school: "", grade: "", name: "" },
    schoolYear: {
      id: groupId,
      label: "",
      start: "",
      end: "",
      status: "active",
      periods: [],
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

function cycleLabel(start: string | null, end: string | null): string {
  if (start && end) return `${start.slice(0, 4)}–${end.slice(0, 4)}`;
  return "";
}

function parseCommentKey(key: string): { studentId: string; periodN: 1 | 2 | 3 } | null {
  const match = key.match(/^(.+):p([123])$/);
  if (!match) return null;
  return { studentId: match[1], periodN: Number(match[2]) as 1 | 2 | 3 };
}

function studentFromDoc(s: HttpGroupDocument["students"][number]): Student {
  const writingLevel: NonNullable<StudentProfile["writingLevel"]> = {};
  if (s.writing_level.m1) writingLevel.m1 = s.writing_level.m1;
  if (s.writing_level.m2) writingLevel.m2 = s.writing_level.m2;
  if (s.writing_level.m3) writingLevel.m3 = s.writing_level.m3;
  const sisat: NonNullable<StudentProfile["sisat"]> = {};
  if (s.sisat.lectura) sisat.lectura = s.sisat.lectura;
  if (s.sisat.escritura) sisat.escritura = s.sisat.escritura;
  if (s.sisat.calculo) sisat.calculo = s.sisat.calculo;
  return {
    id: s.id,
    groupId: s.group_id,
    listNumber: s.list_number,
    name: s.name,
    joinedOn: s.joined_on,
    ...(s.left_on ? { leftOn: s.left_on } : {}),
    ...(s.sex ? { sex: s.sex } : {}),
    ...(s.repeater !== null ? { repeater: s.repeater } : {}),
    ...(s.own_name ? { ownName: s.own_name } : {}),
    ...(Object.keys(writingLevel).length ? { writingLevel } : {}),
    ...(Object.keys(sisat).length ? { sisat } : {}),
    ...(s.notebooks ? { notebooks: s.notebooks } : {}),
    ...(s.usaer_bap ? { usaerBap: s.usaer_bap } : {}),
  };
}

function contentKeyForStore(contentId: string, contents: Content[]): string {
  const found = contents.find((c) => c.id === contentId);
  if (found?.custom && !contentId.startsWith("custom:")) return `custom:${contentId}`;
  return contentId;
}

function contentIdFromKey(contentKey: string): string {
  return contentKey.startsWith("custom:") ? contentKey.slice("custom:".length) : contentKey;
}

function revKeyFromReceiptChange(entity: string, key: Record<string, unknown>): string | null {
  switch (entity) {
    case "group_school_year":
      return "school_year";
    case "group_period":
      return `period:${key.n}`;
    case "group_non_class_day":
      return `non_class_day:${key.date}`;
    case "student":
      return `student:${key.id}`;
    case "attendance_mark":
      return `attendance:${key.student_id}:${key.date}`;
    case "annex_mark":
      return `annex_mark:${key.annex_id}:${key.student_id}`;
    case "instrument":
      return `instrument:${key.id}`;
    case "grade":
      return `grade:${key.instrument_id}:${key.student_id}:${key.content_key}`;
    case "student_period_comment":
      return `comment:${key.student_id}:${key.period_n}`;
    case "ficha_moment":
      return `ficha:${key.moment}`;
    case "rezago_report":
      return `rezago:${key.period_key}`;
    default:
      return null;
  }
}

function inferConflictEntityKey(current: unknown, fallbackKeys: string[]): string | undefined {
  if (current && typeof current === "object") {
    const v = current as Record<string, unknown>;
    if (typeof v.moment === "string") return `ficha:${v.moment}`;
    if (typeof v.period_key === "string") return `rezago:${v.period_key}`;
    if (
      typeof v.instrument_id === "string" &&
      typeof v.student_id === "string" &&
      typeof v.content_key === "string"
    ) {
      return `grade:${v.instrument_id}:${v.student_id}:${v.content_key}`;
    }
    if (typeof v.annex_id === "string" && typeof v.student_id === "string") {
      return `annex_mark:${v.annex_id}:${v.student_id}`;
    }
    if (typeof v.student_id === "string" && typeof v.period_n === "number") {
      return `comment:${v.student_id}:${v.period_n}`;
    }
    if (typeof v.student_id === "string" && typeof v.date === "string" && typeof v.status === "string") {
      return `attendance:${v.student_id}:${v.date}`;
    }
    if (typeof v.n === "number" && typeof v.start_on === "string") {
      return `period:${v.n}`;
    }
    if (typeof v.date === "string" && typeof v.reason === "string") {
      return `non_class_day:${v.date}`;
    }
    if (typeof v.group_id === "string" && "status" in v && ("start_on" in v || "end_on" in v)) {
      return "school_year";
    }
    if (typeof v.id === "string" && typeof v.kind === "string" && typeof v.title === "string") {
      return `instrument:${v.id}`;
    }
    if (typeof v.id === "string" && ("list_number" in v || "joined_on" in v || "name" in v)) {
      return `student:${v.id}`;
    }
  }
  return fallbackKeys[0];
}

export class HttpGroupRepository implements GroupRepository {
  private readonly api: AcentaApi;
  private readonly groupId: string;
  private readonly todayFn: () => ISODate;
  private readonly retryDelayMs: (attempt: number) => number;
  private readonly uuid: () => string;

  private state: GroupState;
  private readonly listeners = new Set<() => void>();
  private readonly beforeCloseListeners = new Set<() => void>();
  private readonly revisions = new Map<string, number>();
  private readonly closedAttendanceDates = new Set<string>();
  private readonly queue: PendingGroupOperation[] = [];
  private readonly conflicts = new Map<string, GroupConflictEntry>();
  private readonly validationErrors = new Map<string, GroupValidationEntry>();
  private phase: GroupSaveState["phase"] = "idle";
  private loaded = false;
  private firstLoad: Promise<boolean> | null = null;
  private lastOperationId: string | null = null;
  private saveStateCache: GroupSaveState | null = null;
  private flushing = false;
  private flushPromise: Promise<void> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private closed = false;
  private enqueued = 0;
  private rereadDue = false;
  private batchBuffer: { steps: Record<string, unknown>[]; entityKeys: string[]; localValue?: unknown } | null = null;

  constructor(api: AcentaApi, groupId: string, options: HttpGroupRepositoryOptions = {}) {
    this.api = api;
    this.groupId = groupId;
    this.todayFn = options.today ?? (() => localTodayISO());
    this.retryDelayMs = options.retryDelayMs ?? defaultRetryDelay;
    this.uuid = options.uuid ?? (() => crypto.randomUUID());
    this.state = emptyGroupState(groupId, this.todayFn());
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  snapshot = (): GroupState => this.state;

  readOnly = (): boolean => this.state.schoolYear.status === "archived";

  saveState = (): GroupSaveState => {
    if (this.saveStateCache) return this.saveStateCache;
    const activePending = this.queue.filter((op) => op.status !== "rejected");
    const rejected = this.queue.filter((op) => op.status === "rejected");
    const hasUnsavedChanges =
      activePending.length > 0 || rejected.length > 0 || this.conflicts.size > 0;
    this.saveStateCache = {
      phase: this.phase,
      loaded: this.loaded,
      pendingCount: activePending.length,
      hasUnsavedChanges,
      pending: this.queue.map((op) => ({ ...op, steps: [...op.steps], entityKeys: [...op.entityKeys] })),
      conflicts: Object.fromEntries(this.conflicts.entries()),
      validationErrors: Object.fromEntries(this.validationErrors.entries()),
      lastOperationId: this.lastOperationId,
    };
    return this.saveStateCache;
  };

  private emit() {
    this.saveStateCache = null;
    for (const listener of this.listeners) listener();
  }

  private recomputePhase() {
    if (this.conflicts.size > 0) {
      this.phase = "conflict";
    } else if (this.queue.some((op) => op.status === "paused_auth")) {
      this.phase = "paused_auth";
    } else if (this.queue.some((op) => op.status === "retrying")) {
      this.phase = "pending";
    } else if (this.queue.some((op) => op.status === "sending" || op.status === "queued")) {
      this.phase = "saving";
    } else if (this.queue.some((op) => op.status === "rejected") || this.validationErrors.size > 0) {
      this.phase = "error";
    } else {
      this.phase = "synced";
    }
  }

  private clearRetryTimer() {
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }

  private hydrateFromDocument(doc: HttpGroupDocument) {
    this.revisions.clear();
    this.closedAttendanceDates.clear();
    for (const date of doc.attendance_taken) this.closedAttendanceDates.add(date);
    this.revisions.set("school_year", doc.school_year.revision);
    for (const p of doc.school_year.periods) this.revisions.set(`period:${p.n}`, p.revision);
    for (const d of doc.school_year.non_class_days) this.revisions.set(`non_class_day:${d.date}`, d.revision);

    const activeStudents = doc.students.filter((s) => s.voided_at === null);
    for (const s of doc.students) this.revisions.set(`student:${s.id}`, s.revision);
    for (const a of doc.attendance) this.revisions.set(`attendance:${a.student_id}:${a.date}`, a.revision);
    for (const m of doc.annex_marks) this.revisions.set(`annex_mark:${m.annex_id}:${m.student_id}`, m.revision);
    for (const inst of doc.instruments) this.revisions.set(`instrument:${inst.id}`, inst.revision);
    for (const g of doc.grades) this.revisions.set(`grade:${g.instrument_id}:${g.student_id}:${g.content_key}`, g.revision);
    for (const c of doc.saved_comments) this.revisions.set(`comment:${c.student_id}:${c.period_n}`, c.revision);
    for (const f of doc.ficha_moments) this.revisions.set(`ficha:${f.moment}`, f.revision);
    for (const r of doc.rezago_reports) this.revisions.set(`rezago:${r.period_key}`, r.revision);

    const customContents: Content[] = doc.custom_contents.map((c) => ({
      id: c.id,
      field: c.field,
      title: c.title,
      short: c.title,
      custom: true,
    }));
    const allContents: Content[] = [...BASE_CONTENTS, ...customContents];
    const fieldById = new Map<string, Field>(allContents.map((c) => [c.id, c.field]));

    const instruments: Instrument[] = doc.instruments.map((inst) => ({
      id: inst.id,
      groupId: inst.group_id,
      kind: inst.kind,
      title: inst.title,
      ...(inst.project ? { project: inst.project } : {}),
      items: inst.items.map((it) => {
        const cid = contentIdFromKey(it.content_key);
        return { contentId: cid, field: fieldById.get(cid) ?? "lenguajes" };
      }),
    }));

    const savedComments: Record<string, string> = {};
    for (const c of doc.saved_comments) {
      savedComments[`${c.student_id}:p${c.period_n}`] = c.body;
    }

    const fichaMoments: Record<string, Record<string, unknown>> = {};
    for (const f of doc.ficha_moments) fichaMoments[f.moment] = f.payload;

    const rezagoReports: Record<string, Record<string, unknown>> = {};
    for (const r of doc.rezago_reports) rezagoReports[r.period_key] = r.payload;

    this.state = {
      today: this.todayFn(),
      group: {
        id: doc.group.id,
        schoolYearId: doc.group.id,
        school: doc.group.school,
        grade: doc.group.grade,
        name: doc.group.name,
      },
      schoolYear: {
        id: doc.group.id,
        label: cycleLabel(doc.school_year.start_on, doc.school_year.end_on),
        start: doc.school_year.start_on ?? "",
        end: doc.school_year.end_on ?? "",
        status: doc.school_year.status,
        periods: doc.school_year.periods.map((p) => ({
          n: p.n,
          start: p.start_on,
          end: p.end_on,
        })),
        nonClassDays: doc.school_year.non_class_days.map((d) => ({
          date: d.date,
          reason: d.reason,
          ...(d.label ? { label: d.label } : {}),
        })),
      },
      students: activeStudents.map(studentFromDoc),
      attendance: doc.attendance.map((a) => ({
        studentId: a.student_id,
        date: a.date,
        status: a.status,
        present: a.status !== "absent",
      })),
      attendanceTaken: [...doc.attendance_taken],
      participation: doc.participations.map((p) => ({
        studentId: p.student_id,
        date: p.date,
        count: p.count,
      })),
      behavior: doc.behavior_notes.map((n) => ({
        id: n.id,
        studentId: n.student_id,
        date: n.date,
        note: n.note,
      })),
      annexes: doc.annexes.map((a) => ({
        id: a.id,
        groupId: a.group_id,
        date: a.date,
        title: a.title,
        ...(a.subject ? { subject: a.subject } : {}),
        ...(a.drive_url ? { driveUrl: a.drive_url } : {}),
        ...(a.project ? { project: a.project } : {}),
      })),
      annexMarks: doc.annex_marks.map((m) => ({
        annexId: m.annex_id,
        studentId: m.student_id,
        done: m.done,
        ...(m.note ? { note: m.note } : {}),
      })),
      contents: allContents,
      instruments,
      grades: doc.grades.map((g) => ({
        instrumentId: g.instrument_id,
        studentId: g.student_id,
        contentId: contentIdFromKey(g.content_key),
        score: g.score,
        date: g.date,
      })),
      attachments: doc.attachments.map((a) => ({
        id: a.id,
        groupId: a.group_id,
        month: a.month,
        title: a.title,
        url: a.url,
      })),
      savedComments,
      fichaMoments,
      rezagoReports,
      drafts: { student: {}, studentFallback: "", group: "" },
    };
  }

  /** Mientras no termine la primera carga hay una sola: otra más vieja taparía lo que se guarde al terminar. */
  load(): Promise<boolean> {
    if (this.loaded) return this.fetchGroup();
    this.firstLoad ??= this.fetchGroup().finally(() => {
      this.firstLoad = null;
    });
    return this.firstLoad;
  }

  private async fetchGroup(): Promise<boolean> {
    if (this.closed) return false;
    this.phase = "loading";
    this.emit();
    try {
      const doc = (await this.api.scopedJson(`groups/${this.groupId}`, "GET")) as HttpGroupDocument;
      if (this.closed) return false;
      this.hydrateFromDocument(doc);
      this.loaded = true;
      this.rereadDue = false;
      this.recomputePhase();
      this.emit();
      return await this.resumeHeld();
    } catch (error) {
      if (!this.closed) {
        // El grupo ya no existe: reintentarlo no lo guardaría.
        if (error instanceof ApiError && error.status === 404 && groupOutbox.take(ownerOf(this.api.session), this.groupId).length)
          groupOutbox.report(this.groupId, "rejected");
        this.phase = "error";
        this.emit();
      }
      return false;
    }
  }

  /** Lo que quedó sin enviar al vencer la sesión sale con sus mismas claves; después se relee el grupo. */
  private async resumeHeld(): Promise<boolean> {
    const held = groupOutbox.take(ownerOf(this.api.session), this.groupId);
    if (!held.length) return true;
    this.queue.unshift(...held);
    this.rereadDue = true;
    this.recomputePhase();
    this.emit();
    await this.scheduleFlush();
    return true;
  }

  /** Con todo enviado, se relee para que se vea. Si entretanto se marcó algo más, espera a que también salga. */
  private async reread(): Promise<void> {
    while (this.rereadDue && !this.closed && !this.unsentCount()) {
      const seen = this.enqueued;
      try {
        const doc = (await this.api.scopedJson(`groups/${this.groupId}`, "GET")) as HttpGroupDocument;
        if (this.closed) return;
        if (seen !== this.enqueued) continue;
        this.rereadDue = false;
        this.hydrateFromDocument(doc);
        this.recomputePhase();
      } catch {
        if (this.closed) return;
        // Queda por releer: se repite con «Reintentar» o tras el siguiente envío.
        this.phase = "error";
        this.emit();
        return;
      }
      this.emit();
    }
  }

  private unsentCount(): number {
    return this.queue.filter((op) => op.status !== "rejected").length;
  }

  hasRejected(): boolean {
    return this.validationErrors.size > 0;
  }

  /** Copia de lo que falta por enviar, también lo que aún se estaba escribiendo. */
  takeUnsent(): PendingGroupOperation[] {
    if (this.closed) return [];
    this.unsavedReason();
    return this.queue
      .filter((op) => op.status !== "rejected")
      .map(({ operationId, steps, entityKeys, attempts, localValue }) => ({
        operationId,
        steps: structuredClone(steps),
        entityKeys: [...entityKeys],
        attempts,
        status: "queued" as const,
        ...(localValue === undefined ? {} : { localValue }),
      }));
  }

  private mutate(
    change: (draft: GroupState) => void,
    step: Record<string, unknown> | null,
    entityKey?: string,
    localValue?: unknown,
  ): string | null {
    if (this.closed || this.readOnly()) return null;
    const next = structuredClone(this.state);
    change(next);
    this.state = next;
    if (entityKey) {
      this.validationErrors.delete(entityKey);
    }
    if (!step) {
      this.emit();
      return null;
    }
    if (this.batchBuffer) {
      this.batchBuffer.steps.push(step);
      if (entityKey) this.batchBuffer.entityKeys.push(entityKey);
      if (localValue !== undefined) this.batchBuffer.localValue = localValue;
      this.emit();
      return null;
    }
    return this.enqueue([step], entityKey ? [entityKey] : [], localValue);
  }

  runBatch(fn: () => void): string | null {
    if (this.closed || this.readOnly()) return null;
    if (this.batchBuffer) {
      fn();
      return null;
    }
    this.batchBuffer = { steps: [], entityKeys: [] };
    try {
      fn();
    } finally {
      const buf = this.batchBuffer;
      this.batchBuffer = null;
      if (buf.steps.length > 0) {
        return this.enqueue(buf.steps, buf.entityKeys, buf.localValue);
      }
    }
    return null;
  }

  private enqueue(steps: Record<string, unknown>[], entityKeys: string[], localValue?: unknown): string {
    const operationId = this.uuid();
    this.enqueued += 1;
    this.queue.push({
      operationId,
      steps,
      entityKeys,
      attempts: 0,
      status: "queued",
      localValue,
    });
    this.recomputePhase();
    this.emit();
    void this.scheduleFlush();
    return operationId;
  }

  private prepareStepsForSend(steps: Record<string, unknown>[]): Record<string, unknown>[] {
    const tempRevs = new Map(this.revisions);
    const tempClosed = new Set(this.closedAttendanceDates);
    return steps.map((raw) => {
      const step = { ...raw };
      const type = String(step.type);
      switch (type) {
        case "student.add":
          if (typeof step.id === "string") tempRevs.set(`student:${step.id}`, 1);
          return step;
        case "instrument.create":
          if (typeof step.id === "string") tempRevs.set(`instrument:${step.id}`, 1);
          return step;
        case "attendance.close":
          if (typeof step.date === "string") tempClosed.add(step.date);
          return step;
        case "student.profile":
        case "student.rename":
        case "student.void":
        case "student.withdraw": {
          const key = `student:${step.student_id}`;
          const expected = Math.max(1, tempRevs.get(key) ?? 0);
          step.expected_revision = expected;
          tempRevs.set(key, expected + 1);
          return step;
        }
        case "school_year.bounds":
        case "school_year.archive": {
          const expected = Math.max(1, tempRevs.get("school_year") ?? 0);
          step.expected_revision = expected;
          tempRevs.set("school_year", expected + 1);
          return step;
        }
        case "instrument.update": {
          const key = `instrument:${step.instrument_id}`;
          const expected = Math.max(1, tempRevs.get(key) ?? 0);
          step.expected_revision = expected;
          tempRevs.set(key, expected + 1);
          return step;
        }
        case "attendance.set": {
          const key = `attendance:${step.student_id}:${step.date}`;
          const expected = tempRevs.get(key) ?? 0;
          step.expected_revision = expected;
          if (tempClosed.has(String(step.date)) && step.status === "present") {
            tempRevs.delete(key);
          } else {
            tempRevs.set(key, expected + 1);
          }
          return step;
        }
        case "annex.mark": {
          const key = `annex_mark:${step.annex_id}:${step.student_id}`;
          const expected = tempRevs.get(key) ?? 0;
          step.expected_revision = expected;
          if (step.done === null) tempRevs.delete(key);
          else tempRevs.set(key, expected + 1);
          return step;
        }
        case "period.set": {
          const key = `period:${step.n}`;
          const expected = tempRevs.get(key) ?? 0;
          step.expected_revision = expected;
          tempRevs.set(key, expected + 1);
          return step;
        }
        case "non_class_day.set": {
          const key = `non_class_day:${step.date}`;
          const expected = tempRevs.get(key) ?? 0;
          step.expected_revision = expected;
          if (step.reason === null) tempRevs.delete(key);
          else tempRevs.set(key, expected + 1);
          return step;
        }
        case "grade.set": {
          const key = `grade:${step.instrument_id}:${step.student_id}:${step.content_key}`;
          const expected = tempRevs.get(key) ?? 0;
          step.expected_revision = expected;
          if (step.score === null) tempRevs.delete(key);
          else tempRevs.set(key, expected + 1);
          return step;
        }
        case "comment.save": {
          const key = `comment:${step.student_id}:${step.period_n}`;
          const expected = tempRevs.get(key) ?? 0;
          step.expected_revision = expected;
          tempRevs.set(key, expected + 1);
          return step;
        }
        case "ficha.set": {
          const key = `ficha:${step.moment}`;
          const expected = tempRevs.get(key) ?? 0;
          step.expected_revision = expected;
          tempRevs.set(key, expected + 1);
          return step;
        }
        case "rezago.set": {
          const key = `rezago:${step.period_key}`;
          const expected = tempRevs.get(key) ?? 0;
          step.expected_revision = expected;
          tempRevs.set(key, expected + 1);
          return step;
        }
        default:
          return step;
      }
    });
  }

  private applyReceiptRevisions(receipt: OperationReceipt, opSteps: Record<string, unknown>[] = []) {
    let changedState = false;
    const next = structuredClone(this.state);
    let confirmedArchived = opSteps.some((s) => s.type === "school_year.archive");
    for (const ch of receipt.changes) {
      if (ch.entity === "attendance_day_closed" && typeof ch.key.date === "string") {
        if (ch.value === null) this.closedAttendanceDates.delete(ch.key.date);
        else this.closedAttendanceDates.add(ch.key.date);
      }
      const rKey = revKeyFromReceiptChange(ch.entity, ch.key);
      if (rKey) {
        if (ch.value === null) this.revisions.delete(rKey);
        else if (typeof ch.revision === "number") this.revisions.set(rKey, ch.revision);
      }
      if (ch.entity === "student" && ch.value && typeof ch.value.list_number === "number") {
        const st = next.students.find((x) => x.id === ch.value!.id);
        if (st && st.listNumber !== ch.value.list_number) {
          st.listNumber = ch.value.list_number;
          changedState = true;
        }
      }
      if (ch.entity === "group_school_year" && ch.value && ch.value.status === "archived") {
        confirmedArchived = true;
      }
    }
    if (confirmedArchived) {
      next.schoolYear.status = "archived";
      for (const student of next.students) delete student.usaerBap;
      changedState = true;
    }
    if (changedState) this.state = next;
  }

  private scheduleFlush(): Promise<void> {
    if (this.flushing && this.flushPromise) return this.flushPromise;
    const p = this.flushLoop();
    this.flushPromise = this.flushing ? p : null;
    return p;
  }

  private async flushLoop(): Promise<void> {
    if (this.flushing || this.closed) return;
    this.flushing = true;
    try {
      while (!this.closed) {
        const nextOp = this.queue.find(
          (op) => op.status === "queued" || op.status === "retrying",
        );
        if (!nextOp) break;
        if (this.queue.some((op) => op.status === "paused_auth" || op.status === "conflict")) {
          break;
        }
        if (nextOp.attempts === 0) {
          nextOp.steps = this.prepareStepsForSend(nextOp.steps);
        }
        nextOp.status = "sending";
        nextOp.attempts += 1;
        this.recomputePhase();
        this.emit();

        try {
          const receipt = (await this.api.scopedJson(
            `groups/${this.groupId}/operations`,
            "POST",
            { steps: nextOp.steps },
            15_000,
            nextOp.operationId,
          )) as OperationReceipt;
          if (this.closed) return;
          this.applyReceiptRevisions(receipt, nextOp.steps);
          this.lastOperationId = receipt.operation_id;
          const idx = this.queue.indexOf(nextOp);
          if (idx >= 0) this.queue.splice(idx, 1);
          for (const k of nextOp.entityKeys) {
            this.conflicts.delete(k);
            this.validationErrors.delete(k);
          }
          this.recomputePhase();
          this.emit();
        } catch (err) {
          if (this.closed) return;
          const apiErr = err instanceof ApiError ? err : new ApiError(0, "unconfirmed");
          if (apiErr.uncertain) {
            // Red caída o 5xx: conserva el mismo Idempotency-Key y programa reintento exponencial.
            nextOp.status = "retrying";
            nextOp.errorCode = apiErr.code;
            nextOp.errorMessage = "Pendiente de enviar. Reintentando…";
            this.recomputePhase();
            this.emit();
            this.clearRetryTimer();
            const delay = this.retryDelayMs(nextOp.attempts);
            this.retryTimer = setTimeout(() => {
              this.retryTimer = null;
              void this.scheduleFlush();
            }, delay);
            break;
          }
          if (apiErr.status === 401) {
            // Pausa toda la cola hasta que vuelva a iniciar sesión; conserva las claves.
            nextOp.status = "paused_auth";
            nextOp.errorCode = "unauthorized";
            nextOp.errorMessage = "Inicia sesión para enviar tus cambios pendientes.";
            this.recomputePhase();
            this.emit();
            break;
          }
          if (apiErr.status === 409 && apiErr.code === "conflict") {
            const current =
              apiErr.data && typeof apiErr.data === "object" && "current" in apiErr.data
                ? (apiErr.data as { current: unknown }).current
                : undefined;
            const entityKey = inferConflictEntityKey(current, nextOp.entityKeys) ?? nextOp.operationId;
            if (current === null) {
              this.revisions.delete(entityKey);
            } else if (
              current &&
              typeof current === "object" &&
              "revision" in current &&
              typeof (current as { revision: unknown }).revision === "number"
            ) {
              this.revisions.set(entityKey, (current as { revision: number }).revision);
            }
            nextOp.status = "conflict";
            nextOp.errorCode = "conflict";
            nextOp.serverCurrent = current;
            this.conflicts.set(entityKey, {
              operationId: nextOp.operationId,
              entityKey,
              serverValue: current,
              localValue: nextOp.localValue ?? nextOp.steps[0],
            });
            this.recomputePhase();
            this.emit();
            break;
          }
          if (apiErr.status === 404) {
            // Otra cuenta tras re-login: las marcas quedan explícitamente sin guardar.
            nextOp.status = "rejected";
            nextOp.errorCode = "not_found";
            nextOp.errorMessage = humanError("not_found");
            const entityKey = nextOp.entityKeys[0] ?? nextOp.operationId;
            this.validationErrors.set(entityKey, {
              operationId: nextOp.operationId,
              entityKey,
              code: "not_found",
              message: humanError("not_found"),
            });
            this.recomputePhase();
            this.emit();
            continue;
          }
          // 422 / 409 archived / 413: conserva lo escrito y expone el error en texto.
          const idx = this.queue.indexOf(nextOp);
          if (idx >= 0) this.queue.splice(idx, 1);
          const entityKey = nextOp.entityKeys[0] ?? nextOp.operationId;
          this.validationErrors.set(entityKey, {
            operationId: nextOp.operationId,
            entityKey,
            code: apiErr.code,
            message: humanError(apiErr.code),
          });
          this.recomputePhase();
          this.emit();
        }
      }
    } finally {
      this.flushing = false;
      this.flushPromise = null;
    }
    await this.reread();
  }

  async flush(): Promise<void> {
    this.clearRetryTimer();
    await this.scheduleFlush();
  }

  async retryPending(): Promise<void> {
    this.clearRetryTimer();
    for (const op of this.queue) {
      if (op.status === "retrying" || op.status === "paused_auth") {
        op.status = "queued";
      }
    }
    this.recomputePhase();
    this.emit();
    await this.scheduleFlush();
  }

  async resumeAfterAuth(): Promise<void> {
    await this.retryPending();
  }

  resolveConflictUseMine(entityKey: string): void {
    const conflict = this.conflicts.get(entityKey);
    if (!conflict) return;
    const opIdx = this.queue.findIndex((op) => op.operationId === conflict.operationId);
    if (opIdx < 0) {
      this.conflicts.delete(entityKey);
      this.recomputePhase();
      this.emit();
      return;
    }
    const op = this.queue[opIdx];
    // Nueva Idempotency-Key porque cambia `expected_revision` al reenviar (`attempts: 0` recalcula dinámicamente).
    this.queue[opIdx] = {
      ...op,
      operationId: this.uuid(),
      steps: this.prepareStepsForSend(op.steps),
      attempts: 0,
      status: "queued",
      errorCode: undefined,
      errorMessage: undefined,
      serverCurrent: undefined,
    };
    this.conflicts.delete(entityKey);
    this.recomputePhase();
    this.emit();
    void this.scheduleFlush();
  }

  resolveConflictKeepServer(entityKey: string): void {
    const conflict = this.conflicts.get(entityKey);
    if (!conflict) return;
    const opIdx = this.queue.findIndex((op) => op.operationId === conflict.operationId);
    const removedOp = opIdx >= 0 ? this.queue.splice(opIdx, 1)[0] : undefined;
    this.conflicts.delete(entityKey);
    const applied = this.applyServerValue(entityKey, conflict.serverValue);
    this.recomputePhase();
    this.emit();
    if (!applied || (removedOp && new Set(removedOp.entityKeys).size > 1)) {
      void this.load();
    } else {
      void this.scheduleFlush();
    }
  }

  private applyServerValue(entityKey: string, value: unknown): boolean {
    if (value === undefined) return false;
    const next = structuredClone(this.state);
    if (value === null) {
      if (entityKey.startsWith("attendance:")) {
        const rest = entityKey.slice("attendance:".length);
        const sep = rest.indexOf(":");
        if (sep > 0) {
          const studentId = rest.slice(0, sep);
          const date = rest.slice(sep + 1);
          next.attendance = next.attendance.filter((a) => !(a.studentId === studentId && a.date === date));
        }
      } else if (entityKey.startsWith("annex_mark:")) {
        const rest = entityKey.slice("annex_mark:".length);
        const sep = rest.indexOf(":");
        if (sep > 0) {
          const annexId = rest.slice(0, sep);
          const studentId = rest.slice(sep + 1);
          next.annexMarks = next.annexMarks.filter((m) => !(m.annexId === annexId && m.studentId === studentId));
        }
      } else if (entityKey.startsWith("grade:")) {
        const rest = entityKey.slice("grade:".length);
        const sep1 = rest.indexOf(":");
        const sep2 = sep1 > 0 ? rest.indexOf(":", sep1 + 1) : -1;
        if (sep1 > 0 && sep2 > sep1) {
          const instrumentId = rest.slice(0, sep1);
          const studentId = rest.slice(sep1 + 1, sep2);
          const contentId = contentIdFromKey(rest.slice(sep2 + 1));
          next.grades = next.grades.filter(
            (g) => !(g.instrumentId === instrumentId && g.studentId === studentId && g.contentId === contentId),
          );
        }
      } else if (entityKey.startsWith("period:")) {
        const n = Number(entityKey.slice("period:".length));
        next.schoolYear.periods = next.schoolYear.periods.filter((p) => p.n !== n);
      } else if (entityKey.startsWith("non_class_day:")) {
        const date = entityKey.slice("non_class_day:".length);
        next.schoolYear.nonClassDays = next.schoolYear.nonClassDays.filter((d) => d.date !== date);
      } else if (entityKey.startsWith("comment:")) {
        const rest = entityKey.slice("comment:".length);
        const sep = rest.indexOf(":");
        if (sep > 0) {
          const studentId = rest.slice(0, sep);
          const periodN = rest.slice(sep + 1);
          delete next.savedComments[`${studentId}:p${periodN}`];
        }
      } else if (entityKey.startsWith("ficha:")) {
        const moment = entityKey.slice("ficha:".length);
        if (next.fichaMoments) delete next.fichaMoments[moment];
      } else if (entityKey.startsWith("rezago:")) {
        const periodKey = entityKey.slice("rezago:".length);
        if (next.rezagoReports) delete next.rezagoReports[periodKey];
      } else if (entityKey.startsWith("student:")) {
        const id = entityKey.slice("student:".length);
        next.students = next.students.filter((s) => s.id !== id);
      } else if (entityKey.startsWith("instrument:")) {
        const id = entityKey.slice("instrument:".length);
        next.instruments = next.instruments.filter((i) => i.id !== id);
      } else {
        return false;
      }
      this.state = next;
      return true;
    }
    if (typeof value !== "object") return false;
    const v = value as Record<string, unknown>;
    if (entityKey.startsWith("student:") && typeof v.id === "string") {
      if (typeof v.voided_at === "string") {
        next.students = next.students.filter((s) => s.id !== v.id);
      } else {
        const idx = next.students.findIndex((s) => s.id === v.id);
        if (idx >= 0) {
          const st = next.students[idx];
          if (typeof v.name === "string") st.name = v.name;
          if (typeof v.list_number === "number") st.listNumber = v.list_number;
          if (typeof v.joined_on === "string") st.joinedOn = v.joined_on;
          if (typeof v.left_on === "string") st.leftOn = v.left_on;
          else if (v.left_on === null) delete st.leftOn;
          if (v.sex === "F" || v.sex === "M") st.sex = v.sex;
          else if (v.sex === null) delete st.sex;
          if (typeof v.repeater === "boolean") st.repeater = v.repeater;
          else if (v.repeater === null) delete st.repeater;
          if (v.own_name === "si" || v.own_name === "en_proceso" || v.own_name === "no") st.ownName = v.own_name;
          else if (v.own_name === null) delete st.ownName;
          if (v.writing_level && typeof v.writing_level === "object") {
            const wlRaw = v.writing_level as Record<string, unknown>;
            const wl: NonNullable<StudentProfile["writingLevel"]> = {};
            if (typeof wlRaw.m1 === "string") wl.m1 = wlRaw.m1 as NonNullable<StudentProfile["writingLevel"]>["m1"];
            if (typeof wlRaw.m2 === "string") wl.m2 = wlRaw.m2 as NonNullable<StudentProfile["writingLevel"]>["m2"];
            if (typeof wlRaw.m3 === "string") wl.m3 = wlRaw.m3 as NonNullable<StudentProfile["writingLevel"]>["m3"];
            if (Object.keys(wl).length > 0) st.writingLevel = wl;
            else delete st.writingLevel;
          }
          if (v.sisat && typeof v.sisat === "object") {
            const sisatRaw = v.sisat as Record<string, unknown>;
            const sisat: NonNullable<StudentProfile["sisat"]> = {};
            if (typeof sisatRaw.lectura === "string") sisat.lectura = sisatRaw.lectura as NonNullable<StudentProfile["sisat"]>["lectura"];
            if (typeof sisatRaw.escritura === "string") sisat.escritura = sisatRaw.escritura as NonNullable<StudentProfile["sisat"]>["escritura"];
            if (typeof sisatRaw.calculo === "string") sisat.calculo = sisatRaw.calculo as NonNullable<StudentProfile["sisat"]>["calculo"];
            if (Object.keys(sisat).length > 0) st.sisat = sisat;
            else delete st.sisat;
          }
          if (v.notebooks === "al_dia" || v.notebooks === "incompletas" || v.notebooks === "sin_trabajo") {
            st.notebooks = v.notebooks;
          } else if (v.notebooks === null) {
            delete st.notebooks;
          }
          if (typeof v.usaer_bap === "string") st.usaerBap = v.usaer_bap;
          else if (v.usaer_bap === null) delete st.usaerBap;
        }
      }
    } else if (entityKey === "school_year") {
      if (typeof v.start_on === "string") next.schoolYear.start = v.start_on;
      else if (v.start_on === null) next.schoolYear.start = "";
      if (typeof v.end_on === "string") next.schoolYear.end = v.end_on;
      else if (v.end_on === null) next.schoolYear.end = "";
      next.schoolYear.label = cycleLabel(next.schoolYear.start || null, next.schoolYear.end || null);
      if (v.status === "active" || v.status === "archived") {
        next.schoolYear.status = v.status;
        if (v.status === "archived") {
          for (const st of next.students) delete st.usaerBap;
        }
      }
    } else if (entityKey.startsWith("period:") && typeof v.n === "number" && typeof v.start_on === "string" && typeof v.end_on === "string") {
      const n = v.n as 1 | 2 | 3;
      const existing = next.schoolYear.periods.find((p) => p.n === n);
      if (existing) Object.assign(existing, { start: v.start_on, end: v.end_on });
      else next.schoolYear.periods.push({ n, start: v.start_on, end: v.end_on });
      next.schoolYear.periods.sort((a, b) => a.n - b.n);
    } else if (entityKey.startsWith("non_class_day:") && typeof v.date === "string" && typeof v.reason === "string") {
      next.schoolYear.nonClassDays = next.schoolYear.nonClassDays.filter((d) => d.date !== v.date);
      next.schoolYear.nonClassDays.push({
        date: v.date,
        reason: v.reason as NonClassReason,
        ...(typeof v.label === "string" && v.label ? { label: v.label } : {}),
      });
    } else if (entityKey.startsWith("attendance:") && typeof v.student_id === "string" && typeof v.date === "string" && typeof v.status === "string") {
      next.attendance = next.attendance.filter((a) => !(a.studentId === v.student_id && a.date === v.date));
      next.attendance.push({
        studentId: v.student_id,
        date: v.date,
        status: v.status as AttendanceStatus,
        present: v.status !== "absent",
      });
    } else if (entityKey.startsWith("annex_mark:") && typeof v.annex_id === "string" && typeof v.student_id === "string" && typeof v.done === "boolean") {
      next.annexMarks = next.annexMarks.filter((m) => !(m.annexId === v.annex_id && m.studentId === v.student_id));
      next.annexMarks.push({
        annexId: v.annex_id,
        studentId: v.student_id,
        done: v.done,
        ...(typeof v.note === "string" && v.note ? { note: v.note } : {}),
      });
    } else if (entityKey.startsWith("instrument:") && typeof v.id === "string") {
      const inst = next.instruments.find((i) => i.id === v.id);
      if (inst) {
        if (typeof v.title === "string") inst.title = v.title;
        if (typeof v.kind === "string") inst.kind = v.kind as InstrumentKind;
        if (typeof v.project === "string" && v.project) inst.project = v.project;
        else if (v.project === "" || v.project === null) delete inst.project;
      }
    } else if (
      entityKey.startsWith("grade:") &&
      typeof v.instrument_id === "string" &&
      typeof v.student_id === "string" &&
      typeof v.content_key === "string" &&
      typeof v.score === "number"
    ) {
      const contentId = contentIdFromKey(v.content_key);
      next.grades = next.grades.filter(
        (g) => !(g.instrumentId === v.instrument_id && g.studentId === v.student_id && g.contentId === contentId),
      );
      next.grades.push({
        instrumentId: v.instrument_id,
        studentId: v.student_id,
        contentId,
        score: v.score as Score,
        date: typeof v.date === "string" ? v.date : next.today,
      });
    } else if (entityKey.startsWith("comment:") && typeof v.student_id === "string" && typeof v.period_n === "number" && typeof v.body === "string") {
      next.savedComments[`${v.student_id}:p${v.period_n}`] = v.body;
    } else if (entityKey.startsWith("ficha:") && typeof v.moment === "string" && v.payload && typeof v.payload === "object") {
      next.fichaMoments = { ...(next.fichaMoments ?? {}), [v.moment]: v.payload as Record<string, unknown> };
    } else if (entityKey.startsWith("rezago:") && typeof v.period_key === "string" && v.payload && typeof v.payload === "object") {
      next.rezagoReports = { ...(next.rezagoReports ?? {}), [v.period_key]: v.payload as Record<string, unknown> };
    } else {
      return false;
    }
    this.state = next;
    return true;
  }

  async undo(operationId: string): Promise<{ ok: true } | { ok: false; reason: string }> {
    if (this.closed) return { ok: false, reason: "Sesión cerrada." };
    if (this.flushPromise) await this.flushPromise;
    try {
      const undoKey = this.uuid();
      const receipt = (await this.api.scopedJson(
        `groups/${this.groupId}/operations/${operationId}/undo`,
        "POST",
        undefined,
        15_000,
        undoKey,
      )) as OperationReceipt;
      this.applyReceiptRevisions(receipt);
      // Recarga el documento para reflejar con exactitud cualquier restauración compleja (p. ej. calificaciones).
      await this.load();
      return { ok: true };
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && err.code === "undo_conflict") {
        return { ok: false, reason: "Un cambio posterior impide deshacer esta acción." };
      }
      if (err instanceof ApiError && err.code === "limit_reached") {
        return { ok: false, reason: "El grupo ya está lleno: no hay lugar para regresar a quien se dio de baja." };
      }
      return { ok: false, reason: "No se pudo deshacer la operación. Intenta de nuevo." };
    }
  }

  restore(nextState: GroupState): void {
    this.state = structuredClone(nextState);
    this.emit();
  }

  onBeforeClose = (listener: () => void): (() => void) => {
    this.beforeCloseListeners.add(listener);
    return () => {
      this.beforeCloseListeners.delete(listener);
    };
  };

  /** Encola lo que aún se está escribiendo y dice qué impide dar todo por guardado. */
  unsavedReason(): UnsavedReason | null {
    if (this.closed) return null;
    for (const hook of this.beforeCloseListeners) {
      try {
        hook();
      } catch {
        // Un hook externo no bloquea el cambio de grupo.
      }
    }
    if (this.queue.some((op) => op.status === "paused_auth")) return "auth";
    // Un 422 ya salió de la cola, pero lo escrito y su error sólo viven aquí.
    if (this.conflicts.size > 0 || this.validationErrors.size > 0) return "review";
    return this.saveState().hasUnsavedChanges ? "network" : null;
  }

  close(): void {
    if (this.closed) return;
    const hooks = Array.from(this.beforeCloseListeners);
    this.beforeCloseListeners.clear();
    for (const hook of hooks) {
      try {
        hook();
      } catch {
        // No bloquear el cierre por un hook externo.
      }
    }
    this.closed = true;
    this.clearRetryTimer();
    this.queue.length = 0;
    this.conflicts.clear();
    this.validationErrors.clear();
    this.revisions.clear();
    this.closedAttendanceDates.clear();
    this.state = emptyGroupState(this.groupId, this.todayFn());
    this.emit();
    this.listeners.clear();
  }

  // ---------------------------------------------------------------- alumnos

  addStudent(name: string, joinedOn: ISODate, profile?: StudentProfile): string {
    const id = this.uuid();
    const cleanedName = name.trim();
    const safeProfile: StudentProfile = { ...(profile ?? {}) };
    if (!canSaveUsaerBap(this.state.schoolYear)) delete safeProfile.usaerBap;

    const step: Record<string, unknown> = {
      type: "student.add",
      id,
      name: cleanedName,
      joined_on: joinedOn,
    };
    if (safeProfile.sex !== undefined) step.sex = safeProfile.sex;
    if (safeProfile.repeater !== undefined) step.repeater = safeProfile.repeater;
    if (safeProfile.ownName !== undefined) step.own_name = safeProfile.ownName;
    if (safeProfile.writingLevel !== undefined) step.writing_level = safeProfile.writingLevel;
    if (safeProfile.sisat !== undefined) step.sisat = safeProfile.sisat;
    if (safeProfile.notebooks !== undefined) step.notebooks = safeProfile.notebooks;
    if (safeProfile.usaerBap?.trim()) step.usaer_bap = safeProfile.usaerBap.trim();

    this.mutate(
      (s) => {
        const listNumber = Math.max(0, ...s.students.map((x) => x.listNumber)) + 1;
        s.students.push({ id, groupId: s.group.id, listNumber, name: cleanedName, joinedOn, ...safeProfile });
      },
      step,
      `student:${id}`,
      { name: cleanedName },
    );
    return id;
  }

  updateStudentProfile(studentId: string, patch: StudentProfile): { ok: true } | { ok: false; reason: string } {
    if (this.readOnly()) return { ok: false, reason: "El ciclo está archivado en solo lectura." };
    const wantsUsaer = patch.usaerBap !== undefined && patch.usaerBap.trim().length > 0;
    if (wantsUsaer && !canSaveUsaerBap(this.state.schoolYear)) {
      return {
        ok: false,
        reason: "Configura la fecha de fin del ciclo escolar antes de guardar datos de USAER/BAP (se borran al terminar el ciclo).",
      };
    }
    const key = `student:${studentId}`;
    const step: Record<string, unknown> = {
      type: "student.profile",
      student_id: studentId,
    };
    if (patch.sex !== undefined) step.sex = patch.sex;
    if (patch.repeater !== undefined) step.repeater = patch.repeater;
    if (patch.ownName !== undefined) step.own_name = patch.ownName;
    if (patch.writingLevel !== undefined) step.writing_level = patch.writingLevel;
    if (patch.sisat !== undefined) step.sisat = patch.sisat;
    if (patch.notebooks !== undefined) step.notebooks = patch.notebooks;
    if (patch.usaerBap !== undefined) step.usaer_bap = patch.usaerBap.trim() || null;

    this.mutate(
      (s) => {
        const student = s.students.find((x) => x.id === studentId);
        if (!student) return;
        if (patch.sex !== undefined) student.sex = patch.sex;
        if (patch.repeater !== undefined) student.repeater = patch.repeater;
        if (patch.usaerBap !== undefined) {
          const cleaned = patch.usaerBap.trim();
          if (cleaned) student.usaerBap = cleaned;
          else delete student.usaerBap;
        }
        if (patch.ownName !== undefined) student.ownName = patch.ownName;
        if (patch.writingLevel !== undefined) student.writingLevel = { ...student.writingLevel, ...patch.writingLevel };
        if (patch.sisat !== undefined) student.sisat = { ...student.sisat, ...patch.sisat };
        if (patch.notebooks !== undefined) student.notebooks = patch.notebooks;
      },
      step,
      key,
      patch,
    );
    return { ok: true };
  }

  renameStudent(studentId: string, name: string): void {
    const cleaned = name.trim();
    if (!cleaned) return;
    const key = `student:${studentId}`;
    this.mutate(
      (s) => {
        const student = s.students.find((x) => x.id === studentId);
        if (student) student.name = cleaned;
      },
      {
        type: "student.rename",
        student_id: studentId,
        name: cleaned,
      },
      key,
      { name: cleaned },
    );
  }

  voidStudent(studentId: string): void {
    const key = `student:${studentId}`;
    this.mutate(
      (s) => {
        s.students = s.students.filter((x) => x.id !== studentId);
      },
      {
        type: "student.void",
        student_id: studentId,
      },
      key,
    );
  }

  withdrawStudent(studentId: string, leftOn: ISODate): void {
    const existing = this.state.students.find((x) => x.id === studentId);
    if (!existing || leftOn <= existing.joinedOn) return;
    const key = `student:${studentId}`;
    this.mutate(
      (s) => {
        const student = s.students.find((x) => x.id === studentId);
        if (student && leftOn > student.joinedOn) student.leftOn = leftOn;
      },
      {
        type: "student.withdraw",
        student_id: studentId,
        left_on: leftOn,
      },
      key,
      { left_on: leftOn },
    );
  }

  async deleteStudent(studentId: string, confirmName: string): Promise<void> {
    await this.api.scopedJson(
      `groups/${this.groupId}/students/${studentId}`,
      "DELETE",
      { confirm: confirmName },
    );
    this.revisions.delete(`student:${studentId}`);
    const next = structuredClone(this.state);
    next.students = next.students.filter((s) => s.id !== studentId);
    next.attendance = next.attendance.filter((a) => a.studentId !== studentId);
    next.participation = next.participation.filter((p) => p.studentId !== studentId);
    next.behavior = next.behavior.filter((b) => b.studentId !== studentId);
    next.annexMarks = next.annexMarks.filter((m) => m.studentId !== studentId);
    next.grades = next.grades.filter((g) => g.studentId !== studentId);
    this.state = next;
    this.emit();
  }

  // ---------------------------------------------------------------- bitácora

  setAttendanceStatus(studentId: string, date: ISODate, status: AttendanceStatus): void {
    const key = `attendance:${studentId}:${date}`;
    const closed = (this.state.attendanceTaken ?? []).includes(date);
    this.mutate(
      (s) => {
        s.attendance = s.attendance.filter((r) => !(r.studentId === studentId && r.date === date));
        if (status === "absent") s.attendance.push({ studentId, date, status: "absent", present: false });
        else if (status === "late") s.attendance.push({ studentId, date, status: "late", present: true });
        else if (!closed) s.attendance.push({ studentId, date, status: "present", present: true });
      },
      {
        type: "attendance.set",
        student_id: studentId,
        date,
        status,
      },
      key,
      { student_id: studentId, date, status },
    );
  }

  setAbsent(studentId: string, date: ISODate, absent: boolean): void {
    this.setAttendanceStatus(studentId, date, absent ? "absent" : "present");
  }

  completeAttendance(date: ISODate): void {
    if (this.state.attendanceTaken.includes(date)) return;
    this.mutate(
      (s) => {
        if (!s.attendanceTaken.includes(date)) s.attendanceTaken = [...s.attendanceTaken, date];
      },
      { type: "attendance.close", date },
      `attendance_closed:${date}`,
    );
  }

  bumpParticipation(studentId: string, date: ISODate, delta: 1 | -1): void {
    this.mutate(
      (s) => {
        const row = s.participation.find((r) => r.studentId === studentId && r.date === date);
        if (row) row.count = Math.max(0, row.count + delta);
        else if (delta > 0) s.participation.push({ studentId, date, count: 1 });
      },
      { type: "participation.bump", student_id: studentId, date, delta },
      `participation:${studentId}:${date}`,
    );
  }

  addBehaviorNote(studentId: string, date: ISODate, note: string): void {
    const id = this.uuid();
    const cleaned = note.trim();
    this.mutate(
      (s) => {
        s.behavior.push({ id, studentId, date, note: cleaned });
      },
      { type: "behavior.add", id, student_id: studentId, date, note: cleaned },
      `behavior:${id}`,
    );
  }

  addAnnex(date: ISODate, annex: { title: string; subject?: string; driveUrl?: string; project?: string }): string {
    const id = this.uuid();
    const title = annex.title.trim();
    const subject = annex.subject?.trim() ?? "";
    const project = annex.project?.trim() ?? "";
    const driveUrl = annex.driveUrl?.trim() || null;
    this.mutate(
      (s) => {
        const row: Annex = { id, groupId: s.group.id, date, title };
        if (subject) row.subject = subject;
        if (driveUrl) row.driveUrl = driveUrl;
        if (project) row.project = project;
        s.annexes.push(row);
      },
      {
        type: "annex.add",
        id,
        date,
        title,
        subject,
        project,
        drive_url: driveUrl,
      },
      `annex:${id}`,
    );
    return id;
  }

  setAnnexMark(annexId: string, studentId: string, done: boolean | null, note?: string): void {
    const key = `annex_mark:${annexId}:${studentId}`;
    const step: Record<string, unknown> = {
      type: "annex.mark",
      annex_id: annexId,
      student_id: studentId,
      done,
    };
    if (note !== undefined) step.note = note.trim();
    this.mutate(
      (s) => {
        const previous = s.annexMarks.find((m) => m.annexId === annexId && m.studentId === studentId);
        s.annexMarks = s.annexMarks.filter((m) => m !== previous);
        if (done === null) return;
        const text = note === undefined ? previous?.note : note.trim() || undefined;
        s.annexMarks.push({ annexId, studentId, done, ...(text ? { note: text } : {}) });
      },
      step,
      key,
      { done, note },
    );
  }

  markAllDone(annexId: string): void {
    this.mutate(
      (s) => {
        const annex = s.annexes.find((a) => a.id === annexId);
        if (!annex) return;
        for (const student of s.students) {
          const enrolled = student.joinedOn <= annex.date && (!student.leftOn || annex.date < student.leftOn);
          const absent = s.attendance.some(
            (r) =>
              r.studentId === student.id &&
              r.date === annex.date &&
              (r.status === "absent" || (!r.status && r.present === false)),
          );
          const marked = s.annexMarks.some((m) => m.annexId === annexId && m.studentId === student.id);
          if (enrolled && !absent && !marked) s.annexMarks.push({ annexId, studentId: student.id, done: true });
        }
      },
      { type: "annex.mark_all_done", annex_id: annexId },
      `annex_all:${annexId}`,
    );
  }

  // ---------------------------------------------------------------- ciclo

  updateSchoolYearBounds(start: ISODate, end: ISODate): void {
    if (start && end && start > end) return;
    this.mutate(
      (s) => {
        s.schoolYear.start = start;
        s.schoolYear.end = end;
        if (start && end) s.schoolYear.label = `${start.slice(0, 4)}–${end.slice(0, 4)}`;
      },
      {
        type: "school_year.bounds",
        start_on: start || null,
        end_on: end || null,
      },
      "school_year",
      { start_on: start || null, end_on: end || null },
    );
  }

  updatePeriod(n: 1 | 2 | 3, start: ISODate, end: ISODate): void {
    if (!start || !end || start > end) return;
    const key = `period:${n}`;
    this.mutate(
      (s) => {
        const existing = s.schoolYear.periods.find((p) => p.n === n);
        if (existing) Object.assign(existing, { start, end });
        else s.schoolYear.periods.push({ n, start, end });
        s.schoolYear.periods.sort((a, b) => a.n - b.n);
      },
      {
        type: "period.set",
        n,
        start_on: start,
        end_on: end,
      },
      key,
      { n, start_on: start, end_on: end },
    );
  }

  setNonClassDay(date: ISODate, reason: NonClassReason | null, label?: string): void {
    const key = `non_class_day:${date}`;
    this.mutate(
      (s) => {
        s.schoolYear.nonClassDays = s.schoolYear.nonClassDays.filter((d) => d.date !== date);
        if (reason) s.schoolYear.nonClassDays.push({ date, reason, ...(label ? { label } : {}) });
      },
      {
        type: "non_class_day.set",
        date,
        reason,
        label: label?.trim() ?? "",
      },
      key,
      { date, reason, label },
    );
  }

  archiveSchoolYear(): void {
    // No bloquea ni borra USAER/BAP optimísticamente; espera confirmación 201 del servidor.
    this.mutate(
      () => {},
      {
        type: "school_year.archive",
        confirm: true,
      },
      "school_year",
      { status: "archived" },
    );
  }

  // ---------------------------------------------------------------- evaluar

  createInstrument(kind: InstrumentKind, title: string, project?: string): string {
    const id = this.uuid();
    const cleanedTitle = title.trim();
    const cleanedProject = project?.trim() ?? "";
    this.mutate(
      (s) => {
        s.instruments.push({
          id,
          groupId: s.group.id,
          kind,
          title: cleanedTitle,
          ...(cleanedProject ? { project: cleanedProject } : {}),
          items: [],
        });
      },
      {
        type: "instrument.create",
        id,
        kind,
        title: cleanedTitle,
        project: cleanedProject,
      },
      `instrument:${id}`,
    );
    return id;
  }

  updateInstrument(id: string, patch: { title?: string; kind?: InstrumentKind; project?: string }): void {
    const key = `instrument:${id}`;
    const step: Record<string, unknown> = {
      type: "instrument.update",
      instrument_id: id,
    };
    if (patch.title !== undefined) step.title = patch.title.trim();
    if (patch.kind !== undefined) step.kind = patch.kind;
    if (patch.project !== undefined) step.project = patch.project.trim();

    this.mutate(
      (s) => {
        const instrument = s.instruments.find((i) => i.id === id);
        if (!instrument) return;
        if (patch.title !== undefined) instrument.title = patch.title;
        if (patch.project !== undefined) {
          if (patch.project.trim()) instrument.project = patch.project.trim();
          else delete instrument.project;
        }
        if (patch.kind && !s.grades.some((g) => g.instrumentId === id)) instrument.kind = patch.kind;
      },
      step,
      key,
      patch,
    );
  }

  toggleInstrumentContent(id: string, contentId: string): void {
    const contentKey = contentKeyForStore(contentId, this.state.contents);
    this.mutate(
      (s) => {
        const instrument = s.instruments.find((i) => i.id === id);
        const content = s.contents.find((c) => c.id === contentId);
        if (!instrument || !content) return;
        if (instrument.items.some((i) => i.contentId === contentId)) {
          instrument.items = instrument.items.filter((i) => i.contentId !== contentId);
          s.grades = s.grades.filter((g) => !(g.instrumentId === id && g.contentId === contentId));
        } else {
          instrument.items.push({ contentId, field: content.field });
        }
      },
      { type: "instrument.toggle_content", instrument_id: id, content_key: contentKey },
      `instrument_item:${id}:${contentKey}`,
    );
  }

  addCustomContent(field: Field, title: string): string {
    const id = this.uuid();
    const cleaned = title.trim();
    this.mutate(
      (s) => {
        s.contents.push({ id, field, title: cleaned, short: cleaned, custom: true });
      },
      { type: "content.add", id, field, title: cleaned },
      `content:${id}`,
    );
    return id;
  }

  setGrade(instrumentId: string, studentId: string, contentId: string, score: Score | null, date?: ISODate): void {
    const contentKey = contentKeyForStore(contentId, this.state.contents);
    const key = `grade:${instrumentId}:${studentId}:${contentKey}`;
    const onDate = date ?? this.state.today;
    this.mutate(
      (s) => {
        s.grades = s.grades.filter(
          (g) => !(g.instrumentId === instrumentId && g.studentId === studentId && g.contentId === contentId),
        );
        if (score !== null) s.grades.push({ instrumentId, studentId, contentId, score, date: onDate });
      },
      {
        type: "grade.set",
        instrument_id: instrumentId,
        student_id: studentId,
        content_key: contentKey,
        score,
        ...(score !== null ? { date: onDate } : {}),
      },
      key,
      { score, date: onDate },
    );
  }

  fillUngraded(instrumentId: string, contentId: string, score: Score): void {
    const contentKey = contentKeyForStore(contentId, this.state.contents);
    const onDate = this.state.today;
    this.mutate(
      (s) => {
        for (const student of s.students) {
          if (student.joinedOn > onDate || (student.leftOn && student.leftOn <= onDate)) continue;
          if (s.grades.some((g) => g.instrumentId === instrumentId && g.studentId === student.id && g.contentId === contentId)) continue;
          s.grades.push({ instrumentId, studentId: student.id, contentId, score, date: onDate });
        }
      },
      {
        type: "grade.fill_ungraded",
        instrument_id: instrumentId,
        content_key: contentKey,
        score,
        date: onDate,
      },
      `grade_fill:${instrumentId}:${contentKey}`,
    );
  }

  // ---------------------------------------------------------------- entrega y documentos

  addAttachment(month: MonthKey, title: string, url: string): void {
    const id = this.uuid();
    const cleanedTitle = title.trim();
    const cleanedUrl = url.trim();
    this.mutate(
      (s) => {
        s.attachments.push({ id, groupId: s.group.id, month, title: cleanedTitle, url: cleanedUrl });
      },
      { type: "attachment.add", id, month, title: cleanedTitle, url: cleanedUrl },
      `attachment:${id}`,
    );
  }

  removeAttachment(id: string): void {
    this.mutate(
      (s) => {
        s.attachments = s.attachments.filter((a) => a.id !== id);
      },
      { type: "attachment.remove", attachment_id: id },
      `attachment:${id}`,
    );
  }

  saveComment(key: string, text: string): void {
    const parsed = parseCommentKey(key);
    const revKey = parsed ? `comment:${parsed.studentId}:${parsed.periodN}` : undefined;
    this.mutate(
      (s) => {
        s.savedComments[key] = text;
      },
      parsed
        ? {
            type: "comment.save",
            student_id: parsed.studentId,
            period_n: parsed.periodN,
            body: text,
          }
        : null,
      revKey,
      { body: text },
    );
  }

  setFichaField(moment: "m1" | "m2" | "m3", field: string, value: unknown): void {
    const key = `ficha:${moment}`;
    this.mutate(
      (s) => {
        s.fichaMoments = {
          ...(s.fichaMoments ?? {}),
          [moment]: { ...(s.fichaMoments?.[moment] ?? {}), [field]: value },
        };
      },
      {
        type: "ficha.set",
        moment,
        field,
        value,
      },
      key,
      { [field]: value },
    );
  }

  setRezagoField(periodKey: string, field: string, value: unknown): void {
    const key = `rezago:${periodKey}`;
    this.mutate(
      (s) => {
        s.rezagoReports = {
          ...(s.rezagoReports ?? {}),
          [periodKey]: { ...(s.rezagoReports?.[periodKey] ?? {}), [field]: value },
        };
      },
      {
        type: "rezago.set",
        period_key: periodKey,
        field,
        value,
      },
      key,
      { [field]: value },
    );
  }
}

/** Avisa al cerrar la pestaña mientras existan operaciones sin confirmar (spec 0018, decisión 29). */
export function attachBeforeUnloadGuard(
  repo: Pick<GroupRepository, "saveState">,
  target: Pick<Window, "addEventListener" | "removeEventListener"> = window,
): () => void {
  const onBeforeUnload = (event: Event) => {
    if (repo.saveState?.().hasUnsavedChanges) {
      event.preventDefault();
      if ("returnValue" in event) {
        (event as BeforeUnloadEvent).returnValue = "";
      }
    }
  };
  target.addEventListener("beforeunload", onBeforeUnload);
  return () => target.removeEventListener("beforeunload", onBeforeUnload);
}

/**
 * Administra el ciclo de vida del `GroupRepository` activo en función exclusiva
 * de `(api, activeGroupId)` (y modo demo), de modo que crear o eliminar OTROS
 * grupos sin cambiar `activeGroupId` nunca cierra el repositorio ni vacía su cola.
 */
/** Red caída, sesión vencida, o un conflicto o rechazo que la docente debe revisar. */
export type UnsavedReason = "network" | "auth" | "review";

export class GroupRepoManager {
  private readonly isDemo: boolean;
  private readonly loadDemoRepo?: () => Promise<GroupRepository>;
  private readonly listeners = new Set<() => void>();
  private repo: GroupRepository | null = null;
  private activeApi: AcentaApi | null = null;
  private activeGroupId = "";
  private detachBeforeUnload: (() => void) | null = null;
  private disposed = false;
  private demoRequested = false;
  private abandoned: GroupRepository | null = null;
  /** Grupos que no están abiertos y cuyo pendiente se está enviando. */
  private background = new Map<string, HttpGroupRepository>();

  constructor(isDemo: boolean, loadDemoRepo?: () => Promise<GroupRepository>) {
    this.isDemo = isDemo;
    this.loadDemoRepo = loadDemoRepo;
  }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  snapshot = (): GroupRepository | null => this.repo;

  private emit() {
    for (const l of this.listeners) l();
  }

  /** La docente eligió cambiar o salir sin guardar lo de este grupo. */
  abandonPending(): void {
    this.abandoned = this.repo;
  }

  /** Se cierre por lo que se cierre, lo que falte por enviar se conserva, salvo que la docente haya elegido dejarlo. */
  private releaseCurrent() {
    if (this.detachBeforeUnload) {
      this.detachBeforeUnload();
      this.detachBeforeUnload = null;
    }
    if (this.repo && this.repo instanceof HttpGroupRepository) {
      if (this.abandoned === this.repo) groupOutbox.forget(this.activeGroupId);
      groupOutbox.capture(this.activeGroupId);
      this.repo.close();
    }
    this.repo = null;
    this.activeApi = null;
    this.activeGroupId = "";
  }

  sync(api: AcentaApi, activeGroupId: string): void {
    if (this.disposed) return;
    if (this.isDemo) {
      if (this.demoRequested || !this.loadDemoRepo) return;
      this.demoRequested = true;
      void this.loadDemoRepo().then((demoRepo) => {
        if (this.disposed) return;
        this.repo = demoRepo;
        this.emit();
      });
      return;
    }
    if (!activeGroupId) {
      if (this.repo !== null || this.activeGroupId !== "") {
        this.releaseCurrent();
        this.emit();
      }
      return;
    }
    if (this.repo && this.activeGroupId === activeGroupId && this.activeApi === api) {
      return;
    }
    this.releaseCurrent();
    // Si lo de este grupo se estaba enviando por separado, sigue desde aquí con las mismas claves.
    groupOutbox.capture(activeGroupId);
    this.background.get(activeGroupId)?.close();
    this.background.delete(activeGroupId);
    if (groupOutbox.notices().get(activeGroupId) === "unsent") groupOutbox.report(activeGroupId, null);
    const nextRepo = new HttpGroupRepository(api, activeGroupId);
    this.repo = nextRepo;
    this.activeApi = api;
    this.activeGroupId = activeGroupId;
    if (typeof window !== "undefined") {
      this.detachBeforeUnload = attachBeforeUnloadGuard(nextRepo);
    }
    const owner = ownerOf(api.session);
    groupOutbox.watch({ owner, groupId: activeGroupId, takeUnsent: () => nextRepo.takeUnsent(), hasRejected: () => nextRepo.hasRejected() });
    // Si ahora está abierto otro grupo, lo de aquél se envía igual.
    for (const groupId of groupOutbox.groups(owner)) {
      if (groupId !== activeGroupId && !this.background.has(groupId)) this.sendInBackground(api, owner, groupId);
    }
    void nextRepo.load();
    this.emit();
  }

  private sendInBackground(api: AcentaApi, owner: string, groupId: string) {
    const other = new HttpGroupRepository(api, groupId);
    this.background.set(groupId, other);
    groupOutbox.watch({ owner, groupId, takeUnsent: () => other.takeUnsent(), hasRejected: () => other.hasRejected() });
    void other.load().then(() => {
      if (this.background.get(groupId) !== other) return;
      this.background.delete(groupId);
      groupOutbox.capture(groupId);
      other.close();
      if (groupOutbox.notices().get(groupId) !== "rejected")
        groupOutbox.report(groupId, groupOutbox.groups(owner).includes(groupId) ? "unsent" : null);
    });
  }

  reload(): void {
    if (this.disposed) return;
    // Releer del servidor taparía lo que aún no se guarda.
    if (this.repo instanceof HttpGroupRepository && !this.repo.unsavedReason()) {
      void this.repo.load();
    }
  }

  /**
   * Al cambiar de grupo se cierra su repositorio y con él su cola (#221). Devuelve true si no hay
   * nada sin guardar; si lo hay, lo intenta enviar y llama a `done` con lo que falte, o null,
   * salvo que el cambio ya no esté vigente.
   */
  settleBeforeSwitch(
    done: (reason: UnsavedReason | null) => void,
    isCurrent: () => boolean = () => true,
    waitMs = 4_000,
  ): boolean {
    this.abandoned = null;
    const repo = this.repo;
    if (!(repo instanceof HttpGroupRepository) || !repo.unsavedReason()) return true;
    const timeout = new Promise<void>((resolve) => setTimeout(resolve, waitMs));
    void Promise.race([repo.flush(), timeout]).then(() => {
      if (this.repo === repo && isCurrent()) done(repo.unsavedReason());
    });
    return false;
  }

  /** Cerrar sesión borra lo de todos los grupos, también lo que está por reenviarse. */
  settleBeforeLeaving(done: (reason: UnsavedReason | null) => void): boolean {
    const elsewhere = (): UnsavedReason | null => (groupOutbox.isHolding() || this.background.size ? "network" : null);
    if (!this.settleBeforeSwitch((reason) => done(reason ?? elsewhere()))) return false;
    if (!elsewhere()) return true;
    done(elsewhere());
    return false;
  }

  dispose(): void {
    this.disposed = true;
    this.abandoned = null;
    this.releaseCurrent();
    for (const [groupId, repo] of this.background) {
      groupOutbox.capture(groupId);
      repo.close();
    }
    this.background.clear();
    this.listeners.clear();
  }
}

// Re-export helpers to avoid unused-type lint complaints in strict mode.
export type { AnnexMark, Attendance, BehaviorNote, Grade, Participation };
