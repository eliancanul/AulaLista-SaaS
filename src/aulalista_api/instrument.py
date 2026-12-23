"""Datos de una rúbrica o lista de cotejo (spec 0027). Ningún nombre de estudiante."""

from __future__ import annotations

from typing import Annotated, Any, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

LEVELS = ("nivel_4", "nivel_3", "nivel_2", "nivel_1")


def _text(limit: int) -> Any:
    return Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=limit),
    ]


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Niveles(_Model):
    nivel_4: _text(130)
    nivel_3: _text(130)
    nivel_2: _text(130)
    nivel_1: _text(130)


class Criterio(_Model):
    corto: _text(16)
    criterio: _text(80)
    niveles: Niveles


class Rubrica(_Model):
    tipo: Literal["rubrica"]
    titulo: _text(80)
    criterios: list[Criterio] = Field(min_length=3, max_length=5)
    si_en_camino: _text(220)
    reto: _text(220)


class Indicador(_Model):
    corto: _text(16)
    indicador: _text(120)


class Cotejo(_Model):
    tipo: Literal["cotejo"]
    titulo: _text(80)
    indicadores: list[Indicador] = Field(min_length=4, max_length=8)
    si_en_camino: _text(220)


Instrument = Rubrica | Cotejo


def kind_label(instrument: Instrument) -> str:
    return "Rúbrica" if instrument.tipo == "rubrica" else "Lista de cotejo"
