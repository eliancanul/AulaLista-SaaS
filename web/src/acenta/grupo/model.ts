// «Mi grupo»: tipos de dominio y derivaciones puras (Specs 0016 y 0017).
// Cada registro guarda solo su fecha; trimestre y mes se calculan aquí, nunca se guardan.

export type ISODate = string; // YYYY-MM-DD
export type MonthKey = string; // YYYY-MM

export type NonClassReason = "cte" | "holiday" | "vacation";
export interface NonClassDay {
  date: ISODate;
  reason: NonClassReason;
  label?: string;
}
export interface Period {
  n: 1 | 2 | 3;
  start: ISODate;
  end: ISODate;
}
export interface SchoolYear {
  id: string;
  label: string;
  start: ISODate;
  end: ISODate;
  status: "active" | "archived";
  periods: Period[];
  nonClassDays: NonClassDay[];
}

export interface Group {
  id: string;
  schoolYearId: string;
  school: string;
  grade: string;
  name: string;
}

/** Etiqueta visible del grupo sin espacios ni puntos colgantes cuando `name` está vacío. */
export function formatGroupLabel(group: Pick<Group, "grade" | "name">): string {
  const grade = group.grade.trim();
  const name = group.name.trim();
  if (!grade && !name) return "";
  if (!name) return grade;
  if (!grade) return name;
  if (name === grade || name.startsWith(`${grade} `)) return name;
  return `${grade} ${name}`;
}

export type StudentSex = "F" | "M";
export type OwnNameLevel = "si" | "en_proceso" | "no";
export type WritingLevel = "presilabico" | "silabico" | "silabico_alfabetico" | "alfabetico";
export type SisatLevel = "esperado" | "en_desarrollo" | "requiere_apoyo";
export type NotebooksStatus = "al_dia" | "incompletas" | "sin_trabajo";

export interface StudentProfile {
  sex?: StudentSex;
  repeater?: boolean;
  /** Solo visible para la cuenta propietaria; requiere fecha de fin del ciclo y se borra al cerrar el ciclo. */
  usaerBap?: string;
  ownName?: OwnNameLevel;
  writingLevel?: {
    m1?: WritingLevel;
    m2?: WritingLevel;
    m3?: WritingLevel;
  };
  sisat?: {
    lectura?: SisatLevel;
    escritura?: SisatLevel;
    calculo?: SisatLevel;
  };
  notebooks?: NotebooksStatus;
}

/** `leftOn` es el día de la baja: desde esa fecha ya no forma parte de la captura diaria. */
export interface Student extends StudentProfile {
  id: string;
  groupId: string;
  listNumber: number;
  name: string;
  joinedOn: ISODate;
  leftOn?: ISODate;
}

export type AttendanceStatus = "present" | "absent" | "late";

/**
 * Con la lista cerrada (`attendanceTaken`), la ausencia de fila significa «Asistió».
 * Con la lista abierta, un alumno sin fila está sin marcar; «Asistió» explícito es una fila `status: "present"`.
 * Se conserva `present` para compatibilidad con datos previos (`present: false` === `"absent"`).
 */
export interface Attendance {
  studentId: string;
  date: ISODate;
  status?: AttendanceStatus;
  present?: boolean;
}

/** «pending»: la lista del día aún no se cierra y este alumno no tiene marca. */
export type AttendanceMark = AttendanceStatus | "pending";

export interface Participation {
  studentId: string;
  date: ISODate;
  count: number;
}
export interface BehaviorNote {
  id: string;
  studentId: string;
  date: ISODate;
  note: string;
}
export interface Annex {
  id: string;
  groupId: string;
  date: ISODate;
  title: string;
  subject?: string;
  driveUrl?: string;
  project?: string;
}
export interface AnnexMark {
  annexId: string;
  studentId: string;
  done: boolean;
  note?: string;
}

export type Field = "lenguajes" | "saberes" | "etica" | "humano";
export const FIELDS: { id: Field; label: string; short: string }[] = [
  { id: "lenguajes", label: "Lenguajes", short: "Lenguajes" },
  { id: "saberes", label: "Saberes y pensamiento científico", short: "Saberes y p. científico" },
  { id: "etica", label: "Ética, naturaleza y sociedades", short: "Ética, nat. y sociedades" },
  { id: "humano", label: "De lo humano y lo comunitario", short: "De lo humano y lo com." },
];
export const fieldLabel = (field: Field) => FIELDS.find((f) => f.id === field)!.label;

export interface Content {
  id: string;
  field: Field;
  title: string;
  short: string;
  grade?: string;
  custom?: boolean;
}
export type InstrumentKind = "rubric" | "checklist" | "scale";
export interface Instrument {
  id: string;
  groupId: string;
  kind: InstrumentKind;
  title: string;
  project?: string;
  items: { contentId: string; field: Field }[];
}
export type Score = 0 | 1 | 2 | 3 | 4;
export interface Grade {
  instrumentId: string;
  studentId: string;
  contentId: string;
  score: Score;
  date: ISODate;
}
export interface Attachment {
  id: string;
  groupId: string;
  month: MonthKey;
  title: string;
  url: string;
}

export interface LevelDef {
  score: Score;
  label: string;
  short: string;
  key?: string;
  tone: "great" | "good" | "mid" | "low";
}

/**
 * Niveles cualitativos por tipo de instrumento (Spec 0016).
 * Nunca se convierten automáticamente a calificación 5–10.
 */
export const LEVELS: Record<InstrumentKind, LevelDef[]> = {
  rubric: [
    { score: 4, label: "Muy bien", short: "Muy bien (4)", key: "4", tone: "great" },
    { score: 3, label: "Bien", short: "Bien (3)", key: "3", tone: "good" },
    { score: 2, label: "Regular", short: "Regular (2)", key: "2", tone: "mid" },
    { score: 1, label: "Insuficiente", short: "Insuficiente (1)", key: "1", tone: "low" },
  ],
  checklist: [
    { score: 1, label: "Sí", short: "Sí (1)", key: "1", tone: "great" },
    { score: 0, label: "No", short: "No (0)", key: "0", tone: "low" },
  ],
  scale: [
    { score: 4, label: "Siempre", short: "Siempre (4)", key: "4", tone: "great" },
    { score: 3, label: "Casi siempre", short: "Casi siempre (3)", key: "3", tone: "good" },
    { score: 2, label: "Algunas veces", short: "Algunas veces (2)", key: "2", tone: "mid" },
    { score: 1, label: "Requiere apoyo", short: "Requiere apoyo (1)", key: "1", tone: "low" },
  ],
};

export const maxScore = (kind: InstrumentKind): Score => (kind === "checklist" ? 1 : 4);
export const instrumentKindLabel = (kind: InstrumentKind) =>
  kind === "rubric" ? "Rúbrica" : kind === "checklist" ? "Lista de cotejo" : "Escala valorativa";

export const WRITING_LEVEL_LABELS: Record<WritingLevel, string> = {
  presilabico: "Presilábico",
  silabico: "Silábico",
  silabico_alfabetico: "Silábico-alfabético",
  alfabetico: "Alfabético",
};

export const SISAT_LABELS: Record<SisatLevel, string> = {
  esperado: "Nivel esperado",
  en_desarrollo: "En desarrollo",
  requiere_apoyo: "Requiere apoyo",
};

export const OWN_NAME_LABELS: Record<OwnNameLevel, string> = {
  si: "Lo escribe",
  en_proceso: "En proceso",
  no: "Aún no",
};

export const NOTEBOOKS_LABELS: Record<NotebooksStatus, string> = {
  al_dia: "Al día",
  incompletas: "Incompletas",
  sin_trabajo: "Sin trabajo",
};

export interface DateRange {
  start: ISODate;
  end: ISODate;
}

// ---------------------------------------------------------------- fechas

const toUtc = (date: ISODate) => {
  const [y, m, d] = date.split("-").map(Number);
  return Date.UTC(y, m - 1, d);
};
const fromUtc = (ms: number): ISODate => new Date(ms).toISOString().slice(0, 10);
export const addDays = (date: ISODate, days: number): ISODate => fromUtc(toUtc(date) + days * 86_400_000);
/** 0 = domingo … 6 = sábado. */
export const weekday = (date: ISODate) => new Date(toUtc(date)).getUTCDay();
export const isWeekend = (date: ISODate) => weekday(date) === 0 || weekday(date) === 6;
export const monthOf = (date: ISODate): MonthKey => date.slice(0, 7);
export const inRange = (date: ISODate, range: DateRange) => date >= range.start && date <= range.end;
export function monthRange(month: MonthKey): DateRange {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { start: `${month}-01`, end: `${month}-${String(last).padStart(2, "0")}` };
}
export function daysIn(range: DateRange): ISODate[] {
  const out: ISODate[] = [];
  if (!range.start || !range.end || range.start > range.end) return out;
  for (let d = range.start; d <= range.end; d = addDays(d, 1)) out.push(d);
  return out;
}
export function monthsIn(range: DateRange): MonthKey[] {
  const out: MonthKey[] = [];
  if (!range.start || !range.end || range.start > range.end) return out;
  let [y, m] = range.start.split("-").map(Number);
  const last = monthOf(range.end);
  for (;;) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    out.push(key);
    if (key >= last) return out;
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
}

const MONTHS = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];
const MONTHS_SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const DAYS = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const DAYS_SHORT = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
export const formatLong = (date: ISODate) =>
  `${cap(DAYS[weekday(date)])} ${Number(date.slice(8))} de ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
export const formatShort = (date: ISODate) => `${Number(date.slice(8))} ${MONTHS_SHORT[Number(date.slice(5, 7)) - 1]}`;
export const formatDayShort = (date: ISODate) => `${DAYS_SHORT[weekday(date)]} ${formatShort(date)}`;
export const formatWithYear = (date: ISODate) => `${formatShort(date)} ${date.slice(0, 4)}`;
export const monthName = (month: MonthKey) => cap(MONTHS[Number(month.slice(5, 7)) - 1]);
export const monthLabel = (month: MonthKey) => `${monthName(month)} ${month.slice(0, 4)}`;
export const periodName = (n: 1 | 2 | 3) => (n === 2 ? "2.º trimestre" : `${n}.er trimestre`);
export const periodLongName = (n: 1 | 2 | 3) => ["Primer", "Segundo", "Tercer"][n - 1] + " trimestre";

// ---------------------------------------------------------------- ciclo

export const schoolYearRange = (sy: SchoolYear): DateRange => ({ start: sy.start, end: sy.end });
export const canSaveUsaerBap = (sy: SchoolYear) => Boolean(sy.end && /^\d{4}-\d{2}-\d{2}$/.test(sy.end));
export const periodOf = (date: ISODate, sy: SchoolYear): Period | null =>
  sy.periods.find((p) => inRange(date, p)) ?? null;
export const nonClassDay = (date: ISODate, sy: SchoolYear) => sy.nonClassDays.find((d) => d.date === date) ?? null;
export const isClassDay = (date: ISODate, sy: SchoolYear) =>
  Boolean(sy.start && sy.end) && inRange(date, schoolYearRange(sy)) && !isWeekend(date) && !nonClassDay(date, sy);
export const classDaysIn = (range: DateRange, sy: SchoolYear) => daysIn(range).filter((d) => isClassDay(d, sy));
export const clampRange = (range: DateRange, limit: DateRange): DateRange => ({
  start: range.start > limit.start ? range.start : limit.start,
  end: range.end < limit.end ? range.end : limit.end,
});
export const previousClassDay = (date: ISODate, sy: SchoolYear): ISODate | null => {
  if (!sy.start) return null;
  for (let d = addDays(date, -1); d >= sy.start; d = addDays(d, -1)) if (isClassDay(d, sy)) return d;
  return null;
};
export const nextClassDay = (date: ISODate, sy: SchoolYear, limit: ISODate): ISODate | null => {
  if (!sy.end) return null;
  for (let d = addDays(date, 1); d <= limit && d <= sy.end; d = addDays(d, 1)) if (isClassDay(d, sy)) return d;
  return null;
};
/** El día capturable más cercano a `date` sin pasarlo. */
export const captureDayAtOrBefore = (date: ISODate, sy: SchoolYear) =>
  isClassDay(date, sy) ? date : previousClassDay(date, sy);

export interface FlaggedNonClassRecord {
  date: ISODate;
  reason: NonClassReason | "outside";
  counts: { attendance: number; annexes: number; participation: number; behavior: number; grades: number };
  total: number;
}

/**
 * Detecta registros conservados que cayeron en un día sin clase o fuera de los límites del ciclo.
 * Mover fechas nunca borra registros: los conserva y los marca aquí (Spec 0016).
 */
export function recordsOnNonClassDays(data: GroupData): FlaggedNonClassRecord[] {
  const byDate = new Map<ISODate, FlaggedNonClassRecord["counts"]>();
  const bump = (date: ISODate, field: keyof FlaggedNonClassRecord["counts"]) => {
    if (isClassDay(date, data.schoolYear)) return;
    const entry = byDate.get(date) ?? { attendance: 0, annexes: 0, participation: 0, behavior: 0, grades: 0 };
    entry[field] += 1;
    byDate.set(date, entry);
  };
  for (const r of data.attendance) bump(r.date, "attendance");
  for (const a of data.annexes) bump(a.date, "annexes");
  for (const p of data.participation) if (p.count > 0) bump(p.date, "participation");
  for (const b of data.behavior) bump(b.date, "behavior");
  for (const g of data.grades) bump(g.date, "grades");
  return [...byDate.entries()]
    .map(([date, counts]) => {
      const off = nonClassDay(date, data.schoolYear);
      const total = counts.attendance + counts.annexes + counts.participation + counts.behavior + counts.grades;
      return { date, reason: off?.reason ?? ("outside" as const), counts, total };
    })
    .sort((a, b) => (a.date < b.date ? 1 : -1));
}

// ---------------------------------------------------------------- alumnos

export const enrolledOn = (student: Student, date: ISODate) =>
  student.joinedOn <= date && (!student.leftOn || date < student.leftOn);
export const enrolledDuring = (student: Student, range: DateRange) =>
  student.joinedOn <= range.end && (!student.leftOn || student.leftOn > range.start);
export const byList = (a: Student, b: Student) => a.listNumber - b.listNumber;
export function shortName(student: Student) {
  const [surnames, given = ""] = student.name.split(",").map((s) => s.trim());
  return `${given} ${surnames.charAt(0)}.`;
}

// ---------------------------------------------------------------- asistencia

const rowStatus = (r: Attendance): "absent" | "late" | "present" => {
  if (r.status) return r.status;
  return r.present === false ? "absent" : "present";
};

export type AbsenceIndex = Set<string>;
const key = (studentId: string, date: ISODate) => `${studentId}|${date}`;

export const attendanceStatusOf = (rows: Attendance[], studentId: string, date: ISODate): AttendanceStatus => {
  const row = rows.find((r) => r.studentId === studentId && r.date === date);
  return row ? rowStatus(row) : "present";
};

/** Estado de un alumno en un día, o «pending» si la lista no está cerrada y aún no tiene marca. */
export const attendanceMarkOf = (
  data: { attendance: Attendance[]; attendanceTaken: ISODate[] },
  studentId: string,
  date: ISODate,
): AttendanceMark => {
  const row = data.attendance.find((r) => r.studentId === studentId && r.date === date);
  if (row) return rowStatus(row);
  return data.attendanceTaken.includes(date) ? "present" : "pending";
};

export const absenceIndex = (rows: Attendance[]): AbsenceIndex =>
  new Set(rows.filter((r) => rowStatus(r) === "absent").map((r) => key(r.studentId, r.date)));

export const lateIndex = (rows: Attendance[]): Set<string> =>
  new Set(rows.filter((r) => rowStatus(r) === "late").map((r) => key(r.studentId, r.date)));

export const isAbsent = (index: AbsenceIndex, studentId: string, date: ISODate) => index.has(key(studentId, date));
export const isLate = (index: Set<string>, studentId: string, date: ISODate) => index.has(key(studentId, date));

export interface AttendanceTotal {
  studentId: string;
  days: number;
  present: number;
  absent: number;
  late: number;
  rate: number | null;
}

/**
 * Totales de lo que sí se registró: un día cuenta para un alumno si ese día se cerró la lista
 * o si él tiene marca. Un día sin lista no es una asistencia.
 */
export function attendanceTotals(
  students: Student[],
  data: { attendance: Attendance[]; attendanceTaken: ISODate[]; schoolYear: SchoolYear },
  range: DateRange,
) {
  const { attendance } = data;
  const days = classDaysIn(range, data.schoolYear);
  const taken = new Set(data.attendanceTaken);
  const marked = new Set(attendance.map((r) => key(r.studentId, r.date)));
  const absent = absenceIndex(attendance);
  const late = lateIndex(attendance);
  const rows: AttendanceTotal[] = students.map((s) => {
    const own = days.filter((d) => enrolledOn(s, d) && (taken.has(d) || marked.has(key(s.id, d))));
    const missed = own.filter((d) => isAbsent(absent, s.id, d)).length;
    const tardy = own.filter((d) => isLate(late, s.id, d)).length;
    return {
      studentId: s.id,
      days: own.length,
      present: own.length - missed,
      absent: missed,
      late: tardy,
      rate: own.length ? (own.length - missed) / own.length : null,
    };
  });
  const present = rows.reduce((n, r) => n + r.present, 0);
  const missed = rows.reduce((n, r) => n + r.absent, 0);
  const tardy = rows.reduce((n, r) => n + r.late, 0);
  return {
    classDays: days.length,
    rows,
    group: {
      present,
      absent: missed,
      late: tardy,
      rate: present + missed ? present / (present + missed) : null,
    },
  };
}

// ---------------------------------------------------------------- participación

export const participationOn = (rows: Participation[], studentId: string, date: ISODate) =>
  rows.find((r) => r.studentId === studentId && r.date === date)?.count ?? 0;
export function participationTotals(students: Student[], rows: Participation[], range: DateRange) {
  const per = new Map(students.map((s) => [s.id, 0]));
  for (const r of rows) if (inRange(r.date, range) && per.has(r.studentId)) per.set(r.studentId, per.get(r.studentId)! + r.count);
  const total = [...per.values()].reduce((a, b) => a + b, 0);
  return { per, total, average: students.length ? total / students.length : 0 };
}

// ---------------------------------------------------------------- anexos

export type AnnexStatus = "done" | "notDone" | "pending" | "absent";
export function annexStatus(annex: Annex, student: Student, marks: AnnexMark[], absent: AbsenceIndex): AnnexStatus | null {
  if (!enrolledOn(student, annex.date)) return null;
  if (isAbsent(absent, student.id, annex.date)) return "absent";
  const mark = marks.find((m) => m.annexId === annex.id && m.studentId === student.id);
  return mark ? (mark.done ? "done" : "notDone") : "pending";
}
export interface AnnexTally {
  done: number;
  notDone: number;
  pending: number;
  absent: number;
  rate: number | null;
}
const emptyTally = (): AnnexTally => ({ done: 0, notDone: 0, pending: 0, absent: 0, rate: null });
const finishTally = (t: AnnexTally) => ({ ...t, rate: t.done + t.notDone ? t.done / (t.done + t.notDone) : null });
export function annexDayTally(annex: Annex, students: Student[], marks: AnnexMark[], attendance: Attendance[]): AnnexTally {
  const absent = absenceIndex(attendance);
  const t = emptyTally();
  for (const s of students) {
    const status = annexStatus(annex, s, marks, absent);
    if (status) t[status]++;
  }
  return finishTally(t);
}
/** Cumplimiento por alumno en un rango; quien no asistió queda excluido, no cuenta como incumplido. */
export function annexCompliance(students: Student[], annexes: Annex[], marks: AnnexMark[], attendance: Attendance[], range: DateRange, sy: SchoolYear) {
  const absent = absenceIndex(attendance);
  const inside = annexes.filter((a) => inRange(a.date, range) && isClassDay(a.date, sy));
  const rows = students.map((s) => {
    const t = emptyTally();
    for (const a of inside) {
      const status = annexStatus(a, s, marks, absent);
      if (status) t[status]++;
    }
    return { studentId: s.id, ...finishTally(t) };
  });
  return { annexes: inside, rows };
}

// ---------------------------------------------------------------- conducta

export const behaviorIn = (notes: BehaviorNote[], range: DateRange) =>
  notes.filter((n) => inRange(n.date, range)).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

// ---------------------------------------------------------------- instrumentos

export const gradeOf = (grades: Grade[], instrumentId: string, studentId: string, contentId: string) =>
  grades.find((g) => g.instrumentId === instrumentId && g.studentId === studentId && g.contentId === contentId) ?? null;

/** Un instrumento se aplica en los meses en que tiene calificaciones. */
export const instrumentDates = (instrument: Instrument, grades: Grade[]) =>
  grades.filter((g) => g.instrumentId === instrument.id).map((g) => g.date).sort();
export const instrumentAppliedIn = (instrument: Instrument, grades: Grade[], range: DateRange) =>
  grades.some((g) => g.instrumentId === instrument.id && inRange(g.date, range));

export interface InstrumentTable {
  instrument: Instrument;
  max: Score;
  fields: { field: Field; contentIds: string[] }[];
  rows: { studentId: string; scores: Record<string, Score | null>; total: number; graded: number; byField: Partial<Record<Field, number | null>> }[];
  contentAverages: Record<string, number | null>;
  graded: number; // alumnos con todos los contenidos calificados
}
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
export function instrumentTable(instrument: Instrument, students: Student[], grades: Grade[]): InstrumentTable {
  const fields = FIELDS.map((f) => ({ field: f.id, contentIds: instrument.items.filter((i) => i.field === f.id).map((i) => i.contentId) }))
    .filter((f) => f.contentIds.length);
  const own = grades.filter((g) => g.instrumentId === instrument.id);
  const rows = students.map((s) => {
    const scores: Record<string, Score | null> = {};
    for (const item of instrument.items) scores[item.contentId] = own.find((g) => g.studentId === s.id && g.contentId === item.contentId)?.score ?? null;
    const values = Object.values(scores).filter((v): v is Score => v !== null);
    const byField: Partial<Record<Field, number | null>> = {};
    for (const f of fields) byField[f.field] = mean(f.contentIds.map((c) => scores[c]).filter((v): v is Score => v !== null));
    return { studentId: s.id, scores, total: values.reduce<number>((a, b) => a + b, 0), graded: values.length, byField };
  });
  const contentAverages: Record<string, number | null> = {};
  for (const item of instrument.items)
    contentAverages[item.contentId] = mean(rows.map((r) => r.scores[item.contentId]).filter((v): v is Score => v !== null));
  return {
    instrument,
    max: maxScore(instrument.kind),
    fields,
    rows,
    contentAverages,
    graded: rows.filter((r) => r.graded === instrument.items.length && r.graded > 0).length,
  };
}
/** Promedio por campo formativo en escala cualitativa 1–4 a partir de rúbricas/escalas calificadas en el rango (sin convertir a 5–10). */
export function fieldAverages(studentIds: string[], instruments: Instrument[], grades: Grade[], range: DateRange) {
  const scaled = new Map(instruments.filter((i) => i.kind === "rubric" || i.kind === "scale").map((i) => [i.id, i]));
  const out: Partial<Record<Field, number | null>> = {};
  for (const f of FIELDS) {
    const xs = grades
      .filter(
        (g) =>
          scaled.has(g.instrumentId) &&
          studentIds.includes(g.studentId) &&
          inRange(g.date, range) &&
          scaled.get(g.instrumentId)!.items.some((i) => i.contentId === g.contentId && i.field === f.id),
      )
      .map((g) => g.score);
    out[f.id] = mean(xs);
  }
  return out;
}

// ---------------------------------------------------------------- entrega del mes

export interface GroupData {
  schoolYear: SchoolYear;
  group: Group;
  students: Student[];
  attendance: Attendance[];
  attendanceTaken: ISODate[];
  participation: Participation[];
  behavior: BehaviorNote[];
  annexes: Annex[];
  annexMarks: AnnexMark[];
  contents: Content[];
  instruments: Instrument[];
  grades: Grade[];
  attachments: Attachment[];
}

export interface AnnexWeek {
  start: ISODate;
  days: { date: ISODate; annexes: Annex[] }[];
}
/** Parte los días de clase del rango en semanas lunes–viernes para que cada tabla quepa en una hoja. */
export function annexWeeks(annexes: Annex[], range: DateRange, sy: SchoolYear): AnnexWeek[] {
  const weeks: AnnexWeek[] = [];
  for (const date of classDaysIn(range, sy)) {
    const monday = addDays(date, 1 - weekday(date));
    let week = weeks.at(-1);
    if (!week || week.start !== monday) weeks.push((week = { start: monday, days: [] }));
    week.days.push({ date, annexes: annexes.filter((a) => a.date === date) });
  }
  return weeks.filter((w) => w.days.some((d) => d.annexes.length));
}

export function monthlyDelivery(data: GroupData, month: MonthKey) {
  const range = clampRange(monthRange(month), schoolYearRange(data.schoolYear));
  const students = data.students.filter((s) => enrolledDuring(s, range)).sort(byList);
  const attendance = attendanceTotals(students, data, range);
  const daysTaken = classDaysIn(range, data.schoolYear).filter((d) => data.attendanceTaken.includes(d)).length;
  const planning = data.attachments.filter((a) => a.month === month);
  const instruments = data.instruments
    .filter((i) => instrumentAppliedIn(i, data.grades, range))
    .map((i) => instrumentTable(i, students, data.grades.filter((g) => inRange(g.date, range))));
  const annexes = data.annexes.filter((a) => inRange(a.date, range) && isClassDay(a.date, data.schoolYear));
  const weeks = annexWeeks(annexes, range, data.schoolYear);
  const behavior = behaviorIn(data.behavior, range).slice().reverse();
  const pendingAnnexMarks = annexes.reduce((n, a) => n + annexDayTally(a, students, data.annexMarks, data.attendance).pending, 0);
  return {
    month,
    range,
    students,
    attendance,
    daysTaken,
    planning,
    instruments,
    annexes,
    weeks,
    behavior,
    status: {
      attendance: !daysTaken && !data.attendance.some((r) => inRange(r.date, range))
        ? ("empty" as const)
        : daysTaken < attendance.classDays
          ? ("partial" as const)
          : ("complete" as const),
      planning: planning.length ? ("complete" as const) : ("empty" as const),
      instruments: instruments.length
        ? instruments.every((t) => t.graded === students.length)
          ? ("complete" as const)
          : ("partial" as const)
        : ("empty" as const),
      annexes: annexes.length ? (pendingAnnexMarks ? ("partial" as const) : ("complete" as const)) : ("empty" as const),
      // Sin lista ni registros no se sabe si el mes pasó sin incidentes.
      behavior: behavior.length || daysTaken ? ("complete" as const) : ("empty" as const),
    },
    pendingAnnexMarks,
  };
}
/** Mes que se entrega ahora: el anterior al actual, o el actual si el ciclo apenas empieza. */
export function defaultDeliveryMonth(state: { schoolYear: SchoolYear; today: ISODate }): MonthKey {
  return monthsIn({ start: state.schoolYear.start, end: state.today }).at(-2) ?? monthOf(state.today);
}

export type MonthlyDelivery = ReturnType<typeof monthlyDelivery>;
