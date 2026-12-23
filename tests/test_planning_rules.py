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
    cite_by_number,
    fill_pdas,
    pda_keys,
    primary_grade,
    wants_planning,
)


def _payload(
    text: str, *, history=(), grade="3.º A", students=28, school="Escuela"
) -> dict:
    context = AgentPromptContext(
        agent_kind="orchestrator",
        school_name=school,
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
        ("plan de trabajo de la semana", True),
        ("ayúdame con la clase de mañana", True),
        ("Prepárame la semana", True),
        ("Diseña actividades para la semana", True),
        ("plan para el lunes", True),
        # Lo que escriben «Elegir» y «Crear uno…» en web/src/acenta/projects.ts (spec 0028).
        (
            "Haz la planeación del proyecto «El puesto de aguas frescas» para mi grupo.",
            True,
        ),
        (
            "Haz la planeación de un proyecto con lo que vive mi grupo. Lo que pasa es que ",
            True,
        ),
        ("prepárame clases de fracciones", True),
        ("una secuencia de imágenes", False),
        ("¿qué dice el plan de estudios?", False),
        ("una secuencia numérica para completar", False),
        ("prepara 5 ejercicios para la clase", False),
        ("Hazme 5 ejercicios de sumas", False),
        ("¿cómo está el clima en otro planeta?", False),
    ],
)
def test_only_planning_carries_the_rules(text, expected):
    assert wants_planning([{"role": "user", "content": text}]) is expected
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
        ("3-A", 3),
        ("3.º Único", 3),
        ("3° grupo B", 3),
        ("3.º grado, grupo A", 3),
        ("3 A matutino", 3),
        ("3ero A", 3),
        ("2.º de secundaria", None),
        ("1.º Sec.", None),
        ("2.º de secu", None),
        ("Tele 2", None),
        ("Preescolar 3.º", None),
        ("2.º de jardín", None),
        ("1° y 2°", None),
        ("Multigrado 1-6", None),
        ("1 a 6", None),
        ("1.º A y B", None),
        ("13", None),
        ("7.º", None),
        ("", None),
    ],
)
def test_only_one_primary_grade_has_a_catalogue(label, grade):
    # Los mismos casos están en web/tests/curriculum-grade.test.ts.
    assert primary_grade(label) == grade


@pytest.mark.parametrize(
    "school, label, grade",
    [
        ("Secundaria Técnica 12", "2.º A", None),
        ("Telesecundaria Benito Juárez", "1.º B", None),
        ("Esc. Sec. 45", "3.º A", None),
        ("Jardín de Niños Rosaura Zapata", "3.º A", None),
        ("Colegio Preescolar Sol", "2.º", None),
        ("Colegio Sol (primaria y secundaria)", "2.º A", None),
        ("Colegio Sol (primaria y secundaria)", "2.º de primaria", 2),
        ("Primaria Jardines del Bosque", "3.º A", 3),
        ("Josefina Secades", "3.º A", 3),
        ("Preprimaria Sol", "3.º A", None),
        ("Colegio Sol Preescolar y Primaria", "5.º A", 5),
        ("Colegio Sol Preescolar y Primaria", "3.º A", None),
        ("Primaria J. N. Rovirosa", "3.º A", 3),
        ("Primaria Jardín de Niños Héroes", "3.º A", 3),
        ("Jardín de Niños Héroes de Chapultepec", "3.º A", None),
        ("Esc. Prim. J. N. Rovirosa", "3.º A", 3),
        ("J.N. Rosaura Zapata", "3.º A", None),
    ],
)
def test_the_school_name_tells_another_level(school, label, grade):
    # Los mismos casos están en web/tests/curriculum-grade.test.ts.
    assert primary_grade(label, school) == grade
    payload = _payload("planeación de agua", grade=label, school=school)
    assert ("pda" in _document_fields(payload)) is (grade is not None)
    assert ("CATÁLOGO DE PDA" in payload["instructions"]) is (grade is not None)


def test_a_planning_under_correction_keeps_its_catalogue():
    asked = ["Hazme un proyecto", "cambia la sesión 1", "quita la tarea", "más corta"]
    messages = [{"role": "user", "content": text} for text in asked]
    given = {"role": "assistant", "content": "Listo.\n## Contenidos y PDA\n| 1. … |"}
    assert not wants_planning(messages[1:])
    assert wants_planning([*messages[:3], given, messages[3]])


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
        "## Campos formativos, contenidos y PDA",
        "4. **Contenidos y PDA**",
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


RUBRIC = """## Contenidos, PDA y criterios de evaluación
| Criterio | PDA | En proceso |
|---|---|---|
| Mide la jarra | Usa 4 vasos | Cuenta 3 |
## Observaciones"""


def test_without_a_choice_nothing_is_removed():
    for text in (
        RUBRIC,
        "## Contenidos y PDA\n| Campo | PDA |\n|---|---|\n| a | b |\n\nx",
    ):
        assert fill_pdas(text, [], 3) == text


def test_only_the_pda_tables_are_replaced():
    assert fill_pdas(RUBRIC, ["S7.1"], 3) == RUBRIC
    plan = """## Contenidos y PDA
| Contenido | PDA |
|---|---|
| X | inventado |
### Adecuación al grupo
Se queda.
### Día 1 · ¿Cuánto cabe?
| 50 min | PDA 1 |
|---|---|
| Inicio | Miden |
### Día 2 · Medimos
## Matemáticas
### Contenidos y PDA
| Campo formativo | Contenido | PDA |
|---|---|---|
| Saberes | Fracciones | inventado |

Fin."""
    filled = fill_pdas(plan, ["S7.1"], 3)
    assert "inventado" not in filled and filled.count(WATER["description"]) == 1
    for kept in (
        "Adecuación",
        "Se queda.",
        "Día 1",
        "| Inicio | Miden |",
        "Día 2",
        "Fin.",
    ):
        assert kept in filled
    assert "Están en la tabla oficial" in filled


@pytest.mark.parametrize(
    "after",
    [
        "**Ejes articuladores:** Inclusión\n**Inicio (10 min):** Miden. PDA 1",
        "5. Ejes articuladores: Inclusión.\n6. Producto: una tabla.",
        "5. Ejes articuladores\n- Inclusión",
        "*Ejes articuladores:* Inclusión",
        "***Ejes articuladores:*** Inclusión",
        "| PDA | Descripción de la evidencia |\n|---|---|\n| PDA 1 | Dibujo |",
        "| Contenido | PDA por semana |\n|---|---|\n| Agua | PDA 1 |",
        "Vinculación con otros campos: Lenguajes",
        "Nota: el PDA 1 se retoma del trimestre pasado.",
        "| Trimestre | Contenido | PDA | Proyecto |\n|---|---|---|---|\n"
        "| 1.º | Capacidad | PDA 1 | La jarra |\n| 2.º | Peso | otro | La clase |",
    ],
)
def test_what_follows_the_section_stays_whole(after):
    filled = fill_pdas(f"## Contenidos y PDA\n- inventado\n\n{after}", ["S7.1"], 3)
    assert filled.endswith(after) and "inventado" not in filled


@pytest.mark.parametrize(
    "header",
    [
        "Eje articulador | Descripción | PDA",
        "Eje articulador | PDA",
        "Campo formativo | Descripción | PDA",
        "N.º | Descripción | PDA",
    ],
)
def test_tables_of_other_sections_are_theirs(header):
    row = " | ".join(["x"] * header.count("|") + ["PDA 1"])
    rule = "---|" * (header.count("|") + 1)
    axes = f"## Ejes articuladores\n| {header} |\n|{rule}\n| {row} |"
    filled = fill_pdas(f"## Contenidos y PDA\n\n{axes}", ["S7.1"], 3)
    assert filled.endswith(axes)


@pytest.mark.parametrize(
    "column", ["PDA de tercer grado", "PDA oficial", "PDAs", "PDA seleccionados", "PDA"]
)
def test_written_table_under_the_title_goes_away(column):
    table = (
        f"| Campo formativo | Contenido | {column} |\n|---|---|---|\n| S | b | falso |"
    )
    filled = fill_pdas(f"## Contenidos y PDAs\n{table}\n## Fin", ["S7.1"], 3)
    assert "falso" not in filled and filled.count("## ") == 2


def test_written_pdas_go_away_whole():
    table = """| Campo formativo | Contenido | PDA de 3.º | Eje |
|---|---|---|---|
| Lenguajes | a | inventado |  |
| Lenguajes | b | Escribe a su clase, inventado | Inclusión |"""
    again = "## Contenidos y PDA\n### PDA\n- inventado\n- **Saberes:** inventado"
    filled = fill_pdas(f"## Contenidos y PDA\n{table}\n{again}\n## Fin", ["S7.1"], 3)
    assert "inventado" not in filled and filled.endswith("## Fin")
    assert filled.count("| 1. ") == 1
    evaluation = (
        "| PDA | Proceso de evaluación |\n|---|---|\n| PDA 1 | Observo si miden |"
    )
    text = f"## PDA\n## Evaluación\n{evaluation}"
    assert fill_pdas(text, ["S7.1"], 3).endswith(evaluation)


def test_a_short_written_pda_is_not_another_section():
    written = "- Compara\n- Dialoga sobre el agua\n1. Pregunta y responde\n- Resuelve"
    filled = fill_pdas(f"## Contenidos y PDA\n{written}\n## Fin", ["S7.1"], 3)
    assert filled == fill_pdas("## Contenidos y PDA\n## Fin", ["S7.1"], 3)


def test_other_uses_of_the_word_are_not_the_section():
    title = "# Fracciones con PDA de tercero\n\nPara el grupo.\n\n## PDA"
    assert "Para el grupo." in fill_pdas(title, ["S7.1"], 3)
    criteria = "| Criterio | Instrumento |\n|---|---|\n| Mide | Rúbrica |"
    filled = fill_pdas(f"## Contenidos y PDA\ninventado\n{criteria}", ["S7.1"], 3)
    assert criteria in filled and "inventado" not in filled


def test_the_rest_of_the_text_is_untouched():
    plain = "Conjunto {1, 2}, {PDA} y una nota de PDA. Figura S99.2 " + "{" * 32_000
    assert fill_pdas(plain, ["S7.1"], 3) == plain
    cited = fill_pdas("## PDA\n## Sesión 1\n(PDA L10.1) y S7.1", ["S7.1", "L10.1"], 3)
    assert cited.endswith("(PDA 2) y PDA 1")
    # Una clave fuera de la tabla se nombra; la docente no conoce las claves.
    assert WATER["title"].rstrip(".") in cite_by_number("Te sirve S7.1.", [], 3)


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
