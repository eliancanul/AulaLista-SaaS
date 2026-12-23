"""Dibuja en Carta la hoja de trabajo con dibujos y su hoja de respuestas (spec 0026).

Las medidas son px de una página de 816×1056 con origen arriba a la izquierda,
como en los mockups. Cada consigna es un bloque con altura mínima y preferida:
si las mínimas no caben en la página, la hoja se rechaza. Todo va en negro.
"""

from __future__ import annotations

import math
import re
from collections.abc import Callable
from io import BytesIO
from typing import NamedTuple

from reportlab.lib.colors import black, white
from reportlab.lib.pagesizes import letter
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfgen.canvas import Canvas

from .pdf_markdown import _RENDER_LOCK, BODY, BOLD, TITLE, _fonts
from .worksheet import (
    ColorearFraccion,
    Comparar,
    CompletarA,
    Contar,
    Escribir,
    Jarras,
    LeerFraccion,
    Problema,
    RectaFraccion,
    Relacionar,
    Silabas,
    Votos,
    Worksheet,
    nfc,
)
from .worksheet_icons import ICONS

PAGE_W, PAGE_H = 816, 1056
LEFT, TOP, BOTTOM = 46, 32, 26
WIDTH = PAGE_W - 2 * LEFT
RIGHT = LEFT + WIDTH
GAP = 16
_PATH_TOKEN = re.compile(r"[A-Za-z]|-?(?:\d+\.?\d*|\.\d+)")
_PATH_ARGS = {"M": 2, "L": 2, "H": 1, "V": 1, "C": 6, "S": 4, "Q": 4, "Z": 0}


class WorksheetError(Exception):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


class Block(NamedTuple):
    low: float
    high: float
    draw: Callable[[float, float], None]  # (arriba, alto)


def trace_path(path, data: str) -> None:
    """Pasa un trazo SVG (M L H V C S Q Z, absolutos o relativos) a `path`."""
    tokens = _PATH_TOKEN.findall(data)
    index = 0
    command = ""
    x = y = start_x = start_y = 0.0
    control: tuple[float, float] | None = None
    while index < len(tokens):
        if tokens[index].isalpha():
            command = tokens[index]
            index += 1
        kind = command.upper()
        count = _PATH_ARGS[kind]
        args = [float(t) for t in tokens[index : index + count]]
        index += count
        dx, dy = (x, y) if command.islower() else (0.0, 0.0)
        next_control = None
        if kind == "Z":
            path.close()
            x, y = start_x, start_y
        elif kind == "M":
            x, y = start_x, start_y = args[0] + dx, args[1] + dy
            path.moveTo(x, y)
            command = "l" if command == "m" else "L"
        elif kind in "LHV":
            if kind == "H":
                x = args[0] + dx
            elif kind == "V":
                y = args[0] + dy
            else:
                x, y = args[0] + dx, args[1] + dy
            path.lineTo(x, y)
        else:
            points = [(args[i] + dx, args[i + 1] + dy) for i in range(0, len(args), 2)]
            if kind == "Q":
                (qx, qy), (ex, ey) = points
                first = (x + 2 / 3 * (qx - x), y + 2 / 3 * (qy - y))
                second = (ex + 2 / 3 * (qx - ex), ey + 2 / 3 * (qy - ey))
            else:
                if kind == "S":
                    mirrored = (
                        (2 * x - control[0], 2 * y - control[1]) if control else (x, y)
                    )
                    points.insert(0, mirrored)
                first, second, (ex, ey) = points
                next_control = second
            path.curveTo(*first, *second, ex, ey)
            x, y = ex, ey
        control = next_control


class Sheet:
    """Canvas en px con origen arriba."""

    def __init__(self, title: str):
        self.coverage = _fonts()
        self.buffer = BytesIO()
        self.canvas = Canvas(self.buffer, pagesize=letter, pageCompression=1)
        self.canvas.setTitle(title)
        self.canvas.setAuthor("")
        self.canvas.scale(letter[0] / PAGE_W, letter[1] / PAGE_H)
        self._icons: set[str] = set()

    def finish(self) -> bytes:
        self.canvas.showPage()
        self.canvas.save()
        return self.buffer.getvalue()

    # --- Texto

    def width(self, text: str, font: str, size: float) -> float:
        if any(ord(ch) not in self.coverage[font] for ch in text):
            raise WorksheetError("worksheet_unprintable_text")
        return pdfmetrics.stringWidth(text, font, size)

    def wrap(self, text: str, font: str, size: float, width: float) -> list[str]:
        """Parte en renglones; una palabra más ancha que el renglón se corta."""
        lines = [""]
        for word in text.split():
            candidate = f"{lines[-1]} {word}".strip()
            if self.width(candidate, font, size) <= width:
                lines[-1] = candidate
                continue
            if lines[-1]:
                lines.append("")
            for ch in word:
                if lines[-1] and self.width(lines[-1] + ch, font, size) > width:
                    lines.append("")
                lines[-1] += ch
        return lines

    def fit(
        self, text: str, font: str, size: float, width: float, smallest: float = 14
    ) -> float:
        """Tamaño de letra con el que `text` cabe en un solo renglón."""
        while self.width(text, font, size) > width:
            size -= 1
            if size < smallest:
                raise WorksheetError("worksheet_text_too_long")
        return size

    def text(
        self,
        x: float,
        y: float,
        value: str,
        size: float,
        font: str = BODY,
        align: str = "left",
    ) -> float:
        width = self.width(value, font, size)
        x -= {"left": 0, "center": width / 2, "right": width}[align]
        self.canvas.setFillColor(black)
        self.canvas.setFont(font, size)
        self.canvas.drawString(x, PAGE_H - y, value)
        return width

    def paragraph(
        self,
        x: float,
        top: float,
        lines: list[str],
        size: float,
        leading: float,
        font: str = BODY,
    ) -> float:
        for number, line in enumerate(lines):
            self.text(x, top + number * leading + size, line, size, font)
        return top + len(lines) * leading

    # --- Trazos

    def pen(self, width: float, dash: tuple[float, ...] = ()) -> None:
        self.canvas.setStrokeColor(black)
        self.canvas.setLineWidth(width)
        self.canvas.setLineCap(1)
        self.canvas.setLineJoin(1)
        self.canvas.setDash(list(dash))

    def line(self, x1, y1, x2, y2, width: float = 1.5, dash=()) -> None:
        self.pen(width, dash)
        self.canvas.line(x1, PAGE_H - y1, x2, PAGE_H - y2)

    def box(self, x, y, w, h, radius: float = 10, width: float = 2.5, dash=()) -> None:
        self.pen(width, dash)
        self.canvas.roundRect(x, PAGE_H - y - h, w, h, radius)

    def circle(self, x, y, r, width: float = 2) -> None:
        self.pen(width)
        self.canvas.circle(x, PAGE_H - y, r)

    def path(self, data: str):
        path = self.canvas.beginPath()
        trace_path(path, data)
        return path

    def flip(self) -> None:
        """Pasa el canvas a y hacia abajo, para dibujar trazos SVG."""
        self.canvas.translate(0, PAGE_H)
        self.canvas.scale(1, -1)

    def hatch(self, data: str, x1: float, y1: float, x2: float, y2: float) -> None:
        """Raya en diagonal la región `data`, contenida en (x1, y1)-(x2, y2).

        Usa coordenadas con y hacia abajo (canvas volteado).
        """
        c = self.canvas
        c.saveState()
        c.clipPath(self.path(data), stroke=0, fill=0)
        self.pen(1.2)
        # Más inclinado que 45° para no confundirse con los cortes de octavos.
        run = (y2 - y1) / 2
        offset = x1 - run
        while offset < x2:
            c.line(offset, y1, offset + run, y2)
            offset += 8
        c.restoreState()

    def icon(self, name: str, x: float, y: float, size: float) -> None:
        """Cada dibujo es un XObject que se reutiliza en cada aparición."""
        c = self.canvas
        form = f"icon_{name}"
        if name not in self._icons:
            self._icons.add(name)
            c.beginForm(form, -8, -8, 108, 108)
            c.translate(0, 100)
            c.scale(1, -1)
            self.pen(3.8)
            c.drawPath(self.path(ICONS[name].trazo), stroke=1, fill=0)
            c.endForm()
        c.saveState()
        c.translate(x, PAGE_H - y - size)
        c.scale(size / 100, size / 100)
        c.doForm(form)
        c.restoreState()

    # --- Piezas compartidas

    def number(self, x: float, y: float, value: int) -> None:
        self.circle(x + 13, y, 13)
        self.text(x + 13, y + 5.5, str(value), 15, BOLD, "center")

    def fraction(self, x: float, y: float, top: int, bottom: int) -> None:
        """Fracción apilada centrada en (x, y)."""
        self.text(x, y - 5, str(top), 21, BOLD, "center")
        self.line(x - 13, y, x + 13, y, 2)
        self.text(x, y + 19, str(bottom), 21, BOLD, "center")

    def ruled_line(self, x1: float, x2: float, top: float) -> None:
        """Renglón doble con guía punteada en medio."""
        self.line(x1, top, x2, top)
        self.line(x1, top + 23, x2, top + 23, 0.7, (4, 4))
        self.line(x1, top + 46, x2, top + 46)


def _titled(
    sheet: Sheet,
    number: int,
    title: str,
    low: float,
    high: float,
    body: Callable[[float, float], None],
    head: float = 0,
) -> Block:
    lines = sheet.wrap(title, BOLD, 20, WIDTH - 36)
    head = head or len(lines) * 26 + 10

    def draw(top: float, height: float) -> None:
        sheet.number(LEFT, top + 13, number)
        sheet.paragraph(LEFT + 36, top - 1, lines, 20, 26, BOLD)
        body(top + head, height - head)

    return Block(head + low, head + high, draw)


def _both(items, feminine: str, masculine: str) -> str:
    return feminine if all(ICONS[n].genero == "f" for n in items) else masculine


# --- Un dibujante por tipo de ejercicio


def _contar(sheet: Sheet, ex: Contar, n: int) -> list[Block]:
    rows = len(ex.filas)

    def body(top: float, height: float) -> None:
        row_h = height / rows
        for index, row in enumerate(ex.filas):
            middle = top + row_h * (index + 0.5)
            sheet.icon(row.dibujo, LEFT, middle - 29, 58)
            sheet.line(LEFT + 70, middle - 27, LEFT + 70, middle + 27, 3)
            for i in range(row.cantidad):
                sheet.icon(row.dibujo, LEFT + 84 + i * 56, middle - 25, 50)
            sheet.box(RIGHT - 60, middle - 29, 60, 58)
            sheet.line(
                LEFT, top + row_h * (index + 1), RIGHT, top + row_h * (index + 1), 0.6
            )

    word = _both([r.dibujo for r in ex.filas], "cuántas", "cuántos")
    title = f"Cuenta y escribe {word} hay."
    return [_titled(sheet, n, title, rows * 62, rows * 81, body)]


def _comparar(sheet: Sheet, ex: Comparar, n: int) -> list[Block]:
    def body(top: float, height: float) -> None:
        for side, group in enumerate(ex.grupos):
            x = LEFT + side * (WIDTH - 340)
            sheet.box(x, top, 340, height)
            rows = [min(group.cantidad, 5), max(group.cantidad - 5, 0)]
            rows = [count for count in rows if count]
            y = top + (height - len(rows) * 56) / 2
            for row, count in enumerate(rows):
                start = x + 170 - count * 30
                for i in range(count):
                    sheet.icon(group.dibujo, start + i * 60 + 5, y + row * 56 + 3, 50)
        sheet.text(PAGE_W / 2, top + height / 2 + 6, "o", 18, BOLD, "center")

    return [_titled(sheet, n, "Encierra dónde hay más.", 124, 150, body)]


def _completar_a(sheet: Sheet, ex: CompletarA, n: int) -> list[Block]:
    def body(top: float, height: float) -> None:
        width = WIDTH - 148
        sheet.box(LEFT, top, width, height)
        for i in range(ex.hay):
            sheet.icon(ex.dibujo, LEFT + 9 + i * 56, top + height / 2 - 27, 52)
        sheet.text(RIGHT - 72, top + height / 2 + 6, "Faltan", 17, BODY, "right")
        sheet.box(RIGHT - 62, top + height / 2 - 31, 62, 62)

    icon = ICONS[ex.dibujo]
    article = "las" if icon.genero == "f" else "los"
    title = f"Debe haber {ex.meta} {icon.plural}. Dibuja {article} que faltan."
    return [_titled(sheet, n, title, 80, 128, body)]


def _silabas(sheet: Sheet, ex: Silabas, n: int) -> list[Block]:
    rows = (len(ex.palabras) + 1) // 2

    def body(top: float, height: float) -> None:
        sheet.box(LEFT, top, WIDTH, 56, dash=(8, 6), width=2)
        bank = ex.bank()
        slot = WIDTH / len(bank)
        for i, syllable in enumerate(bank):
            x = LEFT + slot * (i + 0.5)
            size = sheet.fit(syllable, BOLD, 26, slot - 12)
            sheet.text(x, top + 37, syllable, size, BOLD, "center")
        start = top + 68
        row_h = (height - 68) / rows
        column = WIDTH / 2
        for index, word in enumerate(ex.palabras):
            x = LEFT + (index % 2) * column
            middle = start + row_h * (index // 2 + 0.5)
            icon = min(100, row_h - 8)
            sheet.icon(word.dibujo, x + (100 - icon) / 2, middle - icon / 2, icon)
            count = len(word.silabas)
            box_w = min(78, (column - 114 - 6 * count) / count)
            for i, syllable in enumerate(word.silabas):
                box_x = x + 114 + i * (box_w + 6)
                sheet.box(box_x, middle - 29, box_w, 58, width=2)
                if i != word.falta:
                    value = syllable.upper()
                    size = sheet.fit(value, BOLD, 29, box_w - 8)
                    sheet.text(
                        box_x + box_w / 2, middle + 10, value, size, BOLD, "center"
                    )

    return [
        _titled(
            sheet,
            n,
            "Mira el dibujo y completa la palabra.",
            68 + rows * 78,
            68 + rows * 120,
            body,
        )
    ]


def _relacionar(sheet: Sheet, ex: Relacionar, n: int) -> list[Block]:
    rows = len(ex.pares)

    def body(top: float, height: float) -> None:
        row_h = height / rows
        words = ex.words()
        for index, (pair, word) in enumerate(zip(ex.pares, words)):
            middle = top + row_h * (index + 0.5)
            icon = min(100, row_h - 8)
            sheet.icon(pair.dibujo, LEFT + (100 - icon) / 2, middle - icon / 2, icon)
            for x in (LEFT + 136, LEFT + 446):
                sheet.canvas.setFillColor(black)
                sheet.canvas.circle(x, PAGE_H - middle, 6.5, stroke=0, fill=1)
            size = sheet.fit(word, BOLD, 26, RIGHT - LEFT - 466, smallest=16)
            sheet.text(LEFT + 466, middle + size * 0.34, word, size, BOLD)

    title = "Une cada dibujo con su palabra."
    return [_titled(sheet, n, title, rows * 68, rows * 118, body)]


def _escribir(sheet: Sheet, ex: Escribir, n: int) -> list[Block]:
    lines = ex.renglones
    boxed = ex.recuadro or bool(ex.dibujos)
    low = lines * 46 + (lines - 1) * 14 + 4
    high = lines * 46 + (lines - 1) * 26 + 4
    if boxed:
        low, high = max(low, 120), max(high, 190)

    def body(top: float, height: float) -> None:
        x = LEFT
        if boxed:
            sheet.box(LEFT, top, 240, height, radius=16)
            x = LEFT + 266
        if ex.dibujos:
            size = min(210 / len(ex.dibujos), height - 24, 120)
            start = LEFT + 120 - size * len(ex.dibujos) / 2
            for i, name in enumerate(ex.dibujos):
                sheet.icon(name, start + i * size, top + height - size - 12, size)
        step = 0 if lines == 1 else min((height - 50) / (lines - 1), 72)
        for i in range(lines):
            first = top + (height - 50 - step * (lines - 1)) / 2
            sheet.ruled_line(x, RIGHT, first + 2 + i * step)

    return [_titled(sheet, n, ex.consigna, low, high, body)]


def _votos(sheet: Sheet, ex: Votos, n: int) -> list[Block]:
    rows = len(ex.opciones)

    def counting(top: float, height: float) -> None:
        row_h = height / rows
        for index, option in enumerate(ex.opciones):
            middle = top + row_h * (index + 0.5)
            name = ICONS[option.dibujo].nombre.capitalize()
            sheet.text(LEFT, middle + 6, name, 17, BOLD)
            for i in range(option.votos):
                sheet.icon(option.dibujo, LEFT + 98 + i * 58, middle - 24, 48)
            sheet.box(RIGHT - 104, middle - 25, 50, 50)
            sheet.text(RIGHT, middle + 6, "votos", 16, BODY, "right")
            sheet.line(
                LEFT, top + row_h * (index + 1), RIGHT, top + row_h * (index + 1), 0.6
            )

    def graph(top: float, height: float) -> None:
        cell = (height - 34) / 8
        base = top + 6 + cell * 8
        for value in range(1, 9):
            sheet.text(
                LEFT + 62,
                base - cell * (value - 0.5) + 5,
                str(value),
                15,
                BODY,
                "right",
            )
        step = 620 / rows
        for index, option in enumerate(ex.opciones):
            middle = LEFT + 80 + step * (index + 0.5)
            for level in range(8):
                sheet.box(
                    middle - 45,
                    base - cell * (level + 1),
                    90,
                    cell,
                    radius=0,
                    width=1.6,
                )
            name = ICONS[option.dibujo].nombre.capitalize()
            sheet.text(middle, base + 24, name, 17, BOLD, "center")
        sheet.line(LEFT + 74, base, LEFT + 700, base, 3)

    questions = [sheet.wrap(q, BODY, 17, WIDTH - 130) for q in ex.questions()]
    text_h = sum(len(q) for q in questions) * 22

    def answering(top: float, height: float) -> None:
        extra = (height - text_h) / len(questions)
        y = top
        for lines in questions:
            y = sheet.paragraph(LEFT, y, lines, 17, 22) + extra
            baseline = y - extra - 3
            after = LEFT + sheet.width(lines[-1], BODY, 17) + 8
            sheet.line(after, baseline, after + 110, baseline)

    return [
        _titled(sheet, n, "Cuenta los votos.", rows * 56, rows * 63, counting),
        _titled(sheet, n + 1, "Colorea un cuadrito por cada voto.", 226, 308, graph),
        _titled(
            sheet,
            n + 2,
            "Mira tu gráfica y contesta.",
            text_h + 3 * 8,
            text_h + 3 * 22,
            answering,
        ),
    ]


def _sector(cx: float, cy: float, r: float, index: int, parts: int) -> str:
    """Rebanada `index` de `parts`, desde arriba en el sentido del reloj."""
    if parts == 2:
        # Dos cuartos de círculo: un solo arco de Bézier no basta para medio.
        first, second = _arc(cx, cy, r, index * 2, 4), _arc(cx, cy, r, index * 2 + 1, 4)
        return f"M{cx} {cy}L{first[0]} {first[1]}C{first[2]}C{second[2]}Z"
    x, y, curve = _arc(cx, cy, r, index, parts)
    return f"M{cx} {cy}L{x} {y}C{curve}Z"


def _arc(cx, cy, r, index: int, parts: int) -> tuple[float, float, str]:
    step = 2 * math.pi / parts
    a, b = index * step - math.pi / 2, (index + 1) * step - math.pi / 2
    k = 4 / 3 * math.tan(step / 4) * r
    x1, y1 = cx + r * math.cos(a), cy + r * math.sin(a)
    x2, y2 = cx + r * math.cos(b), cy + r * math.sin(b)
    numbers = (
        x1 - k * math.sin(a),
        y1 + k * math.cos(a),
        x2 + k * math.sin(b),
        y2 - k * math.cos(b),
        x2,
        y2,
    )
    return round(x1, 3), round(y1, 3), " ".join(f"{v:.3f}" for v in numbers)


def _leer_fraccion(sheet: Sheet, ex: LeerFraccion, n: int) -> list[Block]:
    def body(top: float, height: float) -> None:
        r = min(56, height / 2 - 2)
        column = WIDTH / len(ex.figuras)
        for index, figure in enumerate(ex.figuras):
            cx = LEFT + column * (index + 0.5) - 27
            cy = top + height / 2
            sheet.canvas.saveState()
            sheet.flip()
            for part in range(figure.rayadas):
                data = _sector(cx, cy, r, part, figure.partes)
                sheet.hatch(data, cx - r, cy - r, cx + r, cy + r)
            sheet.canvas.restoreState()
            for part in range(figure.partes):
                angle = part * 2 * math.pi / figure.partes - math.pi / 2
                sheet.line(
                    cx,
                    cy,
                    cx + r * math.cos(angle),
                    cy + r * math.sin(angle),
                    2.2,
                )
            sheet.circle(cx, cy, r, 2.4)
            box_x = cx + r + 16
            sheet.box(box_x, cy - 46, 38, 36, radius=6, width=2)
            sheet.line(box_x, cy, box_x + 38, cy, 2.5)
            sheet.box(box_x, cy + 10, 38, 36, radius=6, width=2)

    title = "Escribe qué fracción está rayada."
    return [_titled(sheet, n, title, 98, 118, body)]


def _colorear_fraccion(sheet: Sheet, ex: ColorearFraccion, n: int) -> list[Block]:
    rows = len(ex.fracciones)

    def body(top: float, height: float) -> None:
        row_h = height / rows
        for index, fraction in enumerate(ex.fracciones):
            y = top + row_h * index
            bar = row_h - 12
            sheet.fraction(
                LEFT + 20, y + bar / 2, fraction.numerador, fraction.denominador
            )
            width = 640 / fraction.denominador
            for part in range(fraction.denominador):
                sheet.box(LEFT + 60 + part * width, y, width, bar, radius=0, width=2.2)

    title = "Colorea la parte que se pide."
    return [_titled(sheet, n, title, rows * 56, rows * 80, body)]


def _recta_fraccion(sheet: Sheet, ex: RectaFraccion, n: int) -> list[Block]:
    title = "Marca en la recta:"

    def body(top: float, height: float) -> None:
        x = LEFT + 36 + sheet.width(title, BOLD, 20) + 30
        for fraction in ex.fracciones:
            sheet.fraction(x, top - 36, fraction.numerador, fraction.denominador)
            x += 46
        y = top + height / 2 - 6
        start, end = LEFT + 30, RIGHT - 30
        sheet.line(start, y, end, y, 2.4)
        for i in range(9):
            x = start + (end - start) * i / 8
            half = 16 if i in (0, 8) else 9
            sheet.line(x, y - half, x, y + half, 2.4)
        sheet.text(start, y + 38, "0", 18, BOLD, "center")
        sheet.text(end, y + 38, "1", 18, BOLD, "center")

    return [_titled(sheet, n, title, 74, 90, body, head=54)]


_JAR = (
    "M30 14V146q0 6 6 6H98q6 0 6-6V14M24 14H110M104 42h14q14 0 14 16v32q0 16-14 16h-14"
)


def _jarras(sheet: Sheet, ex: Jarras, n: int) -> list[Block]:
    def body(top: float, height: float) -> None:
        scale = min((height - 34) / 148, 1.2)
        column = WIDTH / len(ex.cuartos)
        c = sheet.canvas
        for index, quarters in enumerate(ex.cuartos):
            middle = LEFT + column * (index + 0.5)
            c.saveState()
            c.translate(middle - 78 * scale, PAGE_H - top + 10 * scale)
            c.scale(scale, scale)
            # Dentro de la jarra: caja de 150×162 con y hacia abajo.
            c.scale(1, -1)
            level = 150 - quarters * 15
            water = f"M30 {level}H104V146q0 6-6 6H36q-6 0-6-6Z"
            sheet.hatch(water, 30, level, 104, 152)
            sheet.pen(2)
            c.line(30, level, 104, level)
            for mark in range(1, 9):
                y = 150 - mark * 15
                c.line(30, y, 46 if mark % 4 == 0 else 39, y)
            sheet.pen(2.8)
            c.drawPath(sheet.path(_JAR), stroke=1, fill=0)
            c.restoreState()
            for liter, mark in ((1, 4), (2, 8)):
                x = middle - 78 * scale + 50 * scale
                y = top - 10 * scale + (150 - mark * 15) * scale
                if mark == quarters:
                    y -= 10  # La etiqueta no tapa la línea del agua.
                c.setFillColor(white)
                c.rect(x - 2, PAGE_H - y - 7, 24, 14, stroke=0, fill=1)
                sheet.text(x, y + 4, f"{liter} L", 12, BOLD)
            baseline = top + height - 8
            sheet.line(middle - 70, baseline, middle + 20, baseline)
            sheet.text(middle + 28, baseline, "litros", 17)

    title = "Escribe cuántos litros hay en cada jarra."
    return [_titled(sheet, n, title, 160, 210, body)]


def _problema(sheet: Sheet, ex: Problema, n: int) -> list[Block]:
    text = sheet.wrap(ex.texto, BODY, 17, WIDTH)
    text_h = len(text) * 23 + 8
    unit = sheet.wrap(ex.unidad, BODY, 17, WIDTH - 260)

    answer_h = len(unit) * 22 + 14

    def body(top: float, height: float) -> None:
        sheet.paragraph(LEFT, top - 2, text, 17, 23)
        box_top = top + text_h
        box_h = height - text_h - answer_h
        sheet.box(LEFT, box_top, WIDTH, box_h, width=1.6)
        baseline = box_top + box_h + 30
        x = LEFT + sheet.text(LEFT, baseline, "Respuesta:", 17) + 8
        sheet.line(x, baseline, x + 140, baseline)
        sheet.paragraph(x + 148, baseline - 17, unit, 17, 22)

    title = "Resuelve y dibuja cómo lo pensaste."
    fixed = text_h + answer_h
    return [_titled(sheet, n, title, fixed + 80, fixed + 180, body)]


_DRAWERS = {
    "contar": _contar,
    "comparar": _comparar,
    "completar_a": _completar_a,
    "silabas": _silabas,
    "relacionar": _relacionar,
    "escribir": _escribir,
    "votos": _votos,
    "leer_fraccion": _leer_fraccion,
    "colorear_fraccion": _colorear_fraccion,
    "recta_fraccion": _recta_fraccion,
    "jarras": _jarras,
    "problema": _problema,
}


# --- Páginas


def _header(sheet: Sheet, worksheet: Worksheet, title: str) -> float:
    base = TOP + 14
    for label, x, end in (("Nombre", LEFT, 505), ("Fecha", 523, 737)):
        width = sheet.text(x, base, label, 15)
        sheet.line(x + width + 6, base + 2, end, base + 2)
    # La serif de los títulos no trae ½ ¼ ¾ ⅓ →: ahí va en la letra de consignas.
    font = TITLE if all(ord(ch) in sheet.coverage[TITLE] for ch in title) else BOLD
    lines = sheet.wrap(title, font, 40, WIDTH)
    y = sheet.paragraph(LEFT, base + 16, lines, 40, 42, font) + 14
    if worksheet.rule:
        rule = sheet.wrap(worksheet.rule, BODY, 16, WIDTH)
        y = sheet.paragraph(LEFT, y - 4, rule, 16, 21) + 8
    return y + 8


def _footer(sheet: Sheet, footer: str) -> float:
    """Dibuja el pie y devuelve hasta dónde puede llegar el contenido."""
    if not footer:
        return PAGE_H - BOTTOM
    lines = sheet.wrap(footer, BODY, 11, WIDTH)
    top = PAGE_H - BOTTOM - len(lines) * 14
    sheet.paragraph(LEFT, top, lines, 11, 14)
    return top - 12


def _student_page(worksheet: Worksheet, title: str, footer: str) -> bytes:
    sheet = Sheet(title)
    start = _header(sheet, worksheet, title)
    end = _footer(sheet, footer)
    blocks: list[Block] = []
    for exercise in worksheet.ejercicios:
        drawer = _DRAWERS[exercise.tipo]
        blocks += drawer(sheet, exercise, len(blocks) + 1)
    low = sum(b.low for b in blocks) + GAP * (len(blocks) - 1)
    if low > end - start:
        raise WorksheetError("worksheet_exceeds_one_page")
    stretch = sum(b.high - b.low for b in blocks)
    share = min(1, (end - start - low) / stretch) if stretch else 0
    y = start
    for block in blocks:
        height = block.low + (block.high - block.low) * share
        block.draw(y, height)
        y += height + GAP
    return sheet.finish()


def _answer_page(worksheet: Worksheet, title: str) -> bytes:
    sheet = Sheet(f"Respuestas: {title}")
    y = sheet.paragraph(LEFT, TOP, ["Hoja de respuestas"], 34, 40, TITLE)
    y = sheet.paragraph(LEFT, y, sheet.wrap(title, BODY, 17, WIDTH), 17, 23) + 18
    for number, answers in enumerate(worksheet.answers(), start=1):
        lines = [
            line
            for answer in answers
            for line in sheet.wrap(answer, BODY, 16, WIDTH - 36)
        ]
        if y + len(lines) * 21 > PAGE_H - BOTTOM:
            raise WorksheetError("worksheet_answers_exceed_one_page")
        sheet.number(LEFT, y + 11, number)
        y = sheet.paragraph(LEFT + 36, y, lines, 16, 21) + 16
    return sheet.finish()


# Las dos páginas se dibujan siempre: lo que una rechaza, la otra también.


def render_worksheet(worksheet: Worksheet, *, title: str, footer: str = "") -> bytes:
    """La hoja del alumno: una sola página o WorksheetError."""
    title, footer = nfc(title), nfc(footer)
    with _RENDER_LOCK:
        page = _student_page(worksheet, title, footer)
        _answer_page(worksheet, title)
        return page


def render_answer_sheet(worksheet: Worksheet, *, title: str) -> bytes:
    """Página aparte para la docente; nunca va con las copias del grupo."""
    title = nfc(title)
    with _RENDER_LOCK:
        _student_page(worksheet, title, "")
        return _answer_page(worksheet, title)
