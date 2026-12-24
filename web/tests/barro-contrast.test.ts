import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { resolveTheme } from "../src/acenta/theme";

type RGBA = { r: number; g: number; b: number; a: number };

function parseColor(raw: string): RGBA {
  const value = raw.trim().toLowerCase();
  if (value.startsWith("#")) {
    const hex = value.slice(1);
    if (hex.length === 3) {
      return {
        r: parseInt(hex[0] + hex[0], 16),
        g: parseInt(hex[1] + hex[1], 16),
        b: parseInt(hex[2] + hex[2], 16),
        a: 1,
      };
    }
    if (hex.length === 6) {
      return {
        r: parseInt(hex.slice(0, 2), 16),
        g: parseInt(hex.slice(2, 4), 16),
        b: parseInt(hex.slice(4, 6), 16),
        a: 1,
      };
    }
  }
  const rgba = value.match(
    /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/,
  );
  if (rgba) {
    return {
      r: Number(rgba[1]),
      g: Number(rgba[2]),
      b: Number(rgba[3]),
      a: rgba[4] !== undefined ? Number(rgba[4]) : 1,
    };
  }
  throw new Error(`Unsupported color token value: ${raw}`);
}

function composite(fg: RGBA, bg: RGBA): RGBA {
  const a = fg.a;
  return {
    r: Math.round(fg.r * a + bg.r * (1 - a)),
    g: Math.round(fg.g * a + bg.g * (1 - a)),
    b: Math.round(fg.b * a + bg.b * (1 - a)),
    a: 1,
  };
}

function relativeLuminance({ r, g, b }: RGBA): number {
  const linear = [r, g, b].map((channel) => {
    const c = channel / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatio(fg: RGBA, bg: RGBA): number {
  const effectiveFg = fg.a < 1 ? composite(fg, bg) : fg;
  const l1 = relativeLuminance(effectiveFg);
  const l2 = relativeLuminance(bg);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function extractBlock(css: string, selectorPrefix: string): Record<string, string> {
  const start = css.indexOf(selectorPrefix);
  expect(start).toBeGreaterThanOrEqual(0);
  const braceStart = css.indexOf("{", start);
  let depth = 0;
  let end = braceStart;
  for (let i = braceStart; i < css.length; i++) {
    if (css[i] === "{") depth++;
    else if (css[i] === "}") {
      depth--;
      if (depth === 0) {
        end = i;
        break;
      }
    }
  }
  const body = css.slice(braceStart + 1, end);
  const tokens: Record<string, string> = {};
  for (const match of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    tokens[match[1]] = match[2].trim();
  }
  return tokens;
}

describe("Barro design tokens (spec 0017)", () => {
  const css = readFileSync(
    new URL("../src/acenta/tokens.css", import.meta.url),
    "utf8",
  );
  const dark = extractBlock(css, ':root,\n:root[data-theme="dark"]');
  const light = extractBlock(css, ':root[data-theme="light"]');

  it("registers Inter Variable and Instrument Serif locally and includes accessibility media queries", () => {
    expect(css).toContain('url("/acenta/fonts/InterVariable.woff2")');
    expect(css).toContain('url("/acenta/fonts/InstrumentSerif-Regular.ttf")');
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
    expect(css).toContain("@media (prefers-reduced-transparency: reduce)");
    expect(css).toContain("@media (prefers-contrast: more)");
  });

  it("matches exact Barro dark and light core tokens", () => {
    expect(dark["--canvas"]).toBe("#141312");
    expect(dark["--surface"]).toBe("#1f1d1b");
    expect(dark["--ink"]).toBe("#f3efe8");
    expect(dark["--ink-3"]).toBe("#a39c91");
    expect(dark["--clay"]).toBe("#d4806a");
    expect(dark["--sage"]).toBe("#6fae8e");
    expect(dark["--danger"]).toBe("#e46c5d");
    expect(dark["--ochre"]).toBe("#e0a944");
    expect(dark["--on-solid"]).toBe("#1a1210");

    expect(light["--canvas"]).toBe("#f6f4ef");
    expect(light["--surface"]).toBe("#fffefc");
    expect(light["--ink"]).toBe("#1c1b19");
    expect(light["--ink-3"]).toBe("#6f6a61");
    expect(light["--clay"]).toBe("#964e3b");
    expect(light["--sage"]).toBe("#3d6b59");
    expect(light["--danger"]).toBe("#a8281c");
    expect(light["--ochre"]).toBe("#c48a1e");
    expect(light["--on-solid"]).toBe("#ffffff");
  });

  for (const [modeName, tokens] of [
    ["dark", dark],
    ["light", light],
  ] as const) {
    it(`los textos más tenues se leen en ${modeName}`, () => {
      for (const ground of ["--surface", "--sunken", "--canvas"])
        expect(contrastRatio(parseColor(tokens["--ink-4"]!), parseColor(tokens[ground]!)), ground).toBeGreaterThanOrEqual(4.5);
    });

    it(`meets WCAG AA contrast (4.5:1 text, 3:1 controls) in ${modeName} mode`, () => {
      const canvas = parseColor(tokens["--canvas"]);
      const surface = parseColor(tokens["--surface"]);
      const sunken = parseColor(tokens["--sunken"]);

      // Text pairs >= 4.5:1
      const textPairs: Array<[string, RGBA, RGBA]> = [
        ["--ink on --canvas", parseColor(tokens["--ink"]), canvas],
        ["--ink on --surface", parseColor(tokens["--ink"]), surface],
        ["--ink on --sunken", parseColor(tokens["--ink"]), sunken],
        ["--ink-2 on --canvas", parseColor(tokens["--ink-2"]), canvas],
        ["--ink-2 on --surface", parseColor(tokens["--ink-2"]), surface],
        ["--ink-3 on --canvas", parseColor(tokens["--ink-3"]), canvas],
        ["--ink-3 on --surface", parseColor(tokens["--ink-3"]), surface],
        [
          "--on-solid on --clay",
          parseColor(tokens["--on-solid"]),
          parseColor(tokens["--clay"]),
        ],
        [
          "--on-solid on --sage",
          parseColor(tokens["--on-solid"]),
          parseColor(tokens["--sage"]),
        ],
        [
          "--on-solid on --danger",
          parseColor(tokens["--on-solid"]),
          parseColor(tokens["--danger"]),
        ],
        [
          "--clay-ink on --clay-soft over --surface",
          parseColor(tokens["--clay-ink"]),
          composite(parseColor(tokens["--clay-soft"]), surface),
        ],
        [
          "--sage-ink on --sage-bg over --surface",
          parseColor(tokens["--sage-ink"]),
          composite(parseColor(tokens["--sage-bg"]), surface),
        ],
        [
          "--danger-ink on --danger-bg over --surface",
          parseColor(tokens["--danger-ink"]),
          composite(parseColor(tokens["--danger-bg"]), surface),
        ],
        [
          "--ochre-ink on --ochre-bg over --surface",
          parseColor(tokens["--ochre-ink"]),
          composite(parseColor(tokens["--ochre-bg"]), surface),
        ],
      ];

      for (const [label, fg, bg] of textPairs) {
        const ratio = contrastRatio(fg, bg);
        expect(ratio, `${modeName}: ${label} contrast ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(4.5);
      }

      // Interactive control & accent pairs >= 3.0:1
      const controlPairs: Array<[string, RGBA, RGBA]> = [
        ["--clay on --surface", parseColor(tokens["--clay"]), surface],
        ["--clay on --canvas", parseColor(tokens["--clay"]), canvas],
        ["--sage on --surface", parseColor(tokens["--sage"]), surface],
        ["--danger on --surface", parseColor(tokens["--danger"]), surface],
        [
          "--ochre-ink on --surface",
          parseColor(tokens["--ochre-ink"]),
          surface,
        ],
      ];

      for (const [label, fg, bg] of controlPairs) {
        const ratio = contrastRatio(fg, bg);
        expect(ratio, `${modeName}: ${label} contrast ${ratio.toFixed(2)}:1`).toBeGreaterThanOrEqual(3.0);
      }
    });
  }

  it("resolves dark, light and system appearance preferences", () => {
    expect(resolveTheme("dark", false)).toBe("dark");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
  });
});
