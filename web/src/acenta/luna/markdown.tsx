/**
 * Markdown de las respuestas de Luna → elementos React.
 *
 * Sólo cubre lo que escribe el modelo (títulos, párrafos, listas, tablas,
 * citas, separadores, negritas/cursivas, código y fórmulas sencillas). No usa
 * innerHTML: todo el texto llega como nodos de texto de React.
 *
 * Las expresiones regulares corren sobre texto del modelo en cada pintado:
 * deben ser lineales o llevar tope.
 */
import { Fragment, type ReactNode } from "react";

const LATEX_SYMBOLS: Record<string, string> = {
  "\\square": "□",
  "\\Box": "□",
  "\\times": "×",
  "\\div": "÷",
  "\\cdot": "·",
  "\\leq": "≤",
  "\\le": "≤",
  "\\geq": "≥",
  "\\ge": "≥",
  "\\neq": "≠",
  "\\ne": "≠",
  "\\approx": "≈",
  "\\pm": "±",
  "\\rightarrow": "→",
  "\\to": "→",
  "\\ldots": "…",
  "\\dots": "…",
  "\\%": "%",
  "\\$": "$",
  "\\quad": " ",
  "\\qquad": " ",
  "\\,": " ",
  "\\;": " ",
  "\\!": "",
  "\\left": "",
  "\\right": "",
};
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SYMBOL_RE = new RegExp(
  Object.keys(LATEX_SYMBOLS)
    .sort((a, b) => b.length - a.length)
    .map((k) => escapeRe(k) + (/[A-Za-z]$/.test(k) ? "(?![A-Za-z])" : ""))
    .join("|"),
  "g",
);
// Admite un nivel de llaves («x^{2}»). No cruza otra fracción: la interior va primero.
const PART = String.raw`\{((?:[^{}\\]|\\(?![dt]?frac)|\{[^{}]*\})*)\}`;
const FRAC_RE = new RegExp(String.raw`\\[dt]?frac\s*${PART}\s*${PART}`, "g");
const WRAPPED_RE = /^\([^()]*\)$/;
// «1/2x» se leería como un medio de x: el producto de abajo va entre paréntesis.
const PRODUCT_RE = /[0-9]\s*[A-Za-z(√□\\]|\)\s*\(/;
const SCRIPT_RE = /([\^_])\{([^{}]*)\}/g;
const SQRT_RE = new RegExp(String.raw`\\sqrt\s*${PART}`, "g");
const ROOT_RE = /^(?:[0-9]+|[A-Za-z])$/;
// Numerador o denominador que necesita paréntesis al escribirse con «/».
const OPERATOR_RE = /[-+*/=<>×÷·±−≤≥≠≈→]/;
const TEXT_RE = /\\(?:text|mathrm|textbf|mathbf)\s*\{([^{}]*)\}/g;
// El `(?!\d)` deja «$$50 y $$60» como dinero.
const MATH_DELIMS_RE = /\\\(([\s\S]{1,1000}?)\\\)|\\\[([\s\S]{1,1000}?)\\\]|\$\$([\s\S]{1,1000}?)\$\$(?!\d)/g;

function grouped(raw: string, needed: boolean): string {
  const part = raw.trim();
  return needed && !WRAPPED_RE.test(part) ? `(${part})` : part;
}

function fraction(_m: string, num: string, den: string, offset: number, source: string): string {
  const a = grouped(num, OPERATOR_RE.test(num));
  const b = grouped(den, OPERATOR_RE.test(den) || PRODUCT_RE.test(den));
  // «2\frac{1}{2}» es un número mixto: «2 1/2», nunca «21/2».
  const mixed = offset > 0 && /[0-9}]/.test(source[offset - 1]);
  return `${mixed ? " " : ""}${a}/${b}`;
}

function plainMath(expr: string): string {
  // Los símbolos van antes: los operadores deciden los paréntesis, y «\times» debe leerse
  // antes de que un \text vecino le pegue sus letras.
  let out = expr.replace(SYMBOL_RE, (m) => LATEX_SYMBOLS[m] ?? m).replace(TEXT_RE, "$1");
  for (let i = 0; i < 4; i++) {
    // Fracciones y raíces anidadas sencillas.
    out = out.replace(FRAC_RE, fraction).replace(SQRT_RE, (_m, part: string) => `√${grouped(part, !ROOT_RE.test(part.trim()))}`);
  }
  return out.replace(SCRIPT_RE, (_m, sign: string, part: string) => sign + grouped(part, OPERATOR_RE.test(part)));
}

/** Convierte LaTeX sencillo (\frac, \square, \times…) en texto legible. */
export function normalizeMath(text: string): string {
  const out = text.replace(MATH_DELIMS_RE, (_m, a, b, c, offset: number, source: string) => {
    const expr = String(a ?? b ?? c ?? "").trim();
    const clean = plainMath(expr).replace(/[{}]/g, "").trim();
    const isFraction = /^\\[dt]?frac/.test(expr);
    const before = source.slice(Math.max(offset - 2, 0), offset);
    // Ni «2» seguido de una fracción ni dos fórmulas pegadas se funden.
    const glued =
      (isFraction && /[0-9}]$/.test(before)) ||
      (["\\)", "\\]", "$$"].includes(before) && (isFraction || /^[0-9]/.test(clean)));
    return glued ? ` ${clean}` : clean;
  });
  return out.includes("\\") ? plainMath(out) : out;
}

/** Normaliza las fórmulas (aunque ocupen varias líneas), salvo en el código. */
function normalizeOutsideCode(markdown: string): string {
  const out: string[] = [];
  let prose: string[] = [];
  let fenced = false;
  const flush = () => {
    if (!prose.length) return;
    const parts = prose.join("\n").split(/(`[^`]*`)/);
    out.push(parts.map((part, i) => (i % 2 ? part : normalizeMath(part))).join(""));
    prose = [];
  };
  for (const line of markdown.replace(/\r\n/g, "\n").split("\n")) {
    const fence = line.trim().startsWith("```");
    if (fence || fenced) {
      flush();
      out.push(line);
      fenced = fenced !== fence;
    } else prose.push(line);
  }
  flush();
  return out.join("\n");
}

// --- En línea

const INLINE_RE =
  // Los guiones bajos sólo marcan énfasis alrededor de letras: «_/4» es un espacio en blanco.
  /(`[^`]+`)|(\*\*.{1,500}?\*\*(?!\*)|__(?=\p{L})[^_]+?(?<=\p{L})__)|((?<![\w*])\*(?!\s)[^*]+?(?<!\s)\*(?!\w)|(?<![\w_])_(?=\p{L})[^_\n]+?(?<=\p{L})_(?![\w_]))|(\[[^[\]]+\]\(https?:\/\/[^)\s"'<>]{1,2000}\))|\\([*_`#|])/gu;
// «<br>» sólo se respeta en celdas de tabla.
const BR_RE = /<br\s{0,5}\/?>/i;
// Igual que en el PDF: los saltos que pasan del tope son espacios.
const MAX_CELL_BREAKS = 40;

function renderInline(text: string, keyBase = "i", cell?: { breaks: number }): ReactNode[] {
  const out: ReactNode[] = [];
  const plain = (part: string) => {
    if (!cell) return void out.push(part);
    part.split(BR_RE).forEach((piece, i) => {
      if (i) out.push(cell.breaks++ < MAX_CELL_BREAKS ? <br key={`${keyBase}-br${out.length}`} /> : " ");
      if (piece) out.push(piece);
    });
  };
  let last = 0;
  let n = 0;
  for (const m of text.matchAll(INLINE_RE)) {
    const idx = m.index ?? 0;
    if (idx > last) plain(text.slice(last, idx));
    const key = `${keyBase}-${n++}`;
    const [whole, code, bold, italic, link, escaped] = m;
    if (code) out.push(<code key={key}>{code.slice(1, -1)}</code>);
    else if (bold) out.push(<strong key={key}>{renderInline(bold.slice(2, -2), key, cell)}</strong>);
    else if (italic) out.push(<em key={key}>{renderInline(italic.slice(1, -1), key, cell)}</em>);
    else if (escaped) out.push(escaped);
    else if (link) {
      const lm = /^\[([^[\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(link);
      out.push(
        lm ? (
          <a key={key} href={lm[2]} target="_blank" rel="noopener noreferrer">
            {renderInline(lm[1], key, cell)}
          </a>
        ) : (
          whole
        ),
      );
    }
    last = idx + whole.length;
  }
  if (last < text.length) plain(text.slice(last));
  return out;
}

function renderLines(lines: string[], keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  // En el chat cada salto de línea del modelo es intencional: se respeta.
  lines.forEach((raw, idx) => {
    out.push(<Fragment key={`${keyBase}-${idx}`}>{renderInline(raw.replace(/\\$/, "").trim(), `${keyBase}-${idx}`)}</Fragment>);
    if (idx < lines.length - 1) out.push(<br key={`${keyBase}-br-${idx}`} />);
  });
  return out;
}

// --- Bloques

type Item = { level: number; ordered: boolean; number: number; text: string };

type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; lines: string[] }
  | { kind: "list"; items: Item[] }
  | { kind: "table"; rows: string[][] }
  | { kind: "quote"; lines: string[] }
  | { kind: "rule" }
  | { kind: "code"; lines: string[] };

const MAX_LIST_LEVEL = 6;
// Desde aquí el «número» suele ser un año («1810.»): se respeta.
const FIRST_YEAR_NUMBER = 1000;
const HEADING_RE = /^(#{1,6})\s+(\S.*)?$/;
const RULE_RE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const UL_RE = /^(\s*)[-*+•]\s+(\S.*)?$/;
const OL_RE = /^(\s*)(\d{1,9})[.)]\s+(\S.*)?$/;
// Se aplica a la línea sin espacios en los extremos.
const TABLE_SEP_RE = /^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?$/;

/** Quita los `#` de cierre («## Título ##»), sin tocar «C#». */
function headingText(raw: string): string {
  const text = raw.trimEnd();
  // Sin regex con `+$`: retrocede de forma cuadrática.
  let end = text.length;
  while (end > 0 && text[end - 1] === "#") end--;
  if (end === text.length || (end > 0 && !/\s/.test(text[end - 1]))) return text;
  return text.slice(0, end).trimEnd();
}

function listItem(line: string): Item | null {
  const um = UL_RE.exec(line);
  const om = um ? null : OL_RE.exec(line);
  const m = um ?? om;
  if (!m) return null;
  const level = Math.min(Math.floor(m[1].replace(/\t/g, "    ").length / 2), MAX_LIST_LEVEL);
  return { level, ordered: Boolean(om), number: om ? Number(om[2]) : 0, text: (om ? om[3] : m[2]) ?? "" };
}

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));
}

const isTableStart = (lines: string[], i: number) =>
  lines[i].includes("|") && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1].trim());

/**
 * «1. 1. 1.» se numera 1, 2, 3; los saltos escritos («1.», «5.») se respetan.
 * La cuenta sigue entre listas separadas sólo por líneas en blanco.
 */
function numberLists(blocks: Block[]): void {
  const last = new Map<number, { written: number; shown: number; renumbered: boolean }>(); // por nivel
  for (const block of blocks) {
    if (block.kind !== "list") {
      last.clear();
      continue;
    }
    for (const item of block.items) {
      for (const level of [...last.keys()]) if (level > item.level) last.delete(level);
      if (!item.ordered) continue;
      const written = item.number;
      const previous = last.get(item.level);
      let renumbered = false;
      if (previous && written < FIRST_YEAR_NUMBER) {
        renumbered = previous.renumbered;
        if (written === previous.written || (renumbered && written <= previous.shown)) {
          item.number = previous.shown + 1;
          renumbered = true;
        }
      }
      last.set(item.level, { written, shown: item.number, renumbered });
    }
  }
}

export function parseBlocks(markdown: string): Block[] {
  const lines = normalizeOutsideCode(markdown).split("\n");
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const t = line.trim();
    if (!t) {
      i++;
      continue;
    }
    if (t.startsWith("```")) {
      const code: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) code.push(lines[i++]);
      i++;
      blocks.push({ kind: "code", lines: code });
      continue;
    }
    const h = HEADING_RE.exec(t);
    if (h) {
      blocks.push({ kind: "heading", level: h[1].length, text: headingText(h[2] ?? "") });
      i++;
      continue;
    }
    if (RULE_RE.test(t)) {
      blocks.push({ kind: "rule" });
      i++;
      continue;
    }
    if (isTableStart(lines, i)) {
      const rows = [splitRow(t)];
      i += 2;
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(splitRow(lines[i++]));
      blocks.push({ kind: "table", rows });
      continue;
    }
    if (t.startsWith(">")) {
      const q: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) q.push(lines[i++].trim().slice(1).trimStart());
      blocks.push({ kind: "quote", lines: q });
      continue;
    }
    if (listItem(line)) {
      const items: Item[] = [];
      while (i < lines.length) {
        const cur = lines[i];
        const item = listItem(cur);
        if (item) items.push(item);
        else if (/^[ \t]/.test(cur) && cur.trim() && !cur.trim().startsWith("```") && !isTableStart(lines, i))
          items[items.length - 1].text += `\n${cur.trim()}`;
        else break;
        i++;
      }
      blocks.push({ kind: "list", items });
      continue;
    }
    const para: string[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      const cs = cur.trim();
      if (
        !cs ||
        HEADING_RE.test(cs) ||
        RULE_RE.test(cs) ||
        cs.startsWith("```") ||
        cs.startsWith(">") ||
        listItem(cur) ||
        isTableStart(lines, i)
      )
        break;
      para.push(cur);
      i++;
    }
    blocks.push({ kind: "paragraph", lines: para });
  }
  numberLists(blocks);
  return blocks;
}

/** Listas anidadas; cada elemento ordenado conserva el número que escribió el modelo. */
function renderList(items: Item[], key: string): ReactNode[] {
  const lists: { ordered: boolean; nodes: ReactNode[] }[] = [];
  let i = 0;
  while (i < items.length) {
    const item = items[i];
    let next = i + 1;
    while (next < items.length && items[next].level > item.level) next++;
    const itemKey = `${key}-${i}`;
    let list = lists[lists.length - 1];
    if (!list || list.ordered !== item.ordered) lists.push((list = { ordered: item.ordered, nodes: [] }));
    list.nodes.push(
      <li key={itemKey} value={item.ordered ? item.number : undefined}>
        {renderLines(item.text.split("\n"), itemKey)}
        {next > i + 1 && renderList(items.slice(i + 1, next), itemKey)}
      </li>,
    );
    i = next;
  }
  return lists.map(({ ordered, nodes }, idx) => {
    const Tag = ordered ? "ol" : "ul";
    return <Tag key={`${key}-l${idx}`}>{nodes}</Tag>;
  });
}

export function LunaMarkdown({ text }: { text: string }) {
  const blocks = parseBlocks(text);
  return (
    <div className="luna-md">
      {blocks.map((block, idx) => {
        const key = `b${idx}`;
        switch (block.kind) {
          case "heading": {
            // Los títulos del modelo bajan un nivel: el h2 de la tarjeta ya es «Luna».
            const level = Math.min(block.level + 2, 6);
            const Tag = `h${level}` as "h3" | "h4" | "h5" | "h6";
            return <Tag key={key} className={`luna-md-h${Math.min(block.level, 3)}`}>{renderInline(block.text, key)}</Tag>;
          }
          case "paragraph":
            return <p key={key}>{renderLines(block.lines, key)}</p>;
          case "list":
            return <Fragment key={key}>{renderList(block.items, key)}</Fragment>;
          case "table": {
            const [head, ...body] = block.rows;
            const width = Math.max(...block.rows.map((r) => r.length));
            const pad = (r: string[]) => [...r, ...Array(width - r.length).fill("")];
            return (
              <div key={key} className="luna-md-table" role="region" aria-label={`Tabla: ${head.join(", ")}`} tabIndex={0}>
                <table>
                  <thead>
                    <tr>{pad(head).map((c, j) => <th key={j} scope="col">{renderInline(c, `${key}-h${j}`, { breaks: 0 })}</th>)}</tr>
                  </thead>
                  <tbody>
                    {body.map((row, r) => (
                      <tr key={r}>{pad(row).map((c, j) => <td key={j}>{renderInline(c, `${key}-${r}-${j}`, { breaks: 0 })}</td>)}</tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          }
          case "quote":
            return <blockquote key={key}>{renderLines(block.lines, key)}</blockquote>;
          case "rule":
            return <hr key={key} />;
          case "code":
            return <pre key={key}><code>{block.lines.join("\n")}</code></pre>;
        }
      })}
    </div>
  );
}

/** Una respuesta «de material» (planeación, actividad…) merece botones de exportar. */
export function isExportableReply(text: string): boolean {
  const isTableRow = (line: string) => {
    const t = line.trim();
    return t.length > 1 && t.startsWith("|") && t.endsWith("|");
  };
  return text.length >= 400 || /^#{1,3}\s/m.test(text) || text.split("\n").some(isTableRow);
}
