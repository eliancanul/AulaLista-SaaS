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
    silabas: tuple[str, ...]  # división ortográfica, en minúsculas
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
        ("man", "za", "na"),
        "M50 34c-10-8-30-6-32 16-1 20 14 36 24 36 4 0 5-2 8-2s4 2 8 2c10 0 25-16 "
        "24-36-2-22-22-24-32-16ZM50 34c0-8 1-13 4-20M55 23c6-9 16-10 23-7-4 9-14 12-23 7",
    ),
    "naranja": Icon(
        "naranja",
        "f",
        "naranjas",
        ("na", "ran", "ja"),
        _circle(50, 56, 31) + "M50 25c0-5 1-8 3-12M53 20c7-7 15-7 21-4-4 8-13 9-21 4"
        "M38 47h.1M36 62h.1M50 72h.1M63 63h.1",
    ),
    "platano": Icon(
        "plátano",
        "m",
        "plátanos",
        ("plá", "ta", "no"),
        "M22 20c-1 35 20 55 56 53 5 0 7 7 2 10C43 97 7 66 13 21c1-6 9-6 9-1Z"
        "M18 38c3 24 20 41 45 45",
    ),
    "pera": Icon(
        "pera",
        "f",
        "peras",
        ("pe", "ra"),
        "M50 26c-10 0-12 10-14 19-2 8-14 14-14 27 0 12 12 17 28 17s28-5 28-17c0-13-12-19"
        "-14-27-2-9-4-19-14-19ZM50 26c0-6 1-10 4-15M54 20c6-7 13-7 18-5-4 7-11 8-18 5",
    ),
    "casa": Icon(
        "casa",
        "f",
        "casas",
        ("ca", "sa"),
        "M12 50 50 18l38 32M22 42v43h56V42M43 85V62h15v23M29 54h9v10h-9ZM66 31V20h8v18",
    ),
    "luna": Icon(
        "luna",
        "f",
        "lunas",
        ("lu", "na"),
        "M60 13C39 13 22 30 22 51C22 72 39 89 60 89C72 89 81 77 87 68"
        "C82 70 79 71 74 71C56 71 41 56 41 38C41 27 49 18 60 13ZM76 24v10M71 29h10"
        "M88 44v6M85 47h6",
    ),
    "gato": Icon(
        "gato",
        "m",
        "gatos",
        ("ga", "to"),
        "M24 46 21 17l19 13h20l19-13-3 29c4 23-9 39-26 39S20 69 24 46ZM38 50v5M62 50v5"
        "M46 63h8l-4 5ZM50 68c-1 6-7 7-10 3M50 68c1 6 7 7 10 3M8 58l16 3M8 70l16-3"
        "M92 58l-16 3M92 70l-16-3",
    ),
    "mesa": Icon(
        "mesa",
        "f",
        "mesas",
        ("me", "sa"),
        "M10 38h80v9H10ZM20 47v40M80 47v40M40 38V26h16v12M56 28c9-1 9 8 0 8",
    ),
    "barco": Icon(
        "barco",
        "m",
        "barcos",
        ("bar", "co"),
        "M10 62h80L77 83H24ZM50 62V13l29 40H50M43 24v29H21ZM6 92q8-6 16 0q8 6 16 0"
        "q8-6 16 0q8 6 16 0q8-6 16 0q5 3 10-2",
    ),
    "libro": Icon(
        "libro",
        "m",
        "libros",
        ("li", "bro"),
        "M50 24q-18-12-40-6v58q22-6 40 6q18-12 40-6V18q-22-6-40 6ZM50 24v58"
        "M19 34l20 3M19 48l20 3M61 37l20-3M61 51l20-3",
    ),
    "sol": Icon(
        "sol",
        "m",
        "soles",
        ("sol",),
        _circle(50, 50, 20) + "M50 8v12M50 80v12M8 50h12M80 50h12M20 20l9 9"
        "M71 71l9 9M80 20l-9 9M29 71l-9 9",
    ),
    "flor": Icon(
        "flor",
        "f",
        "flores",
        ("flor",),
        _circle(50, 30, 9)
        + "M44 23C38 6 62 6 56 23M58 27C74 19 82 41 59 35M56 38C68 52 46 63 45 39"
        "M42 35C19 46 22 18 42 26M50 46v46M50 72q-18 2-22-12q18-2 22 12M50 82q16 0 20-12"
        "q-16-2-20 12",
    ),
    "arbol": Icon(
        "árbol",
        "m",
        "árboles",
        ("ár", "bol"),
        "M36 66C16 70 8 46 25 38C18 18 41 6 52 18C66 4 89 18 77 37C95 46 85 70 64 66"
        "C57 72 43 72 36 66ZM44 69v23M56 69v23M28 92h44",
    ),
    "pelota": Icon(
        "pelota",
        "f",
        "pelotas",
        ("pe", "lo", "ta"),
        _circle(50, 50, 36)
        + "M22 27C45 38 55 62 50 86M78 27C62 34 52 46 49 56M50 14C56 24 56 34 52 44",
    ),
    "pez": Icon(
        "pez",
        "m",
        "peces",
        ("pez",),
        "M10 50C28 20 60 22 72 50C60 78 28 80 10 50ZM72 50l20-18v36ZM28 44h.1"
        "M42 36q10 14 0 28",
    ),
    "vaso": Icon("vaso", "m", "vasos", ("va", "so"), "M24 14h52l-8 74H32ZM28 34h44"),
    "lavabo": Icon(
        "lavabo",
        "m",
        "lavabos",
        ("la", "va", "bo"),
        _SIGN + "M24 30h30q12 0 12 12v6M24 22v16M42 30V20M34 20h16M66 56v6M66 70v5"
        "M38 72q12-10 24 6q10 8 20 0",
    ),
    "basura": Icon(
        "basura",
        "f",
        "basuras",
        ("ba", "su", "ra"),
        _SIGN + "M32 40h36l-4 42H36ZM27 40h46M42 40v-8h16v8M44 50v22M56 50v22"
        "M50 14v10M45 20l5 5l5-5",
    ),
    "salida": Icon(
        "salida",
        "f",
        "salidas",
        ("sa", "li", "da"),
        _SIGN + "M22 22h30v58H22ZM45 50v5M60 50h24M75 40l10 10l-10 10",
    ),
    "perro": Icon(
        "perro",
        "m",
        "perros",
        ("pe", "rro"),
        "M30 28C38 17 62 17 70 28C77 38 76 58 72 68C66 86 34 86 28 68C24 58 23 38 30 28ZM30 28C18 20 7 30 8 46C9 60 16 68 24 63C28 57 27 48 28 40M70 28C82 20 93 30 92 46C91 60 84 68 76 63C72 57 73 48 72 40M39 42v6M61 42v6M43 57q7-5 14 0q-2 7-7 8q-5-1-7-8ZM50 65v6q-6 6-12 0M50 71q6 6 12 0M45 74v6q5 9 10 0v-6",
    ),
    "conejo": Icon(
        "conejo",
        "m",
        "conejos",
        ("co", "ne", "jo"),
        "M36 43C27 30 23 6 33 5C43 4 47 26 47 41M64 43C73 30 77 6 67 5C57 4 53 26 53 41M50 41C70 41 84 53 84 67C84 83 68 93 50 93C32 93 16 83 16 67C16 53 30 41 50 41ZM37 57v5M63 57v5M45 68h10l-5 5ZM50 73q-4 7-11 3M50 73q4 7 11 3M46 78v8h8v-8M6 66l18 4M7 79l17-4M94 66l-18 4M93 79l-17-4",
    ),
    "pajaro": Icon(
        "pájaro",
        "m",
        "pájaros",
        ("pá", "ja", "ro"),
        "M20 42C20 27 30 18 44 19C58 20 63 30 66 40C76 45 86 42 95 34C94 60 78 78 54 78C34 78 20 62 20 42ZM21 34 5 41l16 8M35 33v4M40 47C52 42 70 47 73 57C62 68 45 64 40 47ZM45 78v13M62 76v15M38 91h12M55 91h12",
    ),
    "pato": Icon(
        "pato",
        "m",
        "patos",
        ("pa", "to"),
        "M22 43C12 35 14 12 33 11C50 10 56 28 46 42C58 50 72 54 92 46C94 72 78 90 52 90C28 90 12 78 15 62C16 52 22 49 22 43ZM16 24C3 24 3 36 18 37M32 23v4M40 66q14 14 36 0",
    ),
    "vaca": Icon(
        "vaca",
        "f",
        "vacas",
        ("va", "ca"),
        "M31 61C27 50 26 38 28 27C40 20 60 20 72 27C74 38 73 50 69 61M50 58C68 58 80 64 80 76C80 87 68 93 50 93C32 93 20 87 20 76C20 64 32 58 50 58ZM33 24C22 22 19 13 24 5C28 13 36 13 41 22M67 24C78 22 81 13 76 5C72 13 64 13 59 22M28 30C18 26 8 30 5 38C12 46 22 46 28 40M72 30C82 26 92 30 95 38C88 46 78 46 72 40M39 39v6M61 39v6M37 72v6M63 72v6",
    ),
    "oso": Icon(
        "oso",
        "m",
        "osos",
        ("o", "so"),
        "M27 30C13 30 8 10 22 7C32 5 38 12 38 21M73 30C87 30 92 10 78 7C68 5 62 12 62 21"
        + _circle(50, 54, 36)
        + "M37 43v6M63 43v6M50 58C62 58 68 64 68 71C68 80 60 84 50 84C40 84 32 80 32 71C32 64 38 58 50 58ZM45 65h10l-5 5ZM50 70v7",
    ),
    "rana": Icon(
        "rana",
        "f",
        "ranas",
        ("ra", "na"),
        "M18 44C16 36 18 30 22 27M42 29Q50 34 58 29M78 27C82 30 84 36 82 44"
        "M82 44C90 50 94 57 94 64C94 80 74 88 50 88S6 80 6 64C6 57 10 50 18 44"
        "M22 54Q50 82 78 54M44 49h.1M56 49h.1"
        + _circle(31, 23, 13)
        + _circle(69, 23, 13)
        + _circle(31, 24, 3)
        + _circle(69, 24, 3),
    ),
    "mariposa": Icon(
        "mariposa",
        "f",
        "mariposas",
        ("ma", "ri", "po", "sa"),
        _circle(50, 27, 7)
        + "M46 37Q50 33 54 37V76Q50 86 46 76ZM46 22Q42 8 30 9M54 22Q58 8 70 9M46 42C32 14 4 14 7 34C8 50 28 56 46 54M46 58C28 54 12 64 17 79C23 93 42 86 46 68M54 42C68 14 96 14 93 34C92 50 72 56 54 54M54 58C72 54 88 64 83 79C77 93 58 86 54 68"
        + _circle(23, 33, 6)
        + _circle(77, 33, 6)
        + _circle(30, 72, 5)
        + _circle(70, 72, 5),
    ),
    "tortuga": Icon(
        "tortuga",
        "f",
        "tortugas",
        ("tor", "tu", "ga"),
        "M14 68C14 40 28 24 46 24C64 24 78 40 78 68ZM78 56C80 42 97 43 96 57C96 68 89 70 78 68M22 68v16h14V68M56 68v16h14V68M14 62L4 72l12-2M88 54h.1M36 38h20l9 14-9 14M36 38l-9 14 9 14M27 52H15M65 52h11M36 38l-6-9M56 38l6-9",
    ),
    "pan": Icon(
        "pan",
        "m",
        "panes",
        ("pan",),
        "M22 88V46C6 40 12 12 50 12C88 12 94 40 78 46V88ZM33 77V43C24 37 30 24 50 24C70 24 76 37 67 43V77Z",
    ),
    "huevo": Icon(
        "huevo",
        "m",
        "huevos",
        ("hue", "vo"),
        "M22 36C26 14 52 12 66 24C84 22 96 40 89 56C98 74 80 92 60 83C44 96 14 88 15 68C3 56 7 39 22 36Z"
        + _circle(52, 52, 18)
        + "M42 50q2-8 10-9",
    ),
    "tomate": Icon(
        "tomate",
        "m",
        "tomates",
        ("to", "ma", "te"),
        "M38 31C22 28 9 41 10 57C11 77 29 89 50 89C71 89 89 77 90 57C91 41 78 28 62 31M50 36L30 39L39 29L27 19L44 23L50 9L56 23L73 19L61 29L70 39Z",
    ),
    "zanahoria": Icon(
        "zanahoria",
        "f",
        "zanahorias",
        ("za", "na", "ho", "ria"),
        "M46 34C54 28 74 46 66 54L14 92C9 95 5 91 8 86ZM59 38C54 24 56 9 66 6C73 13 70 29 61 39M63 43C71 30 85 24 94 31C91 43 76 47 65 46M36 50l10 8M25 66l8 6M52 58l-7-5",
    ),
    "elote": Icon(
        "elote",
        "m",
        "elotes",
        ("e", "lo", "te"),
        "M34 62C30 36 36 6 50 6S70 36 66 62M44 10v58M56 10v58M36 22h28M34 35h32M34 48h32M36 61h28"
        "M50 90C28 86 14 66 14 36C30 44 46 66 50 90ZM50 90C72 86 86 66 86 36C70 44 54 66 50 90ZM50 90v7",
    ),
    "uva": Icon(
        "uva",
        "f",
        "uvas",
        ("u", "va"),
        _circle(28, 40, 11)
        + _circle(50, 40, 11)
        + _circle(72, 40, 11)
        + _circle(39, 59, 11)
        + _circle(61, 59, 11)
        + _circle(50, 78, 11)
        + "M50 29V8M50 17C58 6 74 7 80 16C70 25 58 25 50 17",
    ),
    "helado": Icon(
        "helado",
        "m",
        "helados",
        ("he", "la", "do"),
        "M28 50L50 95L72 50M36 66l20 16M64 66L44 82M31 55l8 5M69 55l-8 5M26 50C14 40 22 24 33 28C30 2 70 2 67 28C78 24 86 40 74 50Q68 57 62 50Q56 57 50 50Q44 57 38 50Q32 57 26 50Z",
    ),
    "lapiz": Icon(
        "lápiz",
        "m",
        "lápices",
        ("lá", "piz"),
        "M66 12Q71 7 76 12L88 24Q93 29 88 34L36 86L8 92L14 64ZM14 64L36 86M56 22L78 44M11 78l11 11M28 72l42-42",
    ),
    "mochila": Icon(
        "mochila",
        "f",
        "mochilas",
        ("mo", "chi", "la"),
        "M20 40C20 20 32 14 50 14S80 20 80 40V83Q80 92 71 92H29Q20 92 20 83ZM39 15C39 2 61 2 61 15M20 44Q50 60 80 44M31 64h38v20H31ZM43 72h14M20 52C7 54 7 76 20 80M80 52C93 54 93 76 80 80",
    ),
    "tijera": Icon(
        "tijera",
        "f",
        "tijeras",
        ("ti", "je", "ra"),
        _circle(25, 77, 14)
        + _circle(75, 77, 14)
        + "M35 67L77 7C85 20 72 40 57 56M65 67L23 7C15 20 28 40 43 56M57 56L65 67M43 56L35 67"
        + _circle(50, 49, 2),
    ),
    "taza": Icon(
        "taza",
        "f",
        "tazas",
        ("ta", "za"),
        "M16 40H70V66Q70 90 43 90Q16 90 16 66ZM70 47h8C94 47 94 74 68 74M30 30q-7-8 0-18M45 30q-7-8 0-18M60 30q-7-8 0-18",
    ),
    "silla": Icon(
        "silla",
        "f",
        "sillas",
        ("si", "lla"),
        "M28 55V8H72V55M28 23H72M43 23V55M57 23V55M20 55H80V66H20ZM24 66V95M76 66V95M37 66V83M63 66V83",
    ),
    "cama": Icon(
        "cama",
        "f",
        "camas",
        ("ca", "ma"),
        "M8 18V90M92 48V90M8 62H92V77H8M16 62V52Q16 45 24 45H32Q40 45 40 52V62"
        "M47 62V47H83Q92 47 92 56M60 47v15",
    ),
    "llave": Icon(
        "llave",
        "f",
        "llaves",
        ("lla", "ve"),
        _circle(27, 48, 20)
        + _circle(22, 48, 6)
        + "M46 42H94V54H88V68H78V54H72V63H63V54H46",
    ),
    "reloj": Icon(
        "reloj",
        "m",
        "relojes",
        ("re", "loj"),
        _circle(50, 55, 32)
        + "M21 37C9 27 21 9 37 20ZM79 37C91 27 79 9 63 20ZM28 79l-8 13M72 79l8 13M50 55V34M50 55l15 9M50 23V11M43 11h14",
    ),
    "puerta": Icon(
        "puerta",
        "f",
        "puertas",
        ("puer", "ta"),
        "M24 93V7H76V93M12 93H88M34 17H66V42H34ZM34 62H66V83H34Z" + _circle(65, 52, 4),
    ),
    "vela": Icon(
        "vela",
        "f",
        "velas",
        ("ve", "la"),
        "M36 42H64V88H36ZM50 42V33M50 5C62 18 61 33 50 33S38 18 50 5ZM20 88H80Q76 96 66 96H34Q24 96 20 88ZM46 42v12q-5 7-10 0",
    ),
    "foco": Icon(
        "foco",
        "m",
        "focos",
        ("fo", "co"),
        "M38 68C38 57 24 52 24 36C24 20 36 9 50 9S76 20 76 36C76 52 62 57 62 68ZM38 68v14h24V68M38 75h24M44 82v6h12v-6M44 68L40 40l10 8 10-8-4 28M10 36h6M84 36h6M16 12l6 5M84 12l-6 5",
    ),
    "dado": Icon(
        "dado",
        "m",
        "dados",
        ("da", "do"),
        "M10 34H66V90H10ZM10 34L34 12H90L66 34M90 12V68L66 90"
        + _circle(24, 48, 3)
        + _circle(52, 48, 3)
        + _circle(38, 62, 3)
        + _circle(24, 76, 3)
        + _circle(52, 76, 3)
        + _circle(50, 23, 3)
        + _circle(78, 35, 3)
        + _circle(78, 57, 3),
    ),
    "camion": Icon(
        "camión",
        "m",
        "camiones",
        ("ca", "mión"),
        "M5 22H60V72M5 22V72H12M36 72H64M88 72H95V56L80 38H60M67 45h10l9 12H67Z"
        + _circle(24, 75, 11)
        + _circle(76, 75, 11),
    ),
    "tren": Icon(
        "tren",
        "m",
        "trenes",
        ("tren",),
        "M10 70V22H38V70M5 22H43M17 31h14v15H17ZM38 40H80Q86 40 86 46V70H10M62 40V22H76V40M58 22H80M80 70l15 16H78"
        + _circle(24, 81, 11)
        + _circle(50, 83, 9)
        + _circle(70, 83, 9)
        + _circle(78, 9, 6)
        + _circle(92, 6, 4),
    ),
    "avion": Icon(
        "avión",
        "m",
        "aviones",
        ("a", "vión"),
        "M50 4C56 4 59 13 59 22V37L95 60V70L59 58V76L71 86V94L50 89L29 94V86L41 76V58L5 70V60L41 37V22C41 13 44 4 50 4Z",
    ),
    "bicicleta": Icon(
        "bicicleta",
        "f",
        "bicicletas",
        ("bi", "ci", "cle", "ta"),
        _circle(22, 67, 19)
        + _circle(78, 67, 19)
        + "M22 67L37 41H68L50 67ZM50 67L34 33M27 33h16M78 67L65 30M65 30h12",
    ),
    "nube": Icon(
        "nube",
        "f",
        "nubes",
        ("nu", "be"),
        "M22 76C3 76 3 49 23 47C20 24 52 15 61 36C73 25 90 37 82 50C101 52 98 76 79 76Z",
    ),
    "estrella": Icon(
        "estrella",
        "f",
        "estrellas",
        ("es", "tre", "lla"),
        "M50 6L62 37L95 39L69 60L78 92L50 74L22 92L31 60L5 39L38 37Z",
    ),
    "hoja": Icon(
        "hoja",
        "f",
        "hojas",
        ("ho", "ja"),
        "M18 82C8 40 40 10 92 10C92 60 62 92 18 82ZM6 94L74 28M34 66V46M34 66H56M51 50V31M51 50H72",
    ),
    "gota": Icon(
        "gota",
        "f",
        "gotas",
        ("go", "ta"),
        "M50 6C60 28 82 44 82 64C82 82 68 93 50 93S18 82 18 64C18 44 40 28 50 6ZM31 62c0 11 7 18 16 19",
    ),
    "montana": Icon(
        "montaña",
        "f",
        "montañas",
        ("mon", "ta", "ña"),
        "M4 86L38 20L54 50L68 34L96 86ZM26 43l6 8 6-7 5 7 6-9M60 44l5 6 4-5 4 6 4-3",
    ),
    "globo": Icon(
        "globo",
        "m",
        "globos",
        ("glo", "bo"),
        "M50 5C72 5 83 20 81 37C79 55 63 68 50 70C37 68 21 55 19 37C17 20 28 5 50 5ZM50 70l-6 9h12ZM50 79q-12 6 0 10q12 6-2 9M32 33q2-13 14-16",
    ),
    "zapato": Icon(
        "zapato",
        "m",
        "zapatos",
        ("za", "pa", "to"),
        "M8 30C18 40 34 40 44 32C52 46 62 52 78 55C92 58 96 64 95 74H34V84H8ZM8 74H34M40 36C44 48 40 56 30 58C22 59 14 56 8 52",
    ),
    "bota": Icon(
        "bota",
        "f",
        "botas",
        ("bo", "ta"),
        "M26 8H60V52C62 66 92 62 92 78V91H26ZM26 80H92M26 21H60M26 91v4h16v-4",
    ),
    "camisa": Icon(
        "camisa",
        "f",
        "camisas",
        ("ca", "mi", "sa"),
        "M33 10L8 25L17 47L28 42V92H72V42L83 47L92 25L67 10L50 22ZM33 10l5 20 12-8 12 8 5-20M50 22v70M58 44h.1M58 60h.1M58 76h.1",
    ),
    "corazon": Icon(
        "corazón",
        "m",
        "corazones",
        ("co", "ra", "zón"),
        "M50 90C20 70 7 52 7 34C7 20 17 11 30 11C40 11 47 18 50 27C53 18 60 11 70 11C83 11 93 20 93 34C93 52 80 70 50 90Z",
    ),
    "campana": Icon(
        "campana",
        "f",
        "campanas",
        ("cam", "pa", "na"),
        "M50 16C30 16 28 34 27 52C26 66 19 70 12 77H88C81 70 74 66 73 52C72 34 70 16 50 16ZM40 79q1 14 10 14q10 0 10-14"
        + _circle(50, 10, 6),
    ),
}
