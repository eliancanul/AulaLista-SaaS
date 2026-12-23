import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { PROJECTS, projectMessage, projectsFor, OWN_PROJECT_MESSAGE, type Campo } from "../src/acenta/projects";
import { isImportPlanningPrompt } from "../src/acenta/luna/demo-import";
import { maskStudents } from "../src/acenta/luna/decision";
import { matchesLunaRule } from "../src/acenta/luna/lunaEngine";

const official = JSON.parse(
  readFileSync(new URL("../../src/aulalista_api/data/pda_primaria.json", import.meta.url), "utf8"),
).contenidos as { fase: number; campo: Campo; numero: number; contenido: string; pda: Record<string, string[]> }[];

it("son seis por grado, en 1.º y 3.º, con los cuatro campos y sin ids repetidos", () => {
  expect(PROJECTS).toHaveLength(12);
  expect(new Set(PROJECTS.map((p) => p.id)).size).toBe(12);
  for (const grade of [1, 3]) {
    const six = PROJECTS.filter((p) => p.grado === grade);
    expect(six).toHaveLength(6);
    expect(new Set(six.flatMap((p) => p.contenidos.map((c) => c.campo))).size).toBe(4);
  }
});

it.each(PROJECTS)("$titulo usa contenidos oficiales con PDA para su grado", (project) => {
  const phase = Math.ceil(project.grado / 2) + 2;
  for (const content of project.contenidos) {
    const found = official.find((c) => c.fase === phase && c.campo === content.campo && c.numero === content.numero);
    expect(found?.contenido).toBe(content.nombre);
    if (content.corto) expect(content.nombre.startsWith(content.corto)).toBe(true);
    expect((content.corto ?? content.nombre).length).toBeLessThan(90);
    expect(found?.pda[String(project.grado)]?.length).toBeGreaterThan(0);
  }
});

// Las reglas locales y el respaldo del motor de decisiones usan estas mismas funciones.
it.each(PROJECTS)("el mensaje de $titulo cabe y llega a Luna, no a las reglas locales", (project) => {
  const message = projectMessage(project);
  expect([...message].length).toBeLessThanOrEqual(4096);
  expect(new TextEncoder().encode(message).length).toBeLessThanOrEqual(8192);
  expect(message).toContain(`«${project.titulo}»`);
  // El servidor reconoce este principio como orden de planear (tests/test_planning_rules.py).
  expect(message.startsWith("Haz la planeación del proyecto «")).toBe(true);
  expect(message).not.toContain("..");
  expect(matchesLunaRule(message)).toBe(false);
  expect(isImportPlanningPrompt(message)).toBe(false);
  expect(maskStudents(message, []).text).toBe(message);
});

it("el mensaje completo se lee de un vistazo", () => {
  expect(projectMessage(PROJECTS[0]!)).toBe(
    "Haz la planeación del proyecto «El puesto de aguas frescas» para mi grupo, en 5 sesiones de 50 minutos.\n" +
      "Producto: Puesto en el recreo y recetario.\n" +
      "Contenidos: Medición de longitud, masa y capacidad; Multiplicación y división, su relación como operaciones inversas; Alimentación saludable; Comprensión y producción de textos instructivos.\n" +
      "Situación: El grupo quiere ofrecer agua de fruta en el recreo a otro grupo. Hay jarras de 2 litros y vasos de ¼ de litro. ¿Cuántas jarras hay que preparar para que alcance, y cómo la hacemos con poca azúcar?",
  );
});

it("el principio para un proyecto propio tampoco lo intercepta nadie", () => {
  expect(matchesLunaRule(OWN_PROJECT_MESSAGE)).toBe(false);
  expect(isImportPlanningPrompt(OWN_PROJECT_MESSAGE)).toBe(false);
});

it.each([
  ["1.º A", "Primaria Juárez", 6],
  ["3.º B", "", 6],
  ["2.º A", "", 0],
  ["6.º A", "", 0],
  ["3.º A", "Secundaria Técnica 12", 0],
  ["1.º A", "Jardín de niños Sol", 0],
  ["Sin grupo", "", 0],
])("%s en «%s» ofrece %i proyectos", (grade, school, count) => {
  expect(projectsFor(grade, school)).toHaveLength(count);
});
