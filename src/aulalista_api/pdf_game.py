"""Acomoda y dibuja en Carta el memorama, la lotería y la sopa de letras (spec 0029).

Medidas en px como en `pdf_worksheet`. El acomodo sale de los datos: mismo contenido,
mismo juego.
"""

from __future__ import annotations

import hashlib
import json
import math
import random
import unicodedata
from collections.abc import Sequence

from reportlab.lib.pagesizes import letter

from aulalista_api.game import CaraDibujo, Game, Loteria, Memorama, Sopa
from aulalista_api.pdf_markdown import _RENDER_LOCK, BODY, BOLD, TITLE
from aulalista_api.pdf_worksheet import (
    BOTTOM,
    LEFT,
    PAGE_H,
    PAGE_W,
    RIGHT,
    TOP,
    WIDTH,
    Sheet,
)

SIN_LISTA, MIN_BOARDS, MAX_BOARDS = 12, 4, 40
_CUT = (7.0, 5.0)
# Intentos acotados: un juego que no se puede armar se rechaza, nunca se queda dando vueltas.
_BOARD_TRIES, _SOUP_TRIES, _FILL_TRIES = 200, 100, 20
_FILL = "ABCDEFGHIJLMNÑOPQRSTUVZ"
_BAD_WORDS = (
    "PUTA PUTO PENE CULO CACA PEDO VERGA MIERDA CHINGA PENDEJO CABRON COÑO TETA JOTO "
    "PITO MAMADA PUÑETA ZORRA CULERO OJETE NALGA CHICHI"
).split()


class GameLayoutError(Exception):
    """Motivo, en palabras, por el que el juego no se puede acomodar."""


def _rng(game: Game, early: bool) -> random.Random:
    data = json.dumps(
        [game.model_dump(mode="json"), early], ensure_ascii=False, sort_keys=True
    )
    return random.Random(int.from_bytes(hashlib.sha256(data.encode()).digest()[:8]))


# --- Acomodo


def board_count(students: int, one_each: bool) -> int:
    """Uno por cada dos estudiantes (o por cada uno), en hojas de cuatro."""
    if students <= 0:
        return SIN_LISTA
    wanted = students if one_each else math.ceil(students / 2)
    return min(max(math.ceil(wanted / 4) * 4, MIN_BOARDS), MAX_BOARDS)


def boards(cards: int, count: int, rng: random.Random) -> list[list[int]]:
    """Tableros de 9 casillas distintas entre sí; todas las cartas salen en alguno."""
    used = [0] * cards
    seen: set[frozenset[int]] = set()
    out = []
    for _ in range(count):
        for attempt in range(_BOARD_TRIES):
            if attempt:
                pick = rng.sample(range(cards), 9)
            else:
                # Primero las que menos han salido.
                pick = sorted(range(cards), key=lambda i: (used[i], rng.random()))[:9]
            if frozenset(pick) not in seen:
                break
        else:
            raise GameLayoutError("No alcanzan las cartas para tableros distintos.")
        seen.add(frozenset(pick))
        for index in pick:
            used[index] += 1
        rng.shuffle(pick)
        out.append(pick)
    return out


def grid_word(text: str) -> str:
    """Como se escribe en la cuadrícula: mayúsculas, sin acentos y con la Ñ."""
    out = []
    for ch in unicodedata.normalize("NFC", text).upper():
        out.append(ch if ch == "Ñ" else unicodedata.normalize("NFD", ch)[0])
    return "".join(out)


Cell = tuple[int, int]


def _lines(size: int) -> list[list[Cell]]:
    """Todas las filas, columnas y diagonales, en un solo sentido."""
    out: list[list[Cell]] = []
    for dr, dc in ((0, 1), (1, 0), (1, 1), (1, -1)):
        for r in range(size):
            for c in range(size):
                if 0 <= r - dr < size and 0 <= c - dc < size:
                    continue
                line = []
                y, x = r, c
                while 0 <= y < size and 0 <= x < size:
                    line.append((y, x))
                    y, x = y + dr, x + dc
                out.append(line)
    return out


def occurrences(grid: Sequence[str], word: str) -> set[frozenset[Cell]]:
    """Dónde se lee `word`, en las ocho direcciones."""
    found = set()
    for line in _lines(len(grid)):
        for cells in (line, line[::-1]):
            text = "".join(grid[r][c] for r, c in cells)
            start = text.find(word)
            while start >= 0:
                found.add(frozenset(cells[start : start + len(word)]))
                start = text.find(word, start + 1)
    return found


def _clean_grid(
    grid: list[str], words: Sequence[str], placed: Sequence[frozenset[Cell]]
) -> bool:
    if any(len(occurrences(grid, word)) != 1 for word in words):
        return False
    # Una grosería sólo pasa si es parte de una misma respuesta («cacao»).
    return all(
        any(found <= cells for cells in placed)
        for bad in _BAD_WORDS
        for found in occurrences(grid, bad)
    )


def soup(
    words: Sequence[str], early: bool, rng: random.Random
) -> tuple[list[str], list[list[Cell]]]:
    """Cuadrícula y celdas de cada respuesta, en el orden de `words`."""
    size = 8 if early else 11
    directions = [(0, 1), (1, 0)] if early else [(0, 1), (1, 0), (1, 1)]
    order = sorted(range(len(words)), key=lambda i: -len(words[i]))
    for _ in range(_SOUP_TRIES):
        letters: dict[Cell, str] = {}
        placed: list[list[Cell]] = [[] for _ in words]
        used = set()
        for index in order:
            word = words[index]
            options = {}
            for dr, dc in directions:
                fits = []
                for r in range(size - dr * (len(word) - 1)):
                    for c in range(size - dc * (len(word) - 1)):
                        cells = [(r + i * dr, c + i * dc) for i in range(len(word))]
                        if all(
                            letters.get(cell, ch) == ch for cell, ch in zip(cells, word)
                        ):
                            fits.append(cells)
                if fits:
                    options[(dr, dc)] = fits
            if not options:
                break
            direction = rng.choice(list(options))
            used.add(direction)
            placed[index] = rng.choice(options[direction])
            letters.update(zip(placed[index], word))
        else:
            if not early and (1, 1) not in used:
                continue
            sets = [frozenset(cells) for cells in placed]
            for _ in range(_FILL_TRIES):
                grid = [
                    "".join(
                        letters.get((r, c)) or rng.choice(_FILL) for c in range(size)
                    )
                    for r in range(size)
                ]
                if _clean_grid(grid, words, sets):
                    return grid, placed
    raise GameLayoutError(
        "No se pudieron acomodar las respuestas en la sopa: usa palabras más cortas "
        "o cámbialas."
    )


# --- Texto que nunca se corta


def _fit(
    sheet: Sheet,
    text: str,
    size: int,
    smallest: int,
    width: float,
    height: float,
    font: str = BOLD,
) -> tuple[int, list[str]]:
    """El tamaño más grande con el que cabe en la caja sin partir palabras."""
    for current in range(size, smallest - 1, -1):
        if any(sheet.width(word, font, current) > width for word in text.split()):
            continue
        lines = sheet.wrap(text, font, current, width)
        if len(lines) * current * 1.15 <= height:
            return current, lines
    raise GameLayoutError(f"«{text}» no cabe a un tamaño legible: acórtalo.")


def _centered(
    sheet: Sheet,
    x: float,
    y: float,
    size: int,
    lines: list[str],
    font: str = BOLD,
) -> None:
    """Renglones centrados en (x, y)."""
    leading = size * 1.15
    top = y - len(lines) * leading / 2
    for number, line in enumerate(lines):
        sheet.text(x, top + number * leading + size * 0.9, line, size, font, "center")


def _face(
    sheet: Sheet,
    face,
    x: float,
    y: float,
    w: float,
    h: float,
    sizes: tuple[int, int],
    icon: float,
) -> None:
    """Un dibujo o un texto centrado en la caja (x, y, w, h)."""
    if isinstance(face, CaraDibujo):
        side = min(icon, w - 16, h - 16)
        sheet.icon(face.dibujo, x + (w - side) / 2, y + (h - side) / 2, side)
        return
    size, lines = _fit(sheet, face.texto, *sizes, w - 16, h - 14)
    _centered(sheet, x + w / 2, y + h / 2, size, lines)


# --- Piezas de página


def _page_break(sheet: Sheet) -> None:
    sheet.canvas.showPage()
    sheet.canvas.scale(letter[0] / PAGE_W, letter[1] / PAGE_H)


def _head(sheet: Sheet, title: str, subtitle: str, student: bool = False) -> float:
    """Título e instrucción; devuelve dónde empieza lo demás."""
    y = TOP
    for width_check, size, font, leading in (
        (title, 28, TITLE, 30),
        (subtitle, 16, BODY, 22),
    ):
        if any(sheet.width(w, font, size) > WIDTH for w in width_check.split()):
            raise GameLayoutError(f"«{width_check}» no cabe en la página: acórtalo.")
        for line in sheet.wrap(width_check, font, size, WIDTH):
            sheet.text(LEFT, y + size, line, size, font)
            y += leading
        y += 2
    if student:
        y += 8
        sheet.text(LEFT, y + 16, "Nombre:", 16, BOLD)
        sheet.line(LEFT + 72, y + 18, RIGHT - 190, y + 18, 1)
        sheet.text(RIGHT - 175, y + 16, "Fecha:", 16, BOLD)
        sheet.line(RIGHT - 118, y + 18, RIGHT, y + 18, 1)
        y += 26
    return y + 12


def _cut_grid(
    sheet: Sheet, count: int, columns: int, top: float, w: float, h: float
) -> list[tuple[float, float]]:
    """Líneas punteadas para recortar; devuelve la esquina de cada tarjeta."""
    rows = math.ceil(count / columns)
    in_row = [min(columns, count - r * columns) for r in range(rows)]
    for r in range(rows + 1):
        across = max(in_row[max(r - 1, 0) : r + 1])
        sheet.line(LEFT, top + r * h, LEFT + across * w, top + r * h, 1.4, _CUT)
    for r, cards in enumerate(in_row):
        for c in range(cards + 1):
            x = LEFT + c * w
            sheet.line(x, top + r * h, x, top + (r + 1) * h, 1.4, _CUT)
    return [(LEFT + i % columns * w, top + i // columns * h) for i in range(count)]


# --- Un dibujante por juego


def _memorama(sheet: Sheet, game: Memorama, rng: random.Random) -> None:
    cards = [face for pair in game.pares for face in (pair.a, pair.b)]
    rng.shuffle(cards)
    columns = 3 if len(cards) == 12 else 4
    top = _head(sheet, game.titulo, game.instruccion)
    w = WIDTH / columns
    h = (PAGE_H - BOTTOM - 14 - top) / math.ceil(len(cards) / columns)
    for face, (x, y) in zip(cards, _cut_grid(sheet, len(cards), columns, top, w, h)):
        _face(sheet, face, x, y, w, h, (44, 14), 124)


def _loteria(sheet: Sheet, game: Loteria, students: int, rng: random.Random) -> None:
    cards = game.cartas
    count = board_count(students, game.uno_por_estudiante)
    gap = 26
    bw = (WIDTH - gap) / 2
    for number, picked in enumerate(boards(len(cards), count, rng)):
        slot = number % 4
        if slot == 0:
            if number:
                _page_break(sheet)
            top = _head(sheet, game.titulo, game.instruccion)
            bh = (PAGE_H - BOTTOM - 10 - top - gap) / 2
        x = LEFT + slot % 2 * (bw + gap)
        y = top + slot // 2 * (bh + gap)
        sheet.text(x + 2, y + 17, f"Tablero {number + 1}", 15, BOLD)
        y0, hh = y + 26, bh - 26
        sheet.box(x, y0, bw, hh, 10, 3)
        for k in (1, 2):
            sheet.line(x + k * bw / 3, y0, x + k * bw / 3, y0 + hh, 1.6)
            sheet.line(x, y0 + k * hh / 3, x + bw, y0 + k * hh / 3, 1.6)
        for cell, index in enumerate(picked):
            _face(
                sheet,
                cards[index].casilla,
                x + cell % 3 * bw / 3,
                y0 + cell // 3 * hh / 3,
                bw / 3,
                hh / 3,
                (40, 20),
                84,
            )
    _page_break(sheet)
    top = _head(
        sheet,
        "Cartas para cantar",
        "Para la docente: recorta, revuelve y lee en voz alta lo grande. Lo que se busca "
        "en el tablero está abajo, en chico.",
    )
    w, h = WIDTH / 4, (PAGE_H - BOTTOM - 14 - top) / 4
    for card, (x, y) in zip(cards, _cut_grid(sheet, len(cards), 4, top, w, h)):
        size, lines = _fit(sheet, card.cantar, 44, 14, w - 20, h - 76)
        _centered(sheet, x + w / 2, y + (h - 60) / 2 + 6, size, lines)
        answer = card.casilla
        if isinstance(answer, CaraDibujo):
            sheet.icon(answer.dibujo, x + w / 2 - 24, y + h - 58, 48)
        else:
            text = answer.texto
            # «= 24» sólo cuando lo cantado es una cuenta y la casilla su resultado.
            if text.isdigit() and any(ch in "+−-×÷" for ch in card.cantar):
                text = f"= {text}"
            size, lines = _fit(sheet, text, 16, 14, w - 16, 44, BODY)
            _centered(sheet, x + w / 2, y + h - 30, size, lines, BODY)


def _letters(sheet: Sheet, grid: list[str], top: float, cell: float) -> float:
    """La cuadrícula centrada; devuelve su borde izquierdo (de la primera letra)."""
    size = len(grid)
    x0 = LEFT + (WIDTH - size * cell) / 2
    sheet.box(x0 - 8, top, size * cell + 16, size * cell + 16, 12, 2.5)
    for r, row in enumerate(grid):
        for c, ch in enumerate(row):
            middle = top + 8 + (r + 0.5) * cell
            sheet.text(
                x0 + (c + 0.5) * cell,
                middle + cell * 0.2,
                ch,
                cell * 0.57,
                BODY,
                "center",
            )
    return x0


def _clue_layout(
    sheet: Sheet, game: Sopa, size: int
) -> tuple[list[list[str]], list[float]]:
    lines, heights = [], []
    for clue in game.pistas:
        if isinstance(clue.pista, CaraDibujo):
            lines.append([])
            heights.append(44.0)
            continue
        text = clue.pista.texto
        width = WIDTH - 36 - 170
        if any(sheet.width(w, BODY, size) > width for w in text.split()):
            raise GameLayoutError(f"«{text}» no cabe a un tamaño legible: acórtalo.")
        lines.append(sheet.wrap(text, BODY, size, width))
        heights.append(max(len(lines[-1]) * size * 1.2, 28.0))
    return lines, heights


def _sopa(sheet: Sheet, game: Sopa, early: bool, rng: random.Random) -> None:
    words = [grid_word(clue.respuesta) for clue in game.pistas]
    grid, placed = soup(words, early, rng)
    instruction = (
        "Escribe cada palabra y búscala. Van acostadas o paradas."
        if early
        else "Lee cada pista, escribe la palabra que falta y búscala en la sopa. Las "
        "palabras pueden ir acostadas, paradas o en diagonal."
    )
    top = _head(sheet, game.titulo, instruction, student=True)
    cells = (56, 52, 48) if early else (44, 40, 36)
    sizes = (22, 20, 18, 16) if early else (18, 17, 16, 15, 14)
    for cell, size in [(c, s) for c in cells for s in sizes]:
        lines, heights = _clue_layout(sheet, game, size)
        start = top + len(grid) * cell + 16 + 18
        spare = PAGE_H - BOTTOM - start - sum(heights)
        if spare >= 4 * len(heights):
            break
    else:
        raise GameLayoutError("Las pistas no caben bajo la sopa: acórtalas.")
    _letters(sheet, grid, top, cell)
    y = start
    gap = min(spare / len(heights), 22)
    for number, (clue, text, height) in enumerate(zip(game.pistas, lines, heights)):
        sheet.number(LEFT, y + 13, number + 1)
        if isinstance(clue.pista, CaraDibujo):
            sheet.icon(clue.pista.dibujo, LEFT + 40, y - 6, 46)
            sheet.line(LEFT + 100, y + 34, LEFT + 300, y + 34, 1.4)
        else:
            sheet.paragraph(LEFT + 36, y + 13 - size * 0.65, text, size, size * 1.2)
            last = y + 13 - size * 0.65 + (len(text) - 1) * size * 1.2 + size
            x = LEFT + 46 + sheet.width(text[-1], BODY, size)
            sheet.line(x, last + 3, min(x + 170, RIGHT), last + 3, 1.4)
        y += height + gap

    _page_break(sheet)
    top = _head(sheet, "Respuestas · para la docente", game.titulo)
    cell = 56 if early else 44
    x0 = _letters(sheet, grid, top, cell)
    canvas = sheet.canvas
    for cells_of_word in placed:
        (r0, c0), (r1, c1) = cells_of_word[0], cells_of_word[-1]
        radius = cell * 0.4
        length = math.hypot(r1 - r0, c1 - c0) * cell
        sheet.pen(2.2)
        canvas.saveState()
        canvas.translate(x0 + (c0 + 0.5) * cell, PAGE_H - (top + 8 + (r0 + 0.5) * cell))
        canvas.rotate(-math.degrees(math.atan2(r1 - r0, c1 - c0)))
        canvas.roundRect(-radius, -radius, length + 2 * radius, 2 * radius, radius)
        canvas.restoreState()
    y = top + len(grid) * cell + 16 + 36
    for number, clue in enumerate(game.pistas):
        x = LEFT + number % 2 * WIDTH / 2
        row = y + number // 2 * 34
        sheet.number(x, row, number + 1)
        sheet.text(x + 36, row + 6, clue.respuesta, 18, BOLD)


def render_game_pdf(game: Game, *, early: bool, students: int = 0) -> bytes:
    """`students` sólo decide cuántos tableros de lotería se imprimen."""
    with _RENDER_LOCK:
        sheet = Sheet(game.titulo)
        rng = _rng(game, early)
        if isinstance(game, Memorama):
            _memorama(sheet, game, rng)
        elif isinstance(game, Loteria):
            _loteria(sheet, game, students, rng)
        else:
            _sopa(sheet, game, early, rng)
        return sheet.finish()
