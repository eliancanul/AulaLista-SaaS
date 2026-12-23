/**
 * Markdown de las respuestas de Luna → elementos React.
 *
 * Sólo cubre lo que escribe el modelo (títulos, párrafos, listas, tablas,
 * citas, separadores, negritas/cursivas, código y fórmulas sencillas). No usa
 * innerHTML: todo el texto llega como nodos de texto de React.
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
const FRAC_RE = /\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g;
const TEXT_RE = /\\(?:text|mathrm|textbf|mathbf)\s*\{([^{}]*)\}/g;
const MATH_DELIMS_RE = /\\\(([\s\S]+?)\\\)|\\\[([\s\S]+?)\\\]|\$\$([\s\S]+?)\$\$/g;

/** Convierte LaTeX sencillo (\frac, \square, \times…) en texto legible. */
export function normalizeMath(text: string): string {
  const clean = (expr: string) => {
    for (let i = 0; i < 4; i++) expr = expr.replace(FRAC_RE, "$1/$2");
    expr = expr.replace(TEXT_RE, "$1").replace(SYMBOL_RE, (m) => LATEX_SYMBOLS[m] ?? m);
    return expr.replace(/[{}]/g, "").trim();
  };
  let out = text.replace(MATH_DELIMS_RE, (_m, a, b, c) => clean(a ?? b ?? c ?? ""));
  if (out.includes("\\")) {
    out = out.replace(FRAC_RE, "$1/$2").replace(SYMBOL_RE, (m) => LATEX_SYMBOLS[m] ?? m);
  }
  return out;
}

// --- En línea

const INLINE_RE =
  // Los guiones bajos sólo marcan énfasis alrededor de letras: «_/4» es un espacio en blanco.
  /(`[^`]+`)|(\*\*[^*]+?\*\*|__(?=\p{L})[^_]+?(?<=\p{L})__)|((?<![\w*])\*(?!\s)[^*]+?(?<!\s)\*(?!\w)|(?<![\w_])_(?=\p{L})[^_\n]+?(?<=\p{L})_(?![\w_]))|(\[[^\]]+\]\(https?:\/\/[^)\s]+\))/gu;

function renderInline(text: string, keyBase = "i"): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let n = 0;
  for (const m of text.matchAll(INLINE_RE)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push(text.slice(last, idx));
    const key = `${keyBase}-${n++}`;
    const [whole, code, bold, italic, link] = m;
    if (code) out.push(<code key={key}>{code.slice(1, -1)}</code>);
    else if (bold) out.push(<strong key={key}>{renderInline(bold.slice(2, -2), key)}</strong>);
    else if (italic) out.push(<em key={key}>{renderInline(italic.slice(1, -1), key)}</em>);
    else if (link) {
      const lm = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)$/.exec(link);
      out.push(
        lm ? (
          <a key={key} href={lm[2]} target="_blank" rel="noopener noreferrer">
            {lm[1]}
          </a>
        ) : (
          whole
        ),
      );
    }
    last = idx + whole.length;
  }
  if (last < text.length) out.push(text.slice(last));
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

type Block =
  | { kind: "heading"; level: number; text: string }
  | { kind: "paragraph"; lines: string[] }
  | { kind: "list"; ordered: boolean; start: number; items: { level: number; text: string }[] }
  | { kind: "table"; rows: string[][] }
  | { kind: "quote"; lines: string[] }
  | { kind: "rule" }
  | { kind: "code"; lines: string[] };

const HEADING_RE = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const RULE_RE = /^\s*([-*_])(\s*\1){2,}\s*$/;
const UL_RE = /^(\s*)[-*+•]\s+(.*)$/;
const OL_RE = /^(\s*)(\d+)[.)]\s+(.*)$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  return s.split(/(?<!\\)\|/).map((c) => c.trim());
}

const isTableStart = (lines: string[], i: number) =>
  lines[i].includes("|") && i + 1 < lines.length && TABLE_SEP_RE.test(lines[i + 1]);

export function parseBlocks(markdown: string): Block[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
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
      blocks.push({ kind: "heading", level: h[1].length, text: h[2] });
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
    if (UL_RE.test(line) || OL_RE.test(line)) {
      const first = OL_RE.exec(line);
      const items: { level: number; text: string }[] = [];
      while (i < lines.length) {
        const cur = lines[i];
        const um = UL_RE.exec(cur);
        const om = OL_RE.exec(cur);
        if (um) items.push({ level: Math.floor(um[1].replace(/\t/g, "    ").length / 2), text: um[2] });
        else if (om) items.push({ level: Math.floor(om[1].replace(/\t/g, "    ").length / 2), text: om[3] });
        else if (cur.trim() && items.length && /^[ \t]/.test(cur)) items[items.length - 1].text += ` ${cur.trim()}`;
        else break;
        i++;
      }
      blocks.push({ kind: "list", ordered: Boolean(first), start: first ? Number(first[2]) : 1, items });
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
        UL_RE.test(cur) ||
        OL_RE.test(cur) ||
        isTableStart(lines, i)
      )
        break;
      para.push(cur);
      i++;
    }
    blocks.push({ kind: "paragraph", lines: para });
  }
  return blocks;
}

function renderList(block: Extract<Block, { kind: "list" }>, key: string): ReactNode {
  const Tag = block.ordered ? "ol" : "ul";
  return (
    <Tag key={key} start={block.ordered && block.start !== 1 ? block.start : undefined}>
      {block.items.map((item, idx) => (
        <li key={`${key}-${idx}`} style={item.level ? { marginLeft: `${item.level * 1.1}em` } : undefined}>
          {renderInline(item.text, `${key}-${idx}`)}
        </li>
      ))}
    </Tag>
  );
}

export function LunaMarkdown({ text }: { text: string }) {
  const blocks = parseBlocks(normalizeMath(text));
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
            return renderList(block, key);
          case "table": {
            const [head, ...body] = block.rows;
            const width = Math.max(...block.rows.map((r) => r.length));
            const pad = (r: string[]) => [...r, ...Array(width - r.length).fill("")];
            return (
              <div key={key} className="luna-md-table" role="region" aria-label="Tabla" tabIndex={0}>
                <table>
                  <thead>
                    <tr>{pad(head).map((c, j) => <th key={j} scope="col">{renderInline(c, `${key}-h${j}`)}</th>)}</tr>
                  </thead>
                  <tbody>
                    {body.map((row, r) => (
                      <tr key={r}>{pad(row).map((c, j) => <td key={j}>{renderInline(c, `${key}-${r}-${j}`)}</td>)}</tr>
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
  return text.length >= 400 || /^#{1,3}\s/m.test(text) || /^\s*\|.*\|\s*$/m.test(text);
}
