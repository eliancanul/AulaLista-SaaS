import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AcentaApi } from "../src/acenta/api";
import * as grupoProd from "../src/acenta/grupo";
import { GroupRepoManager, HttpGroupRepository, type HttpGroupDocument } from "../src/acenta/grupo";
import * as lunaProd from "../src/acenta/luna";
import { SchoolContextStore } from "../src/acenta/school-context";
import { json, session } from "./acenta-fixtures";

function emptyGroupDoc(groupId: string): HttpGroupDocument {
  return {
    group: { id: groupId, school_id: "s1", school: "Primaria Sintética", grade: "4.º A", name: "", revision: 1 },
    school_year: { group_id: groupId, start_on: "2026-08-31", end_on: "2027-07-16", status: "active", archived_at: null, revision: 1, periods: [], non_class_days: [] },
    students: [],
    attendance: [],
    attendance_taken: [],
    participations: [],
    behavior_notes: [],
    annexes: [],
    annex_marks: [],
    custom_contents: [],
    instruments: [],
    grades: [],
    attachments: [],
    saved_comments: [],
    ficha_moments: [],
    rezago_reports: [],
  };
}

describe("Aislamiento del modo demostración en producción (#188)", () => {
  it("el barrel de producción de grupo no exporta fixtures ni MemoryGroupRepository", () => {
    const keys = Object.keys(grupoProd);
    expect(keys).not.toContain("MemoryGroupRepository");
    expect(keys).not.toContain("buildGroupState");
    expect(keys).not.toContain("defaultSchoolYear");
    expect(keys).not.toContain("defaultContents");
    expect(keys).not.toContain("TODAY");
  });

  it("el barrel de producción de luna no exporta la simulación de importar planeaciones", () => {
    const keys = Object.keys(lunaProd);
    expect(keys).not.toContain("buildImportPlanningTurn");
    expect(keys).not.toContain("inferImportScenario");
    expect(lunaProd.matchesLunaRule("Importar planeación choca con calendario")).toBe(false);
    expect(lunaProd.matchesLunaRule("Importar Planeación de diciembre.pdf")).toBe(false);
  });

  it("eliminar o cambiar OTRO grupo sin cambiar activeGroupId NO cierra groupRepo ni vacía su cola", async () => {
    let failOps = false;
    const g1 = "11111111-1111-4111-8111-111111111111";
    const g2 = "22222222-2222-4222-8222-222222222222";
    const s1 = "33333333-3333-4333-8333-333333333333";
    let groupsList = [
      { id: g1, school_id: s1, grade: "4.º A", name: "", revision: 1, created_at: "", subjects: [{ id: "sub1", name: "Lenguajes", active_topic: "", position: 0, revision: 1 }] },
      { id: g2, school_id: s1, grade: "5.º B", name: "", revision: 1, created_at: "", subjects: [{ id: "sub2", name: "Lenguajes", active_topic: "", position: 0, revision: 1 }] },
    ];
    const api = new AcentaApi(session, (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (method === "GET" && url.endsWith("/schools")) {
        return Promise.resolve(json({ items: [{ id: s1, name: "Primaria Sintética", shift: "Matutino", color: "#3d6b59", revision: 1, created_at: "" }] }));
      }
      if (method === "GET" && url.endsWith("/groups")) {
        return Promise.resolve(json({ items: groupsList }));
      }
      if (url.endsWith("/workspace-selection")) {
        return Promise.resolve(json({ active_group_id: g1, active_subject_id: "sub1", active_agent_mode: "orchestrator", revision: 1 }));
      }
      if (method === "GET" && url.includes("/groups/")) {
        const gid = url.split("/groups/")[1];
        return Promise.resolve(json(emptyGroupDoc(gid)));
      }
      if (method === "POST" && url.endsWith("/operations")) {
        if (failOps) return Promise.reject(new TypeError("offline"));
        return Promise.resolve(json({ operation_id: "op1", group_revision: 2, kind: "student.add", undoes: null, created_at: "", changes: [] }, 201));
      }
      return Promise.resolve(json({ detail: "not_found" }, 404));
    });

    const schools = new SchoolContextStore(api);
    await schools.load();
    expect(schools.snapshot().schools).toHaveLength(2);
    expect(schools.snapshot().activeSchoolId).toBe(g1);

    const manager = new GroupRepoManager(false);
    const unsubscribe = schools.subscribe(() => {
      manager.sync(api, schools.snapshot().activeSchoolId);
    });
    manager.sync(api, schools.snapshot().activeSchoolId);

    const repoBefore = manager.snapshot() as HttpGroupRepository;
    expect(repoBefore).toBeInstanceOf(HttpGroupRepository);
    await repoBefore.load();

    // Encolamos una mutación pendiente sin red en el grupo activo.
    failOps = true;
    const closeSpy = vi.spyOn(repoBefore, "close");
    repoBefore.addStudent("Mateo Pendiente", "2026-08-31");
    await repoBefore.flush();
    expect(repoBefore.saveState().pendingCount).toBe(1);

    // Eliminamos el OTRO grupo (g2) y recargamos la lista (schools.length pasa de 2 a 1, activeSchoolId sigue en g1).
    groupsList = groupsList.filter((g) => g.id !== g2);
    await schools.load();
    expect(schools.snapshot().schools).toHaveLength(1);
    expect(schools.snapshot().activeSchoolId).toBe(g1);
    expect(manager.snapshot()).toBe(repoBefore);
    expect(closeSpy).not.toHaveBeenCalled();
    expect(repoBefore.saveState().pendingCount).toBe(1);

    // Al cambiar de grupo activo, ahora sí cierra el repositorio anterior.
    manager.sync(api, g2);
    expect(closeSpy).toHaveBeenCalledTimes(1);
    expect(manager.snapshot()).not.toBe(repoBefore);

    unsubscribe();
    manager.dispose();
  });

  it("App.tsx no depende de schoolState.schools.length para administrar groupRepo y lunaEngine no contiene texto de proyecto demo", () => {
    const appSource = readFileSync(resolve(__dirname, "../src/acenta/App.tsx"), "utf8");
    expect(appSource).not.toMatch(/\[\s*[^\]]*schoolState\.schools\.length[^\]]*\]/);
    const lunaSource = readFileSync(resolve(__dirname, "../src/acenta/luna/lunaEngine.ts"), "utf8");
    expect(lunaSource).not.toContain("Periódico mural de mi comunidad");
  });
});
