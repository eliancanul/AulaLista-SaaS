"""Cuándo y cómo llena Luna las hojas con dibujos (spec 0026), sin base de datos."""

import json
from decimal import Decimal
from io import BytesIO

import pytest
from pypdf import PdfReader

from aulalista_api.openai_agent_chat import (
    REPLY_SCHEMA,
    AgentChatProviderError,
    AgentPromptContext,
    OpenAIAgentChatProvider,
)
from aulalista_api.worksheet_icons import ICONS
from aulalista_api.worksheet_rules import (
    SheetError,
    asks_several_sheets,
    build_sheet,
    merge_pdfs,
    sheets_outline,
    sheets_source,
    wants_worksheet,
    worksheet_grade,
)

COUNT = {
    "tipo": "contar",
    "filas": [{"dibujo": "manzana", "cantidad": 3}, {"dibujo": "pez", "cantidad": 7}],
}


def sheet(title="Cuenta hasta 10", *exercises, regla=None) -> dict:
    return {"titulo": title, "regla": regla, "ejercicios": list(exercises or [COUNT])}


BAD = sheet("Dragones", {**COUNT, "filas": [{"dibujo": "dragon", "cantidad": 3}] * 2})
TOO_LONG = sheet(
    "Muchas filas",
    *[{**COUNT, "filas": [{"dibujo": "sol", "cantidad": 2}] * 5}] * 4,
)


def reply(sheets=None, content="", message="Te dejo la hoja.", title="Contar"):
    document = {"titulo": title, "contenido": content}
    if sheets is not None:
        document["hojas"] = sheets
    return {"mensaje": message, "documento": document}


class Model:
    """Responde en orden y guarda lo que se le mandó."""

    def __init__(self, *replies):
        self.replies = list(replies)
        self.sent: list[dict] = []

    def __call__(self, url, payload):
        self.sent.append(payload)
        value = self.replies.pop(0)
        if isinstance(value, int):
            return value, b""
        return 200, json.dumps(
            {
                "status": "completed",
                "output_text": json.dumps(value),
                "usage": {"input_tokens": 1000, "output_tokens": 500},
            }
        ).encode()


def context(grade="1.º A", **options) -> AgentPromptContext:
    return AgentPromptContext(
        agent_kind="orchestrator",
        school_name="Escuela",
        shift="matutino",
        grade=grade,
        **options,
    )


def ask(model, text="Hazme una hoja para contar hasta 10", grade="1.º A", **options):
    provider = OpenAIAgentChatProvider(api_key="x", transport=model)
    return provider.generate(
        context=context(grade, **options),
        messages=[{"role": "user", "content": text}],
    )


def payload(text, grade="3.º A", history=()) -> dict:
    messages = [*history, {"role": "user", "content": text}]
    return OpenAIAgentChatProvider(api_key="x").build_payload(
        context=context(grade), messages=messages
    )


def document_fields(built: dict) -> dict:
    schema = built["text"]["format"]["schema"]
    return schema["properties"]["documento"]["anyOf"][0]["properties"]


@pytest.mark.parametrize(
    "text, expected",
    [
        ("Hazme una hoja para contar hasta 10", True),
        ("Dame 5 ejercicios de sumas", True),
        ("una hoja de trabajo de sílabas", True),
        ("Agrega un anexo de fracciones", True),
        ("necesito una ficha de actividades", True),
        ("Hazme dos hojas", True),
        ("¿Me puedes hacer una hoja de sumas?", True),
        ("¿Me haces una hoja de sílabas?", True),
        ("Quisiera una hoja de vocales", True),
        ("Pásame una hoja de restas", True),
        ("Hazme una hojita de sumas", True),
        ("Haz un aviso para las familias", False),
        ("¿Cómo explico las fracciones?", False),
        ("Hazme una hoja de asistencia", False),
        ("¿Por qué se caen las hojas de los árboles?", False),
    ],
)
def test_sheets_are_offered_only_when_asked(text, expected):
    assert wants_worksheet([{"role": "user", "content": text}]) is expected
    built = payload(text)
    assert ("hojas" in document_fields(built)) is expected
    assert ("HOJAS DE TRABAJO" in built["instructions"]) is expected
    if not expected:
        assert built["text"]["format"]["schema"] == REPLY_SCHEMA


def test_planning_offers_sheets_with_the_official_pdas():
    fields = document_fields(payload("Hazme la planeación de plantas"))
    assert list(fields) == ["titulo", "pda", "hojas", "instrumento", "contenido"]


@pytest.mark.parametrize(
    "grade", ["2.º de secundaria", "Preescolar 3", "1.º y 2.º", ""]
)
def test_without_a_primary_grade_nothing_changes(grade):
    built = payload("Dame ejercicios de sumas", grade)
    assert built["text"]["format"]["schema"] == REPLY_SCHEMA
    assert "HOJAS DE TRABAJO" not in built["instructions"]


def test_a_delivered_sheet_stays_open_to_corrections():
    given = {"role": "assistant", "content": "Listo.\n\n[Hojas entregadas]\n[{}]"}
    easier = {"role": "user", "content": "Hazla más fácil"}
    assert worksheet_grade("3.º", "", [given, easier]) == 3
    assert worksheet_grade("3.º", "", [easier]) is None


def test_the_schema_is_strict_and_the_drawings_are_a_closed_list():
    schema = payload("Dame ejercicios", "3.º")["text"]["format"]["schema"]
    defs = schema["$defs"]
    assert defs["dibujo"] == {"type": "string", "enum": sorted(ICONS)}
    used = set()

    def walk(node):
        if isinstance(node, list):
            for item in node:
                walk(item)
            return
        if not isinstance(node, dict):
            return
        assert not {"oneOf", "discriminator", "const", "default"} & node.keys()
        if node.get("type") == "object":
            assert node["additionalProperties"] is False
            assert node["required"] == list(node["properties"])
        if "$ref" in node:
            used.add(node["$ref"].removeprefix("#/$defs/"))
        for name in ("dibujo", "dibujos"):
            prop = node.get("properties", {}).get(name)
            if prop:
                assert prop.get("items", prop) == {"$ref": "#/$defs/dibujo"}
        for value in node.values():
            walk(value)

    walk(schema)
    assert used == set(defs)
    assert {"Contar", "LeerFraccion", "Jarras", "Problema"} <= set(defs)
    assert document_fields(payload("Dame ejercicios"))["hojas"]["maxItems"] == 3


@pytest.mark.parametrize("grade", ["1.º", "2.º"])
def test_early_grades_get_no_fractions(grade):
    built = payload("Dame ejercicios", grade)
    defs = built["text"]["format"]["schema"]["$defs"]
    assert not {
        "LeerFraccion",
        "ColorearFraccion",
        "RectaFraccion",
        "Jarras",
        "Shaded",
    } & set(defs)
    assert "leer_fraccion" not in built["instructions"]
    assert "10 palabras o menos" in built["instructions"]


def problem(text="Hay 7 peras y como 2.", answer="5", unit="peras") -> dict:
    return {"tipo": "problema", "texto": text, "respuesta": answer, "unidad": unit}


def match(cat: str, drawing="sol", word="sol") -> dict:
    pairs = [("gato", cat), (drawing, word), ("puerta", "puerta")]
    return {
        "tipo": "relacionar",
        "pares": [{"dibujo": d, "palabra": p} for d, p in pairs],
    }


LINE = {
    "tipo": "recta_fraccion",
    "fracciones": [
        {"numerador": 1, "denominador": 4},
        {"numerador": 7, "denominador": 8},
    ],
}
READ = {
    "tipo": "leer_fraccion",
    "figuras": [{"partes": 2, "rayadas": 1}, {"partes": 8, "rayadas": 5}],
}

HALF = {"tipo": "leer_fraccion", "figuras": [{"partes": 2, "rayadas": 1}]}
WRITE = {
    "tipo": "escribir",
    "consigna": "Escribe una oración larga sobre lo que más te gusta de tu casa.",
    "dibujos": ["casa"],
    "recuadro": False,
    "renglones": 2,
}


@pytest.mark.parametrize(
    "data, reason",
    [
        (sheet("Mitades", HALF), "fracciones empiezan en 3"),
        (sheet("Mi casa", WRITE), "10 palabras o menos"),
        (BAD, "dragon"),
        (TOO_LONG, "No cabe en una página"),
        (sheet(""), "título"),
        (sheet("Mi casa", {**WRITE, "consigna": "Escribe.", "dibujos": []}), "dibujo"),
        (sheet("Partes", problem("Hay 1/2 y 1/4. ¿Cuánto?", "3/4")), "en 3"),
        (sheet("Largo", problem("uno dos tres " * 4)), "10 palabras o menos"),
        (sheet("Restas", problem(answer="5 peras")), "sólo la cantidad"),
        (sheet("Restas", problem(unit="5 peras")), "sólo la cantidad"),
        (sheet("Une", match("perro")), "no es el nombre"),
        (sheet("Une", match("el perro")), "no es el nombre"),
        (sheet("Mitad", problem("Come la mitad.", "½")), "en 3"),
        (sheet("Une", match("gato", "salida", "salida")), "se confunden"),
        (sheet("Une", match("gato", "arbol", "arbol")), "no es el nombre"),
        ("hoja", "forma"),
    ],
)
def test_a_sheet_that_does_not_fit_the_rules_is_rejected(data, reason):
    with pytest.raises(SheetError, match=reason):
        build_sheet(data, 1)


@pytest.mark.parametrize(
    "exercise",
    [
        problem(answer="24", unit="m²"),
        problem(answer="24", unit="cm3"),
        problem(answer="4", unit="monedas de 5 pesos"),
        problem(answer="1 m", unit="y medio más"),
        match("el gato"),
        match("cat"),
        match("mis gatos"),
        match("gato", "pera", "pear"),
        match("gato", "tomate", "tomato"),
        {**WRITE, "consigna": "Dibuja a tu familia.", "dibujos": [], "recuadro": True},
    ],
)
def test_correct_words_and_units_are_accepted(exercise):
    assert build_sheet(sheet("Bien", exercise), 1)


def test_the_same_sheets_are_valid_in_third_grade():
    assert build_sheet(sheet("Mitades", HALF), 3).title == "Mitades"
    assert build_sheet(sheet("Mi casa", WRITE), 3)


def test_the_data_is_kept_for_the_ai_and_never_shown_as_json():
    built = [build_sheet(sheet(), 1), build_sheet(sheet("Otra"), 1)]
    source = sheets_source(built)
    assert "manzana" in source
    outline = sheets_outline(source)
    assert "Cuenta hasta 10: 1 ejercicio." in outline
    assert "{" not in outline and "manzana" not in outline
    assert len(PdfReader(BytesIO(merge_pdfs([s.pdf for s in built]))).pages) == 2


def test_only_a_sheet_needs_no_content_and_says_nothing_extra():
    model = Model(reply([sheet()]))
    got = ask(model)
    assert got.document is None
    assert [s.title for s in got.sheets] == ["Cuenta hasta 10"]
    assert (got.text, got.sheets_title, got.retried) == (
        "Te dejo la hoja.",
        "Contar",
        False,
    )
    assert len(model.sent) == 1


def test_no_type_fits_so_the_exercise_stays_in_the_content():
    got = ask(Model(reply([], content="# Colores\n\n1. Colorea.")))
    assert got.document.markdown.startswith("# Colores")
    assert got.sheets == () and "no salió" not in got.text


def test_an_empty_document_without_sheets_is_still_an_error():
    with pytest.raises(AgentChatProviderError, match="chat_invalid_response"):
        ask(Model(reply([])))


def test_a_bad_sheet_is_asked_again_once_and_both_attempts_are_charged():
    model = Model(reply([BAD]), reply([sheet()]))
    got = ask(model)
    assert got.retried and len(got.sheets) == 1 and "no salió" not in got.text
    assert (got.input_tokens, got.output_tokens) == (2000, 1000)
    assert got.estimated_cost_usd == Decimal("0.0007")
    again = model.sent[1]["input"]
    assert again[-2]["role"] == "assistant"
    assert "dragon" in again[-1]["content"] and "Dragones" in again[-1]["content"]


@pytest.mark.parametrize("second", [reply([TOO_LONG]), 500, reply(None, content="")])
def test_after_a_second_failure_the_rest_is_delivered_and_said(second):
    first = reply([sheet(), BAD], content="# Plan\n\nContar.", message="¡Hoja lista!")
    model = Model(first, second)
    got = ask(model)
    assert len(model.sent) == 2
    assert got.document and [s.title for s in got.sheets] == ["Cuenta hasta 10"]
    assert got.text.startswith("Preparé «Contar». Una de las hojas no salió")
    assert got.input_tokens == (1000 if second == 500 else 2000)


def test_when_nothing_can_be_delivered_the_message_never_claims_a_sheet():
    got = ask(Model(reply([BAD]), reply([BAD])))
    assert got.document is None and got.sheets == ()
    assert got.text.startswith("No me salió la hoja")


@pytest.mark.parametrize(
    "second, titles",
    [
        (reply([sheet()], content=""), ["Cuenta hasta 10"]),
        (reply([BAD], content=""), []),
        ({"mensaje": "Listo.", "documento": None}, []),
    ],
)
def test_the_retry_never_loses_the_material(second, titles):
    first = reply([BAD], content="# Plan\n\nContar.", message="Preparé el plan.")
    got = ask(Model(first, second))
    assert got.document.markdown.startswith("# Plan")
    assert [s.title for s in got.sheets] == titles
    assert ("no salió" in got.text) is (not titles)
    if titles:
        assert got.text == "Preparé el plan."


OTHER = {**COUNT, "filas": [{"dibujo": "sol", "cantidad": 2}] * 2}


@pytest.mark.parametrize(
    "again, titles, missing",
    [
        ([sheet("Dragones", OTHER)], ["Buena", "Dragones"], False),
        ([sheet("Buena"), sheet("Dragones", OTHER)], ["Buena", "Dragones"], False),
        # Ahora falla la que ya había salido.
        (
            [{**BAD, "titulo": "Buena"}, sheet("Dragones", OTHER)],
            ["Buena", "Dragones"],
            False,
        ),
        # Devuelve sólo la buena con otro nombre: no se duplica y se dice que falta una.
        ([sheet("Buena 2")], ["Buena 2"], True),
        # Cambió los títulos: nunca más hojas de las que pidió.
        ([sheet("Uno", OTHER), sheet("Dos", LINE)], ["Uno", "Dos"], False),
    ],
)
def test_the_retry_never_loses_a_good_sheet(again, titles, missing):
    first = reply([sheet("Buena"), BAD])
    got = ask(Model(first, reply(again)), "Hazme dos hojas", "3.º A")
    assert [s.title for s in got.sheets] == titles
    assert ("no salió" in got.text) is missing


def test_a_short_second_answer_does_not_replace_the_planning():
    first = reply([BAD], content="# Plan\n\n" + "Contar piedras. " * 20)
    got = ask(Model(first, reply([sheet()], content="Igual que antes.")))
    assert got.document.markdown.startswith("# Plan") and got.sheets


def test_the_topic_survives_an_empty_second_answer():
    second = {"mensaje": "Listo.", "documento": None}
    got = ask(Model(reply([sheet(), BAD], title="Mi tema"), second), "Hazme dos hojas")
    assert got.sheets_title == "Mi tema" and "«Mi tema»" in got.text


def test_an_unexpected_drawing_failure_does_not_break_the_turn(monkeypatch):
    def broken(*_args, **_kwargs):
        raise RuntimeError("trazo roto")

    monkeypatch.setattr("aulalista_api.worksheet_rules.render_worksheet", broken)
    got = ask(Model(reply([sheet()], content="# Plan"), 500))
    assert got.document and "no salió" in got.text


@pytest.mark.parametrize("broken", ["hoja", {"titulo": "x"}, 3])
def test_sheets_that_are_not_a_list_never_claim_a_sheet(broken):
    with pytest.raises(AgentChatProviderError, match="chat_invalid_response"):
        ask(Model(reply(broken)))


def test_a_retry_that_drops_the_sheet_still_says_so():
    got = ask(Model(reply([BAD]), reply([], content="# Contar\n\n1. Cuenta.")))
    assert got.document and "no salió" in got.text


@pytest.mark.parametrize(
    "options", [{"remaining_budget_usd": Decimal("0.0001")}, {"slow": True}]
)
def test_no_retry_without_budget_or_time(options, monkeypatch):
    if options.pop("slow", False):
        clock = iter([0.0, 100.0])
        monkeypatch.setattr(
            "aulalista_api.openai_agent_chat.time.monotonic", lambda: next(clock)
        )
    model = Model(reply([BAD]))
    got = ask(model, **options)
    assert len(model.sent) == 1 and not got.retried
    assert got.text.startswith("No me salió la hoja")


def test_the_written_problem_asks_the_teacher_to_check_it():
    problem = {
        "tipo": "problema",
        "texto": "Ana tiene 3 peras y come 1. ¿Quedan?",
        "respuesta": "2",
        "unidad": "peras",
    }
    got = ask(Model(reply([sheet("Restar", problem)])))
    assert got.text.endswith(
        "Revisa la respuesta del problema en la hoja de respuestas."
    )


def test_half_empty_sheets_are_joined_on_one_page():
    """Tres hojas de un ejercicio gastan papel: si caben, salen en una."""
    loose = [sheet("Leemos", READ), sheet("Ubicamos", LINE), sheet("Contamos", COUNT)]
    text = "Dame ejercicios de fracciones"
    said = reply(loose, title="Fracciones", message="Te dejo tres hojas.")
    result = ask(Model(said), text, "3.º A")
    (joined,) = result.sheets
    assert joined.title == "Fracciones"
    assert [e.tipo for e in joined.worksheet.ejercicios] == [
        "leer_fraccion",
        "recta_fraccion",
        "contar",
    ]
    assert "7/8" in PdfReader(BytesIO(joined.answers_pdf)).pages[0].extract_text()
    assert result.text.startswith("Preparé «Fracciones»")
    assert "tres hojas" not in result.text and "no salió" not in result.text


@pytest.mark.parametrize(
    "text",
    [
        "Hazme dos hojas de fracciones",
        "Hazme una hoja de sumas y otra de restas",
        "Quiero una hoja para contar y una hoja para comparar",
        "Hazme una hoja de sumas y una de restas",
        "Hazme una hoja de sumas y también una de restas",
        "Quiero una ficha de sumas, una de restas y una de contar",
        "Dame ejercicios de sumas y restas en páginas distintas",
        "Hazme dos fichas para contar",
        "Dame 2 fichas de trabajo",
    ],
)
def test_sheets_asked_apart_stay_apart(text):
    loose = [sheet("Leemos", READ), sheet("Ubicamos", LINE)]
    first = ask(Model(reply(loose)), text, "3.º A")
    assert [s.title for s in first.sheets] == ["Leemos", "Ubicamos"]
    history = [
        {"role": "user", "content": text},
        {"role": "assistant", "content": "Listo."},
        {"role": "user", "content": "Hazlas más fáciles"},
    ]
    assert asks_several_sheets(history)


@pytest.mark.parametrize(
    "text",
    [
        "Hazme otra hoja de fracciones",
        "Dame ejercicios para cada uno de los temas",
        "Hazme una hoja de fracciones",
    ],
)
def test_one_sheet_asked_is_one_page(text):
    loose = [sheet("Leemos", READ), sheet("Ubicamos", LINE)]
    assert len(ask(Model(reply(loose)), text, "3.º A").sheets) == 1


def test_sheets_stay_apart_when_cited_or_too_long():
    loose = [sheet("Leemos", READ), sheet("Ubicamos", LINE)]
    cited = reply(loose, content="## Sesión 1\n\nUsa la hoja «Leemos».")
    planned = ask(Model(cited), "Dame ejercicios de fracciones", "3.º A")
    assert [s.title for s in planned.sheets] == ["Leemos", "Ubicamos"]
    rows = {**COUNT, "filas": [{"dibujo": "sol", "cantidad": 2}] * 5}
    full = [sheet("Uno", rows, rows), sheet("Dos", rows, rows)]
    assert len(ask(Model(reply(full))).sheets) == 2


def test_the_ai_never_writes_the_reading_rule():
    """Salía larga y a veces falsa; las consignas ya las pone el sistema."""
    fields = document_fields(payload("Dame ejercicios de fracciones"))
    assert "regla" not in fields["hojas"]["items"]["properties"]
    built = build_sheet(sheet(regla="Divide cada figura."), 3)
    assert built.worksheet.regla is None


def test_the_ai_gets_the_syllables_of_every_drawing():
    instructions = payload("Hazme una hoja de sílabas")["instructions"]
    for key, icon in ICONS.items():
        assert f"{key} ({'-'.join(icon.silabas)})" in instructions
