"""PDF tamaño Carta a partir de la respuesta en Markdown de Luna.

Sólo entiende el Markdown que produce el modelo (títulos, párrafos, listas,
tablas, citas, separadores, negritas/cursivas y fórmulas sencillas). El texto
se escapa antes de aplicar marcas: nada del modelo llega como markup crudo.

Las expresiones regulares corren sobre texto del modelo (hasta 32 768
caracteres) sin soltar el GIL: deben ser lineales o llevar tope.
"""

from __future__ import annotations

import logging
import re
import threading
from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import datetime
from functools import lru_cache
from io import BytesIO
from itertools import zip_longest
from pathlib import Path
from xml.sax.saxutils import escape
from zoneinfo import ZoneInfo

from reportlab.lib import colors
from reportlab.lib.enums import TA_LEFT
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import inch
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (
    CondPageBreak,
    HRFlowable,
    KeepTogether,
    LayoutError,
    Paragraph,
    Preformatted,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

logger = logging.getLogger(__name__)

# reportlab modifica las fuentes registradas (globales) al crear cada subconjunto.
_RENDER_LOCK = threading.Lock()

MAX_MARKDOWN_CHARS = 32_768
# Un Paragraph con miles de saltos cuesta tiempo cuadrático al partirlo.
MAX_PARAGRAPH_LINES = 100
# Con columnas más angostas que esto la tabla se presenta como fichas.
MIN_COLUMN_WIDTH = 40
MAX_LIST_LEVEL = 6
# Desde aquí el «número» suele ser un año («1810.»): se respeta.
FIRST_YEAR_NUMBER = 1000
# Más saltos en una celda cuestan segundos de maquetado; los demás son espacios.
MAX_CELL_BREAKS = 40
FONT_DIR = Path(__file__).parent / "pdf_fonts"
BODY = "AcentaSans"
BOLD = "AcentaSans-Semibold"
TITLE = "AcentaSerif"

INK = colors.HexColor("#1f1b18")
MUTED = colors.HexColor("#6b625b")
ACCENT = colors.HexColor("#c4664f")
RULE = colors.HexColor("#d9d2cb")
HEAD_BG = colors.HexColor("#f3ece6")
BAND = colors.HexColor("#8a3f2c")
SOFT_BG = colors.HexColor("#fbf7f3")


def local_date(moment: datetime | None) -> str:
    """Fecha del centro de México: de noche, la de UTC ya es la del día siguiente."""
    if moment is None:
        return ""
    return moment.astimezone(ZoneInfo("America/Mexico_City")).strftime("%d/%m/%Y")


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
    pdfmetrics.registerFontFamily(
        TITLE, normal=TITLE, bold=TITLE, italic=TITLE, boldItalic=TITLE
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
# Admite un nivel de llaves («x^{2}»). No cruza otra fracción: la interior va primero.
_PART = r"\{((?:[^{}\\]|\\(?![dt]?frac)|\{[^{}]*\})*)\}"
_FRAC_RE = re.compile(rf"\\[dt]?frac\s*{_PART}\s*{_PART}")
# Numerador o denominador que necesita paréntesis al escribirse con «/».
_OPERATOR_RE = re.compile(r"[-+*/=<>×÷·±−≤≥≠≈→]")
_WRAPPED_RE = re.compile(r"\([^()]*\)")
# «1/2x» se leería como un medio de x: el producto de abajo va entre paréntesis.
_PRODUCT_RE = re.compile(r"[0-9]\s*[A-Za-z(√□\\]|\)\s*\(")
_SCRIPT_RE = re.compile(r"([\^_])\{([^{}]*)\}")
_SQRT_RE = re.compile(rf"\\sqrt\s*{_PART}")
_ROOT_RE = re.compile(r"[0-9]+|[A-Za-z]")
_TEXT_RE = re.compile(r"\\(?:text|mathrm|textbf|mathbf)\s*\{([^{}]*)\}")
# El `(?!\d)` deja «$$50 y $$60» como dinero.
_MATH_DELIMS_RE = re.compile(
    r"\\\((.{1,1000}?)\\\)|\\\[(.{1,1000}?)\\\]|\$\$(.{1,1000}?)\$\$(?!\d)", re.DOTALL
)
_SYMBOL_RE = re.compile(
    "|".join(
        re.escape(k) + (r"(?![A-Za-z])" if k[-1].isalpha() else "")
        for k in sorted(_LATEX_SYMBOLS, key=len, reverse=True)
    )
)


def _grouped(part: str, needed: bool) -> str:
    part = part.strip()
    return f"({part})" if needed and not _WRAPPED_RE.fullmatch(part) else part


def _fraction(m: re.Match) -> str:
    num, den = m.group(1), m.group(2)
    num = _grouped(num, bool(_OPERATOR_RE.search(num)))
    den = _grouped(den, bool(_OPERATOR_RE.search(den) or _PRODUCT_RE.search(den)))
    # «2\\frac{1}{2}» es un número mixto: «2 1/2», nunca «21/2».
    mixed = m.start() > 0 and m.string[m.start() - 1] in "0123456789}"
    return f"{' ' if mixed else ''}{num}/{den}"


def _root(m: re.Match) -> str:
    return "√" + _grouped(m.group(1), not _ROOT_RE.fullmatch(m.group(1).strip()))


def _script(m: re.Match) -> str:
    return m.group(1) + _grouped(m.group(2), bool(_OPERATOR_RE.search(m.group(2))))


def _plain_math(expr: str) -> str:
    # Los símbolos van antes: los operadores deciden los paréntesis, y «\\times»
    # debe leerse antes de que un \\text vecino le pegue sus letras.
    expr = _SYMBOL_RE.sub(lambda m: _LATEX_SYMBOLS[m.group(0)], expr)
    expr = _TEXT_RE.sub(r"\1", expr)
    for _ in range(4):  # fracciones y raíces anidadas sencillas
        expr = _SQRT_RE.sub(_root, _FRAC_RE.sub(_fraction, expr))
    return _SCRIPT_RE.sub(_script, expr)


def normalize_math(text: str) -> str:
    def delimited(m: re.Match) -> str:
        expr = next(g for g in m.groups() if g is not None).strip()
        clean = _plain_math(expr).replace("{", "").replace("}", "").strip()
        fraction = expr.startswith(("\\frac", "\\dfrac", "\\tfrac"))
        before = m.string[max(m.start() - 2, 0) : m.start()]
        # Ni «2» seguido de una fracción ni dos fórmulas pegadas se funden.
        glued = (fraction and before[-1:] in tuple("0123456789}")) or (
            before in ("\\)", "\\]", "$$")
            and (fraction or clean[:1] in tuple("0123456789"))
        )
        return f" {clean}" if glued else clean

    text = _MATH_DELIMS_RE.sub(delimited, text)
    return _plain_math(text) if "\\" in text else text


# --- Markdown en línea -> marcado de Paragraph de reportlab.

_CODE_RE = re.compile(r"`([^`]+)`")
# Guiones bajos sólo alrededor de letras: «_/4» es un espacio en blanco, no énfasis.
_BOLD_RE = re.compile(
    r"\*\*(.{1,500}?)\*\*(?!\*)|__(?=[^\W\d_])(.{1,500}?)(?<=[^\W\d_])__"
)
_ITALIC_RE = re.compile(
    r"(?<![\w*])\*(?!\s)(.{1,500}?)(?<!\s)\*(?!\w)|(?<![\w_])_(?=[^\W\d_])([^_\n]{1,500}?)(?<=[^\W\d_])_(?![\w_])"
)
# «3 \\* 4»: el signo va tal cual, sin la barra y sin marcar énfasis.
_ESCAPED_RE = r"\\([*_`#|])"
# La URL no admite comillas: no puede salirse del atributo `href`.
_LINK_RE = re.compile(r"""\[([^\[\]]+)\]\((https?://[^)\s"'<>]{1,2000})\)""")
_VERBATIM_RE = re.compile(f"{_CODE_RE.pattern}|{_LINK_RE.pattern}|{_ESCAPED_RE}")
_HELD_RE = re.compile("\x00(\\d+)\x00")
# Sobre texto ya escapado; sólo se respeta en celdas de tabla.
_BR_RE = re.compile(r"&lt;br\s{0,5}/?&gt;", re.IGNORECASE)


def _drop_unsupported(text: str, font: str = BODY) -> str:
    covered = _fonts()[font]
    return "".join(ch for ch in text if ch in "\n\t" or ord(ch) in covered)


def _fits_courier(text: str) -> bool:
    """Courier sólo trae WinAnsi: fuera de ahí pintaría cuadros negros."""
    try:
        text.encode("cp1252")
    except UnicodeEncodeError:
        return False
    return True


def _emphasis(text: str) -> str:
    text = _BOLD_RE.sub(lambda m: f"<b>{m.group(1) or m.group(2)}</b>", text)
    return _ITALIC_RE.sub(
        lambda m: f'<font color="#4a423c">{m.group(1) or m.group(2)}</font>', text
    )


def inline(text: str, font: str = BODY, *, cell: bool = False) -> str:
    """Marcado de Paragraph. Las fórmulas ya vienen normalizadas por el parser."""
    held: list[str] = []

    def hold(markup: str) -> str:
        held.append(markup)
        return f"\x00{len(held) - 1}\x00"

    def code(m: re.Match) -> str:
        body = m.group(1)
        if _fits_courier(body):
            return f'<font name="Courier">{body}</font>'
        return body

    def verbatim(m: re.Match) -> str:
        if m.group(1) is not None:
            return hold(code(m))
        if m.group(4) is not None:
            return hold(m.group(4))
        label = _emphasis(_CODE_RE.sub(code, m.group(2)))
        return hold(f'<link href="{m.group(3)}" color="#c4664f">{label}</link>')

    # Código y enlaces se apartan antes del énfasis, en una sola pasada: gana el
    # que empieza antes y ninguno marca el contenido del otro.
    text = escape(_drop_unsupported(text.replace("\x00", ""), font))
    text = _VERBATIM_RE.sub(verbatim, text)
    text = _emphasis(text)
    if cell:
        text = _BR_RE.sub("<br/>", text, count=MAX_CELL_BREAKS)
        text = _BR_RE.sub(" ", text)
    while _HELD_RE.search(text):
        text = _HELD_RE.sub(lambda m: held[int(m.group(1))], text)
    return text


def _para(markup: str, style: ParagraphStyle, bullet: str | None = None) -> Paragraph:
    """Paragraph que nunca rompe el PDF: si el marcado queda mal anidado, va como texto."""
    try:
        return Paragraph(markup, style, bulletText=bullet)
    except ValueError:
        plain = re.sub(r"<[^>]+>", "", markup.replace("<br/>", "\n"))
        return Paragraph(plain.replace("\n", "<br/>"), style, bulletText=bullet)


def _heading(text: str, style: ParagraphStyle) -> Paragraph:
    """La fuente de títulos cubre menos caracteres: si falta alguno, usa la de texto."""
    if style.fontName == TITLE and any(
        ord(ch) not in _fonts()[TITLE] for ch in text if ch not in "\n\t"
    ):
        style = ParagraphStyle(f"{style.name}-fallback", parent=style, fontName=BOLD)
    return _para(inline(text, style.fontName), style)


# --- Bloques.


@dataclass
class Item:
    level: int
    ordered: bool
    number: int
    text: str


@dataclass
class Block:
    kind: str  # heading | paragraph | list | table | quote | rule | code
    level: int = 0
    lines: list[str] = field(default_factory=list)
    items: list[Item] = field(default_factory=list)
    rows: list[list[str]] = field(default_factory=list)


_HEADING_RE = re.compile(r"^(#{1,6})\s+(\S.*)?$")
_RULE_RE = re.compile(r"^\s*([-*_])(\s*\1){2,}\s*$")
_UL_RE = re.compile(r"^(\s*)[-*+•]\s+(\S.*)?$")
_OL_RE = re.compile(r"^(\s*)(\d{1,9})[.)]\s+(\S.*)?$")
# Se aplica a la línea sin espacios en los extremos.
_TABLE_SEP_RE = re.compile(r"^\|?\s*:?-{2,}:?\s*(?:\|\s*:?-{2,}:?\s*)*\|?$")
_CODE_SPAN_RE = re.compile(r"(`[^`]*`)")


def _heading_text(raw: str) -> str:
    """Quita los `#` de cierre («## Título ##»), sin tocar «C#»."""
    text = raw.rstrip()
    if text.endswith("#"):
        head = text.rstrip("#")
        if not head or head[-1].isspace():
            return head.rstrip()
    return text


def _split_row(line: str) -> list[str]:
    line = line.strip()
    if line.startswith("|"):
        line = line[1:]
    if line.endswith("|") and not line.endswith("\\|"):
        line = line[:-1]
    return [cell.strip().replace("\\|", "|") for cell in re.split(r"(?<!\\)\|", line)]


def _is_table_start(lines: list[str], i: int) -> bool:
    return (
        "|" in lines[i]
        and i + 1 < len(lines)
        and bool(_TABLE_SEP_RE.match(lines[i + 1].strip()))
    )


def _item(line: str) -> Item | None:
    if m := _UL_RE.match(line):
        indent, number, text = m.group(1), 0, m.group(2)
    elif m := _OL_RE.match(line):
        indent, number, text = m.group(1), int(m.group(2)), m.group(3)
    else:
        return None
    level = min(len(indent.expandtabs(4)) // 2, MAX_LIST_LEVEL)
    return Item(level, m.re is _OL_RE, number, text or "")


def _number_lists(blocks: list[Block]) -> None:
    """«1. 1. 1.» se numera 1, 2, 3; los saltos escritos («1.», «5.») se respetan.

    La cuenta sigue entre listas separadas sólo por líneas en blanco.
    """
    # nivel -> (número escrito, mostrado, si la serie ya se renumeró)
    last: dict[int, tuple[int, int, bool]] = {}
    for block in blocks:
        if block.kind != "list":
            last.clear()
            continue
        for item in block.items:
            for level in [n for n in last if n > item.level]:
                del last[level]
            if item.ordered:
                written = item.number
                previous = last.get(item.level)
                renumbered = False
                if previous and written < FIRST_YEAR_NUMBER:
                    before, shown, renumbered = previous
                    if written == before or (renumbered and written <= shown):
                        item.number, renumbered = shown + 1, True
                last[item.level] = (written, item.number, renumbered)


def _normalize_outside_code(markdown: str) -> str:
    """Normaliza las fórmulas (aunque ocupen varias líneas), salvo en el código."""
    out: list[str] = []
    prose: list[str] = []
    fenced = False

    def flush() -> None:
        if prose:
            parts = _CODE_SPAN_RE.split("\n".join(prose))
            parts[::2] = [normalize_math(part) for part in parts[::2]]
            out.append("".join(parts))
            prose.clear()

    for line in markdown.replace("\r\n", "\n").split("\n"):
        fence = line.strip().startswith("```")
        if fence or fenced:
            flush()
            out.append(line)
            fenced = fenced != fence
        else:
            prose.append(line)
    flush()
    return "\n".join(out)


def parse_blocks(markdown: str) -> list[Block]:
    lines = _normalize_outside_code(markdown).split("\n")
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
            text = _heading_text(m.group(2) or "")
            blocks.append(Block("heading", level=len(m.group(1)), lines=[text]))
            i += 1
            continue
        if _RULE_RE.match(stripped):
            blocks.append(Block("rule"))
            i += 1
            continue
        if _is_table_start(lines, i):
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
        if _item(line):
            items: list[Item] = []
            while i < len(lines):
                cur = lines[i]
                if item := _item(cur):
                    items.append(item)
                elif (
                    cur.startswith((" ", "\t"))
                    and cur.strip()
                    and not cur.strip().startswith("```")
                    and not _is_table_start(lines, i)
                ):
                    items[-1].text += f"\n{cur.strip()}"
                else:
                    break
                i += 1
            blocks.append(Block("list", items=items))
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
                or _item(cur)
                or _is_table_start(lines, i)
            ):
                break
            para.append(cur)
            i += 1
        blocks.append(Block("paragraph", lines=para))
    _number_lists(blocks)
    return blocks


def _paragraphs(
    lines: list[str], style: ParagraphStyle, bullet: str | None = None
) -> list[Paragraph]:
    """Igual que en el chat: cada salto de línea del modelo se respeta."""
    out: list[Paragraph] = []
    for start in range(0, len(lines), MAX_PARAGRAPH_LINES):
        chunk = lines[start : start + MAX_PARAGRAPH_LINES]
        markup = "<br/>".join(inline(raw.rstrip("\\").strip()) for raw in chunk)
        out.append(_para(markup, style, None if start else bullet))
    return out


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
        "band": ParagraphStyle(
            "band",
            parent=base,
            fontName=BOLD,
            fontSize=11.5,
            leading=15,
            spaceAfter=0,
            textColor=colors.white,
        ),
        "bandmeta": ParagraphStyle(
            "bandmeta",
            parent=base,
            fontSize=9,
            leading=12,
            spaceAfter=1,
            textColor=colors.HexColor("#f6e3db"),
        ),
        "moment": ParagraphStyle(
            "moment",
            parent=base,
            fontName=BOLD,
            fontSize=9.5,
            leading=12.5,
            spaceAfter=0,
            textColor=BAND,
        ),
        "factname": ParagraphStyle(
            "factname",
            parent=base,
            fontSize=8.5,
            leading=11,
            spaceAfter=0,
            textColor=MUTED,
        ),
        "quote": ParagraphStyle("quote", parent=base, leftIndent=14, textColor=MUTED),
        "code": ParagraphStyle(
            "code", parent=base, fontName="Courier", fontSize=9, leading=11.5
        ),
    }


def _column_widths(rows: list[list[str]], width: float) -> list[float]:
    """Más ancho a la columna con más texto, sin dejar ninguna demasiado angosta."""
    weights = [
        max(8, sum(min(len(cell), 400) for cell in column) / len(rows)) ** 0.6
        for column in zip(*rows)
    ]
    least = max(MIN_COLUMN_WIDTH, width / len(weights) * 0.55)
    spare = width - least * len(weights)
    return [least + spare * weight / sum(weights) for weight in weights]


_SESSION_RE = re.compile(r"^\**(sesi[oó]n|clase|d[ií]a|jornada)\s*\d", re.I)
# «1. Miden. 2. Anotan.»: cada paso en su renglón.
_STEP_RE = re.compile(r"(?<=[.!?»)]) (?=[2-9]\. [A-ZÁÉÍÓÚÑ«¿¡])")
_MOMENT_RE = re.compile(r"^\**(inicio|desarrollo|cierre)\b", re.I)
_FACTS_RE = re.compile(
    r"^[\d.) *]*(datos (generales|de identificaci[oó]n)\b.*|identificaci[oó]n)\**$",
    re.I,
)
_GENERIC_HEADER_RE = re.compile(
    r"^\**(datos?|informaci[oó]n|valor|detalles?|descripci[oó]n|respuesta|contenido)\**$",
    re.I,
)
_SESSION_FOOT_RE = re.compile(r"^\**(recursos|materiales|evidencia|observa si)", re.I)


def _is_session(heading: Block, table: Block) -> bool:
    return bool(
        table.kind == "table"
        and len(table.rows) > 2
        and max(len(row) for row in table.rows) == 2
        and _SESSION_RE.match(heading.lines[0])
        and sum(bool(_MOMENT_RE.match(row[0])) for row in table.rows) >= 2
    )


def _session(
    title: str, rows: list[list[str]], width: float, st, lead: Sequence = ()
) -> list:
    """Tarjeta de una sesión: banda con su título, momentos y pie con recursos y evidencia.

    `lead` es el título del apartado, si la tarjeta es lo primero que lleva.
    """

    def cell(text: str, style: str) -> Paragraph:
        return _para(inline(text, cell=True), st[style])

    rows = [(row + ["", ""])[:2] for row in rows]
    about = " · ".join(part for part in rows[0] if part)
    foot: list[list[str]] = []
    body = rows[1:]
    while body and len(foot) < 3 and _SESSION_FOOT_RE.match(body[-1][0]):
        foot.insert(0, body.pop())
    label = 92
    data = [[[cell(title, "band"), cell(about, "bandmeta")], ""]]
    data += [
        [cell(name, "moment"), cell(_STEP_RE.sub("<br>", text), "cell")]
        for name, text in body
    ]
    style = [
        ("BACKGROUND", (0, 0), (-1, 0), BAND),
        ("SPAN", (0, 0), (-1, 0)),
        ("NOSPLIT", (0, 0), (-1, 1)),
        ("BOX", (0, 0), (-1, -1), 0.6, RULE),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 9),
        ("RIGHTPADDING", (0, 0), (-1, -1), 9),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]
    if foot:
        inner = Table(
            [[[cell(name, "cellhead"), cell(text, "cell")] for name, text in foot]],
            colWidths=[(width - 1) / len(foot)] * len(foot),
        )
        inner.setStyle(
            TableStyle(
                [
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("LINEBEFORE", (1, 0), (-1, -1), 0.5, RULE),
                    ("LEFTPADDING", (0, 0), (-1, -1), 9),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 9),
                ]
            )
        )
        data.append([inner, ""])
        style += [
            ("SPAN", (0, -1), (-1, -1)),
            ("BACKGROUND", (0, -1), (-1, -1), SOFT_BG),
            ("LINEABOVE", (0, -1), (-1, -1), 0.6, RULE),
            ("LEFTPADDING", (0, -1), (-1, -1), 0),
            ("RIGHTPADDING", (0, -1), (-1, -1), 0),
        ]
    table = Table(data, colWidths=[label, width - label], splitInRow=1)
    table.setStyle(TableStyle(style))
    # Junta si cabe en una hoja; si no, se parte entre momentos.
    return [KeepTogether([*lead, Spacer(1, 4), table]), Spacer(1, 10)]


def _facts(rows: list[list[str]], width: float, st) -> list:
    """Datos de identificación en tres columnas: etiqueta tenue y valor."""
    pairs = [(row + ["", ""])[:2] for row in rows]
    # El modelo a veces pone el primer dato donde iría el encabezado.
    if not any(pairs[0]) or _GENERIC_HEADER_RE.match(pairs[0][1]):
        pairs = pairs[1:]
    cells = [
        [
            _para(inline(name, cell=True), st["factname"]),
            _para(inline(value or "____", cell=True), st["cellhead"]),
        ]
        for name, value in pairs
    ]
    cells += [""] * (-len(cells) % 3)
    table = Table(
        [cells[n : n + 3] for n in range(0, len(cells), 3)], colWidths=[width / 3] * 3
    )
    table.setStyle(
        TableStyle(
            [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LINEBELOW", (0, 0), (-1, -1), 0.5, RULE),
                ("LEFTPADDING", (0, 0), (-1, -1), 0),
            ]
        )
    )
    return [table, Spacer(1, 8)]


def _table(rows: list[list[str]], width: float, st: dict[str, ParagraphStyle]) -> list:
    ncols = max(len(r) for r in rows)
    if width / ncols < MIN_COLUMN_WIDTH:
        return _table_as_cards(rows, st)
    rows = [r + [""] * (ncols - len(r)) for r in rows]
    if ncols == 1:
        widths = [width]
    else:
        widths = _column_widths(rows, width)
    data = [
        [_para(inline(c, cell=True), st["cellhead" if r == 0 else "cell"]) for c in row]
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
    """Alternativa cuando la tabla no cabe: una ficha por fila."""
    header, body = rows[0], rows[1:]
    if not body:
        cells = [inline(h, cell=True) for h in header if h]
        return [_para("<br/>".join(cells), st["cellhead"]), Spacer(1, 8)]
    out: list = []
    for row in body:
        parts = [
            f"<b>{inline(h, cell=True)}:</b> {inline(c, cell=True)}"
            if h
            else inline(c, cell=True)
            for h, c in zip_longest(header, row, fillvalue="")
            if c
        ]
        out.append(_para("<br/>".join(parts), st["body"]))
        out.append(HRFlowable(width="100%", thickness=0.5, color=RULE, spaceAfter=6))
    return out


def _list(block: Block, st: dict[str, ParagraphStyle]) -> list:
    """Un párrafo por elemento, con el número que escribió el modelo."""
    out: list = []
    for item in block.items:
        indent = 14 + 12 * item.level
        style = ParagraphStyle(
            f"li{item.level}",
            parent=st["body"],
            leftIndent=indent + 14,
            bulletIndent=indent,
            bulletFontName=BODY,
            bulletFontSize=10,
            bulletColor=ACCENT,
            spaceAfter=2,
        )
        bullet = f"{item.number}." if item.ordered else "•"
        out.extend(_paragraphs(item.text.split("\n"), style, bullet))
    return out


def _flowables(blocks: list[Block], width: float, st, *, tables_as_cards: bool) -> list:
    out: list = []
    earlier = before = previous = None
    for block, following in zip_longest(blocks, blocks[1:]):
        earlier, before, previous = before, previous, block
        if (
            not tables_as_cards
            and block.kind == "heading"
            and following is not None
            and _is_session(block, following)
        ):
            continue
        if not tables_as_cards and block.kind == "table" and before is not None:
            if before.kind == "heading" and _is_session(before, block):
                titled = earlier is not None and earlier.kind == "heading"
                lead = [out.pop()] if titled else []
                out.extend(_session(before.lines[0], block.rows, width, st, lead))
                continue
            if (
                before.kind == "heading"
                and _FACTS_RE.match(before.lines[0])
                and all(len(row) <= 2 for row in block.rows)
                and len(block.rows) > 1
            ):
                out.extend(_facts(block.rows, width, st))
                continue
        if block.kind == "heading":
            style = (
                st["h1"]
                if block.level == 1
                else st["h2"]
                if block.level == 2
                else st["h3"]
            )
            # Un título no se queda solo al pie de la hoja.
            out.append(CondPageBreak(90))
            out.append(_heading(block.lines[0], style))
        elif block.kind == "paragraph":
            out.extend(_paragraphs(block.lines, st["body"]))
        elif block.kind == "list":
            out.extend(_list(block, st))
            out.append(Spacer(1, 4))
        elif block.kind == "table":
            if tables_as_cards:
                out.extend(_table_as_cards(block.rows, st))
            else:
                out.extend(_table(block.rows, width, st))
        elif block.kind == "quote":
            out.extend(_paragraphs(block.lines, st["quote"]))
        elif block.kind == "rule":
            out.append(
                HRFlowable(
                    width="100%", thickness=0.6, color=RULE, spaceBefore=4, spaceAfter=8
                )
            )
        elif block.kind == "code":
            text = _drop_unsupported("\n".join(block.lines))
            style, max_chars = st["code"], int(width / (0.6 * st["code"].fontSize))
            if not _fits_courier(text):
                style = ParagraphStyle("code-unicode", parent=style, fontName=BODY)
                max_chars = int(width / style.fontSize)
            out.append(Preformatted(text, style, maxLineLength=max_chars))
    return out


def _plain(text: str) -> str:
    text = re.sub(r"\\(?=[*_`#|])|[*_`#]+", "", text)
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
    with _RENDER_LOCK:
        return _render(markdown, context_line, created_at)


def _render(markdown: str, context_line: str, created_at: datetime | None) -> bytes:
    markdown = markdown[:MAX_MARKDOWN_CHARS]
    st = _styles()
    blocks = parse_blocks(markdown)
    title = document_title(markdown)
    # El título que abre el documento (a lo más tras una línea «Aquí tienes:») lo
    # encabeza y no se repite. Cualquier otro se queda en su lugar.
    heading = title
    first = next((n for n, b in enumerate(blocks) if b.kind == "heading"), None)
    intro = (
        first == 1
        and blocks[1].level == 1
        and blocks[0].kind == "paragraph"
        and len(blocks[0].lines) == 1
        and blocks[0].lines[0].rstrip().endswith(":")
    )
    if first == 0 or intro:
        if _plain(blocks[first].lines[0]):
            heading = blocks[first].lines[0]
        blocks = blocks[:first] + blocks[first + 1 :]
    elif first is not None:
        heading = "Material de Luna"
    date_text = local_date(created_at)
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

    def build(body) -> bytes:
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
        head = [_heading(heading, st["title"])]
        if meta:
            head.append(_para(escape(_drop_unsupported(meta)), st["meta"]))
        head.append(HRFlowable(width="100%", thickness=0.6, color=RULE, spaceAfter=10))
        doc.build(
            [KeepTogether(head), *body(doc.width)],
            onFirstPage=on_page,
            onLaterPages=on_page,
        )
        return buffer.getvalue()

    def plain(width: float) -> list:
        return [
            Paragraph(escape(_drop_unsupported(line)), st["body"])
            for line in markdown.split("\n")
            if line.strip()
        ]

    for cards in (False, True):
        try:
            return build(
                lambda width, c=cards: _flowables(blocks, width, st, tables_as_cards=c)
            )
        except LayoutError:
            continue
        except Exception as error:
            # Sin el mensaje: reportlab cita en él texto de la docente.
            logger.warning("pdf_layout_failed type=%s", type(error).__name__)
    return build(plain)
