"""Hojas de trabajo con dibujos (spec 0026): datos, respuestas y PDF, sin base de datos."""

from __future__ import annotations

import hashlib
import json
import math
import re
import unicodedata
from io import BytesIO

import pytest
from pydantic import ValidationError
from pypdf import PdfReader

from aulalista_api.openai_annex import ANNEX_OUTPUT_SCHEMA, AnnexContentData
from aulalista_api.pdf_annex import (
    PdfGenerationError,
    render_annex_pdf,
    render_answer_sheet_pdf,
)
from aulalista_api.pdf_worksheet import (
    _DRAWERS,
    Sheet,
    WorksheetError,
    render_answer_sheet,
    render_worksheet,
    trace_path,
)
from aulalista_api.worksheet import Worksheet
from aulalista_api.worksheet_icons import ICONS


def _count(dibujo: str, cantidad: int) -> dict:
    return {"dibujo": dibujo, "cantidad": cantidad}


def _word(dibujo: str, silabas: list[str], falta: int) -> dict:
    return {"dibujo": dibujo, "silabas": silabas, "falta": falta}


def contar(*rows) -> dict:
    return {"tipo": "contar", "filas": [_count(*r) for r in rows]}


def comparar(first, second) -> dict:
    return {"tipo": "comparar", "grupos": [_count(*first), _count(*second)]}


def completar(dibujo="pera", hay=6, meta=10) -> dict:
    return {"tipo": "completar_a", "dibujo": dibujo, "hay": hay, "meta": meta}


WORDS = [
    _word("casa", ["ca", "sa"], 1),
    _word("luna", ["lu", "na"], 0),
    _word("gato", ["ga", "to"], 1),
    _word("pera", ["pe", "ra"], 0),
    _word("barco", ["bar", "co"], 1),
    _word("mesa", ["me", "sa"], 0),
]
PAIRS = [
    {"dibujo": "lavabo", "palabra": "LAVAR"},
    {"dibujo": "basura", "palabra": "TIRAR"},
    {"dibujo": "libro", "palabra": "LEER"},
    {"dibujo": "salida", "palabra": "SALIR"},
    {"dibujo": "sol", "palabra": "CALOR"},
]


def silabas(words=WORDS) -> dict:
    return {"tipo": "silabas", "palabras": words}


def relacionar(pairs=PAIRS) -> dict:
    return {"tipo": "relacionar", "pares": pairs}


def escribir(renglones=1, consigna="Escribe tu idea.", **extra) -> dict:
    return {
        "tipo": "escribir",
        "consigna": consigna,
        "renglones": renglones,
        **extra,
    }


def votos(*options) -> dict:
    options = options or (("manzana", 7), ("naranja", 5), ("pera", 2))
    return {
        "tipo": "votos",
        "opciones": [{"dibujo": d, "votos": v} for d, v in options],
    }


def leer(*figures) -> dict:
    return {
        "tipo": "leer_fraccion",
        "figuras": [{"partes": p, "rayadas": r} for p, r in figures],
    }


def _fractions(kind: str, values) -> dict:
    return {
        "tipo": kind,
        "fracciones": [{"numerador": n, "denominador": d} for n, d in values],
    }


def colorear(*values) -> dict:
    return _fractions("colorear_fraccion", values)


def recta(*values) -> dict:
    return _fractions("recta_fraccion", values)


def jarras(*cuartos) -> dict:
    return {"tipo": "jarras", "cuartos": list(cuartos)}


def problema(texto="Hay 3 panes para 4.", respuesta="3/4", unidad="de pan") -> dict:
    return {
        "tipo": "problema",
        "texto": texto,
        "respuesta": respuesta,
        "unidad": unidad,
    }


def doc(*exercises, title="Hoja", regla=None, footer="") -> dict:
    worksheet = {"ejercicios": list(exercises)}
    if regla:
        worksheet["regla"] = regla
    return {
        "title": title,
        "subject": "Matemáticas",
        "grade": "1.º",
        "instructions": "Instrucciones internas que no van en la hoja.",
        "content": {"footer_note": footer, "worksheet": worksheet},
    }


def _page(pdf: bytes):
    pages = PdfReader(BytesIO(pdf)).pages
    assert len(pages) == 1
    return pages[0]


def _text(pdf: bytes) -> str:
    return _page(pdf).extract_text()


def _stream(pdf: bytes) -> str:
    return _page(pdf).get_contents().get_data().decode("latin-1")


def _drawn(pdf: bytes) -> dict[str, int]:
    """Cuántas veces se estampa cada dibujo en la página."""
    counts: dict[str, int] = {}
    for name in re.findall(r"/FormXob\.icon_(\w+) Do", _stream(pdf)):
        counts[name] = counts.get(name, 0) + 1
    return counts


def _hatched(pdf: bytes) -> int:
    """Regiones rayadas: cada una es un recorte."""
    return len(re.findall(r"\bW\*? n\b", _stream(pdf)))


# --- Validación

REJECTED = [
    (contar(("sol", 1)), "too_short"),
    (contar(*[("sol", 1)] * 6), "too_long"),
    (contar(("sol", 0), ("pez", 1)), "greater_than_equal"),
    (contar(("sol", 11), ("pez", 1)), "less_than_equal"),
    (contar(("sol", "3"), ("pez", 1)), "int_type"),
    (contar(("dragon", 2), ("pez", 1)), "worksheet_unknown_drawing"),
    (comparar(("sol", 4), ("pez", 4)), "worksheet_equal_amounts"),
    (comparar(("sol", 4), ("sol", 5)), "worksheet_repeated"),
    (comparar(("sol", 11), ("pez", 4)), "less_than_equal"),
    (completar(hay=10, meta=10), "worksheet_nothing_missing"),
    (completar(hay=3, meta=11), "less_than_equal"),
    (silabas(WORDS[:2]), "too_short"),
    (
        silabas(WORDS + [_word("flor", ["fl", "or"], 0)]),
        "too_long",
    ),
    (
        silabas([_word("casa", ["ca", "za"], 1), *WORDS[1:3]]),
        "worksheet_syllables_mismatch",
    ),
    (
        silabas([_word("platano", ["pla", "ta", "no"], 0), *WORDS[1:3]]),
        "worksheet_syllables_mismatch",
    ),
    (
        silabas([_word("casa", ["c", "asa"], 1), *WORDS[1:3]]),
        "worksheet_syllables_mismatch",
    ),
    (
        silabas([_word("casa", ["ca", "sa"], 2), *WORDS[1:3]]),
        "worksheet_missing_syllable_out_of_range",
    ),
    (silabas([WORDS[0], WORDS[0], WORDS[1]]), "worksheet_repeated"),
    (
        silabas(
            [WORDS[0], _word("mesa", ["me", "sa"], 1), _word("gato", ["ga", "to"], 1)]
        ),
        "worksheet_cannot_shuffle",
    ),
    (relacionar(PAIRS[:2]), "too_short"),
    (relacionar(PAIRS + [{"dibujo": "pez", "palabra": "PEZ"}]), "too_long"),
    (
        relacionar([*PAIRS[:2], {"dibujo": "pez", "palabra": "lavar"}]),
        "worksheet_repeated",
    ),
    (
        relacionar([*PAIRS[:2], {"dibujo": "lavabo", "palabra": "OTRA"}]),
        "worksheet_repeated",
    ),
    (escribir(renglones=0), "greater_than_equal"),
    (escribir(renglones=5), "less_than_equal"),
    (escribir(consigna="   "), "worksheet_invalid_text"),
    (escribir(consigna="Uno\nDos"), "worksheet_invalid_text"),
    (escribir(dibujos=["sol"] * 4), "too_long"),
    (votos(("sol", 2), ("pez", 1)), "too_short"),
    (
        votos(("sol", 5), ("pez", 4), ("pera", 3), ("casa", 2), ("luna", 1)),
        "too_long",
    ),
    (votos(("sol", 9), ("pez", 1), ("pera", 2)), "less_than_equal"),
    (votos(("sol", 0), ("pez", 1), ("pera", 2)), "greater_than_equal"),
    (votos(("sol", 5), ("pez", 5), ("pera", 2)), "worksheet_tied_vote"),
    (votos(("sol", 5), ("sol", 4), ("pera", 2)), "worksheet_repeated"),
    (leer((3, 1)), "literal_error"),
    (leer((4, 5)), "worksheet_fraction_over_whole"),
    (leer((4, 0)), "greater_than_equal"),
    (leer((2, 1), (2, 1), (2, 1), (2, 1)), "too_long"),
    (colorear((3, 2)), "worksheet_fraction_over_whole"),
    (colorear((1, 6)), "literal_error"),
    (colorear(*[(1, 2)] * 5), "too_long"),
    (recta((1, 2)), "too_short"),
    (recta((1, 8), (2, 8), (3, 8), (4, 8), (5, 8)), "too_long"),
    (recta((1, 2), (2, 4)), "worksheet_repeated"),
    (recta((1, 2), (4, 4)), "worksheet_fraction_not_between"),
    (jarras(1), "too_short"),
    (jarras(1, 2, 3, 4), "too_long"),
    (jarras(9, 1), "less_than_equal"),
    (jarras(0, 1), "greater_than_equal"),
    (problema(texto="x" * 301), "string_too_long"),
    (problema(respuesta=""), "worksheet_invalid_text"),
    ({"tipo": "sopa_de_letras"}, "union_tag_invalid"),
    ({**completar(), "respuesta": 4}, "extra_forbidden"),
]


@pytest.mark.parametrize(("exercise", "code"), REJECTED)
def test_bad_data_is_rejected_with_a_stable_code(exercise, code):
    with pytest.raises(ValidationError) as error:
        Worksheet.model_validate({"ejercicios": [exercise]})
    assert [e["type"] for e in error.value.errors()] == [code]


def test_sheet_limits_exercises_and_reading_rules():
    for count in (0, 5):
        with pytest.raises(ValidationError):
            Worksheet.model_validate({"ejercicios": [escribir()] * count})
    for extra in ({"regla": "Otra regla."}, {}):
        data = {"ejercicios": [votos(), jarras(1, 2)], **extra}
        with pytest.raises(ValidationError, match="una sola regla"):
            Worksheet.model_validate(data)
    with pytest.raises(ValidationError, match="una sola regla"):
        Worksheet.model_validate({"regla": "Otra.", "ejercicios": [votos()]})


def test_render_rejects_stored_invalid_data():
    for render in (render_annex_pdf, render_answer_sheet_pdf):
        with pytest.raises(PdfGenerationError) as error:
            render(doc(jarras(9, 9)))
        assert error.value.code == "invalid_worksheet"


# --- Orden revuelto


def test_shuffles_never_align_answers_and_are_deterministic():
    for count in range(3, 7):
        sheet = Worksheet.model_validate({"ejercicios": [silabas(WORDS[:count])]})
        exercise = sheet.ejercicios[0]
        bank = exercise.bank()
        answers = [w.missing for w in exercise.palabras]
        assert sorted(bank) == sorted(answers)
        assert all(a != b for a, b in zip(bank, answers))
        assert bank == exercise.model_copy(deep=True).bank()
    for count in range(3, 6):
        exercise = Worksheet.model_validate(
            {"ejercicios": [relacionar(PAIRS[:count])]}
        ).ejercicios[0]
        words = exercise.words()
        answers = [p.palabra for p in exercise.pares]
        assert sorted(words) == sorted(answers)
        assert all(a != b for a, b in zip(words, answers))
        assert words == exercise.model_copy(deep=True).words()


def test_repeated_syllables_are_shuffled_by_value():
    words = [
        _word("casa", ["ca", "sa"], 1),
        _word("mesa", ["me", "sa"], 1),
        _word("gato", ["ga", "to"], 1),
        _word("luna", ["lu", "na"], 0),
    ]
    exercise = Worksheet.model_validate({"ejercicios": [silabas(words)]}).ejercicios[0]
    assert all(a != w.missing for a, w in zip(exercise.bank(), exercise.palabras))


def test_shuffled_order_is_the_one_printed():
    data = doc(relacionar(), silabas(WORDS[:3]))
    sheet = Worksheet.model_validate(data["content"]["worksheet"])
    lines = _text(render_annex_pdf(data)).splitlines()
    words = sheet.ejercicios[0].words()
    assert [line for line in lines if line in words] == words
    bank = sheet.ejercicios[1].bank()
    assert [line for line in lines if line in bank][: len(bank)] == bank


# --- Cantidades dibujadas y respuestas


def test_drawings_match_the_data():
    pdf = render_annex_pdf(
        doc(
            contar(("manzana", 7), ("pera", 1), ("sol", 10)),
            comparar(("pez", 8), ("flor", 3)),
            completar("arbol", 6, 10),
            escribir(dibujos=["casa", "gato"]),
        )
    )
    assert _drawn(pdf) == {
        # En «contar», uno más por el dibujo que encabeza la fila.
        "manzana": 8,
        "pera": 2,
        "sol": 11,
        "pez": 8,
        "flor": 3,
        "arbol": 6,
        "casa": 1,
        "gato": 1,
    }
    pdf = render_annex_pdf(doc(votos(("manzana", 8), ("naranja", 5), ("pera", 1))))
    assert _drawn(pdf) == {"manzana": 8, "naranja": 5, "pera": 1}


def test_shaded_parts_and_water_match_the_data():
    assert _hatched(render_annex_pdf(doc(leer((2, 1), (4, 3), (8, 8))))) == 12
    pdf = render_annex_pdf(doc(jarras(1, 6, 8)))
    assert _hatched(pdf) == 3
    # La línea del agua: 15 unidades de la jarra por cada cuarto de litro.
    levels = re.findall(r"30 (\d+) m 104 \1 l S", _stream(pdf))
    assert [int(y) for y in levels] == [150 - 15 * q for q in (1, 6, 8)]


def test_graph_and_bars_never_come_filled_in():
    few = render_annex_pdf(doc(votos(("sol", 3), ("pez", 2), ("pera", 1))))
    many = render_annex_pdf(doc(votos(("sol", 8), ("pez", 7), ("pera", 6))))
    for pdf in (few, many):
        assert _hatched(pdf) == 0
    # Mismos cuadritos y rayas: los votos sólo cambian cuántos dibujos hay.
    operators = r"(?m) (?:S|f|f\*|B|B\*)$"
    assert len(re.findall(operators, _stream(few))) == len(
        re.findall(operators, _stream(many))
    )
    assert _hatched(render_annex_pdf(doc(colorear((1, 2), (8, 8))))) == 0
    marks = [
        _stream(render_annex_pdf(doc(recta(*values))))
        for values in ([(1, 8), (1, 4)], [(5, 8), (7, 8)])
    ]
    paths = [re.findall(r"(?m)^n .* (?:S|f\*?)$", m) for m in marks]
    assert paths[0] == paths[1]


def test_answers_are_calculated():
    sheet = Worksheet.model_validate(
        {
            "ejercicios": [
                votos(("manzana", 7), ("naranja", 5), ("platano", 4), ("pera", 2))
            ]
        }
    )
    assert sheet.answers()[2] == [
        "¿Cuál ganó? manzana",
        "¿Cuántos votos más tuvo la manzana que la pera? 5",
        "¿Cuántos votos hay en total? 18",
    ]
    sheet = Worksheet.model_validate(
        {"ejercicios": [completar("gato", 9, 10), jarras(6, 3, 8), leer((8, 5))]}
    )
    assert sheet.answers() == [
        ["Falta 1 gato."],
        ["1½ litros", "¾ de litro", "2 litros"],
        ["5/8"],
    ]


def test_answer_sheet_has_the_answers_and_the_student_sheet_does_not():
    data = doc(
        contar(("manzana", 7), ("pera", 9)),
        comparar(("sol", 8), ("pez", 6)),
        completar("gato", 3, 10),
        jarras(6, 3),
    )
    student = _text(render_annex_pdf(data))
    answers = _text(render_answer_sheet_pdf(data))
    for answer in (
        "manzanas: 7",
        "peras: 9",
        "Hay más soles (8 contra 6).",
        "Faltan 7 gatos.",
        "1½ litros",
        "¾ de litro",
    ):
        assert answer in answers
        assert answer not in student
    # Los únicos números del alumno: consignas, la meta, la regla y la escala.
    for allowed in ("Debe haber 10 gatos", "vale ¼", "1 L", "2 L"):
        assert allowed in student
        student = student.replace(allowed, "")
    assert sorted(re.findall(r"\d+|[¼½¾]", student)) == list("1234")

    data = doc(
        silabas(WORDS[:3]),
        leer((8, 5)),
        problema(respuesta="doce", unidad="panes"),
    )
    student = _text(render_annex_pdf(data))
    answers = _text(render_answer_sheet_pdf(data))
    assert "5/8" in answers and "5/8" not in student
    assert "doce" in answers and "doce" not in student
    for word in ("CASA", "LUNA", "GATO"):
        assert word in answers and word not in student
    for missing in ("SA", "LU", "TO"):  # sólo en el banco
        assert student.splitlines().count(missing) == 1
    assert "Instrucciones internas" not in student


# --- Una sola página

FULL = [
    contar(*[(d, 10) for d in ("manzana", "pez", "arbol", "pelota", "flor")]),
    comparar(("sol", 10), ("vaso", 9)),
    completar("arbol", 1, 10),
    silabas(
        [
            _word("platano", ["plá", "ta", "no"], 0),
            _word("manzana", ["man", "za", "na"], 1),
            _word("pelota", ["pe", "lo", "ta"], 2),
            _word("naranja", ["na", "ran", "ja"], 1),
            _word("basura", ["ba", "su", "ra"], 0),
            _word("salida", ["sa", "li", "da"], 1),
        ]
    ),
    relacionar(
        [{**p, "palabra": f"{i} PALABRAS MUY LARGAS AQUÍ"} for i, p in enumerate(PAIRS)]
    ),
    escribir(4, consigna="Supercalifragilístico" * 7, dibujos=["casa", "sol", "pez"]),
    votos(("manzana", 8), ("naranja", 7), ("platano", 7), ("pera", 7)),
    leer((8, 8), (8, 7), (8, 6)),
    colorear((1, 8), (2, 8), (3, 8), (8, 8)),
    recta((1, 8), (3, 8), (5, 8), (7, 8)),
    jarras(8, 8, 8),
    problema("W" * 300, "W" * 40, "W" * 40),
]


def _positions(pdf: bytes) -> list[tuple[float, float]]:
    points: list[tuple[float, float]] = []

    def visit(text, cm, tm, _font, _size):
        if text.strip():
            x = tm[4] * cm[0] + tm[5] * cm[2] + cm[4]
            y = tm[4] * cm[1] + tm[5] * cm[3] + cm[5]
            points.append((x, y))

    _page(pdf).extract_text(visitor_text=visit)
    return points


@pytest.mark.parametrize("exercise", FULL, ids=[e["tipo"] for e in FULL])
def test_each_type_at_its_limit_fits_one_page(exercise):
    title = "Título larguísimo " * 11
    footer = "Pie de página muy largo " * 10
    pdf = render_annex_pdf(doc(exercise, title=title[:200], footer=footer[:240]))
    for x, y in _positions(pdf):
        assert 0 <= x < 612 and 0 <= y < 792
    render_answer_sheet_pdf(doc(exercise))


def _record_extents(sheet: Sheet, monkeypatch) -> list[tuple]:
    """Anota la caja (x1, y1, x2, y2) de cada texto, raya, cuadro y dibujo."""
    seen: list[tuple] = []

    def spy(name, extent):
        original = getattr(sheet, name)

        def wrapper(*args, **kwargs):
            result = original(*args, **kwargs)
            seen.append(extent(result, *args, **kwargs))
            return result

        monkeypatch.setattr(sheet, name, wrapper)

    def text(width, x, y, _value, size, _font=None, align="left"):
        x -= {"left": 0, "center": width / 2, "right": width}[align]
        return (x, y - size * 0.75, x + width, y + size * 0.25)

    spy("text", text)
    spy("line", lambda _, x1, y1, x2, y2, *a, **k: (x1, y1, x2, y2))
    spy("box", lambda _, x, y, w, h, *a, **k: (x, y, x + w, y + h))
    spy("circle", lambda _, x, y, r, *a, **k: (x - r, y - r, x + r, y + r))
    spy("icon", lambda _, name, x, y, size: (x, y, x + size, y + size))
    return seen


@pytest.mark.parametrize("exercise", FULL, ids=[e["tipo"] for e in FULL])
def test_nothing_leaves_its_block(exercise, monkeypatch):
    parsed = Worksheet.model_validate({"ejercicios": [exercise]}).ejercicios[0]
    for squeeze in ("low", "high"):
        sheet = Sheet("t")
        seen = _record_extents(sheet, monkeypatch)
        for block in _DRAWERS[parsed.tipo](sheet, parsed, 1):
            height = getattr(block, squeeze)
            seen.clear()
            block.draw(200, height)
            for x1, y1, x2, y2 in seen:
                assert 46 - 1 <= x1 and x2 <= 770 + 1, (x1, x2)
                assert 200 - 4 <= y1 and y2 <= 200 + height + 2, (y1, y2, height)


def test_blocks_keep_their_order_down_the_page():
    pdf = render_annex_pdf(doc(*[escribir(2, consigna=f"Idea {i}") for i in "abcd"]))
    lines = _text(pdf).splitlines()
    assert [line for line in lines if line.startswith("Idea")] == [
        f"Idea {i}" for i in "abcd"
    ]


@pytest.mark.parametrize(
    ("exercises", "code"),
    [
        ([escribir(4)] * 4, "worksheet_exceeds_one_page"),
        ([FULL[0], FULL[6]], "worksheet_exceeds_one_page"),
        (
            [
                relacionar(
                    [{**p, "palabra": "W" * 29 + str(i)} for i, p in enumerate(PAIRS)]
                )
            ],
            "worksheet_text_too_long",
        ),
        ([escribir(consigna="Cuenta 🍎")], "worksheet_unprintable_text"),
    ],
)
def test_what_does_not_fit_or_print_is_rejected(exercises, code):
    with pytest.raises(PdfGenerationError) as error:
        render_annex_pdf(doc(*exercises))
    assert (error.value.code, error.value.status) == (code, 422)


def test_header_black_ink_and_no_brand():
    pdf = render_annex_pdf(
        doc(*FULL[7:9], jarras(1, 2), footer="AulaLista · Anexo 2 · Acenta")
    )
    text = _text(pdf)
    assert "Nombre" in text and "Fecha" in text and "Anexo 2" in text
    assert not re.search(r"acenta|aulalista", text, re.IGNORECASE)
    colors = re.findall(r"(?m)([\d. ]+) (?:rg|RG)\b", _stream(pdf))
    assert {tuple(c.split()) for c in colors} <= {("0", "0", "0"), ("1", "1", "1")}


def test_copies_repeat_only_the_student_sheet():
    pages = PdfReader(BytesIO(render_annex_pdf(doc(completar()), copies=3))).pages
    assert len(pages) == 3
    assert all("Hoja de respuestas" not in p.extract_text() for p in pages)
    with pytest.raises(PdfGenerationError):
        render_annex_pdf(doc(completar()), copies=51)


# --- Dibujos


class _Recorder:
    def __init__(self):
        self.calls = []

    def __getattr__(self, name):
        return lambda *args: self.calls.append((name, *args))


def test_path_commands_relative_and_smooth():
    path = _Recorder()
    trace_path(path, "M10 10h5v5l-5 0zm1 1C1 2 3 4 5 6s3 4 5 6")
    assert path.calls == [
        ("moveTo", 10, 10),
        ("lineTo", 15, 10),
        ("lineTo", 15, 15),
        ("lineTo", 10, 15),
        ("close",),
        ("moveTo", 11, 11),
        ("curveTo", 1, 2, 3, 4, 5, 6),
        ("curveTo", 7, 8, 8, 10, 10, 12),
    ]


def test_catalog_is_complete_and_stays_in_its_box():
    assert set(ICONS) >= set(
        "manzana naranja platano pera casa luna gato mesa barco libro sol flor arbol "
        "pelota pez vaso lavabo basura salida".split()
    )
    for name, icon in ICONS.items():
        path = _Recorder()
        trace_path(path, icon.trazo)
        numbers = [n for call in path.calls for n in call[1:]]
        assert numbers and all(-2 <= n <= 102 for n in numbers), name
        # Un dibujo reducido a un punto cabe en su caja, pero no se ve.
        spans = [
            max(axis) - min(axis)
            for axis in zip(
                *[
                    call[i : i + 2]
                    for call in path.calls
                    for i in range(1, len(call) - 1, 2)
                ],
                strict=True,
            )
        ]
        assert max(spans) >= 60 and min(spans) >= 25, (name, spans)
        assert icon.genero in "fm"


def test_catalog_syllables_names_and_plurals():
    assert set(ICONS) >= set(
        "perro conejo pajaro vaca mariposa tortuga pan huevo tomate zanahoria elote "
        "uva helado lapiz mochila tijera taza silla cama llave reloj puerta camion "
        "tren avion bicicleta nube estrella hoja gota montana globo zapato camisa "
        "corazon campana".split()
    )
    for name, icon in ICONS.items():
        assert "".join(icon.silabas) == icon.nombre, name
        assert all(re.search("[aeiouáéíóú]", part) for part in icon.silabas), name
        plain = unicodedata.normalize("NFD", icon.nombre).encode("ascii", "ignore")
        assert plain.decode() == name
    divisions = {name: "-".join(icon.silabas) for name, icon in ICONS.items()}
    tricky = {
        "arbol": "ár-bol",
        "avion": "a-vión",
        "camion": "ca-mión",
        "campana": "cam-pa-na",
        "estrella": "es-tre-lla",
        "huevo": "hue-vo",
        "libro": "li-bro",
        "llave": "lla-ve",
        "montana": "mon-ta-ña",
        "perro": "pe-rro",
        "puerta": "puer-ta",
        "reloj": "re-loj",
        "silla": "si-lla",
        "zanahoria": "za-na-ho-ria",
    }
    assert {name: divisions[name] for name in tricky} == tricky
    plurals = "pez sol flor lapiz camion corazon reloj tren arbol".split()
    assert [ICONS[n].plural for n in plurals] == (
        "peces soles flores lápices camiones corazones relojes trenes árboles".split()
    )
    direct = re.compile("([bcdfglmnprstvz][aeiou]){2}")
    assert sum(bool(direct.fullmatch(i.nombre)) for i in ICONS.values()) >= 14


def _syllables_sheet(dibujo, silabas_):
    # Ningún otro dibujo empieza en «bar» ni en «man»: el banco siempre se revuelve.
    others = [
        _word("barco", ["bar", "co"], 0),
        _word("manzana", ["man", "za", "na"], 0),
    ]
    words = [_word(dibujo, silabas_, 0), *others]
    return Worksheet.model_validate({"ejercicios": [silabas(words)]})


# clave, nombre, género, plural y sílabas; revisados uno por uno en #245.
CATALOG = """
manzana manzana f manzanas man-za-na
naranja naranja f naranjas na-ran-ja
platano plátano m plátanos plá-ta-no
pera pera f peras pe-ra
casa casa f casas ca-sa
luna luna f lunas lu-na
gato gato m gatos ga-to
mesa mesa f mesas me-sa
barco barco m barcos bar-co
libro libro m libros li-bro
sol sol m soles sol
flor flor f flores flor
arbol árbol m árboles ár-bol
pelota pelota f pelotas pe-lo-ta
pez pez m peces pez
vaso vaso m vasos va-so
lavabo lavabo m lavabos la-va-bo
basura basura f basuras ba-su-ra
salida salida f salidas sa-li-da
perro perro m perros pe-rro
conejo conejo m conejos co-ne-jo
pajaro pájaro m pájaros pá-ja-ro
pato pato m patos pa-to
vaca vaca f vacas va-ca
oso oso m osos o-so
rana rana f ranas ra-na
mariposa mariposa f mariposas ma-ri-po-sa
tortuga tortuga f tortugas tor-tu-ga
pan pan m panes pan
huevo huevo m huevos hue-vo
tomate tomate m tomates to-ma-te
zanahoria zanahoria f zanahorias za-na-ho-ria
elote elote m elotes e-lo-te
uva uva f uvas u-va
helado helado m helados he-la-do
lapiz lápiz m lápices lá-piz
mochila mochila f mochilas mo-chi-la
tijera tijera f tijeras ti-je-ra
taza taza f tazas ta-za
silla silla f sillas si-lla
cama cama f camas ca-ma
llave llave f llaves lla-ve
reloj reloj m relojes re-loj
puerta puerta f puertas puer-ta
vela vela f velas ve-la
foco foco m focos fo-co
dado dado m dados da-do
camion camión m camiones ca-mión
tren tren m trenes tren
avion avión m aviones a-vión
bicicleta bicicleta f bicicletas bi-ci-cle-ta
nube nube f nubes nu-be
estrella estrella f estrellas es-tre-lla
hoja hoja f hojas ho-ja
gota gota f gotas go-ta
montana montaña f montañas mon-ta-ña
globo globo m globos glo-bo
zapato zapato m zapatos za-pa-to
bota bota f botas bo-ta
camisa camisa f camisas ca-mi-sa
corazon corazón m corazones co-ra-zón
campana campana f campanas cam-pa-na
"""


def test_every_drawing_keeps_its_reviewed_words():
    rows = [
        f"{key} {i.nombre} {i.genero} {i.plural} {'-'.join(i.silabas)}"
        for key, i in ICONS.items()
    ]
    assert sorted(rows) == sorted(CATALOG.split("\n")[1:-1])


@pytest.mark.parametrize(
    ("drawing", "many", "missing", "won"),
    [
        ("nube", "Debe haber 9 nubes", "Dibuja las que faltan", "la nube"),
        ("sol", "Debe haber 9 soles", "Dibuja los que faltan", "el sol"),
    ],
)
def test_the_sentences_agree_with_the_gender(drawing, many, missing, won):
    sheet = Worksheet.model_validate(
        {
            "ejercicios": [
                {"tipo": "completar_a", "dibujo": drawing, "hay": 4, "meta": 9},
                {
                    "tipo": "votos",
                    "opciones": [
                        {"dibujo": drawing, "votos": 5},
                        {"dibujo": "gato", "votos": 3},
                        {"dibujo": "vaca", "votos": 1},
                    ],
                },
            ]
        }
    )
    page = PdfReader(BytesIO(render_worksheet(sheet, title="Prueba"))).pages[0]
    text = " ".join(page.extract_text().split())
    for expected in (many, missing, won):
        assert expected in text


def test_syllables_must_be_the_catalog_division():
    for name, icon in ICONS.items():
        if len(icon.silabas) > 1 and name not in ("barco", "manzana"):
            _syllables_sheet(name, [p.upper() for p in icon.silabas])
    for name, wrong in (
        ("libro", ["lib", "ro"]),
        ("perro", ["per", "ro"]),
        ("silla", ["sil", "la"]),
        ("estrella", ["est", "re", "lla"]),
        ("avion", ["av", "ión"]),
        ("zanahoria", ["za", "na", "ho", "ri"]),
        ("lapiz", ["la", "piz"]),
    ):
        with pytest.raises(ValidationError) as error:
            _syllables_sheet(name, wrong)
        assert [e["type"] for e in error.value.errors()] == [
            "worksheet_syllables_mismatch"
        ], name


# --- Texto


def test_titles_with_fractions_and_arrows_print():
    title = "½ y ¼, ¾ o ⅓ → mitades"
    data = {**doc(completar()), "title": title}
    assert title in _text(render_annex_pdf(data))
    assert title in _text(render_answer_sheet_pdf(data))


def _nfd(value):
    if isinstance(value, str):
        return unicodedata.normalize("NFD", value)
    if isinstance(value, list):
        return [_nfd(v) for v in value]
    if isinstance(value, dict):
        return {k: _nfd(v) for k, v in value.items()}
    return value


def test_decomposed_accents_print_composed():
    data = doc(
        escribir(consigna="Escribe una canción."),
        relacionar([*PAIRS[:2], {"dibujo": "arbol", "palabra": "ÁRBOL"}]),
        silabas([_word("lapiz", ["lá", "piz"], 1), *WORDS[1:3]]),
        problema(unidad="limónes"),
        title="La estación",
        footer="Anexo del niño",
    )
    # El nombre del dibujo y el tipo son identificadores, no texto impreso.
    decomposed = {
        **data,
        "title": _nfd(data["title"]),
        "content": _nfd(data["content"]),
    }
    assert decomposed != data
    for render in (render_annex_pdf, render_answer_sheet_pdf):
        text = _text(render(decomposed))
        assert text == _text(render(data))
        assert unicodedata.is_normalized("NFC", text)
    assert "Anexo del niño" in _text(render_annex_pdf(decomposed))
    # El límite cuenta letras, no letras más tildes sueltas.
    Worksheet.model_validate({"ejercicios": [_nfd(escribir(consigna="é" * 160))]})


def test_answers_use_the_singular_and_litres_read_well():
    sheet = Worksheet.model_validate(
        {
            "ejercicios": [
                contar(("pez", 1), ("sol", 2)),
                votos(("sol", 3), ("pez", 2), ("flor", 1)),
                colorear((1, 4), (3, 4)),
            ]
        }
    )
    answers = sheet.answers()
    assert answers[0] == ["pez: 1", "soles: 2"]
    assert answers[2] == [
        "sol: 3 cuadritos",
        "pez: 2 cuadritos",
        "flor: 1 cuadrito",
    ]
    assert answers[-1] == [
        "1/4: se colorea 1 de 4 partes.",
        "3/4: se colorean 3 de 4 partes.",
    ]
    litres = Worksheet.model_validate({"ejercicios": [jarras(1, 2, 3)]}).answers()
    assert litres == [["¼ de litro", "½ litro", "¾ de litro"]]
    litres = Worksheet.model_validate({"ejercicios": [jarras(4, 5)]}).answers()
    assert litres == [["1 litro", "1¼ litros"]]


# --- Las dos hojas aceptan lo mismo


def _outcome(render, data):
    try:
        render(data)
    except PdfGenerationError as error:
        return error.code
    return "ok"


# Cabe sin pie y no cabe con un pie de tres renglones.
_TIGHT = [escribir(4), escribir(4), escribir(3), escribir(1)]


@pytest.mark.parametrize(
    ("data", "code"),
    [
        (doc(problema(respuesta="🍎")), "worksheet_unprintable_text"),
        (
            doc(relacionar([{**p, "palabra": p["palabra"] * 6} for p in PAIRS])),
            "worksheet_text_too_long",
        ),
        (doc(*[escribir(4)] * 4), "worksheet_exceeds_one_page"),
        (doc(*_TIGHT), "ok"),
        (doc(*_TIGHT, footer="W" * 240), "worksheet_exceeds_one_page"),
    ],
)
def test_student_and_answer_sheets_accept_the_same_data(data, code):
    assert _outcome(render_annex_pdf, data) == code
    assert _outcome(render_answer_sheet_pdf, data) == code


def test_the_renderers_reject_the_same_data_without_the_annex_layer():
    for exercise in (
        problema(respuesta="🍎"),
        relacionar([{**p, "palabra": p["palabra"] * 6} for p in PAIRS]),
    ):
        worksheet = Worksheet.model_validate({"ejercicios": [exercise]})
        for render in (render_worksheet, render_answer_sheet):
            with pytest.raises(WorksheetError):
                render(worksheet, title="Hoja")


# --- Figuras


def _calls(monkeypatch, method: str, data: dict) -> list[tuple]:
    """Argumentos de cada llamada a `Sheet.<method>` al imprimir la hoja."""
    seen: list[tuple] = []
    original = getattr(Sheet, method)

    def wrapper(self, *args, **kwargs):
        seen.append(args)
        return original(self, *args, **kwargs)

    with monkeypatch.context() as patch:
        patch.setattr(Sheet, method, wrapper)
        render_annex_pdf(data)
    return seen


def test_each_circle_is_cut_into_its_parts(monkeypatch):
    data = doc(leer((2, 1), (4, 3), (8, 5)))
    circles = [c for c in _calls(monkeypatch, "circle", data) if c[3:] == (2.4,)]
    assert len(circles) == 3
    number = r"(-?[\d.]+)"
    segments = [
        tuple(map(float, found))
        for found in re.findall(
            rf"{number} {number} m {number} {number} l S",
            _stream(render_annex_pdf(data)),
        )
    ]
    for (cx, cy, r, _), parts in zip(circles, (2, 4, 8)):
        angles = sorted(
            round(math.degrees(math.atan2(y2 - y1, x2 - x1))) % 360
            for x1, y1, x2, y2 in segments
            if math.dist((x1, y1), (cx, 1056 - cy)) < 0.01
            and abs(math.dist((x1, y1), (x2, y2)) - r) < 0.01
        )
        assert angles == sorted((90 - i * 360 // parts) % 360 for i in range(parts))


def test_each_bar_has_as_many_parts_as_its_denominator(monkeypatch):
    data = doc(colorear((1, 2), (3, 4), (5, 8)))
    bars: dict[float, list[tuple[float, float]]] = {}
    for x, y, width, _height in _calls(monkeypatch, "box", data):
        bars.setdefault(y, []).append((x, width))
    assert [len(parts) for parts in bars.values()] == [2, 4, 8]
    for parts in bars.values():
        widths = {width for _, width in parts}
        assert widths == {640 / len(parts)}
        starts = [x for x, _ in parts]
        assert starts == [starts[0] + i * 640 / len(parts) for i in range(len(parts))]


def test_the_number_line_does_not_give_away_the_answer():
    pdfs = [
        render_annex_pdf(doc(recta(*values)))
        for values in ([(1, 8), (3, 8)], [(5, 8), (7, 8)])
    ]
    # Fuera del texto, las dos hojas son idénticas, y el texto cae en su sitio.
    drawings = [re.sub(r"(?s)BT.*?ET", "", _stream(pdf)) for pdf in pdfs]
    assert drawings[0] == drawings[1]
    assert _positions(pdfs[0]) == _positions(pdfs[1])


def test_the_number_line_answer_is_the_tick_of_each_fraction(monkeypatch):
    data = doc(recta((1, 2), (1, 4), (7, 8)))
    sheet = Worksheet.model_validate(data["content"]["worksheet"])
    expected = [
        "1/2: rayita 4 de 8, contando desde 0",
        "1/4: rayita 2 de 8, contando desde 0",
        "7/8: rayita 7 de 8, contando desde 0",
    ]
    assert sheet.answers() == [expected]
    printed = _text(render_answer_sheet_pdf(data))
    assert all(answer in printed for answer in expected)
    # Nueve rayitas parejas: la rayita N de 8 es de verdad N/8.
    ticks = [
        a[0]
        for a in _calls(monkeypatch, "line", data)
        if len(a) == 5 and a[0] == a[2] and a[4] == 2.4
    ]
    assert ticks == [ticks[0] + i * (ticks[-1] - ticks[0]) / 8 for i in range(9)]


# --- Lo que no cambia


def test_annex_without_worksheet_is_unchanged():
    content = AnnexContentData.model_validate({"sections": [{"heading": "Actividad"}]})
    assert "worksheet" not in content.model_dump()
    annex = {"title": "Lectura", "content": content.model_dump()}
    pdf = render_annex_pdf(annex)
    assert "Actividad" in _text(pdf) and "/FormXob" not in _stream(pdf)
    with_null = {**annex, "content": {**annex["content"], "worksheet": None}}
    assert _text(render_annex_pdf(with_null)) == _text(pdf)


def test_worksheet_survives_the_stored_content():
    data = {
        "sections": [{"heading": "Hoja"}],
        "worksheet": doc(silabas())["content"]["worksheet"],
    }
    stored = json.loads(json.dumps(AnnexContentData.model_validate(data).model_dump()))
    assert AnnexContentData.model_validate(stored).worksheet is not None
    render_annex_pdf({"title": "Hoja", "content": stored})


def test_openai_schema_is_the_same_as_before_worksheets():
    # Huella del esquema anterior a la spec 0026. En este corte la IA no ve
    # `worksheet`; si el esquema cambia a propósito, actualiza la huella.
    encoded = json.dumps(ANNEX_OUTPUT_SCHEMA, sort_keys=True).encode()
    assert hashlib.sha256(encoded).hexdigest() == (
        "2e3b42cbf9fb81337367af9544a097e526e08aabf00b4f2732d7f934d443d24c"
    )
