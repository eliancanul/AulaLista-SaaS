import { expect, it } from "vitest";
import { DOCUMENT_REQUESTS, documentRequest, isDocumentRequest } from "../src/acenta/luna-requests";

const { ask } = DOCUMENT_REQUESTS[0];

it("un texto corto va completo y la petición queda al final", () => {
  const { message, trimmed } = documentRequest("Lectura.pdf", "El ciclo del agua.", ask);
  expect(trimmed).toBe(false);
  expect(message).toBe(`Texto de «Lectura.pdf»:\nEl ciclo del agua.\n\n${ask}`);
});

it.each(["a", "ñ", "é", "🌵"])("un texto largo de «%s» cabe en un mensaje y avisa que se recortó", (letter) => {
  const { message, trimmed } = documentRequest(`${"ñ".repeat(300)}.pdf`, letter.repeat(20_000), ask);
  expect(trimmed).toBe(true);
  expect([...message].length).toBeLessThanOrEqual(4096);
  expect(new TextEncoder().encode(message).length).toBeLessThanOrEqual(8192);
  expect(message.endsWith(ask)).toBe(true);
  expect(message).toContain("sólo el principio");
});

it("sólo esa forma se salta las órdenes del grupo", () => {
  expect(isDocumentRequest(documentRequest("Anexo 1.pdf", "Anexo 1. Regina y Bruno no vinieron.", ask).message)).toBe(true);
  const typedBefore = `Para mañana, por favor.\n${documentRequest("Anexo 1.pdf", "Bruno no vino.".repeat(900), ask).message}`;
  expect(isDocumentRequest(typedBefore)).toBe(true);
  expect(isDocumentRequest(typedBefore.replace("\nTexto", " Texto"))).toBe(true);
  expect(isDocumentRequest(typedBefore.replace("»:\n", "» "))).toBe(true);
  expect(isDocumentRequest("Hoy faltó Regina")).toBe(false);
  expect(isDocumentRequest("Faltó Regina, el texto de «Lectura» lo hizo Bruno")).toBe(false);
});
