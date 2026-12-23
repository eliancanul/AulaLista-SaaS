"""El catálogo de PDA es el texto oficial de primaria, completo y por grado."""

import re
from collections import Counter

from aulalista_api.curriculum import (
    CurricularProfileUpsertRequest,
    PdaItemModel,
    official_pdas,
)

# Contenidos por campo en el «Panorama de los Contenidos» de cada programa. En Ética y
# Humano de la Fase 5 el panorama omite uno que sí desarrollan sus tablas.
CONTENTS = {
    "Fase 3": {"Lenguajes": 26, "Saberes": 16, "Ética": 18, "De": 20},
    "Fase 4": {"Lenguajes": 25, "Saberes": 19, "Ética": 18, "De": 20},
    "Fase 5": {"Lenguajes": 24, "Saberes": 23, "Ética": 21, "De": 17},
}


def _find(grade: int, title: str) -> list[str]:
    return [
        p["description"]
        for p in official_pdas()
        if p["grade"] == grade and p["title"] == title
    ]


def test_every_official_content_is_present_once():
    titles = {
        (p["phase"], p["campo_formativo"].split()[0].rstrip(","), p["title"])
        for p in official_pdas()
    }
    assert Counter((phase, campo) for phase, campo, _ in titles) == {
        (phase, campo): total
        for phase, campos in CONTENTS.items()
        for campo, total in campos.items()
    }


def test_each_grade_keeps_its_own_column():
    title = "Medición de longitud, masa y capacidad."
    [third] = _find(3, title)
    assert third.startswith("Resuelve situaciones problemáticas vinculadas a su")
    assert third.endswith("en el caso de la longitud, el decímetro y centímetro.")
    # El programa deja este contenido sólo para 3.º en la Fase 4.
    assert _find(4, title) == []
    [fifth] = _find(5, title)
    assert "el kilómetro y la tonelada" in fifth
    assert all(
        p["phase"] == f"Fase {(p['grade'] + 1) // 2 + 2}" for p in official_pdas()
    )
    assert {p["grade"] for p in official_pdas()} == {1, 2, 3, 4, 5, 6}


def test_text_has_no_leftovers_from_the_pdf():
    for pda in official_pdas():
        for text in (pda["title"], pda["description"]):
            assert not re.search(
                r"Programa Sintético|Procesos de desarrollo de|\w- |  |\xad", text
            ), text
            assert re.match(r"[A-ZÁÉÍÓÚÑ¿]", text), text
        assert re.search(r"[.?:)]$", pda["description"]), pda["description"]


def test_ids_are_unique_and_any_twelve_fit_in_a_profile():
    pdas = official_pdas()
    assert len({p["id"] for p in pdas}) == len(pdas)
    longest = sorted(pdas, key=lambda p: len(p["title"] + p["description"]))[-12:]
    request = CurricularProfileUpsertRequest(
        pdas=[
            PdaItemModel(**{k: p[k] for k in ("id", "code", "title", "description")})
            for p in longest
        ]
    )
    # El cuerpo HTTP admite 32 KiB.
    assert len(request.model_dump_json().encode()) < 32_768
