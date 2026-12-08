"""Ciclo, alumnos, registros e historial de «Mi grupo» (spec 0018, migración 0021).

Sólo el modelo persistido. Las restricciones de dominio, los triggers y las
funciones de borrado viven en la migración; la API llega en un issue posterior.
Lo derivado (totales, trimestre de un registro, cumplimiento) no se guarda.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import (
    Date,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, ExcludeConstraint
from sqlalchemy.orm import Mapped, mapped_column

from aulalista_api.database import Base

GROUP = ["class_group.id", "class_group.scope_id"]
YEAR = ["group_school_year.group_id", "group_school_year.scope_id"]
STUDENT = ["student.id", "student.group_id", "student.scope_id"]


def _group_fk(table: str, target: list[str] = GROUP) -> ForeignKeyConstraint:
    return ForeignKeyConstraint(
        ["group_id", "scope_id"], target, name=f"fk_{table}_group", ondelete="CASCADE"
    )


def _student_fk(table: str, ondelete: str | None = "CASCADE") -> ForeignKeyConstraint:
    return ForeignKeyConstraint(
        ["student_id", "group_id", "scope_id"],
        STUDENT,
        name=f"fk_{table}_student",
        ondelete=ondelete,
    )


def _scope_index(table: str, *extra: str) -> Index:
    return Index(f"ix_{table}_scope_group", "scope_id", "group_id", *extra)


def _scope() -> Mapped[UUID]:
    return mapped_column(ForeignKey("personal_scope.id"))


def _revision() -> Mapped[int]:
    return mapped_column(server_default="1")


def _created() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), server_default=func.now())


class GroupSchoolYear(Base):
    __tablename__ = "group_school_year"
    __table_args__ = (
        UniqueConstraint("group_id", "scope_id", name="uq_group_school_year_scope"),
        _group_fk("group_school_year"),
        Index("ix_group_school_year_scope", "scope_id", "group_id"),
    )

    group_id: Mapped[UUID] = mapped_column(primary_key=True)
    scope_id: Mapped[UUID] = _scope()
    start_on: Mapped[date | None] = mapped_column(Date)
    end_on: Mapped[date | None] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(16), server_default="active")
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revision: Mapped[int] = _revision()


class GroupPeriod(Base):
    __tablename__ = "group_period"
    __table_args__ = (
        _group_fk("group_period", YEAR),
        ExcludeConstraint(
            ("group_id", "="),
            (text("daterange(start_on, end_on, '[]')"), "&&"),
            using="gist",
            name="ex_group_period_overlap",
        ),
        _scope_index("group_period"),
    )

    group_id: Mapped[UUID] = mapped_column(primary_key=True)
    n: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    scope_id: Mapped[UUID] = _scope()
    start_on: Mapped[date] = mapped_column(Date)
    end_on: Mapped[date] = mapped_column(Date)
    revision: Mapped[int] = _revision()


class GroupNonClassDay(Base):
    __tablename__ = "group_non_class_day"
    __table_args__ = (
        _group_fk("group_non_class_day", YEAR),
        _scope_index("group_non_class_day", "on_date"),
    )

    group_id: Mapped[UUID] = mapped_column(primary_key=True)
    on_date: Mapped[date] = mapped_column(Date, primary_key=True)
    scope_id: Mapped[UUID] = _scope()
    reason: Mapped[str] = mapped_column(String(16))
    label: Mapped[str] = mapped_column(String(80), server_default="")
    revision: Mapped[int] = _revision()


class Student(Base):
    __tablename__ = "student"
    __table_args__ = (
        UniqueConstraint("id", "group_id", "scope_id", name="uq_student_id_group"),
        UniqueConstraint("group_id", "list_number", name="uq_student_list_number"),
        _group_fk("student"),
        _scope_index("student"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    scope_id: Mapped[UUID] = _scope()
    group_id: Mapped[UUID]
    list_number: Mapped[int] = mapped_column(SmallInteger)
    name: Mapped[str] = mapped_column(String(120))
    joined_on: Mapped[date] = mapped_column(Date)
    left_on: Mapped[date | None] = mapped_column(Date)
    voided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    sex: Mapped[str | None] = mapped_column(String(1))
    repeater: Mapped[bool | None]
    own_name: Mapped[str | None] = mapped_column(String(16))
    writing_m1: Mapped[str | None] = mapped_column(String(24))
    writing_m2: Mapped[str | None] = mapped_column(String(24))
    writing_m3: Mapped[str | None] = mapped_column(String(24))
    sisat_lectura: Mapped[str | None] = mapped_column(String(16))
    sisat_escritura: Mapped[str | None] = mapped_column(String(16))
    sisat_calculo: Mapped[str | None] = mapped_column(String(16))
    notebooks: Mapped[str | None] = mapped_column(String(16))
    revision: Mapped[int] = _revision()
    created_at: Mapped[datetime] = _created()


class StudentSensitive(Base):
    """USAER/BAP: fuera del perfil, con vencimiento que fija un trigger."""

    __tablename__ = "student_sensitive"
    __table_args__ = (
        _student_fk("student_sensitive"),
        _scope_index("student_sensitive", "expires_on"),
    )

    student_id: Mapped[UUID] = mapped_column(primary_key=True)
    scope_id: Mapped[UUID] = _scope()
    group_id: Mapped[UUID]
    usaer_bap: Mapped[str] = mapped_column(String(500))
    expires_on: Mapped[date] = mapped_column(Date)
    revision: Mapped[int] = _revision()


class AttendanceMark(Base):
    __tablename__ = "attendance_mark"
    __table_args__ = (
        _student_fk("attendance_mark"),
        _scope_index("attendance_mark", "on_date"),
    )

    student_id: Mapped[UUID] = mapped_column(primary_key=True)
    on_date: Mapped[date] = mapped_column(Date, primary_key=True)
    scope_id: Mapped[UUID] = _scope()
    group_id: Mapped[UUID]
    status: Mapped[str] = mapped_column(String(8))
    revision: Mapped[int] = _revision()


class AttendanceDayClosed(Base):
    __tablename__ = "attendance_day_closed"
    __table_args__ = (
        _group_fk("attendance_day_closed"),
        _scope_index("attendance_day_closed", "on_date"),
    )

    group_id: Mapped[UUID] = mapped_column(primary_key=True)
    on_date: Mapped[date] = mapped_column(Date, primary_key=True)
    scope_id: Mapped[UUID] = _scope()
    created_at: Mapped[datetime] = _created()


class Participation(Base):
    __tablename__ = "participation"
    __table_args__ = (
        _student_fk("participation"),
        _scope_index("participation", "on_date"),
    )

    student_id: Mapped[UUID] = mapped_column(primary_key=True)
    on_date: Mapped[date] = mapped_column(Date, primary_key=True)
    scope_id: Mapped[UUID] = _scope()
    group_id: Mapped[UUID]
    count: Mapped[int] = mapped_column(SmallInteger)
    revision: Mapped[int] = _revision()


class BehaviorNote(Base):
    __tablename__ = "behavior_note"
    __table_args__ = (
        _student_fk("behavior_note"),
        _scope_index("behavior_note", "on_date"),
        Index("ix_behavior_note_student", "student_id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    scope_id: Mapped[UUID] = _scope()
    group_id: Mapped[UUID]
    student_id: Mapped[UUID]
    on_date: Mapped[date] = mapped_column(Date)
    note: Mapped[str] = mapped_column(String(1000))
    revision: Mapped[int] = _revision()
    created_at: Mapped[datetime] = _created()


class GroupAnnex(Base):
    __tablename__ = "group_annex"
    __table_args__ = (
        UniqueConstraint("id", "group_id", "scope_id", name="uq_group_annex_group"),
        _group_fk("group_annex"),
        ForeignKeyConstraint(
            ["printable_annex_id", "scope_id"],
            ["annex.id", "annex.scope_id"],
            name="fk_group_annex_printable",
            ondelete="SET NULL (printable_annex_id)",
        ),
        _scope_index("group_annex", "on_date"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    scope_id: Mapped[UUID] = _scope()
    group_id: Mapped[UUID]
    on_date: Mapped[date] = mapped_column(Date)
    title: Mapped[str] = mapped_column(String(200))
    subject: Mapped[str] = mapped_column(String(60), server_default="")
    project: Mapped[str] = mapped_column(String(120), server_default="")
    drive_url: Mapped[str | None] = mapped_column(String(2048))
    printable_annex_id: Mapped[UUID | None]
    revision: Mapped[int] = _revision()
    created_at: Mapped[datetime] = _created()


class AnnexMark(Base):
    __tablename__ = "annex_mark"
    __table_args__ = (
        ForeignKeyConstraint(
            ["annex_id", "group_id", "scope_id"],
            ["group_annex.id", "group_annex.group_id", "group_annex.scope_id"],
            name="fk_annex_mark_annex",
            ondelete="CASCADE",
        ),
        _student_fk("annex_mark"),
        _scope_index("annex_mark"),
        Index("ix_annex_mark_student", "student_id"),
    )

    annex_id: Mapped[UUID] = mapped_column(primary_key=True)
    student_id: Mapped[UUID] = mapped_column(primary_key=True)
    scope_id: Mapped[UUID] = _scope()
    group_id: Mapped[UUID]
    done: Mapped[bool]
    note: Mapped[str] = mapped_column(String(500), server_default="")
    revision: Mapped[int] = _revision()


class CustomContent(Base):
    __tablename__ = "custom_content"
    __table_args__ = (
        UniqueConstraint("id", "group_id", "scope_id", name="uq_custom_content_group"),
        _group_fk("custom_content"),
        _scope_index("custom_content"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    scope_id: Mapped[UUID] = _scope()
    group_id: Mapped[UUID]
    field: Mapped[str] = mapped_column(String(16))
    title: Mapped[str] = mapped_column(String(200))
    created_at: Mapped[datetime] = _created()


class Instrument(Base):
    __tablename__ = "instrument"
    __table_args__ = (
        UniqueConstraint("id", "group_id", "scope_id", name="uq_instrument_group"),
        _group_fk("instrument"),
        _scope_index("instrument"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    scope_id: Mapped[UUID] = _scope()
    group_id: Mapped[UUID]
    kind: Mapped[str] = mapped_column(String(16))
    title: Mapped[str] = mapped_column(String(200))
    project: Mapped[str] = mapped_column(String(120), server_default="")
    revision: Mapped[int] = _revision()
    created_at: Mapped[datetime] = _created()


class InstrumentItem(Base):
    """`content_key`: clave del catálogo versionado o `custom:<uuid>` del grupo."""

    __tablename__ = "instrument_item"
    __table_args__ = (
        UniqueConstraint(
            "instrument_id", "position", name="uq_instrument_item_position"
        ),
        ForeignKeyConstraint(
            ["instrument_id", "group_id", "scope_id"],
            ["instrument.id", "instrument.group_id", "instrument.scope_id"],
            name="fk_instrument_item_instrument",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["custom_content_id", "group_id", "scope_id"],
            ["custom_content.id", "custom_content.group_id", "custom_content.scope_id"],
            name="fk_instrument_item_custom_content",
            ondelete="CASCADE",
        ),
        _scope_index("instrument_item"),
    )

    instrument_id: Mapped[UUID] = mapped_column(primary_key=True)
    content_key: Mapped[str] = mapped_column(String(80), primary_key=True)
    scope_id: Mapped[UUID] = _scope()
    group_id: Mapped[UUID]
    custom_content_id: Mapped[UUID | None]
    position: Mapped[int] = mapped_column(SmallInteger)


class Grade(Base):
    __tablename__ = "grade"
    __table_args__ = (
        ForeignKeyConstraint(
            ["instrument_id", "group_id", "scope_id"],
            ["instrument.id", "instrument.group_id", "instrument.scope_id"],
            name="fk_grade_instrument",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["instrument_id", "content_key"],
            ["instrument_item.instrument_id", "instrument_item.content_key"],
            name="fk_grade_item",
            ondelete="CASCADE",
        ),
        _student_fk("grade"),
        _scope_index("grade"),
        Index("ix_grade_student", "student_id"),
    )

    instrument_id: Mapped[UUID] = mapped_column(primary_key=True)
    student_id: Mapped[UUID] = mapped_column(primary_key=True)
    content_key: Mapped[str] = mapped_column(String(80), primary_key=True)
    scope_id: Mapped[UUID] = _scope()
    group_id: Mapped[UUID]
    score: Mapped[int] = mapped_column(SmallInteger)
    on_date: Mapped[date] = mapped_column(Date)
    revision: Mapped[int] = _revision()


class PlanningAttachment(Base):
    __tablename__ = "planning_attachment"
    __table_args__ = (
        _group_fk("planning_attachment"),
        _scope_index("planning_attachment", "month"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    scope_id: Mapped[UUID] = _scope()
    group_id: Mapped[UUID]
    month: Mapped[str] = mapped_column(String(7))
    title: Mapped[str] = mapped_column(String(200))
    url: Mapped[str] = mapped_column(String(2048))
    created_at: Mapped[datetime] = _created()


class StudentPeriodComment(Base):
    __tablename__ = "student_period_comment"
    __table_args__ = (
        _student_fk("student_period_comment"),
        _scope_index("student_period_comment"),
    )

    student_id: Mapped[UUID] = mapped_column(primary_key=True)
    period_n: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    scope_id: Mapped[UUID] = _scope()
    group_id: Mapped[UUID]
    body: Mapped[str] = mapped_column(Text)
    revision: Mapped[int] = _revision()


class FichaMoment(Base):
    __tablename__ = "ficha_moment"
    __table_args__ = (_group_fk("ficha_moment"), _scope_index("ficha_moment"))

    group_id: Mapped[UUID] = mapped_column(primary_key=True)
    moment: Mapped[str] = mapped_column(String(32), primary_key=True)
    scope_id: Mapped[UUID] = _scope()
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB)
    revision: Mapped[int] = _revision()


class RezagoReport(Base):
    __tablename__ = "rezago_report"
    __table_args__ = (_group_fk("rezago_report"), _scope_index("rezago_report"))

    group_id: Mapped[UUID] = mapped_column(primary_key=True)
    period_key: Mapped[str] = mapped_column(String(32), primary_key=True)
    scope_id: Mapped[UUID] = _scope()
    payload: Mapped[dict[str, Any]] = mapped_column(JSONB)
    revision: Mapped[int] = _revision()


class GroupOperation(Base):
    """Recibo de una operación; `id` es el `Idempotency-Key`. Inmutable."""

    __tablename__ = "group_operation"
    __table_args__ = (
        UniqueConstraint("scope_id", "id", name="uq_group_operation_scope"),
        UniqueConstraint("id", "group_id", "scope_id", name="uq_group_operation_group"),
        ForeignKeyConstraint(
            ["group_id", "scope_id"], GROUP, name="fk_group_operation_group"
        ),
        ForeignKeyConstraint(
            ["undoes", "group_id", "scope_id"],
            [
                "group_operation.id",
                "group_operation.group_id",
                "group_operation.scope_id",
            ],
            name="fk_group_operation_undoes",
        ),
        _scope_index("group_operation", "created_at"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True)
    scope_id: Mapped[UUID] = _scope()
    group_id: Mapped[UUID]
    actor_id: Mapped[UUID] = mapped_column(ForeignKey("principal.id"))
    fingerprint: Mapped[str] = mapped_column(String(64))
    kind: Mapped[str] = mapped_column(String(40))
    group_revision: Mapped[int]
    undoes: Mapped[UUID | None]
    created_at: Mapped[datetime] = _created()


class GroupChange(Base):
    """Estado anterior y posterior de una fila; nunca contiene USAER/BAP."""

    __tablename__ = "group_change"
    __table_args__ = (
        ForeignKeyConstraint(
            ["operation_id", "group_id", "scope_id"],
            [
                "group_operation.id",
                "group_operation.group_id",
                "group_operation.scope_id",
            ],
            name="fk_group_change_operation",
        ),
        _student_fk("group_change", ondelete=None),
        _scope_index("group_change"),
        Index("ix_group_change_student", "student_id"),
    )

    operation_id: Mapped[UUID] = mapped_column(primary_key=True)
    seq: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    scope_id: Mapped[UUID] = _scope()
    group_id: Mapped[UUID]
    student_id: Mapped[UUID | None]
    entity: Mapped[str] = mapped_column(String(40))
    key: Mapped[Any] = mapped_column(JSONB(none_as_null=True))
    before: Mapped[Any | None] = mapped_column(JSONB(none_as_null=True))
    after: Mapped[Any | None] = mapped_column(JSONB(none_as_null=True))


class MaintenanceRun(Base):
    """Una fila por tarea y fecha local: la tarea diaria corre una vez."""

    __tablename__ = "maintenance_run"

    job: Mapped[str] = mapped_column(String(40), primary_key=True)
    local_date: Mapped[date] = mapped_column(Date, primary_key=True)
    started_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    result: Mapped[Any | None] = mapped_column(JSONB(none_as_null=True))
