// Datos sintéticos del prototipo «Mi grupo». Nombres ficticios; historial generado con semilla fija.
import {
  classDaysIn, monthRange, type Annex, type AnnexMark, type Attendance, type BehaviorNote, type Content,
  type Grade, type ISODate, type Instrument, type Participation, type SchoolYear, type Score, type Student,
} from "../src/acenta/grupo/model";
import type { GroupState } from "../src/acenta/grupo/store";

export const TODAY: ISODate = "2026-12-03";

const NAMES = [
  "Acosta Ruiz, Mateo", "Beltrán Soto, Valeria", "Cano Díaz, Ana Sofía", "Domínguez Paz, Leonardo",
  "Estrada Luna, Regina", "Flores Mena, Santiago", "García Ortiz, Ximena", "Hernández Vega, Diego",
  "Ibarra Cruz, Camila", "Juárez Lima, Emiliano", "Kuri Salas, Fernanda", "López Rivas, Iker",
  "Medina Toro, Paula", "Núñez Gil, Sebastián", "Ochoa Peña, Renata", "Paredes Ríos, Tomás",
  "Quiroz Mar, Julieta", "Ramos Gil, Andrés", "Salazar Peña, Sofía", "Torres Luna, Matías",
  "Uribe Sol, Elena", "Valdez Cruz, Gael", "Vargas Mora, Daniela", "Ximénez Ruiz, Pablo",
  "Yáñez Lara, Lucía", "Zamora Díaz, Bruno", "Aguilar Rey, Mía", "Bravo León, Hugo",
  "Castro Vela, Valentina", "Durán Ortiz, Joaquín",
];

function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const schoolYear: SchoolYear = {
  id: "ciclo-2026-2027",
  label: "2026–2027",
  start: "2026-08-31",
  end: "2027-07-16",
  status: "active",
  periods: [
    { n: 1, start: "2026-08-31", end: "2026-11-27" },
    { n: 2, start: "2026-11-30", end: "2027-03-12" },
    { n: 3, start: "2027-03-15", end: "2027-07-16" },
  ],
  nonClassDays: [
    { date: "2026-09-16", reason: "holiday", label: "Independencia" },
    { date: "2026-09-25", reason: "cte" },
    { date: "2026-10-30", reason: "cte" },
    { date: "2026-11-02", reason: "holiday", label: "Día de Muertos" },
    { date: "2026-11-16", reason: "holiday", label: "Revolución" },
    { date: "2026-11-27", reason: "cte" },
    { date: "2026-12-18", reason: "cte" },
    ...["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-28", "2026-12-29",
      "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-04", "2027-01-05", "2027-01-06"]
      .map((date) => ({ date, reason: "vacation" as const })),
    { date: "2027-01-29", reason: "cte" },
    { date: "2027-02-01", reason: "holiday", label: "Constitución" },
    { date: "2027-02-26", reason: "cte" },
    { date: "2027-03-15", reason: "holiday", label: "Natalicio de Juárez" },
  ],
};

export const contents: Content[] = [
  { id: "c-narracion", field: "lenguajes", title: "Narración de sucesos del pasado y del presente", short: "Narración", grade: "4" },
  { id: "c-exposicion", field: "lenguajes", title: "Exposición sobre temas diversos", short: "Exposición", grade: "4" },
  { id: "c-lectura", field: "lenguajes", title: "Lectura de textos narrativos", short: "Lectura", grade: "4" },
  { id: "c-escritura", field: "lenguajes", title: "Escritura de textos expositivos", short: "Escritura", grade: "4" },
  { id: "c-plantas", field: "saberes", title: "Estructura y funcionamiento de las plantas", short: "Plantas", grade: "4" },
  { id: "c-suma", field: "saberes", title: "Suma y resta de números naturales", short: "Suma y resta", grade: "4" },
  { id: "c-multiplicacion", field: "saberes", title: "Multiplicación con números naturales", short: "Multiplicación", grade: "4" },
  { id: "c-medicion", field: "saberes", title: "Medición de longitudes", short: "Medición", grade: "4" },
  { id: "c-agua", field: "saberes", title: "Ciclo del agua", short: "Ciclo del agua", grade: "4" },
  { id: "c-mapas", field: "etica", title: "Representación de la comunidad en mapas", short: "Mapas", grade: "4" },
  { id: "c-diversidad", field: "etica", title: "Diversidad cultural de México", short: "Diversidad", grade: "4" },
  { id: "c-convivencia", field: "humano", title: "Convivencia y acuerdos en el aula", short: "Convivencia", grade: "4" },
  { id: "c-salud", field: "humano", title: "Cuidado de la salud", short: "Salud", grade: "4" },
  { id: "c-arte", field: "humano", title: "Expresión artística", short: "Expresión", grade: "4" },
];

const ANNEX_POOL: { title: string; subject: string }[] = [
  { title: "Fracciones simples", subject: "Matemáticas" },
  { title: "Lectura: El huerto", subject: "Español" },
  { title: "Mapa de mi colonia", subject: "Geografía" },
  { title: "Sumas con llevar", subject: "Matemáticas" },
  { title: "Partes de la planta", subject: "Ciencias" },
  { title: "Dictado de palabras", subject: "Español" },
  { title: "Problemas de reparto", subject: "Matemáticas" },
  { title: "Mi familia y mi comunidad", subject: "Formación cívica" },
  { title: "Tablas de multiplicar", subject: "Matemáticas" },
  { title: "El ciclo del agua", subject: "Ciencias" },
];

const BEHAVIOR: Omit<BehaviorNote, "id">[] = [
  { studentId: "s08", date: "2026-12-03", note: "Interrumpió dos veces la exposición del equipo 3." },
  { studentId: "s04", date: "2026-12-01", note: "No trajo material por tercera vez; se envió nota a casa." },
  { studentId: "s08", date: "2026-11-30", note: "Discusión en el recreo; se habló con ambos alumnos." },
  { studentId: "s09", date: "2026-11-30", note: "No respetó el turno en la fila de salida." },
  { studentId: "s08", date: "2026-11-24", note: "Usó el celular durante la clase." },
  { studentId: "s04", date: "2026-11-19", note: "Se levantó constantemente durante el dictado." },
  { studentId: "s03", date: "2026-11-10", note: "Llegó tarde tres días seguidos." },
  { studentId: "s22", date: "2026-11-05", note: "Rayó el libro de un compañero." },
  { studentId: "s14", date: "2026-10-21", note: "No entregó la tarea de la semana." },
  { studentId: "s08", date: "2026-10-08", note: "Empujó a un compañero en la fila." },
  { studentId: "s26", date: "2026-09-17", note: "Platicó durante toda la explicación." },
];

const sid = (n: number) => `s${String(n).padStart(2, "0")}`;
// Tasa de inasistencia y de cumplimiento por alumno (algunos con seguimiento, como en los mockups).
const absenceRate = (n: number) => ({ 8: 0.17, 3: 0.08, 9: 0.07, 5: 0.09 } as Record<number, number>)[n] ?? 0.03;
const doneRate = (n: number) => ({ 8: 0.72, 4: 0.78, 9: 0.86, 14: 0.9, 22: 0.88, 26: 0.88 } as Record<number, number>)[n] ?? 0.95;

export function buildGroupState(): GroupState {
  const random = mulberry32(20261203);
  const students: Student[] = NAMES.map((name, i) => ({
    id: sid(i + 1), groupId: "grupo-4a", listNumber: i + 1, name, joinedOn: "2026-08-31",
  }));
  const history = classDaysIn({ start: schoolYear.start, end: TODAY }, schoolYear);
  const attendance: Attendance[] = [];
  const participation: Participation[] = [];
  const annexes: Annex[] = [];
  const annexMarks: AnnexMark[] = [];
  let annexCount = 0;
  for (const date of history) {
    const today = date === TODAY;
    for (const s of students) {
      const absent = today ? [3, 7, 9].includes(s.listNumber) : random() < absenceRate(s.listNumber);
      if (absent) attendance.push({ studentId: s.id, date, present: false });
      else {
        const count = Math.floor(random() * (today ? 4 : 3));
        if (count) participation.push({ studentId: s.id, date, count });
      }
    }
    const pool = today ? [ANNEX_POOL[4], ANNEX_POOL[3]] : random() < 0.4 ? [ANNEX_POOL[annexCount % 10], ANNEX_POOL[(annexCount + 3) % 10]] : [ANNEX_POOL[annexCount % 10]];
    for (const [i, a] of pool.entries()) {
      const id = `a${String(++annexCount).padStart(3, "0")}`;
      annexes.push({ id, groupId: "grupo-4a", date, title: a.title, subject: a.subject, ...(i === 0 ? { driveUrl: `https://drive.google.com/file/d/ejemplo-${id}` } : {}) });
      if (today && i === 1) continue; // «Sumas con llevar» de hoy queda sin registrar.
      for (const s of students) {
        if (attendance.some((r) => r.studentId === s.id && r.date === date)) continue;
        const done = today ? ![4, 8, 14, 22, 26].includes(s.listNumber) : random() < doneRate(s.listNumber);
        annexMarks.push({ annexId: id, studentId: s.id, done });
      }
    }
  }
  const behavior: BehaviorNote[] = BEHAVIOR.map((b, i) => ({ id: `b${i + 1}`, ...b }));

  const instruments: Instrument[] = [
    { id: "i-nov-rubrica", groupId: "grupo-4a", kind: "rubric", title: "Rúbrica de noviembre",
      items: ["c-lectura", "c-multiplicacion", "c-agua", "c-diversidad", "c-salud"].map((id) => ({ contentId: id, field: contents.find((c) => c.id === id)!.field })) },
    { id: "i-nov-cotejo", groupId: "grupo-4a", kind: "checklist", title: "Lista de cotejo: proyecto del huerto",
      items: ["c-escritura", "c-medicion", "c-convivencia"].map((id) => ({ contentId: id, field: contents.find((c) => c.id === id)!.field })) },
    { id: "i-dic-rubrica", groupId: "grupo-4a", kind: "rubric", title: "Rúbrica de diciembre",
      items: ["c-narracion", "c-exposicion", "c-plantas", "c-suma", "c-mapas", "c-convivencia"].map((id) => ({ contentId: id, field: contents.find((c) => c.id === id)!.field })) },
  ];
  const grades: Grade[] = [];
  const rubricScore = (n: number): Score => {
    const weak = [8, 9, 22].includes(n) ? 0.3 : 0;
    const r = random() + weak * -1;
    return r < 0.12 ? 1 : r < 0.4 ? 2 : 3;
  };
  for (const s of students) {
    for (const item of instruments[0].items) grades.push({ instrumentId: "i-nov-rubrica", studentId: s.id, contentId: item.contentId, score: rubricScore(s.listNumber), date: "2026-11-20" });
    for (const item of instruments[1].items) grades.push({ instrumentId: "i-nov-cotejo", studentId: s.id, contentId: item.contentId, score: random() < 0.82 ? 1 : 0, date: "2026-11-25" });
    // Diciembre: dos contenidos completos y «Plantas» a medias.
    for (const contentId of ["c-narracion", "c-exposicion"]) grades.push({ instrumentId: "i-dic-rubrica", studentId: s.id, contentId, score: rubricScore(s.listNumber), date: "2026-12-02" });
    if (![17, 24, 28].includes(s.listNumber)) grades.push({ instrumentId: "i-dic-rubrica", studentId: s.id, contentId: "c-plantas", score: rubricScore(s.listNumber), date: TODAY });
  }

  return {
    today: TODAY,
    schoolYear: structuredClone(schoolYear),
    group: { id: "grupo-4a", schoolYearId: schoolYear.id, school: "Primaria Ejemplo", grade: "4.º", name: "4.º A" },
    students,
    attendance,
    participation,
    behavior,
    annexes,
    annexMarks,
    contents: structuredClone(contents),
    instruments,
    grades,
    attachments: [
      { id: "p1", groupId: "grupo-4a", month: "2026-11", title: "Proyecto: El huerto escolar", url: "https://drive.google.com/file/d/ejemplo-proyecto-huerto" },
      { id: "p2", groupId: "grupo-4a", month: "2026-11", title: "Secuencia: Fracciones", url: "https://drive.google.com/file/d/ejemplo-secuencia-fracciones" },
      { id: "p3", groupId: "grupo-4a", month: "2026-11", title: "Secuencia: Mi comunidad", url: "https://drive.google.com/file/d/ejemplo-secuencia-comunidad" },
    ],
    savedComments: {},
    drafts: {
      student: {
        s03: "Ana Sofía participa con frecuencia y muestra buen dominio de los contenidos de Saberes y pensamiento científico, especialmente en la estructura de las plantas. En Lenguajes narra con orden, aunque le ayudaría exponer con más volumen y seguridad. Se recomienda reforzar en casa la ubicación de lugares en mapas y la puntualidad en la entrega de hojas de trabajo.",
        s08: "Diego muestra interés en las actividades prácticas y aporta ideas en equipo. Necesita mejorar su asistencia y la entrega de hojas de trabajo, que influyen en su avance. Se sugiere acordar en casa una rutina de tareas y reforzar el respeto de turnos durante las exposiciones.",
      },
      studentFallback: "{nombre} cumple con la mayoría de sus actividades y mantiene una asistencia constante. Muestra avances en los cuatro campos formativos; conviene seguir practicando la lectura en voz alta y la resolución de problemas en casa.",
      group: "El grupo mantiene buena asistencia y alto cumplimiento de hojas de trabajo. El campo con mejor desempeño es De lo humano y lo comunitario; Ética, naturaleza y sociedades requiere refuerzo, en particular la representación de la comunidad en mapas. La participación se concentra en algunos alumnos; conviene rotar turnos. Tres alumnos requieren seguimiento por inasistencias, entregas o desempeño.",
    },
  };
}

export const decemberRange = monthRange("2026-12");
