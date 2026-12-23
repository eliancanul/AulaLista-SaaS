"""Datos de una hoja de trabajo con dibujos (spec 0026): validación y respuestas.

La IA (en un corte posterior) elige tipos, palabras y cantidades; aquí sólo se
validan y se calculan las respuestas. Un dato que no cuadra se rechaza con un
código estable (`type` del error de Pydantic); nunca se corrige.
"""

from __future__ import annotations

import hashlib
import unicodedata
from itertools import permutations
from typing import Annotated, Literal, Union

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    model_validator,
)
from pydantic_core import PydanticCustomError

from .worksheet_icons import ICONS, Icon

VOTES_RULE = "Cada dibujo es un voto."
JUGS_RULE = "Cada rayita de la jarra vale ¼ de litro."


def _fail(code: str, message: str, **context: object) -> PydanticCustomError:
    return PydanticCustomError(code, message, context)


def nfc(value: object) -> object:
    """Compone las tildes: en NFD la letra y su acento se dibujan por separado."""
    return unicodedata.normalize("NFC", value) if isinstance(value, str) else value


def _printable(value: str) -> str:
    if not value.strip() or not value.isprintable():
        raise _fail(
            "worksheet_invalid_text",
            "El texto está vacío o trae saltos o caracteres de control.",
        )
    return value


def _drawing(value: str) -> str:
    if value not in ICONS:
        raise _fail(
            "worksheet_unknown_drawing",
            "No existe el dibujo «{dibujo}» en el catálogo.",
            dibujo=value,
        )
    return value


Drawing = Annotated[str, AfterValidator(_drawing)]


def _text(max_length: int):
    return Annotated[
        str,
        Field(max_length=max_length),
        BeforeValidator(nfc),
        AfterValidator(_printable),
    ]


Count = Annotated[int, Field(ge=1, le=10)]
Denominator = Literal[2, 4, 8]


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


def _unique(values: list, what: str) -> None:
    if len(set(values)) != len(values):
        raise _fail("worksheet_repeated", "Hay {what} repetidos.", what=what)


def _noun(icon: Icon, amount: int) -> str:
    return icon.nombre if amount == 1 else icon.plural


def shuffled(items: list[str], seed: str) -> list[str]:
    """Orden revuelto y determinista: ningún elemento queda en su lugar original."""
    valid = [
        order
        for order in permutations(range(len(items)))
        if all(items[source] != items[place] for place, source in enumerate(order))
    ]
    if not valid:
        raise _fail(
            "worksheet_cannot_shuffle",
            "No se puede revolver sin dejar respuestas alineadas; varía los datos.",
        )
    digest = hashlib.sha256(seed.encode()).digest()
    chosen = valid[int.from_bytes(digest[:8], "big") % len(valid)]
    return [items[index] for index in chosen]


class CountRow(_Model):
    dibujo: Drawing
    cantidad: Count


class Contar(_Model):
    tipo: Literal["contar"]
    filas: list[CountRow] = Field(min_length=2, max_length=5)

    def answers(self) -> list[list[str]]:
        return [
            [f"{_noun(ICONS[r.dibujo], r.cantidad)}: {r.cantidad}" for r in self.filas]
        ]


class Comparar(_Model):
    tipo: Literal["comparar"]
    grupos: list[CountRow] = Field(min_length=2, max_length=2)

    @model_validator(mode="after")
    def check(self):
        first, second = self.grupos
        if first.cantidad == second.cantidad:
            raise _fail(
                "worksheet_equal_amounts", "Las dos cantidades deben ser distintas."
            )
        _unique([first.dibujo, second.dibujo], "dibujos")
        return self

    def answers(self) -> list[list[str]]:
        more, less = sorted(self.grupos, key=lambda g: -g.cantidad)
        return [
            [
                f"Hay más {ICONS[more.dibujo].plural} "
                f"({more.cantidad} contra {less.cantidad})."
            ]
        ]


class CompletarA(_Model):
    tipo: Literal["completar_a"]
    dibujo: Drawing
    hay: Count
    meta: Count

    @model_validator(mode="after")
    def check(self):
        if self.hay >= self.meta:
            raise _fail(
                "worksheet_nothing_missing", "La meta debe ser mayor que lo que hay."
            )
        return self

    def answers(self) -> list[list[str]]:
        missing = self.meta - self.hay
        icon = ICONS[self.dibujo]
        verb = "Falta" if missing == 1 else "Faltan"
        return [[f"{verb} {missing} {_noun(icon, missing)}."]]


class Word(_Model):
    dibujo: Drawing
    silabas: list[_text(6)] = Field(min_length=2, max_length=4)
    falta: int = Field(ge=0, le=3)

    @model_validator(mode="after")
    def check(self):
        icon = ICONS[self.dibujo]
        if tuple(s.casefold() for s in self.silabas) != icon.silabas:
            raise _fail(
                "worksheet_syllables_mismatch",
                "La palabra «{palabra}» se divide «{division}».",
                palabra=icon.nombre,
                division="-".join(icon.silabas),
            )
        if self.falta >= len(self.silabas):
            raise _fail(
                "worksheet_missing_syllable_out_of_range",
                "La sílaba que falta no existe en la palabra.",
            )
        return self

    @property
    def missing(self) -> str:
        return self.silabas[self.falta].upper()


class Silabas(_Model):
    tipo: Literal["silabas"]
    palabras: list[Word] = Field(min_length=3, max_length=6)

    @model_validator(mode="after")
    def check(self):
        _unique([w.dibujo for w in self.palabras], "palabras")
        self.bank()
        return self

    def bank(self) -> list[str]:
        return shuffled([w.missing for w in self.palabras], self.model_dump_json())

    def answers(self) -> list[list[str]]:
        return [
            [
                f"{ICONS[w.dibujo].nombre.upper()} (falta {w.missing})"
                for w in self.palabras
            ]
        ]


class Pair(_Model):
    dibujo: Drawing
    palabra: _text(30)


class Relacionar(_Model):
    tipo: Literal["relacionar"]
    pares: list[Pair] = Field(min_length=3, max_length=5)

    @model_validator(mode="after")
    def check(self):
        _unique([p.dibujo for p in self.pares], "dibujos")
        _unique([p.palabra.strip().casefold() for p in self.pares], "palabras")
        return self

    def words(self) -> list[str]:
        """La columna derecha, revuelta."""
        return shuffled([p.palabra for p in self.pares], self.model_dump_json())

    def answers(self) -> list[list[str]]:
        return [[f"{ICONS[p.dibujo].nombre} → {p.palabra}" for p in self.pares]]


class Escribir(_Model):
    tipo: Literal["escribir"]
    consigna: _text(160)
    dibujos: list[Drawing] = Field(default_factory=list, max_length=3)
    recuadro: bool = False
    renglones: int = Field(ge=1, le=4)

    def answers(self) -> list[list[str]]:
        return [["Respuesta libre."]]


class Option(_Model):
    dibujo: Drawing
    votos: int = Field(ge=1, le=8)


class Votos(_Model):
    tipo: Literal["votos"]
    opciones: list[Option] = Field(min_length=3, max_length=4)

    @model_validator(mode="after")
    def check(self):
        _unique([o.dibujo for o in self.opciones], "dibujos")
        top = max(o.votos for o in self.opciones)
        if sum(o.votos == top for o in self.opciones) != 1:
            raise _fail("worksheet_tied_vote", "Debe haber una sola opción ganadora.")
        return self

    @property
    def winner(self) -> Option:
        return max(self.opciones, key=lambda o: o.votos)

    @property
    def loser(self) -> Option:
        return min(self.opciones, key=lambda o: o.votos)

    def questions(self) -> list[str]:
        def the(option: Option) -> str:
            icon = ICONS[option.dibujo]
            return f"{'la' if icon.genero == 'f' else 'el'} {icon.nombre}"

        return [
            "¿Cuál ganó?",
            f"¿Cuántos votos más tuvo {the(self.winner)} que {the(self.loser)}?",
            "¿Cuántos votos hay en total?",
        ]

    def answers(self) -> list[list[str]]:
        counts = [f"{ICONS[o.dibujo].nombre}: {o.votos}" for o in self.opciones]
        results = [
            ICONS[self.winner.dibujo].nombre,
            self.winner.votos - self.loser.votos,
            sum(o.votos for o in self.opciones),
        ]
        graph = [
            f"{line} {'cuadrito' if o.votos == 1 else 'cuadritos'}"
            for line, o in zip(counts, self.opciones)
        ]
        return [counts, graph, [f"{q} {a}" for q, a in zip(self.questions(), results)]]


class Shaded(_Model):
    partes: Denominator
    rayadas: int = Field(ge=1, le=8)

    @model_validator(mode="after")
    def check(self):
        if self.rayadas > self.partes:
            raise _fail(
                "worksheet_fraction_over_whole",
                "La fracción es mayor que el entero.",
            )
        return self


class Fraction(_Model):
    numerador: int = Field(ge=1, le=8)
    denominador: Denominator

    @model_validator(mode="after")
    def check(self):
        if self.numerador > self.denominador:
            raise _fail(
                "worksheet_fraction_over_whole",
                "La fracción es mayor que el entero.",
            )
        return self

    @property
    def eighths(self) -> int:
        return self.numerador * (8 // self.denominador)

    def __str__(self) -> str:
        return f"{self.numerador}/{self.denominador}"


class LeerFraccion(_Model):
    tipo: Literal["leer_fraccion"]
    figuras: list[Shaded] = Field(min_length=1, max_length=3)

    def answers(self) -> list[list[str]]:
        return [[f"{f.rayadas}/{f.partes}" for f in self.figuras]]


class ColorearFraccion(_Model):
    tipo: Literal["colorear_fraccion"]
    fracciones: list[Fraction] = Field(min_length=1, max_length=4)

    def answers(self) -> list[list[str]]:
        return [
            [
                f"{f}: se {'colorea' if f.numerador == 1 else 'colorean'} "
                f"{f.numerador} de {f.denominador} partes."
                for f in self.fracciones
            ]
        ]


class RectaFraccion(_Model):
    tipo: Literal["recta_fraccion"]
    fracciones: list[Fraction] = Field(min_length=2, max_length=4)

    @model_validator(mode="after")
    def check(self):
        if any(f.numerador == f.denominador for f in self.fracciones):
            raise _fail(
                "worksheet_fraction_not_between",
                "Las fracciones de la recta van entre 0 y 1.",
            )
        _unique([f.eighths for f in self.fracciones], "puntos de la recta")
        return self

    def answers(self) -> list[list[str]]:
        return [
            [f"{f}: rayita {f.eighths} de 8, contando desde 0" for f in self.fracciones]
        ]


def liters(quarters: int) -> str:
    whole, rest = divmod(quarters, 4)
    fraction = ("", "¼", "½", "¾")[rest]
    number = f"{whole or ''}{fraction}"
    if quarters > 4:
        return f"{number} litros"
    # «¼ de litro» y «¾ de litro», pero «½ litro» (medio litro) y «1 litro».
    return f"{number} {'de litro' if quarters % 2 else 'litro'}"


class Jarras(_Model):
    tipo: Literal["jarras"]
    cuartos: list[Annotated[int, Field(ge=1, le=8)]] = Field(min_length=2, max_length=3)

    def answers(self) -> list[list[str]]:
        return [[liters(q) for q in self.cuartos]]


class Problema(_Model):
    tipo: Literal["problema"]
    texto: _text(300)
    respuesta: _text(40)
    unidad: _text(40)

    def answers(self) -> list[list[str]]:
        return [[f"{self.respuesta} {self.unidad}"]]


Exercise = Annotated[
    Union[
        Contar,
        Comparar,
        CompletarA,
        Silabas,
        Relacionar,
        Escribir,
        Votos,
        LeerFraccion,
        ColorearFraccion,
        RectaFraccion,
        Jarras,
        Problema,
    ],
    Field(discriminator="tipo"),
]


class Worksheet(_Model):
    regla: _text(120) | None = None
    ejercicios: list[Exercise] = Field(min_length=1, max_length=4)

    @model_validator(mode="after")
    def check(self):
        if len(self._rules()) > 1:
            raise _fail(
                "worksheet_several_rules",
                "La hoja admite una sola regla de lectura.",
            )
        return self

    def _rules(self) -> list[str]:
        rules = [self.regla] if self.regla else []
        if any(isinstance(e, Votos) for e in self.ejercicios):
            rules.append(VOTES_RULE)
        if any(isinstance(e, Jarras) for e in self.ejercicios):
            rules.append(JUGS_RULE)
        return list(dict.fromkeys(rules))

    @property
    def rule(self) -> str | None:
        rules = self._rules()
        return rules[0] if rules else None

    def answers(self) -> list[list[str]]:
        """Una lista de respuestas por cada consigna numerada de la hoja."""
        return [part for exercise in self.ejercicios for part in exercise.answers()]
