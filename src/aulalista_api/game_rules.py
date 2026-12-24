"""Memorama, lotería y sopa de letras que llena Luna (spec 0029).

Cuándo se ofrecen, qué se le dice a la IA, el esquema estricto y la validación. El acomodo
y el dibujo están en `pdf_game`. Aquí no entra ningún dato de estudiantes.
"""

from __future__ import annotations

import json
import re
from collections.abc import Sequence
from fractions import Fraction
from functools import lru_cache
from typing import Annotated, Any

from pydantic import Field, TypeAdapter, ValidationError

from aulalista_api.game import (
    LABELS,
    CaraDibujo,
    Game,
    Loteria,
    Memorama,
    Sopa,
)
from aulalista_api.instrument_rules import InstrumentError
from aulalista_api.instrument_rules import _clean as _clean_texts
from aulalista_api.pdf_game import GameLayoutError, grid_word, render_game_pdf
from aulalista_api.pdf_worksheet import WorksheetError
from aulalista_api.planning_rules import primary_grade
from aulalista_api.worksheet_icons import ICONS
from aulalista_api.worksheet_rules import _fold, _strict

# Marca del texto de origen de un PDF de juego; sólo cuenta en documentos de Luna.
SOURCE_MARK = "[juego-v1]\n"
HISTORY_MARK = "[Juego entregado]"
MAX_EARLY_LETTERS, MAX_LETTERS = 8, 12
# Se piden palabras cortas, pero «triángulo» o «precipitación» también caben.
EXTRA_LETTERS = 2
MIN_CLUES, MIN_PAIRS = 6, 5

# --- Cuándo se ofrece

_NOUN_RE = re.compile(r"\b(memoramas?|loterias?|bingos?|sopas? de letras)\b")
_MAKE_RE = re.compile(
    r"\b(haz|hazme|haces|hacerme|dame|arma|armame|armas|prepara|preparame|preparas|crea"
    r"|creame|genera|generame|disena|necesito|quiero|quisiera|ocupo|agrega|agregale"
    r"|ponme|ponle|pasame)\b"
)
# Preguntas por el juego en sí. Ante la duda se ofrece: el modelo puede dejarlo en null.
_QUESTION_RE = re.compile(
    r"^(?:que (?:es|son|significa|diferencia|beneficios?)\b"
    r"|como (?:se (?:juega|hace|usa|gana)|puedo|podria|hago|funciona\w*|jueg\w*|jugamos)\b"
    r"|(?:para que|por que) (?:es|son|sirven?|ayudan?|se llama)\b"
    r"|cuale?s? (?:es|son)\b"
    r"|cuant[oa]s (?:jugador|nin|alumn|estudiante|persona)\w*"
    r"|(?:me )?(?:explica\w*|dime|dices|cuentame)\W+(?:que (?:es|son)|como|para que|las reglas|cuales)\b"
    r"|(?:cuando|donde|en que)\b.*[?])"
)
_GREETING_RE = re.compile(
    r"^\W*(?:(?:oye|luna|hola|buen[oa]s (?:dias|tardes|noches)|una pregunta)\b\W*)*"
)


def _is_question(said: str) -> bool:
    """El mensaje entero es una pregunta: si sigue otra frase, es un pedido o una queja."""
    said = _GREETING_RE.sub("", said).strip()
    if re.search(r"[?.!;:,\n]\W*\w", said) or _MAKE_RE.search(said):
        return False
    return bool(_QUESTION_RE.search(said))


def wants_game(messages: Sequence[dict[str, str]]) -> bool:
    """Lo pide ahora o hace poco, o está corrigiendo uno. Sin pedirlo, nunca."""
    asked = [_fold(m["content"]) for m in messages if m["role"] == "user"][-3:]
    given = [m["content"] for m in messages if m["role"] == "assistant"][-2:]
    now = asked[-1] if asked else ""
    # «¿Cómo se juega la lotería?» pregunta por el juego: no lo pide.
    if _is_question(now) and (_NOUN_RE.search(now) or re.search(r"\bjueg", now)):
        return False
    return any(_NOUN_RE.search(t) and not _is_question(t) for t in asked) or any(
        HISTORY_MARK in text for text in given
    )


def early_grade(grade_label: str, school: str) -> bool:
    """1.º, 2.º y preescolar llevan la sopa chica; lo demás, la grande."""
    grade = primary_grade(grade_label, school)
    if grade is not None:
        return grade < 3
    level = _fold(f"{grade_label} {school}")
    return bool(
        re.search(r"\b(preescolar|kinder\w*|jardin de (ninos|infantes))", level)
    )


# --- Esquema estricto

_ADAPTER: TypeAdapter[Game] = TypeAdapter(Annotated[Game, Field(discriminator="tipo")])


@lru_cache(maxsize=1)
def _schema_text() -> str:
    defs: dict[str, Any] = {}
    options = []
    for model in (Memorama, Loteria, Sopa):
        raw = model.model_json_schema()
        defs.update({k: _strict(v) for k, v in raw.pop("$defs").items()})
        options.append(_strict(raw))
    defs["dibujo"] = {"type": "string", "enum": sorted(ICONS)}
    text = json.dumps({"juego": {"anyOf": [*options, {"type": "null"}]}, "$defs": defs})
    # Los largos los exige la validación: en el esquema cortan el texto a media frase.
    return re.sub(r'"(?:min|max)Length": \d+, ', "", text)


def game_schema() -> tuple[dict[str, Any], dict[str, Any]]:
    """El campo «juego» y sus `$defs`, que van en la raíz del esquema."""
    schema = json.loads(_schema_text())
    return schema["juego"], schema["$defs"]


def game_instructions(early: bool) -> str:
    """Reglas que se suman a las de Luna cuando se pide un juego."""
    letters = MAX_EARLY_LETTERS if early else MAX_LETTERS
    clue = (
        " La pista puede ser {dibujo}, y entonces la respuesta es el nombre de ese dibujo."
        " Usa pistas cortas."
        if early
        else ""
    )
    pairs = (
        "Sirven dibujo y palabra (sólo dibujos del tema), operación («3 + 2») y resultado,"
        " letra y palabra que empieza con ella, palabra y significado corto («gallina», «pone huevos»)."
        if early
        else "Sirven operación («6 × 4») y resultado, palabra y significado corto, suceso y"
        " fecha, estado y capital. Un dibujo con su nombre es para los más chicos: aquí no."
    )
    return f"""JUEGO IMPRIMIBLE
El memorama, la lotería (o bingo) y la sopa de letras van en «documento.juego», no en «contenido» ni en «mensaje»; el sistema arma las tarjetas, los tableros y la cuadrícula. Llénalo sólo si el docente pide uno de esos juegos; si pregunta cómo se juega o pide otra cosa, va null. Si sólo pidió el juego, «contenido» y «pda» van vacíos, sin hojas ni instrumento. Si corrige uno, devuélvelo completo a partir de [Juego entregado].
Todo sale del tema: nunca rellenes con palabras genéricas («concepto», «síntesis») y no pongas nombres de alumnos. Revisa cada resultado. Una cara es {{dibujo}} (de la lista) o {{texto}}. Usa un dibujo sólo si es exactamente lo que dice la palabra («casa» con el dibujo de casa, nunca «cocina» con casa ni «hermana» con conejo); si no hay dibujo, escribe texto.
Si te deja elegir entre varios juegos, con números u operaciones usa memorama o lotería, y si el tema tiene menos de 9 elementos (los días, las vocales, los sentidos), memorama.
- memorama: «titulo» de hasta 6 palabras, «instruccion» de una frase corta, de 5 a 10 pares (8 si no dice); cada texto de hasta 24 letras. {pairs} Cada tarjeta va sólo con su pareja: no se repiten, dos operaciones no dan lo mismo y ninguna podría ir con otra (con «ma» y «mapa» no pongas «mano»; con «feliz» y «contento» no pongas «alegre»). Une cosas que son lo mismo, no asociaciones: nunca un familiar con un lugar o un quehacer; para la familia y la casa, «abuela» con «mamá de mi papá» («mamá» no: con «madre»), «recámara» con «ahí dormimos». Con sílabas, cada par es una palabra distinta y la misma palabra partida («mesa» con «me-sa», «mula» con «mu-la»), sin sílabas sueltas. Si el tema da para menos, haz menos pares (7 días, 5 vocales): ninguno puede ser ajeno al tema, aunque haya dibujo (en «partes del cuerpo» no van casa, gota ni pájaro).
- loteria: «titulo», «instruccion» de una frase corta y 12 a 16 cartas (16 mejor). «cantar» es lo que se lee en voz alta, hasta 60 letras; en matemáticas sólo la operación («6 × 4»). «casilla» es lo que se busca: dibujo o texto de hasta 18 letras, de una o dos palabras. Una casilla puede servir a varias cartas («6 × 4» y «8 × 3» van a 24), pero debe haber al menos 9 distintas y, si se puede, 12 o más; dos casillas distintas no pueden ser correctas para la misma carta. Reparte las cartas entre todo lo que pidió (si son tres tablas, de las tres). «uno_por_estudiante» sólo si lo pide.
- sopa: «titulo» y 6 a 8 pistas. «respuesta» es una sola palabra que existe, en minúsculas y con acentos («estómago»), de 3 a {letters} letras; lo que se escribe en dos o más palabras («San Luis», «treinta y dos») no sirve, tampoco pegado, y ninguna va dentro de otra. La pista, de hasta 70 letras, lleva sólo a esa respuesta y no la dice.{clue}
Dibujos (no hay otros): {", ".join(sorted(ICONS))}."""


# --- Validación


class GameError(Exception):
    """Motivo, en palabras, por el que el juego no se puede entregar."""


_OPERATION_RE = re.compile(r"\d+(?:\s*[+\-−–×xX*·∙÷]\s*\d+)+")
_NUMBER_RE = re.compile(r"-?\d+(?:\.\d+)?")
_ASKING_RE = re.compile(
    r"^[¿=\s]*(?:cu[aá]nto (?:es|son|da)\s+)?|(?:\s(?:es|son|da)(?: igual a)?)?[=?¿_\s]+$",
    re.IGNORECASE,
)


def _bare(text: str) -> str:
    """«¿Cuánto es 1,000 + 2?» → «1000 + 2»."""
    text = _ASKING_RE.sub("", f"{text} ")
    # «12 / 4» es división; «1/4», una fracción.
    text = re.sub(r"(?<=\d)\s+/\s+(?=\d)", " ÷ ", text)
    return re.sub(r"(?<=\d)[,\u00a0\u202f ](?=\d{3}(?!\d))", "", text)


def _result(text: str) -> Fraction | None:
    """El valor de una operación entre enteros; None si el texto no es una."""
    bare = _bare(text)
    if not _OPERATION_RE.fullmatch(bare):
        return None
    tokens = re.findall(r"\d+|\D", re.sub(r"\s", "", bare))
    terms = [Fraction(int(tokens[0]))]
    for operator, number in zip(tokens[1::2], tokens[2::2]):
        value = Fraction(int(number))
        if operator == "+":
            terms.append(value)
        elif operator in "-−–":
            terms.append(-value)
        elif operator == "÷":
            if not value:
                raise GameError(f"«{text}» divide entre cero.")
            terms[-1] /= value
        else:
            terms[-1] *= value
    return sum(terms, Fraction(0))


def _number(text: str) -> Fraction | None:
    bare = _bare(text).replace("−", "-")
    return Fraction(bare) if _NUMBER_RE.fullmatch(bare) else None


def _key(face: Any) -> tuple[str, str]:
    """Dos caras con la misma clave se ven iguales al jugar."""
    if isinstance(face, CaraDibujo):
        return "dibujo", face.dibujo
    text = face.texto.casefold().strip(" .¡!¿?")
    if _result(face.texto) is not None:
        text = re.sub(r"\s", "", _bare(text))
    return "texto", text


def _name(text: str) -> str:
    return re.sub(r"^(el|la|los|las|un|una) ", "", _fold(text).strip(" .¡!¿?"))


_META_RE = re.compile(
    r"\b(dibujo|imagen) (no (hay|existe|disponible)\b|invalid)|\bsin (dibujo|imagen)\b(?=\W*$)"
)


def _check_faces(groups: Sequence[Sequence[Any]]) -> list[str]:
    """Nada repetido, y un texto no puede nombrar el dibujo de otra tarjeta."""
    seen: set[tuple[str, str]] = set()
    drawn: dict[str, int] = {}
    twice: list[str] = []
    wrong: list[str] = []
    for number, group in enumerate(groups):
        # Dos tarjetas iguales sí son pareja; lo que no puede es repetirse en otra.
        keys = {_key(face) for face in group}
        for face in group:
            # El modelo a veces explica en la tarjeta que no hay dibujo.
            if not isinstance(face, CaraDibujo) and _META_RE.search(_fold(face.texto)):
                wrong.append(f"«{face.texto}» no es del tema: escribe contenido.")
            if _key(face) in seen:
                what = face.dibujo if isinstance(face, CaraDibujo) else face.texto
                twice.append(f"«{what}»")
            if isinstance(face, CaraDibujo):
                drawn[_name(ICONS[face.dibujo].nombre)] = number
        seen |= keys
    if twice:
        wrong.append(
            f"Cada tarjeta se usa una sola vez y se repite {', '.join(twice)}: "
            "cambia esas por otras distintas."
        )
    for number, group in enumerate(groups):
        for face in group:
            if (
                not isinstance(face, CaraDibujo)
                and drawn.get(_name(face.texto), number) != number
            ):
                wrong.append(
                    f"«{face.texto}» también se ve como dibujo en otra: deja sólo uno."
                )
    return wrong


_FAMILY_RE = re.compile(
    r"(mi |la |el )?(mama|papa|madre|padre|abuel[oa]|herman[oa]|ti[oa]|hij[oa]|bebe)s?"
)
_PARENT_RE = re.compile(r"(mi |la |el )?(mama|papa|madre|padre)")
_GRANDPARENT_RE = re.compile(
    r"(la |el )?(mama|papa|madre|padre) de (mi |tu |la |el )?(mama|papa|madre|padre)"
)
_CHORE_RE = re.compile(
    r"(?<!\bse )\b(cocina|sala|comedor|bano|patio|recamara|jardin|garaje|cochera|casa|cocinar?"
    r"|lava(r|ndo)?|limpia(r|ndo)?|barre(r)?|plancha(r)?|trabaja(r)?)\b"
)


def _check_roles(pairs: Sequence[Sequence[Any]]) -> list[str]:
    """Un familiar no se empareja con un cuarto ni un quehacer: es arbitrario y encasilla."""
    wrong = []
    for pair in pairs:
        texts = [
            ICONS[f.dibujo].nombre if isinstance(f, CaraDibujo) else f.texto
            for f in pair
        ]
        for person, other in (texts, texts[::-1]):
            if _PARENT_RE.fullmatch(_fold(person)) and _GRANDPARENT_RE.match(
                _fold(other)
            ):
                wrong.append(f"«{other}» no es «{person}»: es otro familiar.")
            if _FAMILY_RE.fullmatch(_fold(person)) and _CHORE_RE.search(_fold(other)):
                wrong.append(
                    f"«{person}» no va con «{other}»: une cada familiar con quién es "
                    "(«abuela», «mamá de mi papá») y cada cuarto con para qué sirve."
                )
    return wrong


_DRAWN_NAMES = {_name(icon.nombre) for icon in ICONS.values()}


def _check_initials(pairs: Sequence[Sequence[Any]]) -> list[str]:
    """Una letra sola con una cosa es su inicial: «i» no va con el avión.

    Sólo con lo que hay en el catálogo: «V» sí va con «cinco» y «m» con «eme».
    """
    wrong = []
    for pair in pairs:
        names = [
            _name(ICONS[f.dibujo].nombre if isinstance(f, CaraDibujo) else f.texto)
            for f in pair
        ]
        for letter, other in (names, names[::-1]):
            if (
                len(letter) == 1
                and letter.isalpha()
                and other in _DRAWN_NAMES
                and not other.startswith(letter)
            ):
                wrong.append(f"«{other}» no empieza con «{letter}»: cambia ese par.")
    return wrong


def _check_sums(groups: Sequence[Sequence[str]], shared: bool = False) -> list[str]:
    """Cada operación da lo que dice su pareja y ningún resultado sirve para dos.

    Con `shared`, dos cartas pueden ir a la misma casilla (el último texto).
    """
    wrong: list[str] = []
    values: list[tuple[set[Fraction], set[Fraction]]] = []
    for texts in groups:
        results = {value for t in texts if (value := _result(t)) is not None}
        numbers = {value for t in texts if (value := _number(t)) is not None}
        if results and (len(results) > 1 or (numbers and numbers != results)):
            wrong.append(f"El resultado no cuadra: «{'» y «'.join(texts)}».")
        for before, (other_results, other_numbers) in zip(groups, values):
            if shared and before[-1] == texts[-1]:
                continue
            if results & (other_results | other_numbers) or numbers & other_results:
                wrong.append(
                    f"«{'» y «'.join(texts)}»: ese resultado ya está en otra; cambia "
                    "la operación."
                )
                break
        values.append((results, numbers))
    return wrong


# «treintaydos»: el modelo junta lo que se escribe separado.
_GLUED_RE = re.compile(r"(TREINTA|CUARENTA|CINCUENTA|SESENTA|SETENTA|OCHENTA|NOVENTA)Y")


def _clue_problem(clue: Any, word: str, longest: int, words: Sequence[str]) -> str:
    if not re.fullmatch(rf"[A-ZÑ]{{3,{longest}}}", word) or _GLUED_RE.match(word):
        return (
            f"«{clue.respuesta}»: cada respuesta es una sola palabra de 3 a {longest} "
            "letras; cámbiala por otra."
        )
    for other in words:
        short, long = sorted((word, other), key=len)
        if short in long or short in long[::-1]:
            return f"«{short}» está repetida o dentro de «{long}»."
    if isinstance(clue.pista, CaraDibujo):
        name = ICONS[clue.pista.dibujo].nombre
        if word != grid_word(name):
            return f"Con el dibujo «{clue.pista.dibujo}» la respuesta es «{name}»."
    elif word in re.findall(r"[A-ZÑ]+", grid_word(clue.pista.texto)):
        return f"La pista de «{clue.respuesta}» dice la respuesta."
    return ""


def _check_soup(game: Sopa, early: bool) -> Sopa:
    """Deja sólo las pistas buenas; si quedan menos de 6, dice todos los motivos."""
    longest = (MAX_EARLY_LETTERS if early else MAX_LETTERS) + EXTRA_LETTERS
    words: list[str] = []
    good, wrong = [], []
    for clue in game.pistas:
        word = grid_word(clue.respuesta)
        problem = _clue_problem(clue, word, longest, words) or " ".join(
            _check_faces([[other.pista] for other in (*good, clue)])
        )
        if problem:
            wrong.append(problem)
        else:
            words.append(word)
            good.append(clue)
    if len(good) < MIN_CLUES:
        raise GameError(" ".join(wrong))
    return game.model_copy(update={"pistas": good})


def build_game(raw: Any, *, early: bool) -> Game:
    """Valida lo que escribió la IA y comprueba que se dibuja; si no, `GameError`."""
    try:
        game = _ADAPTER.validate_python(_clean_texts(raw))
    except InstrumentError as error:
        raise GameError(str(error)) from None
    except ValidationError as error:
        raise GameError(
            "; ".join(
                f"«{e['input'][:80]}» pasa de {e['ctx']['max_length']} letras: acórtalo"
                if e["type"] == "string_too_long"
                else f"{'.'.join(str(part) for part in e['loc'])}: {e['msg']}"
                for e in error.errors()[:10]
            )
        ) from None
    if isinstance(game, Memorama):
        # Un par entero repetido sobra; quedan los distintos.
        distinct_pairs = {
            frozenset((_key(pair.a), _key(pair.b))): pair for pair in game.pares
        }
        if len(distinct_pairs) < MIN_PAIRS:
            raise GameError(f"Faltan pares distintos: al menos {MIN_PAIRS}.")
        game = game.model_copy(update={"pares": list(distinct_pairs.values())})
        pairs = [(pair.a, pair.b) for pair in game.pares]
        wrong = [*_check_faces(pairs), *_check_roles(pairs), *_check_initials(pairs)]
        wrong += _check_sums(
            [[face.texto for face in pair if hasattr(face, "texto")] for pair in pairs]
        )
    elif isinstance(game, Loteria):
        distinct = {c.casilla.model_dump_json(): c.casilla for c in game.cartas}
        wrong = _check_faces([[face] for face in distinct.values()])
        sung = [
            re.sub(r"\s", "", _bare(_fold(card.cantar))).strip(".¡!¿?")
            for card in game.cartas
        ]
        if len(set(sung)) < len(sung):
            wrong.append("Hay dos cartas que se cantan igual.")
        wrong += _check_sums(
            [[card.cantar, getattr(card.casilla, "texto", "")] for card in game.cartas],
            shared=True,
        )
    else:
        game, wrong = _check_soup(game, early), []
    if wrong:
        raise GameError(" ".join(wrong))
    try:
        render_game_pdf(game, early=early)
    except GameLayoutError as error:
        raise GameError(str(error)) from None
    except WorksheetError:
        raise GameError("Hay caracteres que no se pueden imprimir.") from None
    return game


# --- Texto de origen


def game_label(game: Game) -> str:
    return LABELS[game.tipo]


def game_source(game: Game) -> str:
    """Los datos, para que la IA los pueda corregir."""
    return SOURCE_MARK + json.dumps(
        game.model_dump(mode="json"), ensure_ascii=False, separators=(",", ":")
    )


def game_outline(source: str) -> str:
    """Lo que ve la docente en Documentos en lugar de los datos."""

    def face(value: dict[str, str]) -> str:
        if "dibujo" in value:
            return f"(dibujo: {ICONS[value['dibujo']].nombre})"
        return value["texto"]

    try:
        data = json.loads(source.removeprefix(SOURCE_MARK))
        kind = data["tipo"]
        lines = [f"{LABELS[kind]}: {data['titulo']}", "Ábrelo como PDF."]
        if kind == "memorama":
            lines += [f"- {face(p['a'])} · {face(p['b'])}" for p in data["pares"]]
        elif kind == "loteria":
            lines += [f"- {c['cantar']} · {face(c['casilla'])}" for c in data["cartas"]]
        else:
            lines += [
                f"- {face(p['pista'])} → {p['respuesta']}" for p in data["pistas"]
            ]
    except (ValueError, KeyError, TypeError):
        return ""
    return "\n".join(lines)
