"""Tableros, sopa y PDF de los juegos (spec 0029)."""

import random
from copy import deepcopy
from io import BytesIO

import pytest
from pypdf import PdfReader
from test_game_rules import (
    DRAWN_SOPA,
    LOTERIA,
    MEMORAMA,
    SOPA,
    UP_TO_TEN,
    WORDS,
    _sums,
)

from aulalista_api import pdf_game
from aulalista_api.game_rules import build_game
from aulalista_api.pdf_game import (
    GameLayoutError,
    board_count,
    boards,
    grid_word,
    occurrences,
    render_game_pdf,
    soup,
)


def _pages(raw, early=False, students=0):
    pdf = render_game_pdf(build_game(raw, early=early), early=early, students=students)
    return [
        " ".join(page.extract_text().split()) for page in PdfReader(BytesIO(pdf)).pages
    ]


# --- Regla 4: tableros


@pytest.mark.parametrize(
    "students,one_each,expected",
    [
        (0, False, 12),
        (0, True, 12),
        (1, False, 4),
        (8, False, 4),
        (9, False, 8),
        (28, False, 16),
        (28, True, 28),
        (29, True, 32),
        (90, False, 40),
        (45, True, 40),
    ],
)
def test_how_many_boards(students, one_each, expected):
    assert board_count(students, one_each) == expected


@pytest.mark.parametrize("cards", [12, 13, 16])
@pytest.mark.parametrize("count", [4, 12, 40])
def test_boards_are_different_and_every_card_appears(cards, count):
    for seed in range(30):
        made = boards(cards, count, random.Random(seed))
        assert len(made) == count
        assert all(len(set(board)) == 9 for board in made)
        assert len({frozenset(board) for board in made}) == count
        assert {index for board in made for index in board} == set(range(cards))


def test_boards_that_cannot_differ_are_refused_and_not_looped():
    with pytest.raises(GameLayoutError):
        boards(9, 2, random.Random(1))


def test_few_cells_and_long_words_change_the_board_not_the_rules():
    few = _sums(*UP_TO_TEN)
    pages = _pages(few, early=True, students=28)
    assert len(pages) == 5 and sum(p.count("Tablero ") for p in pages) == 16
    words = "Evaporación Condensación Precipitación Infiltración Nube Río Lago Mar Hielo Vapor Lluvia Granizo".split()
    long = {**LOTERIA, "cartas": [{"cantar": f"Pista de {w}", "casilla": {"texto": w}} for w in words]}  # fmt: skip
    pages = _pages(long, students=28)
    assert any("Precipitación" in page for page in pages[:4])
    sheet = pdf_game.Sheet("x")
    shape = lambda raw: pdf_game._board_shape(  # noqa: E731
        sheet, [c.casilla for c in build_game(raw, early=False).cartas], 349, 400
    )
    assert shape(LOTERIA)[:2] == (3, 3) and shape(long)[:2] == (2, 4)


def test_all_the_cards_of_a_game_share_one_size():
    sheet = pdf_game.Sheet("x")
    small, _ = pdf_game._common_size(sheet, ["Sol", "Produce alimento con luz"], (44, 14), 160, 160)  # fmt: skip
    alone, _ = pdf_game._common_size(sheet, ["Sol"], (44, 14), 160, 160)
    assert small < alone == 44


def test_the_common_size_is_the_one_printed(monkeypatch):
    used = []
    centered = pdf_game._centered
    monkeypatch.setattr(
        pdf_game,
        "_centered",
        lambda *a: (used.append(a[3]), centered(*a))[1],
    )
    raw = deepcopy(MEMORAMA)
    raw["pares"][0]["b"] = {"texto": "Produce alimento con luz"}
    _pages(raw)
    # Dos veces: al validar y al imprimir.
    assert len(used) == 16 and len(set(used)) == 1


def test_the_lottery_pdf_prints_the_boards_and_the_cards_to_sing():
    pages = _pages(LOTERIA, students=28)
    assert len(pages) == 5
    assert sum(page.count("Tablero ") for page in pages[:4]) == 16
    assert "Tablero 16" in pages[3] and "Tablero 17" not in " ".join(pages)
    assert "Cartas para cantar" in pages[-1]
    for card in LOTERIA["cartas"]:
        assert card["cantar"] in pages[-1]
        assert f"= {card['casilla']['texto']}" in pages[-1]


def test_one_board_per_student_when_she_asks():
    pages = _pages({**LOTERIA, "uno_por_estudiante": True}, students=28)
    assert len(pages) == 8 and "Tablero 28" in pages[6]


# --- Regla 5: la sopa

WORDS_EARLY = ["PATO", "GATO", "LUNA", "MESA", "RANA", "VACA", "PERA", "CASA"]
WORDS_UP = ["VAPOR", "NUBE", "LLUVIA", "HIELO", "MONTAÑA", "MAR", "POZO", "GRANIZO"]


@pytest.mark.parametrize("early,words", [(True, WORDS_EARLY), (False, WORDS_UP)])
def test_every_answer_is_written_once_in_the_grid_of_its_grade(early, words):
    size = 8 if early else 12
    for seed in range(40):
        grid, placed = soup(words, early, random.Random(seed))
        assert [len(row) for row in grid] == [size] * size
        steps = set()
        for word, cells in zip(words, placed):
            assert "".join(grid[r][c] for r, c in cells) == word
            assert len(occurrences(grid, word)) == 1
            steps.add((cells[1][0] - cells[0][0], cells[1][1] - cells[0][1]))
        if early:
            assert steps <= {(0, 1), (1, 0)}
        else:
            assert (1, 1) in steps and steps <= {(0, 1), (1, 0), (1, 1)}


def test_a_word_read_backwards_counts_and_a_palindrome_counts_once():
    assert len(occurrences(["SOL", "XXX", "LOS"], "SOL")) == 2
    assert len(occurrences(["OSO", "XXX", "XXX"], "OSO")) == 1


def test_accents_go_and_the_enye_stays():
    assert grid_word("Río") == "RIO"
    assert grid_word("montaña") == "MONTAÑA"
    assert grid_word("pingüino") == "PINGUINO"


def test_the_filler_never_spells_a_swear_word():
    for seed in range(150):
        grid, placed = soup(["SOL", "MAR", "PAN"], True, random.Random(seed))
        for bad in pdf_game._BAD_WORDS:
            for found in occurrences(grid, bad):
                assert any(found <= set(cells) for cells in placed)


def test_an_answer_may_contain_one_but_a_crossing_may_not():
    grid = ["CACAO", "PUTAX", "XXXXX", "XXXXX", "XXXXX"]
    cacao = frozenset((0, c) for c in range(5))
    assert pdf_game._clean_grid(grid[:1] + ["XXXXX"] * 4, ["CACAO"], [cacao])
    assert not pdf_game._clean_grid(grid, ["CACAO"], [cacao])


def test_generation_that_cannot_work_stops_with_a_reason(monkeypatch):
    monkeypatch.setattr(pdf_game, "_FILL", "A")
    monkeypatch.setattr(pdf_game, "_BAD_WORDS", ["AA"])
    with pytest.raises(GameLayoutError, match="No se pudieron acomodar"):
        soup(["SOL", "MES"], True, random.Random(1))
    with pytest.raises(GameLayoutError):
        soup(["ABCDEFGH" * 2], True, random.Random(1))


def test_the_soup_pdf_has_clues_and_an_answer_page(monkeypatch):
    class ovals:
        count = 0

    real = pdf_game.Sheet("x").canvas.__class__.roundRect

    def counted(canvas, *args, **kwargs):
        ovals.count += 1
        real(canvas, *args, **kwargs)

    monkeypatch.setattr("reportlab.pdfgen.canvas.Canvas.roundRect", counted)
    first, answers = _pages(SOPA)
    assert "Nombre:" in first and "Fecha:" in first and "diagonal" in first
    for clue in SOPA["pistas"]:
        assert clue["pista"]["texto"] in first
    # La hoja del alumno no trae las respuestas; la de la docente sí.
    assert "vapor" not in first.split() and "nube" not in first.split()
    assert "Respuestas · para la docente" in answers
    assert all(clue["respuesta"] in answers for clue in SOPA["pistas"])
    # Un marco por página y un óvalo por respuesta, al validar y al imprimir.
    assert ovals.count == 2 * (2 + len(SOPA["pistas"]))
    early_first, _ = _pages(DRAWN_SOPA, early=True)
    assert "diagonal" not in early_first and "pato" not in early_first


# --- Reglas 6 y 7: mismo contenido, mismo juego; nada se corta


@pytest.mark.parametrize(
    "raw", [MEMORAMA, LOTERIA, SOPA], ids=["memorama", "loteria", "sopa"]
)
def test_the_same_content_gives_the_same_game(raw):
    assert _pages(raw, students=20) == _pages(deepcopy(raw), students=20)
    other = deepcopy(raw)
    other["titulo"] += " dos"
    assert [p.replace(" dos", "") for p in _pages(other, students=20)] != _pages(
        raw, students=20
    )


@pytest.mark.parametrize("pairs", range(5, 11))
def test_every_card_is_printed_whole(pairs):
    raw = deepcopy(MEMORAMA)
    words = [f"{word} del huerto grande" for word in WORDS]
    raw["pares"] = [
        {"a": {"dibujo": WORDS[i]}, "b": {"texto": words[i][:24]}} for i in range(pairs)
    ]
    (page,) = _pages(raw)
    for i in range(pairs):
        assert words[i][:24] in page
