"""Catálogo de dibujos de las hojas de trabajo (spec 0026).

Trazos propios en una caja de 100×100 (origen arriba a la izquierda), sólo con
los comandos SVG M L H V C S Q Z. Agregar un dibujo es agregar una entrada.
"""

from __future__ import annotations

from dataclasses import dataclass


@dataclass(frozen=True)
class Icon:
    nombre: str
    genero: str  # "f" o "m"
    plural: str
    trazo: str


def _circle(cx: float, cy: float, r: float) -> str:
    k = r * 0.5523
    return (
        f"M{cx + r} {cy}C{cx + r} {cy + k} {cx + k} {cy + r} {cx} {cy + r}"
        f"C{cx - k} {cy + r} {cx - r} {cy + k} {cx - r} {cy}"
        f"C{cx - r} {cy - k} {cx - k} {cy - r} {cx} {cy - r}"
        f"C{cx + k} {cy - r} {cx + r} {cy - k} {cx + r} {cy}Z"
    )


# Marco redondeado de los letreros.
_SIGN = "M17 5H83Q95 5 95 17V83Q95 95 83 95H17Q5 95 5 83V17Q5 5 17 5Z"  # fmt: skip

ICONS: dict[str, Icon] = {
    "manzana": Icon(
        "manzana",
        "f",
        "manzanas",
        "M50 34c-10-8-30-6-32 16-1 20 14 36 24 36 4 0 5-2 8-2s4 2 8 2c10 0 25-16 "
        "24-36-2-22-22-24-32-16ZM50 34c0-8 1-13 4-20M55 23c6-9 16-10 23-7-4 9-14 12-23 7",
    ),
    "naranja": Icon(
        "naranja",
        "f",
        "naranjas",
        _circle(50, 56, 31) + "M50 25c0-5 1-8 3-12M53 20c7-7 15-7 21-4-4 8-13 9-21 4"
        "M38 47h.1M36 62h.1M50 72h.1M63 63h.1",
    ),
    "platano": Icon(
        "plátano",
        "m",
        "plátanos",
        "M22 20c-1 35 20 55 56 53 5 0 7 7 2 10C43 97 7 66 13 21c1-6 9-6 9-1Z"
        "M18 38c3 24 20 41 45 45",
    ),
    "pera": Icon(
        "pera",
        "f",
        "peras",
        "M50 26c-10 0-12 10-14 19-2 8-14 14-14 27 0 12 12 17 28 17s28-5 28-17c0-13-12-19"
        "-14-27-2-9-4-19-14-19ZM50 26c0-6 1-10 4-15M54 20c6-7 13-7 18-5-4 7-11 8-18 5",
    ),
    "casa": Icon(
        "casa",
        "f",
        "casas",
        "M12 50 50 18l38 32M22 42v43h56V42M43 85V62h15v23M29 54h9v10h-9ZM66 31V20h8v18",
    ),
    "luna": Icon(
        "luna",
        "f",
        "lunas",
        "M60 13C39 13 22 30 22 51C22 72 39 89 60 89C72 89 81 77 87 68"
        "C82 70 79 71 74 71C56 71 41 56 41 38C41 27 49 18 60 13ZM76 24v10M71 29h10"
        "M88 44v6M85 47h6",
    ),
    "gato": Icon(
        "gato",
        "m",
        "gatos",
        "M24 46 21 17l19 13h20l19-13-3 29c4 23-9 39-26 39S20 69 24 46ZM38 50v5M62 50v5"
        "M46 63h8l-4 5ZM50 68c-1 6-7 7-10 3M50 68c1 6 7 7 10 3M8 58l16 3M8 70l16-3"
        "M92 58l-16 3M92 70l-16-3",
    ),
    "mesa": Icon(
        "mesa",
        "f",
        "mesas",
        "M10 38h80v9H10ZM20 47v40M80 47v40M40 38V26h16v12M56 28c9-1 9 8 0 8",
    ),
    "barco": Icon(
        "barco",
        "m",
        "barcos",
        "M10 62h80L77 83H24ZM50 62V13l29 40H50M43 24v29H21ZM6 92q8-6 16 0q8 6 16 0"
        "q8-6 16 0q8 6 16 0q8-6 16 0q5 3 10-2",
    ),
    "libro": Icon(
        "libro",
        "m",
        "libros",
        "M50 24q-18-12-40-6v58q22-6 40 6q18-12 40-6V18q-22-6-40 6ZM50 24v58"
        "M19 34l20 3M19 48l20 3M61 37l20-3M61 51l20-3",
    ),
    "sol": Icon(
        "sol",
        "m",
        "soles",
        _circle(50, 50, 20) + "M50 8v12M50 80v12M8 50h12M80 50h12M20 20l9 9"
        "M71 71l9 9M80 20l-9 9M29 71l-9 9",
    ),
    "flor": Icon(
        "flor",
        "f",
        "flores",
        _circle(50, 30, 9)
        + "M44 23C38 6 62 6 56 23M58 27C74 19 82 41 59 35M56 38C68 52 46 63 45 39"
        "M42 35C19 46 22 18 42 26M50 46v46M50 72q-18 2-22-12q18-2 22 12M50 82q16 0 20-12"
        "q-16-2-20 12",
    ),
    "arbol": Icon(
        "árbol",
        "m",
        "árboles",
        "M36 66C16 70 8 46 25 38C18 18 41 6 52 18C66 4 89 18 77 37C95 46 85 70 64 66"
        "C57 72 43 72 36 66ZM44 69v23M56 69v23M28 92h44",
    ),
    "pelota": Icon(
        "pelota",
        "f",
        "pelotas",
        _circle(50, 50, 36)
        + "M22 27C45 38 55 62 50 86M78 27C62 34 52 46 49 56M50 14C56 24 56 34 52 44",
    ),
    "pez": Icon(
        "pez",
        "m",
        "peces",
        "M10 50C28 20 60 22 72 50C60 78 28 80 10 50ZM72 50l20-18v36ZM28 44h.1"
        "M42 36q10 14 0 28",
    ),
    "vaso": Icon("vaso", "m", "vasos", "M24 14h52l-8 74H32ZM28 34h44"),
    "lavabo": Icon(
        "lavabo",
        "m",
        "lavabos",
        _SIGN + "M24 30h30q12 0 12 12v6M24 22v16M42 30V20M34 20h16M66 56v6M66 70v5"
        "M38 72q12-10 24 6q10 8 20 0",
    ),
    "basura": Icon(
        "basura",
        "f",
        "basuras",
        _SIGN + "M32 40h36l-4 42H36ZM27 40h46M42 40v-8h16v8M44 50v22M56 50v22"
        "M50 14v10M45 20l5 5l5-5",
    ),
    "salida": Icon(
        "salida",
        "f",
        "salidas",
        _SIGN + "M22 22h30v58H22ZM45 50v5M60 50h24M75 40l10 10l-10 10",
    ),
}
