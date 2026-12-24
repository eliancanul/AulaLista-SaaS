import { enrolledOn } from "../src/acenta/grupo";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PlanningPrintDocument } from "../src/acenta/PlanningPrintDocument";
import { DeliveryDocument } from "../src/acenta/grupo/DeliveryDocument";
import {
  monthlyDelivery,
  type GroupState,
  type Student,
} from "../src/acenta/grupo";
import { MemoryGroupRepository, buildGroupState } from "../src/acenta/grupo/demo";
import {
  DEFAULT_PRINTER_PREFS,
  LunaCard,
  REZAGO_GAP_LABELS,
  computeFichaSnapshot,
  computeRezagoSnapshot,
  createInitialFichaPayload,
  createInitialRezagoPayload,
  fichaToPlainText,
  fichaToPrintHtml,
  rezagoToPlainText,
  rezagoToPrintHtml,
  runLunaCommand,
  type FichaCardPayload,
  type RezagoCardPayload,
} from "../src/acenta/luna";
import { guidedPlanning } from "./guided-fixtures";

const BRAND_RE = /acenta|aulalista/i;

/**
 * Construye un grupo sintético determinista con exactamente 5 alumnos activos + 1 alumno dado de baja
 * para verificar cada conteo de la Ficha (#160) y del Informe de rezago (#161) de forma exacta.
 */
function deterministicGroupState(): GroupState {
  const students: Student[] = [
    {
      id: "st-1",
      groupId: "g-det",
      listNumber: 1,
      name: "Alvarado Cruz, Sofía",
      joinedOn: "2026-09-01",
      sex: "F",
      repeater: false,
      usaerBap: "USAER · seguimiento semanal",
      ownName: "si",
      writingLevel: { m1: "alfabetico", m2: "alfabetico" },
      sisat: { lectura: "esperado" },
      notebooks: "al_dia",
    },
    {
      id: "st-2",
      groupId: "g-det",
      listNumber: 2,
      name: "Benítez Lara, Diego",
      joinedOn: "2026-09-01",
      sex: "M",
      repeater: true,
      usaerBap: "BAP · acompañamiento visual",
      ownName: "si",
      writingLevel: { m1: "alfabetico", m2: "alfabetico" },
      sisat: { lectura: "esperado" },
      notebooks: "al_dia",
    },
    {
      id: "st-3",
      groupId: "g-det",
      listNumber: 3,
      name: "Castro Mejía, Camila",
      joinedOn: "2026-09-01",
      sex: "F",
      repeater: false,
      usaerBap: "BAP · apoyo en lectura",
      ownName: "en_proceso",
      writingLevel: { m1: "silabico_alfabetico", m2: "alfabetico" },
      sisat: { lectura: "en_desarrollo" },
      notebooks: "incompletas",
    },
    {
      id: "st-4",
      groupId: "g-det",
      listNumber: 4,
      name: "Delgado Ruiz, Mateo",
      joinedOn: "2026-09-01",
      sex: "M",
      repeater: true,
      ownName: "en_proceso",
      writingLevel: { m1: "silabico", m2: "silabico_alfabetico" },
      sisat: { lectura: "requiere_apoyo" },
      notebooks: "incompletas",
    },
    {
      id: "st-5",
      groupId: "g-det",
      listNumber: 5,
      name: "Estrada Peña, Lucía",
      joinedOn: "2026-09-01",
      sex: "F",
      repeater: false,
      ownName: "no",
      writingLevel: { m1: "presilabico", m2: "silabico" },
      sisat: { lectura: "requiere_apoyo" },
      notebooks: "sin_trabajo",
    },
    // Alumno dado de baja antes del corte: NO debe entrar en ningún conteo.
    {
      id: "st-baja",
      groupId: "g-det",
      listNumber: 6,
      name: "Fuentes Soto, Elena (Baja)",
      joinedOn: "2026-09-01",
      leftOn: "2026-09-10",
      sex: "F",
      repeater: true,
      usaerBap: "USAER · baja del grupo",
      ownName: "no",
      writingLevel: { m1: "presilabico", m2: "presilabico" },
      sisat: { lectura: "requiere_apoyo" },
      notebooks: "sin_trabajo",
    },
  ];

  // Exactamente 10 días hábiles de clase: 2026-09-07..11 y 2026-09-14..18
  const classDays = [
    "2026-09-07",
    "2026-09-08",
    "2026-09-09",
    "2026-09-10",
    "2026-09-11",
    "2026-09-14",
    "2026-09-15",
    "2026-09-16",
    "2026-09-17",
    "2026-09-18",
  ];

  return {
    today: "2026-09-18",
    schoolYear: {
      id: "sy-det",
      label: "2026–2027",
      start: "2026-09-07",
      end: "2027-07-15",
      status: "active",
      periods: [
        { n: 1, start: "2026-09-07", end: "2026-11-30" },
        { n: 2, start: "2026-12-01", end: "2027-03-31" },
        { n: 3, start: "2027-04-01", end: "2027-07-15" },
      ],
      nonClassDays: [],
    },
    group: {
      id: "g-det",
      schoolYearId: "sy-det",
      school: "Escuela Primaria Benito Juárez",
      grade: "4.º",
      name: "A",
    },
    students,
    attendance: [
      // st-1: 0 faltas -> 100 % (>80%)
      // st-2: 1 falta  -> 90 %  (>80%)
      { studentId: "st-2", date: classDays[0], status: "absent", present: false },
      // st-3: 2 faltas -> 80 %  (60-80%)
      { studentId: "st-3", date: classDays[0], status: "absent", present: false },
      { studentId: "st-3", date: classDays[1], status: "absent", present: false },
      // st-4: 4 faltas -> 60 %  (60-80%)
      { studentId: "st-4", date: classDays[0], status: "absent", present: false },
      { studentId: "st-4", date: classDays[1], status: "absent", present: false },
      { studentId: "st-4", date: classDays[2], status: "absent", present: false },
      { studentId: "st-4", date: classDays[3], status: "absent", present: false },
      // st-5: 5 faltas -> 50 %  (<60%)
      { studentId: "st-5", date: classDays[0], status: "absent", present: false },
      { studentId: "st-5", date: classDays[1], status: "absent", present: false },
      { studentId: "st-5", date: classDays[2], status: "absent", present: false },
      { studentId: "st-5", date: classDays[3], status: "absent", present: false },
      { studentId: "st-5", date: classDays[4], status: "absent", present: false },
      // st-baja: faltas de alumno dado de baja (no deben contar)
      { studentId: "st-baja", date: classDays[0], status: "absent", present: false },
      { studentId: "st-baja", date: classDays[1], status: "absent", present: false },
    ],
    participation: [
      { studentId: "st-1", date: "2026-09-14", count: 2 },
      { studentId: "st-baja", date: "2026-09-08", count: 1 },
    ],
    behavior: [
      // 3 notas para st-1, 1 nota para st-4, 2 notas para st-baja -> exactamente 2 alumnos activos distintos
      { id: "b-1", studentId: "st-1", date: "2026-09-08", note: "Interrumpió lectura." },
      { id: "b-2", studentId: "st-1", date: "2026-09-10", note: "Salió del salón sin aviso." },
      { id: "b-3", studentId: "st-1", date: "2026-09-14", note: "Discusión en equipo." },
      { id: "b-4", studentId: "st-4", date: "2026-09-15", note: "Le costó esperar turno." },
      { id: "b-5", studentId: "st-baja", date: "2026-09-08", note: "Nota de alumno dado de baja." },
      { id: "b-6", studentId: "st-baja", date: "2026-09-09", note: "Segunda nota de baja." },
    ],
    annexes: [
      { id: "anx-esp", groupId: "g-det", date: "2026-09-08", title: "Anexo 1 · Lectura", subject: "Español" },
      { id: "anx-mat-old", groupId: "g-det", date: "2026-09-09", title: "Anexo 2 · Sumas", subject: "Matemáticas" },
      { id: "anx-mat-new", groupId: "g-det", date: "2026-09-16", title: "Anexo 3 · Fracciones", subject: "Matemáticas" },
      { id: "anx-cie", groupId: "g-det", date: "2026-09-18", title: "Anexo 4 · Ciclo del agua", subject: "Ciencias" },
    ],
    annexMarks: [
      { annexId: "anx-mat-new", studentId: "st-4", done: false },
      { annexId: "anx-mat-new", studentId: "st-5", done: false },
      { annexId: "anx-mat-new", studentId: "st-baja", done: false },
    ],
    contents: [],
    instruments: [],
    grades: [],
    attachments: [],
    attendanceTaken: [...classDays],
    savedComments: {},
    drafts: { student: {}, studentFallback: "", group: "" },
  };
}

describe("Bloque 4 · Ficha de grupo (#160), Informe de rezago (#161) y Documentos sin marca (#162)", () => {
  it("#162: PlanningPrintDocument y DeliveryDocument no contienen marca Acenta ni AulaLista", () => {
    const planningHtml = renderToStaticMarkup(
      createElement(PlanningPrintDocument, { document: guidedPlanning() }),
    );
    expect(planningHtml.length).toBeGreaterThan(100);
    expect(planningHtml).not.toMatch(BRAND_RE);

    const state = buildGroupState();
    const delivery = monthlyDelivery(state, "2026-12");
    const deliveryHtml = renderToStaticMarkup(
      createElement(DeliveryDocument, {
        input: {
          delivery,
          group: state.group,
          contents: state.contents,
          annexMarks: state.annexMarks,
          attendance: state.attendance,
        },
      }),
    );
    expect(deliveryHtml.length).toBeGreaterThan(100);
    expect(deliveryHtml).not.toMatch(BRAND_RE);
    expect(deliveryHtml).not.toMatch(/USAER|BAP/i);
  });

  it("#160 conteo · sexo: cuenta exactamente niñas y niños activos sin incluir bajas", () => {
    const state = deterministicGroupState();
    const snap = computeFichaSnapshot(state, createInitialFichaPayload(state, "m1"));
    expect(snap.activeCount).toBe(5);
    expect(snap.girlsCount).toBe(3);
    expect(snap.boysCount).toBe(2);
  });

  it("la ficha no cuenta como inasistente a quien no tiene registro", () => {
    const base = deterministicGroupState();
    const today = base.today;
    const active = base.students.filter((s) => enrolledOn(s, today));
    const strengths = (attendance: typeof base.attendance, attendanceTaken: string[]) =>
      createInitialFichaPayload({ ...base, attendance, attendanceTaken }, "m1").strengths;
    const day = base.attendanceTaken[0]!;
    const missed = [{ studentId: active[0]!.id, date: day, status: "absent" as const, present: false }];

    expect(strengths(missed, [])).toContain("0 de 1 alumnos con asistencia registrada");
    expect(strengths(missed, [day])).toContain(`${active.length - 1} de ${active.length} alumnos mantienen`);
    const none = strengths([], []);
    expect(none).toContain("Aún no hay asistencia registrada");
    expect(none).toContain("alumnos consolidaron el nivel alfabético");

    const state = { ...base, attendance: missed, attendanceTaken: [] };
    const risk = computeFichaSnapshot(state, createInitialFichaPayload(state, "m1")).riskStudents;
    expect(risk.find((r) => r.studentId === active[0]!.id)?.reasons).toContain("Asistencia 0 % (0 de 1 día con registro)");
  });

  it("#160 conteo · repetidores: cuenta exactamente repetidores activos sin incluir bajas", () => {
    const state = deterministicGroupState();
    const snap = computeFichaSnapshot(state, createInitialFichaPayload(state, "m1"));
    expect(snap.repeatersCount).toBe(2);
  });

  it("#160 conteo · USAER/BAP: cuenta exactos sin bajas y respeta privacidad opt-in", () => {
    const state = deterministicGroupState();
    const payload = createInitialFichaPayload(state, "m1");
    const snap = computeFichaSnapshot(state, payload);
    expect(snap.usaerCount).toBe(1);
    expect(snap.bapCount).toBe(2);

    const plainDefault = fichaToPlainText(state, payload);
    const htmlDefault = fichaToPrintHtml(state, payload);
    expect(plainDefault).not.toMatch(/USAER|BAP/i);
    expect(htmlDefault).not.toMatch(/USAER|BAP/i);
    expect(plainDefault).not.toMatch(BRAND_RE);
    expect(htmlDefault).not.toMatch(BRAND_RE);

    const optIn: FichaCardPayload = { ...payload, includeUsaerbap: true };
    const plainOptIn = fichaToPlainText(state, optIn);
    const htmlOptIn = fichaToPrintHtml(state, optIn);
    expect(plainOptIn).toContain("1 USAER, 2 BAP");
    expect(htmlOptIn).toContain("1 con USAER · 2 con BAP");
    expect(plainOptIn).not.toMatch(BRAND_RE);
    expect(htmlOptIn).not.toMatch(BRAND_RE);
  });

  it("#160 conteo · SISAT lectura: cuenta exactamente esperado, en desarrollo y requiere apoyo sin bajas", () => {
    const state = deterministicGroupState();
    const snap = computeFichaSnapshot(state, createInitialFichaPayload(state, "m1"));
    expect(snap.sisatLectura).toEqual({
      esperado: 2,
      enDesarrollo: 1,
      requiereApoyo: 2,
    });
  });

  it("#160 conteo · asistencia: clasifica exactamente >80 %, 60–80 % y <60 % sin bajas", () => {
    const state = deterministicGroupState();
    const snap = computeFichaSnapshot(state, createInitialFichaPayload(state, "m1"));
    expect(snap.attendanceRanges).toEqual({
      above80: 2,
      between60And80: 2,
      below60: 1,
    });
  });

  it("#160 y #161 conteo · conducta: cuenta alumnos activos distintos (no registros) y excluye bajas", () => {
    const state = deterministicGroupState();
    const fichaSnap = computeFichaSnapshot(state, createInitialFichaPayload(state, "m1"));
    // st-1 tiene 3 notas, st-4 tiene 1 nota, st-baja tiene 2 notas -> 2 alumnos activos distintos
    expect(fichaSnap.behaviorCount).toBe(2);
    const convivenciaTile = fichaSnap.tiles.find((t) => t.id === "convivencia");
    expect(convivenciaTile?.summary).toBe("2 alumnos con registro");

    const rezagoSnap = computeRezagoSnapshot(state, createInitialRezagoPayload(state, "septiembre"));
    expect(rezagoSnap.behaviorStudentCount).toBe(2);
    expect(rezagoSnap.socioemocionalAuto).toContain("2 alumnos");
    expect(rezagoSnap.socioemocionalAuto).not.toContain("Fuentes Soto");
  });

  it("#160 conteo · escritura: cuenta cada nivel del momento pedido y nunca toma m1 si falta m3", () => {
    const state = deterministicGroupState();

    // Momento 1: conteos exactos de m1 (baja excluida)
    const snapM1 = computeFichaSnapshot(state, createInitialFichaPayload(state, "m1"));
    expect(snapM1.writingCounts).toEqual({
      alfabetico: 2,
      silabicoAlfabetico: 1,
      silabico: 1,
      presilabico: 1,
    });
    expect(snapM1.writingCaptured).toBe(5);
    expect(snapM1.writingMissing).toBe(false);

    // Momento 2: usa los niveles propios de m2, distintos a m1
    const snapM2 = computeFichaSnapshot(state, createInitialFichaPayload(state, "m2"));
    expect(snapM2.writingCounts).toEqual({
      alfabetico: 3,
      silabicoAlfabetico: 1,
      silabico: 1,
      presilabico: 0,
    });
    expect(snapM2.writingCaptured).toBe(5);
    expect(snapM2.writingMissing).toBe(false);

    // Momento 3: ningún alumno tiene m3 -> NO debe caer a m1, marca faltante y lo pide en la tarjeta
    const payloadM3 = createInitialFichaPayload(state, "m3");
    const snapM3 = computeFichaSnapshot(state, payloadM3);
    expect(snapM3.writingCounts).toEqual({
      alfabetico: 0,
      silabicoAlfabetico: 0,
      silabico: 0,
      presilabico: 0,
    });
    expect(snapM3.writingCaptured).toBe(0);
    expect(snapM3.writingMissing).toBe(true);
    const writingTileM3 = snapM3.tiles.find((t) => t.id === "escritura");
    expect(writingTileM3?.status).toBe("wait");
    expect(writingTileM3?.summary).toContain("Falta capturar");
    // Ningún alumno en riesgo recibe motivo de escritura copiado desde m1
    for (const r of snapM3.riskStudents) {
      expect(r.reasons.join(" ")).not.toMatch(/Escritura:/);
    }
    // El borrador inicial de fortalezas en m3 tampoco afirma conteos de octubre
    expect(payloadM3.strengths).not.toMatch(/alfabético/);
    // Al copiar o imprimir en m3, el hueco de escritura se conserva
    expect(fichaToPlainText(state, payloadM3)).toContain("[Por completar: sin captura para este momento]");
    expect(fichaToPrintHtml(state, payloadM3)).toContain("[Por completar: sin captura para este momento]");
  });

  it("#160: trimestre sale de periodOf (#158) según fechas del momento, calificaciones 5–10 son manuales y huecos se conservan", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    const state = repo.snapshot();

    const m1Res = runLunaCommand("Arma la ficha de grupo", repo, DEFAULT_PRINTER_PREFS);
    const m2Res = runLunaCommand("Ficha de grupo de abril", repo, DEFAULT_PRINTER_PREFS);
    const m3Res = runLunaCommand("Arma la ficha de grupo de junio", repo, DEFAULT_PRINTER_PREFS);

    const p1 = m1Res.turn.payload as FichaCardPayload;
    const p2 = m2Res.turn.payload as FichaCardPayload;
    const p3 = m3Res.turn.payload as FichaCardPayload;

    expect(p1.moment).toBe("m1");
    expect(p2.moment).toBe("m2");
    expect(p3.moment).toBe("m3");

    // Calificaciones 5–10 nunca se auto-convierten desde niveles 1–4
    for (const row of Object.values(p1.gradesByField)) {
      expect(row).toEqual({ r56: "", r78: "", r910: "" });
    }

    const s1 = computeFichaSnapshot(state, p1);
    const s2 = computeFichaSnapshot(state, p2);
    const s3 = computeFichaSnapshot(state, p3);
    expect(s1.totalSections).toBe(18);
    // Con defaultSchoolYear (P1 ago–nov, P2 nov–mar, P3 mar–jul), abril–mayo cae en 3.er trimestre (#168).
    expect(s1.trimesterLabel).toBe("1.er trimestre");
    expect(s2.trimesterLabel).toBe("3.er trimestre");
    expect(s3.trimesterLabel).toBe("3.er trimestre");

    // Si el ciclo configura el 2.º trimestre abarcando abril–mayo, periodOf resuelve «2.º trimestre».
    const customPeriodsState: GroupState = {
      ...state,
      schoolYear: {
        ...state.schoolYear,
        periods: [
          { n: 1, start: "2026-08-31", end: "2026-12-18" },
          { n: 2, start: "2027-01-04", end: "2027-05-31" },
          { n: 3, start: "2027-06-01", end: "2027-07-16" },
        ],
      },
    };
    const s2Custom = computeFichaSnapshot(customPeriodsState, p2);
    expect(s2Custom.trimesterLabel).toBe("2.º trimestre");

    const plainCustom = fichaToPlainText(customPeriodsState, p2);
    const htmlCustom = fichaToPrintHtml(customPeriodsState, p2);
    expect(plainCustom).toContain("2.º trimestre");
    expect(plainCustom).not.toContain("2.er trimestre");
    expect(htmlCustom).toContain("2.º trimestre");
    expect(htmlCustom).not.toContain("2.er trimestre");
    expect(plainCustom).toContain("[Por completar]");
    expect(htmlCustom).toContain("[Por completar]");
    expect(plainCustom).not.toMatch(BRAND_RE);
    expect(htmlCustom).not.toMatch(BRAND_RE);
  });

  it("#168: lee sisat.escritura y sisat.calculo directo de Alumnos y solo pide manual cuando faltan", () => {
    const base = deterministicGroupState();
    const withSisat: GroupState = {
      ...base,
      students: base.students.map((s) => {
        if (s.id === "st-1") return { ...s, sisat: { lectura: "esperado", escritura: "esperado", calculo: "esperado" } };
        if (s.id === "st-2") return { ...s, sisat: { lectura: "esperado", escritura: "esperado", calculo: "en_desarrollo" } };
        if (s.id === "st-3") return { ...s, sisat: { lectura: "en_desarrollo", escritura: "en_desarrollo", calculo: "en_desarrollo" } };
        if (s.id === "st-4") return { ...s, sisat: { lectura: "requiere_apoyo", escritura: "requiere_apoyo", calculo: "requiere_apoyo" } };
        if (s.id === "st-5") return { ...s, sisat: { lectura: "requiere_apoyo", escritura: "en_desarrollo", calculo: "requiere_apoyo" } };
        // st-baja: dado de baja, NO debe contar
        return { ...s, sisat: { lectura: "requiere_apoyo", escritura: "requiere_apoyo", calculo: "requiere_apoyo" } };
      }),
    };
    const payload = createInitialFichaPayload(withSisat, "m1");
    const snap = computeFichaSnapshot(withSisat, payload);

    expect(snap.sisatProduccion).toEqual({
      esperado: 2,
      enDesarrollo: 2,
      requiereApoyo: 1,
      captured: 5,
      fromAlumnos: true,
      missing: false,
    });
    expect(snap.sisatCalculo).toEqual({
      esperado: 1,
      enDesarrollo: 2,
      requiereApoyo: 2,
      captured: 5,
      fromAlumnos: true,
      missing: false,
    });
    expect(snap.tiles.find((t) => t.id === "produccion")?.status).toBe("ok");
    expect(snap.tiles.find((t) => t.id === "calculo")?.status).toBe("ok");

    const plain = fichaToPlainText(withSisat, payload);
    expect(plain).toContain("Producción de textos SISAT: 2 esperado, 2 en desarrollo, 1 requiere apoyo");
    expect(plain).toContain("Cálculo mental SISAT: 1 esperado, 2 en desarrollo, 2 requiere apoyo");

    // Si Alumnos no tiene sisat.escritura/calculo, sí queda pendiente (wait)
    const snapMissing = computeFichaSnapshot(base, createInitialFichaPayload(base, "m1"));
    expect(snapMissing.sisatProduccion.missing).toBe(true);
    expect(snapMissing.sisatCalculo.missing).toBe(true);
    expect(snapMissing.tiles.find((t) => t.id === "produccion")?.status).toBe("wait");
    expect(snapMissing.tiles.find((t) => t.id === "calculo")?.status).toBe("wait");
  });

  it("#168: muestra el promedio de niveles cualitativos 1–4 por campo solo como apoyo (decisión 7)", () => {
    const base = deterministicGroupState();
    const stateWithGrades: GroupState = {
      ...base,
      contents: [
        { id: "c-len", field: "lenguajes", title: "Lectura", short: "Lectura" },
        { id: "c-sab", field: "saberes", title: "Sumas", short: "Sumas" },
      ],
      instruments: [
        {
          id: "inst-rub",
          groupId: "g-det",
          kind: "rubric",
          title: "Rúbrica P1",
          items: [
            { contentId: "c-len", field: "lenguajes" },
            { contentId: "c-sab", field: "saberes" },
          ],
        },
        {
          id: "inst-chk",
          groupId: "g-det",
          kind: "checklist",
          title: "Cotejo (no entra al promedio 1–4)",
          items: [{ contentId: "c-len", field: "lenguajes" }],
        },
      ],
      grades: [
        // Dentro de P1 (2026-09-07..2026-11-30): lenguajes = (4+2)/2 = 3.0; saberes = (3+4)/2 = 3.5
        { instrumentId: "inst-rub", studentId: "st-1", contentId: "c-len", score: 4, date: "2026-10-15" },
        { instrumentId: "inst-rub", studentId: "st-2", contentId: "c-len", score: 2, date: "2026-10-15" },
        { instrumentId: "inst-rub", studentId: "st-1", contentId: "c-sab", score: 3, date: "2026-10-15" },
        { instrumentId: "inst-rub", studentId: "st-2", contentId: "c-sab", score: 4, date: "2026-10-15" },
        // Checklist ignorada en promedio 1–4
        { instrumentId: "inst-chk", studentId: "st-1", contentId: "c-len", score: 1, date: "2026-10-15" },
        // Baja excluida
        { instrumentId: "inst-rub", studentId: "st-baja", contentId: "c-len", score: 1, date: "2026-10-15" },
        // Calificación de P2 (fuera de P1) excluida en m1
        { instrumentId: "inst-rub", studentId: "st-1", contentId: "c-len", score: 1, date: "2027-01-15" },
      ],
    };
    const payload = createInitialFichaPayload(stateWithGrades, "m1");
    const snap = computeFichaSnapshot(stateWithGrades, payload);

    expect(snap.levelAveragesByField.lenguajes).toBeCloseTo(3.0, 5);
    expect(snap.levelAveragesByField.saberes).toBeCloseTo(3.5, 5);
    expect(snap.levelAveragesByField.etica).toBeNull();
    expect(snap.levelAveragesByField.humano).toBeNull();
    // Calificaciones 5–10 siguen vacías (nunca convertidas desde 1–4)
    expect(payload.gradesByField.lenguajes).toEqual({ r56: "", r78: "", r910: "" });

    const plain = fichaToPlainText(stateWithGrades, payload);
    const html = fichaToPrintHtml(stateWithGrades, payload);
    expect(plain).toContain("prom. niveles 1–4 solo apoyo: 3.0 / 4");
    expect(plain).toContain("prom. niveles 1–4 solo apoyo: 3.5 / 4");
    expect(html).toContain("Prom. niveles (1–4 · apoyo)");
    expect(html).toContain("3.0 / 4");
    expect(html).toContain("3.5 / 4");
  });

  it("#168: vaciar el apoyo de un alumno en riesgo conserva el campo vacío y no vuelve al texto por defecto", () => {
    const state = deterministicGroupState();
    const basePayload = createInitialFichaPayload(state, "m1");
    const initialSnap = computeFichaSnapshot(state, basePayload);
    const target = initialSnap.riskStudents[0]!;
    expect(target.suggestedSupport.length).toBeGreaterThan(10);

    const clearedPayload: FichaCardPayload = {
      ...basePayload,
      riskSupportNotes: { ...basePayload.riskSupportNotes, [target.studentId]: "" },
    };
    const clearedSnap = computeFichaSnapshot(state, clearedPayload);
    const clearedStudent = clearedSnap.riskStudents.find((r) => r.studentId === target.studentId)!;
    expect(clearedStudent.suggestedSupport).toBe("");

    const plain = fichaToPlainText(state, clearedPayload);
    const html = fichaToPrintHtml(state, clearedPayload);
    expect(plain).toContain(`${target.name} (${clearedStudent.reasons.join("; ")}): [Por completar]`);
    expect(html).toContain(`<span class="doc-gap">[Por completar]</span>`);
  });

  it("#168: Informe de rezago sin mes toma el mes de state.today y filtra datos por el periodo pedido", () => {
    const base = buildGroupState();
    // Si state.today está en noviembre y la frase no menciona mes, debe salir «noviembre», nunca «diciembre».
    const novState: GroupState = { ...base, today: "2026-11-18" };
    const novRepo = new MemoryGroupRepository(novState);
    const noMonthRes = runLunaCommand("Informe de rezago", novRepo, DEFAULT_PRINTER_PREFS);
    const noMonthPayload = noMonthRes.turn.payload as RezagoCardPayload;
    expect(noMonthPayload.periodLabel).toBe("noviembre");

    // Comparación explícita entre noviembre y diciembre en buildGroupState (today = 2026-12-03):
    const decPayload = createInitialRezagoPayload(base, "diciembre");
    const novPayload = createInitialRezagoPayload(base, "noviembre");
    const febPayload = createInitialRezagoPayload(base, "febrero");

    const decSnap = computeRezagoSnapshot(base, decPayload);
    const novSnap = computeRezagoSnapshot(base, novPayload);
    const febSnap = computeRezagoSnapshot(base, febPayload);

    // En diciembre (2026-12-01..2026-12-03) solo hay 2 notas de conducta (s08 y s04), mientras en noviembre hay más (s08, s09, s04, s03, s22 = 5).
    expect(decSnap.periodRange).toEqual({ start: "2026-12-01", end: "2026-12-03" });
    expect(decSnap.behaviorStudentCount).toBe(2);
    expect(novSnap.periodRange).toEqual({ start: "2026-11-01", end: "2026-11-30" });
    expect(novSnap.behaviorStudentCount).toBe(5);
    expect(decSnap.asistenciaAuto).toContain("en diciembre");
    expect(novSnap.asistenciaAuto).toContain("en noviembre");
    // Anexo de Matemáticas de noviembre es de noviembre (<= 2026-11-30), distinto al de diciembre (2026-12-03).
    expect(decSnap.matematicasAnnexId).not.toBeNull();
    expect(novSnap.matematicasAnnexId).not.toBeNull();
    expect(novSnap.matematicasAnnexId).not.toBe(decSnap.matematicasAnnexId);

    // Un mes futuro sin registros (febrero 2027) NO arrastra datos del ciclo: conducta = 0, sin anexo de Matemáticas.
    expect(febSnap.behaviorStudentCount).toBe(0);
    expect(febSnap.matematicasAnnexId).toBeNull();
    expect(febSnap.matematicasAuto).toBeNull();
    expect(febSnap.sourceIds.matematicas).toBeNull();
  });

  it("#161: elige el anexo más reciente con subject «Matemáticas» y conserva huecos al copiar o imprimir", () => {
    const state = deterministicGroupState();
    const payload = createInitialRezagoPayload(state, "septiembre");
    const snap = computeRezagoSnapshot(state, payload);

    // Debe elegir anx-mat-new (2026-09-16), NO anx-mat-old (2026-09-09) y NO anx-cie (2026-09-18)
    expect(snap.matematicasAnnexId).toBe("anx-mat-new");
    expect(snap.matematicasAuto).toContain("Anexo 3 · Fracciones");
    // Solo 2 activos no completaron (st-4, st-5); st-baja excluido
    expect(snap.matematicasAuto).toContain("2 alumnos");
    expect(snap.matematicasAuto).not.toContain("Fuentes Soto");
    expect(snap.sourceIds.matematicas).toBe(3);
    const mathSource = snap.sources.find((s) => s.id === 3);
    expect(mathSource?.area).toBe("Matemáticas");
    expect(mathSource?.label).toBe("Bitácora · Anexo 3 · Fracciones");

    // Al copiar o imprimir con campos manuales vacíos, TODOS los huecos se conservan
    const plain = rezagoToPlainText(state, payload);
    const html = rezagoToPrintHtml(state, payload);
    expect(plain).toContain(REZAGO_GAP_LABELS.calculoMental);
    expect(plain).toContain(REZAGO_GAP_LABELS.socioemocional);
    expect(plain).toContain(REZAGO_GAP_LABELS.factoresFamiliares);
    expect(html).toContain(REZAGO_GAP_LABELS.calculoMental);
    expect(html).toContain(REZAGO_GAP_LABELS.socioemocional);
    expect(html).toContain(REZAGO_GAP_LABELS.factoresFamiliares);
    expect(plain).not.toMatch(/USAER|BAP/i);
    expect(html).not.toMatch(/USAER|BAP/i);
    expect(plain).not.toMatch(BRAND_RE);
    expect(html).not.toMatch(BRAND_RE);

    // Opt-in USAER/BAP funciona y mantiene sin marca
    const optInHtml = rezagoToPrintHtml(state, { ...payload, includeUsaerbap: true });
    expect(optInHtml).toMatch(/Apoyo institucional/i);
    expect(optInHtml).not.toMatch(BRAND_RE);
  });

  it("#161: si no hay ningún anexo de Matemáticas, deja el hueco y no cita otro anexo", () => {
    const base = deterministicGroupState();
    const stateWithoutMath: GroupState = {
      ...base,
      annexes: base.annexes.filter((a) => a.subject !== "Matemáticas"),
    };
    const payload = createInitialRezagoPayload(stateWithoutMath, "septiembre");
    const snap = computeRezagoSnapshot(stateWithoutMath, payload);

    expect(snap.matematicasAnnexId).toBeNull();
    expect(snap.matematicasAuto).toBeNull();
    expect(snap.sourceIds.matematicas).toBeNull();
    expect(snap.sources.some((s) => s.area === "Matemáticas")).toBe(false);
    expect(snap.sources.map((s) => s.label).join(" ")).not.toContain("Anexo 1 · Lectura");
    expect(snap.sources.map((s) => s.label).join(" ")).not.toContain("Anexo 4 · Ciclo del agua");

    const plain = rezagoToPlainText(stateWithoutMath, payload);
    const html = rezagoToPrintHtml(stateWithoutMath, payload);
    expect(plain).toContain(REZAGO_GAP_LABELS.matematicasNoAnnex);
    expect(html).toContain(REZAGO_GAP_LABELS.matematicasNoAnnex);
    expect(plain).not.toContain("Anexo 1 · Lectura");
    expect(plain).not.toContain("Anexo 4 · Ciclo del agua");
    expect(html).not.toContain("Anexo 1 · Lectura");
    expect(html).not.toContain("Anexo 4 · Ciclo del agua");
  });

  it("#161: con fixtures reales del grupo elige el anexo más reciente de Matemáticas en diciembre", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    const state = repo.snapshot();
    const res = runLunaCommand("Informe de rezago de diciembre", repo, DEFAULT_PRINTER_PREFS);
    expect(res.turn.payload.kind).toBe("rezago");
    const payload = res.turn.payload as RezagoCardPayload;
    const snap = computeRezagoSnapshot(state, payload);

    const expectedLatest = [...state.annexes]
      .filter((a) => a.subject === "Matemáticas" && a.date >= "2026-12-01" && a.date <= state.today)
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    expect(expectedLatest).toBeDefined();
    expect(snap.matematicasAnnexId).toBe(expectedLatest.id);
    expect(snap.sourceIds.matematicas).toBe(3);
    const mathSrc = snap.sources.find((s) => s.id === 3);
    expect(mathSrc?.label).toBe(`Bitácora · ${expectedLatest.title}`);
  });

  it("#168: los inputs manuales de Producción de textos (SISAT) no se desmontan tras escribir el primer dígito", () => {
    const base = deterministicGroupState();
    const stateNoManualSisat: GroupState = {
      ...base,
      students: base.students.map((s) => ({
        ...s,
        sisat: { lectura: s.sisat?.lectura },
      })),
    };
    const repo = new MemoryGroupRepository(stateNoManualSisat);
    const initial = createInitialFichaPayload(stateNoManualSisat, "m1");
    const withOneDigit: FichaCardPayload = {
      ...initial,
      sisatProduccion: { ...initial.sisatProduccion, apoyo: "1" },
    };
    const snap = computeFichaSnapshot(stateNoManualSisat, withOneDigit);
    expect(snap.sisatProduccion.fromAlumnos).toBe(false);
    expect(snap.sisatProduccion.missing).toBe(false);

    const html = renderToStaticMarkup(
      createElement(LunaCard, {
        turn: {
          id: "t-ficha-sisat",
          userText: "ficha",
          assistantText: "Lista",
          mentions: [],
          createdAt: "09:00",
          status: "saved",
          hasDirectControls: true,
          payload: withOneDigit,
        },
        state: stateNoManualSisat,
        repo,
        activeSplitTurnId: null,
        handlers: {
          onUndo: () => {},
          onRetry: () => {},
          onOpenSideBySide: () => {},
          onSendFollowUp: () => {},
          onSwapDisambiguation: () => {},
          onRevertPrinter: () => {},
          onUpdateImportDay: () => {},
          onAttachFile: () => {},
          onCancelImport: () => {},
          onSelectInstrumentStudent: () => {},
          onSelectInstrumentContent: () => {},
        },
      }),
    );
    expect(html).toContain("Producción de textos (SISAT)");
    expect(html).toContain("1 a 10 · Requiere apoyo");
    expect(html).toContain('value="1"');
  });
});
