import { expect, it } from "vitest";
import { primaryGrade } from "../src/acenta/curriculum-api";

it.each([
  ["3.º A", 3],
  ["1.º de primaria", 1],
  ["6° B", 6],
  ["2.º de secundaria", null],
  ["Multigrado", null],
  ["", null],
])("el grado de «%s» es %s", (text, grade) => {
  expect(primaryGrade(text)).toBe(grade);
});
