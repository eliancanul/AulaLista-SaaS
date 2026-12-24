"""Durable multi-agent teacher chat service: Orchestrator -> Per-Subject Agents."""

from __future__ import annotations

import hashlib
import re
from collections.abc import Sequence
from dataclasses import replace
from datetime import UTC, datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID, uuid4, uuid5

from pydantic import BaseModel, ConfigDict, Field, StrictInt, field_validator
from sqlalchemy import (
    DateTime,
    ForeignKey,
    Index,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
    select,
    text,
)
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Mapped, Session, mapped_column

from aulalista_api.annexes import Annex
from aulalista_api.database import Base
from aulalista_api.documents import (
    TeacherDocument,
    add_generated_pdf,
    check_generated_pdf,
)
from aulalista_api.game import Loteria
from aulalista_api.game_rules import HISTORY_MARK as GAME_HISTORY_MARK
from aulalista_api.game_rules import SOURCE_MARK as GAME_SOURCE_MARK
from aulalista_api.game_rules import early_grade, game_label, game_source
from aulalista_api.group_records import Student
from aulalista_api.instrument import kind_label
from aulalista_api.instrument_rules import HISTORY_MARK as INSTRUMENT_HISTORY_MARK
from aulalista_api.instrument_rules import SOURCE_MARK as INSTRUMENT_SOURCE_MARK
from aulalista_api.instrument_rules import instrument_source
from aulalista_api.materials import MaterialError, authorize
from aulalista_api.openai_agent_chat import (
    MATERIAL_START_RE,
    AgentChatProvider,
    AgentChatProviderError,
    AgentChatReply,
    AgentPromptContext,
    ProductDocument,
    SubjectDigest,
    build_compact_digest,
    classify_message_subject,
    detect_delegated_subject,
    load_agent_chat_provider_from_env,
)
from aulalista_api.pdf_game import render_game_pdf
from aulalista_api.pdf_instrument import render_instrument_pdf
from aulalista_api.pdf_markdown import render_markdown_pdf
from aulalista_api.school_groups import (
    ClassGroup,
    GroupSubject,
    School,
    group_link_args,
    group_subjects,
    load_group,
    load_subject,
)
from aulalista_api.worksheet_rules import (
    HISTORY_MARK,
    SOURCE_MARK,
    merge_pdfs,
    sheets_source,
)

CHANNEL_KEY_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9:._-]{1,179}$")
MAX_ACTIVE_TURNS_IN_PROMPT = 18
MAX_TURNS_RETURNED = 60
MAX_DOCUMENTS_IN_PROMPT = 2


class AgentChatChannel(Base):
    __tablename__ = "agent_chat_channel"
    __table_args__ = (
        UniqueConstraint("scope_id", "channel_key", name="uq_agent_chat_scope_channel"),
        Index("ix_agent_chat_channel_scope_school", "scope_id", "school_id"),
        *group_link_args("agent_chat_channel"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    scope_id: Mapped[UUID] = mapped_column(ForeignKey("personal_scope.id"))
    actor_id: Mapped[UUID] = mapped_column(ForeignKey("principal.id"))
    channel_key: Mapped[str] = mapped_column(String(180))
    agent_kind: Mapped[str] = mapped_column(String(24))
    school_id: Mapped[str] = mapped_column(String(80))
    school_name: Mapped[str] = mapped_column(String(80))
    grade: Mapped[str] = mapped_column(String(40))
    shift: Mapped[str] = mapped_column(String(40), default="Matutino")
    subject_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    subject_name: Mapped[str | None] = mapped_column(String(80), nullable=True)
    # Enlace relacional de 0020: la búsqueda usa `channel_key` y estos UUID. Las
    # columnas de texto anteriores sólo conservan nombres hasta 0022 (spec 0018).
    group_id: Mapped[UUID | None] = mapped_column(nullable=True)
    group_subject_id: Mapped[UUID | None] = mapped_column(nullable=True)
    context_notes: Mapped[str] = mapped_column(Text, default="")
    through_turn: Mapped[int] = mapped_column(default=0)
    context_revision: Mapped[int] = mapped_column(default=0)
    summary_topic: Mapped[str] = mapped_column(String(160), default="")
    digest: Mapped[str] = mapped_column(String(400), default="")
    version: Mapped[int] = mapped_column(default=0)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AgentChatTurn(Base):
    __tablename__ = "agent_chat_turn"
    __table_args__ = (
        UniqueConstraint(
            "scope_id", "operation_id", name="uq_agent_chat_turn_operation"
        ),
        UniqueConstraint("channel_id", "number", name="uq_agent_chat_turn_number"),
        Index("ix_agent_chat_turn_channel_number", "channel_id", "number"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    channel_id: Mapped[UUID] = mapped_column(
        ForeignKey("agent_chat_channel.id", ondelete="CASCADE")
    )
    scope_id: Mapped[UUID] = mapped_column(ForeignKey("personal_scope.id"))
    actor_id: Mapped[UUID] = mapped_column(ForeignKey("principal.id"))
    operation_id: Mapped[UUID]
    number: Mapped[int]
    context_revision: Mapped[int] = mapped_column(default=0)
    user_text: Mapped[str] = mapped_column(Text)
    assistant_text: Mapped[str | None] = mapped_column(Text, nullable=True)
    state: Mapped[str] = mapped_column(String(24))
    error_code: Mapped[str | None] = mapped_column(String(120), nullable=True)
    model: Mapped[str | None] = mapped_column(String(128), nullable=True)
    input_tokens: Mapped[int | None] = mapped_column(nullable=True)
    output_tokens: Mapped[int | None] = mapped_column(nullable=True)
    estimated_cost_usd: Mapped[Decimal | None] = mapped_column(
        Numeric(18, 9), nullable=True
    )
    delegated_subject_id: Mapped[str | None] = mapped_column(String(80), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    finished_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )


def _validate_text(value: str, *, allow_empty: bool = False) -> str:
    if allow_empty and value == "":
        return value
    if not value.strip() or "\x00" in value or len(value.encode("utf-8")) > 8192:
        raise ValueError("invalid_text")
    return value


class AgentTurnRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str = Field(min_length=1, max_length=4096)
    expected_version: StrictInt = Field(default=0, ge=0, le=2_147_483_646)
    agent_kind: Literal["orchestrator", "subject"]
    group_id: UUID
    subject_id: UUID | None = None

    @field_validator("text")
    @classmethod
    def check_text(cls, value: str) -> str:
        return _validate_text(value)


class AgentContextRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    notes: str = Field(default="", max_length=4096)
    reset: bool = False
    agent_kind: Literal["orchestrator", "subject"]
    group_id: UUID
    subject_id: UUID | None = None

    @field_validator("notes")
    @classmethod
    def check_notes(cls, value: str) -> str:
        return _validate_text(value, allow_empty=True)


def _uuid(value: str) -> UUID:
    try:
        parsed = UUID(value)
    except ValueError:
        raise MaterialError(422, "invalid_channel_key") from None
    if str(parsed) != value:
        raise MaterialError(422, "invalid_channel_key")
    return parsed


def channel_key_for(group_id: UUID, subject_id: UUID | None) -> str:
    if subject_id is None:
        return f"orchestrator:{group_id}"
    return f"subject:{group_id}:{subject_id}"


def parse_channel_key(
    channel_key: str,
) -> tuple[Literal["orchestrator", "subject"], UUID, UUID | None]:
    """Sólo la forma canónica de 0020: `orchestrator:{grupo}` o `subject:{grupo}:{materia}`."""
    if not CHANNEL_KEY_RE.fullmatch(channel_key):
        raise MaterialError(422, "invalid_channel_key")
    kind, _, rest = channel_key.partition(":")
    if kind == "orchestrator":
        return "orchestrator", _uuid(rest), None
    if kind == "subject":
        group, _, subject = rest.partition(":")
        return "subject", _uuid(group), _uuid(subject)
    raise MaterialError(422, "invalid_channel_key")


def _with_title(document: ProductDocument) -> str:
    """El PDF toma su encabezado del primer título; si falta, se usa el del modelo."""
    if MATERIAL_START_RE.match(document.markdown):
        return document.markdown
    return f"# {document.title}\n\n{document.markdown}"


def _check_request_target(
    request, agent_kind: str, group_id: UUID, subject_id: UUID | None
) -> None:
    if (request.agent_kind, request.group_id) != (agent_kind, group_id):
        raise MaterialError(422, "channel_context_mismatch")
    if agent_kind == "subject" and request.subject_id != subject_id:
        raise MaterialError(422, "channel_context_mismatch")


class _Target:
    """Grupo, escuela y materia persistidos del ámbito; ajeno o inexistente es 404."""

    def __init__(
        self, session: Session, scope_id: UUID, group_id: UUID, subject_id
    ) -> None:
        self.group: ClassGroup = load_group(session, scope_id, group_id)
        self.school: School = session.get(School, self.group.school_id)
        self.subject: GroupSubject | None = (
            load_subject(session, scope_id, group_id, subject_id)
            if subject_id is not None
            else None
        )


def _channel_summary(channel: AgentChatChannel) -> dict:
    return {
        "id": str(channel.id),
        "channel_key": channel.channel_key,
        "agent_kind": channel.agent_kind,
        "group_id": str(channel.group_id),
        "subject_id": (
            str(channel.group_subject_id) if channel.group_subject_id else None
        ),
        "school_name": channel.school_name,
        "grade": channel.grade,
        "shift": channel.shift,
        "subject_name": channel.subject_name,
        "version": channel.version,
        "context_revision": channel.context_revision,
        "through_turn": channel.through_turn,
        "context_notes": channel.context_notes,
        "summary_topic": channel.summary_topic,
        "digest": channel.digest,
        "created_at": channel.created_at.astimezone(UTC).isoformat(),
        "updated_at": channel.updated_at.astimezone(UTC).isoformat(),
    }


# Un turno entrega hasta cinco PDF, en este orden.
_DOCUMENT_KINDS = ("documento", "instrumento", "juego", "hojas", "respuestas")


def _document_ids(turn: AgentChatTurn) -> tuple[UUID, ...]:
    """Ids posibles de los documentos de un turno; salen de su operación, sin tabla extra.

    Un turno enrutado comparte documentos con su copia en el canal de la materia.
    """
    operations = [turn.operation_id]
    if turn.delegated_subject_id:
        operations.append(
            _mirror_operation(turn.operation_id, turn.delegated_subject_id)
        )
    return tuple(
        _document_id(turn.scope_id, operation, kind)
        for kind in _DOCUMENT_KINDS
        for operation in operations
    )


def _document_id(scope_id: UUID, operation_id: UUID, kind: str = "documento") -> UUID:
    """Con el ámbito: la clave de operación la elige el cliente y puede repetirse en otro."""
    return uuid5(scope_id, f"{kind}:{operation_id}")


def _mirror_operation(operation_id: UUID, subject_id: str) -> UUID:
    return uuid5(operation_id, f"mirror:{subject_id}")


def _turn_documents(
    session: Session, scope_id: UUID, turns: Sequence[AgentChatTurn]
) -> dict[UUID, list[TeacherDocument]]:
    """Documentos de cada turno, por id de turno y en el orden de `_document_ids`."""
    ids = {turn.id: _document_ids(turn) for turn in turns}
    every = [document_id for owned in ids.values() for document_id in owned]
    if not every:
        return {}
    rows = {
        row.id: row
        for row in session.scalars(
            select(TeacherDocument).where(
                TeacherDocument.scope_id == scope_id,
                TeacherDocument.id.in_(every),
            )
        )
    }
    found = {
        turn_id: [rows[i] for i in owned if i in rows] for turn_id, owned in ids.items()
    }
    return {turn_id: owned for turn_id, owned in found.items() if owned}


def _delivered_source(documents: Sequence[TeacherDocument]) -> str:
    """Lo que la IA ve de lo entregado; las respuestas no guardan texto y nunca van."""
    parts = []
    for text_ in (d.extracted_text for d in documents):
        if not text_:
            continue
        if text_.startswith(SOURCE_MARK):
            parts.append(f"{HISTORY_MARK}\n{text_.removeprefix(SOURCE_MARK)}")
        elif text_.startswith(INSTRUMENT_SOURCE_MARK):
            data = text_.removeprefix(INSTRUMENT_SOURCE_MARK)
            parts.append(f"{INSTRUMENT_HISTORY_MARK}\n{data}")
        elif text_.startswith(GAME_SOURCE_MARK):
            data = text_.removeprefix(GAME_SOURCE_MARK)
            parts.append(f"{GAME_HISTORY_MARK}\n{data}")
        else:
            parts.append(f"[Documento entregado]\n{text_}")
    return "\n\n".join(parts)


def _with_group_materials(
    session: Session,
    channel: AgentChatChannel,
    turns: Sequence[AgentChatTurn],
    subject_id: str | None = None,
) -> list[AgentChatTurn]:
    """Añade a los turnos los últimos materiales entregados en el canal del grupo.

    «Agrégale una rúbrica» no nombra materia y «más fácil la de fracciones» puede
    referirse a una versión corregida ahí: el material debe acompañar al turno en ambos
    casos. Con `subject_id` van el último de esa materia y el último sin materia
    identificada (puede ser su corrección); los de otras materias se omiten.
    """
    recent = session.scalars(
        select(AgentChatTurn)
        .where(
            AgentChatTurn.channel_id == channel.id,
            AgentChatTurn.number > channel.through_turn,
            AgentChatTurn.state == "succeeded",
        )
        .order_by(AgentChatTurn.number.desc())
        .limit(MAX_TURNS_RETURNED)
    ).all()
    documents = _turn_documents(session, channel.scope_id, recent)
    materials = [t for t in recent if _delivered_source(documents.get(t.id, ()))]
    if subject_id is None:
        materials = materials[:MAX_DOCUMENTS_IN_PROMPT]
    else:
        # Uno de cada uno: varias correcciones sin materia no desplazan al pedido.
        materials = [
            turn
            for owner in (subject_id, None)
            for turn in [t for t in materials if t.delegated_subject_id == owner][:1]
        ]
    # La copia en el canal de la materia ya trae el mismo documento.
    known = {document_id for t in turns for document_id in _document_ids(t)}
    added = [t for t in materials if known.isdisjoint(_document_ids(t))]
    return sorted([*turns, *added], key=lambda t: t.finished_at or t.created_at)


def _history_messages(
    session: Session, scope_id: UUID, turns: Sequence[AgentChatTurn]
) -> list[dict[str, str]]:
    """Turnos previos para el modelo; los últimos materiales van completos para corregirlos.

    El contenido sale de Documentos: si el docente lo eliminó, tampoco llega al modelo.
    """
    documents = _turn_documents(session, scope_id, turns)
    sources = {t.id: _delivered_source(documents.get(t.id, ())) for t in turns}
    with_text = [t.id for t in turns if sources[t.id]][-MAX_DOCUMENTS_IN_PROMPT:]
    messages: list[dict[str, str]] = []
    for turn in turns:
        if not turn.assistant_text:
            continue
        content = turn.assistant_text
        if turn.id in with_text:
            content += f"\n\n{sources[turn.id]}"
        messages.append({"role": "user", "content": turn.user_text})
        messages.append({"role": "assistant", "content": content})
    return messages


def _active_students(scope_id: UUID, group_id: UUID) -> tuple:
    """Filtro de la lista vigente del grupo: sin bajas ni capturas anuladas."""
    return (
        Student.scope_id == scope_id,
        Student.group_id == group_id,
        Student.voided_at.is_(None),
        Student.left_on.is_(None),
    )


def _turn_payload(
    turn: AgentChatTurn, documents: Sequence[TeacherDocument] = ()
) -> dict:
    listed = [
        {
            "id": str(document.id),
            "filename": document.filename,
            "page_count": document.page_count,
            "revoked": document.status == "revoked",
        }
        for document in documents
    ]
    return {
        # `document` es el principal (el material o, si no hay, las hojas).
        "document": listed[0] if listed else None,
        "documents": listed,
        "operation_id": str(turn.operation_id),
        "number": turn.number,
        "context_revision": turn.context_revision,
        "user_text": turn.user_text,
        "assistant_text": turn.assistant_text,
        "state": turn.state,
        "error_code": turn.error_code,
        "model": turn.model,
        "delegated_subject_id": turn.delegated_subject_id,
        "usage": {
            "input_tokens": turn.input_tokens,
            "output_tokens": turn.output_tokens,
            "estimated_cost_usd": (
                f"{turn.estimated_cost_usd.quantize(Decimal('0.000001')):.6f}"
                if turn.estimated_cost_usd is not None
                else None
            ),
        },
        "created_at": turn.created_at.astimezone(UTC).isoformat(),
    }


def _recent_annex_titles(
    session: Session,
    scope_id: UUID,
    subject_name: str | None = None,
    limit: int = 5,
) -> tuple[str, ...]:
    query = select(Annex.title).where(Annex.scope_id == scope_id)
    if subject_name:
        query = query.where(func.lower(Annex.subject) == subject_name.strip().lower())
    rows = session.scalars(query.order_by(Annex.updated_at.desc()).limit(limit)).all()
    return tuple(title for title in rows if title)


def _group_subject_digests(
    session: Session,
    scope_id: UUID,
    group: ClassGroup,
) -> tuple[tuple[SubjectDigest, ...], list[tuple[str, str]], tuple[str, ...]]:
    others = session.execute(
        select(School.name, ClassGroup.grade)
        .join(ClassGroup, ClassGroup.school_id == School.id)
        .where(ClassGroup.scope_id == scope_id, ClassGroup.id != group.id)
        .order_by(ClassGroup.created_at, ClassGroup.id)
    ).all()
    other_schools = tuple(f"{name} ({grade})" for name, grade in others)

    channels = session.scalars(
        select(AgentChatChannel).where(
            AgentChatChannel.scope_id == scope_id,
            AgentChatChannel.group_id == group.id,
            AgentChatChannel.agent_kind == "subject",
        )
    ).all()
    by_subject = {ch.group_subject_id: ch for ch in channels}

    digests: list[SubjectDigest] = []
    subject_pairs: list[tuple[str, str]] = []
    for sub in group_subjects(session, scope_id, group.id):
        subject_pairs.append((str(sub.id), sub.name))
        ch = by_subject.get(sub.id)
        digests.append(
            SubjectDigest(
                subject_id=str(sub.id),
                subject_name=sub.name,
                turn_count=max(0, ch.version - ch.through_turn) if ch else 0,
                summary_topic=ch.summary_topic if ch else "",
                digest=ch.digest if ch else "",
                recent_annexes=_recent_annex_titles(
                    session, scope_id, sub.name, limit=3
                ),
            )
        )
    return tuple(digests), subject_pairs, other_schools


def _orchestrator_brief_for_subject(
    session: Session,
    scope_id: UUID,
    group_id: UUID,
) -> str:
    orch = session.scalar(
        select(AgentChatChannel).where(
            AgentChatChannel.scope_id == scope_id,
            AgentChatChannel.channel_key == channel_key_for(group_id, None),
        )
    )
    if orch is None:
        return ""
    parts: list[str] = []
    if orch.context_notes.strip():
        parts.append(orch.context_notes.strip()[:220])
    if orch.digest.strip():
        parts.append(orch.digest.strip()[:220])
    return " · ".join(parts)[:360]


class AgentChatService:
    def __init__(
        self,
        engine: Engine,
        provider: AgentChatProvider | None = None,
    ) -> None:
        self.engine = engine
        self._explicit_provider = provider

    def _provider(self) -> AgentChatProvider:
        if self._explicit_provider is not None:
            return self._explicit_provider
        return load_agent_chat_provider_from_env()

    def capability(self, actor: UUID, scope_id: UUID) -> dict:
        with Session(self.engine) as session:
            authorize(session, actor, scope_id)
        provider = self._provider()
        return {
            "available": provider.is_configured,
            "model": provider.model_name if provider.is_configured else None,
        }

    def list_channels(
        self,
        actor: UUID,
        scope_id: UUID,
        *,
        group_id: UUID | None = None,
    ) -> dict:
        with Session(self.engine) as session:
            authorize(session, actor, scope_id)
            query = select(AgentChatChannel).where(
                AgentChatChannel.scope_id == scope_id
            )
            if group_id is not None:
                query = query.where(AgentChatChannel.group_id == group_id)
            rows = session.scalars(
                query.order_by(AgentChatChannel.updated_at.desc())
            ).all()
            return {"items": [_channel_summary(row) for row in rows]}

    def get_channel(
        self,
        actor: UUID,
        scope_id: UUID,
        channel_key: str,
    ) -> dict:
        agent_kind, group_id, subject_id = parse_channel_key(channel_key)
        with Session(self.engine) as session:
            authorize(session, actor, scope_id)
            target = _Target(session, scope_id, group_id, subject_id)
            channel = session.scalar(
                select(AgentChatChannel).where(
                    AgentChatChannel.scope_id == scope_id,
                    AgentChatChannel.channel_key == channel_key,
                )
            )
            subject_digests_data: list[dict] = []
            orchestrator_brief = ""
            if agent_kind == "orchestrator":
                digests, _, _ = _group_subject_digests(session, scope_id, target.group)
                subject_digests_data = [
                    {
                        "subject_id": d.subject_id,
                        "subject_name": d.subject_name,
                        "turn_count": d.turn_count,
                        "summary_topic": d.summary_topic,
                        "digest": d.digest,
                    }
                    for d in digests
                ]
            else:
                orchestrator_brief = _orchestrator_brief_for_subject(
                    session, scope_id, group_id
                )

            if channel is None:
                return {
                    "channel": {
                        "id": None,
                        "channel_key": channel_key,
                        "agent_kind": agent_kind,
                        "group_id": str(group_id),
                        "subject_id": str(subject_id) if subject_id else None,
                        "school_name": target.school.name,
                        "grade": target.group.grade,
                        "shift": target.school.shift,
                        "subject_name": target.subject.name if target.subject else None,
                        "version": 0,
                        "context_revision": 0,
                        "through_turn": 0,
                        "context_notes": "",
                        "summary_topic": "",
                        "digest": "",
                        "created_at": None,
                        "updated_at": None,
                    },
                    "turns": [],
                    "subject_digests": subject_digests_data,
                    "orchestrator_brief": orchestrator_brief,
                }

            turns = session.scalars(
                select(AgentChatTurn)
                .where(AgentChatTurn.channel_id == channel.id)
                .order_by(AgentChatTurn.number.desc())
                .limit(MAX_TURNS_RETURNED)
            ).all()[::-1]
            documents = _turn_documents(session, scope_id, turns)
            return {
                "channel": _channel_summary(channel),
                "turns": [_turn_payload(t, documents.get(t.id, ())) for t in turns],
                "subject_digests": subject_digests_data,
                "orchestrator_brief": orchestrator_brief,
            }

    def read_turn_for_export(
        self,
        actor: UUID,
        scope_id: UUID,
        channel_key: str,
        number: int,
    ) -> dict:
        """Respuesta confirmada de un turno para exportarla (PDF/Documentos).

        Mismo control que `get_channel`: ámbito autorizado, grupo/materia del
        ámbito y canal existente; cualquier otra cosa es 404.
        """
        agent_kind, group_id, subject_id = parse_channel_key(channel_key)
        with Session(self.engine) as session:
            authorize(session, actor, scope_id)
            target = _Target(session, scope_id, group_id, subject_id)
            channel = session.scalar(
                select(AgentChatChannel).where(
                    AgentChatChannel.scope_id == scope_id,
                    AgentChatChannel.channel_key == channel_key,
                )
            )
            if channel is None:
                raise MaterialError(404, "not_found")
            turn = session.scalar(
                select(AgentChatTurn).where(
                    AgentChatTurn.channel_id == channel.id,
                    AgentChatTurn.scope_id == scope_id,
                    AgentChatTurn.number == number,
                )
            )
            if turn is None or turn.state != "succeeded" or not turn.assistant_text:
                raise MaterialError(404, "not_found")
            group_label = " ".join(
                part for part in (target.group.grade, target.group.name) if part
            )
            return {
                "assistant_text": turn.assistant_text,
                "user_text": turn.user_text,
                "school_name": target.school.name if target.school else "",
                "group_label": group_label,
                "subject_name": target.subject.name if target.subject else "",
                "created_at": turn.created_at,
            }

    def update_context(
        self,
        actor: UUID,
        scope_id: UUID,
        channel_key: str,
        operation_id: UUID,
        request: AgentContextRequest,
    ) -> dict:
        agent_kind, group_id, subject_id = parse_channel_key(channel_key)
        _check_request_target(request, agent_kind, group_id, subject_id)

        now = datetime.now(UTC)
        with Session(self.engine) as session, session.begin():
            principal = authorize(session, actor, scope_id)
            target = _Target(session, scope_id, group_id, subject_id)
            channel = self._get_or_create_channel(
                session,
                principal=principal,
                scope_id=scope_id,
                target=target,
                now=now,
            )
            channel.context_revision += 1
            channel.through_turn = channel.version
            if request.reset:
                channel.context_notes = ""
                channel.summary_topic = ""
                channel.digest = ""
            else:
                channel.context_notes = request.notes.strip()
            channel.updated_at = now
            session.flush()
            return {
                "channel": _channel_summary(channel),
                "operation_id": str(operation_id),
            }

    def send_turn(
        self,
        actor: UUID,
        scope_id: UUID,
        channel_key: str,
        operation_id: UUID,
        request: AgentTurnRequest,
    ) -> dict:
        agent_kind, group_id, subject_id = parse_channel_key(channel_key)
        _check_request_target(request, agent_kind, group_id, subject_id)

        provider = self._provider()
        lock_key = int.from_bytes(
            hashlib.sha256(b"agent-chat-v1" + scope_id.bytes).digest()[:8],
            "big",
            signed=True,
        )

        turn_id: UUID | None = None
        channel_id: UUID | None = None
        principal_id: UUID | None = None
        prompt_context: AgentPromptContext | None = None
        messages: list[dict[str, str]] = []
        subject_pairs: list[tuple[str, str]] = []
        routed_subject: tuple[str, str] | None = None
        target: _Target | None = None

        with Session(self.engine) as session, session.begin():
            principal = authorize(session, actor, scope_id)
            principal_id = principal
            session.execute(
                text("SELECT pg_advisory_xact_lock(:key)"), {"key": lock_key}
            )
            existing = session.scalar(
                select(AgentChatTurn).where(
                    AgentChatTurn.scope_id == scope_id,
                    AgentChatTurn.operation_id == operation_id,
                )
            )
            if existing is not None:
                channel = session.get(AgentChatChannel, existing.channel_id)
                return {
                    "channel": _channel_summary(channel),
                    "turn": _turn_payload(
                        existing,
                        _turn_documents(session, scope_id, [existing]).get(
                            existing.id, ()
                        ),
                    ),
                }

            if not provider.is_configured:
                raise MaterialError(503, "chat_unavailable")

            from aulalista_api.billing import scope_ai_spend

            remaining_budget = provider.scope_budget_usd - scope_ai_spend(
                session, scope_id
            )
            if remaining_budget <= 0:
                raise MaterialError(429, "chat_budget_exhausted")

            now = datetime.now(UTC)
            target = _Target(session, scope_id, group_id, subject_id)
            channel = self._get_or_create_channel(
                session,
                principal=principal,
                scope_id=scope_id,
                target=target,
                now=now,
            )
            if request.expected_version != channel.version:
                raise MaterialError(409, "conflict")

            from aulalista_api.curriculum import resolve_curricular_context_text

            if agent_kind == "orchestrator":
                digests, subject_pairs, other_schools = _group_subject_digests(
                    session, scope_id, target.group
                )
                routed_subject = classify_message_subject(
                    request.text, subject_pairs, str(group_id)
                )
                # Sólo se enruta a una materia persistida del grupo: Luna no crea
                # materias que la docente no dio de alta.
                if routed_subject is not None and routed_subject[0] not in {
                    sid for sid, _ in subject_pairs
                }:
                    routed_subject = None
                if routed_subject is not None:
                    routed_sub_id, routed_sub_name = routed_subject
                    sub_key = channel_key_for(group_id, UUID(routed_sub_id))
                    sub_channel = session.scalar(
                        select(AgentChatChannel).where(
                            AgentChatChannel.scope_id == scope_id,
                            AgentChatChannel.channel_key == sub_key,
                        )
                    )
                    prior_turns = []
                    if sub_channel is not None:
                        prior_turns = session.scalars(
                            select(AgentChatTurn)
                            .where(
                                AgentChatTurn.channel_id == sub_channel.id,
                                AgentChatTurn.number > sub_channel.through_turn,
                                AgentChatTurn.state == "succeeded",
                            )
                            .order_by(AgentChatTurn.number.desc())
                            .limit(MAX_ACTIVE_TURNS_IN_PROMPT)
                        ).all()
                        prior_turns.reverse()
                    prior_turns = _with_group_materials(
                        session, channel, prior_turns, routed_sub_id
                    )
                    messages.extend(_history_messages(session, scope_id, prior_turns))
                    messages.append({"role": "user", "content": request.text})

                    curricular_summary = resolve_curricular_context_text(
                        session, scope_id, group_id, UUID(routed_sub_id)
                    )
                    sub_notes = sub_channel.context_notes if sub_channel else ""
                    combined_notes = "\n\n".join(
                        part
                        for part in (curricular_summary, sub_notes)
                        if part and part.strip()
                    )
                    prompt_context = AgentPromptContext(
                        agent_kind="subject",
                        school_name=channel.school_name,
                        grade=channel.grade,
                        shift=channel.shift,
                        subject_name=routed_sub_name,
                        context_notes=combined_notes,
                        orchestrator_brief=_orchestrator_brief_for_subject(
                            session, scope_id, group_id
                        ),
                        recent_subject_annexes=_recent_annex_titles(
                            session, scope_id, routed_sub_name, limit=5
                        ),
                    )
                else:
                    # General coordination mode: use only general turns on the main channel
                    # plus compact subject digests so individual subject chatter stays isolated.
                    prior_turns = session.scalars(
                        select(AgentChatTurn)
                        .where(
                            AgentChatTurn.channel_id == channel.id,
                            AgentChatTurn.number > channel.through_turn,
                            AgentChatTurn.state == "succeeded",
                            AgentChatTurn.delegated_subject_id.is_(None),
                        )
                        .order_by(AgentChatTurn.number.desc())
                        .limit(MAX_ACTIVE_TURNS_IN_PROMPT)
                    ).all()
                    prior_turns.reverse()
                    prior_turns = _with_group_materials(session, channel, prior_turns)
                    messages.extend(_history_messages(session, scope_id, prior_turns))
                    messages.append({"role": "user", "content": request.text})

                    curricular_summary = resolve_curricular_context_text(
                        session, scope_id, group_id, None
                    )
                    combined_notes = "\n\n".join(
                        part
                        for part in (curricular_summary, channel.context_notes)
                        if part and part.strip()
                    )
                    prompt_context = AgentPromptContext(
                        agent_kind="orchestrator",
                        school_name=channel.school_name,
                        grade=channel.grade,
                        shift=channel.shift,
                        context_notes=combined_notes,
                        subject_digests=digests,
                        other_schools=other_schools,
                    )
            else:
                # Direct subject channel call (kept for API compatibility & internal isolation).
                prior_turns = session.scalars(
                    select(AgentChatTurn)
                    .where(
                        AgentChatTurn.channel_id == channel.id,
                        AgentChatTurn.number > channel.through_turn,
                        AgentChatTurn.state == "succeeded",
                    )
                    .order_by(AgentChatTurn.number.desc())
                    .limit(MAX_ACTIVE_TURNS_IN_PROMPT)
                ).all()
                prior_turns.reverse()
                messages.extend(_history_messages(session, scope_id, prior_turns))
                messages.append({"role": "user", "content": request.text})

                curricular_summary = resolve_curricular_context_text(
                    session, scope_id, group_id, subject_id
                )
                combined_notes = "\n\n".join(
                    part
                    for part in (curricular_summary, channel.context_notes)
                    if part and part.strip()
                )
                prompt_context = AgentPromptContext(
                    agent_kind="subject",
                    school_name=channel.school_name,
                    grade=channel.grade,
                    shift=channel.shift,
                    subject_name=channel.subject_name,
                    context_notes=combined_notes,
                    orchestrator_brief=_orchestrator_brief_for_subject(
                        session, scope_id, group_id
                    ),
                    recent_subject_annexes=_recent_annex_titles(
                        session, scope_id, channel.subject_name, limit=5
                    ),
                )

            channel.version += 1
            channel.updated_at = now
            turn = AgentChatTurn(
                channel_id=channel.id,
                scope_id=scope_id,
                actor_id=principal,
                operation_id=operation_id,
                number=channel.version,
                context_revision=channel.context_revision,
                user_text=request.text,
                assistant_text=None,
                state="generating",
                created_at=now,
            )
            session.add(turn)
            session.flush()
            turn_id = turn.id
            channel_id = channel.id
            prompt_context = replace(
                prompt_context,
                remaining_budget_usd=remaining_budget,
                student_count=session.scalar(
                    select(func.count())
                    .select_from(Student)
                    .where(*_active_students(scope_id, group_id))
                ),
            )

        # Execute external OpenAI request outside any DB transaction/lock.
        assert (
            prompt_context is not None
            and target is not None
            and turn_id is not None
            and channel_id is not None
            and principal_id is not None
        )
        try:
            reply = provider.generate(context=prompt_context, messages=messages)
        except AgentChatProviderError as error:
            self._mark_failed(turn_id, error.code, error.reply)
            raise MaterialError(error.status, error.code) from None
        except Exception:
            self._mark_failed(turn_id, "chat_transport_error")
            raise MaterialError(502, "chat_transport_error") from None

        finished = datetime.now(UTC)
        # Los nombres se leen ya con la respuesta en mano: nunca pasan por la IA.
        students: list[tuple[int, str]] = []
        # La lotería sólo usa cuántos son, para los tableros.
        if reply.instrument is not None or isinstance(reply.game, Loteria):
            try:
                students = self._group_list(actor, scope_id, group_id)
            except MaterialError as error:
                self._mark_failed(turn_id, error.detail, reply)
                raise
        # (tipo, texto de origen, PDF, validación) de cada PDF que se va a guardar.
        files = []
        try:
            # Fuera de la transacción: componer el PDF tarda y no necesita la base.
            context_line = " · ".join(
                part
                for part in (
                    prompt_context.school_name,
                    prompt_context.grade,
                    prompt_context.subject_name,
                )
                if part
            )
            if reply.document is not None:
                pdf = render_markdown_pdf(
                    _with_title(reply.document),
                    context_line=context_line,
                    created_at=finished,
                )
                files.append(
                    (
                        "documento",
                        reply.document.markdown,
                        pdf,
                        check_generated_pdf(reply.document.title, pdf),
                    )
                )
            if reply.instrument is not None:
                pdf = render_instrument_pdf(
                    reply.instrument,
                    students,
                    context_line=context_line,
                    created_at=finished,
                )
                label = kind_label(reply.instrument)
                files.append(
                    (
                        "instrumento",
                        instrument_source(reply.instrument),
                        pdf,
                        check_generated_pdf(
                            f"{label} - {reply.instrument.titulo}", pdf
                        ),
                    )
                )
            if reply.game is not None:
                pdf = render_game_pdf(
                    reply.game,
                    early=early_grade(prompt_context.grade, prompt_context.school_name),
                    students=len(students),
                )
                files.append(
                    (
                        "juego",
                        game_source(reply.game),
                        pdf,
                        check_generated_pdf(
                            f"{game_label(reply.game)} - {reply.game.titulo}", pdf
                        ),
                    )
                )
            if reply.sheets:
                for kind, label, source, pages in (
                    (
                        "hojas",
                        "Hojas",
                        sheets_source(reply.sheets),
                        [sheet.pdf for sheet in reply.sheets],
                    ),
                    (
                        "respuestas",
                        "Respuestas",
                        None,
                        [sheet.answers_pdf for sheet in reply.sheets],
                    ),
                ):
                    pdf = merge_pdfs(pages)
                    checked = check_generated_pdf(
                        f"{label} - {reply.sheets_title}", pdf
                    )
                    files.append((kind, source, pdf, checked))
        except Exception:
            self._mark_failed(turn_id, "document_render_error", reply)
            raise MaterialError(502, "document_render_error") from None
        topic, digest = build_compact_digest(request.text, reply.text)
        delegated_subject_id = (
            routed_subject[0]
            if routed_subject is not None
            else (
                detect_delegated_subject(request.text, reply.text, subject_pairs)
                if agent_kind == "orchestrator"
                else None
            )
        )

        try:
            with Session(self.engine) as session, session.begin():
                authorize(session, actor, scope_id)
                turn = session.get(AgentChatTurn, turn_id, with_for_update=True)
                channel = session.get(
                    AgentChatChannel, channel_id, with_for_update=True
                )
                if turn is None or channel is None:
                    # El grupo se eliminó mientras Luna respondía: la cascada ya borró
                    # el canal y su turno, y no se recrea nada.
                    raise MaterialError(404, "not_found")
                turn.state = "succeeded"
                turn.assistant_text = reply.text
                turn.model = reply.model
                turn.input_tokens = reply.input_tokens
                turn.output_tokens = reply.output_tokens
                turn.estimated_cost_usd = reply.estimated_cost_usd
                turn.delegated_subject_id = delegated_subject_id
                turn.finished_at = finished
                if routed_subject is not None:
                    # Persist the turn inside the isolated internal subject channel so future
                    # turns for this subject keep their own history and compact digest without
                    # polluting other subjects or double-counting token cost.
                    routed_sub_id, routed_sub_name = routed_subject
                    sub_channel = self._get_or_create_channel(
                        session,
                        principal=principal_id,
                        scope_id=scope_id,
                        target=_Target(
                            session, scope_id, group_id, UUID(routed_sub_id)
                        ),
                        now=finished,
                    )
                    sub_channel.version += 1
                    sub_channel.summary_topic = topic
                    sub_channel.digest = digest
                    sub_channel.updated_at = finished
                    mirror_op_id = _mirror_operation(operation_id, routed_sub_id)
                    mirror_exists = session.scalar(
                        select(AgentChatTurn.id).where(
                            AgentChatTurn.scope_id == scope_id,
                            AgentChatTurn.operation_id == mirror_op_id,
                        )
                    )
                    if mirror_exists is None:
                        session.add(
                            AgentChatTurn(
                                channel_id=sub_channel.id,
                                scope_id=scope_id,
                                actor_id=principal_id,
                                operation_id=mirror_op_id,
                                number=sub_channel.version,
                                context_revision=sub_channel.context_revision,
                                user_text=request.text,
                                assistant_text=reply.text,
                                state="succeeded",
                                model=reply.model,
                                input_tokens=None,
                                output_tokens=None,
                                estimated_cost_usd=None,
                                delegated_subject_id=None,
                                created_at=finished,
                                finished_at=finished,
                            )
                        )
                    channel.updated_at = finished
                else:
                    channel.summary_topic = topic
                    channel.digest = digest
                    channel.updated_at = finished
                # Mismo commit que el turno: no hay respuesta sin sus PDF ni PDF huérfano.
                document_operation = (
                    _mirror_operation(operation_id, routed_subject[0])
                    if routed_subject is not None
                    else operation_id
                )
                documents = [
                    add_generated_pdf(
                        session,
                        document_id=_document_id(scope_id, document_operation, kind),
                        scope_id=scope_id,
                        actor_id=principal_id,
                        validated=checked[0],
                        page_count=checked[1],
                        markdown=source,
                        pdf=pdf,
                        now=finished,
                    )
                    for kind, source, pdf, checked in files
                ]
                session.flush()
                return {
                    "channel": _channel_summary(channel),
                    "turn": _turn_payload(turn, documents),
                }
        except MaterialError as error:
            self._mark_failed(turn_id, error.detail, reply)
            raise
        except Exception:
            # Sin esto el turno quedaría «generando» para siempre.
            self._mark_failed(turn_id, "chat_save_error", reply)
            raise MaterialError(502, "chat_save_error") from None

    def _group_list(
        self, actor: UUID, scope_id: UUID, group_id: UUID
    ) -> list[tuple[int, str]]:
        """Número y nombre de la lista vigente, con la misma autorización que el turno."""
        with Session(self.engine) as session:
            authorize(session, actor, scope_id)
            load_group(session, scope_id, group_id)
            rows = session.execute(
                select(Student.list_number, Student.name)
                .where(*_active_students(scope_id, group_id))
                .order_by(Student.list_number)
            ).all()
        return [(number, name) for number, name in rows]

    def _mark_failed(
        self, turn_id: UUID, error_code: str, reply: AgentChatReply | None = None
    ) -> None:
        """Con `reply` conserva el consumo: el modelo ya cobró aunque no haya entrega."""
        with Session(self.engine) as session, session.begin():
            turn = session.get(AgentChatTurn, turn_id, with_for_update=True)
            if turn is not None and turn.state == "generating":
                turn.state = "failed"
                turn.error_code = error_code[:120]
                turn.finished_at = datetime.now(UTC)
                if reply is not None:
                    turn.input_tokens = reply.input_tokens
                    turn.output_tokens = reply.output_tokens
                    turn.estimated_cost_usd = reply.estimated_cost_usd

    @staticmethod
    def _get_or_create_channel(
        session: Session,
        *,
        principal: UUID,
        scope_id: UUID,
        target: _Target,
        now: datetime,
    ) -> AgentChatChannel:
        """Busca por la clave canónica de UUID; los nombres vienen del grupo persistido.

        Las columnas de texto `school_id`/`subject_id` reciben el UUID en texto
        para cumplir NOT NULL hasta que 0022 las retire; nadie las consulta.
        """
        subject = target.subject
        channel_key = channel_key_for(target.group.id, subject.id if subject else None)
        channel = session.scalar(
            select(AgentChatChannel)
            .where(
                AgentChatChannel.scope_id == scope_id,
                AgentChatChannel.channel_key == channel_key,
            )
            .with_for_update()
        )
        names = {
            "school_name": target.school.name[:80],
            "grade": target.group.grade,
            "shift": target.school.shift,
        }
        if channel is None:
            channel = AgentChatChannel(
                scope_id=scope_id,
                actor_id=principal,
                channel_key=channel_key,
                agent_kind="subject" if subject else "orchestrator",
                school_id=str(target.group.id),
                subject_id=str(subject.id) if subject else None,
                subject_name=subject.name if subject else None,
                group_id=target.group.id,
                group_subject_id=subject.id if subject else None,
                context_notes="",
                through_turn=0,
                context_revision=0,
                summary_topic="",
                digest="",
                version=0,
                created_at=now,
                updated_at=now,
                **names,
            )
            session.add(channel)
            session.flush()
        else:
            for attr, value in names.items():
                setattr(channel, attr, value)
            if subject is not None:
                channel.subject_name = subject.name
        return channel
