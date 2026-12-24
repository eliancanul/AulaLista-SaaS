import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { NextSteps, buildTodayCards } from "../src/acenta/ChatHome";
import { SchoolView, deliveryParts } from "../src/acenta/SchoolView";
import { groupsBySchool } from "../src/acenta/SchoolSwitcher";
import type { AcentaController } from "../src/acenta/controller";
import { monthlyDelivery, type GroupRepository, type GroupSaveState } from "../src/acenta/grupo";
import { buildGroupState } from "../src/acenta/grupo/demo";
import type { SchoolSpace } from "../src/acenta/school-context";

const space = (id: string, schoolId: string, shortName: string) =>
  ({ id, schoolId, shortName, grade: "4.º A", shift: "Matutino" }) as SchoolSpace;

function renderSchool(save: Partial<GroupSaveState>) {
  const state = buildGroupState();
  const schools = { schools: [space("g1", "s1", "Escuela Uno")] };
  const controller = {
    api: { session: { scopeId: "x" } },
    schools: { subscribe: () => () => {}, snapshot: () => schools, getActiveSchool: () => schools.schools[0] },
  } as unknown as AcentaController;
  const saved = save as GroupSaveState;
  const repo = { subscribe: () => () => {}, snapshot: () => state, saveState: () => saved } as unknown as GroupRepository;
  return renderToStaticMarkup(
    createElement(SchoolView, { controller, repo, onNavigate: () => {}, onAddSchool: () => {} }),
  );
}

describe("Escuela", () => {
  it("no afirma cifras del grupo mientras carga ni si la carga falla", () => {
    const loading = renderSchool({ loaded: false, phase: "loading" });
    expect(loading).toContain("Cargando el grupo…");
    const failed = renderSchool({ loaded: false, phase: "error" });
    expect(failed).toContain("No pudimos cargar este grupo.");
    expect(failed).toContain("Reintentar");
    for (const html of [loading, failed]) {
      expect(html).not.toMatch(/\d+ de 5|\d+ alumno|Revisar entrega/);
      expect(html).toContain("Abrir documentos");
    }
    // Una escritura posterior cambia la fase, pero el grupo sigue sin haber cargado.
    expect(renderSchool({ loaded: false, phase: "synced" })).toContain("Reintentar");
    // Un error al guardar después de cargar no esconde el grupo.
    expect(renderSchool({ loaded: true, phase: "error" })).toContain("5 de 5");
  });

  it("la asistencia sólo está lista si se pasó lista cada día de clase", () => {
    const state = buildGroupState();
    const attendance = (attendanceTaken: string[], marks = state.attendance) =>
      deliveryParts(monthlyDelivery({ ...state, attendance: marks, attendanceTaken }, "2026-11"))[0]!;
    expect(attendance(state.attendanceTaken)).toMatchObject({ status: "complete", badge: "Lista" });
    expect(attendance(["2026-11-03"])).toMatchObject({ status: "partial", badge: "Faltan días" });
    expect(attendance(["2026-11-03"]).detail).toMatch(/^Lista tomada 1 de \d+ días$/);
    // Hay faltas anotadas aunque ninguna lista esté cerrada: no son «Sin registros».
    expect(attendance([])).toMatchObject({ status: "partial", badge: "Faltan días" });
    expect(attendance([], [])).toMatchObject({ status: "empty", badge: "Sin registros" });
  });

  it("la conducta sin anotaciones sólo está lista si se pasó lista algún día", () => {
    const state = { ...buildGroupState(), behavior: [] };
    const behavior = (attendanceTaken: string[], attendance = state.attendance) =>
      deliveryParts(monthlyDelivery({ ...state, attendance, attendanceTaken }, "2026-11")).find((p) => p.id === "behavior")!;
    expect(behavior(state.attendanceTaken)).toMatchObject({ detail: "Sin incidentes", badge: "Lista" });
    expect(behavior([], [])).toMatchObject({ detail: "Aún no se pasa lista", badge: "Sin registros" });
  });

  it("reúne los grupos por escuela aunque no lleguen seguidos", () => {
    const groups = groupsBySchool([space("a", "s1", "Uno"), space("b", "s2", "Dos"), space("c", "s1", "Uno")]);
    expect(groups.map((s) => [s.name, s.groups.map((g) => g.id)])).toEqual([
      ["Uno", ["a", "c"]],
      ["Dos", ["b"]],
    ]);
  });
});

describe("Lo que sigue", () => {
  it("no lista lo terminado: con lista, anexos y entrega completos no queda nada", () => {
    const base = buildGroupState();
    const today = base.annexes.filter((a) => a.date === base.today);
    const done = {
      ...base,
      attendanceTaken: [...base.attendanceTaken, base.today],
      annexMarks: [
        ...base.annexMarks.filter((m) => !today.some((a) => a.id === m.annexId)),
        ...today.flatMap((a) => base.students.map((s) => ({ annexId: a.id, studentId: s.id, done: true }))),
      ],
    } as typeof base;
    const html = (state: typeof base) =>
      renderToStaticMarkup(createElement(NextSteps, { cards: buildTodayCards(state), onNavigate: () => {} }));
    expect(html(base)).toContain("Registrar anexos");
    expect(html(done)).toBe("");
  });
});
