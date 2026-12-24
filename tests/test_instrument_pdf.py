"""El PDF de la rúbrica y la lista de cotejo con 0, 1, 28 y 45 estudiantes (spec 0027)."""

from copy import deepcopy
from datetime import UTC, datetime
from io import BytesIO

import pytest
from pypdf import PdfReader
from test_instrument_rules import COTEJO, RUBRIC

from aulalista_api.instrument_rules import InstrumentError, build_instrument
from aulalista_api.pdf_instrument import render_instrument_pdf

# Textos al máximo que sí caben: palabras reales, con acentos y ñ.
_WORDS = (
    "Explica cómo midió el año la niña con jarras y dibuja su cuenta en el cuaderno "
)


def _full(length):
    return (_WORDS * 5)[:length].strip()


def _maximal(kind):
    if kind == "cotejo":
        return {
            "tipo": "cotejo",
            "titulo": _full(80),
            "indicadores": [
                {"corto": f"Correspondencia{n}", "indicador": _full(120)}
                for n in range(8)
            ],
            "si_en_camino": _full(220),
        }
    levels = {
        name: f"{name} {_full(130)}"[:130]
        for name in ("nivel_4", "nivel_3", "nivel_2", "nivel_1")
    }
    return {
        "tipo": "rubrica",
        "titulo": _full(80),
        "criterios": [
            {"corto": f"Correspondencia{n}", "criterio": _full(80), "niveles": levels}
            for n in range(5)
        ],
        "si_en_camino": _full(220),
        "reto": _full(220),
    }


def _pages(raw, students):
    pdf = render_instrument_pdf(
        build_instrument(raw), students, context_line="Escuela · 3.º A"
    )
    return [
        " ".join(page.extract_text().split()) for page in PdfReader(BytesIO(pdf)).pages
    ]


def _group(count, name="Ñandú Peña Güereña"):
    return [(n, f"{name} {n:02d}") for n in range(1, count + 1)]


@pytest.mark.parametrize(
    "raw", [RUBRIC, COTEJO, _maximal("rubrica"), _maximal("cotejo")]
)
@pytest.mark.parametrize("count", [0, 1, 28, 45])
def test_every_student_has_one_whole_row_under_a_repeated_header(raw, count):
    # Nombres de 120 caracteres, con acentos y ñ.
    long = ("María de los Ángeles Peñaloza Güereña " * 4)[:117].strip()
    students = [(n, f"{long} {n:02d}") for n in range(1, count + 1)]
    assert all(len(name) <= 120 for _, name in students)
    pages = _pages(raw, students)
    for _, name in students:
        # El nombre completo, en una sola página: la fila no se parte.
        assert sum(name in page for page in pages) == 1
    with_rows = [p for p in pages if any(name in p for _, name in students)]
    assert all("N.º Nombre" in page for page in with_rows)
    first = pages[0]
    assert "Registro del grupo" in first and "N.º Nombre" in first
    if count:
        assert students[0][1] in first
    for number, page in enumerate(pages, start=1):
        assert f"hoja {number} de {len(pages)}" in page
    boxes = "Si varios quedaron"
    assert sum(boxes in page for page in pages) == 1


@pytest.mark.parametrize("raw", [RUBRIC, COTEJO])
def test_numbers_and_order_come_from_the_list_and_without_one_there_are_25_blanks(raw):
    listed = " ".join(_pages(raw, [(3, "Zoe Última"), (7, "Ana Primera")]))
    assert listed.index("3 Zoe Última") < listed.index("7 Ana Primera")
    assert "Los nombres salen de tu lista de Acenta" in listed
    blank = " ".join(_pages(raw, []))
    assert "Anota los nombres de tu grupo" in blank
    rows = blank[blank.index("Registro del grupo") :]
    assert " 25 " in rows and " 26 " not in rows


def test_the_sheet_says_what_it_evaluates():
    rubric = " ".join(_pages(RUBRIC, _group(2)))
    for text in ("Lo logra solo · 4", "Necesita apoyo · 1", "Total", "Siguiente paso",
                 "Cuenta con tapas en parejas.", "Cuenta de 2 en 2."):  # fmt: skip
        assert text in rubric
    checklist = " ".join(_pages(COTEJO, _group(2)))
    assert "✓ sí · • en proceso · – todavía no" in checklist
    assert "Escribe objetos hasta 10" in checklist and "Siguiente paso" not in checklist


def test_names_and_texts_are_drawn_as_plain_text():
    name = 'Ana <b>Ruiz</b> & "Co"'
    raw = deepcopy(RUBRIC)
    raw["reto"] = "Si 3 < 5 & <i>5 > 3</i>"
    page = " ".join(_pages(raw, [(1, name)]))
    assert name in page and raw["reto"] in page


def test_what_cannot_fit_on_the_first_page_is_rejected():
    raw = _maximal("rubrica")
    for criterion in raw["criterios"]:
        criterion["criterio"] = "W" * 60
        criterion["niveles"] = {
            name: f"{name} " + "W" * 100
            for name in ("nivel_4", "nivel_3", "nivel_2", "nivel_1")
        }
    with pytest.raises(InstrumentError, match="primera página"):
        build_instrument(raw)


def test_a_whole_group_fits_on_one_checklist_page():
    raw = deepcopy(COTEJO)
    raw["indicadores"] = [
        {"corto": f"Conteo{n}", "indicador": "Cuenta hasta 10 objetos sin repetir."}
        for n in range(6)
    ]
    assert len(_pages(raw, _group(28))) == 1
    # Con más renglones de los que caben no se aprietan: pasan a otra hoja.
    assert len(_pages(raw, _group(45))) == 2


def test_the_date_is_the_one_in_central_mexico():
    raw = render_instrument_pdf(
        build_instrument(deepcopy(RUBRIC)),
        context_line="",
        students=[],
        created_at=datetime(2026, 12, 22, 2, 30, tzinfo=UTC),
    )
    text = PdfReader(BytesIO(raw)).pages[0].extract_text()
    assert "21/12/2026" in text and "22/12/2026" not in text


def test_two_words_joined_by_the_model_are_read_apart():
    raw = deepcopy(COTEJO)
    raw["indicadores"][0]["corto"] = "SumaResta"
    listed = " ".join(_pages(raw, _group(2)))
    assert "Suma resta" in listed and "SumaResta" not in listed
