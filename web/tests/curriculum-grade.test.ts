import { expect, it } from "vitest";
import { phaseFor, primaryGrade } from "../src/acenta/curriculum-api";
import { expandGradeLong } from "../src/acenta/school-context";

// Los mismos casos están en tests/test_planning_rules.py.
it.each([
  ["1.º A", 1],
  ["6B", 6],
  ["6° B", 6],
  ["4", 4],
  ["3.º de primaria", 3],
  ["3ro. A", 3],
  ["2do grado", 2],
  ["5.º «C»", 5],
  ["Tercer grado", 3],
  ["SEXTO B de primaria", 6],
  ["3-A", 3],
  ["3.º Único", 3],
  ["3° grupo B", 3],
  ["3.º grado, grupo A", 3],
  ["3 A matutino", 3],
  ["3ero A", 3],
  ["2.º de secundaria", null],
  ["1.º Sec.", null],
  ["2.º de secu", null],
  ["Tele 2", null],
  ["Preescolar 3.º", null],
  ["2.º de jardín", null],
  ["1° y 2°", null],
  ["Multigrado 1-6", null],
  ["1 a 6", null],
  ["1.º A y B", null],
  ["13", null],
  ["7.º", null],
  ["", null],
])("el grado de «%s» es %s", (text, grade) => {
  expect(primaryGrade(text)).toBe(grade);
  // El nombre largo no convierte otro nivel en primaria.
  expect(expandGradeLong(text, "Benito Juárez")).toBe(grade ? `${grade}.º de primaria` : text);
});

it("la fase guardada sólo vale si no se conoce el grado", () => {
  expect([1, 2, 3, 4, 5, 6].map((grade) => phaseFor(grade, "Fase 4"))).toEqual(
    ["Fase 3", "Fase 3", "Fase 4", "Fase 4", "Fase 5", "Fase 5"],
  );
  expect(phaseFor(null, "Fase 6")).toBe("Fase 6");
  expect(phaseFor(null)).toBe("");
});

// Los mismos casos están en tests/test_planning_rules.py.
it.each([
  ["Secundaria Técnica 12", "2.º A", null],
  ["Telesecundaria Benito Juárez", "1.º B", null],
  ["Esc. Sec. 45", "3.º A", null],
  ["Jardín de Niños Rosaura Zapata", "3.º A", null],
  ["Colegio Preescolar Sol", "2.º", null],
  ["Colegio Sol (primaria y secundaria)", "2.º A", null],
  ["Colegio Sol (primaria y secundaria)", "2.º de primaria", 2],
  ["Primaria Jardines del Bosque", "3.º A", 3],
  ["Josefina Secades", "3.º A", 3],
  ["Preprimaria Sol", "3.º A", null],
  ["Colegio Sol Preescolar y Primaria", "5.º A", 5],
  ["Colegio Sol Preescolar y Primaria", "3.º A", null],
  ["Primaria J. N. Rovirosa", "3.º A", 3],
  ["Primaria Jardín de Niños Héroes", "3.º A", 3],
  ["Jardín de Niños Héroes de Chapultepec", "3.º A", null],
  ["Esc. Prim. J. N. Rovirosa", "3.º A", 3],
  ["J.N. Rosaura Zapata", "3.º A", null],
])("en «%s», «%s» es %s", (school, label, grade) => {
  expect(primaryGrade(label, school)).toBe(grade);
  expect(expandGradeLong(label, school)).toBe(grade ? `${grade}.º de primaria` : label);
});
