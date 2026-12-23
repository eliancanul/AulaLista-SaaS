"""Qué lleva toda planeación de la Nueva Escuela Mexicana y de dónde salen sus PDA (spec 0025).

El modelo elige los PDA de una lista cerrada, por su clave; el texto oficial lo escribe `fill_pdas`.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Sequence
from functools import lru_cache

from aulalista_api.curriculum import (
    NEM_CAMPOS_FORMATIVOS,
    NEM_EJES_ARTICULADORES,
    NEM_METODOLOGIAS,
    official_pdas,
)

MAX_PDAS = 8
_LETTERS = {
    campo["name"]: letter for campo, letter in zip(NEM_CAMPOS_FORMATIVOS, "LSEH")
}
# Es amplia a propósito: reconocer de más cuesta milésimas; de menos, una planeación genérica.
_PLANNING_RE = re.compile(
    r"\b(planific\w*|plane(?!ta)\w*|proyectos?"
    r"|secuencias?(?! numeric| de (numeros|imagenes|figuras|patrones))"
    r"|plan(es)? (de|para) (?!estudios?\b|datos\b)|plan(es)? (didactic|semanal|mensual)\w*"
    r"|unidad(es)? didactica|situacion(es)? didactica|aventura de aprendizaje"
    r"|actividades (para|de) (toda )?(la|el|esta|mi) (semana|mes|quincena|lunes|martes"
    r"|miercoles|jueves|viernes)"
    # «Prepara la clase del lunes», no «5 ejercicios para la clase».
    r"|(haz|hac|dame|arma|prepar|quier|necesit|crea|disen|organiz|propon|ayud)\w* "
    r"(dar |hacer |con |a preparar )?(una?s? |la |las |mi |mis |otra |\d+ |dos |tres |cuatro |cinco )?"
    r"(clase|sesion|semana)(e?s)?\b)"
)
# Sólo primaria y un único grado: «3.º», «3° A», «3ro de primaria», «tercer grado».
_ORDINALS = ("primer", "segundo", "tercer", "cuarto", "quinto", "sexto")
_ORDINAL_RE = re.compile(r"([1-6])\s*\.?\s*(?:°|(?:o|ero|ro|er|do|to)(?![a-z0-9]))")
_GRADE_FILLER = {
    "grado",
    "grupo",
    "unico",
    "de",
    "primaria",
    "turno",
    "matutino",
    "vespertino",
}
_KEY_RE = re.compile(r"(?:\bPDA:? )?\b([LSEH]\d+\.\d+)\b")
_CITED_RE = re.compile(r"\bPDA \d")
_HEADING_RE = re.compile(
    r"(#{1,6})\s+(.*)|(?:\d+[.)]\s*)?\*\*(?:\d+[.)]\s*)?([^*]+)\*\*:?\s*$"
)
_PDA_RE = re.compile(r"\bpdas?\b|procesos? de desarrollo")
_PDA_TITLE_RE = re.compile(r"[\d.) *]*(campos?|contenidos?|pdas?|procesos?)\b")
# «Contenidos, PDA y criterios de evaluación» o «Sesión 1 · PDA 2» llevan otra cosa.
_OTHER_TITLE_RE = re.compile(
    r"criterio|evalua|instrumento|rubrica|cotejo|sesion|actividad|\bdia\b|clase|semana|pda \d"
)
_PDA_COLUMN = (
    r"(?:campos?(?: formativos?)?|contenidos?(?: nacional(?:es)?)?|asignaturas?|materias?"
    r"|pdas?|procesos? de desarrollo(?: del? aprendizajes?)?|claves?|n\.?o\.?|no\.|#)"
)
_PDA_COLUMN_RE = re.compile(
    rf"{_PDA_COLUMN}(?: (?:y|e|/) {_PDA_COLUMN})*(?: ?\(pdas?\))?(?: \(?(?:de )?[1-6]\W?.*)?"
)
# Bajo el título de los PDA basta con cómo empieza cada columna; en otro apartado, una
# tabla de «Eje articulador | Descripción | PDA» es de ese apartado.
_TITLED_COLUMN_RE = re.compile(
    rf"(?:{_PDA_COLUMN}|descripcion|ejes?)(?![a-z])(?!.*(?:evalua|eviden|sesion|activid|criteri|product|instrument|seman|trimestr|proyect|vincul|trabaj))"
)
# Etiquetas que abren otro contenido («**Producto:** …», «5. Ejes articuladores: …»).
_PDA_LABEL = r"(?:campo|contenido|pda|proceso|lenguajes|saberes|etica|de lo humano)"
_LABEL_RE = re.compile(
    rf"[-•>\s]*(?:\*+ +)?(?:\d+[.)]\s*)?(?:\*\*(?!{_PDA_LABEL})[^*]+(?::\*\*|\*\*\s*:)"
    r"|[*_]*(?:(?:notas?|observacion(?:es)?|ejes|productos?|secuencia|sesion(?:es)?|dias?|clases?"
    r"|inicio|desarrollo|cierre|recursos|materiales|ajustes|adecuacion(?:es)?|evaluacion"
    r"|proposito|situacion|metodologia|escenario|preguntas?|tareas?|vinculacion|duracion|libros)"
    r"\b[^.:|]{0,40}:"
    # Sin dos puntos sólo cierra el nombre exacto de otro apartado: «Dialoga…» es un PDA.
    r"|(?:ejes articuladores|producto|proposito|situacion problema|secuencia de actividades"
    r"|recursos|ajustes razonables|evaluacion formativa)[*_\s]*$))"
)
_PRIMARY_RE = re.compile(r"\bprim(arias?)?\b")
_OTHER_LEVEL_RE = re.compile(
    r"\b(\w*secundaria|telesec\w*|sec|preescolar|jardin de (ninos|infantes)|j\.? ?n|kinder\w*"
    r"|preprimaria|prepa|preparatoria|bachillerato|cbtis|cetis|cobach|conalep|cecyt\w*)\b"
)
_SEE_TABLE = "Están en la tabla oficial de contenidos y PDA."


def _fold(text: str) -> str:
    folded = unicodedata.normalize("NFKD", text.lower())
    return "".join(ch for ch in folded if not unicodedata.combining(ch))


def wants_planning(messages: Sequence[dict[str, str]]) -> bool:
    """La orden actual o una de las dos anteriores («hazla más corta») habla de planear.

    También si la planeación entregada hace poco sigue en corrección.
    """
    asked = [m["content"] for m in messages if m["role"] == "user"][-3:]
    given = [m["content"] for m in messages if m["role"] == "assistant"][-2:]
    return any(_PLANNING_RE.search(_fold(text)) for text in asked) or any(
        "Contenidos y PDA" in text for text in given
    )


def primary_grade(label: str, school: str = "") -> int | None:
    """«3.º A» → 3. Otro nivel o varios grados no tienen catálogo: None, nunca uno parecido.

    «2.º A» en «Secundaria Técnica 12» no es primaria; sólo el nombre de la escuela lo dice.
    `primaryGrade` (web/src/acenta/curriculum-api.ts) sigue la misma regla.
    """
    words = _ORDINAL_RE.sub(r"\1 ", _fold(label))
    for number, ordinal in enumerate(_ORDINALS, start=1):
        words = re.sub(rf"\b{ordinal}o?\b", str(number), words)
    # «3A» y «3-A» son «3 A»; queda un grado y, si acaso, la letra del grupo.
    words = re.sub(r"\b([1-6])([a-z])\b", r"\1 \2", words)
    left = [
        w for w in re.split(r"[\s.,«»\"'-]+", words) if w and w not in _GRADE_FILLER
    ]
    found = re.fullmatch(r"([1-6])(?: [a-z])?", " ".join(left))
    grade = int(found[1]) if found else None
    return (
        None if grade and _is_other_level(grade, _fold(label), _fold(school)) else grade
    )


def _is_other_level(grade: int, label: str, school: str) -> bool:
    if _PRIMARY_RE.search(label):
        return False
    if not _PRIMARY_RE.search(school):
        return bool(_OTHER_LEVEL_RE.search(school))
    # «Preescolar y Primaria»: sólo hasta 3.º hay duda. Con «Primaria», «J. N. Rovirosa» y
    # «Niños Héroes» son nombres de persona.
    return grade <= 3 and bool(
        _OTHER_LEVEL_RE.search(re.sub(r"\bj\.? ?n\b|\bninos heroes\b", "", school))
    )


def catalog_grade(
    grade_label: str, school: str, messages: Sequence[dict[str, str]]
) -> int | None:
    """Grado cuyo catálogo se ofrece en este turno: sólo al planear."""
    return primary_grade(grade_label, school) if wants_planning(messages) else None


def pda_keys(grade: int) -> list[str]:
    return list(_by_key(grade))


@lru_cache(maxsize=6)
def _by_key(grade: int) -> dict[str, dict]:
    """PDA del grado por clave corta: campo, contenido y orden, por ejemplo «S7.1»."""
    keyed = {}
    for pda in official_pdas():
        if pda["grade"] == grade:
            _, _, content, _, order = pda["id"].split("-")
            letter = _LETTERS[pda["campo_formativo"]]
            keyed[f"{letter}{int(content)}.{int(order)}"] = pda
    return keyed


@lru_cache(maxsize=6)
def _catalog(grade: int) -> str:
    lines: list[str] = []
    campo = title = None
    for key, pda in _by_key(grade).items():
        if pda["campo_formativo"] != campo:
            campo = pda["campo_formativo"]
            lines.append(f"## {campo}")
        if pda["title"] != title:
            title = pda["title"]
            lines.append(f"# {title}")
        lines.append(f"{key} {pda['description']}")
    return "\n".join(lines)


def _methodologies() -> str:
    return "\n".join(
        f"- {m['campo']}: {m['name']}, {m['structure']} ({'; '.join(m['stages'])}). "
        f"Termina en {m['product']}."
        for m in NEM_METODOLOGIAS
    )


def planning_rules(grade: int | None, student_count: int = 0) -> str:
    """Reglas que se suman a las de Luna cuando la docente pide planear.

    `grade` es el de primaria, o None si no hay catálogo para el grupo.
    """
    phase = f"Fase {(grade + 1) // 2 + 2}" if grade else "____"
    if grade:
        pda_rule = (
            "Elige de CATÁLOGO los PDA que de verdad se trabajan (de 2 a 5, de uno o más campos) y "
            "pon sus claves en el campo «pda», en orden. Escribe sólo el título de este apartado y "
            "déjalo vacío: el sistema pone ahí la tabla oficial de campo, contenido y PDA, numerada "
            "en ese orden. No copies claves ni PDA en el texto. El primer renglón de TODAS "
            "las sesiones termina con los que trabaja, por su número en la tabla («· PDA 1 y 3»), y "
            "entre todas trabajan todos los elegidos. "
            "Si corriges una planeación anterior, vuelve a llenar «pda». Si el documento no es una "
            "planeación, «pda» va vacío."
        )
    else:
        pda_rule = (
            "No tienes el programa de este grado: deja una tabla de campo, contenido y PDA con "
            "renglones ____ para que el docente los copie, y avísale en «mensaje»."
        )
    size = (
        f"El grupo tiene {student_count} estudiantes."
        if student_count
        else "No sabes cuántos son: usa 30 estudiantes como ejemplo y dilo en «mensaje»."
    )
    cite = (
        ", y después de la fase escribe sus PDA: «Fase: … · PDA 1 y 2»" if grade else ""
    )
    rules = f"""REGLAS PARA PLANEAR
Si pide una planeación, un proyecto o una secuencia, el documento lleva SIEMPRE estos apartados, en este orden y con títulos ##:
1. Datos de identificación (tabla de dos columnas): escuela, docente, fase ({phase}), grado y grupo, fechas, número de sesiones y minutos, escenario, metodología. Sólo docente y fechas van como ____ si no los sabes; nunca inventes nombres ni fechas. Escenario y metodología los decides tú.
2. Situación problema: la necesidad concreta del grupo o de la comunidad que detona el trabajo, con una pregunta por resolver. Usa el diagnóstico si lo tienes; si no, parte de algo que se pueda comprobar en la escuela, sin inventar datos del grupo, y pide en «mensaje» que lo ajuste.
3. Propósito: qué se logra en términos formativos, en una o dos frases.
4. Contenidos y PDA: {pda_rule}
5. Ejes articuladores: sólo los que se trabajan, y en qué actividad se nota cada uno. Son: {", ".join(NEM_EJES_ARTICULADORES)}.
6. Producto: la evidencia concreta que cierra el proceso.
7. Secuencia de actividades: cada sesión es un título ### y, justo debajo, una tabla de dos columnas con esta forma exacta, sin nada más entre ellas:
### Sesión 2 · ¿Cuánto le cabe a una jarra?
| 50 min · equipos de 4 | Fase: Diseño y desarrollo de la indagación · PDA 1 y 2 |
|---|---|
| Inicio 8 min | … |
| Desarrollo 32 min | 1. …<br>2. …<br>3. … |
| Cierre 10 min | … |
| Recursos | … |
| Evidencia | … |
| Observa si… | una conducta visible que muestre que lo logró |
El título es una pregunta o acción, no el nombre de la fase, que va en la tabla. Organización: individual, parejas, equipos o plenaria. Los minutos suman la sesión. Agrega el renglón «Tarea» antes de Recursos sólo si hace falta. Escribe qué dice o pregunta la docente y qué hace el alumnado, con cantidades y ejemplos; en matemáticas, da las cuentas resueltas con números del grado.
8. Recursos y Libros de Texto Gratuitos: materiales baratos con cantidades. Libros de primaria: Proyectos de Aula, Proyectos Escolares o Proyectos Comunitarios según el escenario, Nuestros saberes y Múltiples lenguajes. No inventes páginas ni títulos de proyectos: pon «pág. ____».
9. Ajustes razonables: cambios concretos en actividades de esta planeación, no consejos generales.
10. Evaluación formativa: tabla de criterio observable, momento e instrumento (observación, rúbrica, lista de cotejo o portafolio); después autoevaluación, coevaluación y heteroevaluación con una pregunta o acción de cada una, y qué harás si el grupo no lo logra.
Una sola clase lleva los mismos apartados, más breves.

DECIDE Y SÉ CONCRETA. {size} Elige tú cantidades, medidas, materiales y ejemplos realistas (vasos de ¼ de litro, equipos de 4) y resuélvelos: la docente los cambia si quiere. En el documento no hables de lo que no sabes, no dejes fórmulas con letras en primaria ni datos «por confirmar» y no repitas advertencias; una nota de seguridad basta si de verdad hace falta. El producto se hace y se usa, no se queda en propuesta.

METODOLOGÍA. Usa la que la SEP sugiere para el campo principal; rotula cada sesión con su fase, momento o etapa, con estos nombres, en orden y sin saltarte ninguno (una sesión puede abarcar varios){cite}:
{_methodologies()}
Si el docente pide otra o combinar varias, haz lo que pide. Escenario: de aula (dentro del salón, con el grupo), escolar (toda la comunidad del plantel) o comunitario (familias y entorno fuera de la escuela).

Ya conoces el grado. Con un tema general («las plantas») basta: elige tú una problemática concreta y planea. Sólo si no dijo ningún tema, pregúntaselo antes de planear."""
    if grade:
        rules += (
            f"\n\nCATÁLOGO DE PDA DE {grade}.º (SEP 2025; # contenido, clave y PDA)\n"
            + _catalog(grade)
        )
    return rules


def fill_pdas(markdown: str, keys: Sequence[str], grade: int) -> str:
    """Pone la tabla con el texto literal de la SEP en el apartado de los PDA.

    Las tablas de PDA que haya escrito el modelo se quitan, porque no están comprobadas.
    Lo demás se conserva; sin claves elegidas, todo el documento.
    """
    lines = cite_by_number(markdown, keys, grade).split("\n")
    if not keys:
        return "\n".join(lines)
    official = ["", *_table(keys, grade).split("\n"), ""]
    out: list[str] = []
    place = None
    n = 0
    while n < len(lines):
        size = _pda_table(lines, n)
        titled = not size and _is_pda_title(lines[n])
        if not size and not titled:
            out.append(lines[n])
            n += 1
            continue
        if titled:
            out.append(lines[n])
            n = _skip_written_pdas(lines, n + 1)
        n += size
        if place is None:
            place = len(out)
            out += official
        else:
            out += ["", _SEE_TABLE, ""]
    if place is None:
        section = ["## Contenidos y PDA", *official]
        for at, line in enumerate(out):
            if (found := _heading(line)) and "ejes articuladores" in found:
                out[at:at] = section
                break
        else:
            if _CITED_RE.search(markdown):
                out += ["", *section]
    return "\n".join(out).rstrip()


def cite_by_number(text: str, keys: Sequence[str], grade: int) -> str:
    """«S7.1» no le dice nada a la docente: se cita como en la tabla, «PDA 1».

    Una clave del catálogo que no está en la tabla se nombra por su contenido.
    """

    def cited(m: re.Match[str]) -> str:
        if m[1] in keys:
            return f"PDA {keys.index(m[1]) + 1}"
        known = _by_key(grade).get(m[1])
        return f"«{known['title'].rstrip('.')}»" if known else m[0]

    return _KEY_RE.sub(cited, text)


def _heading(line: str) -> str | None:
    """Texto de un título; un renglón entero en negritas también titula."""
    found = _HEADING_RE.match(line.strip())
    return _fold(found[2] if found[1] else found[3]) if found else None


def _is_pda_title(line: str) -> bool:
    title = _heading(line)
    return bool(
        title
        and _PDA_TITLE_RE.match(title)
        and _PDA_RE.search(title)
        and not _OTHER_TITLE_RE.search(title)
    )


def _skip_written_pdas(lines: Sequence[str], n: int) -> int:
    """Salta los PDA que redactó el modelo bajo el título, hasta donde empieza otra cosa.

    Lo que va después de su tabla ya es un comentario y se conserva.
    """
    after_table = False
    while n < len(lines):
        if "|" in lines[n]:
            size = _pda_table(lines, n, titled=True)
            if not size:
                break  # de criterios, de sesiones…: se conserva entera
            n += size
            after_table = True
        elif _heading(lines[n]) or _LABEL_RE.match(_fold(lines[n])):
            break
        elif after_table and lines[n].strip():
            break
        else:
            n += 1
    return n


def _pda_table(lines: Sequence[str], start: int, titled: bool = False) -> int:
    """Renglones de una tabla que sólo lista campo, contenido y PDA; 0 si es otra cosa.

    Una de «Criterio | PDA | Instrumento» o «Sesión | PDA» no lo es: decide el encabezado.
    """
    cells = [
        cell.strip(" *") for cell in _fold(lines[start]).strip().strip("|").split("|")
    ]
    if (
        len(cells) < 2
        or not (titled or _PDA_RE.search(_fold(lines[start])))
        or not all(
            _TITLED_COLUMN_RE.match(cell) if titled else _PDA_COLUMN_RE.fullmatch(cell)
            for cell in cells
        )
        or start + 1 == len(lines)
        or not re.fullmatch(r"[\s|:-]*-[\s|:-]*", lines[start + 1])
    ):
        return 0
    end = start + 2
    while end < len(lines) and "|" in lines[end]:
        end += 1
    return end - start


def _table(keys: Sequence[str], grade: int) -> str:
    known = _by_key(grade)
    rows = [f"| Campo formativo | Contenido | PDA de {grade}.º |", "|---|---|---|"]
    for n, key in enumerate(keys, start=1):
        # Una clave desconocida deja su renglón: quitarlo cambiaría el número de las demás.
        pda = known.get(key, {})
        campo, title, text = (
            _cell(pda.get(name, "____"))
            for name in ("campo_formativo", "title", "description")
        )
        rows.append(f"| {n}. {campo} | {title} | {text} |")
    return "\n".join(rows)


def _cell(text: str) -> str:
    return text.replace("|", "\\|").replace("\n", " ")
