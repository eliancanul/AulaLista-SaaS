"""Escuelas, grupos y materias relacionales por ámbito (spec 0018, migración 0020).

Única fuente de «Escuelas y grupos», de la cápsula de grupo, de los canales de
Luna y del currículo. `teacher_school_spaces` ya no se lee ni se escribe; la tabla
se retira en 0022. Una cuenta sin datos no tiene escuelas: no hay valores por defecto.
"""

from __future__ import annotations

import hashlib
import re
from datetime import UTC, date, datetime
from typing import Literal
from uuid import UUID, uuid4

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictInt,
    field_validator,
    model_validator,
)
from sqlalchemy import (
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
    UniqueConstraint,
    func,
    select,
    text,
)
from sqlalchemy.engine import Engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Mapped, Session, mapped_column

from aulalista_api.database import Base
from aulalista_api.materials import MaterialError, authorize


class School(Base):
    __tablename__ = "school"
    __table_args__ = (
        UniqueConstraint("id", "scope_id", name="uq_school_id_scope"),
        Index("ix_school_scope", "scope_id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    scope_id: Mapped[UUID] = mapped_column(ForeignKey("personal_scope.id"))
    name: Mapped[str] = mapped_column(String(120))
    shift: Mapped[str] = mapped_column(String(40))
    color: Mapped[str] = mapped_column(String(7))
    revision: Mapped[int] = mapped_column(server_default="1")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class ClassGroup(Base):
    __tablename__ = "class_group"
    __table_args__ = (
        UniqueConstraint("id", "scope_id", name="uq_class_group_id_scope"),
        ForeignKeyConstraint(
            ["school_id", "scope_id"],
            ["school.id", "school.scope_id"],
            name="fk_class_group_school",
            ondelete="CASCADE",
        ),
        Index("ix_class_group_scope_school", "scope_id", "school_id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    scope_id: Mapped[UUID] = mapped_column(ForeignKey("personal_scope.id"))
    school_id: Mapped[UUID]
    grade: Mapped[str] = mapped_column(String(40))
    name: Mapped[str] = mapped_column(String(40), server_default="")
    revision: Mapped[int] = mapped_column(server_default="1")
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class GroupSubject(Base):
    __tablename__ = "group_subject"
    __table_args__ = (
        UniqueConstraint(
            "id", "group_id", "scope_id", name="uq_group_subject_id_group_scope"
        ),
        UniqueConstraint("group_id", "position", name="uq_group_subject_position"),
        ForeignKeyConstraint(
            ["group_id", "scope_id"],
            ["class_group.id", "class_group.scope_id"],
            name="fk_group_subject_group",
            ondelete="CASCADE",
        ),
        Index("ix_group_subject_scope_group", "scope_id", "group_id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    scope_id: Mapped[UUID] = mapped_column(ForeignKey("personal_scope.id"))
    group_id: Mapped[UUID]
    name: Mapped[str] = mapped_column(String(60))
    active_topic: Mapped[str] = mapped_column(String(120), server_default="")
    position: Mapped[int]
    revision: Mapped[int] = mapped_column(server_default="1")


class WorkspaceSelection(Base):
    __tablename__ = "workspace_selection"
    __table_args__ = (
        ForeignKeyConstraint(
            ["active_group_id", "scope_id"],
            ["class_group.id", "class_group.scope_id"],
            name="fk_workspace_selection_group",
            ondelete="SET NULL (active_group_id)",
        ),
        ForeignKeyConstraint(
            ["active_subject_id", "active_group_id", "scope_id"],
            ["group_subject.id", "group_subject.group_id", "group_subject.scope_id"],
            name="fk_workspace_selection_subject",
            ondelete="SET NULL (active_subject_id)",
        ),
    )

    scope_id: Mapped[UUID] = mapped_column(
        ForeignKey("personal_scope.id"), primary_key=True
    )
    active_group_id: Mapped[UUID | None]
    active_subject_id: Mapped[UUID | None]
    agent_mode: Mapped[str] = mapped_column(String(16), server_default="subject")
    revision: Mapped[int] = mapped_column(server_default="1")


class SchoolSpaceMigrationMap(Base):
    """Correspondencia de los IDs de texto de 0014 con los UUID de 0020.

    `old_subject_id` nulo representa la escuela completa (canal orquestador y
    perfil `__school__`). Se elimina en 0022.
    """

    __tablename__ = "school_space_migration_map"
    __table_args__ = (
        UniqueConstraint(
            "scope_id",
            "old_school_id",
            "old_subject_id",
            name="uq_school_space_migration_map_old",
            postgresql_nulls_not_distinct=True,
        ),
        ForeignKeyConstraint(
            ["group_id", "scope_id"],
            ["class_group.id", "class_group.scope_id"],
            name="fk_school_space_migration_map_group",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["subject_id", "group_id", "scope_id"],
            ["group_subject.id", "group_subject.group_id", "group_subject.scope_id"],
            name="fk_school_space_migration_map_subject",
            ondelete="CASCADE",
        ),
    )

    id: Mapped[int] = mapped_column(primary_key=True)
    scope_id: Mapped[UUID] = mapped_column(ForeignKey("personal_scope.id"))
    old_school_id: Mapped[str] = mapped_column(String(80))
    old_subject_id: Mapped[str | None] = mapped_column(String(80))
    group_id: Mapped[UUID]
    subject_id: Mapped[UUID | None]


def group_link_args(table: str) -> tuple:
    """FK compuestas de `group_id`/`group_subject_id` en tablas que enlazan un grupo."""
    return (
        ForeignKeyConstraint(
            ["group_id", "scope_id"],
            ["class_group.id", "class_group.scope_id"],
            name=f"fk_{table}_group",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["group_subject_id", "group_id", "scope_id"],
            ["group_subject.id", "group_subject.group_id", "group_subject.scope_id"],
            name=f"fk_{table}_group_subject",
            ondelete="CASCADE",
        ),
        Index(f"ix_{table}_scope_group", "scope_id", "group_id"),
    )


# ---------------------------------------------------------------- servicio

MAX_SCHOOLS = 10
MAX_GROUPS = 20
MAX_SUBJECTS_PER_GROUP = 30
SCHOOL_PALETTE = ("#964e3b", "#3d6b59", "#4f667a", "#8f6d3b")
DEFAULT_SHIFT = "Matutino"
_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
_TEXT_LIMITS = {
    "name": (1, 120),
    "shift": (1, 40),
    "grade": (1, 40),
    "group_name": (0, 40),
    "subject_name": (1, 60),
    "active_topic": (0, 120),
}


def _clean(value: str | None, limits: str) -> str | None:
    if value is None:
        return None
    low, high = _TEXT_LIMITS[limits]
    cleaned = value.strip()
    if "\x00" in cleaned or not low <= len(cleaned) <= high:
        raise ValueError("invalid_text")
    return cleaned


def _color(value: str | None) -> str | None:
    if value is None:
        return None
    if not _COLOR_RE.fullmatch(value):
        raise ValueError("invalid_color")
    return value.lower()


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class SchoolCreate(_Body):
    name: str
    shift: str = DEFAULT_SHIFT
    color: str | None = None

    @field_validator("name", "shift")
    @classmethod
    def _text(cls, v, info):
        return _clean(v, info.field_name)

    @field_validator("color")
    @classmethod
    def _color(cls, v):
        return _color(v)


class SchoolPatch(_Body):
    name: str | None = None
    shift: str | None = None
    color: str | None = None
    expected_revision: StrictInt | None = Field(default=None, ge=1)

    @field_validator("name", "shift")
    @classmethod
    def _text(cls, v, info):
        return _clean(v, info.field_name)

    @field_validator("color")
    @classmethod
    def _color(cls, v):
        return _color(v)


class GroupCreate(_Body):
    school_id: UUID
    grade: str
    name: str = ""
    subjects: list[str] = Field(default_factory=list, max_length=MAX_SUBJECTS_PER_GROUP)
    start_on: date | None = None
    end_on: date | None = None

    @field_validator("grade")
    @classmethod
    def _grade(cls, v):
        return _clean(v, "grade")

    @field_validator("name")
    @classmethod
    def _name(cls, v):
        return _clean(v, "group_name")

    @field_validator("subjects")
    @classmethod
    def _subjects(cls, v):
        names = [_clean(n, "subject_name") for n in v]
        if len({n.casefold() for n in names}) != len(names):
            raise ValueError("duplicate_subject")
        return names

    @model_validator(mode="after")
    def _bounds(self):
        if self.start_on and self.end_on and self.start_on > self.end_on:
            raise ValueError("invalid_school_year_bounds")
        return self


class GroupPatch(_Body):
    school_id: UUID | None = None
    grade: str | None = None
    name: str | None = None
    expected_revision: StrictInt | None = Field(default=None, ge=1)

    @field_validator("grade")
    @classmethod
    def _grade(cls, v):
        return _clean(v, "grade")

    @field_validator("name")
    @classmethod
    def _name(cls, v):
        return _clean(v, "group_name")


class SubjectCreate(_Body):
    name: str
    active_topic: str = ""

    @field_validator("name")
    @classmethod
    def _name(cls, v):
        return _clean(v, "subject_name")

    @field_validator("active_topic")
    @classmethod
    def _topic(cls, v):
        return _clean(v, "active_topic")


class SubjectPatch(_Body):
    name: str | None = None
    active_topic: str | None = None
    expected_revision: StrictInt | None = Field(default=None, ge=1)

    @field_validator("name")
    @classmethod
    def _name(cls, v):
        return _clean(v, "subject_name")

    @field_validator("active_topic")
    @classmethod
    def _topic(cls, v):
        return _clean(v, "active_topic")


class SelectionUpdate(_Body):
    group_id: UUID | None = None
    subject_id: UUID | None = None
    agent_mode: Literal["orchestrator", "subject"] = "orchestrator"


class DeleteConfirmation(_Body):
    confirm: str = Field(max_length=200)


def group_label(group: ClassGroup) -> str:
    """Nombre exacto que confirma el borrado: el grado y, si existe, el nombre."""
    return f"{group.grade} {group.name}".strip()


def school_document(row: School) -> dict:
    return {
        "id": str(row.id),
        "name": row.name,
        "shift": row.shift,
        "color": row.color,
        "revision": row.revision,
        "created_at": row.created_at.astimezone(UTC).isoformat(),
    }


def subject_document(row: GroupSubject) -> dict:
    return {
        "id": str(row.id),
        "name": row.name,
        "active_topic": row.active_topic,
        "position": row.position,
        "revision": row.revision,
    }


def group_document(row: ClassGroup, subjects) -> dict:
    return {
        "id": str(row.id),
        "school_id": str(row.school_id),
        "grade": row.grade,
        "name": row.name,
        "revision": row.revision,
        "created_at": row.created_at.astimezone(UTC).isoformat(),
        "subjects": [subject_document(s) for s in subjects],
    }


def selection_document(row: WorkspaceSelection | None) -> dict:
    if row is None:
        return {
            "group_id": None,
            "subject_id": None,
            "agent_mode": "orchestrator",
            "revision": 0,
        }
    return {
        "group_id": str(row.active_group_id) if row.active_group_id else None,
        "subject_id": str(row.active_subject_id) if row.active_subject_id else None,
        "agent_mode": row.agent_mode,
        "revision": row.revision,
    }


class SchoolGroupConflict(MaterialError):
    """409 `conflict` con el valor actual del servidor (spec 0018, decisión 25)."""

    def __init__(self, current: dict):
        super().__init__(409, "conflict")
        self.current = current


def _lock_scope(session: Session, scope_id: UUID) -> None:
    """Serializa altas y bajas del ámbito para que los límites no se rebasen."""
    key = int.from_bytes(
        hashlib.sha256(b"school-groups-v1" + scope_id.bytes).digest()[:8],
        "big",
        signed=True,
    )
    session.execute(text("SELECT pg_advisory_xact_lock(:key)"), {"key": key})


def _flush_or_conflict(session: Session) -> None:
    """Una clave que ya usa otro ámbito, o una carrera de unicidad, responde 409."""
    try:
        with session.begin_nested():
            session.flush()
    except IntegrityError:
        raise MaterialError(409, "conflict") from None


def _apply(row, body, attrs: tuple[str, ...]) -> None:
    changed = False
    for attr in attrs:
        value = getattr(body, attr)
        if value is not None and value != getattr(row, attr):
            setattr(row, attr, value)
            changed = True
    if changed:
        row.revision += 1


def _one(session: Session, query, *, lock: bool):
    row = session.scalar(query.with_for_update() if lock else query)
    if row is None:
        raise MaterialError(404, "not_found")
    return row


def load_school(session: Session, scope_id: UUID, school_id: UUID, *, lock=False):
    query = select(School).where(School.id == school_id, School.scope_id == scope_id)
    return _one(session, query, lock=lock)


def load_group(session: Session, scope_id: UUID, group_id: UUID, *, lock=False):
    query = select(ClassGroup).where(
        ClassGroup.id == group_id, ClassGroup.scope_id == scope_id
    )
    return _one(session, query, lock=lock)


def load_subject(
    session: Session, scope_id: UUID, group_id: UUID, subject_id: UUID, *, lock=False
) -> GroupSubject:
    query = select(GroupSubject).where(
        GroupSubject.id == subject_id,
        GroupSubject.group_id == group_id,
        GroupSubject.scope_id == scope_id,
    )
    return _one(session, query, lock=lock)


def group_subjects(session: Session, scope_id: UUID, group_id: UUID) -> list:
    return list(
        session.scalars(
            select(GroupSubject)
            .where(GroupSubject.scope_id == scope_id, GroupSubject.group_id == group_id)
            .order_by(GroupSubject.position, GroupSubject.id)
        ).all()
    )


class SchoolGroupsService:
    """Cada operación autoriza sesión → actor → ámbito dentro de su transacción.

    Ajeno e inexistente responden el mismo 404 porque toda consulta filtra por
    `scope_id` después de `authorize`.
    """

    def __init__(self, engine: Engine) -> None:
        self.engine = engine

    # ------------------------------------------------------------ escuelas

    def list_schools(self, actor, scope_id: UUID) -> dict:
        with Session(self.engine) as session, session.begin():
            authorize(session, actor, scope_id)
            rows = session.scalars(
                select(School)
                .where(School.scope_id == scope_id)
                .order_by(School.created_at, School.id)
            ).all()
            return {"items": [school_document(r) for r in rows]}

    def create_school(self, actor, scope_id: UUID, key: UUID, body: SchoolCreate):
        """`Idempotency-Key` es el ID: repetir la misma alta devuelve la misma fila."""
        with Session(self.engine) as session, session.begin():
            authorize(session, actor, scope_id)
            _lock_scope(session, scope_id)
            existing = session.scalar(
                select(School).where(School.id == key, School.scope_id == scope_id)
            )
            if existing is not None:
                if (existing.name, existing.shift) != (body.name, body.shift) or (
                    body.color not in (None, existing.color)
                ):
                    raise MaterialError(409, "conflict")
                return school_document(existing)
            count = session.scalar(
                select(func.count()).where(School.scope_id == scope_id)
            )
            if count >= MAX_SCHOOLS:
                raise MaterialError(422, "limit_reached")
            row = School(
                id=key,
                scope_id=scope_id,
                name=body.name,
                shift=body.shift,
                color=body.color or SCHOOL_PALETTE[count % len(SCHOOL_PALETTE)],
            )
            session.add(row)
            _flush_or_conflict(session)
            session.refresh(row)
            return school_document(row)

    def update_school(self, actor, scope_id, school_id, body: SchoolPatch) -> dict:
        with Session(self.engine) as session, session.begin():
            authorize(session, actor, scope_id)
            row = load_school(session, scope_id, school_id, lock=True)
            if body.expected_revision not in (None, row.revision):
                raise SchoolGroupConflict(school_document(row))
            _apply(row, body, ("name", "shift", "color"))
            session.flush()
            return school_document(row)

    def delete_school(self, actor, scope_id, school_id, confirm: str) -> None:
        with Session(self.engine) as session, session.begin():
            authorize(session, actor, scope_id)
            _lock_scope(session, scope_id)
            row = load_school(session, scope_id, school_id, lock=True)
            if confirm != row.name:
                raise MaterialError(422, "confirmation_required")
            # Purga primero cada grupo (incluyendo historial inmutable) con SECURITY DEFINER.
            group_ids = session.scalars(
                select(ClassGroup.id)
                .where(
                    ClassGroup.scope_id == scope_id, ClassGroup.school_id == school_id
                )
                .order_by(ClassGroup.id)
            ).all()
            for gid in group_ids:
                session.execute(
                    text("SELECT purge_group(:scope, :group)"),
                    {"scope": scope_id, "group": gid},
                )
            session.delete(row)

    # -------------------------------------------------------------- grupos

    def list_groups(self, actor, scope_id: UUID) -> dict:
        with Session(self.engine) as session, session.begin():
            authorize(session, actor, scope_id)
            groups = session.scalars(
                select(ClassGroup)
                .where(ClassGroup.scope_id == scope_id)
                .order_by(ClassGroup.created_at, ClassGroup.id)
            ).all()
            subjects = session.scalars(
                select(GroupSubject)
                .where(GroupSubject.scope_id == scope_id)
                .order_by(GroupSubject.position, GroupSubject.id)
            ).all()
            by_group: dict[UUID, list[GroupSubject]] = {}
            for sub in subjects:
                by_group.setdefault(sub.group_id, []).append(sub)
            return {
                "items": [group_document(g, by_group.get(g.id, [])) for g in groups]
            }

    def create_group(self, actor, scope_id: UUID, key: UUID, body: GroupCreate):
        with Session(self.engine) as session, session.begin():
            authorize(session, actor, scope_id)
            _lock_scope(session, scope_id)
            existing = session.scalar(
                select(ClassGroup).where(
                    ClassGroup.id == key, ClassGroup.scope_id == scope_id
                )
            )
            if existing is not None:
                from aulalista_api.group_records import GroupSchoolYear

                subjects = group_subjects(session, scope_id, key)
                year = session.get(GroupSchoolYear, key)
                year_bounds = (year.start_on, year.end_on) if year else (None, None)
                if (
                    (existing.school_id, existing.grade, existing.name)
                    != (body.school_id, body.grade, body.name)
                    or [s.name for s in subjects] != body.subjects
                    or year_bounds != (body.start_on, body.end_on)
                ):
                    raise MaterialError(409, "conflict")
                return group_document(existing, subjects)
            load_school(session, scope_id, body.school_id)
            count = session.scalar(
                select(func.count()).where(ClassGroup.scope_id == scope_id)
            )
            if count >= MAX_GROUPS:
                raise MaterialError(422, "limit_reached")
            group = ClassGroup(
                id=key,
                scope_id=scope_id,
                school_id=body.school_id,
                grade=body.grade,
                name=body.name,
            )
            session.add(group)
            _flush_or_conflict(session)
            from aulalista_api.group_records import GroupSchoolYear

            session.add(
                GroupSchoolYear(
                    group_id=key,
                    scope_id=scope_id,
                    start_on=body.start_on,
                    end_on=body.end_on,
                )
            )
            session.add_all(
                GroupSubject(
                    id=uuid4(),
                    scope_id=scope_id,
                    group_id=key,
                    name=name,
                    position=position,
                )
                for position, name in enumerate(body.subjects)
            )
            session.flush()
            session.refresh(group)
            return group_document(group, group_subjects(session, scope_id, key))

    def update_group(self, actor, scope_id, group_id, body: GroupPatch) -> dict:
        with Session(self.engine) as session, session.begin():
            authorize(session, actor, scope_id)
            row = load_group(session, scope_id, group_id, lock=True)
            subjects = group_subjects(session, scope_id, group_id)
            if body.expected_revision not in (None, row.revision):
                raise SchoolGroupConflict(group_document(row, subjects))
            if body.school_id not in (None, row.school_id):
                load_school(session, scope_id, body.school_id)
            _apply(row, body, ("school_id", "grade", "name"))
            session.flush()
            return group_document(row, subjects)

    def delete_group(self, actor, scope_id, group_id, confirm: str) -> None:
        with Session(self.engine) as session, session.begin():
            authorize(session, actor, scope_id)
            _lock_scope(session, scope_id)
            row = load_group(session, scope_id, group_id, lock=True)
            if confirm != group_label(row):
                raise MaterialError(422, "confirmation_required")
            session.execute(
                text("SELECT purge_group(:scope, :group)"),
                {"scope": scope_id, "group": group_id},
            )

    # ------------------------------------------------------------ materias

    def create_subject(self, actor, scope_id, group_id, key, body: SubjectCreate):
        with Session(self.engine) as session, session.begin():
            authorize(session, actor, scope_id)
            load_group(session, scope_id, group_id, lock=True)
            existing = session.scalar(
                select(GroupSubject).where(
                    GroupSubject.id == key, GroupSubject.scope_id == scope_id
                )
            )
            if existing is not None:
                if (existing.group_id, existing.name, existing.active_topic) != (
                    group_id,
                    body.name,
                    body.active_topic,
                ):
                    raise MaterialError(409, "conflict")
                return subject_document(existing)
            subjects = group_subjects(session, scope_id, group_id)
            if len(subjects) >= MAX_SUBJECTS_PER_GROUP:
                raise MaterialError(422, "limit_reached")
            row = GroupSubject(
                id=key,
                scope_id=scope_id,
                group_id=group_id,
                name=body.name,
                active_topic=body.active_topic,
                position=max((s.position for s in subjects), default=-1) + 1,
            )
            session.add(row)
            _flush_or_conflict(session)
            session.refresh(row)
            return subject_document(row)

    def update_subject(self, actor, scope_id, group_id, subject_id, body) -> dict:
        with Session(self.engine) as session, session.begin():
            authorize(session, actor, scope_id)
            row = load_subject(session, scope_id, group_id, subject_id, lock=True)
            if body.expected_revision not in (None, row.revision):
                raise SchoolGroupConflict(subject_document(row))
            _apply(row, body, ("name", "active_topic"))
            session.flush()
            return subject_document(row)

    def delete_subject(self, actor, scope_id, group_id, subject_id, confirm) -> None:
        with Session(self.engine) as session, session.begin():
            authorize(session, actor, scope_id)
            load_group(session, scope_id, group_id, lock=True)
            row = load_subject(session, scope_id, group_id, subject_id, lock=True)
            if confirm != row.name:
                raise MaterialError(422, "confirmation_required")
            session.delete(row)

    # --------------------------------------------------- selección activa

    def get_selection(self, actor, scope_id: UUID) -> dict:
        with Session(self.engine) as session, session.begin():
            authorize(session, actor, scope_id)
            return selection_document(session.get(WorkspaceSelection, scope_id))

    def put_selection(self, actor, scope_id: UUID, body: SelectionUpdate) -> dict:
        if body.subject_id is not None and body.group_id is None:
            raise MaterialError(422, "invalid_request")
        with Session(self.engine) as session, session.begin():
            authorize(session, actor, scope_id)
            if body.group_id is not None:
                load_group(session, scope_id, body.group_id)
            if body.subject_id is not None:
                load_subject(session, scope_id, body.group_id, body.subject_id)
            row = session.get(WorkspaceSelection, scope_id, with_for_update=True)
            if row is None:
                row = WorkspaceSelection(scope_id=scope_id, revision=0)
                session.add(row)
            row.active_group_id = body.group_id
            row.active_subject_id = body.subject_id
            row.agent_mode = body.agent_mode
            row.revision += 1
            _flush_or_conflict(session)
            return selection_document(row)
