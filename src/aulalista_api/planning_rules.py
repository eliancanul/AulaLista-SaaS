"""Qué lleva toda planeación de la Nueva Escuela Mexicana y de dónde salen sus PDA (spec 0025).

El modelo elige los PDA por su clave; el texto oficial lo escribe `fill_pdas`.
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
_PLANNING_RE = re.compile(
    r"\b(plane(?!ta)\w*|proyectos?|secuencias?|plan(es)? (de clase|didactic\w+|semanal\w*)"
    r"|situacion didactica|aventura de aprendizaje)\b"
)
# El modelo a veces la escribe con una sola llave, en negritas, en lista o con punto final.
_MARK_RE = re.compile(
    r"[ \t>*-]*\{+\s*(?:PDA\b|(?=[LSEH]\d+\.\d))([^{}]*)\}+[ \t*.]*", re.I
)
_KEY_RE = re.compile(r"\b[LSEH]\d+\.\d+\b")
_TO_CHOOSE = "\n\n____ (elige los contenidos y PDA en el programa de tu grado)\n\n"


def _fold(text: str) -> str:
    folded = unicodedata.normalize("NFKD", text.lower())
    return "".join(ch for ch in folded if not unicodedata.combining(ch))


def wants_planning(user_messages: Sequence[str]) -> bool:
    """La orden actual, o una de las dos anteriores («hazla más corta»), habla de planear."""
    return any(_PLANNING_RE.search(_fold(text)) for text in user_messages[-3:])


def primary_grade(label: str) -> int | None:
    """«3.º A» → 3. Otros niveles no tienen catálogo todavía."""
    folded = _fold(label)
    if re.search(r"secundaria|preescolar|kinder|prepa|bachillerato", folded):
        return None
    found = re.search(r"\d+", folded)
    grade = int(found.group()) if found else 0
    return grade if 1 <= grade <= 6 else None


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


def planning_rules(grade_label: str, student_count: int = 0) -> str:
    """Reglas que se suman a las de Luna cuando la docente pide planear."""
    grade = primary_grade(grade_label)
    phase = f"Fase {(grade + 1) // 2 + 2}" if grade else "____"
    if grade:
        pda_rule = (
            "Elige de CATÁLOGO los PDA que de verdad se trabajan (de 2 a 5, de uno o más campos) y "
            "escribe sola, en su propia línea, la marca {{PDA S7.1, L10.2}} con sus claves, siempre con la palabra PDA. El sistema "
            "la cambia por la tabla oficial de campo, contenido y PDA, numerada en ese orden. No "
            "escribas tú esa tabla ni el texto de los PDA, ni las claves en otro lugar; en cada sesión "
            "di «PDA 1», «PDA 2». Si corriges una planeación anterior, vuelve a poner la marca."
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

METODOLOGÍA. Usa la que la SEP sugiere para el campo principal; rotula cada sesión con su fase, momento o etapa, con estos nombres, en orden y sin saltarte ninguno (una sesión puede abarcar varios):
{_methodologies()}
Si el docente pide otra o combinar varias, haz lo que pide. Escenario: de aula (dentro del salón, con el grupo), escolar (toda la comunidad del plantel) o comunitario (familias y entorno fuera de la escuela).

Ya conoces el grado. Con un tema general («las plantas») basta: elige tú una problemática concreta y planea. Sólo si no dijo ningún tema, pregúntaselo antes de planear."""
    if grade:
        rules += (
            f"\n\nCATÁLOGO DE PDA DE {grade}.º (SEP 2025; # contenido, clave y PDA)\n"
            + _catalog(grade)
        )
    return rules


def fill_pdas(markdown: str, grade_label: str) -> str:
    """Cambia la marca del modelo por la tabla con el texto literal de la SEP."""
    grade = primary_grade(grade_label)
    known = _by_key(grade) if grade else {}

    marks = _MARK_RE.findall(markdown)
    if not marks:
        return markdown
    keys = dict.fromkeys(
        key for mark in marks for key in _KEY_RE.findall(mark.upper()) if key in known
    )
    chosen = [known[key] for key in keys][:MAX_PDAS]
    table = "\n".join(
        [
            "",
            "",
            f"| Campo formativo | Contenido | PDA de {grade}.º |",
            "|---|---|---|",
            *(
                f"| {n}. {pda['campo_formativo']} | {_cell(pda['title'])} "
                f"| {_cell(pda['description'])} |"
                for n, pda in enumerate(chosen, start=1)
            ),
            "",
            "",
        ]
    )
    first = _MARK_RE.sub(lambda _: table if chosen else _TO_CHOOSE, markdown, count=1)
    return _MARK_RE.sub("", first)


def _cell(text: str) -> str:
    return text.replace("|", "\\|").replace("\n", " ")
