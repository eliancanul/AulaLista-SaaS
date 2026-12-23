import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { LunaMarkdown, isExportableReply, normalizeMath, parseBlocks } from "../src/acenta/luna/markdown";

const render = (text: string) => renderToStaticMarkup(createElement(LunaMarkdown, { text }));

describe("normalizeMath", () => {
  it("turns simple LaTeX into readable text", () => {
    expect(normalizeMath(String.raw`\(\frac{1}{3} = \frac{\square}{6}\)`)).toBe("1/3 = □/6");
    expect(normalizeMath(String.raw`\(3 \times 4 \div 2\)`)).toBe("3 × 4 ÷ 2");
    expect(normalizeMath(String.raw`\(1/2\), \(2/4\)`)).toBe("1/2, 2/4");
  });

  it("leaves money amounts alone", () => {
    expect(normalizeMath("Cuesta $50 y $20")).toBe("Cuesta $50 y $20");
  });
});

describe("LunaMarkdown", () => {
  it("renders headings, bold, lists and tables instead of raw markers", () => {
    const html = render(
      [
        "# Planeación semanal",
        "",
        "**Grado:** 4.º  ",
        "**Duración:** 5 sesiones",
        "",
        "- Uno",
        "- Dos",
        "",
        "| Sesión | Inicio |",
        "|---|---|",
        "| **1** | Mostrar \\(1/2\\) |",
      ].join("\n"),
    );
    expect(html).toContain("<h3");
    expect(html).toContain("Planeación semanal");
    expect(html).toContain("<strong>Grado:</strong>");
    expect(html).toContain("<br/>");
    expect(html).toContain("<li>Uno</li>");
    expect(html).toContain("<th scope=\"col\">Sesión</th>");
    expect(html).toContain("<td><strong>1</strong></td>");
    expect(html).toContain("Mostrar 1/2");
    expect(html).not.toContain("**");
    expect(html).not.toContain("|---|");
    expect(html).not.toContain("\\(");
  });

  it("escapes model text instead of injecting markup", () => {
    const html = render('<img src=x onerror="alert(1)"> **hola**');
    expect(html).not.toContain("<img");
    expect(html).toContain("&lt;img");
    expect(html).toContain("<strong>hola</strong>");
  });

  it("only links http(s) URLs", () => {
    expect(render("[sep](https://www.gob.mx/sep)")).toContain('href="https://www.gob.mx/sep"');
    expect(render("[x](javascript:alert(1))")).not.toContain("href=");
  });

  it("keeps ordered list numbering and short replies as one paragraph", () => {
    expect(parseBlocks("3. tres\n4. cuatro")[0]).toMatchObject({ kind: "list", ordered: true, start: 3 });
    expect(render("Hola, ¿en qué te ayudo?")).toBe('<div class="luna-md"><p>Hola, ¿en qué te ayudo?</p></div>');
  });
});

describe("isExportableReply", () => {
  it("offers export for material, not for short chat replies", () => {
    expect(isExportableReply("Listo, anoté la falta.")).toBe(false);
    expect(isExportableReply("# Planeación\n\nTexto")).toBe(true);
    expect(isExportableReply("x".repeat(500))).toBe(true);
  });
});

describe("blanks with underscores", () => {
  it("keeps fill-in blanks literal and still supports _énfasis_", () => {
    const html = render("Completar: “1/2 es equivalente a _/4 y a _/8”. Y ___ aquí. Esto es _clave_.");
    expect(html).toContain("a _/4 y a _/8");
    expect(html).toContain("___ aquí");
    expect(html).toContain("<em>clave</em>");
    expect(html).not.toContain("<strong>");
  });
});
