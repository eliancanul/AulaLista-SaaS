// Almacén en memoria del prototipo. La interfaz GroupRepository es la frontera que
// después ocuparía la API; las vistas solo leen `snapshot()` y llaman sus métodos.
// No usa localStorage: los datos de alumnos viven solo en memoria.
import type {
  Annex, Content, Field, GroupData, ISODate, InstrumentKind, MonthKey, NonClassReason, Score,
} from "./model";

export interface AiDrafts {
  /** Comentario por alumno para SISEP; `{nombre}` se sustituye por el nombre de pila. */
  student: Record<string, string>;
  studentFallback: string;
  group: string;
}

export interface GroupState extends GroupData {
  today: ISODate;
  drafts: AiDrafts;
  /** Comentarios editados por la docente: clave `${periodo}|${studentId}`. */
  savedComments: Record<string, string>;
}

export interface GroupRepository {
  subscribe(listener: () => void): () => void;
  snapshot(): GroupState;
  readOnly(): boolean;
  // alumnos
  addStudent(name: string, joinedOn: ISODate): string;
  withdrawStudent(studentId: string, leftOn: ISODate): void;
  // bitácora
  setAbsent(studentId: string, date: ISODate, absent: boolean): void;
  bumpParticipation(studentId: string, date: ISODate, delta: 1 | -1): void;
  addBehaviorNote(studentId: string, date: ISODate, note: string): void;
  addAnnex(date: ISODate, annex: { title: string; subject?: string; driveUrl?: string }): string;
  setAnnexMark(annexId: string, studentId: string, done: boolean | null, note?: string): void;
  markAllDone(annexId: string): void;
  // ciclo
  updatePeriod(n: 1 | 2 | 3, start: ISODate, end: ISODate): void;
  setNonClassDay(date: ISODate, reason: NonClassReason | null): void;
  archiveSchoolYear(): void;
  // instrumentos
  createInstrument(kind: InstrumentKind, title: string): string;
  updateInstrument(id: string, patch: { title?: string; kind?: InstrumentKind }): void;
  toggleInstrumentContent(id: string, contentId: string): void;
  addCustomContent(field: Field, title: string): string;
  setGrade(instrumentId: string, studentId: string, contentId: string, score: Score | null): void;
  fillUngraded(instrumentId: string, contentId: string, score: Score): void;
  // entrega
  addAttachment(month: MonthKey, title: string, url: string): void;
  removeAttachment(id: string): void;
  saveComment(key: string, text: string): void;
}

let counter = 0;
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(++counter).toString(36)}`;

export class MemoryGroupRepository implements GroupRepository {
  private state: GroupState;
  private listeners = new Set<() => void>();
  constructor(initial: GroupState) {
    this.state = structuredClone(initial);
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  snapshot = () => this.state;
  readOnly = () => this.state.schoolYear.status === "archived";
  private write(change: (draft: GroupState) => void) {
    if (this.readOnly()) return;
    const next = structuredClone(this.state);
    change(next);
    this.state = next;
    for (const l of this.listeners) l();
  }

  addStudent(name: string, joinedOn: ISODate) {
    const id = newId("alumno");
    this.write((s) => {
      const listNumber = Math.max(0, ...s.students.map((x) => x.listNumber)) + 1;
      s.students.push({ id, groupId: s.group.id, listNumber, name: name.trim(), joinedOn });
    });
    return id;
  }
  withdrawStudent(studentId: string, leftOn: ISODate) {
    this.write((s) => {
      const student = s.students.find((x) => x.id === studentId);
      if (student && leftOn > student.joinedOn) student.leftOn = leftOn;
    });
  }
  setAbsent(studentId: string, date: ISODate, absent: boolean) {
    this.write((s) => {
      s.attendance = s.attendance.filter((r) => !(r.studentId === studentId && r.date === date));
      if (absent) s.attendance.push({ studentId, date, present: false });
    });
  }
  bumpParticipation(studentId: string, date: ISODate, delta: 1 | -1) {
    this.write((s) => {
      const row = s.participation.find((r) => r.studentId === studentId && r.date === date);
      if (row) row.count = Math.max(0, row.count + delta);
      else if (delta > 0) s.participation.push({ studentId, date, count: 1 });
    });
  }
  addBehaviorNote(studentId: string, date: ISODate, note: string) {
    this.write((s) => { s.behavior.push({ id: newId("conducta"), studentId, date, note: note.trim() }); });
  }
  addAnnex(date: ISODate, annex: { title: string; subject?: string; driveUrl?: string }) {
    const id = newId("anexo");
    this.write((s) => {
      const row: Annex = { id, groupId: s.group.id, date, title: annex.title.trim() };
      if (annex.subject?.trim()) row.subject = annex.subject.trim();
      if (annex.driveUrl?.trim()) row.driveUrl = annex.driveUrl.trim();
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
        const absent = s.attendance.some((r) => !r.present && r.studentId === student.id && r.date === annex.date);
        const marked = s.annexMarks.some((m) => m.annexId === annexId && m.studentId === student.id);
        if (enrolled && !absent && !marked) s.annexMarks.push({ annexId, studentId: student.id, done: true });
      }
    });
  }
  updatePeriod(n: 1 | 2 | 3, start: ISODate, end: ISODate) {
    if (!start || !end || start > end) return;
    this.write((s) => {
      const period = s.schoolYear.periods.find((p) => p.n === n);
      if (period) Object.assign(period, { start, end });
    });
  }
  setNonClassDay(date: ISODate, reason: NonClassReason | null) {
    this.write((s) => {
      s.schoolYear.nonClassDays = s.schoolYear.nonClassDays.filter((d) => d.date !== date);
      if (reason) s.schoolYear.nonClassDays.push({ date, reason });
    });
  }
  archiveSchoolYear() {
    this.write((s) => { s.schoolYear.status = "archived"; });
  }
  createInstrument(kind: InstrumentKind, title: string) {
    const id = newId("instrumento");
    this.write((s) => { s.instruments.push({ id, groupId: s.group.id, kind, title: title.trim(), items: [] }); });
    return id;
  }
  updateInstrument(id: string, patch: { title?: string; kind?: InstrumentKind }) {
    this.write((s) => {
      const instrument = s.instruments.find((i) => i.id === id);
      if (!instrument) return;
      if (patch.title !== undefined) instrument.title = patch.title;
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
      // La pestaña corta usa el título completo; el CSS lo recorta si no cabe.
      const content: Content = { id, field, title: title.trim(), short: title.trim(), custom: true };
      s.contents.push(content);
    });
    return id;
  }
  setGrade(instrumentId: string, studentId: string, contentId: string, score: Score | null) {
    this.write((s) => {
      s.grades = s.grades.filter((g) => !(g.instrumentId === instrumentId && g.studentId === studentId && g.contentId === contentId));
      if (score !== null) s.grades.push({ instrumentId, studentId, contentId, score, date: s.today });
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
    this.write((s) => { s.attachments.push({ id: newId("adjunto"), groupId: s.group.id, month, title: title.trim(), url: url.trim() }); });
  }
  removeAttachment(id: string) {
    this.write((s) => { s.attachments = s.attachments.filter((a) => a.id !== id); });
  }
  saveComment(key: string, text: string) {
    this.write((s) => { s.savedComments[key] = text; });
  }
}
