"""Toda planeación lleva los elementos de la NEM y PDA oficiales (spec 0025)."""

import json

import pytest

from aulalista_api.curriculum import (
    NEM_CAMPOS_FORMATIVOS,
    NEM_EJES_ARTICULADORES,
    NEM_METODOLOGIAS,
    official_pdas,
)
from aulalista_api.openai_agent_chat import (
    AgentPromptContext,
    OpenAIAgentChatProvider,
    _parse_reply,
)
from aulalista_api.planning_rules import (
    fill_pdas,
    primary_grade,
    wants_planning,
)


def _instructions(text: str, *, history=(), grade="3.º A", students=28) -> str:
    context = AgentPromptContext(
        agent_kind="orchestrator",
        school_name="Escuela",
        shift="matutino",
        grade=grade,
        student_count=students,
    )
    messages = [{"role": "user", "content": t} for t in (*history, text)]
    provider = OpenAIAgentChatProvider(api_key="x")
    return provider.build_payload(context=context, messages=messages)["instructions"]


def test_each_field_has_its_suggested_methodology():
    assert [m["campo"] for m in NEM_METODOLOGIAS] == [
        c["name"] for c in NEM_CAMPOS_FORMATIVOS
    ]
    assert [len(m["stages"]) for m in NEM_METODOLOGIAS] == [3, 5, 6, 5]
    # Comunitarios reparte 11 momentos en sus 3 fases.
    community = [s.split(": ")[1].split(", ") for s in NEM_METODOLOGIAS[0]["stages"]]
    assert sum(map(len, community)) == 11


def test_planning_receives_every_required_element():
    told = _instructions("Hazme un proyecto sobre la basura del recreo")
    for element in (
        "Datos de identificación",
        "Situación problema",
        "Propósito",
        "Contenidos y PDA",
        "Ejes articuladores",
        "Producto",
        "Secuencia de actividades",
        "Libros de Texto Gratuitos",
        "Ajustes razonables",
        "Evaluación formativa",
        "autoevaluación, coevaluación y heteroevaluación",
        "| Inicio 8 min |",
        "| Desarrollo 32 min |",
        "| Cierre 10 min |",
        "Fase 4",
        "28 estudiantes",
        *NEM_EJES_ARTICULADORES,
    ):
        assert element in told, element
    for methodology in NEM_METODOLOGIAS:
        assert f"{methodology['campo']}: {methodology['name']}" in told
        assert all(stage in told for stage in methodology["stages"])
    # El catálogo es el de su grado, completo.
    for pda in official_pdas():
        if pda["grade"] == 3:
            assert pda["description"] in told


@pytest.mark.parametrize(
    "text, expected",
    [
        ("Hazme la planeación de fracciones", True),
        ("PLANÉAME la semana", True),
        ("una secuencia didáctica de la leyenda", True),
        ("el plan de clase del martes", True),
        ("Hazme 5 ejercicios de sumas", False),
        ("¿cómo está el clima en otro planeta?", False),
    ],
)
def test_only_planning_carries_the_rules(text, expected):
    assert wants_planning([text]) is expected
    assert ("CATÁLOGO DE PDA" in _instructions(text)) is expected


def test_corrections_keep_the_rules_for_a_while():
    asked = "Hazme un proyecto de plantas"
    assert "CATÁLOGO" in _instructions("hazlo más corto", history=[asked])
    assert "CATÁLOGO" not in _instructions("gracias", history=[asked, "a", "b"])


def test_grade_without_programme_never_gets_another_one():
    assert [primary_grade(g) for g in ("1.º A", "6B", "3.º de primaria")] == [1, 6, 3]
    assert primary_grade("2.º de secundaria") is primary_grade("Preescolar 3") is None
    assert primary_grade("7.º") is primary_grade("") is None
    told = _instructions("planeación de ecuaciones", grade="2.º de secundaria")
    assert "CATÁLOGO" not in told and "deja una tabla" in told


@pytest.mark.parametrize(
    "mark",
    [
        "{{PDA S7.1, L10.1}}",
        "**{{PDA S7.1, L10.1}}**",
        "- {{pda s7.1 y l10.1}}.",
        "{PDA S7.1, X9.9, S7.1, L10.1}",
        "{{S7.1, L10.1}}",
        "Se trabajan: {{PDA S7.1, L10.1}}",
    ],
)
def test_pda_text_is_the_official_one(mark):
    by_id = {p["id"]: p for p in official_pdas()}
    first, second = by_id["f4-saberes-07-3-01"], by_id["f4-lenguajes-10-3-01"]
    filled = fill_pdas(f"## Contenidos y PDA\n{mark}\n## Ejes\ntexto", "3.º A")
    rows = [line for line in filled.splitlines() if line.startswith("|")]
    assert rows[2:] == [
        f"| 1. {first['campo_formativo']} | {first['title']} | {first['description']} |",
        f"| 2. {second['campo_formativo']} | {second['title']} | {second['description']} |",
    ]
    assert "{" not in filled and "\n\n## Ejes\ntexto" in filled


def test_unknown_keys_are_left_to_choose_and_repeated_marks_vanish():
    unknown = fill_pdas("## PDA\n{{PDA S99.9}}\nfin", "3.º A")
    assert "|" not in unknown and "elige los contenidos" in unknown
    # Una clave de 3.º no vale para un grado sin programa.
    assert "elige" in fill_pdas("{{PDA S7.1}}", "1.º de secundaria")
    twice = fill_pdas("{{PDA S7.1}}\n\nSesión 1 {{PDA L10.1}} fin", "3.º A")
    assert twice.count("| PDA de 3.º |") == 1 and "{" not in twice
    assert "2. Lenguajes" in twice
    plain = "Conjunto {1, 2} y una nota de PDA"
    assert fill_pdas(plain, "3.º A") == plain


def test_reply_document_is_delivered_with_the_table():
    raw = json.dumps(
        {
            "mensaje": "Listo.",
            "documento": {"titulo": "Plan", "contenido": "# Plan\n\n{{PDA S7.1}}"},
        }
    )
    _, document = _parse_reply(raw, "3.º A")
    assert "| PDA de 3.º |" in document.markdown
