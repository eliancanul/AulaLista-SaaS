import type {
  AttendanceStatus,
  Field,
  GroupData,
  ISODate,
  InstrumentKind,
  MonthKey,
  NonClassReason,
  Score,
  StudentProfile,
} from "./model";

export interface GroupState extends GroupData {
  today: ISODate;
  /** Días con la lista de asistencia cerrada: quien no tiene fila asistió. En días abiertos, sin fila = sin marcar. */
  attendanceTaken: ISODate[];
  savedComments: Record<string, string>;
  /** Campos manuales persistidos de Ficha de grupo por momento (`m1`|`m2`|`m3`). */
  fichaMoments?: Record<string, Record<string, unknown>>;
  /** Campos manuales persistidos del Informe de rezago por periodo. */
  rezagoReports?: Record<string, Record<string, unknown>>;
  drafts: {
    student: Record<string, string>;
    studentFallback: string;
    group: string;
  };
}

export interface PendingGroupOperation {
  operationId: string;
  steps: Record<string, unknown>[];
  entityKeys: string[];
  attempts: number;
  status: "queued" | "sending" | "retrying" | "paused_auth" | "conflict" | "rejected";
  errorCode?: string;
  errorMessage?: string;
  serverCurrent?: unknown;
  localValue?: unknown;
}

export interface GroupConflictEntry {
  operationId: string;
  entityKey: string;
  serverValue: unknown;
  localValue: unknown;
}

export interface GroupValidationEntry {
  operationId: string;
  entityKey: string;
  code: string;
  message: string;
}

export interface GroupSaveState {
  phase: "idle" | "loading" | "synced" | "saving" | "pending" | "paused_auth" | "conflict" | "error";
  /** Falso hasta la primera carga confirmada: antes, la instantánea está vacía y no dice nada del grupo. */
  loaded: boolean;
  pendingCount: number;
  hasUnsavedChanges: boolean;
  pending: PendingGroupOperation[];
  conflicts: Record<string, GroupConflictEntry>;
  validationErrors: Record<string, GroupValidationEntry>;
  lastOperationId: string | null;
}

export interface GroupRepository {
  subscribe(listener: () => void): () => void;
  snapshot(): GroupState;
  readOnly(): boolean;
  /** Restaura una instantánea previa (usado por «Deshacer» y «Revertir» en Luna). */
  restore(state: GroupState): void;
  // persistencia HTTP y cola en memoria (spec 0018, decisiones 28 y 29)
  load?(): Promise<boolean>;
  undo?(operationId: string): Promise<{ ok: true } | { ok: false; reason: string }>;
  saveState?(): GroupSaveState;
  retryPending?(): Promise<void>;
  resumeAfterAuth?(): Promise<void>;
  resolveConflictUseMine?(entityKey: string): void;
  resolveConflictKeepServer?(entityKey: string): void;
  runBatch?(fn: () => void): string | null;
  onBeforeClose?(listener: () => void): () => void;
  // alumnos
  addStudent(name: string, joinedOn: ISODate, profile?: StudentProfile): string;
  updateStudentProfile(studentId: string, patch: StudentProfile): { ok: true } | { ok: false; reason: string };
  renameStudent?(studentId: string, name: string): void;
  voidStudent?(studentId: string): void;
  withdrawStudent(studentId: string, leftOn: ISODate): void;
  deleteStudent?(studentId: string, confirmName: string): Promise<void>;
  // bitácora
  setAttendanceStatus(studentId: string, date: ISODate, status: AttendanceStatus): void;
  setAbsent(studentId: string, date: ISODate, absent: boolean): void;
  /** Cierra la lista del día: lo no marcado queda como «Asistió». Idempotente. */
  completeAttendance(date: ISODate): void;
  bumpParticipation(studentId: string, date: ISODate, delta: 1 | -1): void;
  addBehaviorNote(studentId: string, date: ISODate, note: string): void;
  addAnnex(date: ISODate, annex: { title: string; subject?: string; driveUrl?: string; project?: string }): string;
  setAnnexMark(annexId: string, studentId: string, done: boolean | null, note?: string): void;
  markAllDone(annexId: string): void;
  // ciclo
  updateSchoolYearBounds(start: ISODate, end: ISODate): void;
  updatePeriod(n: 1 | 2 | 3, start: ISODate, end: ISODate): void;
  setNonClassDay(date: ISODate, reason: NonClassReason | null, label?: string): void;
  archiveSchoolYear(): void;
  // evaluar
  createInstrument(kind: InstrumentKind, title: string, project?: string): string;
  updateInstrument(id: string, patch: { title?: string; kind?: InstrumentKind; project?: string }): void;
  toggleInstrumentContent(id: string, contentId: string): void;
  addCustomContent(field: Field, title: string): string;
  setGrade(instrumentId: string, studentId: string, contentId: string, score: Score | null, date?: ISODate): void;
  fillUngraded(instrumentId: string, contentId: string, score: Score): void;
  // entrega y documentos
  addAttachment(month: MonthKey, title: string, url: string): void;
  removeAttachment(id: string): void;
  saveComment(key: string, text: string): void;
  setFichaField?(moment: "m1" | "m2" | "m3", field: string, value: unknown): void;
  setRezagoField?(periodKey: string, field: string, value: unknown): void;
  close?(): void;
}
