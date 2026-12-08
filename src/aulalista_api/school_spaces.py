"""Organizador JSONB anterior de escuelas y materias (0014), sólo como esquema.

Desde 0020 la aplicación no lo lee ni lo escribe: `school_groups` es la única
fuente. El modelo se conserva para que el esquema declarado coincida con la base
hasta que 0022 retire la tabla (spec 0018, decisión 19).
"""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from sqlalchemy import DateTime, ForeignKey, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from aulalista_api.database import Base


class TeacherSchoolSpaces(Base):
    __tablename__ = "teacher_school_spaces"

    scope_id: Mapped[UUID] = mapped_column(
        ForeignKey("personal_scope.id"), primary_key=True
    )
    payload: Mapped[dict] = mapped_column(JSONB, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )
