// Módulo exclusivo de demostración y pruebas (spec 0018, decisión 26).
// En producción no se importa ni se empaqueta: sólo entra mediante `import()`
// dinámico detrás de `import.meta.env.VITE_ACENTA_DEMO === "true"`.
import {
  canSaveUsaerBap,
  type Annex,
  type AttendanceStatus,
  type Content,
  type Field,
  type ISODate,
  type InstrumentKind,
  type MonthKey,
  type NonClassReason,
  type Score,
  type StudentProfile,
} from "./model";
import { buildGroupState, defaultContents, defaultSchoolYear, TODAY } from "./fixtures";
import type { GroupRepository, GroupSaveState, GroupState } from "./store";

export { buildGroupState, defaultContents, defaultSchoolYear, TODAY };

let counter = 0;
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(++counter).toString(36)}`;

export class MemoryGroupRepository implements GroupRepository {
  private state: GroupState;
  private listeners = new Set<() => void>();
  private undoHistory = new Map<string, GroupState>();
  private batchDepth = 0;
  constructor(initial: GroupState) {
    this.state = structuredClone(initial);
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  snapshot = () => this.state;
  readOnly = () => this.state.schoolYear.status === "archived";

  restore(nextState: GroupState) {
    this.state = structuredClone(nextState);
    for (const l of this.listeners) l();
  }

  private write(change: (draft: GroupState) => void) {
    if (this.readOnly()) return;
    const next = structuredClone(this.state);
    change(next);
    this.state = next;
    for (const l of this.listeners) l();
  }

  addStudent(name: string, joinedOn: ISODate, profile?: StudentProfile) {
    const id = newId("alumno");
    this.write((s) => {
      const listNumber = Math.max(0, ...s.students.map((x) => x.listNumber)) + 1;
      const safeProfile: StudentProfile = { ...(profile ?? {}) };
      if (!canSaveUsaerBap(s.schoolYear)) delete safeProfile.usaerBap;
      s.students.push({ id, groupId: s.group.id, listNumber, name: name.trim(), joinedOn, ...safeProfile });
    });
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
    this.write((s) => {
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
    });
    return { ok: true };
  }

  withdrawStudent(studentId: string, leftOn: ISODate) {
    this.write((s) => {
      const student = s.students.find((x) => x.id === studentId);
      if (student && leftOn > student.joinedOn) student.leftOn = leftOn;
    });
  }

  renameStudent(studentId: string, name: string) {
    const cleaned = name.trim();
    if (!cleaned) return;
    this.write((s) => {
      const student = s.students.find((x) => x.id === studentId);
      if (student) student.name = cleaned;
    });
  }

  voidStudent(studentId: string) {
    this.write((s) => {
      s.students = s.students.filter((x) => x.id !== studentId);
    });
  }

  async deleteStudent(studentId: string, confirmName: string): Promise<void> {
    const target = this.state.students.find((x) => x.id === studentId);
    if (!target) throw new Error("El alumno no existe.");
    if (confirmName.trim() !== target.name) {
      throw new Error(`Escribe exactamente «${target.name}» para confirmar.`);
    }
    this.write((s) => {
      s.students = s.students.filter((x) => x.id !== studentId);
      s.attendance = s.attendance.filter((r) => r.studentId !== studentId);
      s.participation = s.participation.filter((r) => r.studentId !== studentId);
      s.behavior = s.behavior.filter((r) => r.studentId !== studentId);
      s.annexMarks = s.annexMarks.filter((r) => r.studentId !== studentId);
      s.grades = s.grades.filter((r) => r.studentId !== studentId);
      for (const k of Object.keys(s.savedComments)) {
        if (k.endsWith(`:${studentId}`)) delete s.savedComments[k];
      }
    });
  }

  completeAttendance(date: ISODate) {
    if (this.state.attendanceTaken.includes(date)) return;
    this.write((s) => {
      s.attendanceTaken.push(date);
    });
  }

  setFichaField(moment: "m1" | "m2" | "m3", field: string, value: unknown) {
    this.write((s) => {
      s.fichaMoments = {
        ...(s.fichaMoments ?? {}),
        [moment]: { ...(s.fichaMoments?.[moment] ?? {}), [field]: value },
      };
    });
  }

  setRezagoField(periodKey: string, field: string, value: unknown) {
    this.write((s) => {
      s.rezagoReports = {
        ...(s.rezagoReports ?? {}),
        [periodKey]: { ...(s.rezagoReports?.[periodKey] ?? {}), [field]: value },
      };
    });
  }

  private readonly staticSaveState: GroupSaveState = {
    phase: "synced",
    loaded: true,
    pendingCount: 0,
    hasUnsavedChanges: false,
    pending: [],
    conflicts: {},
    validationErrors: {},
    lastOperationId: null,
  };

  saveState = (): GroupSaveState => this.staticSaveState;

  runBatch(fn: () => void): string | null {
    if (this.readOnly()) return null;
    if (this.batchDepth > 0) {
      fn();
      return null;
    }
    const before = structuredClone(this.state);
    this.batchDepth += 1;
    try {
      fn();
    } finally {
      this.batchDepth -= 1;
    }
    if (JSON.stringify(before) === JSON.stringify(this.state)) return null;
    const opId = newId("op");
    this.undoHistory.set(opId, before);
    return opId;
  }

  async undo(operationId: string): Promise<{ ok: true } | { ok: false; reason: string }> {
    const before = this.undoHistory.get(operationId);
    if (!before) return { ok: false, reason: "Un cambio posterior impide deshacer esta acción." };
    this.undoHistory.delete(operationId);
    this.restore(before);
    return { ok: true };
  }

  setAttendanceStatus(studentId: string, date: ISODate, status: AttendanceStatus) {
    this.write((s) => {
      s.attendance = s.attendance.filter((r) => !(r.studentId === studentId && r.date === date));
      if (status === "absent") s.attendance.push({ studentId, date, status: "absent", present: false });
      else if (status === "late") s.attendance.push({ studentId, date, status: "late", present: true });
      // Con la lista abierta, «Asistió» se registra de forma explícita; con la lista cerrada basta no tener fila.
      else if (!s.attendanceTaken.includes(date)) s.attendance.push({ studentId, date, status: "present", present: true });
    });
  }

  setAbsent(studentId: string, date: ISODate, absent: boolean) {
    this.setAttendanceStatus(studentId, date, absent ? "absent" : "present");
  }

  bumpParticipation(studentId: string, date: ISODate, delta: 1 | -1) {
    this.write((s) => {
      const row = s.participation.find((r) => r.studentId === studentId && r.date === date);
      if (row) row.count = Math.max(0, row.count + delta);
      else if (delta > 0) s.participation.push({ studentId, date, count: 1 });
    });
  }

  addBehaviorNote(studentId: string, date: ISODate, note: string) {
    this.write((s) => {
      s.behavior.push({ id: newId("conducta"), studentId, date, note: note.trim() });
    });
  }

  addAnnex(date: ISODate, annex: { title: string; subject?: string; driveUrl?: string; project?: string }) {
    const id = newId("anexo");
    this.write((s) => {
      const row: Annex = { id, groupId: s.group.id, date, title: annex.title.trim() };
      if (annex.subject?.trim()) row.subject = annex.subject.trim();
      if (annex.driveUrl?.trim()) row.driveUrl = annex.driveUrl.trim();
      if (annex.project?.trim()) row.project = annex.project.trim();
      s.annexes.push(row);
    });
    return id;
  }

  setAnnexMark(annexId: string, studentId: string, done: boolean | null, note?: string) {
    this.write((s) => {
      const previous = s.annexMarks.find((m) => m.annexId === annexId && m.studentId === studentId);
      s.annexMarks = s.annexMarks.filter((m) => m !== previous);
      if (done === null) return;
      const text = note === undefined ? previous?.note : note.trim() || undefined;
      s.annexMarks.push({ annexId, studentId, done, ...(text ? { note: text } : {}) });
    });
  }

  /** «Todos cumplieron» solo llena a quien no tiene marca: no borra excepciones ya capturadas. */
  markAllDone(annexId: string) {
    this.write((s) => {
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
    });
  }

  updateSchoolYearBounds(start: ISODate, end: ISODate) {
    if (start && end && start > end) return;
    this.write((s) => {
      s.schoolYear.start = start;
      s.schoolYear.end = end;
      if (start && end) {
        s.schoolYear.label = `${start.slice(0, 4)}–${end.slice(0, 4)}`;
      }
    });
  }

  updatePeriod(n: 1 | 2 | 3, start: ISODate, end: ISODate) {
    if (!start || !end || start > end) return;
    this.write((s) => {
      const period = s.schoolYear.periods.find((p) => p.n === n);
      if (period) Object.assign(period, { start, end });
      else s.schoolYear.periods.push({ n, start, end });
      s.schoolYear.periods.sort((a, b) => a.n - b.n);
    });
  }

  setNonClassDay(date: ISODate, reason: NonClassReason | null, label?: string) {
    this.write((s) => {
      s.schoolYear.nonClassDays = s.schoolYear.nonClassDays.filter((d) => d.date !== date);
      if (reason) s.schoolYear.nonClassDays.push({ date, reason, ...(label ? { label } : {}) });
    });
  }

  archiveSchoolYear() {
    this.write((s) => {
      s.schoolYear.status = "archived";
      // Decisión 8 (Spec 0016): los datos de USAER/BAP se borran al terminar el ciclo escolar.
      for (const student of s.students) {
        delete student.usaerBap;
      }
    });
  }

  createInstrument(kind: InstrumentKind, title: string, project?: string) {
    const id = newId("instrumento");
    this.write((s) => {
      s.instruments.push({
        id,
        groupId: s.group.id,
        kind,
        title: title.trim(),
        ...(project?.trim() ? { project: project.trim() } : {}),
        items: [],
      });
    });
    return id;
  }

  updateInstrument(id: string, patch: { title?: string; kind?: InstrumentKind; project?: string }) {
    this.write((s) => {
      const instrument = s.instruments.find((i) => i.id === id);
      if (!instrument) return;
      if (patch.title !== undefined) instrument.title = patch.title;
      if (patch.project !== undefined) {
        if (patch.project.trim()) instrument.project = patch.project.trim();
        else delete instrument.project;
      }
      // Cambiar de tipo con calificaciones haría ambigua la escala: solo se permite sin calificaciones.
      if (patch.kind && !s.grades.some((g) => g.instrumentId === id)) instrument.kind = patch.kind;
    });
  }

  toggleInstrumentContent(id: string, contentId: string) {
    this.write((s) => {
      const instrument = s.instruments.find((i) => i.id === id);
      const content = s.contents.find((c) => c.id === contentId);
      if (!instrument || !content) return;
      if (instrument.items.some((i) => i.contentId === contentId)) {
        instrument.items = instrument.items.filter((i) => i.contentId !== contentId);
        s.grades = s.grades.filter((g) => !(g.instrumentId === id && g.contentId === contentId));
      } else instrument.items.push({ contentId, field: content.field });
    });
  }

  addCustomContent(field: Field, title: string) {
    const id = newId("contenido");
    this.write((s) => {
      const content: Content = { id, field, title: title.trim(), short: title.trim(), custom: true };
      s.contents.push(content);
    });
    return id;
  }

  setGrade(instrumentId: string, studentId: string, contentId: string, score: Score | null, date?: ISODate) {
    this.write((s) => {
      s.grades = s.grades.filter((g) => !(g.instrumentId === instrumentId && g.studentId === studentId && g.contentId === contentId));
      if (score !== null) s.grades.push({ instrumentId, studentId, contentId, score, date: date ?? s.today });
    });
  }

  /** «Pintar a todos» solo pinta a quien no tiene calificación en ese contenido. */
  fillUngraded(instrumentId: string, contentId: string, score: Score) {
    this.write((s) => {
      for (const student of s.students) {
        if (student.joinedOn > s.today || (student.leftOn && student.leftOn <= s.today)) continue;
        if (s.grades.some((g) => g.instrumentId === instrumentId && g.studentId === student.id && g.contentId === contentId)) continue;
        s.grades.push({ instrumentId, studentId: student.id, contentId, score, date: s.today });
      }
    });
  }

  addAttachment(month: MonthKey, title: string, url: string) {
    this.write((s) => {
      s.attachments.push({ id: newId("adjunto"), groupId: s.group.id, month, title: title.trim(), url: url.trim() });
    });
  }

  removeAttachment(id: string) {
    this.write((s) => {
      s.attachments = s.attachments.filter((a) => a.id !== id);
    });
  }

  saveComment(key: string, text: string) {
    this.write((s) => {
      s.savedComments[key] = text;
    });
  }
}

export function createDemoGroupRepository(): GroupRepository {
  return new MemoryGroupRepository(buildGroupState());
}
