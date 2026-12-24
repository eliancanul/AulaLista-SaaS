import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../src/acenta");
/** Hojas que siempre son papel blanco, y adornos con su propio color de texto. */
const PAPER = /\.letter-|paper|\.sheet\b|\.pdf-page|-doc-icon|\.sc-file|avatar|\.luna-cite-btn/;
const LIGHT = /#fff\b|#f{6}\b|\bwhite\b|#[ef][0-9a-f]{5}\b|rgba\(2[2-5]\d, ?2[2-5]\d, ?2[2-5]\d, ?0?\.[4-9]\d*\)/i;

export function fixedLightSurfaces(css: string): string[] {
  const found: string[] = [];
  for (const [, selector, body] of css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (PAPER.test(selector)) continue;
    for (const line of body.split(";")) {
      if (/^\s*background(-color|-image)?\s*:/.test(line) && !line.includes("color-mix(") && LIGHT.test(line)) {
        found.push(`${selector.trim()} → ${line.trim()}`);
      }
    }
  }
  return found;
}

describe("Superficies del tema", () => {
  const files = readdirSync(ROOT, { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".css") && !/tokens|planning-print|grupo-print/.test(name));

  it("detecta un fondo claro fijo fuera del papel", () => {
    expect(fixedLightSurfaces(".account-card { background: rgba(255, 255, 255, 0.74); }")).toHaveLength(1);
    expect(fixedLightSurfaces(".hero { background: linear-gradient(135deg, #ffffff 0%, #ffffff 68%); }")).toHaveLength(1);
    expect(fixedLightSurfaces(".letter-sheet { background: #ffffff; }")).toEqual([]);
  });

  it.each(files)("%s no fija fondos claros: en tema oscuro dejarían el texto ilegible", (name) => {
    expect(fixedLightSurfaces(readFileSync(path.join(ROOT, name), "utf8"))).toEqual([]);
  });
});
