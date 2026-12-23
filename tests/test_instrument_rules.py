"""Cuándo, cómo y con qué validación llena Luna un instrumento (spec 0027), sin base de datos."""

import hashlib
import json
from copy import deepcopy

import pytest
from test_worksheet_rules import BAD, Model, context, sheet

from aulalista_api.instrument_rules import (
    HISTORY_MARK,
    InstrumentError,
    build_instrument,
    instrument_outline,
    instrument_source,
    offers_instrument,
    wants_instrument,
)
from aulalista_api.openai_agent_chat import (
    AgentChatProviderError,
    AgentPromptContext,
    OpenAIAgentChatProvider,
)

LEVELS = {
    "nivel_4": "Cuenta hasta 10 tocando cada objeto y dice el total.",
    "nivel_3": "Cuenta hasta 10 con ayuda de la tira numérica.",
    "nivel_2": "Cuenta hasta 5 sin saltarse objetos.",
    "nivel_1": "Señala los objetos mientras la docente cuenta.",
}
RUBRIC = {
    "tipo": "rubrica",
    "titulo": "Rúbrica de conteo",
    "criterios": [
        {"corto": short, "criterio": f"Criterio {short}", "niveles": dict(LEVELS)}
        for short in ("Cuenta", "Ordena", "Explica")
    ],
    "si_en_camino": "Cuenta con tapas en parejas.",
    "reto": "Cuenta de 2 en 2.",
}
COTEJO = {
    "tipo": "cotejo",
    "titulo": "Lista de cotejo de conteo",
    "indicadores": [
        {"corto": short, "indicador": f"{short} objetos hasta 10"}
        for short in ("Cuenta", "Ordena", "Señala", "Escribe")
    ],
    "si_en_camino": "Cuenta con tapas en parejas.",
}
# Niveles repetidos: se rechaza.
REPEATED = deepcopy(RUBRIC)
REPEATED["criterios"][0]["niveles"]["nivel_3"] = LEVELS["nivel_4"]


def reply(
    instrument=None, sheets=None, content="", message="Te lo dejo.", title="Conteo"
):
    document = {"titulo": title, "contenido": content, "instrumento": instrument}
    if sheets is not None:
        document["hojas"] = sheets
    return {"mensaje": message, "documento": document}


def user(*texts):
    return [{"role": "user", "content": text} for text in texts]


@pytest.mark.parametrize(
    "text",
    [
        "Hazme una rúbrica de exposición oral",
        "Hazme una lista de cotejo para contar hasta 10",
        "Lista de cotejo para un reporte de experimento",
        "Necesito un instrumento de evaluación",
        "Dame un instrumento para el huerto",
        "¿Me haces una rúbrica?",
        "¿Cómo te dije? Hazme las rúbricas",
    ],
)
def test_asking_for_an_instrument_offers_it_in_any_grade(text):
    assert wants_instrument(user(text))
    for grade in ("1.º A", "Secundaria 2.º"):
        assert offers_instrument(grade, "Escuela", user(text))


@pytest.mark.parametrize(
    "text",
    [
        "¿Qué es una rúbrica?",
        "¿Cómo hago una lista de cotejo?",
        "Explícame para qué sirve una rúbrica",
        "Califica el periódico mural con la rúbrica",
        "Lista de cotejo: todo en sí menos Ana",
        "Hazme un instrumento musical con cartón",
        "Dame ejercicios de fracciones",
    ],
)
def test_questions_grading_and_other_things_do_not_offer_it(text):
    assert not offers_instrument("3.º A", "Escuela", user(text))


def test_planning_offers_it_only_in_primary_school():
    plan = user("Haz una planeación sobre plantas")
    assert offers_instrument("3.º A", "Escuela", plan)
    assert not offers_instrument("2.º A", "Secundaria Técnica 12", plan)
    assert not offers_instrument("Multigrado", "Escuela", plan)


def test_a_delivered_instrument_can_be_corrected():
    history = [
        *user("Hazme una rúbrica"),
        {"role": "assistant", "content": f"Listo.\n\n{HISTORY_MARK}\n{{}}"},
        *user("Ok", "Otra cosa", "Hazla más exigente"),
    ]
    assert wants_instrument(history)


def _payload(grade, text):
    provider = OpenAIAgentChatProvider(api_key="x")
    return provider.build_payload(
        context=context(grade, student_count=28), messages=user(text)
    )


def _digest(payload) -> str:
    raw = json.dumps(payload, ensure_ascii=False, sort_keys=True).encode()
    return hashlib.sha256(raw).hexdigest()


@pytest.mark.parametrize(
    "grade,text,digest",
    [
        # Huellas tomadas con el código de main (2f7eb71), antes de los instrumentos.
        ("3.º A", "¿Cómo explico las fracciones?", "763ea60555683ea0a70040b9149755d5aa38b4952582ebc9792fca9aec890831"),
        ("3.º A", "Dame ejercicios de fracciones", "1f28f77e4e57fa933d238f7b310744289e4f326ec59134de1e96a10aba151c91"),
        ("1.º A", "Hazme una hoja para contar", "f8696d2352e1b8d56296ecbfb95231883fcd5931f84efacadf41d239503110ff"),
        ("3.º A", "¿Qué es una rúbrica?", "cb903d9fafce3c25870c3b715c0c497e6246916dace942d3e32f1c9c41c161a4"),
        ("Secundaria 2.º", "Haz una planeación sobre la célula", "5442e52461cad377b2e8efc28243125ad6b7de50992e52286320683594f2229f"),
    ],
)  # fmt: skip
def test_without_an_instrument_the_payload_is_the_one_from_before(grade, text, digest):
    """Si cambian a propósito las reglas de hojas o planeación, estas huellas se renuevan."""
    before = AgentPromptContext(
        agent_kind="orchestrator",
        school_name="Escuela",
        shift="Matutino",
        grade=grade,
        student_count=28,
    )
    provider = OpenAIAgentChatProvider(api_key="x")
    payload = provider.build_payload(context=before, messages=user(text))
    assert _digest(payload) == digest


def test_schema_is_strict_and_the_instrument_goes_between_sheets_and_content():
    payload = _payload("3.º A", "Haz una planeación y ejercicios de conteo")
    schema = payload["text"]["format"]["schema"]
    document = schema["properties"]["documento"]["anyOf"][0]
    assert list(document["properties"]) == [
        "titulo",
        "pda",
        "hojas",
        "instrumento",
        "contenido",
    ]
    assert document["required"] == list(document["properties"])
    options = document["properties"]["instrumento"]["anyOf"]
    assert [o.get("properties", {}).get("tipo", {}).get("enum") for o in options] == [
        ["rubrica"],
        ["cotejo"],
        None,
    ]
    for node in [*options[:2], *schema["$defs"].values()]:
        if node.get("type") == "object":
            assert node["additionalProperties"] is False
            assert node["required"] == list(node["properties"])
    assert "Length" not in json.dumps(options)
    assert "INSTRUMENTO PARA EVALUAR" in payload["instructions"]
    assert "prefiere la lista" not in payload["instructions"]
    assert "prefiere la lista" in _payload("1.º A", "Hazme una rúbrica")["instructions"]


@pytest.mark.parametrize("raw", [RUBRIC, COTEJO])
def test_valid_instruments_are_accepted(raw):
    assert build_instrument(raw).titulo == raw["titulo"]


def _change(raw, path, value):
    data = deepcopy(raw)
    node = data
    for key in path[:-1]:
        node = node[key]
    node[path[-1]] = value
    return data


@pytest.mark.parametrize(
    "raw",
    [
        REPEATED,
        _change(RUBRIC, ["criterios", 0, "niveles", "nivel_4"], "Excelente"),
        _change(RUBRIC, ["criterios", 0, "niveles", "nivel_2"], "En camino: regular."),
        _change(RUBRIC, ["criterios", 1, "niveles", "nivel_1"], "Muy bueno"),
        # «Muy» no hace un nivel distinto.
        _change(
            RUBRIC,
            ["criterios", 0, "niveles", "nivel_4"],
            "Cuenta muy seguro hasta 10 con ayuda de la tira numérica.",
        )
        | {
            "criterios": [
                {
                    **RUBRIC["criterios"][0],
                    "niveles": {
                        **LEVELS,
                        "nivel_4": "Cuenta muy seguro hasta 10.",
                        "nivel_3": "Cuenta seguro hasta 10.",
                    },
                },
                *RUBRIC["criterios"][1:],
            ]
        },
        _change(RUBRIC, ["criterios", 0, "corto"], "ordena"),
        _change(RUBRIC, ["criterios", 0, "corto"], "Dos palabras"),
        _change(RUBRIC, ["criterios", 0, "corto"], "x" * 17),
        _change(RUBRIC, ["criterios", 0, "criterio"], "x" * 81),
        _change(RUBRIC, ["criterios", 0, "niveles", "nivel_4"], "x " * 70),
        _change(RUBRIC, ["criterios"], RUBRIC["criterios"][:2]),
        _change(RUBRIC, ["criterios"], RUBRIC["criterios"] * 2),
        _change(RUBRIC, ["titulo"], " "),
        _change(RUBRIC, ["titulo"], "x" * 81),
        _change(RUBRIC, ["reto"], "Uno\x00dos"),
        _change(RUBRIC, ["si_en_camino"], "x" * 221),
        _change(COTEJO, ["indicadores"], COTEJO["indicadores"][:3]),
        _change(COTEJO, ["indicadores", 0, "indicador"], "x" * 121),
        _change(COTEJO, ["indicadores", 0, "corto"], "Ordena"),
        _change(COTEJO, ["tipo"], "escala"),
        "rubrica",
    ],
)
def test_what_does_not_add_up_is_rejected(raw):
    with pytest.raises(InstrumentError):
        build_instrument(raw)


def test_source_keeps_the_criteria_and_the_outline_hides_the_data():
    source = instrument_source(build_instrument(RUBRIC))
    assert json.loads(source.split("\n", 1)[1]) == RUBRIC
    outline = instrument_outline(source)
    assert "Rúbrica de conteo" in outline and "- Criterio Cuenta" in outline
    assert "tipo" not in outline and "{" not in outline
    assert instrument_outline("[instrumento-v1]\nroto") == ""


def _generate(*replies, text="Hazme una rúbrica de conteo", **options):
    model = Model(*replies)
    provider = OpenAIAgentChatProvider(api_key="x", transport=model)
    result = provider.generate(context=context("3.º A", **options), messages=user(text))
    return model, result


def test_only_the_instrument_is_delivered_with_no_material():
    model, result = _generate(reply(RUBRIC))
    assert result.instrument.titulo == "Rúbrica de conteo"
    assert result.document is None and result.sheets == ()
    assert result.text == "Te lo dejo."
    assert len(model.sent) == 1


def test_a_bad_instrument_is_asked_again_once():
    model, result = _generate(reply(REPEATED), reply(RUBRIC))
    assert result.retried and result.instrument is not None
    assert "No pudo" not in result.text
    assert (
        "cada nivel debe describir algo distinto"
        in model.sent[1]["input"][-1]["content"]
    )
    assert result.input_tokens == 2000


def test_if_it_fails_twice_only_the_instrument_is_reported_missing():
    model, result = _generate(reply(REPEATED), reply(REPEATED))
    assert result.instrument is None
    assert result.text == (
        "No me salió la rúbrica. Pídemelo de nuevo y dime el tema y qué quieres evaluar."
    )
    assert len(model.sent) == 2


@pytest.mark.parametrize(
    "sheets,content",
    [([], "Igual."), ([sheet("Otra hoja")], "# Otro plan\n\n" + "Otra cosa. " * 90)],
    ids=["peor", "distinto"],
)
def test_the_instrument_retry_never_erases_material_or_sheets(sheets, content):
    """Sólo faltaba el instrumento: del reintento no se toma nada más."""
    plan = "# Plan\n\n" + "Sesión con la hoja «Cuenta hasta 10». " * 30
    second = reply(COTEJO, sheets, content=content, message="Otra.", title="Otro")
    _, result = _generate(
        reply(REPEATED, [sheet()], content=plan),
        second,
        text="Haz una planeación para contar",
    )
    assert result.instrument.tipo == "cotejo"
    assert result.document.markdown.startswith("# Plan\n")
    assert [s.title for s in result.sheets] == ["Cuenta hasta 10"]
    assert (result.text, result.sheets_title) == ("Te lo dejo.", "Conteo")


@pytest.mark.parametrize("second", [429, reply(REPEATED)])
def test_a_useless_retry_keeps_the_rest_and_says_what_is_missing(second):
    plan = "# Plan\n\nTexto."
    _, result = _generate(
        reply(REPEATED, [sheet()], content=plan),
        second,
        text="Planea y dame ejercicios",
    )
    assert result.document.markdown.startswith("# Plan")
    assert len(result.sheets) == 1 and result.instrument is None
    assert result.text == (
        "Preparé «Conteo». La rúbrica no salió; pídemela de nuevo. "
        "Revisa lo demás antes de usarlo."
    )


def test_the_sheet_retry_never_erases_the_instrument():
    _, result = _generate(
        reply(COTEJO, [BAD]),
        reply(None, [sheet()]),
        text="Hazme una lista de cotejo y dame ejercicios",
    )
    assert result.instrument.tipo == "cotejo" and len(result.sheets) == 1
    assert result.text == "Te lo dejo."


def test_both_missing_are_named_once():
    _, result = _generate(
        reply(REPEATED, [BAD], content="# Plan\n\nTexto."),
        reply(REPEATED, [BAD], content="# Plan\n\nTexto."),
        text="Planea y dame ejercicios",
    )
    assert result.text.startswith(
        "Preparé «Conteo». La hoja con dibujos y la rúbrica no salieron; pídemelas de nuevo."
    )
    _, only_sheet = _generate(
        reply(COTEJO, [BAD]), reply(COTEJO, [BAD]), text="Lista de cotejo y ejercicios"
    )
    assert only_sheet.text.startswith(
        "Preparé «Conteo». La hoja con dibujos no salió; pídemela de nuevo."
    )
    assert only_sheet.instrument is not None


def test_no_retry_without_budget():
    model, result = _generate(reply(REPEATED), remaining_budget_usd=0)
    assert len(model.sent) == 1 and result.instrument is None


def test_an_empty_answer_without_instrument_is_still_an_error():
    with pytest.raises(AgentChatProviderError):
        _generate(reply(None))
