"""Multi-teacher OpenAI Responses provider for Orchestrator and Subject Agent chats.

Explicit opt-in via AULALISTA_OPENAI_CHAT_ENABLED=true + OPENAI_API_KEY.
When disabled, this module never reads OPENAI_API_KEY and remains fail-closed.
"""

from __future__ import annotations

import json
import os
import re
import time
import unicodedata
from copy import deepcopy
from dataclasses import dataclass, replace
from decimal import Decimal, InvalidOperation
from typing import Any, Literal, Protocol

import requests

from aulalista_api.game import Game
from aulalista_api.game_rules import (
    GameError,
    build_game,
    early_grade,
    game_instructions,
    game_schema,
    wants_game,
)
from aulalista_api.instrument import Instrument
from aulalista_api.instrument_rules import (
    InstrumentError,
    build_instrument,
    instrument_instructions,
    instrument_schema,
    offers_instrument,
)
from aulalista_api.pdf_markdown import MAX_MARKDOWN_CHARS
from aulalista_api.planning_rules import (
    MAX_PDAS,
    catalog_grade,
    cite_by_number,
    fill_pdas,
    pda_keys,
    planning_rules,
    primary_grade,
    wants_planning,
)
from aulalista_api.worksheet_rules import (
    MAX_SHEETS,
    ProductSheet,
    SheetError,
    asks_several_sheets,
    build_sheet,
    join_sheets,
    sheets_schema,
    worksheet_grade,
    worksheet_instructions,
)

DEFAULT_CHAT_MODEL = "gpt-6-luna"
DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1"
DEFAULT_SCOPE_BUDGET_USD = Decimal("10")
MAX_RESPONSE_BYTES = 131_072
# Una planeación completa ronda 3 000–5 000 tokens; con menos se cortaría.
MAX_OUTPUT_TOKENS = 8192
REQUEST_TIMEOUT = (5, 110)
# El reintento de una hoja usa lo que queda de esos 110 s; con menos no alcanza a responder.
MIN_RETRY_SECONDS = 20
# Decidir es corto; si tarda más, la web usa sus reglas de texto.
DECISION_TIMEOUT = (3, 8)
# Margen para el título que se antepone: el PDF nunca recorta lo que se guarda.
MAX_DOCUMENT_CHARS = MAX_MARKDOWN_CHARS - 200


class AgentChatProviderError(Exception):
    def __init__(self, code: str, status: int = 502):
        super().__init__(code)
        # Consumo de una respuesta que el modelo cobró pero no se puede entregar.
        self.reply: AgentChatReply | None = None
        self.code = code
        self.status = status


@dataclass(frozen=True)
class SubjectDigest:
    subject_id: str
    subject_name: str
    turn_count: int
    summary_topic: str
    digest: str
    recent_annexes: tuple[str, ...] = ()


@dataclass(frozen=True)
class AgentPromptContext:
    agent_kind: Literal["orchestrator", "subject"]
    school_name: str
    grade: str
    shift: str
    subject_name: str | None = None
    context_notes: str = ""
    subject_digests: tuple[SubjectDigest, ...] = ()
    other_schools: tuple[str, ...] = ()
    orchestrator_brief: str = ""
    recent_subject_annexes: tuple[str, ...] = ()
    student_count: int = 0
    # Lo que queda del tope del ámbito al empezar el turno; None si no se controla.
    remaining_budget_usd: Decimal | None = None


@dataclass(frozen=True)
class ProductDocument:
    """Material terminado en Markdown: se entrega como PDF en Documentos, no en el chat."""

    title: str
    markdown: str


@dataclass(frozen=True)
class AgentChatReply:
    text: str
    model: str
    input_tokens: int | None
    output_tokens: int | None
    estimated_cost_usd: Decimal | None
    document: ProductDocument | None = None
    # Hojas con dibujos ya validadas y dibujadas, y el título del PDF que las junta.
    sheets: tuple[ProductSheet, ...] = ()
    sheets_title: str = ""
    # Ya validado; el PDF se compone al guardar, con la lista del grupo.
    instrument: Instrument | None = None
    # Ya validado; el PDF se compone al guardar, con el número de estudiantes.
    game: Game | None = None
    retried: bool = False


class AgentChatProvider(Protocol):
    @property
    def is_configured(self) -> bool: ...

    @property
    def model_name(self) -> str: ...

    @property
    def scope_budget_usd(self) -> Decimal: ...

    def generate(
        self,
        *,
        context: AgentPromptContext,
        messages: list[dict[str, str]],
    ) -> AgentChatReply: ...

    def decide(
        self, *, text: str, instructions: str, tools: list[dict[str, Any]]
    ) -> tuple[str, Any, AgentChatReply]: ...


# Las acciones (asistencia, entregas, calificaciones, ajustes, impresión) las hace
# el motor de reglas de Luna en la interfaz, no el modelo (spec 0016, «Límites»).
NO_SIMULATED_ACTIONS_RULE = (
    "Sólo respondes con texto; no puedes registrar asistencia, marcar entregas, "
    "calificar, cambiar ajustes, guardar, enviar ni imprimir nada. Nunca digas que "
    "ya lo hiciste (por ejemplo, «Listo, registré la falta»). Si el docente te pide "
    "una de esas acciones, dile con claridad que no quedó registrada y que puede "
    "escribirlo de forma directa en este chat, por ejemplo «Mateo faltó hoy», o "
    "hacerlo en la herramienta correspondiente."
)

# Regla del producto (spec 0021): un material terminado nunca se queda en el chat.
DOCUMENT_RULE = (
    "Respondes con dos campos: «mensaje» y «documento». Todo material terminado que el "
    "docente vaya a usar, imprimir o entregar (planeación, proyecto, secuencia, "
    "ejercicios, cuestionario, examen, lectura, rúbrica, memorama, lotería, ficha, "
    "aviso a familias, lista o formato) va completo en «documento», con «titulo» corto "
    "y «contenido» en Markdown; también cuando pide cambios a uno anterior: entrega la "
    "versión completa corregida. En ese caso «mensaje» es de una o dos frases: qué "
    "preparaste y qué conviene revisar, sin copiar el contenido. El sistema lo convierte "
    "en PDF y lo guarda en Documentos por su cuenta; no pidas al docente que lo copie ni "
    "que lo guarde. Si sólo conversas, orientas, preguntas, explicas o respondes una "
    "duda, «documento» es null y «mensaje» lleva la respuesta completa, aunque sea larga "
    "o tenga lista: «¿cómo explico…?», «dame ideas para…», «¿qué me recomiendas?» son "
    "conversación. Es material sólo si pide hacer, preparar, redactar o cambiar algo para "
    "su clase, su planeación, las familias o la dirección."
)

# El contenido se convierte a PDF desde Markdown; LaTeX no se ve bien.
FORMAT_RULE = (
    "Usa Markdown sencillo: títulos con #, listas, negritas y tablas cuando ayuden. "
    "Escribe las fracciones y operaciones como texto (1/2, 3 × 4, 6 ÷ 2, ___ para "
    "un espacio en blanco), nunca con LaTeX ni con \\( \\)."
)

REPLY_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "mensaje": {"type": "string"},
        "documento": {
            "anyOf": [
                {
                    "type": "object",
                    "properties": {
                        "titulo": {"type": "string"},
                        "contenido": {"type": "string"},
                    },
                    "required": ["titulo", "contenido"],
                    "additionalProperties": False,
                },
                {"type": "null"},
            ]
        },
    },
    "required": ["mensaje", "documento"],
    "additionalProperties": False,
}


def _reply_schema(
    grade: int | None,
    sheets: int | None = None,
    instrument: bool = False,
    game: bool = False,
) -> dict[str, Any]:
    """Al planear, el documento lleva los PDA; con hojas, instrumento o juego, sus datos."""
    if grade is None and sheets is None and not instrument and not game:
        return REPLY_SCHEMA
    schema = deepcopy(REPLY_SCHEMA)
    document = schema["properties"]["documento"]["anyOf"][0]
    fields: dict[str, Any] = {"titulo": {"type": "string"}}
    if grade is not None:
        fields["pda"] = {
            "type": "array",
            "items": {"type": "string", "enum": pda_keys(grade)},
            "maxItems": MAX_PDAS,
        }
    if sheets is not None:
        # Antes del contenido: así las sesiones citan hojas que ya existen.
        fields["hojas"], schema["$defs"] = sheets_schema(sheets)
    if instrument:
        fields["instrumento"], defs = instrument_schema()
        schema["$defs"] = {**schema.get("$defs", {}), **defs}
    if game:
        fields["juego"], defs = game_schema()
        schema["$defs"] = {**schema.get("$defs", {}), **defs}
    fields["contenido"] = {"type": "string"}
    document["properties"] = fields
    document["required"] = list(fields)
    return schema


def build_agent_instructions(context: AgentPromptContext) -> str:
    """Build clean, role-specific instructions that prevent cross-subject clutter."""
    if context.agent_kind == "orchestrator":
        lines = [
            (
                f"Eres Luna, la asistente pedagógica de Acenta para el grupo "
                f"{context.grade} de la escuela {context.school_name} (turno {context.shift})."
            ),
            (
                "Tu función es apoyar al docente con visión panorámica del grupo: organizar la semana, "
                "coordinar actividades entre asignaturas, priorizar pendientes y responder cualquier duda "
                "pedagógica de forma directa."
            ),
            (
                "Recibes resúmenes compactos de cada asignatura trabajada recientemente "
                "para mantener el contexto limpio y ágil."
            ),
            "Reglas estrictas:",
            "1) Responde en español claro, cercano y práctico para docentes de educación básica en México.",
            "2) Usa únicamente el contexto proporcionado; nunca afirmes haber leído archivos que no fueron compartidos ni inventes citas oficiales.",
            (
                "3) Nunca menciones 'orquestador', 'agentes internos' ni pidas al docente cambiar de chat "
                "o elegir otra materia manualmente; resuelve siempre desde esta misma conversación."
            ),
            (
                "4) Si el docente pide planear la semana, cruzar dos o más materias, revisar el avance general "
                "del grupo o tomar decisiones de organización, apóyate en los resúmenes por asignatura."
            ),
            NO_SIMULATED_ACTIONS_RULE,
            DOCUMENT_RULE,
            FORMAT_RULE,
        ]
        if context.subject_digests:
            lines.append("")
            lines.append(
                f"Resumen compacto de materias trabajadas en {context.school_name} ({context.grade}):"
            )
            for item in context.subject_digests[:15]:
                if item.turn_count > 0 and item.digest:
                    summary_piece = f"{item.turn_count} turnos · {item.digest}"
                elif item.summary_topic:
                    summary_piece = f"Tema activo: {item.summary_topic}"
                else:
                    summary_piece = "Sin actividad reciente"
                annex_piece = (
                    f" · Anexos recientes: {', '.join(item.recent_annexes[:3])}"
                    if item.recent_annexes
                    else ""
                )
                lines.append(f"- {item.subject_name}: {summary_piece}{annex_piece}")
        if context.other_schools:
            lines.append("")
            lines.append(
                "Otras escuelas del docente (referencia breve): "
                + "; ".join(context.other_schools[:8])
            )
        return "\n".join(lines)

    subject_label = context.subject_name or "la asignatura"
    lines = [
        (
            f"Eres Luna, asistente pedagógica enfocada en {subject_label} para {context.grade} "
            f"en la escuela {context.school_name} (turno {context.shift})."
        ),
        (
            f"Concéntrate en {subject_label} y este grado, entregando propuestas concretas, "
            "alineadas a educación básica en México y listas para usar en clase."
        ),
        "Reglas estrictas:",
        "1) Responde en español claro, ordenado y práctico para docentes de educación básica en México.",
        "2) No inventes citas oficiales ni afirmes haber leído documentos o archivos ausentes.",
        (
            "3) Nunca menciones 'orquestador', 'agentes internos' ni pidas al docente cambiar de chat "
            "o seleccionar otra materia manualmente."
        ),
        NO_SIMULATED_ACTIONS_RULE,
        DOCUMENT_RULE,
        FORMAT_RULE,
    ]
    if context.orchestrator_brief:
        lines.append("")
        lines.append(
            f"Contexto general reciente del grupo ({context.school_name}): {context.orchestrator_brief}"
        )
    if context.recent_subject_annexes:
        lines.append("")
        lines.append(
            f"Anexos recientes de {subject_label}: "
            + ", ".join(context.recent_subject_annexes[:5])
        )
    return "\n".join(lines)


def _collapse_whitespace(text: str) -> str:
    return re.sub(r"\s+", " ", text).strip()


def build_compact_digest(user_text: str, assistant_text: str) -> tuple[str, str]:
    """Produce a tiny, bounded (topic, digest) pair without an extra LLM call."""
    clean_user = _collapse_whitespace(user_text)
    topic = clean_user[:115].rstrip(" ,;:-")
    if len(clean_user) > 115:
        topic = topic + "…"

    # Pick the first meaningful sentence/line from Luna's answer for compact status.
    first_lines = [
        _collapse_whitespace(line.lstrip("-*•#0123456789. "))
        for line in assistant_text.splitlines()
        if line.strip()
    ]
    takeaway = first_lines[0] if first_lines else ""
    if len(takeaway) > 170:
        takeaway = takeaway[:167].rstrip(" ,;:-") + "…"

    if takeaway:
        digest = f"Tema: {topic} — {takeaway}"
    else:
        digest = f"Tema: {topic}"
    if len(digest) > 360:
        digest = digest[:357].rstrip(" ,;:-") + "…"
    return topic[:160], digest[:400]


def _fold(text: str) -> str:
    normalized = unicodedata.normalize("NFKD", text.lower())
    return "".join(ch for ch in normalized if not unicodedata.combining(ch))


_GENERAL_COORDINATION_RE = re.compile(
    r"\b("
    r"como vamos|organiza la semana|plan semanal|planeacion semanal|horario|"
    r"todas las materias|varias materias|cruzar materias|coordinar|consejo tecnico|"
    r"proyecto escolar|junta de padres|avances del grupo|resumen general|"
    r"resumen de la semana|esta semana"
    r")\b"
)

_CANONICAL_SUBJECTS: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    (
        "mat",
        "Matemáticas",
        (
            "matematicas",
            "matematica",
            "fraccion",
            "fracciones",
            "multiplicacion",
            "multiplicaciones",
            "division",
            "divisiones",
            "sumas",
            "restas",
            "geometria",
            "ecuacion",
            "ecuaciones",
            "decimales",
            "porcentaje",
            "porcentajes",
            "perimetro",
            "angulos",
            "tablas de multiplicar",
            "regletas",
            "cuisenaire",
            "calculo mental",
            "numeros romanos",
            "probabilidad",
            "algebra",
        ),
    ),
    (
        "esp",
        "Español",
        (
            "espanol",
            "lenguajes",
            "comprension lectora",
            "lectura",
            "ortografia",
            "cuento",
            "cuentos",
            "fabula",
            "fabulas",
            "leyenda",
            "leyendas",
            "poema",
            "poemas",
            "verbo",
            "verbos",
            "sustantivo",
            "sustantivos",
            "adjetivo",
            "adjetivos",
            "sinonimos",
            "antonimos",
            "acentuacion",
            "silabas",
            "redaccion",
            "ensayo",
            "gramatica",
            "puntuacion",
            "dictado",
        ),
    ),
    (
        "cie",
        "Ciencias Naturales",
        (
            "ciencias naturales",
            "ciencias",
            "saberes y pensamiento cientifico",
            "fotosintesis",
            "ecosistema",
            "ecosistemas",
            "cuerpo humano",
            "sistema solar",
            "ciclo del agua",
            "celula",
            "celulas",
            "cadena alimenticia",
            "electricidad",
            "magnetismo",
            "estados de la materia",
            "experimento",
            "aparato digestivo",
            "sistema nervioso",
            "biodiversidad",
            "medio ambiente",
            "planetas",
            "nutricion",
        ),
    ),
    (
        "his",
        "Historia",
        (
            "historia",
            "independencia",
            "revolucion mexicana",
            "mesoamerica",
            "mayas",
            "aztecas",
            "mexicas",
            "olmecas",
            "conquista",
            "virreinato",
            "porfiriato",
            "linea del tiempo",
            "prehistoria",
            "civilizaciones",
            "constitucion de 1917",
        ),
    ),
    (
        "geo",
        "Geografía",
        (
            "geografia",
            "continentes",
            "relieve",
            "latitud",
            "longitud",
            "coordenadas",
            "mapa",
            "mapas",
            "atlas",
            "estados de mexico",
            "placas tectonicas",
            "volcanes",
            "regiones naturales",
        ),
    ),
    (
        "fce",
        "Formación Cívica y Ética",
        (
            "formacion civica",
            "civica y etica",
            "etica naturaleza",
            "derechos humanos",
            "derechos de los ninos",
            "democracia",
            "convivencia escolar",
            "bullying",
            "acoso escolar",
            "igualdad de genero",
            "ciudadania",
            "socioemocional",
        ),
    ),
    (
        "art",
        "Artes",
        (
            "artes",
            "pintura",
            "dibujo",
            "escultura",
            "colores primarios",
            "manualidad",
            "manualidades",
        ),
    ),
    (
        "ing",
        "Inglés",
        (
            "ingles",
            "english",
            "vocabulary",
            "vocabulario en ingles",
            "verbo to be",
            "present simple",
        ),
    ),
)


def classify_message_subject(
    user_text: str,
    subjects: list[tuple[str, str]],
    school_id: str,
) -> tuple[str, str] | None:
    """Automatically classify a teacher message to a single subject for isolated specialist routing.

    Returns (subject_id, subject_name) when the message clearly focuses on a single
    subject task (not a multi-subject or weekly coordination query), else None.
    """
    folded = _fold(user_text)
    if not folded.strip() or _GENERAL_COORDINATION_RE.search(folded):
        return None

    matches: dict[str, tuple[str, str]] = {}

    # 1. Explicit match against configured subjects for this school.
    for subject_id, subject_name in subjects:
        folded_name = _fold(subject_name).strip()
        if len(folded_name) >= 3 and re.search(
            rf"\b{re.escape(folded_name)}\b", folded
        ):
            matches[subject_id] = (subject_id, subject_name)

    # 2. Match against canonical SEP/NEM subject vocabulary and map to configured subject if present.
    by_folded_name = {
        _fold(sname).strip(): (sid, sname) for sid, sname in subjects if sname.strip()
    }
    for slug, canonical_name, keywords in _CANONICAL_SUBJECTS:
        if any(re.search(rf"\b{re.escape(kw)}\b", folded) for kw in keywords):
            folded_canonical = _fold(canonical_name)
            resolved = by_folded_name.get(folded_canonical)
            if resolved is None:
                # Also match partial configured names like "Ciencias" or "Conocimiento del Medio"
                for sid, sname in subjects:
                    fs = _fold(sname).strip()
                    if fs and (fs in folded_canonical or folded_canonical in fs):
                        resolved = (sid, sname)
                        break
            if resolved is None:
                resolved = (f"{school_id}-{slug}", canonical_name)
            matches[resolved[0]] = resolved

    if len(matches) == 1:
        return next(iter(matches.values()))
    return None


def detect_delegated_subject(
    user_text: str,
    assistant_text: str,
    subjects: list[tuple[str, str]],
) -> str | None:
    """When a general reply focuses on a single subject, return its subject_id for tagging."""
    if not subjects:
        return None
    combined = _fold(f"{user_text}\n{assistant_text}")
    matched: list[str] = []
    for subject_id, subject_name in subjects:
        folded_name = _fold(subject_name).strip()
        if not folded_name or len(folded_name) < 3:
            continue
        if re.search(rf"\b{re.escape(folded_name)}\b", combined):
            matched.append(subject_id)
    if len(matched) == 1:
        return matched[0]
    # If the user specifically mentioned one subject even if assistant referenced others:
    folded_user = _fold(user_text)
    user_matches = [
        sid
        for sid, sname in subjects
        if len(_fold(sname).strip()) >= 3
        and re.search(rf"\b{re.escape(_fold(sname).strip())}\b", folded_user)
    ]
    if len(user_matches) == 1:
        return user_matches[0]
    return None


def _estimate_cost(
    input_tokens: int | None, output_tokens: int | None
) -> Decimal | None:
    if input_tokens is None or output_tokens is None:
        return None
    if input_tokens < 0 or output_tokens < 0:
        return None
    input_rate, output_rate = (
        (Decimal("0.20"), Decimal("0.75"))
        if input_tokens > 272_000
        else (Decimal("0.10"), Decimal("0.50"))
    )
    return (
        Decimal(input_tokens) * input_rate + Decimal(output_tokens) * output_rate
    ) / Decimal(1_000_000)


def _extract_response_text(body: dict[str, Any]) -> str:
    output_text = body.get("output_text")
    if isinstance(output_text, str) and output_text.strip():
        return output_text.strip()
    items = body.get("output")
    if isinstance(items, list):
        chunks: list[str] = []
        for item in items:
            if not isinstance(item, dict) or item.get("type") != "message":
                continue
            for part in item.get("content", []):
                if not isinstance(part, dict):
                    continue
                if part.get("type") == "refusal":
                    raise AgentChatProviderError("chat_refusal", status=422)
                if part.get("type") == "output_text" and isinstance(
                    part.get("text"), str
                ):
                    text = part["text"].strip()
                    if text:
                        chunks.append(text)
        if chunks:
            return "\n\n".join(chunks)
    raise AgentChatProviderError("chat_invalid_response", status=502)


# Un material abre con su título, a lo más tras una línea «Aquí tienes:».
MATERIAL_START_RE = re.compile(r"\A\s*(?:[^\n#]*:[ \t]*\n\s*)?# +(\S[^\n]*)")
# PostgreSQL no guarda NUL ni sustitutos sueltos.
_UNSTORABLE_RE = re.compile("[\x00\ud800-\udfff]")


def _clean(value: str) -> str:
    return _UNSTORABLE_RE.sub("", value).strip()


def _delivered_message(title: str) -> str:
    return f"Preparé «{title}». Revísalo antes de usarlo con tu grupo."


def _is_list_of_sheets(value: Any) -> bool:
    return isinstance(value, list) and len(value) > 0


def _parse_reply(
    raw: str,
    grade: int | None = None,
    sheets: bool = False,
    instrument: bool = False,
    game: bool = False,
) -> tuple[str, ProductDocument | None]:
    """Separa el mensaje del material; sin mensaje ni material válidos es un error.

    `grade` es el del catálogo de PDA que se le ofreció al modelo, si se le ofreció.
    Con `sheets`, `instrument` o `game`, el contenido puede ir vacío si el documento los trae.
    """
    pdas: list[str] = []
    try:
        value = json.loads(raw)
        message = _clean(value["mensaje"])
        produced = value["documento"]
        document = None
        if produced is not None:
            title = _collapse_whitespace(_clean(produced["titulo"]))[:120]
            markdown = _clean(produced["contenido"])
            pdas = [str(key) for key in produced.get("pda") or []]
            if markdown:
                document = ProductDocument(title or "Material de Luna", markdown)
            elif instrument and isinstance(produced.get("instrumento"), dict):
                if not message or len(message) > 1200:
                    message = _delivered_message(title or "Instrumento de evaluación")
            elif game and isinstance(produced.get("juego"), dict):
                if not message or len(message) > 1200:
                    message = _delivered_message(title or "Juego")
            elif not (sheets and _is_list_of_sheets(produced.get("hojas"))):
                raise ValueError("documento vacío")
            elif not message or len(message) > 1200:
                message = _delivered_message(title or "Hoja de trabajo")
    except (AttributeError, KeyError, TypeError, ValueError):
        raise AgentChatProviderError("chat_invalid_response", status=502) from None
    if document is None:
        # El modelo a veces escribe el material en el mensaje: igual se entrega en PDF.
        heading = MATERIAL_START_RE.match(message)
        if heading and len(message) >= 700:
            title = heading.group(1).strip("#*_ ")[:120] or "Material de Luna"
            document = ProductDocument(title, message)
            message = _delivered_message(title)
    elif not message or len(message) > 1200:
        message = _delivered_message(document.title)
    if grade is not None:
        message = cite_by_number(message, pdas, grade)
        if document is not None:
            filled = fill_pdas(document.markdown, pdas, grade)
            document = replace(document, markdown=filled)
    if document is not None and len(document.markdown) > MAX_DOCUMENT_CHARS:
        # Recortarlo entregaría un material a medias sin decirlo.
        raise AgentChatProviderError("chat_incomplete", status=502)
    if not message:
        raise AgentChatProviderError("chat_invalid_response", status=502)
    return message[:16000], document


@dataclass(frozen=True)
class _Attempt:
    """Una respuesta del modelo ya leída, con lo que sí se pudo armar."""

    text: str
    document: ProductDocument | None
    title: str
    sheets: tuple[ProductSheet, ...] = ()
    failures: tuple[str, ...] = ()
    instrument: Instrument | None = None
    # Motivo y nombre («rúbrica») del instrumento que venía y no se pudo armar.
    instrument_failure: str = ""
    instrument_kind: str = ""
    game: Game | None = None
    game_failure: str = ""
    # «el memorama», «la lotería»…
    game_name: str = ""

    @property
    def asked(self) -> int:
        return len(self.sheets) + len(self.failures)


_KINDS = {"rubrica": "rúbrica", "cotejo": "lista de cotejo"}
_GAMES = {
    "memorama": "el memorama",
    "loteria": "la lotería",
    "sopa": "la sopa de letras",
}


def _read_attempt(
    raw: str,
    grade: int | None,
    sheet_grade: int | None,
    instrument: bool = False,
    game: bool | None = None,
) -> _Attempt:
    """`game` es None si no se ofreció; si se ofreció, si la sopa va chica."""
    text, document = _parse_reply(
        raw, grade, sheet_grade is not None, instrument, game is not None
    )
    value = json.loads(raw)["documento"] or {}
    written = value.get("hojas") if sheet_grade is not None else None
    built: list[ProductSheet] = []
    failures: list[str] = []
    for item in (written if isinstance(written, list) else [])[:MAX_SHEETS]:
        try:
            built.append(build_sheet(item, sheet_grade))
        except Exception as error:
            # Un fallo del dibujante tampoco tumba el turno que el modelo ya cobró.
            reason = (
                str(error) if isinstance(error, SheetError) else "No se pudo dibujar."
            )
            name = item.get("titulo") if isinstance(item, dict) else None
            failures.append(f"«{_clean(str(name or 'sin título'))[:80]}»: {reason}")
    made, failure, kind = None, "", ""
    given = value.get("instrumento") if instrument else None
    if given is not None:
        tipo = given.get("tipo") if isinstance(given, dict) else None
        kind = _KINDS.get(str(tipo), "rúbrica o lista de cotejo")
        try:
            made = build_instrument(given)
        except Exception as error:
            failure = (
                str(error)
                if isinstance(error, InstrumentError)
                else "No se pudo dibujar."
            )
    played, game_failure, game_name = None, "", ""
    wanted = value.get("juego") if game is not None else None
    if wanted is not None:
        tipo = wanted.get("tipo") if isinstance(wanted, dict) else None
        game_name = _GAMES.get(str(tipo), "el juego")
        try:
            played = build_game(wanted, early=game)
        except Exception as error:
            game_failure = (
                str(error) if isinstance(error, GameError) else "No se pudo dibujar."
            )
    title = document.title if document else ""
    if not title:
        title = _collapse_whitespace(_clean(str(value.get("titulo") or "")))[:120]
    if not title and built:
        title = built[0].title
    if not title and made:
        title = made.titulo
    if not title and played:
        title = played.titulo
    return _Attempt(
        text,
        document,
        title or ("Hoja de trabajo" if built or failures else "Material de Luna"),
        tuple(built),
        tuple(failures),
        made,
        failure,
        kind,
        played,
        game_failure,
        game_name,
    )


def _merge_attempts(first: _Attempt, second: _Attempt) -> _Attempt:
    """El reintento sólo suma: nunca borra lo que ya salió (material, hojas, instrumento, juego)."""
    if not first.failures:
        # Sólo faltaba el instrumento o el juego: lo demás se queda como salió.
        if first.instrument_failure and second.instrument is not None:
            first = replace(first, instrument=second.instrument, instrument_failure="")
        return _with_game(first, first, second, first.game or second.game)
    titles = {sheet.title for sheet in second.sheets}
    data = [sheet.worksheet for sheet in second.sheets]
    kept = [
        sheet
        for sheet in first.sheets
        if sheet.title not in titles and sheet.worksheet not in data
    ]
    sheets = (*kept, *second.sheets)
    if len(sheets) > first.asked:
        sheets = second.sheets
    # Lo que falló en el segundo pero ya había salido en el primero no falta.
    failures = tuple(
        failure
        for failure in second.failures
        if not any(failure.startswith(f"«{sheet.title}»") for sheet in sheets)
    )
    old, new = first.document, second.document
    if old and (new is None or len(new.markdown) < len(old.markdown) / 2):
        # Sin material, o con un «Igual que antes.»: vale el completo.
        base = replace(first, sheets=sheets, failures=failures)
        made = first.instrument or second.instrument
        played = first.game or second.game
    else:
        title = second.title if new or second.sheets else first.title
        base = replace(second, title=title, sheets=sheets, failures=failures)
        made = second.instrument or first.instrument
        played = second.game or first.game
    base = replace(
        base,
        instrument=made,
        instrument_kind=first.instrument_kind or second.instrument_kind,
    )
    return _with_game(base, first, second, played)


def _with_game(
    base: _Attempt, first: _Attempt, second: _Attempt, played: Game | None
) -> _Attempt:
    """El juego que quedó o, si falló en cualquiera de los dos intentos, su aviso."""
    return replace(
        base,
        game=played,
        game_failure="" if played else first.game_failure or second.game_failure,
        game_name=first.game_name or second.game_name,
    )


def _retry_request(
    failures: tuple[str, ...], instrument_failure: str = "", game_failure: str = ""
) -> str:
    parts = []
    wanted = ["el material", "todas las hojas"]
    if failures:
        parts.append(
            "El sistema no pudo armar estas hojas:\n"
            + "\n".join(f"- {failure}" for failure in failures)
        )
    if instrument_failure:
        parts.append(
            f"El sistema no pudo armar el instrumento:\n- {instrument_failure}"
        )
        wanted.append("el instrumento")
    if game_failure:
        parts.append(f"El sistema no pudo armar el juego:\n- {game_failure}")
        wanted.append("el juego")
    return (
        "\n".join(parts)
        + "\nCorrige y devuelve la respuesta completa otra vez, con "
        + f"{', '.join(wanted[:-1])} y {wanted[-1]}"
        + ". No menciones este aviso."
    )


def _final_text(
    attempt: _Attempt,
    lost: int,
    lost_instrument: bool = False,
    lost_game: bool = False,
) -> str:
    """Si algo no salió lo dice el código: nunca se afirma que está listo."""
    text = attempt.text
    if lost or lost_instrument or lost_game:
        sheets = "La hoja con dibujos" if not attempt.sheets else "Una de las hojas"
        instrument = f"la {attempt.instrument_kind}"
        delivered = (
            attempt.document or attempt.sheets or attempt.instrument or attempt.game
        )
        if not delivered:
            if not (lost_instrument or lost_game):
                return (
                    "No me salió la hoja. Pídemela de nuevo y dime el tema y qué "
                    "quieres que hagan."
                )
            names = [
                name
                for name, missing in (
                    ("la hoja", lost),
                    (instrument, lost_instrument),
                    (attempt.game_name, lost_game),
                )
                if missing
            ]
            evaluate = " y qué quieres evaluar" if lost_instrument else ""
            return (
                f"No me salió {' ni '.join(names)}. Pídemelo de nuevo y dime el tema"
                f"{evaluate}."
            )
        names = [
            name
            for name, missing in (
                (sheets, lost),
                (instrument, lost_instrument),
                (attempt.game_name, lost_game),
            )
            if missing
        ]
        names[0] = names[0][0].upper() + names[0][1:]
        # «el memorama» es el único masculino.
        masculine = any(name.lower().startswith("el ") for name in names)
        if len(names) > 1:
            missing = (
                f"{', '.join(names[:-1])} y {names[-1]} no salieron; "
                f"pídeme{'los' if masculine else 'las'}"
            )
        else:
            missing = f"{names[0]} no salió; pídeme{'lo' if masculine else 'la'}"
        text = (
            f"Preparé «{attempt.title}». {missing} de nuevo. "
            "Revisa lo demás antes de usarlo."
        )
    if any(
        e.tipo == "problema" for s in attempt.sheets for e in s.worksheet.ejercicios
    ):
        text += " Revisa la respuesta del problema en la hoja de respuestas."
    return text[:16000]


def _add_usage(first: AgentChatReply, second: AgentChatReply | None) -> AgentChatReply:
    if second is None:
        return first

    def total(a, b):
        return None if a is None and b is None else (a or 0) + (b or 0)

    return replace(
        first,
        input_tokens=total(first.input_tokens, second.input_tokens),
        output_tokens=total(first.output_tokens, second.output_tokens),
        estimated_cost_usd=total(first.estimated_cost_usd, second.estimated_cost_usd),
    )


class OpenAIAgentChatProvider:
    """Calls OpenAI Responses API cleanly for multi-teacher Orchestrator/Subject chats."""

    def __init__(
        self,
        *,
        api_key: str,
        model: str = DEFAULT_CHAT_MODEL,
        base_url: str = DEFAULT_OPENAI_BASE_URL,
        scope_budget_usd: Decimal = DEFAULT_SCOPE_BUDGET_USD,
        transport=None,
    ):
        self._api_key = api_key.strip()
        self._model = model.strip() or DEFAULT_CHAT_MODEL
        self._base_url = base_url.rstrip("/")
        self._scope_budget_usd = scope_budget_usd
        self._transport = transport

    @property
    def is_configured(self) -> bool:
        return bool(self._api_key)

    @property
    def model_name(self) -> str:
        return self._model

    @property
    def scope_budget_usd(self) -> Decimal:
        return self._scope_budget_usd

    def build_payload(
        self,
        *,
        context: AgentPromptContext,
        messages: list[dict[str, str]],
    ) -> dict[str, Any]:
        prepared_messages = [dict(m) for m in messages]
        if context.context_notes.strip() and prepared_messages:
            prepared_messages[0] = {
                **prepared_messages[0],
                "content": (
                    "Notas de contexto del docente:\n"
                    + context.context_notes.strip()
                    + "\n\nMensaje:\n"
                    + prepared_messages[0]["content"]
                ),
            }
        instructions = build_agent_instructions(context)
        if wants_planning(messages):
            instructions += "\n\n" + planning_rules(
                primary_grade(context.grade, context.school_name),
                context.student_count,
            )
        sheet_grade = worksheet_grade(context.grade, context.school_name, messages)
        if sheet_grade is not None:
            instructions += "\n\n" + worksheet_instructions(sheet_grade)
        instrument = offers_instrument(context.grade, context.school_name, messages)
        if instrument:
            instructions += "\n\n" + instrument_instructions(
                primary_grade(context.grade, context.school_name)
            )
        game = wants_game(messages)
        if game:
            instructions += "\n\n" + game_instructions(
                early_grade(context.grade, context.school_name)
            )
        payload: dict[str, Any] = {
            "model": self._model,
            "instructions": instructions,
            "input": prepared_messages,
            "text": {
                "format": {
                    "type": "json_schema",
                    "name": "respuesta_luna",
                    "strict": True,
                    "schema": _reply_schema(
                        catalog_grade(context.grade, context.school_name, messages),
                        sheet_grade,
                        instrument,
                        game,
                    ),
                }
            },
            "max_output_tokens": MAX_OUTPUT_TOKENS,
            "store": False,
        }
        if self._model.startswith(("gpt-5", "gpt-6")):
            payload["reasoning"] = {"effort": "none"}
        return payload

    def _post(
        self, payload: dict[str, Any], timeout: tuple[int, int] = REQUEST_TIMEOUT
    ) -> tuple[int, bytes]:
        url = f"{self._base_url}/responses"
        if self._transport is not None:
            return self._transport(url, payload)
        try:
            response = requests.post(
                url,
                json=payload,
                headers={
                    "Authorization": f"Bearer {self._api_key}",
                    "Content-Type": "application/json",
                    "Accept": "application/json",
                },
                timeout=timeout,
            )
            return response.status_code, response.content[: MAX_RESPONSE_BYTES + 1]
        except requests.Timeout:
            raise AgentChatProviderError("chat_timeout", status=504) from None
        except requests.RequestException:
            raise AgentChatProviderError("chat_transport_error", status=502) from None

    def generate(
        self,
        *,
        context: AgentPromptContext,
        messages: list[dict[str, str]],
    ) -> AgentChatReply:
        started = time.monotonic()
        payload = self.build_payload(context=context, messages=messages)
        body, reply = self._completed(payload)
        grade = catalog_grade(context.grade, context.school_name, messages)
        sheet_grade = worksheet_grade(context.grade, context.school_name, messages)
        instrument = offers_instrument(context.grade, context.school_name, messages)
        game = (
            early_grade(context.grade, context.school_name)
            if wants_game(messages)
            else None
        )
        try:
            raw = _extract_response_text(body)
            first = _read_attempt(raw, grade, sheet_grade, instrument, game)
        except AgentChatProviderError as error:
            error.reply = reply
            raise

        chosen, retried = first, False
        seconds = int(REQUEST_TIMEOUT[1] - (time.monotonic() - started))
        remaining = context.remaining_budget_usd
        if (
            (first.failures or first.instrument_failure or first.game_failure)
            and seconds >= MIN_RETRY_SECONDS
            and (remaining is None or (reply.estimated_cost_usd or 0) < remaining)
        ):
            retried = True
            again = {
                **payload,
                "input": [
                    *payload["input"],
                    {"role": "assistant", "content": raw},
                    {
                        "role": "user",
                        "content": _retry_request(
                            first.failures,
                            first.instrument_failure,
                            first.game_failure,
                        ),
                    },
                ],
            }
            second_usage: AgentChatReply | None = None
            try:
                body, second_usage = self._completed(
                    again, (REQUEST_TIMEOUT[0], seconds)
                )
                second = _read_attempt(
                    _extract_response_text(body),
                    grade,
                    sheet_grade,
                    instrument,
                    game,
                )
                chosen = _merge_attempts(first, second)
            except AgentChatProviderError as error:
                # Se entrega lo del primer intento; lo cobrado de éste también cuenta.
                second_usage = second_usage or error.reply
            reply = _add_usage(reply, second_usage)

        lost = max(len(chosen.failures), first.asked - len(chosen.sheets))
        lost_instrument = bool(first.instrument_failure) and chosen.instrument is None
        lost_game = bool(chosen.game_failure)
        sheets = chosen.sheets
        if chosen.document is None and not asks_several_sheets(messages):
            # Con material, las sesiones citan cada hoja por su título: no se unen.
            sheets = join_sheets(sheets, chosen.title)
            if len(sheets) < len(chosen.sheets):
                # El mensaje de la IA podía anunciar más hojas de las que se entregan.
                chosen = replace(chosen, text=_delivered_message(chosen.title))
        return replace(
            reply,
            text=_final_text(chosen, lost, lost_instrument, lost_game),
            document=chosen.document,
            sheets=sheets,
            sheets_title=chosen.title,
            instrument=chosen.instrument,
            game=chosen.game,
            retried=retried,
        )

    def decide(
        self, *, text: str, instructions: str, tools: list[dict[str, Any]]
    ) -> tuple[str, Any, AgentChatReply]:
        """Función elegida, sus argumentos sin validar y el consumo (spec 0023)."""
        payload: dict[str, Any] = {
            "model": self._model,
            "instructions": instructions,
            "input": [{"role": "user", "content": text}],
            "tools": tools,
            "tool_choice": "required",
            "parallel_tool_calls": False,
            "max_output_tokens": 800,
            "store": False,
        }
        if self._model.startswith(("gpt-5", "gpt-6")):
            payload["reasoning"] = {"effort": "none"}
        body, reply = self._completed(payload, DECISION_TIMEOUT)
        output = body.get("output")
        for item in output if isinstance(output, list) else []:
            if isinstance(item, dict) and item.get("type") == "function_call":
                try:
                    return str(item["name"]), json.loads(item["arguments"]), reply
                except (KeyError, TypeError, ValueError):
                    break
        error = AgentChatProviderError("chat_invalid_response", status=502)
        error.reply = reply
        raise error

    def _completed(
        self, payload: dict[str, Any], timeout: tuple[int, int] = REQUEST_TIMEOUT
    ) -> tuple[dict[str, Any], AgentChatReply]:
        """Respuesta terminada del modelo y su consumo, aún sin texto."""
        if not self._api_key:
            raise AgentChatProviderError("chat_unavailable", status=503)
        status, raw = self._post(payload, timeout)
        if status in (401, 403):
            raise AgentChatProviderError("chat_authentication_error", status=502)
        if status == 429:
            raise AgentChatProviderError("chat_rate_limited", status=429)
        if status == 400:
            raise AgentChatProviderError("chat_rejected", status=502)
        if status != 200:
            raise AgentChatProviderError("chat_http_error", status=502)
        if len(raw) > MAX_RESPONSE_BYTES:
            raise AgentChatProviderError("chat_response_too_large", status=502)
        try:
            body = json.loads(raw.decode("utf-8"))
        except (ValueError, UnicodeError):
            raise AgentChatProviderError("chat_invalid_json", status=502) from None
        if not isinstance(body, dict):
            raise AgentChatProviderError("chat_incomplete", status=502)
        usage = body.get("usage") if isinstance(body.get("usage"), dict) else {}
        raw_in = usage.get("input_tokens")
        raw_out = usage.get("output_tokens")
        input_tokens = raw_in if type(raw_in) is int and raw_in >= 0 else None
        output_tokens = raw_out if type(raw_out) is int and raw_out >= 0 else None
        returned_model = body.get("model")
        model_label = (
            returned_model.strip()[:128]
            if isinstance(returned_model, str) and returned_model.strip()
            else self._model
        )
        reply = AgentChatReply(
            text="",
            model=model_label,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            estimated_cost_usd=_estimate_cost(input_tokens, output_tokens),
        )
        if body.get("status") != "completed":
            error = AgentChatProviderError("chat_incomplete", status=502)
            error.reply = reply
            raise error
        return body, reply


class UnconfiguredAgentChatProvider:
    """Explicit fail-closed runtime provider when AULALISTA_OPENAI_CHAT_ENABLED != true."""

    def __init__(
        self,
        model: str = DEFAULT_CHAT_MODEL,
        scope_budget_usd: Decimal = DEFAULT_SCOPE_BUDGET_USD,
    ):
        self._model = model
        self._scope_budget_usd = scope_budget_usd

    @property
    def is_configured(self) -> bool:
        return False

    @property
    def model_name(self) -> str:
        return self._model

    @property
    def scope_budget_usd(self) -> Decimal:
        return self._scope_budget_usd

    def generate(
        self,
        *,
        context: AgentPromptContext,
        messages: list[dict[str, str]],
    ) -> AgentChatReply:
        raise AgentChatProviderError("chat_unavailable", status=503)


class FakeAgentChatProvider:
    """Deterministic local/CI provider for multi-agent unit and E2E verification."""

    def __init__(
        self,
        *,
        model: str = "fake-luna-agent",
        scope_budget_usd: Decimal = DEFAULT_SCOPE_BUDGET_USD,
    ):
        self._model = model
        self._scope_budget_usd = scope_budget_usd
        self.calls: list[tuple[AgentPromptContext, list[dict[str, str]]]] = []
        # Texto recibido → (acción, argumentos); lo demás no está disponible.
        self.decisions: dict[str, tuple[str, dict[str, Any]]] = {}
        self.decision_calls: list[str] = []

    @property
    def is_configured(self) -> bool:
        return True

    @property
    def model_name(self) -> str:
        return self._model

    @property
    def scope_budget_usd(self) -> Decimal:
        return self._scope_budget_usd

    def decide(
        self, *, text: str, instructions: str, tools: list[dict[str, Any]]
    ) -> tuple[str, Any, AgentChatReply]:
        self.decision_calls.append(text)
        if text not in self.decisions:
            raise AgentChatProviderError("chat_unavailable", status=503)
        name, arguments = self.decisions[text]
        return (
            name,
            arguments,
            AgentChatReply(
                text="",
                model=self._model,
                input_tokens=600,
                output_tokens=40,
                estimated_cost_usd=Decimal("0.000080"),
            ),
        )

    def generate(
        self,
        *,
        context: AgentPromptContext,
        messages: list[dict[str, str]],
    ) -> AgentChatReply:
        self.calls.append((context, [dict(m) for m in messages]))
        last_user = messages[-1]["content"] if messages else ""
        if context.agent_kind == "orchestrator":
            active = [
                d.subject_name for d in context.subject_digests if d.turn_count > 0
            ]
            digest_note = (
                f" Tengo el resumen compacto de: {', '.join(active)}."
                if active
                else " Aún no hay actividad registrada por materia."
            )
            reply = (
                f"[Luna · {context.school_name} {context.grade}] "
                f"Recibido: {last_user}.{digest_note}"
            )
        else:
            reply = (
                f"[Luna · {context.subject_name} · {context.school_name} {context.grade}] "
                f"Propuesta enfocada en {context.subject_name} para: {last_user}."
            )
        document = None
        if "planeación" in last_user.lower():
            document = ProductDocument(
                title="Planeación de prueba",
                markdown=(
                    f"# Planeación de prueba\n\nPedido: {last_user}\n\n"
                    "## Inicio\n\n1. Recupera saberes previos.\n\n"
                    "| Momento | Tiempo |\n| --- | --- |\n| Inicio | 10 min |\n"
                ),
            )
        return AgentChatReply(
            text=reply,
            model=self._model,
            input_tokens=120,
            output_tokens=64,
            estimated_cost_usd=Decimal("0.000044"),
            document=document,
        )


def _parse_budget(raw: str | None) -> Decimal:
    if not raw:
        return DEFAULT_SCOPE_BUDGET_USD
    try:
        value = Decimal(raw.strip())
    except InvalidOperation:
        return DEFAULT_SCOPE_BUDGET_USD
    if not value.is_finite() or value <= 0:
        return DEFAULT_SCOPE_BUDGET_USD
    return value


def load_agent_chat_provider_from_env() -> AgentChatProvider:
    """Opt-in multi-teacher OpenAI chat provider; never reads OPENAI_API_KEY unless enabled."""
    if (
        os.environ.get("AULALISTA_OPENAI_CHAT_ENABLED", "false").strip().lower()
        != "true"
    ):
        return UnconfiguredAgentChatProvider()
    model = (
        os.environ.get("AULALISTA_OPENAI_CHAT_MODEL", "").strip()
        or os.environ.get("OPENAI_MODEL", DEFAULT_CHAT_MODEL).strip()
        or DEFAULT_CHAT_MODEL
    )
    budget = _parse_budget(os.environ.get("AULALISTA_CHAT_SCOPE_BUDGET_USD"))
    api_key = os.environ.get("OPENAI_API_KEY", "").strip()
    if not api_key:
        return UnconfiguredAgentChatProvider(model=model, scope_budget_usd=budget)
    base_url = (
        os.environ.get("OPENAI_BASE_URL", DEFAULT_OPENAI_BASE_URL).strip()
        or DEFAULT_OPENAI_BASE_URL
    )
    return OpenAIAgentChatProvider(
        api_key=api_key,
        model=model,
        base_url=base_url,
        scope_budget_usd=budget,
    )
