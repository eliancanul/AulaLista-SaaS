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
    MAX_PDAS,
    fill_pdas,
    pda_keys,
    primary_grade,
    wants_planning,
)


def _payload(text: str, *, history=(), grade="3.º A", students=28) -> dict:
    context = AgentPromptContext(
        agent_kind="orchestrator",
        school_name="Escuela",
        shift="matutino",
        grade=grade,
        student_count=students,
    )
    messages = [{"role": "user", "content": t} for t in (*history, text)]
    return OpenAIAgentChatProvider(api_key="x").build_payload(
        context=context, messages=messages
    )


def _instructions(text: str, **options) -> str:
    return _payload(text, **options)["instructions"]


def _document_fields(payload: dict) -> dict:
    schema = payload["text"]["format"]["schema"]
    return schema["properties"]["documento"]["anyOf"][0]["properties"]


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
        ("Planificación de la semana", True),
        ("planifica fracciones", True),
        ("Hazme una clase de fracciones", True),
        ("prepara la clase del lunes", True),
        ("quiero una sesión de sumas", True),
        ("unidad didáctica de agua", True),
        ("una secuencia numérica para completar", False),
        ("prepara 5 ejercicios para la clase", False),
        ("Hazme 5 ejercicios de sumas", False),
        ("¿cómo está el clima en otro planeta?", False),
    ],
)
def test_only_planning_carries_the_rules(text, expected):
    assert wants_planning([text]) is expected
    payload = _payload(text)
    assert ("CATÁLOGO DE PDA" in payload["instructions"]) is expected
    assert ("pda" in _document_fields(payload)) is expected


def test_corrections_keep_the_rules_for_a_while():
    asked = "Hazme un proyecto de plantas"
    assert "CATÁLOGO" in _instructions("hazlo más corto", history=[asked])
    assert "CATÁLOGO" not in _instructions("gracias", history=[asked, "a", "b"])


@pytest.mark.parametrize(
    "label, grade",
    [
        ("1.º A", 1),
        ("6B", 6),
        ("6° B", 6),
        ("4", 4),
        ("3.º de primaria", 3),
        ("3ro. A", 3),
        ("2do grado", 2),
        ("5.º «C»", 5),
        ("Tercer grado", 3),
        ("SEXTO B de primaria", 6),
        ("2.º de secundaria", None),
        ("1.º Sec.", None),
        ("2.º de secu", None),
        ("Tele 2", None),
        ("Preescolar 3.º", None),
        ("2.º de jardín", None),
        ("1° y 2°", None),
        ("Multigrado 1-6", None),
        ("1 a 6", None),
        ("13", None),
        ("7.º", None),
        ("", None),
    ],
)
def test_only_one_primary_grade_has_a_catalogue(label, grade):
    # Los mismos casos están en web/tests/curriculum-grade.test.ts.
    assert primary_grade(label) == grade


def test_grade_without_programme_never_gets_another_one():
    payload = _payload("planeación de ecuaciones", grade="2.º de secundaria")
    told = payload["instructions"]
    assert "CATÁLOGO" not in told and "deja una tabla" in told
    assert "pda" not in _document_fields(payload)


def test_pdas_are_chosen_from_a_closed_list():
    field = _document_fields(_payload("planeación de agua"))["pda"]
    assert field["maxItems"] == MAX_PDAS
    assert field["items"]["enum"] == pda_keys(3)
    assert len(pda_keys(3)) == sum(p["grade"] == 3 for p in official_pdas())
    # Límite de la salida estructurada: con más de 250 valores, 15,000 caracteres.
    assert all(sum(map(len, pda_keys(g))) < 15_000 for g in range(1, 7))


def _rows(markdown: str) -> list[str]:
    return [line for line in markdown.splitlines() if line.startswith("|")][2:]


BY_ID = {p["id"]: p for p in official_pdas()}
WATER, LETTER = BY_ID["f4-saberes-07-3-01"], BY_ID["f4-lenguajes-10-3-01"]


@pytest.mark.parametrize(
    "heading",
    [
        "## Contenidos y PDA",
        "## 4. Contenidos y PDA",
        "### Contenido y Procesos de Desarrollo de Aprendizaje (PDA)",
        "**Contenidos y PDA**",
        "## PDA",
        "# Contenidos y PDA",
    ],
)
@pytest.mark.parametrize(
    "inside", ["", "| Campo | PDA |\n|---|---|\n| X | inventado |"]
)
def test_pda_text_is_the_official_one(heading, inside):
    plan = f"# Plan\n\n{heading}\n{inside}\n## Ejes articuladores\ntexto"
    filled = fill_pdas(plan, ["S7.1", "L10.1"], 3)
    assert _rows(filled) == [
        f"| {n}. {pda['campo_formativo']} | {pda['title']} | {pda['description']} |"
        for n, pda in enumerate((WATER, LETTER), start=1)
    ]
    assert "inventado" not in filled
    assert filled.startswith("# Plan\n\n" + heading)
    assert filled.endswith("\n\n## Ejes articuladores\ntexto")


def test_a_key_never_changes_the_number_of_the_others():
    filled = fill_pdas("## PDA", ["S99.9", "S7.1", "S7.1", "L10.1"], 3)
    assert [row[:4] for row in _rows(filled)] == ["| 1.", "| 2.", "| 3.", "| 4."]
    assert _rows(filled)[0] == "| 1. ____ | ____ | ____ |"
    assert LETTER["description"] in _rows(filled)[3]


def test_table_finds_its_place_without_the_heading():
    before = fill_pdas("## Propósito\na\n## Ejes articuladores\nb", ["S7.1"], 3)
    assert before.index("Propósito") < before.index("| 1.") < before.index("Ejes art")
    cited = fill_pdas("# Plan\n\nTrabaja el PDA 1.", ["S7.1"], 3)
    assert cited.startswith("# Plan\n\nTrabaja el PDA 1.\n\n## Contenidos y PDA")
    # Una hoja de ejercicios pedida después de planear no lleva la tabla.
    assert fill_pdas("# Hoja\n\n1. 2 + 2", ["S7.1"], 3) == "# Hoja\n\n1. 2 + 2"


def test_without_a_choice_the_section_says_so():
    empty = fill_pdas("## Contenidos y PDA\n| a | b |\n## Producto\nx", [], 3)
    assert "|" not in empty and "elige los contenidos" in empty
    assert empty.endswith("## Producto\nx")


def test_the_rest_of_the_text_is_untouched():
    plain = "Conjunto {1, 2}, {PDA} y una nota de PDA. Figura S1.2 " + "{" * 32_000
    assert fill_pdas(plain, ["S7.1"], 3) == plain
    cited = fill_pdas("## PDA\n## Sesión 1\n(PDA L10.1) y S7.1", ["S7.1", "L10.1"], 3)
    assert cited.endswith("(PDA 2) y PDA 1")


def test_table_cells_escape_the_column_mark(monkeypatch):
    odd = {"S1.1": {"campo_formativo": "A|B", "title": "t\nu", "description": "d"}}
    monkeypatch.setattr("aulalista_api.planning_rules._by_key", lambda grade: odd)
    assert _rows(fill_pdas("## PDA", ["S1.1"], 3)) == ["| 1. A\\|B | t u | d |"]


def test_reply_document_is_delivered_with_the_table():
    reply = {
        "mensaje": "Usé S7.1.",
        "documento": {
            "titulo": "Plan",
            "pda": ["S7.1"],
            "contenido": "# Plan\n\n## Contenidos y PDA",
        },
    }
    message, document = _parse_reply(json.dumps(reply), 3)
    assert message == "Usé PDA 1." and WATER["description"] in document.markdown
    # Sin catálogo ofrecido, el apartado queda como vino.
    _, untouched = _parse_reply(json.dumps(reply), None)
    assert untouched.markdown == "# Plan\n\n## Contenidos y PDA"
