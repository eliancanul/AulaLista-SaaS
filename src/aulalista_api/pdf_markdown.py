"""PDF tamaño Carta a partir de la respuesta en Markdown de Luna.

Sólo entiende el Markdown que produce el modelo (títulos, párrafos, listas,
tablas, citas, separadores, negritas/cursivas y fórmulas sencillas). El texto
se escapa antes de aplicar marcas: nada del modelo llega como markup crudo.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from datetime import datetime
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import inch
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    HRFlowable,
    KeepTogether,
    LayoutError,
    ListFlowable,
    ListItem,
    Paragraph,
    Preformatted,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

MAX_MARKDOWN_CHARS = 60_000
FONT_DIR = Path(__file__).parent / "static" / "acenta" / "fonts"
BODY = "AcentaSans"
BOLD = "AcentaSans-Semibold"
TITLE = "AcentaSerif"

INK = colors.HexColor("#1f1b18")
MUTED = colors.HexColor("#6b625b")
ACCENT = colors.HexColor("#c4664f")
RULE = colors.HexColor("#d9d2cb")
HEAD_BG = colors.HexColor("#f3ece6")


@lru_cache(maxsize=1)
def _fonts() -> dict[str, set[int]]:
    """Registra las fuentes de la marca y devuelve qué caracteres cubre cada una."""
    files = {
        BODY: "SourceSans3-Regular.ttf",
        BOLD: "SourceSans3-Semibold.ttf",
        TITLE: "InstrumentSerif-Regular.ttf",
    }
    coverage: dict[str, set[int]] = {}
    for name, filename in files.items():
        font = TTFont(name, str(FONT_DIR / filename))
        pdfmetrics.registerFont(font)
        coverage[name] = set(font.face.charToGlyph)
    pdfmetrics.registerFontFamily(
        BODY, normal=BODY, bold=BOLD, italic=BODY, boldItalic=BOLD
    )
    return coverage


# --- Fórmulas: el modelo a veces escribe LaTeX; se muestra como texto legible.

_LATEX_SYMBOLS = {
    r"\square": "□",
    r"\Box": "□",
    r"\times": "×",
    r"\div": "÷",
    r"\cdot": "·",
    r"\leq": "≤",
    r"\le": "≤",
    r"\geq": "≥",
    r"\ge": "≥",
    r"\neq": "≠",
    r"\ne": "≠",
    r"\approx": "≈",
    r"\pm": "±",
    r"\rightarrow": "→",
    r"\to": "→",
    r"\ldots": "…",
    r"\dots": "…",
    r"\%": "%",
    r"\$": "$",
    r"\quad": " ",
    r"\qquad": " ",
    r"\,": " ",
    r"\;": " ",
    r"\!": "",
    r"\left": "",
    r"\right": "",
}
_FRAC_RE = re.compile(r"\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}")
_TEXT_RE = re.compile(r"\\(?:text|mathrm|textbf|mathbf)\s*\{([^{}]*)\}")
_MATH_DELIMS_RE = re.compile(r"\\\((.+?)\\\)|\\\[(.+?)\\\]|\$\$(.+?)\$\$", re.DOTALL)
_SYMBOL_RE = re.compile(
    "|".join(
        re.escape(k) + (r"(?![A-Za-z])" if k[-1].isalpha() else "")
        for k in sorted(_LATEX_SYMBOLS, key=len, reverse=True)
    )
)


def normalize_math(text: str) -> str:
    def clean(expr: str) -> str:
        for _ in range(4):  # fracciones anidadas sencillas
            expr = _FRAC_RE.sub(r"\1/\2", expr)
        expr = _TEXT_RE.sub(r"\1", expr)
        expr = _SYMBOL_RE.sub(lambda m: _LATEX_SYMBOLS[m.group(0)], expr)
        return expr.replace("{", "").replace("}", "").strip()

    text = _MATH_DELIMS_RE.sub(
        lambda m: clean(next(g for g in m.groups() if g is not None)), text
    )
    if "\\" in text:
        text = _FRAC_RE.sub(r"\1/\2", text)
        text = _SYMBOL_RE.sub(lambda m: _LATEX_SYMBOLS[m.group(0)], text)
    return text


# --- Markdown en línea -> marcado de Paragraph de reportlab.

_CODE_RE = re.compile(r"`([^`]+)`")
# Guiones bajos sólo alrededor de letras: «_/4» es un espacio en blanco, no énfasis.
_BOLD_RE = re.compile(r"\*\*(.+?)\*\*|__(?=[^\W\d_])(.+?)(?<=[^\W\d_])__")
_ITALIC_RE = re.compile(
    r"(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\w)|(?<![\w_])_(?=[^\W\d_])([^_\n]+?)(?<=[^\W\d_])_(?![\w_])"
)
_LINK_RE = re.compile(r"\[([^\]]+)\]\((https?://[^)\s]+)\)")


def _drop_unsupported(text: str, font: str = BODY) -> str:
    covered = _fonts()[font]
    return "".join(ch for ch in text if ch in "\n\t" or ord(ch) in covered)


def inline(text: str) -> str:
    text = _drop_unsupported(normalize_math(text))
    text = escape(text)
    text = _LINK_RE.sub(
        lambda m: f'<link href="{m.group(2)}" color="#c4664f">{m.group(1)}</link>', text
    )
    text = _CODE_RE.sub(lambda m: f'<font name="Courier">{m.group(1)}</font>', text)
    text = _BOLD_RE.sub(lambda m: f"<b>{m.group(1) or m.group(2)}</b>", text)
    text = _ITALIC_RE.sub(
        lambda m: f'<font color="#4a423c">{m.group(1) or m.group(2)}</font>', text
    )
    return text


def _para(markup: str, style: ParagraphStyle) -> Paragraph:
    """Paragraph que nunca rompe el PDF: si el marcado queda mal anidado, va como texto."""
    try:
        return Paragraph(markup, style)
    except ValueError:
        plain = re.sub(r"<[^>]+>", "", markup.replace("<br/>", "\n"))
        return Paragraph(plain.replace("\n", "<br/>"), style)


# --- Bloques.


@dataclass
class Block:
    kind: str  # heading | paragraph | list | table | quote | rule | code
    level: int = 0
    lines: list[str] = field(default_factory=list)
    ordered: bool = False
    items: list[tuple[int, str]] = field(default_factory=list)
    rows: list[list[str]] = field(default_factory=list)


_HEADING_RE = re.compile(r"^(#{1,6})\s+(.*?)\s*#*\s*$")
_RULE_RE = re.compile(r"^\s*([-*_])(\s*\1){2,}\s*$")
_UL_RE = re.compile(r"^(\s*)[-*+•]\s+(.*)$")
_OL_RE = re.compile(r"^(\s*)(\d+)[.)]\s+(.*)$")
_TABLE_SEP_RE = re.compile(r"^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$")


def _split_row(line: str) -> list[str]:
    line = line.strip()
    if line.startswith("|"):
        line = line[1:]
    if line.endswith("|") and not line.endswith("\\|"):
        line = line[:-1]
    return [cell.strip() for cell in re.split(r"(?<!\\)\|", line)]


def parse_blocks(markdown: str) -> list[Block]:
    lines = markdown.replace("\r\n", "\n").split("\n")
    blocks: list[Block] = []
    i = 0
    while i < len(lines):
        line = lines[i]
        stripped = line.strip()
        if not stripped:
            i += 1
            continue
        if stripped.startswith("```"):
            code: list[str] = []
            i += 1
            while i < len(lines) and not lines[i].strip().startswith("```"):
                code.append(lines[i])
                i += 1
            blocks.append(Block("code", lines=code))
            i += 1
            continue
        if m := _HEADING_RE.match(stripped):
            blocks.append(Block("heading", level=len(m.group(1)), lines=[m.group(2)]))
            i += 1
            continue
        if _RULE_RE.match(stripped):
            blocks.append(Block("rule"))
            i += 1
            continue
        if "|" in stripped and i + 1 < len(lines) and _TABLE_SEP_RE.match(lines[i + 1]):
            rows = [_split_row(stripped)]
            i += 2
            while i < len(lines) and "|" in lines[i] and lines[i].strip():
                rows.append(_split_row(lines[i]))
                i += 1
            blocks.append(Block("table", rows=rows))
            continue
        if stripped.startswith(">"):
            quote: list[str] = []
            while i < len(lines) and lines[i].strip().startswith(">"):
                quote.append(lines[i].strip()[1:].lstrip())
                i += 1
            blocks.append(Block("quote", lines=quote))
            continue
        if _UL_RE.match(line) or _OL_RE.match(line):
            ordered = bool(_OL_RE.match(line))
            items: list[tuple[int, str]] = []
            while i < len(lines):
                cur = lines[i]
                if um := _UL_RE.match(cur):
                    items.append((len(um.group(1).expandtabs(4)) // 2, um.group(2)))
                elif om := _OL_RE.match(cur):
                    items.append((len(om.group(1).expandtabs(4)) // 2, om.group(3)))
                elif cur.strip() and items and cur.startswith((" ", "\t")):
                    level, text = items[-1]
                    items[-1] = (level, f"{text} {cur.strip()}")
                else:
                    break
                i += 1
            blocks.append(Block("list", ordered=ordered, items=items))
            continue
        para: list[str] = []
        while i < len(lines):
            cur = lines[i]
            cs = cur.strip()
            if (
                not cs
                or _HEADING_RE.match(cs)
                or _RULE_RE.match(cs)
                or cs.startswith(("```", ">"))
                or _UL_RE.match(cur)
                or _OL_RE.match(cur)
                or (
                    "|" in cs
                    and i + 1 < len(lines)
                    and _TABLE_SEP_RE.match(lines[i + 1])
                )
            ):
                break
            para.append(cur)
            i += 1
        blocks.append(Block("paragraph", lines=para))
    return blocks


def _paragraph_markup(lines: list[str]) -> str:
    # Igual que en el chat: cada salto de línea del modelo se respeta.
    return "<br/>".join(inline(raw.rstrip("\\").strip()) for raw in lines)


def _styles() -> dict[str, ParagraphStyle]:
    _fonts()
    base = ParagraphStyle(
        "body",
        fontName=BODY,
        fontSize=10.5,
        leading=14.5,
        textColor=INK,
        alignment=TA_LEFT,
        spaceAfter=6,
    )
    return {
        "body": base,
        "title": ParagraphStyle(
            "title", parent=base, fontName=TITLE, fontSize=24, leading=28, spaceAfter=4
        ),
        "meta": ParagraphStyle(
            "meta", parent=base, fontSize=9, leading=12, textColor=MUTED, spaceAfter=10
        ),
        "h1": ParagraphStyle(
            "h1",
            parent=base,
            fontName=TITLE,
            fontSize=19,
            leading=23,
            spaceBefore=10,
            spaceAfter=6,
        ),
        "h2": ParagraphStyle(
            "h2",
            parent=base,
            fontName=BOLD,
            fontSize=13.5,
            leading=17,
            spaceBefore=12,
            spaceAfter=5,
            textColor=ACCENT,
        ),
        "h3": ParagraphStyle(
            "h3",
            parent=base,
            fontName=BOLD,
            fontSize=11.5,
            leading=15,
            spaceBefore=8,
            spaceAfter=4,
        ),
        "cell": ParagraphStyle(
            "cell", parent=base, fontSize=9.5, leading=12.5, spaceAfter=0
        ),
        "cellhead": ParagraphStyle(
            "cellhead",
            parent=base,
            fontName=BOLD,
            fontSize=9.5,
            leading=12.5,
            spaceAfter=0,
        ),
        "quote": ParagraphStyle("quote", parent=base, leftIndent=14, textColor=MUTED),
        "code": ParagraphStyle(
            "code", parent=base, fontName="Courier", fontSize=9, leading=11.5
        ),
    }


def _table(rows: list[list[str]], width: float, st: dict[str, ParagraphStyle]) -> list:
    ncols = max(len(r) for r in rows)
    rows = [r + [""] * (ncols - len(r)) for r in rows]
    if ncols == 1:
        widths = [width]
    else:
        # La primera columna suele ser una etiqueta corta (sesión, criterio…).
        first = min(width * 0.22, width / ncols)
        rest = (width - first) / (ncols - 1)
        widths = [first] + [rest] * (ncols - 1)
    data = [
        [_para(inline(c), st["cellhead" if r == 0 else "cell"]) for c in row]
        for r, row in enumerate(rows)
    ]
    table = Table(data, colWidths=widths, repeatRows=1)
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), HEAD_BG),
                ("GRID", (0, 0), (-1, -1), 0.5, RULE),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]
        )
    )
    return [table, Spacer(1, 8)]


def _table_as_cards(rows: list[list[str]], st: dict[str, ParagraphStyle]) -> list:
    """Alternativa cuando una fila no cabe en una página: una ficha por fila."""
    header, body = rows[0], rows[1:]
    out: list = []
    for row in body:
        parts = [
            f"<b>{inline(h)}:</b> {inline(c)}" if h else inline(c)
            for h, c in zip(header, row, strict=False)
            if c
        ]
        out.append(_para("<br/>".join(parts), st["body"]))
        out.append(HRFlowable(width="100%", thickness=0.5, color=RULE, spaceAfter=6))
    return out


def _list(block: Block, st: dict[str, ParagraphStyle]) -> ListFlowable:
    items = [
        ListItem(_para(inline(text), st["body"]), leftIndent=14 + 12 * level)
        for level, text in block.items
    ]
    return ListFlowable(
        items,
        bulletType="1" if block.ordered else "bullet",
        start="1" if block.ordered else "•",
        bulletFontName=BODY,
        bulletFontSize=10,
        leftIndent=14,
        bulletColor=ACCENT,
    )


def _flowables(blocks: list[Block], width: float, st, *, tables_as_cards: bool) -> list:
    out: list = []
    for block in blocks:
        if block.kind == "heading":
            style = (
                st["h1"]
                if block.level == 1
                else st["h2"]
                if block.level == 2
                else st["h3"]
            )
            out.append(_para(inline(block.lines[0]), style))
        elif block.kind == "paragraph":
            out.append(_para(_paragraph_markup(block.lines), st["body"]))
        elif block.kind == "list":
            out.append(_list(block, st))
            out.append(Spacer(1, 4))
        elif block.kind == "table":
            if tables_as_cards:
                out.extend(_table_as_cards(block.rows, st))
            else:
                out.extend(_table(block.rows, width, st))
        elif block.kind == "quote":
            out.append(_para(_paragraph_markup(block.lines), st["quote"]))
        elif block.kind == "rule":
            out.append(
                HRFlowable(
                    width="100%", thickness=0.6, color=RULE, spaceBefore=4, spaceAfter=8
                )
            )
        elif block.kind == "code":
            out.append(
                Preformatted(_drop_unsupported("\n".join(block.lines)), st["code"])
            )
    return out


def _plain(text: str) -> str:
    text = normalize_math(text)
    text = re.sub(r"[*_`#]+", "", text)
    return re.sub(r"\s+", " ", text).strip()


def document_title(markdown: str, fallback: str = "Material de Luna") -> str:
    for block in parse_blocks(markdown[:MAX_MARKDOWN_CHARS]):
        if block.kind == "heading":
            return _plain(block.lines[0])[:120] or fallback
    return fallback


def render_markdown_pdf(
    markdown: str,
    *,
    context_line: str = "",
    created_at: datetime | None = None,
) -> bytes:
    markdown = markdown[:MAX_MARKDOWN_CHARS]
    st = _styles()
    blocks = parse_blocks(markdown)
    title = document_title(markdown)
    # El primer título se usa como encabezado del documento.
    if blocks and blocks[0].kind == "heading":
        blocks = blocks[1:]
    date_text = created_at.strftime("%d/%m/%Y") if created_at else ""
    meta = " · ".join(part for part in (context_line, date_text) if part)

    def on_page(canvas, doc):
        canvas.saveState()
        canvas.setFont(BODY, 8.5)
        canvas.setFillColor(MUTED)
        canvas.drawString(
            doc.leftMargin, 0.5 * inch, _drop_unsupported(f"Acenta · {title}"[:110])
        )
        canvas.drawRightString(
            letter[0] - doc.rightMargin, 0.5 * inch, f"Página {doc.page}"
        )
        canvas.setStrokeColor(ACCENT)
        canvas.setLineWidth(2)
        canvas.line(
            doc.leftMargin,
            letter[1] - 0.5 * inch,
            letter[0] - doc.rightMargin,
            letter[1] - 0.5 * inch,
        )
        canvas.restoreState()

    def build(tables_as_cards: bool) -> bytes:
        buffer = BytesIO()
        doc = SimpleDocTemplate(
            buffer,
            pagesize=letter,
            leftMargin=0.75 * inch,
            rightMargin=0.75 * inch,
            topMargin=0.8 * inch,
            bottomMargin=0.8 * inch,
            title=title,
            author="Acenta",
        )
        head = [_para(inline(title), st["title"])]
        if meta:
            head.append(_para(escape(_drop_unsupported(meta)), st["meta"]))
        head.append(HRFlowable(width="100%", thickness=0.6, color=RULE, spaceAfter=10))
        story = [
            KeepTogether(head),
            *_flowables(blocks, doc.width, st, tables_as_cards=tables_as_cards),
        ]
        doc.build(story, onFirstPage=on_page, onLaterPages=on_page)
        return buffer.getvalue()

    try:
        return build(tables_as_cards=False)
    except LayoutError:
        return build(tables_as_cards=True)
