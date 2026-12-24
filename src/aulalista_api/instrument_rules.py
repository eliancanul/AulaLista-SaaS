"""Rúbricas y listas de cotejo que llena Luna (spec 0027).

Cuándo se ofrecen, qué se le dice a la IA, el esquema estricto y la validación. El dibujo,
con la lista del grupo, está en `pdf_instrument`. Aquí no entra ningún nombre de estudiante.
"""

from __future__ import annotations

import json
import re
import unicodedata
from collections.abc import Sequence
from functools import lru_cache
from typing import Annotated, Any

from pydantic import Field, TypeAdapter, ValidationError

from aulalista_api.instrument import LEVELS, Cotejo, Instrument, Rubrica
from aulalista_api.pdf_instrument import InstrumentLayoutError, check_layout
from aulalista_api.planning_rules import primary_grade, wants_planning
from aulalista_api.worksheet_rules import _fold, _strict

# Marca del texto de origen de un PDF de instrumento; sólo cuenta en documentos de Luna.
SOURCE_MARK = "[instrumento-v1]\n"
HISTORY_MARK = "[Instrumento entregado]"

# --- Cuándo se ofrece

_NOUN = (
    r"\b(rubricas?|(listas?|hojas?) de cotejos?"
    r"|instrumentos? (de|para) (evalua\w*|calificar|observacion|observar))\b"
)
_MAKE = (
    r"\b(haz|hazme|dame|arma|armame|prepara|preparame|crea|creame|genera|generame"
    r"|disena|necesito|quiero|quisiera|ocupo|agrega|agregale|ponle|hacerme)\b"
)
_WANTS_RE = re.compile(
    rf"{_NOUN}|{_MAKE} (un |el |otro )?instrumentos?\b"
    r"(?! (musical|de (viento|cuerda|percusion|medicion|laboratorio)))"
)
# Preguntar por una rúbrica no la pide; calificar o «todo en sí» llenan una que ya existe.
_QUESTION_RE = re.compile(
    r"^\W*(que|como|para que|cuale?s?|por que|cuando|donde|en que|explica\w*|dime (que|como))\b"
)
_GRADING_RE = re.compile(
    r"^\W*(califica|calificar|calificame|abre|abrir|evaluemos)\b|\btodo en si\b"
)


def _asks(text: str) -> bool:
    said = _fold(text)
    if not _WANTS_RE.search(said) or _GRADING_RE.search(said):
        return False
    return not _QUESTION_RE.search(said) or bool(re.search(_MAKE, said))


def wants_instrument(messages: Sequence[dict[str, str]]) -> bool:
    """Lo pide ahora o hace poco, o está corrigiendo uno que se entregó."""
    asked = [m["content"] for m in messages if m["role"] == "user"][-3:]
    given = [m["content"] for m in messages if m["role"] == "assistant"][-2:]
    return any(_asks(text) for text in asked) or any(
        HISTORY_MARK in text for text in given
    )


def offers_instrument(
    grade_label: str, school: str, messages: Sequence[dict[str, str]]
) -> bool:
    """A petición, en cualquier grado; sin pedirlo, sólo al planear en primaria."""
    return wants_instrument(messages) or (
        wants_planning(messages) and primary_grade(grade_label, school) is not None
    )


_ADAPTER: TypeAdapter[Instrument] = TypeAdapter(
    Annotated[Instrument, Field(discriminator="tipo")]
)


# --- Esquema estricto


@lru_cache(maxsize=1)
def _schema_text() -> str:
    defs: dict[str, Any] = {}
    options = []
    for model in (Rubrica, Cotejo):
        raw = model.model_json_schema()
        defs.update({k: _strict(v) for k, v in raw.pop("$defs").items()})
        options.append(_strict(raw))
    text = json.dumps(
        {"instrumento": {"anyOf": [*options, {"type": "null"}]}, "$defs": defs}
    )
    # Los largos los exige la validación: en el esquema cortan el texto a media frase.
    return re.sub(r'"(?:min|max)Length": \d+, ', "", text)


def instrument_schema() -> tuple[dict[str, Any], dict[str, Any]]:
    """El campo «instrumento» y sus `$defs`, que van en la raíz del esquema."""
    schema = json.loads(_schema_text())
    return schema["instrumento"], schema["$defs"]


def instrument_instructions(grade: int | None) -> str:
    """Reglas que se suman a las de Luna cuando se ofrece un instrumento."""
    early = (
        f"\nEn {grade}.º prefiere la lista de cotejo."
        if grade is not None and grade < 3
        else ""
    )
    return f"""INSTRUMENTO PARA EVALUAR
La rúbrica o la lista de cotejo va en «documento.instrumento», no en «contenido» ni en «mensaje»; el sistema arma el PDF con un renglón por estudiante, así que nunca pongas nombres. Llénalo si el docente pide rúbrica, lista de cotejo o instrumento, o si planeas (uno, el que convenga al producto). Si sólo pregunta o pide otra cosa, va null.
Si sólo pidió el instrumento (aunque sea «para el proyecto»), no es una planeación: «contenido» y «pda» van vacíos. Al planear, la Evaluación formativa lo cita por su título, sin copiar sus criterios. Si corrige uno, devuélvelo completo a partir de [Instrumento entregado].
- rubrica: 3 o 4 criterios de hasta 8 palabras, con «corto»: una sola palabra de hasta 12 letras, distinta en cada uno, sin pegar dos («Suma», no «SumaResta»). Cada nivel, en 8 a 15 palabras, dice qué hace el estudiante en este trabajo, con sus cantidades, materiales o palabras. nivel_4: lo logra solo y además explica o comprueba (es el mejor). nivel_3: lo logra. nivel_2: lo hace en parte; di qué le falta. nivel_1: apenas empieza; di qué sí hace y qué ayuda necesita. Entre niveles cambia lo que se ve, no el adjetivo: evita «con claridad», «adecuadamente», «con precisión» y «necesita acompañamiento». Ejemplo, «Resuelve cuántas jarras faltan»: nivel_4 «Llega a 4 jarras y explica por qué 3 no alcanzan»; nivel_3 «Llega a 4 jarras y muestra su cuenta o dibujo»; nivel_2 «Reparte vasos en jarras, con un error al contar»; nivel_1 «Llena una jarra, pero necesita que le digan qué operación hacer».
- cotejo: 4 a 8 indicadores de sí o no; cada uno, de hasta 15 palabras, empieza con un verbo en presente («Cuenta…», «Escribe…») y se puede ver. «corto» como en la rúbrica.
«si_en_camino»: una actividad concreta para repasar si varios quedaron en camino. «reto»: un problema concreto para quien ya lo logra. Hasta 30 palabras cada uno.{early}"""


# --- Validación


class InstrumentError(Exception):
    """Motivo, en palabras, por el que el instrumento no se puede entregar."""


# Palabras que califican sin describir: un nivel hecho sólo de ellas no dice qué se ve.
_RATING_WORDS = frozenset(
    "excelente bueno buena bien regular suficiente insuficiente deficiente malo mala mal "
    "muy si no lo la el logra logrado solo en proceso camino necesita requiere apoyo nivel "
    "satisfactorio satisfactoria sobresaliente basico basica destacado destacada "
    "aceptable optimo optima alto alta medio media bajo baja esperado y o".split()
)


def _words(text: str) -> list[str]:
    return re.findall(r"\w+", _fold(text))


def _clean(value: Any) -> Any:
    """NFC y espacios simples en cada texto; lo que no se puede imprimir se rechaza."""
    if isinstance(value, str):
        text = " ".join(unicodedata.normalize("NFC", value).split())
        if text and not text.isprintable():
            raise InstrumentError("Hay caracteres que no se pueden imprimir.")
        return text
    if isinstance(value, list):
        return [_clean(item) for item in value]
    if isinstance(value, dict):
        return {key: _clean(item) for key, item in value.items()}
    return value


def _check_levels(rubric: Rubrica) -> None:
    for criterion in rubric.criterios:
        seen = set()
        for name in LEVELS:
            words = _words(getattr(criterion.niveles, name))
            if all(w in _RATING_WORDS or w.isdigit() for w in words):
                raise InstrumentError(
                    f"«{criterion.corto}», nivel «{name}»: describe lo que se ve, no sólo "
                    "una calificación."
                )
            # «Con muy buena letra» y «con buena letra» son el mismo nivel.
            seen.add(tuple(w for w in words if w != "muy"))
        if len(seen) < len(LEVELS):
            raise InstrumentError(
                f"«{criterion.corto}»: cada nivel debe describir algo distinto."
            )


def build_instrument(raw: Any) -> Instrument:
    """Valida lo que escribió la IA; si algo no cuadra, `InstrumentError`."""
    try:
        instrument = _ADAPTER.validate_python(_clean(raw))
    except ValidationError as error:
        raise InstrumentError(
            "; ".join(
                f"{'.'.join(str(part) for part in e['loc'])}: {e['msg']}"
                for e in error.errors()[:3]
            )
        ) from None
    rubric = instrument if isinstance(instrument, Rubrica) else None
    columns = rubric.criterios if rubric else instrument.indicadores
    shorts = [column.corto for column in columns]
    if any(" " in short for short in shorts):
        raise InstrumentError("Cada «corto» es una sola palabra.")
    if rubric and "total" in map(_fold, shorts):
        raise InstrumentError("«Total» ya es una columna de la rúbrica.")
    if len({_fold(short) for short in shorts}) < len(shorts):
        raise InstrumentError("Cada «corto» debe ser distinto.")
    if rubric:
        _check_levels(rubric)
    try:
        check_layout(instrument)
    except InstrumentLayoutError:
        raise InstrumentError(
            "No cabe en la primera página: acorta los textos."
        ) from None
    return instrument


# --- Texto de origen


def instrument_source(instrument: Instrument) -> str:
    """Los criterios, para que la IA los pueda corregir. Sin nombres: no los tiene."""
    return SOURCE_MARK + json.dumps(
        instrument.model_dump(mode="json"), ensure_ascii=False, separators=(",", ":")
    )


def instrument_outline(source: str) -> str:
    """Lo que ve la docente en Documentos en lugar de los datos."""
    try:
        data = json.loads(source.removeprefix(SOURCE_MARK))
        rubric = data["tipo"] == "rubrica"
        lines = [
            f"{'Rúbrica' if rubric else 'Lista de cotejo'}: {data['titulo']}",
            "Ábrela como PDF.",
        ]
        for item in data["criterios" if rubric else "indicadores"]:
            lines.append(f"- {item['criterio' if rubric else 'indicador']}")
    except (ValueError, KeyError, TypeError):
        return ""
    return "\n".join(lines)
