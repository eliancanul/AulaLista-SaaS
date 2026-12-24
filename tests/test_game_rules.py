"""Cuándo, cómo y con qué validación llena Luna un juego (spec 0029), sin base de datos."""

import hashlib
import json
from copy import deepcopy

import pytest
from test_instrument_rules import COTEJO, REPEATED
from test_worksheet_rules import BAD, Model, context, sheet

from aulalista_api.game_rules import (
    HISTORY_MARK,
    GameError,
    build_game,
    early_grade,
    game_outline,
    game_source,
    wants_game,
)
from aulalista_api.openai_agent_chat import (
    AgentChatProviderError,
    AgentPromptContext,
    OpenAIAgentChatProvider,
)
from aulalista_api.worksheet_rules import wants_worksheet

WORDS = ["pato", "gato", "luna", "mesa", "rana", "vaca", "pera", "casa", "sol", "flor"]
MEMORAMA = {
    "tipo": "memorama",
    "titulo": "Memorama: ¿qué dice?",
    "instruccion": "Voltea dos tarjetas y busca el par.",
    "pares": [{"a": {"dibujo": w}, "b": {"texto": w}} for w in WORDS[:8]],
}
OPS = [(6, 4), (7, 8), (9, 3), (8, 4), (6, 7), (5, 9), (8, 8), (7, 3), (9, 6), (4, 7), (9, 9), (6, 3), (5, 7), (8, 6), (9, 8), (5, 4)]  # fmt: skip
LOTERIA = {
    "tipo": "loteria",
    "titulo": "Lotería de multiplicar",
    "instruccion": "Busca el resultado y pon un frijol.",
    "cartas": [{"cantar": f"{a} × {b}", "casilla": {"texto": str(a * b)}} for a, b in OPS],
    "uno_por_estudiante": False,
}  # fmt: skip
CLUES = [("El agua sube al aire como…", "vapor"), ("Las gotitas forman una…", "nube"), ("El agua que cae es la…", "lluvia"), ("Con frío el agua es…", "hielo"), ("La lluvia corre al…", "río"), ("El agua salada está en el…", "mar")]  # fmt: skip
SOPA = {
    "tipo": "sopa",
    "titulo": "Sopa de letras: el agua",
    "pistas": [{"pista": {"texto": p}, "respuesta": r} for p, r in CLUES],
}
DRAWN_SOPA = {
    "tipo": "sopa",
    "titulo": "Busca los animales",
    "pistas": [
        {"pista": {"dibujo": d}, "respuesta": d}
        for d in ("pato", "gato", "rana", "vaca", "perro", "oso")
    ],
}
# La misma palabra en dos pares: se rechaza.
TWICE = deepcopy(MEMORAMA)
TWICE["pares"][1]["b"] = TWICE["pares"][0]["b"]


def reply(game=None, sheets=None, instrument=None, content="", message="Va."):
    document = {"titulo": "Juego", "contenido": content, "juego": game}
    if sheets is not None:
        document["hojas"] = sheets
    if instrument is not None:
        document["instrumento"] = instrument
    return {"mensaje": message, "documento": document}


def user(*texts):
    return [{"role": "user", "content": text} for text in texts]


# --- Regla 1: sólo si lo pide


@pytest.mark.parametrize(
    "text",
    [
        "Haz un memorama de animales",
        "Hazme una lotería de multiplicar",
        "Necesito un bingo de sílabas",
        "Sopa de letras del ciclo del agua",
        "¿Me haces dos sopas de letras?",
        "Haz una planeación y un memorama",
        "¿Cómo se juega? Hazme una lotería",
        "Para que practiquen las tablas, elabora una lotería",
        "Cuando terminen la lectura, un memorama para repasar",
        "Como se acerca la Navidad, una lotería navideña por favor",
        "Para que repasen los animales, un memorama de 8 pares por favor",
    ],
)
def test_asking_for_a_game_offers_it(text):
    assert wants_game(user(text))


@pytest.mark.parametrize(
    "text",
    [
        "¿Cómo se juega la lotería?",
        "¿Qué es un memorama?",
        "¿Me explicas cómo se juega el memorama?",
        "Buenas tardes, ¿cómo se juega la lotería?",
        "¿Cuántos jugadores necesita la lotería?",
        "como se juega la loteria",
        "Explica cómo se juega el memorama",
        "Haz una planeación con juegos para contar",
        "Hazme una hoja de sumas",
        "Hazme una sopa de verduras",
    ],
)
def test_questions_and_planning_do_not_offer_it(text):
    assert not wants_game(user(text))


def test_a_delivered_game_can_be_corrected_but_not_by_asking_about_it():
    history = [
        *user("Haz un memorama"),
        {"role": "assistant", "content": f"Va.\n\n{HISTORY_MARK}\n{{}}"},
        *user("Ok", "Gracias", "Hazlo más fácil"),
    ]
    assert wants_game(history)
    assert not wants_game([*history, *user("¿Cómo se juega?")])
    for text in (
        "Que el memorama tenga 10 pares",
        "Que la lotería sea de multiplicar",
        "¿Por qué el memorama repite pato? Cámbialo",
        "¿Cómo que 6×4 es 25? Corrige la lotería",
        "¿Por qué es tan difícil la lotería? Hazla más fácil",
        "¿Cuál es el error de la lotería? Arréglalo",
        "Cuando canto la lotería falta el 24, corrígelo",
        "¿Dónde está la carta 24 de la lotería? Falta, agrégala",
        "¿Qué te parece si al memorama le cambias los dibujos?",
    ):
        assert wants_game([*history, *user(text)]), text


@pytest.mark.parametrize(
    "text",
    [
        "Haz un memorama",
        "Hazme las fichas de la lotería",
        "Hazme una hoja con una sopa de letras",
        "Hazme una hoja con una sopa de letras del ciclo del agua por favor",
        "Una hoja de sopa de letras de animales para mi grupo",
        "Quiero fichas para un memorama",
    ],
)
def test_a_game_does_not_drag_a_worksheet(text):
    assert not wants_worksheet(user(text))


def test_a_worksheet_next_to_a_game_is_still_offered():
    for text in (
        "Dame ejercicios y un memorama",
        "Hazme una hoja con una sopa de letras y 5 sumas",
        "Dame una ficha con una sopa de letras del agua y otra de sumas",
        "Hazme una hoja para la lotería y otra de restas",
        "Hazme una hoja con sopa de letras, 5 sumas",
        "Hazme una hoja con sopa de letras. Agrega 5 sumas",
        "Hazme una hoja con una sopa de letras\ny 5 sumas",
        "Hazme una hoja con una sopa de letras con 5 sumas abajo",
        "Hazme una hoja con una sopa de letras seguida de tres preguntas",
        "Hazme una hoja con una sopa de letras + 5 sumas",
        "Haz una hoja con un memorama; abajo tres restas",
        "Hazme una hoja con una sopa de letras del agua con preguntas",
    ):
        assert wants_worksheet(user(text)), text


def _payload(grade, text):
    provider = OpenAIAgentChatProvider(api_key="x")
    return provider.build_payload(
        context=context(grade, student_count=28), messages=user(text)
    )


@pytest.mark.parametrize(
    "grade,text,digest",
    [
        # Huellas tomadas con el código de main (2192580), antes de los juegos.
        ("3.º A", "Hazme una hoja de sumas", "ed137d711b56fb1d638c0ca2471102088725e1ab4ca9246b76efe5db43eacc38"),
        ("3.º A", "Hazme una rúbrica", "5ca70b41f5903e26d0052cf266bb6e7830f5e992f94059a178fcd293d8c6b261"),
        ("1.º A", "Hazme una lista de cotejo", "1acc28c8cc7136795f48d13438e52ceaf6663540a644217bd983a359eb1528f3"),
        ("3.º A", "Haz una planeación sobre el agua", "fc03119c461158f7422c8529d2e64abfb759e6d239bbe6852296d9690fdbc52f"),
        ("3.º A", "¿Cómo se juega la lotería?", "b677d242a3f1a01d5f48ed300745b3dbce201ab13e46bcd9c325eaae64e4c6aa"),
        ("1.º A", "Haz una planeación con juegos para contar", "3a2753831f0124b66ba391cda4774656ef29b00d9db0ba7060572253f6ff90cb"),
    ],
)  # fmt: skip
def test_without_a_game_the_payload_is_the_one_from_before(grade, text, digest):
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
    raw = json.dumps(payload, ensure_ascii=False, sort_keys=True)
    assert hashlib.sha256(raw.encode()).hexdigest() == digest


def test_the_schema_is_strict_without_lengths_and_the_count_stays_home():
    payload = _payload("3.º A", "Haz una lotería de multiplicar")
    schema = payload["text"]["format"]["schema"]
    document = schema["properties"]["documento"]["anyOf"][0]
    assert list(document["properties"]) == ["titulo", "juego", "contenido"]
    options = document["properties"]["juego"]["anyOf"]
    assert [o.get("properties", {}).get("tipo", {}).get("enum") for o in options] == [
        ["memorama"],
        ["loteria"],
        ["sopa"],
        None,
    ]
    nodes = [*options[:3], *schema["$defs"].values()]
    for node in nodes:
        if node.get("type") == "object":
            assert node["additionalProperties"] is False
            assert node["required"] == list(node["properties"])
    assert "Length" not in json.dumps(schema) and "oneOf" not in json.dumps(schema)
    assert "JUEGO IMPRIMIBLE" in payload["instructions"]
    # El número de estudiantes no viaja a la IA.
    assert "28" not in json.dumps(payload, ensure_ascii=False)


@pytest.mark.parametrize(
    "grade,school,early",
    [
        ("1.º A", "Escuela", True),
        ("2.º B", "Escuela", True),
        ("3.º A", "Escuela", False),
        ("6.º", "Escuela", False),
        ("Preescolar 3", "Escuela", True),
        ("2.º", "Secundaria Técnica 12", False),
    ],
)
def test_the_soup_size_follows_the_grade(grade, school, early):
    assert early_grade(grade, school) is early
    letters = "3 a 8 letras" if early else "3 a 12 letras"
    if school == "Escuela":
        assert letters in _payload(grade, "Haz una sopa de letras")["instructions"]


# --- Reglas 2, 3, 5 y 7: validación


def _change(raw, path, value):
    data = deepcopy(raw)
    node = data
    for key in path[:-1]:
        node = node[key]
    node[path[-1]] = value
    return data


def _pairs(*pairs):
    """Memorama cuyos primeros pares son los dados."""
    data = deepcopy(MEMORAMA)
    for index, (a, b) in enumerate(pairs):
        data["pares"][index] = {"a": {"texto": a}, "b": {"texto": b}}
    return data


@pytest.mark.parametrize(
    "raw", [MEMORAMA, LOTERIA, SOPA, DRAWN_SOPA], ids=lambda r: r["titulo"]
)
def test_valid_games_are_accepted(raw):
    assert build_game(raw, early=True).titulo == raw["titulo"]


@pytest.mark.parametrize(
    "raw",
    [
        # Sin relleno: con menos no hay juego.
        _change(MEMORAMA, ["pares"], MEMORAMA["pares"][:4]),
        _change(MEMORAMA, ["pares"], [*MEMORAMA["pares"][:4], *MEMORAMA["pares"][:4]]),
        _change(MEMORAMA, ["pares"], [*MEMORAMA["pares"], *MEMORAMA["pares"][:3]]),
        _pairs(("mamá", "mamá de mi papá")),
        _change(LOTERIA, ["cartas"], LOTERIA["cartas"][:11]),
        _change(SOPA, ["pistas"], SOPA["pistas"][:5]),
        # Un solo acierto posible.
        TWICE,
        _change(MEMORAMA, ["pares", 0, "b"], {"texto": "Gato"}),
        _change(MEMORAMA, ["pares", 0, "a"], {"texto": "gato."}),
        _change(MEMORAMA, ["pares", 0], {"a": {"texto": "x"}, "b": {"texto": "la gato"}}),
        _change(LOTERIA, ["cartas", 0, "casilla"], {"texto": "56"}),
        _change(LOTERIA, ["cartas", 0, "cantar"], "7 × 8"),
        _change(LOTERIA, ["cartas", 0, "casilla"], {"texto": "25"}),
        _pairs(("2 + 2", "5")),
        _pairs(("3 × 4", "= 13")),
        _pairs(("3 × 4 = __", "13")),
        _pairs(("12 / 4", "5")),
        _pairs(("3 ∙ 4", "13")),
        _pairs(("6 × 4 es", "25")),
        _change(LOTERIA, ["cartas", 0], {"cantar": "7×8", "casilla": {"texto": "56"}}),
        _change(SOPA, ["pistas", 0, "pista"], {"texto": "El vapor sube"}),
        _pairs(("manzana", "dibujo inválido")),
        _pairs(("nariz", "nariz"), ("nariz", "olfato")),
        _pairs(("u", "avión")),
        _change(MEMORAMA, ["pares", 0], {"a": {"texto": "i"}, "b": {"dibujo": "avion"}}),
        _pairs(("Mamá", "Cocina")),
        _pairs(("lavar ropa", "la abuela")),
        _change(SOPA, ["pistas", 0, "respuesta"], "constitucionalista"),
        _pairs(("3 × 4", "12"), ("2 × 6", "doce")),
        _pairs(("3 × 4", "docena"), ("12", "mes")),
        _pairs(("12 ÷ 0", "1")),
        _pairs(("10 − 2 × 3", "24")),
        _pairs(("2 + 3", "3 + 3")),
        _change(SOPA, ["pistas", 1, "respuesta"], "vapor"),
        _change(SOPA, ["pistas", 1], SOPA["pistas"][0]),
        # Largos.
        _change(MEMORAMA, ["titulo"], "x" * 61),
        _change(MEMORAMA, ["instruccion"], "x " * 71),
        _change(MEMORAMA, ["pares", 0, "a"], {"texto": "a" * 25}),
        _change(LOTERIA, ["cartas", 0, "cantar"], "a " * 46),
        _change(LOTERIA, ["cartas", 0, "casilla"], {"texto": "a " * 13}),
        _change(SOPA, ["pistas", 0, "pista"], {"texto": "a " * 56}),
        # Cabe por largo pero no a un tamaño legible.
        _change(LOTERIA, ["cartas", 0, "casilla"], {"texto": "M" * 18}),
        _change(MEMORAMA, ["pares", 0, "a"], {"texto": "W" * 24}),
        # Lo que no existe o no se imprime.
        _change(MEMORAMA, ["pares", 0, "a"], {"dibujo": "dragon"}),
        _change(MEMORAMA, ["titulo"], "Uno\x00dos"),
        _change(MEMORAMA, ["titulo"], "Juego 🎲"),
        _change(MEMORAMA, ["tipo"], "quiz"),
        "memorama",
    ],
)  # fmt: skip
def test_what_does_not_add_up_is_rejected(raw):
    with pytest.raises(GameError):
        build_game(raw, early=False)


def _sums(*pairs):
    cards = [{"cantar": f"{a} + {b}", "casilla": {"texto": str(a + b)}} for a, b in pairs]  # fmt: skip
    return {**LOTERIA, "cartas": cards}


UP_TO_TEN = [(1, 1), (1, 2), (2, 2), (2, 3), (3, 3), (3, 4), (4, 4), (4, 5), (5, 5), (1, 4), (1, 5), (2, 5)]  # fmt: skip


def test_two_cards_may_share_a_cell_but_nine_must_differ():
    build_game(_sums(*UP_TO_TEN), early=True)
    few = _sums(*UP_TO_TEN[:8], *UP_TO_TEN[9:], (1, 3))
    with pytest.raises(GameError, match="al menos 9"):
        build_game(few, early=True)
    # Dos casillas distintas que valen lo mismo dejarían dos aciertos.
    two_right = _change(LOTERIA, ["cartas", 0], {"cantar": "24", "casilla": {"texto": "6 × 4"}})  # fmt: skip
    two_right["cartas"][1] = {"cantar": "8 × 3", "casilla": {"texto": "24"}}
    with pytest.raises(GameError):
        build_game(two_right, early=False)


@pytest.mark.parametrize(
    "pair",
    [
        ("3 × 4", "12"),
        ("12", "3 x 4"),
        ("10 - 2 × 3", "4"),
        ("12 ÷ 4", "3"),
        ("999 + 1", "1,000"),
        ("3 + 3", "2 × 3"),
        ("cocina", "ahí guisamos"),
        ("papa", "se cocina al horno"),
        ("bebé", "lo cuida su mamá"),
        ("radio", "se oye sin imagen fija"),
        ("1/2", "un medio"),
        ("12 / 4", "3"),
        ("abuela", "mamá de mi papá"),
        # Dos tarjetas iguales son pareja; también una explicación corta completa.
        ("nariz", "nariz"),
        ("mamá", "madre"),
        ("condensación", "el vapor se enfría y forma nubes"),
        ("u", "uva"),
        ("I", "i"),
        # La letra no siempre es una inicial.
        ("V", "cinco"),
        ("m", "eme"),
        ("a", "vocal"),
    ],
)
def test_right_operations_are_accepted(pair):
    build_game(_pairs(pair), early=False)


@pytest.mark.parametrize(
    "answer,early,ok",
    [
        ("condensador", True, False),
        ("condensar", False, True),
        ("constitución", False, True),
        ("manantiales", False, True),
        # Se piden de hasta 8 y 12, pero caben dos letras más.
        ("triángulo", True, True),
        ("condensada", True, True),
        ("precipitación", False, True),
        ("evaporaciones", False, False),
        ("electrodomésticos", False, False),
        ("treintaydos", False, False),
        ("ir", False, False),
        ("dos palabras", False, False),
        ("H2O", False, False),
        # Contenida en otra, también al revés.
        ("lluvias", False, False),
        ("por", False, False),
        ("ram", False, False),
    ],
)
def test_soup_answers(answer, early, ok):
    raw = _change(SOPA, ["pistas", 1, "respuesta"], answer)
    if ok:
        build_game(raw, early=early)
    else:
        with pytest.raises(GameError):
            build_game(raw, early=early)


def test_every_wrong_answer_is_said_at_once():
    """Sólo hay un reintento: si se dice una por una, no alcanza."""
    raw = _change(SOPA, ["pistas", 0, "respuesta"], "bajacalifornia norte")
    raw = _change(
        raw, ["pistas", 1], {"pista": {"texto": "La luna"}, "respuesta": "luna"}
    )
    with pytest.raises(GameError) as error:
        build_game(raw, early=False)
    assert "norte" in str(error.value) and "«luna» dice" in str(error.value)


def test_every_wrong_pair_or_card_is_said_at_once():
    raw = _pairs(("mamá", "cocina"), ("i", "avión"), ("3 + 2", "6"), ("4 + 4", "9"))
    with pytest.raises(GameError) as error:
        build_game(raw, early=True)
    for piece in ("cocina", "avion", "3 + 2", "4 + 4"):
        assert piece in str(error.value)
    raw = _change(LOTERIA, ["cartas", 0, "casilla"], {"texto": "25"})
    raw["cartas"][1]["casilla"] = {"texto": "57"}
    with pytest.raises(GameError) as error:
        build_game(raw, early=False)
    assert "«25»" in str(error.value) and "«57»" in str(error.value)


def test_a_repeated_clue_is_left_out_too():
    extra = [
        {"pista": {"texto": "Cae del cielo"}, "respuesta": "granizo"},
        {"pista": {"texto": "Cae del cielo."}, "respuesta": "nieve"},
    ]
    game = build_game({**SOPA, "pistas": [*SOPA["pistas"][:6], *extra]}, early=False)
    assert [clue.respuesta for clue in game.pistas][6:] == ["granizo"]


def test_a_repeated_pair_is_left_out_when_enough_remain():
    pairs = MEMORAMA["pares"]
    game = build_game({**MEMORAMA, "pares": [*pairs[:7], pairs[0]]}, early=True)
    assert len(game.pares) == 7
    turned = {"a": pairs[0]["b"], "b": pairs[0]["a"]}
    game = build_game({**MEMORAMA, "pares": [*pairs[:7], turned]}, early=True)
    assert len(game.pares) == 7


def test_a_drawing_with_its_name_is_only_offered_to_the_youngest():
    ask = "Haz un memorama"
    assert "Sirven dibujo y palabra" in _payload("1.º A", ask)["instructions"]
    assert "Sirven dibujo y palabra" not in _payload("3.º A", ask)["instructions"]


def test_a_bad_clue_is_left_out_when_enough_remain():
    extra = [
        {"pista": {"texto": "Astro que alumbra de noche"}, "respuesta": "luna"},
        {
            "pista": {"texto": "País que gobernaba la Nueva España"},
            "respuesta": "España",
        },
    ]
    game = build_game({**SOPA, "pistas": [*SOPA["pistas"][:6], *extra]}, early=False)
    assert [clue.respuesta for clue in game.pistas][6:] == ["luna"]


def test_a_drawn_clue_only_accepts_its_name():
    with pytest.raises(GameError):
        build_game(_change(DRAWN_SOPA, ["pistas", 0, "respuesta"], "ave"), early=True)


def test_source_keeps_the_data_and_the_outline_hides_it():
    source = game_source(build_game(DRAWN_SOPA, early=True))
    assert source.startswith("[juego-v1]\n")
    assert json.loads(source.split("\n", 1)[1]) == DRAWN_SOPA
    outline = game_outline(source)
    assert "Sopa de letras: Busca los animales" in outline
    assert "- (dibujo: pato) → pato" in outline
    assert "tipo" not in outline and "{" not in outline
    assert game_outline("[juego-v1]\nroto") == ""


# --- Regla 8: el reintento


def _generate(*replies, text="Haz un memorama de animales", **options):
    model = Model(*replies)
    provider = OpenAIAgentChatProvider(api_key="x", transport=model)
    result = provider.generate(context=context("3.º A", **options), messages=user(text))
    return model, result


def test_only_the_game_is_delivered_with_no_material():
    model, result = _generate(reply(MEMORAMA))
    assert result.game.titulo == MEMORAMA["titulo"]
    assert result.document is None and result.sheets == ()
    assert result.text == "Va." and len(model.sent) == 1


def test_a_bad_game_is_asked_again_once():
    model, result = _generate(reply(TWICE), reply(MEMORAMA))
    assert result.retried and result.game is not None and result.text == "Va."
    asked = model.sent[1]["input"][-1]["content"]
    assert "No pudo" not in asked and "se repite «" in asked
    assert "el material, todas las hojas y el juego" in asked
    assert result.input_tokens == 2000


@pytest.mark.parametrize(
    "raw,name", [(TWICE, "el memorama"), ({"tipo": "loteria"}, "la lotería")]
)
def test_if_it_fails_twice_it_is_said_and_never_claimed(raw, name):
    model, result = _generate(reply(raw), reply(raw))
    assert result.game is None and len(model.sent) == 2
    assert result.text == (f"No me salió {name}. Pídemelo de nuevo y dime el tema.")


@pytest.mark.parametrize("second", [429, reply(TWICE), reply(None, content="Igual.")])
def test_a_useless_retry_keeps_the_rest_and_says_what_is_missing(second):
    plan = "# Plan\n\n" + "Texto largo. " * 30
    _, result = _generate(
        reply(TWICE, content=plan), second, text="Planea y haz un memorama"
    )
    assert result.document.markdown.startswith("# Plan") and result.game is None
    assert result.text == (
        "Preparé «Juego». El memorama no salió; pídemelo de nuevo. "
        "Revisa lo demás antes de usarlo."
    )


def test_the_game_retry_never_erases_sheets_or_material():
    """Sólo faltaba el juego: del reintento no se toma nada más."""
    plan = "# Plan\n\n" + "Sesión con la hoja «Cuenta hasta 10». " * 30
    _, result = _generate(
        reply(TWICE, [sheet()], content=plan),
        reply(MEMORAMA, [], content="Igual.", message="Otra."),
        text="Planea, dame ejercicios y un memorama",
    )
    assert result.game is not None and result.text == "Va."
    assert result.document.markdown.startswith("# Plan")
    assert [s.title for s in result.sheets] == ["Cuenta hasta 10"]


def test_the_retry_without_material_keeps_the_game_and_a_late_failure_is_said():
    _, result = _generate(
        reply(MEMORAMA, [BAD], content="# Plan\n\n" + "Texto. " * 60),
        reply(None, [sheet()]),
        text="Planea, haz un memorama y dame ejercicios",
    )
    assert result.game is not None and len(result.sheets) == 1
    # Si el juego faltaba y llega en un reintento sin material, se aprovecha.
    _, result = _generate(
        reply(TWICE, [BAD], content="# Plan\n\n" + "Texto. " * 60),
        reply(MEMORAMA, [sheet()], content="Igual que antes."),
        text="Planea, haz un memorama y dame ejercicios",
    )
    assert result.game is not None and "no salió" not in result.text
    # Y también si el reintento no trae material y el juego viene repetido y malo.
    _, result = _generate(
        reply(MEMORAMA, [BAD], content="# Plan\n\n" + "Texto. " * 60),
        reply(TWICE, [sheet()], content="Igual que antes."),
        text="Planea, haz un memorama y dame ejercicios",
    )
    assert result.game is not None and "no salió" not in result.text
    # El juego llegó hasta el reintento, y mal.
    _, result = _generate(
        reply(None, [BAD]),
        reply(TWICE, [sheet()], message="Listo, aquí está todo."),
        text="Haz un memorama y dame ejercicios",
    )
    assert result.game is None and "El memorama no salió" in result.text


@pytest.mark.parametrize("again", [None, TWICE])
def test_the_sheet_retry_never_erases_the_game(again):
    _, result = _generate(
        reply(MEMORAMA, [BAD]),
        reply(again, [sheet()]),
        text="Haz un memorama y dame ejercicios",
    )
    assert result.game is not None and len(result.sheets) == 1
    assert result.text == "Va."


def test_the_game_and_the_instrument_retry_apart():
    text = "Haz un memorama y una lista de cotejo"
    _, fixed_game = _generate(
        reply(TWICE, instrument=COTEJO), reply(MEMORAMA), text=text
    )
    assert fixed_game.game is not None and fixed_game.instrument.tipo == "cotejo"
    _, fixed_instrument = _generate(
        reply(MEMORAMA, instrument=REPEATED),
        reply(TWICE, instrument=COTEJO),
        text=text,
    )
    assert fixed_instrument.game is not None
    assert fixed_instrument.instrument.tipo == "cotejo"
    model, neither = _generate(
        reply(TWICE, instrument=REPEATED), reply(TWICE, instrument=REPEATED), text=text
    )
    assert (
        "el material, todas las hojas, el instrumento y el juego"
        in (model.sent[1]["input"][-1]["content"])
    )
    assert neither.text == (
        "No me salió la rúbrica ni el memorama. Pídemelo de nuevo y dime el tema "
        "y qué quieres evaluar."
    )


def test_both_missing_next_to_a_material_are_named():
    _, result = _generate(
        reply(TWICE, [BAD], content="# Plan\n\nTexto."),
        reply(TWICE, [BAD], content="# Plan\n\nTexto."),
        text="Planea, haz ejercicios y un memorama",
    )
    assert result.text.startswith(
        "Preparé «Juego». La hoja con dibujos y el memorama no salieron; pídemelos "
        "de nuevo."
    )


def test_no_retry_without_budget():
    model, result = _generate(reply(TWICE), remaining_budget_usd=0)
    assert len(model.sent) == 1 and result.game is None


def test_a_game_that_was_not_offered_is_ignored():
    _, result = _generate(
        reply(MEMORAMA, content="# Texto\n\nAlgo."), text="Haz un aviso"
    )
    assert result.game is None


def test_an_empty_answer_without_game_is_still_an_error():
    with pytest.raises(AgentChatProviderError):
        _generate(reply(None))
