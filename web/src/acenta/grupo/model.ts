// Prototipo «Mi grupo»: tipos y derivaciones puras.
// Cada registro guarda solo su fecha; trimestre y mes se calculan aquí, nunca se guardan.

export type ISODate = string; // YYYY-MM-DD
export type MonthKey = string; // YYYY-MM

export type NonClassReason = "cte" | "holiday" | "vacation";
export interface NonClassDay { date: ISODate; reason: NonClassReason; label?: string }
export interface Period { n: 1 | 2 | 3; start: ISODate; end: ISODate }
export interface SchoolYear {
  id: string;
  label: string;
  start: ISODate;
  end: ISODate;
  status: "active" | "archived";
  periods: Period[];
  nonClassDays: NonClassDay[];
}
export interface Group { id: string; schoolYearId: string; school: string; grade: string; name: string }
/** `leftOn` es el día de la baja: desde esa fecha ya no forma parte de la captura diaria. */
export interface Student { id: string; groupId: string; listNumber: number; name: string; joinedOn: ISODate; leftOn?: ISODate }
/** Solo se guardan inasistencias: la ausencia de fila significa «Asistió». */
export interface Attendance { studentId: string; date: ISODate; present: boolean }
export interface Participation { studentId: string; date: ISODate; count: number }
export interface BehaviorNote { id: string; studentId: string; date: ISODate; note: string }
export interface Annex { id: string; groupId: string; date: ISODate; title: string; subject?: string; driveUrl?: string }
export interface AnnexMark { annexId: string; studentId: string; done: boolean; note?: string }

export type Field = "lenguajes" | "saberes" | "etica" | "humano";
export const FIELDS: { id: Field; label: string; short: string }[] = [
  { id: "lenguajes", label: "Lenguajes", short: "Lenguajes" },
  { id: "saberes", label: "Saberes y pensamiento científico", short: "Saberes y p. científico" },
  { id: "etica", label: "Ética, naturaleza y sociedades", short: "Ética, nat. y sociedades" },
  { id: "humano", label: "De lo humano y lo comunitario", short: "De lo humano y lo com." },
];
export const fieldLabel = (field: Field) => FIELDS.find((f) => f.id === field)!.label;

export interface Content { id: string; field: Field; title: string; short: string; grade?: string; custom?: boolean }
export type InstrumentKind = "rubric" | "checklist";
export interface Instrument { id: string; groupId: string; kind: InstrumentKind; title: string; items: { contentId: string; field: Field }[] }
export type Score = 0 | 1 | 2 | 3;
export interface Grade { instrumentId: string; studentId: string; contentId: string; score: Score; date: ISODate }
export interface Attachment { id: string; groupId: string; month: MonthKey; title: string; url: string }

export const LEVELS: Record<InstrumentKind, { score: Score; label: string; tone: "good" | "mid" | "low" }[]> = {
  rubric: [
    { score: 3, label: "Logrado", tone: "good" },
    { score: 2, label: "En proceso", tone: "mid" },
    { score: 1, label: "Requiere apoyo", tone: "low" },
  ],
  checklist: [
    { score: 1, label: "Sí", tone: "good" },
    { score: 0, label: "No", tone: "low" },
  ],
};
export const maxScore = (kind: InstrumentKind): Score => (kind === "rubric" ? 3 : 1);

export interface DateRange { start: ISODate; end: ISODate }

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
  for (let d = range.start; d <= range.end; d = addDays(d, 1)) out.push(d);
  return out;
}
export function monthsIn(range: DateRange): MonthKey[] {
  const out: MonthKey[] = [];
  let [y, m] = range.start.split("-").map(Number);
  const last = monthOf(range.end);
  for (;;) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    out.push(key);
    if (key >= last) return out;
    m++;
    if (m > 12) { m = 1; y++; }
  }
}

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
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
export const periodOf = (date: ISODate, sy: SchoolYear): Period | null =>
  sy.periods.find((p) => inRange(date, p)) ?? null;
export const nonClassDay = (date: ISODate, sy: SchoolYear) => sy.nonClassDays.find((d) => d.date === date) ?? null;
export const isClassDay = (date: ISODate, sy: SchoolYear) =>
  inRange(date, schoolYearRange(sy)) && !isWeekend(date) && !nonClassDay(date, sy);
export const classDaysIn = (range: DateRange, sy: SchoolYear) => daysIn(range).filter((d) => isClassDay(d, sy));
export const clampRange = (range: DateRange, limit: DateRange): DateRange => ({
  start: range.start > limit.start ? range.start : limit.start,
  end: range.end < limit.end ? range.end : limit.end,
});
export const previousClassDay = (date: ISODate, sy: SchoolYear): ISODate | null => {
  for (let d = addDays(date, -1); d >= sy.start; d = addDays(d, -1)) if (isClassDay(d, sy)) return d;
  return null;
};
export const nextClassDay = (date: ISODate, sy: SchoolYear, limit: ISODate): ISODate | null => {
  for (let d = addDays(date, 1); d <= limit && d <= sy.end; d = addDays(d, 1)) if (isClassDay(d, sy)) return d;
  return null;
};
/** El día capturable más cercano a `date` sin pasarlo. */
export const captureDayAtOrBefore = (date: ISODate, sy: SchoolYear) =>
  isClassDay(date, sy) ? date : previousClassDay(date, sy);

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

export type AbsenceIndex = Set<string>;
const key = (studentId: string, date: ISODate) => `${studentId}|${date}`;
export const absenceIndex = (rows: Attendance[]): AbsenceIndex =>
  new Set(rows.filter((r) => !r.present).map((r) => key(r.studentId, r.date)));
export const isAbsent = (index: AbsenceIndex, studentId: string, date: ISODate) => index.has(key(studentId, date));

export interface AttendanceTotal { studentId: string; days: number; present: number; absent: number; rate: number | null }
export function attendanceTotals(students: Student[], attendance: Attendance[], range: DateRange, sy: SchoolYear) {
  const days = classDaysIn(range, sy);
  const absent = absenceIndex(attendance);
  const rows: AttendanceTotal[] = students.map((s) => {
    const own = days.filter((d) => enrolledOn(s, d));
    const missed = own.filter((d) => isAbsent(absent, s.id, d)).length;
    return { studentId: s.id, days: own.length, present: own.length - missed, absent: missed, rate: own.length ? (own.length - missed) / own.length : null };
  });
  const present = rows.reduce((n, r) => n + r.present, 0);
  const missed = rows.reduce((n, r) => n + r.absent, 0);
  return { classDays: days.length, rows, group: { present, absent: missed, rate: present + missed ? present / (present + missed) : null } };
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
export interface AnnexTally { done: number; notDone: number; pending: number; absent: number; rate: number | null }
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
  return { instrument, max: maxScore(instrument.kind), fields, rows, contentAverages, graded: rows.filter((r) => r.graded === instrument.items.length && r.graded > 0).length };
}
export function levelCounts(instrument: Instrument, contentId: string, students: Student[], grades: Grade[]) {
  const counts = new Map<Score | null, number>();
  for (const s of students) {
    const score = gradeOf(grades, instrument.id, s.id, contentId)?.score ?? null;
    counts.set(score, (counts.get(score) ?? 0) + 1);
  }
  return counts;
}
/** Promedio por campo formativo en escala 0–3 a partir de rúbricas calificadas en el rango. */
export function fieldAverages(studentIds: string[], instruments: Instrument[], grades: Grade[], range: DateRange) {
  const rubric = new Map(instruments.filter((i) => i.kind === "rubric").map((i) => [i.id, i]));
  const out: Partial<Record<Field, number | null>> = {};
  for (const f of FIELDS) {
    const xs = grades.filter((g) => rubric.has(g.instrumentId) && studentIds.includes(g.studentId) && inRange(g.date, range) &&
      rubric.get(g.instrumentId)!.items.some((i) => i.contentId === g.contentId && i.field === f.id)).map((g) => g.score);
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
  participation: Participation[];
  behavior: BehaviorNote[];
  annexes: Annex[];
  annexMarks: AnnexMark[];
  contents: Content[];
  instruments: Instrument[];
  grades: Grade[];
  attachments: Attachment[];
}

export interface AnnexWeek { start: ISODate; days: { date: ISODate; annexes: Annex[] }[] }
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
  const attendance = attendanceTotals(students, data.attendance, range, data.schoolYear);
  const planning = data.attachments.filter((a) => a.month === month);
  const instruments = data.instruments.filter((i) => instrumentAppliedIn(i, data.grades, range))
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
    planning,
    instruments,
    annexes,
    weeks,
    behavior,
    status: {
      attendance: attendance.classDays > 0 ? "complete" as const : "empty" as const,
      planning: planning.length ? "complete" as const : "empty" as const,
      instruments: instruments.length ? (instruments.every((t) => t.graded === students.length) ? "complete" as const : "partial" as const) : "empty" as const,
      annexes: annexes.length ? (pendingAnnexMarks ? "partial" as const : "complete" as const) : "empty" as const,
      behavior: "complete" as const,
    },
    pendingAnnexMarks,
  };
}
export type MonthlyDelivery = ReturnType<typeof monthlyDelivery>;
