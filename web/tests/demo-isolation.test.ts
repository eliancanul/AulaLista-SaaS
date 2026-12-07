import { describe, expect, it } from "vitest";
import * as grupoProd from "../src/acenta/grupo";
import * as lunaProd from "../src/acenta/luna";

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
});
