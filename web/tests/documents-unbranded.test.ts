import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PlanningPrintDocument } from "../src/acenta/PlanningPrintDocument";
import { DeliveryDocument } from "../src/acenta/grupo/DeliveryDocument";
import {
  MemoryGroupRepository,
  buildGroupState,
  monthlyDelivery,
} from "../src/acenta/grupo";
import {
  DEFAULT_PRINTER_PREFS,
  computeFichaSnapshot,
  computeRezagoSnapshot,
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

describe("Bloque 4 · Ficha de grupo (#160), Informe de rezago (#161) y Documentos sin marca (#162)", () => {
  it("PlanningPrintDocument y DeliveryDocument no contienen marca Acenta ni AulaLista", () => {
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

  it("Ficha de grupo (#160): calcula los 18 apartados, respeta 3 momentos CTE, privacidad USAER/BAP y rangos manuales 5–10", () => {
    const repo = new MemoryGroupRepository(buildGroupState());

    const m1Res = runLunaCommand("Arma la ficha de grupo", repo, DEFAULT_PRINTER_PREFS);
    expect(m1Res.turn.payload.kind).toBe("ficha");
    const m1Payload = m1Res.turn.payload as FichaCardPayload;
    expect(m1Payload.moment).toBe("m1");
    expect(m1Payload.includeUsaerbap).toBe(false);

    // Calificaciones 5–10 nunca se auto-convierten desde niveles 1–4
    for (const row of Object.values(m1Payload.gradesByField)) {
      expect(row.r56).toBe("");
      expect(row.r78).toBe("");
      expect(row.r910).toBe("");
    }

    const state = repo.snapshot();
    const snap = computeFichaSnapshot(state, m1Payload);
    expect(snap.totalSections).toBe(18);
    expect(snap.completedCount).toBeGreaterThanOrEqual(12);
    expect(snap.girlsCount + snap.boysCount).toBe(snap.activeCount);
    expect(
      snap.attendanceRanges.below60 +
        snap.attendanceRanges.between60And80 +
        snap.attendanceRanges.above80,
    ).toBe(snap.activeCount);
    expect(snap.riskStudents.length).toBeGreaterThan(0);

    // Exportación por defecto: sin USAER/BAP y sin marca Acenta/AulaLista
    const plainDefault = fichaToPlainText(state, m1Payload);
    const htmlDefault = fichaToPrintHtml(state, m1Payload);
    expect(plainDefault).not.toMatch(BRAND_RE);
    expect(htmlDefault).not.toMatch(BRAND_RE);
    expect(plainDefault).not.toMatch(/USAER|BAP/i);
    expect(htmlDefault).not.toMatch(/USAER|BAP/i);

    // Opt-in explícito incluye USAER/BAP y sigue sin marca
    const withUsaer: FichaCardPayload = { ...m1Payload, includeUsaerbap: true };
    const plainOptIn = fichaToPlainText(state, withUsaer);
    const htmlOptIn = fichaToPrintHtml(state, withUsaer);
    expect(plainOptIn).toMatch(/USAER/i);
    expect(htmlOptIn).toMatch(/USAER/i);
    expect(plainOptIn).not.toMatch(BRAND_RE);
    expect(htmlOptIn).not.toMatch(BRAND_RE);

    // Reconoce momentos 2 y 3 (abril–mayo y junio)
    const m2Res = runLunaCommand("Ficha de grupo de abril", repo, DEFAULT_PRINTER_PREFS);
    expect((m2Res.turn.payload as FichaCardPayload).moment).toBe("m2");
    const m3Res = runLunaCommand("Arma la ficha de grupo de junio", repo, DEFAULT_PRINTER_PREFS);
    expect((m3Res.turn.payload as FichaCardPayload).moment).toBe("m3");
  });

  it("Informe de rezago (#161): agrupa por área con fuentes explícitas, protege USAER/BAP y no tiene marca", () => {
    const repo = new MemoryGroupRepository(buildGroupState());
    const res = runLunaCommand("Informe de rezago de diciembre", repo, DEFAULT_PRINTER_PREFS);
    expect(res.turn.payload.kind).toBe("rezago");
    const payload = res.turn.payload as RezagoCardPayload;
    expect(payload.periodLabel).toBe("diciembre");
    expect(payload.includeUsaerbap).toBe(false);

    const state = repo.snapshot();
    const snap = computeRezagoSnapshot(state, payload);
    expect(snap.sources).toHaveLength(5);
    expect(snap.sources.map((s) => s.area)).toEqual([
      "Lectura",
      "Escritura",
      "Matemáticas",
      "Socioemocional",
      "Asistencia",
    ]);
    expect(snap.usaerNote).toBeNull();

    const plain = rezagoToPlainText(state, payload);
    const html = rezagoToPrintHtml(state, payload);
    expect(plain).toContain("LECTURA [1]");
    expect(plain).toContain("ESCRITURA [2]");
    expect(plain).toContain("MATEMÁTICAS [3]");
    expect(plain).toContain("SOCIOEMOCIONAL Y CONVIVENCIA [4]");
    expect(plain).toContain("ASISTENCIA Y FACTORES FAMILIARES [5]");
    expect(plain).toContain("FUENTES DE LOS DATOS");
    expect(plain).not.toMatch(/USAER|BAP/i);
    expect(html).not.toMatch(/USAER|BAP/i);
    expect(plain).not.toMatch(BRAND_RE);
    expect(html).not.toMatch(BRAND_RE);

    const optInHtml = rezagoToPrintHtml(state, { ...payload, includeUsaerbap: true });
    expect(optInHtml).toMatch(/Apoyo institucional/i);
    expect(optInHtml).not.toMatch(BRAND_RE);
  });
});
