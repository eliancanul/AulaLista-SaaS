"""Escuelas, grupos y materias relacionales por ámbito (spec 0018, migración 0020).

Sólo el modelo persistido. La API que los lee y escribe llega en un issue posterior;
mientras tanto `teacher_school_spaces` sigue siendo la fuente del organizador.
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from sqlalchemy import (
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column

from aulalista_api.database import Base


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
