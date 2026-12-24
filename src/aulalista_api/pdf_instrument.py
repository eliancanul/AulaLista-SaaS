"""Dibuja en Carta la rúbrica o lista de cotejo con el registro del grupo (spec 0027).

Los nombres sólo llegan hasta aquí: se escapan, se dibujan y no se registran en ningún log.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Sequence
from datetime import datetime
from io import BytesIO
from xml.sax.saxutils import escape

from reportlab.lib import colors
from reportlab.lib.pagesizes import letter
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import inch
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.platypus import (
    Flowable,
    KeepTogether,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from aulalista_api.instrument import LEVELS, Instrument, Rubrica, kind_label
from aulalista_api.pdf_markdown import (
    _RENDER_LOCK,
    BAND,
    BODY,
    BOLD,
    HEAD_BG,
    INK,
    MUTED,
    TITLE,
    _drop_unsupported,
    _fonts,
    _styles,
    local_date,
)

BLANK_ROWS = 25
_MARGIN_X, _MARGIN_Y = 0.75 * inch, 0.8 * inch
# Ancho y alto de la página menos márgenes y el relleno (6 pt) del marco de reportlab.
_WIDTH = letter[0] - 2 * _MARGIN_X - 12
_HEIGHT = letter[1] - 2 * _MARGIN_Y - 12
# De mayor a menor: se usa la primera con la que cabe la primera página.
_SIZES = (9.5, 9, 8.5, 8)
_GRID = colors.HexColor("#b9aea3")
_NUMBER = 24
_HEAD_SIZE = 8
_LEVEL_HEADS = dict(
    zip(
        LEVELS,
        ("Lo logra solo · 4", "Lo logra · 3", "En camino · 2", "Necesita apoyo · 1"),
    )
)
# Un nombre de 120 caracteres anchos: el alto que hay que reservar para la primera fila.
_WORST_NAME = "M" * 120
_KEY = "✓ sí · • en proceso · – todavía no"


class InstrumentLayoutError(Exception):
    """La rúbrica no cabe en la primera página ni con la letra más chica."""


def _para(text: str, style: ParagraphStyle) -> Paragraph:
    """Texto plano: nada del modelo ni de la lista se interpreta como marcado."""
    return Paragraph(escape(_drop_unsupported(text, style.fontName)), style)


def _style(name: str, size: float, *, font: str = BODY, **options) -> ParagraphStyle:
    return ParagraphStyle(
        name,
        parent=_styles()["cell"],
        fontName=font,
        fontSize=size,
        leading=size * 1.25,
        **options,
    )


class _Vertical(Flowable):
    """Encabezado girado, para que quepan hasta ocho columnas."""

    def __init__(self, text: str):
        super().__init__()
        self.text = _drop_unsupported(text, BOLD)

    def wrap(self, available_width, available_height):
        self.width = available_width
        self.height = stringWidth(self.text, BOLD, _HEAD_SIZE) + 4
        return self.width, self.height

    def draw(self):
        canvas = self.canv
        canvas.saveState()
        canvas.setFont(BOLD, _HEAD_SIZE)
        canvas.setFillColor(INK)
        canvas.translate(self.width / 2 + _HEAD_SIZE * 0.35, 2)
        canvas.rotate(90)
        canvas.drawString(0, 0, self.text)
        canvas.restoreState()


def _grid(
    data, widths, *, repeat: int = 1, padding: float = 5, above: float = 4
) -> Table:
    table = Table(data, colWidths=widths, repeatRows=repeat)
    table.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, 0), HEAD_BG),
                ("GRID", (0, 0), (-1, -1), 0.6, _GRID),
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), padding),
                ("RIGHTPADDING", (0, 0), (-1, -1), padding),
                ("TOPPADDING", (0, 0), (-1, -1), above),
                ("BOTTOMPADDING", (0, 0), (-1, -1), above + 1),
            ]
        )
    )
    return table


def _criteria(instrument: Instrument, size: float, above: float = 4) -> Table:
    head = _style("ihead", size, font=BOLD)
    cell = _style("icell", size)
    if isinstance(instrument, Rubrica):
        data = [
            [_para("Qué se evalúa", head)]
            + [_para(_LEVEL_HEADS[name], head) for name in LEVELS]
        ]
        data += [
            [_para(c.criterio, head)]
            + [_para(getattr(c.niveles, name), cell) for name in LEVELS]
            for c in instrument.criterios
        ]
        first = 92
        return _grid(data, [first] + [(_WIDTH - first) / 4] * 4, above=above)
    data = [[_para("En el registro", head), _para("Qué se observa", head)]]
    data += [
        [_para(_label(i.corto), head), _para(i.indicador, cell)]
        for i in instrument.indicadores
    ]
    return _grid(data, [88, _WIDTH - 88], above=above)


def _label(corto: str) -> str:
    """«SumaResta» se lee «Suma resta»: el modelo a veces junta dos palabras en una."""
    return re.sub(
        r"(?<=[a-záéíóúñ]{2})[A-ZÁÉÍÓÚÑ]", lambda m: " " + m[0].lower(), corto
    )


def _registry(
    instrument: Instrument, students: Sequence[tuple[int, str]], above: float = 4
) -> Table:
    head = _style("rhead", _HEAD_SIZE, font=BOLD)
    cell = _style("rcell", 9)
    rubric = isinstance(instrument, Rubrica)
    shorts = [
        _label(c.corto)
        for c in (instrument.criterios if rubric else instrument.indicadores)
    ]
    extras = [("Total", 30), ("Siguiente paso", 84)] if rubric else []
    fixed = _NUMBER + sum(width for _, width in extras)
    widths = [max(28, stringWidth(s, BOLD, _HEAD_SIZE) + 9) for s in shorts]
    rotated = _WIDTH - fixed - sum(widths) < (170 if rubric else 200)
    if rotated:
        widths = [28] * len(shorts)
    name_width = _WIDTH - fixed - sum(widths)
    name_head = "Nombre" if rubric else f"Nombre   ({_KEY})"
    header = [_para("N.º", head), _para(name_head, head)]
    header += [_Vertical(s) if rotated else _para(s, head) for s in shorts]
    header += [_para(label, head) for label, _ in extras]
    rows = students or [(n, "") for n in range(1, BLANK_ROWS + 1)]
    blank = [""] * (len(shorts) + len(extras))
    data = [header] + [
        [
            _para(str(number), cell),
            _para(unicodedata.normalize("NFC", name) or " ", cell),
            *blank,
        ]
        for number, name in rows
    ]
    return _grid(
        data,
        [_NUMBER, name_width, *widths, *(width for _, width in extras)],
        padding=4,
        above=above,
    )


def _one_page(
    instrument: Instrument, students: Sequence[tuple[int, str]], size: float
) -> float:
    """Aprieta los renglones sólo si así todo queda en una hoja."""
    for above in (4, 3, 2, 1.4, 0.7):
        page = [
            *_top(instrument, size, above),
            _registry(instrument, students, above),
            *_boxes(instrument),
        ]
        if _height(page) <= _HEIGHT:
            return above
    return 4


def _box(title: str, text: str) -> list:
    return [
        _para(title, _style("boxhead", 10, font=BOLD, textColor=BAND, spaceAfter=3)),
        _para(text, _style("boxbody", 9.5)),
    ]


def _boxes(instrument: Instrument) -> list[Flowable]:
    if isinstance(instrument, Rubrica):
        gap = 12
        half = (_WIDTH - gap) / 2
        data = [
            [
                _box("Si varios quedaron «en camino»", instrument.si_en_camino),
                "",
                _box("Para quien ya lo logra", instrument.reto),
            ]
        ]
        widths, boxed = [half, gap, half], (0, 2)
    else:
        data = [[_box("Si varios quedaron «en proceso»", instrument.si_en_camino)]]
        widths, boxed = [_WIDTH], (0,)
    table = Table(data, colWidths=widths)
    table.setStyle(
        TableStyle(
            [("BOX", (col, 0), (col, 0), 0.6, _GRID) for col in boxed]
            + [
                ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("LEFTPADDING", (0, 0), (-1, -1), 9),
                ("RIGHTPADDING", (0, 0), (-1, -1), 9),
                ("TOPPADDING", (0, 0), (-1, -1), 7),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 9),
            ]
        )
    )
    return [Spacer(1, 10), table]


def _top(instrument: Instrument, size: float, above: float = 4) -> list[Flowable]:
    """Lo que va antes del registro: título, explicación, criterios y su encabezado."""
    font = (
        TITLE if all(ord(ch) in _fonts()[TITLE] for ch in instrument.titulo) else BOLD
    )
    title = ParagraphStyle(
        "ititle", parent=_styles()["title"], fontName=font, fontSize=21, leading=24
    )
    note = (
        "Cada nivel describe algo que se puede ver en este trabajo."
        if isinstance(instrument, Rubrica)
        else "Marca lo que observes en cada estudiante."
    )
    return [
        _para(instrument.titulo, title),
        _para(note, _styles()["meta"]),
        _criteria(instrument, size, above),
        _para(
            "Registro del grupo",
            _style(
                "rtitle", 11, font=BOLD, textColor=BAND, spaceBefore=10, spaceAfter=4
            ),
        ),
    ]


def _height(flowables: Sequence[Flowable]) -> float:
    return sum(
        f.wrap(_WIDTH, _HEIGHT)[1] + f.getSpaceBefore() + f.getSpaceAfter()
        for f in flowables
    )


def _size_that_fits(instrument: Instrument) -> float:
    for size in _SIZES:
        first_row = _registry(instrument, [(99, _WORST_NAME)])
        if _height([*_top(instrument, size), first_row]) <= _HEIGHT:
            return size
    raise InstrumentLayoutError


def check_layout(instrument: Instrument) -> None:
    """La primera página se comprueba sin conocer la lista, con el nombre más largo."""
    with _RENDER_LOCK:
        _size_that_fits(instrument)


def render_instrument_pdf(
    instrument: Instrument,
    students: Sequence[tuple[int, str]],
    *,
    context_line: str = "",
    created_at: datetime | None = None,
) -> bytes:
    """`students` son (número de lista, nombre) en orden; vacía deja renglones en blanco."""
    with _RENDER_LOCK:
        _fonts()
        size = _size_that_fits(instrument)
        above = _one_page(instrument, students, size)
        label = kind_label(instrument)
        head = _drop_unsupported(context_line)
        date = local_date(created_at)
        room = _WIDTH - stringWidth(date, BODY, 8.5) - 12
        while head and stringWidth(head, BODY, 8.5) > room:
            head = head[:-2].rstrip() + "…"
        foot = (
            "Los nombres salen de tu lista de Acenta"
            if students
            else "Anota los nombres de tu grupo"
        )

        def build(total: int) -> tuple[bytes, int]:
            buffer = BytesIO()
            doc = SimpleDocTemplate(
                buffer,
                pagesize=letter,
                leftMargin=_MARGIN_X,
                rightMargin=_MARGIN_X,
                topMargin=_MARGIN_Y,
                bottomMargin=_MARGIN_Y,
                title=_drop_unsupported(f"{label} - {instrument.titulo}"),
                author="Acenta",
            )

            def on_page(canvas, document):
                left, right = _MARGIN_X + 6, letter[0] - _MARGIN_X - 6
                canvas.saveState()
                canvas.setFont(BODY, 8.5)
                canvas.setFillColor(MUTED)
                canvas.drawString(left, letter[1] - 0.52 * inch, head)
                canvas.drawRightString(right, letter[1] - 0.52 * inch, date)
                canvas.drawString(left, 0.5 * inch, foot)
                canvas.drawRightString(
                    right, 0.5 * inch, f"{label} · hoja {document.page} de {total}"
                )
                canvas.setStrokeColor(INK)
                canvas.setLineWidth(0.8)
                canvas.line(left, letter[1] - 0.6 * inch, right, letter[1] - 0.6 * inch)
                canvas.restoreState()

            doc.build(
                [
                    *_top(instrument, size, above),
                    _registry(instrument, students, above),
                    KeepTogether(_boxes(instrument)),
                ],
                onFirstPage=on_page,
                onLaterPages=on_page,
            )
            return buffer.getvalue(), doc.page

        _, pages = build(1)
        return build(pages)[0]
