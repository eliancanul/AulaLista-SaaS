"""Cómo llena Luna las hojas de trabajo con dibujos (spec 0026, «Luna llena las hojas»).

Cuándo se ofrecen, qué se le dice a la IA, el esquema estricto que puede devolver y la
validación por grado. La verdad sobre los datos es `Worksheet`; el dibujo, `pdf_worksheet`.
"""

from __future__ import annotations

import json
import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass
from functools import lru_cache
from io import BytesIO
from typing import Any

from pydantic import ValidationError
from pypdf import PdfWriter

from aulalista_api.pdf_worksheet import (
    WorksheetError,
    render_answer_sheet,
    render_worksheet,
)
from aulalista_api.planning_rules import primary_grade, wants_planning
from aulalista_api.worksheet import Worksheet
from aulalista_api.worksheet_icons import ICONS

MAX_SHEETS = 3
MAX_TITLE_CHARS = 80
MAX_EARLY_WORDS = 10
# Fracciones (y las jarras, que son cuartos de litro) empiezan en 3.º.
_FRACTION_TYPES = ("leer_fraccion", "colorear_fraccion", "recta_fraccion", "jarras")

# Marca del texto de origen de un PDF de hojas; sólo cuenta en documentos hechos por Luna.
SOURCE_MARK = "[hojas-v1]\n"
HISTORY_MARK = "[Hojas entregadas]"

_WANTS_RE = re.compile(
    r"\b(ejercicios?|ejercitar|anexos?"
    r"|(hoj(it)?as?|fich(it)?as?) "
    r"(de (trabajo|ejercicios?|actividades|practica|tareas?)|para)"
    r"|(haz|hazme|haces|hacer|hacerme|dame|das|darme|arma|armame|armas|prepara|preparame"
    r"|preparas|preparar|pasame|ponme|quiero|quisiera|necesito|ocupo|crea|creame|disena"
    r"|genera|generame)"
    r" (una?s? |otra |la |las |\d |dos |tres )?(hoj(it)?as?|fich(it)?as?)"
    r"(?! de (asistencia|calculo|vida|registro|calificaciones|firmas)))\b"
)


# «Las fichas de la lotería» o «una hoja con una sopa de letras del agua» piden el juego, no
# la hoja; si después del tema hay cualquier otra cosa («… con 5 sumas»), puede querer las dos.
_GAME_SHEET_RE = re.compile(
    r"\b(hoj(it)?as?|fich(it)?as?) (de|para|con) ((el|la|un|una|mi) )?"
    r"(memorama|loteria|bingo|sopas? de letras)s?"
    r"( (de|del|sobre) ((el|la|los|las) )?[a-z]+( (de|del) ((el|la|los|las) )?[a-z]+)?)?"
    r"( para (mi grupo|mis alumnos|los ninos))?( por favor)?[ .!?]*$"
)
_ARTICLE_RE = re.compile(r"^(?:el|la|los|las|un|una|unos|unas)\s+")
_SHEET_RE = re.compile(r"\b(?:hoj(?:it)?a|fich(?:it)?a|anexo)\b")
_SEVERAL_RE = re.compile(
    r"\b(?:hoj(?:it)?as|fich(?:it)?as|anexos|(?:por|en paginas?) separad[ao]s?|por separado"
    r"|paginas? (?:distint|diferent|apart)\w*"
    # «Una hoja de sumas y otra de restas», «… y también una de restas».
    r"|(?:hoj(?:it)?a|fich(?:it)?a|anexo)\b.*\b"
    r"(?:otr[ao]s?|ambas|vari[ao]s|cada un[ao]|una? (?:de|para|con|sobre)))\b",
    re.DOTALL,
)
_FRACTION_RE = re.compile(r"\d\s*/\s*\d|[½¼¾⅛⅜⅝⅞]")


def _fold(text: str) -> str:
    folded = unicodedata.normalize("NFKD", text.lower())
    return "".join(ch for ch in folded if not unicodedata.combining(ch))


def wants_worksheet(messages: Sequence[dict[str, str]]) -> bool:
    """Pide ejercicios o una hoja, o está corrigiendo una que se entregó hace poco."""
    asked = [m["content"] for m in messages if m["role"] == "user"][-3:]
    given = [m["content"] for m in messages if m["role"] == "assistant"][-2:]
    return any(
        _WANTS_RE.search(_GAME_SHEET_RE.sub("", _fold(text))) for text in asked
    ) or any(HISTORY_MARK in text for text in given)


def worksheet_grade(
    grade_label: str, school: str, messages: Sequence[dict[str, str]]
) -> int | None:
    """Grado para el que se ofrecen hojas en este turno; None si no se ofrecen."""
    if not (wants_worksheet(messages) or wants_planning(messages)):
        return None
    return primary_grade(grade_label, school)


# --- Esquema estricto


def _strict(node: Any) -> Any:
    """Pasa el esquema de Pydantic a lo que admite el modo estricto de OpenAI."""
    if isinstance(node, list):
        return [_strict(item) for item in node]
    if not isinstance(node, dict):
        return node
    out: dict[str, Any] = {}
    for key, value in node.items():
        if key in ("title", "default", "discriminator"):
            continue
        if key == "properties":
            out[key] = {name: _property(name, prop) for name, prop in value.items()}
        elif key == "const":
            out["enum"] = [value]
        else:
            out["anyOf" if key == "oneOf" else key] = _strict(value)
    if "properties" in out:
        out["additionalProperties"] = False
        out["required"] = list(out["properties"])
    return out


def _property(name: str, schema: dict[str, Any]) -> dict[str, Any]:
    """Los dibujos salen de la lista cerrada, declarada una sola vez."""
    drawing = {"$ref": "#/$defs/dibujo"}
    if name == "dibujo":
        return drawing
    out = _strict(schema)
    if name == "dibujos":
        out["items"] = drawing
    return out


@lru_cache(maxsize=6)
def _schema_text(grade: int) -> str:
    raw = Worksheet.model_json_schema()
    definitions = raw.pop("$defs")
    exercises = raw["properties"]["ejercicios"]
    options = exercises["items"]["oneOf"]
    if grade < 3:
        mapping = exercises["items"]["discriminator"]["mapping"]
        banned = {mapping[kind] for kind in _FRACTION_TYPES}
        options = [option for option in options if option["$ref"] not in banned]
        exercises["items"]["oneOf"] = options
    # Las consignas y las reglas de votos y jarras las pone el sistema.
    del raw["properties"]["regla"]
    sheet = _strict(raw)
    sheet["properties"] = {
        "titulo": {"type": "string", "maxLength": MAX_TITLE_CHARS},
        **sheet["properties"],
    }
    sheet["required"] = list(sheet["properties"])
    defs = _reachable(sheet, definitions)
    defs["dibujo"] = {"type": "string", "enum": sorted(ICONS)}
    return json.dumps(
        {
            "hojas": {"type": "array", "items": sheet, "maxItems": MAX_SHEETS},
            "$defs": defs,
        }
    )


def _reachable(root: Any, definitions: dict[str, Any]) -> dict[str, Any]:
    """Sólo las definiciones que se usan, ya en forma estricta."""
    found: dict[str, Any] = {}
    pending = [root]
    while pending:
        node = pending.pop()
        if isinstance(node, list):
            pending.extend(node)
        elif isinstance(node, dict):
            ref = node.get("$ref", "").removeprefix("#/$defs/")
            if ref and ref != "dibujo" and ref not in found:
                found[ref] = _strict(definitions[ref])
                pending.append(found[ref])
            pending.extend(node.values())
    return found


def sheets_schema(grade: int) -> tuple[dict[str, Any], dict[str, Any]]:
    """El campo «hojas» y los `$defs`, que van en la raíz del esquema de la respuesta."""
    schema = json.loads(_schema_text(grade))
    return schema["hojas"], schema["$defs"]


# --- Instrucciones

_TYPES = {
    "contar": "contar: 2 a 5 filas de un dibujo y cuántos (1 a 10); escribe cuántos hay.",
    "comparar": "comparar: dos dibujos distintos con cantidades distintas; encierra dónde hay más.",
    "completar_a": "completar_a: hay menos que la meta (hasta 10); dibuja los que faltan.",
    "silabas": (
        "silabas: 3 a 6 dibujos distintos; copia sus sílabas tal como "
        "vienen en la lista de dibujos; «falta» es la posición (desde 0) de la que se "
        "completa."
    ),
    "relacionar": "relacionar: 3 a 5 pares dibujo y palabra, sin repetir; une con una línea.",
    "escribir": "escribir: para escribir nombres, frases o textos; consigna que se entienda sola, hasta 3 dibujos, 1 a 4 renglones; «recuadro» para dibujar.",
    "votos": (
        "votos: 3 o 4 dibujos distintos con 1 a 8 votos y una sola ganadora; el sistema "
        "pone las preguntas."
    ),
    "leer_fraccion": "leer_fraccion: figuras de 2, 4 u 8 partes con algunas rayadas.",
    "colorear_fraccion": "colorear_fraccion: fracciones de medios, cuartos u octavos.",
    "recta_fraccion": "recta_fraccion: 2 a 4 fracciones distintas entre 0 y 1.",
    "jarras": "jarras: 2 o 3 jarras de 2 litros, con sus cuartos de litro (1 a 8).",
    "problema": (
        "problema: el texto, la respuesta (sólo la cantidad) y su unidad; es la única "
        "respuesta que das tú, revísala."
    ),
}


def worksheet_instructions(grade: int) -> str:
    """Reglas que se suman a las de Luna cuando se ofrecen hojas."""
    kinds = [
        line
        for kind, line in _TYPES.items()
        if grade >= 3 or kind not in _FRACTION_TYPES
    ]
    early = (
        f" En {grade}.º: letra grande, consignas y problemas de "
        f"{MAX_EARLY_WORDS} palabras o menos, y un dibujo en cada reactivo."
        " Las fracciones todavía no tienen hoja: van en «contenido»."
        if grade < 3
        else ""
    )
    fractions = (
        "; leer_fraccion, colorear_fraccion y recta_fraccion; jarras y uno o dos problemas"
        if grade >= 3
        else ""
    )
    drawings = ", ".join(
        f"{key} ({'-'.join(ICONS[key].silabas)})" for key in sorted(ICONS)
    )
    return "\n".join(
        [
            "HOJAS DE TRABAJO CON DIBUJOS",
            "Además del material puedes llenar «documento.hojas»: el sistema las dibuja, "
            "calcula las respuestas y hace la hoja de respuestas aparte. Nunca escribas las "
            "respuestas ni la hoja en «contenido» o «mensaje».",
            f"De 0 a {MAX_SHEETS} hojas, cada una con un título corto y distinto y de 1 a 4 "
            "ejercicios, de fácil a difícil. Llena la página carta sin pasarte: junta en la "
            "misma hoja 2 o 3 ejercicios del mismo tema en vez de hacer otra. Medidas que "
            "caben bien: contar con 5 filas y dos completar_a; silabas con 6 palabras y "
            "relacionar con 4; tres comparar y un completar_a; cuatro completar_a"
            f"{fractions}. votos va solo. Preguntas "
            f"cortas.{early}",
            f"Las hojas van ligadas a lo que se pide o se planea, en {grade}.º. Usa un tipo "
            "sólo si de verdad enseña el tema; si ninguno sirve, «hojas» va vacío y el "
            "material va completo en «contenido», sin mencionar las hojas. Si sólo pidió la hoja, «contenido» va vacío y "
            "«titulo» es el tema. En una planeación agrega siempre al menos una hoja si algún "
            "tipo practica el tema (contar, comparar, sumar, sílabas, palabras, escribir, votos, "
            "fracciones, litros), y la sesión que la usa la cita por su título. Si corrige («hazla más fácil»), devuelve las hojas completas nuevas a "
            "partir de los datos de [Hojas entregadas]. Nunca pongas nombres ni datos de "
            "alumnos.",
            "Tipos:",
            *(f"- {line}" for line in kinds),
            f"Dibujos, con sus sílabas (no hay otros): {drawings}.",
        ]
    )


# --- Validación y dibujo


class SheetError(Exception):
    """Motivo, en palabras, por el que una hoja no se puede entregar."""


@dataclass(frozen=True)
class ProductSheet:
    title: str
    worksheet: Worksheet
    pdf: bytes
    answers_pdf: bytes


def _words(text: str) -> int:
    return sum(any(ch.isalnum() for ch in word) for word in text.split())


def _check_grade(worksheet: Worksheet, grade: int) -> None:
    if grade >= 3:
        return
    for exercise in worksheet.ejercicios:
        if exercise.tipo in _FRACTION_TYPES:
            raise SheetError("Las fracciones empiezan en 3.º.")
        if exercise.tipo == "escribir" and not (exercise.dibujos or exercise.recuadro):
            raise SheetError(
                f"En {grade}.º cada ejercicio de escribir lleva un dibujo o un recuadro para dibujar."
            )
        if exercise.tipo == "problema" and _FRACTION_RE.search(
            f"{exercise.texto} {exercise.respuesta}"
        ):
            raise SheetError("Las fracciones empiezan en 3.º.")
    written = [getattr(e, "consigna", "") for e in worksheet.ejercicios]
    written += [getattr(e, "texto", "") for e in worksheet.ejercicios]
    for text in written:
        if _words(text) > MAX_EARLY_WORDS:
            raise SheetError(
                f"En {grade}.º las consignas tienen {MAX_EARLY_WORDS} palabras o menos: «{text}»."
            )


def _check_words(worksheet: Worksheet) -> None:
    """Lo que la IA escribe a mano y el esquema no puede revisar."""
    names = {_fold(icon.nombre) for icon in ICONS.values()}
    for exercise in worksheet.ejercicios:
        if exercise.tipo == "relacionar":
            for pair in exercise.pares:
                name = ICONS[pair.dibujo].nombre
                word = _ARTICLE_RE.sub("", pair.palabra.strip().lower())
                # Otra palabra («pear», «mis tijeras») sí puede ir; el nombre de otro
                # dibujo, o el suyo sin acento, es un error.
                if word != name and (
                    _fold(word) in names or _fold(word) == _fold(name)
                ):
                    raise SheetError(
                        f"«{pair.palabra}» no es el nombre del dibujo «{pair.dibujo}»."
                    )
            if {"puerta", "salida"} <= {pair.dibujo for pair in exercise.pares}:
                raise SheetError("«puerta» y «salida» se confunden: deja sólo una.")
        elif exercise.tipo == "problema":
            unit = _fold(exercise.unidad).strip()
            # «5 peras» + «peras»; «m²» y «monedas de 5 pesos» sí son unidades.
            repeated = re.search(
                rf"(?<!\w){re.escape(unit)}(?!\w)", _fold(exercise.respuesta)
            )
            if unit[:1].isdigit() or repeated:
                raise SheetError(
                    "«respuesta» es sólo la cantidad y «unidad», sólo la unidad."
                )


def build_sheet(raw: Any, grade: int) -> ProductSheet:
    """Valida una hoja de la IA y la dibuja; si algo no cuadra o no cabe, `SheetError`."""
    if not isinstance(raw, dict):
        raise SheetError("La hoja no tiene la forma pedida.")
    data = dict(raw)
    data.pop("regla", None)
    title = " ".join(str(data.pop("titulo", "")).split())
    if not title or len(title) > MAX_TITLE_CHARS or not title.isprintable():
        raise SheetError("El título está vacío o es demasiado largo.")
    try:
        worksheet = Worksheet.model_validate(data)
    except ValidationError as error:
        raise SheetError(
            "; ".join(
                f"{'.'.join(str(part) for part in e['loc'])}: {e['msg']}"
                for e in error.errors()[:3]
            )
        ) from None
    _check_grade(worksheet, grade)
    _check_words(worksheet)
    try:
        pdf = render_worksheet(worksheet, title=title)
        answers = render_answer_sheet(worksheet, title=title)
    except WorksheetError as error:
        raise SheetError(_LAYOUT.get(error.code, error.code)) from None
    return ProductSheet(title, worksheet, pdf, answers)


def _join(first: ProductSheet, second: ProductSheet, title: str) -> ProductSheet | None:
    try:
        both = Worksheet(
            ejercicios=[*first.worksheet.ejercicios, *second.worksheet.ejercicios]
        )
        pdf = render_worksheet(both, title=title)
        return ProductSheet(title, both, pdf, render_answer_sheet(both, title=title))
    except (ValidationError, WorksheetError):
        return None


def join_sheets(sheets: Sequence[ProductSheet], topic: str) -> tuple[ProductSheet, ...]:
    """Une hojas seguidas que caben en una página, para no imprimir hojas medio vacías."""
    out: list[ProductSheet] = []
    for sheet in sheets:
        title = topic if 0 < len(topic) <= MAX_TITLE_CHARS else sheet.title
        joined = _join(out[-1], sheet, title) if out else None
        if joined:
            out[-1] = joined
        else:
            out.append(sheet)
    return tuple(out)


def asks_several_sheets(messages: Sequence[dict[str, str]]) -> bool:
    """«Una hoja de sumas y otra de restas»: si las pidió por separado, no se unen.

    Mira los mismos mensajes que `wants_worksheet`, para que una corrección las respete.
    """
    said = [m["content"] for m in messages if m["role"] == "user"][-3:]
    return any(
        _SEVERAL_RE.search(_fold(text)) or len(_SHEET_RE.findall(_fold(text))) > 1
        for text in said
    )


_LAYOUT = {
    "worksheet_exceeds_one_page": "No cabe en una página: pon menos ejercicios o filas.",
    "worksheet_text_too_long": "Un texto es demasiado largo para su renglón: acórtalo.",
    "worksheet_answers_exceed_one_page": "Las respuestas no caben en una página.",
}


def merge_pdfs(pages: Sequence[bytes]) -> bytes:
    writer = PdfWriter()
    for page in pages:
        writer.append(BytesIO(page))
    out = BytesIO()
    writer.write(out)
    return out.getvalue()


# --- Texto de origen


def sheets_source(sheets: Sequence[ProductSheet]) -> str:
    """Los datos de las hojas, para que la IA las pueda corregir."""
    data = [
        {"titulo": s.title, **s.worksheet.model_dump(mode="json", exclude_none=True)}
        for s in sheets
    ]
    return SOURCE_MARK + json.dumps(data, ensure_ascii=False, separators=(",", ":"))


def sheets_outline(source: str) -> str:
    """Lo que ve la docente en Documentos en lugar de los datos."""
    try:
        sheets = json.loads(source.removeprefix(SOURCE_MARK))
        lines = []
        for sheet in sheets:
            count = len(sheet["ejercicios"])
            lines.append(
                f"{sheet['titulo']}: {count} {'ejercicio' if count == 1 else 'ejercicios'}."
            )
    except (ValueError, KeyError, TypeError):
        return ""
    return "Hojas de trabajo con dibujos. Ábrelas como PDF.\n" + "\n".join(lines)
