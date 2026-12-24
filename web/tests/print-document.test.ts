import { expect, it } from "vitest";
import { attemptKey, startingCopies, tomorrowAt } from "../src/acenta/PrintDocument";

it("las respuestas empiezan en una copia; las hojas, en las del grupo", () => {
  expect(startingCopies("Respuestas - Sumas.pdf", 28)).toBe(1);
  expect(startingCopies("Sumas.pdf", 28)).toBe(28);
  expect(startingCopies("Sumas.pdf", 80)).toBe(50);
});

it("mañana cruza el fin de año y conserva la hora guardada", () => {
  expect(tomorrowAt("06:30", new Date(2026, 11, 31, 23, 50))).toBe("2027-01-01T06:30");
});

it("el mismo envío conserva su clave aunque se cierre el panel; otro, o uno de otro momento, no", () => {
  const key = attemptKey("doc-1", "28|null", 0);
  expect(attemptKey("doc-1", "28|null", 60_000)).toBe(key);
  expect(attemptKey("doc-2", "28|null", 60_000)).not.toBe(key);
  expect(attemptKey("doc-1", "28|null", 11 * 60_000)).not.toBe(key);
  expect(attemptKey("doc-1", "5|null", 11 * 60_000)).not.toBe(attemptKey("doc-1", "28|null", 11 * 60_000));
});
