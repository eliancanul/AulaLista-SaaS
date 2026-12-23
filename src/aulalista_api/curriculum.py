"""Traceable SEP/NEM curricular catalog and per-school/subject teacher profiles."""

from __future__ import annotations

import json
from datetime import UTC, datetime
from functools import lru_cache
from importlib.resources import files
from uuid import UUID, uuid4

from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import (
    DateTime,
    ForeignKey,
    Index,
    String,
    Text,
    UniqueConstraint,
    func,
    or_,
    select,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Mapped, Session, mapped_column

from aulalista_api.database import Base
from aulalista_api.materials import MaterialError, authorize
from aulalista_api.school_groups import group_link_args, load_group, load_subject

NEM_EJES_ARTICULADORES: list[str] = [
    "Inclusión",
    "Pensamiento crítico",
    "Interculturalidad crítica",
    "Igualdad de género",
    "Vida saludable",
    "Apropiación de las culturas a través de la lectura y la escritura",
    "Artes y experiencias estéticas",
]

NEM_CAMPOS_FORMATIVOS: list[dict] = [
    {
        "id": "lenguajes",
        "name": "Lenguajes",
        "subjects": ["Español", "Inglés", "Artes", "Lectura"],
    },
    {
        "id": "saberes",
        "name": "Saberes y Pensamiento Científico",
        "subjects": [
            "Matemáticas",
            "Ciencias Naturales",
            "Física",
            "Biología",
            "Química",
        ],
    },
    {
        "id": "etica",
        "name": "Ética, Naturaleza y Sociedades",
        "subjects": [
            "Historia",
            "Geografía",
            "Formación Cívica y Ética",
            "Conocimiento del Medio",
        ],
    },
    {
        "id": "humano",
        "name": "De lo Humano y lo Comunitario",
        "subjects": [
            "Educación Socioemocional",
            "Educación Física",
            "Vida Saludable",
            "Tecnología",
        ],
    },
]

# Metodología que la SEP sugiere para cada campo, con sus momentos en orden. Es una guía:
# la docente puede cambiarla o combinarla.
NEM_METODOLOGIAS: list[dict] = [
    {
        "campo": "Lenguajes",
        "name": "Aprendizaje Basado en Proyectos Comunitarios",
        "structure": "3 fases y 11 momentos",
        "stages": [
            "Planeación: Identificación, Recuperación, Planificación",
            "Acción: Acercamiento, Comprensión y producción, Reconocimiento, Concreción",
            "Intervención: Integración, Difusión, Consideraciones, Avances",
        ],
        "product": "una obra, un texto o una expresión artística que atiende una situación del entorno",
    },
    {
        "campo": "Saberes y Pensamiento Científico",
        "name": "Aprendizaje Basado en Indagación con enfoque STEAM",
        "structure": "5 fases",
        "stages": [
            "Saberes previos e identificación de la problemática",
            "Diseño y desarrollo de la indagación",
            "Organización de las respuestas",
            "Presentación y aplicación de los resultados",
            "Metacognición",
        ],
        "product": "una solución o un prototipo que sale de investigar un fenómeno",
    },
    {
        "campo": "Ética, Naturaleza y Sociedades",
        "name": "Aprendizaje Basado en Problemas (ABP)",
        "structure": "6 momentos",
        "stages": [
            "Presentemos",
            "Recolectemos",
            "Formulemos el problema",
            "Organicemos la experiencia",
            "Vivamos la experiencia",
            "Resultados y análisis",
        ],
        "product": "una solución justificada a un reto social, histórico o ambiental visto desde varias perspectivas",
    },
    {
        "campo": "De lo Humano y lo Comunitario",
        "name": "Aprendizaje Servicio (AS)",
        "structure": "5 etapas",
        "stages": [
            "Punto de partida",
            "Lo que sé y lo que quiero saber",
            "Organicemos las actividades",
            "Creatividad en marcha",
            "Compartimos y evaluamos lo aprendido",
        ],
        "product": "una acción o un servicio directo para la escuela o la localidad",
    },
]

NEM_PHASES: list[dict] = [
    {"id": "Fase 3", "grades": ["1.º de primaria", "2.º de primaria"]},
    {"id": "Fase 4", "grades": ["3.º de primaria", "4.º de primaria"]},
    {"id": "Fase 5", "grades": ["5.º de primaria", "6.º de primaria"]},
    {
        "id": "Fase 6",
        "grades": ["1.º de secundaria", "2.º de secundaria", "3.º de secundaria"],
    },
]


@lru_cache(maxsize=1)
def official_pdas() -> tuple[dict, ...]:
    """PDA de primaria con el texto literal de los Programas Sintéticos de la SEP (2025).

    Cada elemento es un PDA de un grado; `title` es su Contenido y `page` la hoja del PDF.
    """
    raw = files("aulalista_api").joinpath("data/pda_primaria.json").read_text("utf-8")
    campos = {campo["id"]: campo["name"] for campo in NEM_CAMPOS_FORMATIVOS}
    return tuple(
        {
            "id": f"f{item['fase']}-{item['campo']}-{item['numero']:02}-{grade}-{n:02}",
            "code": f"{grade}.º · {item['numero']}.{n}",
            "phase": f"Fase {item['fase']}",
            "grade": int(grade),
            "campo_formativo": campos[item["campo"]],
            "title": item["contenido"],
            "description": text,
            "page": item["pagina"],
        }
        for item in json.loads(raw)["contenidos"]
        for grade, texts in item["pda"].items()
        for n, text in enumerate(texts, start=1)
    )


class CurricularProfile(Base):
    __tablename__ = "curricular_profile"
    __table_args__ = (
        UniqueConstraint(
            "scope_id",
            "school_id",
            "subject_id",
            name="uq_curricular_profile_scope_school_subject",
        ),
        Index("ix_curricular_profile_scope", "scope_id", "school_id"),
        *group_link_args("curricular_profile"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    scope_id: Mapped[UUID] = mapped_column(ForeignKey("personal_scope.id"))
    school_id: Mapped[str] = mapped_column(String(80))
    subject_id: Mapped[str] = mapped_column(String(80))
    # Enlace relacional de 0020: la API busca por `group_id` y `group_subject_id`
    # (nulo = perfil de todo el grupo). Los textos conviven hasta 0022 (spec 0018).
    group_id: Mapped[UUID | None] = mapped_column(nullable=True)
    group_subject_id: Mapped[UUID | None] = mapped_column(nullable=True)
    grade: Mapped[str] = mapped_column(String(60), default="")
    phase: Mapped[str] = mapped_column(String(32), default="")
    campo_formativo: Mapped[str] = mapped_column(String(100), default="")
    pdas: Mapped[list] = mapped_column(JSONB, default=list)
    ejes_articuladores: Mapped[list] = mapped_column(JSONB, default=list)
    notes: Mapped[str] = mapped_column(Text, default="")
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class PdaItemModel(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=64)
    code: str = Field(default="", max_length=32)
    title: str = Field(min_length=1, max_length=500)
    description: str = Field(default="", max_length=1000)


class CurricularProfileUpsertRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    grade: str = Field(default="", max_length=60)
    phase: str = Field(default="", max_length=32)
    campo_formativo: str = Field(default="", max_length=100)
    pdas: list[PdaItemModel] = Field(default_factory=list, max_length=12)
    ejes_articuladores: list[str] = Field(default_factory=list, max_length=7)
    notes: str = Field(default="", max_length=2000)


SCHOOL_LEVEL = "__school__"


def parse_subject_key(value: str) -> UUID | None:
    """`__school__` es el perfil de todo el grupo; si no, el UUID de su materia."""
    if value == SCHOOL_LEVEL:
        return None
    try:
        parsed = UUID(value)
    except ValueError:
        raise MaterialError(422, "invalid_request") from None
    if str(parsed) != value:
        raise MaterialError(422, "invalid_request")
    return parsed


def hint_ids(group: str | None, subject: str | None) -> tuple[UUID | None, UUID | None]:
    """Pista curricular opcional: IDs que no son UUID no aportan contexto."""
    try:
        group_id = UUID(group) if group else None
        subject_id = parse_subject_key(subject) if subject else None
    except (ValueError, MaterialError):
        return None, None
    return group_id, subject_id


def profile_document(row: CurricularProfile) -> dict:
    return {
        "id": str(row.id),
        "scope_id": str(row.scope_id),
        "group_id": str(row.group_id),
        "subject_id": (
            str(row.group_subject_id) if row.group_subject_id else SCHOOL_LEVEL
        ),
        "grade": row.grade,
        "phase": row.phase,
        "campo_formativo": row.campo_formativo,
        "pdas": list(row.pdas or []),
        "ejes_articuladores": list(row.ejes_articuladores or []),
        "notes": row.notes,
        "updated_at": row.updated_at.astimezone(UTC).isoformat(),
    }


def resolve_curricular_context_text(
    db: Session,
    scope_id: UUID,
    group_id: UUID,
    subject_id: UUID | None = None,
) -> str:
    """Build a compact traceable SEP/NEM curricular summary for prompt injection."""
    rows = db.scalars(
        select(CurricularProfile).where(
            CurricularProfile.scope_id == scope_id,
            CurricularProfile.group_id == group_id,
            or_(
                CurricularProfile.group_subject_id.is_(None),
                CurricularProfile.group_subject_id == subject_id,
            ),
        )
    ).all()
    by_sub = {r.group_subject_id: r for r in rows}
    chosen = by_sub.get(subject_id) or by_sub.get(None)
    if chosen is None:
        return ""
    parts: list[str] = []
    meta = " · ".join(
        p for p in [chosen.phase, chosen.grade, chosen.campo_formativo] if p
    )
    if meta:
        parts.append(f"Contexto curricular SEP/NEM: {meta}")
    if chosen.ejes_articuladores:
        parts.append("Ejes articuladores: " + ", ".join(chosen.ejes_articuladores[:7]))
    if chosen.pdas:
        pda_lines = [
            f"- [{p.get('code') or p.get('id')}] {p['title']}"
            + (f" PDA: {p['description']}" if p.get("description") else "")
            for p in chosen.pdas[:12]
            if isinstance(p, dict) and p.get("title")
        ]
        if pda_lines:
            parts.append("PDA seleccionados:\n" + "\n".join(pda_lines))
    if chosen.notes.strip():
        parts.append(f"Notas curriculares: {chosen.notes.strip()[:400]}")
    return "\n".join(parts)


class CurriculumService:
    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    def catalog(self, actor, scope_id: UUID, grade: int | None = None) -> dict:
        with Session(self.engine) as db:
            authorize(db, actor, scope_id)
        return {
            "phases": NEM_PHASES,
            "campos_formativos": NEM_CAMPOS_FORMATIVOS,
            "ejes_articuladores": NEM_EJES_ARTICULADORES,
            "pdas": [p for p in official_pdas() if grade in (None, p["grade"])],
        }

    def list_profiles(self, actor, scope_id: UUID) -> dict:
        with Session(self.engine) as db:
            authorize(db, actor, scope_id)
            rows = db.scalars(
                select(CurricularProfile)
                .where(CurricularProfile.scope_id == scope_id)
                .order_by(
                    CurricularProfile.group_id.asc(),
                    CurricularProfile.group_subject_id.asc().nulls_first(),
                )
            ).all()
            return {
                "scope_id": str(scope_id),
                "items": [profile_document(r) for r in rows],
            }

    def upsert_profile(
        self,
        actor,
        scope_id: UUID,
        group_id: UUID,
        subject_key: str,
        req: CurricularProfileUpsertRequest,
    ) -> dict:
        now = datetime.now(UTC)
        subject_id = parse_subject_key(subject_key)
        cleaned_ejes = [e.strip()[:100] for e in req.ejes_articuladores if e.strip()]
        pdas_data = [p.model_dump() for p in req.pdas]

        with Session(self.engine) as db:
            authorize(db, actor, scope_id)
            load_group(db, scope_id, group_id)
            if subject_id is not None:
                load_subject(db, scope_id, group_id, subject_id)
            row = db.scalar(
                select(CurricularProfile)
                .where(
                    CurricularProfile.scope_id == scope_id,
                    CurricularProfile.group_id == group_id,
                    CurricularProfile.group_subject_id.is_(None)
                    if subject_id is None
                    else CurricularProfile.group_subject_id == subject_id,
                )
                .with_for_update()
            )
            if row is None:
                # Los textos anteriores son NOT NULL hasta 0022; guardan los UUID.
                row = CurricularProfile(
                    id=uuid4(),
                    scope_id=scope_id,
                    school_id=str(group_id),
                    subject_id=str(subject_id) if subject_id else SCHOOL_LEVEL,
                    group_id=group_id,
                    group_subject_id=subject_id,
                    grade=req.grade.strip(),
                    phase=req.phase.strip(),
                    campo_formativo=req.campo_formativo.strip(),
                    pdas=pdas_data,
                    ejes_articuladores=cleaned_ejes,
                    notes=req.notes.strip(),
                    updated_at=now,
                )
                db.add(row)
            else:
                row.grade = req.grade.strip()
                row.phase = req.phase.strip()
                row.campo_formativo = req.campo_formativo.strip()
                row.pdas = pdas_data
                row.ejes_articuladores = cleaned_ejes
                row.notes = req.notes.strip()
                row.updated_at = now
            db.commit()
            db.refresh(row)
            return profile_document(row)
