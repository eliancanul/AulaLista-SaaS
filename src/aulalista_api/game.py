"""Datos de un memorama, una lotería o una sopa de letras (spec 0029)."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Discriminator,
    Field,
    StringConstraints,
    Tag,
)

from aulalista_api.worksheet_icons import ICONS


def _text(limit: int) -> Any:
    return Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=limit),
    ]


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


def _drawing(value: str) -> str:
    if value not in ICONS:
        raise ValueError(f"no existe el dibujo «{value}» en el catálogo")
    return value


class CaraDibujo(_Model):
    dibujo: Annotated[str, AfterValidator(_drawing)]


class TextoTarjeta(_Model):
    texto: _text(24)


class TextoCasilla(_Model):
    texto: _text(24)


class TextoPista(_Model):
    texto: _text(110)


def _face_kind(value: Any) -> str:
    keys = value if isinstance(value, dict) else getattr(value, "__dict__", {})
    return "dibujo" if "dibujo" in keys else "texto"


def _face(text_model: type) -> Any:
    """Una cara es {dibujo} o {texto}; así el error habla sólo de la que se escribió."""
    return Annotated[
        Annotated[CaraDibujo, Tag("dibujo")] | Annotated[text_model, Tag("texto")],
        Discriminator(_face_kind),
    ]


class Pareja(_Model):
    a: _face(TextoTarjeta)
    b: _face(TextoTarjeta)


# Topes holgados: lo que de verdad decide es si cabe legible en la hoja.
class Memorama(_Model):
    tipo: Literal["memorama"]
    titulo: _text(60)
    instruccion: _text(140)
    pares: list[Pareja] = Field(min_length=6, max_length=10)


class CartaLoteria(_Model):
    cantar: _text(90)
    casilla: _face(TextoCasilla)


class Loteria(_Model):
    tipo: Literal["loteria"]
    titulo: _text(60)
    instruccion: _text(140)
    cartas: list[CartaLoteria] = Field(min_length=12, max_length=16)
    uno_por_estudiante: bool


class PistaSopa(_Model):
    pista: _face(TextoPista)
    # El largo por grado lo revisa `game_rules`, que dice cuál palabra no cabe.
    respuesta: _text(40)


class Sopa(_Model):
    tipo: Literal["sopa"]
    titulo: _text(60)
    pistas: list[PistaSopa] = Field(min_length=6, max_length=8)


Game = Memorama | Loteria | Sopa

LABELS = {"memorama": "Memorama", "loteria": "Lotería", "sopa": "Sopa de letras"}
