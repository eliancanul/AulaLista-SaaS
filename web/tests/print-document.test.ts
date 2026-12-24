import { expect, it } from "vitest";
import { startingCopies, tomorrowAt } from "../src/acenta/PrintDocument";

it("las respuestas empiezan en una copia; las hojas, en las del grupo", () => {
  expect(startingCopies("Respuestas - Sumas.pdf", 28)).toBe(1);
  expect(startingCopies("Sumas.pdf", 28)).toBe(28);
  expect(startingCopies("Sumas.pdf", 80)).toBe(50);
});

it("mañana cruza el fin de año y conserva la hora guardada", () => {
  expect(tomorrowAt("06:30", new Date(2026, 11, 31, 23, 50))).toBe("2027-01-01T06:30");
});
