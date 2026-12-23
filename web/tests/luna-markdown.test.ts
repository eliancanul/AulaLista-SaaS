import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { turnDocuments } from "../src/acenta/agent-chat-controller";
import { TurnDocumentCard, TurnDocumentCards, TurnPdfLink } from "../src/acenta/luna/TurnDocument";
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
    expect(parseBlocks("3. tres\n4. cuatro")[0]).toMatchObject({ kind: "list", items: [{ ordered: true, number: 3 }, { number: 4 }] });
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

describe("tiempo acotado con texto adverso", () => {
  const n = 60_000;
  it.each([
    ["título con espacios", "# a" + " ".repeat(n) + "x"],
    ["separador de tabla", "a|b\n" + " ".repeat(n) + "x"],
    ["líneas en blanco", "\n".repeat(n) + "x"],
    ["almohadillas", "# " + "#".repeat(n) + "x"],
    ["corchetes", "[".repeat(n)],
    ["negritas sin cerrar", "__a ".repeat(n / 4)],
    ["fórmulas sin cerrar", "\\(".repeat(n / 2)],
  ])("%s", (_name, text) => {
    const started = performance.now();
    isExportableReply(text);
    render(text);
    expect(performance.now() - started).toBeLessThan(3000);
  });
});

describe("numeración de ejercicios", () => {
  it("keeps the number written by the model across blank lines and sublists", () => {
    expect(render("1. a\n\n2. b\n\n3. c")).toContain('<li value="3">c</li>');
    expect(render("1. Lee\n   - sub1\n   - sub2\n2. Resuelve\n3. Fin")).toBe(
      '<div class="luna-md"><ol><li value="1">Lee<ul><li>sub1</li><li>sub2</li></ul></li><li value="2">Resuelve</li><li value="3">Fin</li></ol></div>',
    );
    expect(render("1. a\n5. b")).toContain('<li value="5">b</li>');
  });
});

describe("casos límite", () => {
  it("unescapes pipes in cells", () => {
    expect(render("| a\\|b | c |\n|---|---|")).toContain(">a|b</th>");
  });

  it("does not read $$ money as a formula", () => {
    expect(render("Usa $$50 y $$60")).toContain("Usa $$50 y $$60");
    expect(render("$$3 \\times 4$$")).toContain("3 × 4");
  });

  it("supports emphasis nested inside bold", () => {
    expect(render("**uno *dos* tres**")).toContain("<strong>uno <em>dos</em> tres</strong>");
  });

  it("leaves LaTeX inside code untouched and normalizes multi-line formulas", () => {
    expect(render("```\n\\frac{1}{2}\n```")).toContain("\\frac{1}{2}");
    expect(render("`\\times`")).toContain("<code>\\times</code>");
    expect(render("\\[\n\\frac{1}{2}\n\\]")).toContain("<p>1/2</p>");
  });

  it("names each table by its columns", () => {
    expect(render("| Sesión | Inicio |\n|---|---|")).toContain('aria-label="Tabla: Sesión, Inicio"');
  });
});

describe("TurnDocument", () => {
  const api = { session: { scopeId: "s1" } } as never;
  const onOpen = () => {};
  const document = { id: "d1", filename: "Planeación de fracciones.pdf", page_count: 3, revoked: false };

  it("muestra el PDF guardado con sus dos acciones", () => {
    const html = renderToStaticMarkup(createElement(TurnDocumentCard, { api, document, onOpen }));
    expect(html).toContain("<strong>Planeación de fracciones</strong>");
    expect(html).toContain("3 páginas");
    expect(html).toContain("Guardado en Documentos");
    expect(html).toContain(">Abrir</button>");
    expect(html).toContain('href="/scopes/s1/documents/d1/file?download=true" download=""');
  });

  it("muestra y abre también las hojas y las respuestas del turno", () => {
    const sheets = { id: "d2", filename: "Hojas - Conteo.pdf", page_count: 2, revoked: false };
    const answers = { id: "d3", filename: "Respuestas - Conteo.pdf", page_count: 2, revoked: false };
    const documents = turnDocuments({ document, documents: [document, sheets, answers] });
    const html = renderToStaticMarkup(createElement(TurnDocumentCards, { api, documents, onOpen }));
    expect(html.match(/>Abrir<\/button>/g)).toHaveLength(3);
    expect(html).toContain("<strong>Hojas - Conteo</strong>");
    expect(html).toContain('href="/scopes/s1/documents/d3/file?download=true"');
  });

  it("un turno anterior sólo trae su documento", () => {
    expect(turnDocuments({ document })).toEqual([document]);
    expect(turnDocuments({ document: null, documents: [] })).toEqual([]);
  });

  it("un documento eliminado no ofrece abrirlo", () => {
    const html = renderToStaticMarkup(
      createElement(TurnDocumentCard, { api, document: { ...document, revoked: true }, onOpen }),
    );
    expect(html).toContain("Lo eliminaste de Documentos");
    expect(html).not.toMatch(/href=|<button/);
  });

  it("una respuesta anterior sólo se abre como PDF", () => {
    const html = renderToStaticMarkup(
      createElement(TurnPdfLink, { api, channelKey: "orchestrator:g", turnNumber: 2, onOpen }),
    );
    expect(html).toContain(">Abrir PDF</button>");
  });
});

// La misma tabla la recorre tests/test_pdf_markdown_unit.py.
const cases = JSON.parse(readFileSync(new URL("./luna-markdown-cases.json", import.meta.url), "utf8")) as {
  math: [string, string][];
  blocks: [string, string[]][];
};

const summary = (markdown: string) =>
  parseBlocks(markdown).flatMap((block) =>
    block.kind === "list" ? block.items.map((i) => `${i.ordered ? `${i.number}.` : "•"} ${i.text}`) : [block.kind],
  );

describe("tabla compartida con el PDF", () => {
  it.each(cases.math)("fórmula %j", (source, expected) => {
    expect(normalizeMath(source)).toBe(expected);
  });

  it.each(cases.blocks)("bloques %j", (source, expected) => {
    expect(summary(source)).toEqual(expected);
  });

  it("paints continuation lines as line breaks inside the item", () => {
    expect(render("1. Resuelve:\n   a) uno\n   b) dos")).toContain('<li value="1">Resuelve:<br/>a) uno<br/>b) dos</li>');
  });

  it("honours <br> only in cells and drops escape backslashes", () => {
    expect(render("| A |\n|---|\n| uno<br>dos |")).toContain("<td>uno<br/>dos</td>");
    expect(render("a<br>b")).toContain("a&lt;br&gt;b");
    expect(render("3 \\* 4 \\* 5")).toContain("<p>3 * 4 * 5</p>");
    expect(render("`c\\*`")).toContain("<code>c\\*</code>");
  });
});

describe("saltos en celdas", () => {
  it("caps line breaks per cell like the PDF", () => {
    const html = render(`| A |\n|---|\n| ${"a<br>".repeat(60)}**b<br>c** |`);
    expect(html.match(/<br\/>/g)).toHaveLength(40);
    expect(html).not.toContain("&lt;br");
  });
});

describe("fracciones con llaves adversas", () => {
  it.each([
    "\\frac{".repeat(5000),
    "\\frac{" + "{".repeat(32000),
    "\\frac{" + "{}".repeat(16000),
    "\\frac{1}{".repeat(3200),
  ])("caso %#", (text) => {
    const started = performance.now();
    normalizeMath(text);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
