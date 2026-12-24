"""Documento completo del grupo y operaciones atómicas base (spec 0018, #181).

Una operación bloquea `class_group FOR UPDATE`, purga USAER/BAP vencido, valida
idempotencia por huella SHA-256, ejecuta todos los pasos en una sola transacción
y registra `group_operation` + `group_change`.

Pasos incluidos en este corte (#181):
- Alumnos: `student.add`, `student.profile`, `student.rename`, `student.void`,
  `student.withdraw`, más el borrado permanente `DELETE .../students/{student}`.
- Ciclo escolar: `school_year.bounds`, `period.set`, `non_class_day.set`,
  `school_year.archive`.
"""

from __future__ import annotations

import hashlib
import json
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Annotated, Any, Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictInt,
    field_validator,
    model_validator,
)
from sqlalchemy import delete, func, or_, select, text
from sqlalchemy.engine import Engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from aulalista_api.group_ops_bitacora import BITACORA_HANDLERS, BitacoraStep
from aulalista_api.group_ops_documentos import DOCUMENTOS_HANDLERS, DocumentosStep
from aulalista_api.group_ops_evaluar import EVALUAR_ENTREGA_HANDLERS, EvaluarEntregaStep
from aulalista_api.group_ops_undo import apply_reverse_changes
from aulalista_api.group_records import (
    AnnexMark,
    AttendanceDayClosed,
    AttendanceMark,
    BehaviorNote,
    CustomContent,
    FichaMoment,
    Grade,
    GroupAnnex,
    GroupChange,
    GroupNonClassDay,
    GroupOperation,
    GroupPeriod,
    GroupSchoolYear,
    Instrument,
    InstrumentItem,
    Participation,
    PlanningAttachment,
    RezagoReport,
    Student,
    StudentPeriodComment,
    StudentSensitive,
)
from aulalista_api.materials import MaterialError, authorize
from aulalista_api.school_groups import (
    ClassGroup,
    School,
    SchoolGroupConflict,
    load_group,
)

MEXICO_TZ = ZoneInfo("America/Mexico_City")
MAX_STUDENTS_PER_GROUP = 60
MAX_OPERATION_STEPS = 100
MAX_GROUP_DOCUMENT_BYTES = 2 * 1024 * 1024  # 2 MiB (spec 0018, decisión 23)

WritingLevel = Literal["presilabico", "silabico", "silabico_alfabetico", "alfabetico"]
SisatLevel = Literal["esperado", "en_desarrollo", "requiere_apoyo"]
StudentSex = Literal["F", "M"]
OwnNameLevel = Literal["si", "en_proceso", "no"]
NotebooksStatus = Literal["al_dia", "incompletas", "sin_trabajo"]
NonClassReason = Literal["cte", "holiday", "vacation"]


def default_now_mx() -> datetime:
    return datetime.now(MEXICO_TZ)


def _clean_text(value: str, *, low: int, high: int) -> str:
    cleaned = value.strip()
    if "\x00" in cleaned or not low <= len(cleaned) <= high:
        raise ValueError("invalid_text")
    return cleaned


class _StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class WritingLevelPatch(_StrictModel):
    m1: WritingLevel | None = None
    m2: WritingLevel | None = None
    m3: WritingLevel | None = None


class SisatPatch(_StrictModel):
    lectura: SisatLevel | None = None
    escritura: SisatLevel | None = None
    calculo: SisatLevel | None = None


class StudentAddStep(_StrictModel):
    type: Literal["student.add"]
    id: UUID
    name: str
    joined_on: date
    sex: StudentSex | None = None
    repeater: StrictBool | None = None
    own_name: OwnNameLevel | None = None
    writing_level: WritingLevelPatch | None = None
    sisat: SisatPatch | None = None
    notebooks: NotebooksStatus | None = None
    usaer_bap: str | None = None

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        return _clean_text(v, low=1, high=120)

    @field_validator("usaer_bap")
    @classmethod
    def _usaer(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip()
        if "\x00" in cleaned or len(cleaned) > 500:
            raise ValueError("invalid_text")
        return cleaned or None


class StudentProfileStep(_StrictModel):
    type: Literal["student.profile"]
    student_id: UUID
    expected_revision: StrictInt = Field(ge=1)
    sex: StudentSex | None = None
    repeater: StrictBool | None = None
    own_name: OwnNameLevel | None = None
    writing_level: WritingLevelPatch | None = None
    sisat: SisatPatch | None = None
    notebooks: NotebooksStatus | None = None
    usaer_bap: str | None = None

    @field_validator("usaer_bap")
    @classmethod
    def _usaer(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip()
        if "\x00" in cleaned or len(cleaned) > 500:
            raise ValueError("invalid_text")
        return cleaned or None


class StudentRenameStep(_StrictModel):
    type: Literal["student.rename"]
    student_id: UUID
    name: str
    expected_revision: StrictInt = Field(ge=1)

    @field_validator("name")
    @classmethod
    def _name(cls, v: str) -> str:
        return _clean_text(v, low=1, high=120)


class StudentVoidStep(_StrictModel):
    type: Literal["student.void"]
    student_id: UUID
    expected_revision: StrictInt = Field(ge=1)


class StudentWithdrawStep(_StrictModel):
    type: Literal["student.withdraw"]
    student_id: UUID
    left_on: date
    expected_revision: StrictInt = Field(ge=1)


class SchoolYearBoundsStep(_StrictModel):
    type: Literal["school_year.bounds"]
    start_on: date | None = None
    end_on: date | None = None
    expected_revision: StrictInt = Field(ge=1)

    @model_validator(mode="after")
    def _bounds(self):
        if self.start_on and self.end_on and self.start_on > self.end_on:
            raise ValueError("invalid_bounds")
        return self


class PeriodSetStep(_StrictModel):
    type: Literal["period.set"]
    n: Literal[1, 2, 3]
    start_on: date
    end_on: date
    expected_revision: StrictInt = Field(ge=0)

    @model_validator(mode="after")
    def _bounds(self):
        if self.start_on > self.end_on:
            raise ValueError("invalid_bounds")
        return self


class NonClassDaySetStep(_StrictModel):
    type: Literal["non_class_day.set"]
    date: date
    reason: NonClassReason | None = None
    label: str = ""
    expected_revision: StrictInt = Field(ge=0)

    @field_validator("label")
    @classmethod
    def _label(cls, v: str) -> str:
        return _clean_text(v, low=0, high=80)


class SchoolYearArchiveStep(_StrictModel):
    type: Literal["school_year.archive"]
    confirm: StrictBool
    expected_revision: StrictInt = Field(ge=1)


OperationStep = Annotated[
    StudentAddStep
    | StudentProfileStep
    | StudentRenameStep
    | StudentVoidStep
    | StudentWithdrawStep
    | SchoolYearBoundsStep
    | PeriodSetStep
    | NonClassDaySetStep
    | SchoolYearArchiveStep
    | BitacoraStep
    | EvaluarEntregaStep
    | DocumentosStep,
    Field(discriminator="type"),
]


class OperationsRequest(_StrictModel):
    steps: list[OperationStep] = Field(min_length=1, max_length=MAX_OPERATION_STEPS)


# ----------------------------------------------------------- serialización


def _iso_date(value: date | None) -> str | None:
    return value.isoformat() if value is not None else None


def _iso_dt(value: datetime | None) -> str | None:
    return value.astimezone(UTC).isoformat() if value is not None else None


def student_history_document(row: Student) -> dict[str, Any]:
    """Representación de `student` para historial y conflictos (nunca incluye USAER/BAP)."""
    return {
        "id": str(row.id),
        "group_id": str(row.group_id),
        "list_number": row.list_number,
        "name": row.name,
        "joined_on": row.joined_on.isoformat(),
        "left_on": _iso_date(row.left_on),
        "voided_at": _iso_dt(row.voided_at),
        "sex": row.sex,
        "repeater": row.repeater,
        "own_name": row.own_name,
        "writing_level": {
            "m1": row.writing_m1,
            "m2": row.writing_m2,
            "m3": row.writing_m3,
        },
        "sisat": {
            "lectura": row.sisat_lectura,
            "escritura": row.sisat_escritura,
            "calculo": row.sisat_calculo,
        },
        "notebooks": row.notebooks,
        "revision": row.revision,
    }


def school_year_history_document(row: GroupSchoolYear) -> dict[str, Any]:
    return {
        "group_id": str(row.group_id),
        "start_on": _iso_date(row.start_on),
        "end_on": _iso_date(row.end_on),
        "status": row.status,
        "archived_at": _iso_dt(row.archived_at),
        "revision": row.revision,
    }


def period_document(row: GroupPeriod) -> dict[str, Any]:
    return {
        "n": row.n,
        "start_on": row.start_on.isoformat(),
        "end_on": row.end_on.isoformat(),
        "revision": row.revision,
    }


def non_class_day_document(row: GroupNonClassDay) -> dict[str, Any]:
    return {
        "date": row.on_date.isoformat(),
        "reason": row.reason,
        "label": row.label,
        "revision": row.revision,
    }


def _change_receipt(change: GroupChange) -> dict[str, Any]:
    revision = (
        change.after.get("revision")
        if isinstance(change.after, dict) and "revision" in change.after
        else None
    )
    return {
        "entity": change.entity,
        "key": change.key,
        "revision": revision,
        "value": change.after,
    }


def operation_receipt(op: GroupOperation, changes: list[GroupChange]) -> dict[str, Any]:
    return {
        "operation_id": str(op.id),
        "group_revision": op.group_revision,
        "kind": op.kind,
        "undoes": str(op.undoes) if op.undoes is not None else None,
        "created_at": op.created_at.astimezone(UTC).isoformat(),
        "changes": [_change_receipt(c) for c in changes],
    }


def _operation_fingerprint(group_id: UUID, body: OperationsRequest) -> str:
    canonical = {
        "group": str(group_id),
        "steps": [
            step.model_dump(mode="json", exclude_unset=True) for step in body.steps
        ],
    }
    encoded = json.dumps(
        canonical, sort_keys=True, separators=(",", ":"), ensure_ascii=False
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _operation_kind(steps: list[OperationStep]) -> str:
    kinds = {step.type for step in steps}
    return next(iter(kinds)) if len(kinds) == 1 else "batch"


def _translate_db_error(error: IntegrityError) -> MaterialError:
    orig = error.orig
    sqlstate = getattr(orig, "sqlstate", None)
    message = str(orig)
    for token, status in (
        ("period_outside_year", 422),
        ("not_enrolled", 422),
        ("usaer_requires_end_date", 422),
        ("kind_locked", 422),
        ("archived", 409),
    ):
        if token in message:
            return MaterialError(status, token)
    if sqlstate == "23P01" or "ex_group_period_overlap" in message:
        return MaterialError(422, "invalid_request")
    if sqlstate == "23505":
        return MaterialError(409, "conflict")
    if sqlstate == "23514":
        return MaterialError(422, "invalid_request")
    return MaterialError(409, "conflict")


# ----------------------------------------------------------- ejecución


@dataclass
class _OpContext:
    session: Session
    scope_id: UUID
    group: ClassGroup
    school_year: GroupSchoolYear
    today_mx: date
    tomorrow_mx: date
    now_utc: datetime
    changes: list[GroupChange]

    def record(
        self,
        *,
        entity: str,
        key: dict[str, Any],
        before: dict[str, Any] | None,
        after: dict[str, Any] | None,
        student_id: UUID | None = None,
    ) -> None:
        self.changes.append(
            GroupChange(
                seq=len(self.changes),
                scope_id=self.scope_id,
                group_id=self.group.id,
                student_id=student_id,
                entity=entity,
                key=key,
                before=before,
                after=after,
            )
        )


def _purge_expired_sensitive(
    session: Session, scope_id: UUID, group_id: UUID, today_mx: date
) -> None:
    session.execute(
        delete(StudentSensitive).where(
            StudentSensitive.scope_id == scope_id,
            StudentSensitive.group_id == group_id,
            StudentSensitive.expires_on <= today_mx,
        )
    )


def _load_or_create_school_year(
    session: Session, scope_id: UUID, group_id: UUID, *, lock: bool
) -> GroupSchoolYear:
    query = select(GroupSchoolYear).where(
        GroupSchoolYear.group_id == group_id, GroupSchoolYear.scope_id == scope_id
    )
    row = session.scalar(query.with_for_update() if lock else query)
    if row is None:
        row = GroupSchoolYear(group_id=group_id, scope_id=scope_id)
        session.add(row)
        session.flush()
    return row


def _load_student(
    session: Session, scope_id: UUID, group_id: UUID, student_id: UUID, *, lock: bool
) -> Student:
    query = select(Student).where(
        Student.id == student_id,
        Student.group_id == group_id,
        Student.scope_id == scope_id,
    )
    row = session.scalar(query.with_for_update() if lock else query)
    if row is None:
        raise MaterialError(404, "not_found")
    return row


def _check_not_future(d: date, tomorrow_mx: date) -> None:
    if d > tomorrow_mx:
        raise MaterialError(422, "invalid_request")


def _upsert_sensitive(ctx: _OpContext, student: Student, value: str | None) -> bool:
    existing = ctx.session.scalar(
        select(StudentSensitive)
        .where(
            StudentSensitive.student_id == student.id,
            StudentSensitive.group_id == ctx.group.id,
            StudentSensitive.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if value is None:
        if existing is None:
            return False
        ctx.session.delete(existing)
        ctx.session.flush()
        ctx.record(
            entity="student_sensitive",
            student_id=student.id,
            key={"student_id": str(student.id)},
            before=None,
            after=None,
        )
        return True
    if ctx.school_year.end_on is None:
        raise MaterialError(422, "usaer_requires_end_date")
    expires_on = ctx.school_year.end_on + timedelta(days=1)
    if existing is None:
        ctx.session.add(
            StudentSensitive(
                student_id=student.id,
                scope_id=ctx.scope_id,
                group_id=ctx.group.id,
                usaer_bap=value,
                expires_on=expires_on,
            )
        )
    else:
        if existing.usaer_bap == value:
            return False
        existing.usaer_bap = value
        existing.expires_on = expires_on
        existing.revision += 1
    ctx.session.flush()
    ctx.record(
        entity="student_sensitive",
        student_id=student.id,
        key={"student_id": str(student.id)},
        before=None,
        after=None,
    )
    return True


def _enrolled_count(ctx: _OpContext) -> int:
    """Cuentan los inscritos, igual que en pantalla: una baja deja su lugar."""
    return ctx.session.scalar(
        select(func.count()).where(
            Student.scope_id == ctx.scope_id,
            Student.group_id == ctx.group.id,
            Student.voided_at.is_(None),
            or_(Student.left_on.is_(None), Student.left_on > ctx.today_mx),
        )
    )


def _apply_student_add(ctx: _OpContext, step: StudentAddStep) -> None:
    _check_not_future(step.joined_on, ctx.tomorrow_mx)
    if _enrolled_count(ctx) >= MAX_STUDENTS_PER_GROUP:
        raise MaterialError(422, "limit_reached")
    max_list = ctx.session.scalar(
        select(func.coalesce(func.max(Student.list_number), 0)).where(
            Student.scope_id == ctx.scope_id, Student.group_id == ctx.group.id
        )
    )
    wl = step.writing_level
    sisat = step.sisat
    student = Student(
        id=step.id,
        scope_id=ctx.scope_id,
        group_id=ctx.group.id,
        list_number=int(max_list) + 1,
        name=step.name,
        joined_on=step.joined_on,
        sex=step.sex,
        repeater=step.repeater,
        own_name=step.own_name,
        writing_m1=wl.m1 if wl else None,
        writing_m2=wl.m2 if wl else None,
        writing_m3=wl.m3 if wl else None,
        sisat_lectura=sisat.lectura if sisat else None,
        sisat_escritura=sisat.escritura if sisat else None,
        sisat_calculo=sisat.calculo if sisat else None,
        notebooks=step.notebooks,
    )
    ctx.session.add(student)
    ctx.session.flush()
    ctx.session.refresh(student)
    ctx.record(
        entity="student",
        student_id=student.id,
        key={"id": str(student.id)},
        before=None,
        after=student_history_document(student),
    )
    if step.usaer_bap is not None:
        _upsert_sensitive(ctx, student, step.usaer_bap)


def _apply_student_profile(ctx: _OpContext, step: StudentProfileStep) -> None:
    student = _load_student(
        ctx.session, ctx.scope_id, ctx.group.id, step.student_id, lock=True
    )
    if student.revision != step.expected_revision:
        raise SchoolGroupConflict(student_history_document(student))
    if student.voided_at is not None:
        raise MaterialError(422, "not_enrolled")

    before = student_history_document(student)
    fields_set = step.model_fields_set
    changed_student = False
    for attr in ("sex", "repeater", "own_name", "notebooks"):
        if attr in fields_set:
            value = getattr(step, attr)
            if getattr(student, attr) != value:
                setattr(student, attr, value)
                changed_student = True
    if "writing_level" in fields_set:
        if step.writing_level is None:
            for col in ("writing_m1", "writing_m2", "writing_m3"):
                if getattr(student, col) is not None:
                    setattr(student, col, None)
                    changed_student = True
        else:
            for key, col in (
                ("m1", "writing_m1"),
                ("m2", "writing_m2"),
                ("m3", "writing_m3"),
            ):
                if key in step.writing_level.model_fields_set:
                    value = getattr(step.writing_level, key)
                    if getattr(student, col) != value:
                        setattr(student, col, value)
                        changed_student = True
    if "sisat" in fields_set:
        if step.sisat is None:
            for col in ("sisat_lectura", "sisat_escritura", "sisat_calculo"):
                if getattr(student, col) is not None:
                    setattr(student, col, None)
                    changed_student = True
        else:
            for key, col in (
                ("lectura", "sisat_lectura"),
                ("escritura", "sisat_escritura"),
                ("calculo", "sisat_calculo"),
            ):
                if key in step.sisat.model_fields_set:
                    value = getattr(step.sisat, key)
                    if getattr(student, col) != value:
                        setattr(student, col, value)
                        changed_student = True

    changed_sensitive = False
    if "usaer_bap" in fields_set:
        changed_sensitive = _upsert_sensitive(ctx, student, step.usaer_bap)

    if changed_student or changed_sensitive:
        student.revision += 1
        ctx.session.flush()
    ctx.record(
        entity="student",
        student_id=student.id,
        key={"id": str(student.id)},
        before=before,
        after=student_history_document(student),
    )


def _apply_student_rename(ctx: _OpContext, step: StudentRenameStep) -> None:
    student = _load_student(
        ctx.session, ctx.scope_id, ctx.group.id, step.student_id, lock=True
    )
    if student.revision != step.expected_revision:
        raise SchoolGroupConflict(student_history_document(student))
    if student.voided_at is not None:
        raise MaterialError(422, "not_enrolled")
    before = student_history_document(student)
    if student.name != step.name:
        student.name = step.name
        student.revision += 1
        ctx.session.flush()
    ctx.record(
        entity="student",
        student_id=student.id,
        key={"id": str(student.id)},
        before=before,
        after=student_history_document(student),
    )


def _apply_student_void(ctx: _OpContext, step: StudentVoidStep) -> None:
    student = _load_student(
        ctx.session, ctx.scope_id, ctx.group.id, step.student_id, lock=True
    )
    if student.revision != step.expected_revision:
        raise SchoolGroupConflict(student_history_document(student))
    before = student_history_document(student)
    if student.voided_at is None:
        student.voided_at = ctx.now_utc
        student.revision += 1
        ctx.session.flush()
    ctx.record(
        entity="student",
        student_id=student.id,
        key={"id": str(student.id)},
        before=before,
        after=student_history_document(student),
    )


def _apply_student_withdraw(ctx: _OpContext, step: StudentWithdrawStep) -> None:
    _check_not_future(step.left_on, ctx.tomorrow_mx)
    student = _load_student(
        ctx.session, ctx.scope_id, ctx.group.id, step.student_id, lock=True
    )
    if student.revision != step.expected_revision:
        raise SchoolGroupConflict(student_history_document(student))
    if student.voided_at is not None:
        raise MaterialError(422, "not_enrolled")
    if step.left_on <= student.joined_on:
        raise MaterialError(422, "invalid_request")
    before = student_history_document(student)
    if student.left_on != step.left_on:
        student.left_on = step.left_on
        student.revision += 1
        ctx.session.flush()
    ctx.record(
        entity="student",
        student_id=student.id,
        key={"id": str(student.id)},
        before=before,
        after=student_history_document(student),
    )


def _apply_school_year_bounds(ctx: _OpContext, step: SchoolYearBoundsStep) -> None:
    year = ctx.school_year
    if year.revision != step.expected_revision:
        raise SchoolGroupConflict(school_year_history_document(year))
    before = school_year_history_document(year)
    if (year.start_on, year.end_on) != (step.start_on, step.end_on):
        year.start_on = step.start_on
        year.end_on = step.end_on
        year.revision += 1
        ctx.session.flush()
    ctx.record(
        entity="group_school_year",
        key={"group_id": str(ctx.group.id)},
        before=before,
        after=school_year_history_document(year),
    )


def _apply_period_set(ctx: _OpContext, step: PeriodSetStep) -> None:
    row = ctx.session.scalar(
        select(GroupPeriod)
        .where(
            GroupPeriod.group_id == ctx.group.id,
            GroupPeriod.n == step.n,
            GroupPeriod.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if step.expected_revision == 0:
        if row is not None:
            raise SchoolGroupConflict(period_document(row))
        row = GroupPeriod(
            group_id=ctx.group.id,
            n=step.n,
            scope_id=ctx.scope_id,
            start_on=step.start_on,
            end_on=step.end_on,
        )
        ctx.session.add(row)
        ctx.session.flush()
        ctx.session.refresh(row)
        ctx.record(
            entity="group_period",
            key={"n": step.n},
            before=None,
            after=period_document(row),
        )
        return

    if row is None:
        raise SchoolGroupConflict(None)
    if row.revision != step.expected_revision:
        raise SchoolGroupConflict(period_document(row))
    before = period_document(row)
    if (row.start_on, row.end_on) != (step.start_on, step.end_on):
        row.start_on = step.start_on
        row.end_on = step.end_on
        row.revision += 1
        ctx.session.flush()
    ctx.record(
        entity="group_period",
        key={"n": step.n},
        before=before,
        after=period_document(row),
    )


def _apply_non_class_day_set(ctx: _OpContext, step: NonClassDaySetStep) -> None:
    row = ctx.session.scalar(
        select(GroupNonClassDay)
        .where(
            GroupNonClassDay.group_id == ctx.group.id,
            GroupNonClassDay.on_date == step.date,
            GroupNonClassDay.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if step.reason is None:
        if row is None:
            if step.expected_revision != 0:
                raise SchoolGroupConflict(None)
            return
        if row.revision != step.expected_revision:
            raise SchoolGroupConflict(non_class_day_document(row))
        before = non_class_day_document(row)
        ctx.session.delete(row)
        ctx.session.flush()
        ctx.record(
            entity="group_non_class_day",
            key={"date": step.date.isoformat()},
            before=before,
            after=None,
        )
        return

    if step.expected_revision == 0:
        if row is not None:
            raise SchoolGroupConflict(non_class_day_document(row))
        row = GroupNonClassDay(
            group_id=ctx.group.id,
            on_date=step.date,
            scope_id=ctx.scope_id,
            reason=step.reason,
            label=step.label,
        )
        ctx.session.add(row)
        ctx.session.flush()
        ctx.session.refresh(row)
        ctx.record(
            entity="group_non_class_day",
            key={"date": step.date.isoformat()},
            before=None,
            after=non_class_day_document(row),
        )
        return

    if row is None:
        raise SchoolGroupConflict(None)
    if row.revision != step.expected_revision:
        raise SchoolGroupConflict(non_class_day_document(row))
    before = non_class_day_document(row)
    if (row.reason, row.label) != (step.reason, step.label):
        row.reason = step.reason
        row.label = step.label
        row.revision += 1
        ctx.session.flush()
    ctx.record(
        entity="group_non_class_day",
        key={"date": step.date.isoformat()},
        before=before,
        after=non_class_day_document(row),
    )


def _apply_school_year_archive(ctx: _OpContext, step: SchoolYearArchiveStep) -> None:
    if not step.confirm:
        raise MaterialError(422, "confirmation_required")
    year = ctx.school_year
    if year.revision != step.expected_revision:
        raise SchoolGroupConflict(school_year_history_document(year))
    if year.end_on is None or ctx.today_mx <= year.end_on:
        raise MaterialError(422, "year_not_ended")
    before = school_year_history_document(year)
    year.status = "archived"
    year.archived_at = ctx.now_utc
    year.revision += 1
    ctx.session.flush()
    ctx.record(
        entity="group_school_year",
        key={"group_id": str(ctx.group.id)},
        before=before,
        after=school_year_history_document(year),
    )


_STEP_HANDLERS: dict[str, Callable[[_OpContext, Any], None]] = {
    "student.add": _apply_student_add,
    "student.profile": _apply_student_profile,
    "student.rename": _apply_student_rename,
    "student.void": _apply_student_void,
    "student.withdraw": _apply_student_withdraw,
    "school_year.bounds": _apply_school_year_bounds,
    "period.set": _apply_period_set,
    "non_class_day.set": _apply_non_class_day_set,
    "school_year.archive": _apply_school_year_archive,
    **BITACORA_HANDLERS,
    **EVALUAR_ENTREGA_HANDLERS,
    **DOCUMENTOS_HANDLERS,
}


class GroupOperationsService:
    """Lectura del ciclo completo, operaciones atómicas y borrado de alumnos."""

    def __init__(
        self, engine: Engine, *, clock: Callable[[], datetime] = default_now_mx
    ) -> None:
        self.engine = engine
        self._clock = clock

    def get_group_document_bytes(self, actor, scope_id: UUID, group_id: UUID) -> bytes:
        scope_id = UUID(str(scope_id))
        group_id = UUID(str(group_id))
        now_mx = self._clock().astimezone(MEXICO_TZ)
        today_mx = now_mx.date()
        with Session(self.engine) as session, session.begin():
            authorize(session, actor, scope_id)
            group = load_group(session, scope_id, group_id)
            school = session.scalar(
                select(School).where(
                    School.id == group.school_id, School.scope_id == scope_id
                )
            )
            year = _load_or_create_school_year(session, scope_id, group_id, lock=False)
            _purge_expired_sensitive(session, scope_id, group_id, today_mx)

            periods = session.scalars(
                select(GroupPeriod)
                .where(
                    GroupPeriod.scope_id == scope_id, GroupPeriod.group_id == group_id
                )
                .order_by(GroupPeriod.n)
            ).all()
            non_class_days = session.scalars(
                select(GroupNonClassDay)
                .where(
                    GroupNonClassDay.scope_id == scope_id,
                    GroupNonClassDay.group_id == group_id,
                )
                .order_by(GroupNonClassDay.on_date)
            ).all()
            students = session.scalars(
                select(Student)
                .where(Student.scope_id == scope_id, Student.group_id == group_id)
                .order_by(Student.list_number, Student.id)
            ).all()
            sensitive_rows = session.scalars(
                select(StudentSensitive).where(
                    StudentSensitive.scope_id == scope_id,
                    StudentSensitive.group_id == group_id,
                    StudentSensitive.expires_on > today_mx,
                )
            ).all()
            sensitive_by_student = {row.student_id: row for row in sensitive_rows}

            attendance = session.scalars(
                select(AttendanceMark)
                .where(
                    AttendanceMark.scope_id == scope_id,
                    AttendanceMark.group_id == group_id,
                )
                .order_by(AttendanceMark.on_date, AttendanceMark.student_id)
            ).all()
            attendance_taken = session.scalars(
                select(AttendanceDayClosed.on_date)
                .where(
                    AttendanceDayClosed.scope_id == scope_id,
                    AttendanceDayClosed.group_id == group_id,
                )
                .order_by(AttendanceDayClosed.on_date)
            ).all()
            participations = session.scalars(
                select(Participation)
                .where(
                    Participation.scope_id == scope_id,
                    Participation.group_id == group_id,
                )
                .order_by(Participation.on_date, Participation.student_id)
            ).all()
            behavior_notes = session.scalars(
                select(BehaviorNote)
                .where(
                    BehaviorNote.scope_id == scope_id,
                    BehaviorNote.group_id == group_id,
                )
                .order_by(
                    BehaviorNote.on_date, BehaviorNote.created_at, BehaviorNote.id
                )
            ).all()
            annexes = session.scalars(
                select(GroupAnnex)
                .where(GroupAnnex.scope_id == scope_id, GroupAnnex.group_id == group_id)
                .order_by(GroupAnnex.on_date, GroupAnnex.created_at, GroupAnnex.id)
            ).all()
            annex_marks = session.scalars(
                select(AnnexMark)
                .where(AnnexMark.scope_id == scope_id, AnnexMark.group_id == group_id)
                .order_by(AnnexMark.annex_id, AnnexMark.student_id)
            ).all()
            custom_contents = session.scalars(
                select(CustomContent)
                .where(
                    CustomContent.scope_id == scope_id,
                    CustomContent.group_id == group_id,
                )
                .order_by(CustomContent.created_at, CustomContent.id)
            ).all()
            instruments = session.scalars(
                select(Instrument)
                .where(Instrument.scope_id == scope_id, Instrument.group_id == group_id)
                .order_by(Instrument.created_at, Instrument.id)
            ).all()
            instrument_items = session.scalars(
                select(InstrumentItem)
                .where(
                    InstrumentItem.scope_id == scope_id,
                    InstrumentItem.group_id == group_id,
                )
                .order_by(
                    InstrumentItem.instrument_id,
                    InstrumentItem.position,
                    InstrumentItem.content_key,
                )
            ).all()
            items_by_instrument: dict[UUID, list[InstrumentItem]] = {}
            for item in instrument_items:
                items_by_instrument.setdefault(item.instrument_id, []).append(item)

            grades = session.scalars(
                select(Grade)
                .where(Grade.scope_id == scope_id, Grade.group_id == group_id)
                .order_by(Grade.instrument_id, Grade.student_id, Grade.content_key)
            ).all()
            attachments = session.scalars(
                select(PlanningAttachment)
                .where(
                    PlanningAttachment.scope_id == scope_id,
                    PlanningAttachment.group_id == group_id,
                )
                .order_by(
                    PlanningAttachment.month,
                    PlanningAttachment.created_at,
                    PlanningAttachment.id,
                )
            ).all()
            comments = session.scalars(
                select(StudentPeriodComment)
                .where(
                    StudentPeriodComment.scope_id == scope_id,
                    StudentPeriodComment.group_id == group_id,
                )
                .order_by(
                    StudentPeriodComment.student_id, StudentPeriodComment.period_n
                )
            ).all()
            ficha_moments = session.scalars(
                select(FichaMoment)
                .where(
                    FichaMoment.scope_id == scope_id, FichaMoment.group_id == group_id
                )
                .order_by(FichaMoment.moment)
            ).all()
            rezago_reports = session.scalars(
                select(RezagoReport)
                .where(
                    RezagoReport.scope_id == scope_id, RezagoReport.group_id == group_id
                )
                .order_by(RezagoReport.period_key)
            ).all()

            student_docs = []
            for s in students:
                doc = student_history_document(s)
                sens = sensitive_by_student.get(s.id)
                doc["usaer_bap"] = sens.usaer_bap if sens is not None else None
                doc["usaer_bap_revision"] = sens.revision if sens is not None else 0
                student_docs.append(doc)

            payload = {
                "group": {
                    "id": str(group.id),
                    "school_id": str(group.school_id),
                    "school": school.name if school is not None else "",
                    "grade": group.grade,
                    "name": group.name,
                    "revision": group.revision,
                },
                "school_year": {
                    **school_year_history_document(year),
                    "periods": [period_document(p) for p in periods],
                    "non_class_days": [
                        non_class_day_document(d) for d in non_class_days
                    ],
                },
                "students": student_docs,
                "attendance": [
                    {
                        "student_id": str(a.student_id),
                        "date": a.on_date.isoformat(),
                        "status": a.status,
                        "revision": a.revision,
                    }
                    for a in attendance
                ],
                "attendance_taken": [d.isoformat() for d in attendance_taken],
                "participations": [
                    {
                        "student_id": str(p.student_id),
                        "date": p.on_date.isoformat(),
                        "count": p.count,
                        "revision": p.revision,
                    }
                    for p in participations
                ],
                "behavior_notes": [
                    {
                        "id": str(n.id),
                        "student_id": str(n.student_id),
                        "date": n.on_date.isoformat(),
                        "note": n.note,
                        "revision": n.revision,
                    }
                    for n in behavior_notes
                ],
                "annexes": [
                    {
                        "id": str(a.id),
                        "group_id": str(a.group_id),
                        "date": a.on_date.isoformat(),
                        "title": a.title,
                        "subject": a.subject,
                        "project": a.project,
                        "drive_url": a.drive_url,
                        "printable_annex_id": (
                            str(a.printable_annex_id)
                            if a.printable_annex_id is not None
                            else None
                        ),
                        "revision": a.revision,
                    }
                    for a in annexes
                ],
                "annex_marks": [
                    {
                        "annex_id": str(m.annex_id),
                        "student_id": str(m.student_id),
                        "done": m.done,
                        "note": m.note,
                        "revision": m.revision,
                    }
                    for m in annex_marks
                ],
                "custom_contents": [
                    {"id": str(c.id), "field": c.field, "title": c.title}
                    for c in custom_contents
                ],
                "instruments": [
                    {
                        "id": str(inst.id),
                        "group_id": str(inst.group_id),
                        "kind": inst.kind,
                        "title": inst.title,
                        "project": inst.project,
                        "items": [
                            {
                                "content_key": it.content_key,
                                "custom_content_id": (
                                    str(it.custom_content_id)
                                    if it.custom_content_id is not None
                                    else None
                                ),
                                "position": it.position,
                            }
                            for it in items_by_instrument.get(inst.id, [])
                        ],
                        "revision": inst.revision,
                    }
                    for inst in instruments
                ],
                "grades": [
                    {
                        "instrument_id": str(g.instrument_id),
                        "student_id": str(g.student_id),
                        "content_key": g.content_key,
                        "score": g.score,
                        "date": g.on_date.isoformat(),
                        "revision": g.revision,
                    }
                    for g in grades
                ],
                "attachments": [
                    {
                        "id": str(a.id),
                        "group_id": str(a.group_id),
                        "month": a.month,
                        "title": a.title,
                        "url": a.url,
                    }
                    for a in attachments
                ],
                "saved_comments": [
                    {
                        "student_id": str(c.student_id),
                        "period_n": c.period_n,
                        "body": c.body,
                        "revision": c.revision,
                    }
                    for c in comments
                ],
                "ficha_moments": [
                    {
                        "moment": f.moment,
                        "payload": f.payload,
                        "revision": f.revision,
                    }
                    for f in ficha_moments
                ],
                "rezago_reports": [
                    {
                        "period_key": r.period_key,
                        "payload": r.payload,
                        "revision": r.revision,
                    }
                    for r in rezago_reports
                ],
            }

        encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode(
            "utf-8"
        )
        if len(encoded) > MAX_GROUP_DOCUMENT_BYTES:
            raise MaterialError(413, "group_too_large")
        return encoded

    def apply_operations(
        self,
        actor,
        scope_id: UUID,
        group_id: UUID,
        operation_id: UUID,
        body: OperationsRequest,
    ) -> dict[str, Any]:
        scope_id = UUID(str(scope_id))
        group_id = UUID(str(group_id))
        operation_id = UUID(str(operation_id))
        fingerprint = _operation_fingerprint(group_id, body)
        now_mx = self._clock().astimezone(MEXICO_TZ)
        today_mx = now_mx.date()
        tomorrow_mx = today_mx + timedelta(days=1)
        now_utc = now_mx.astimezone(UTC)

        with Session(self.engine) as session, session.begin():
            principal_id = authorize(session, actor, scope_id)
            group = load_group(session, scope_id, group_id, lock=True)
            _purge_expired_sensitive(session, scope_id, group_id, today_mx)

            existing = session.scalar(
                select(GroupOperation).where(
                    GroupOperation.scope_id == scope_id,
                    GroupOperation.id == operation_id,
                )
            )
            if existing is not None:
                if existing.group_id != group_id or existing.fingerprint != fingerprint:
                    raise MaterialError(409, "conflict")
                saved_changes = list(
                    session.scalars(
                        select(GroupChange)
                        .where(
                            GroupChange.scope_id == scope_id,
                            GroupChange.operation_id == operation_id,
                        )
                        .order_by(GroupChange.seq)
                    ).all()
                )
                return operation_receipt(existing, saved_changes)

            year = _load_or_create_school_year(session, scope_id, group_id, lock=True)
            if year.status == "archived":
                raise MaterialError(409, "archived")

            ctx = _OpContext(
                session=session,
                scope_id=scope_id,
                group=group,
                school_year=year,
                today_mx=today_mx,
                tomorrow_mx=tomorrow_mx,
                now_utc=now_utc,
                changes=[],
            )
            try:
                for step in body.steps:
                    if ctx.school_year.status == "archived":
                        raise MaterialError(409, "archived")
                    _STEP_HANDLERS[step.type](ctx, step)
                group.revision += 1
                op = GroupOperation(
                    id=operation_id,
                    scope_id=scope_id,
                    group_id=group_id,
                    actor_id=principal_id,
                    fingerprint=fingerprint,
                    kind=_operation_kind(body.steps),
                    group_revision=group.revision,
                    undoes=None,
                )
                session.add(op)
                session.flush()
                for change in ctx.changes:
                    change.operation_id = operation_id
                    session.add(change)
                session.flush()
                # Evalúa constraint triggers diferidos dentro del bloque manejado.
                session.execute(text("SET CONSTRAINTS ALL IMMEDIATE"))
            except IntegrityError as exc:
                raise _translate_db_error(exc) from None
            session.refresh(op)
            return operation_receipt(op, ctx.changes)

    def get_operation(
        self, actor, scope_id: UUID, group_id: UUID, operation_id: UUID
    ) -> dict[str, Any]:
        scope_id = UUID(str(scope_id))
        group_id = UUID(str(group_id))
        operation_id = UUID(str(operation_id))
        with Session(self.engine) as session, session.begin():
            authorize(session, actor, scope_id)
            op = session.scalar(
                select(GroupOperation).where(
                    GroupOperation.scope_id == scope_id,
                    GroupOperation.group_id == group_id,
                    GroupOperation.id == operation_id,
                )
            )
            if op is None:
                raise MaterialError(404, "not_found")
            changes = list(
                session.scalars(
                    select(GroupChange)
                    .where(
                        GroupChange.scope_id == scope_id,
                        GroupChange.operation_id == operation_id,
                    )
                    .order_by(GroupChange.seq)
                ).all()
            )
            return operation_receipt(op, changes)

    def undo_operation(
        self,
        actor,
        scope_id: UUID,
        group_id: UUID,
        target_operation_id: UUID,
        undo_operation_id: UUID,
    ) -> dict[str, Any]:
        scope_id = UUID(str(scope_id))
        group_id = UUID(str(group_id))
        target_operation_id = UUID(str(target_operation_id))
        undo_operation_id = UUID(str(undo_operation_id))
        fingerprint = hashlib.sha256(
            json.dumps(
                {"group": str(group_id), "undo": str(target_operation_id)},
                sort_keys=True,
                separators=(",", ":"),
            ).encode("utf-8")
        ).hexdigest()
        now_mx = self._clock().astimezone(MEXICO_TZ)
        today_mx = now_mx.date()
        tomorrow_mx = today_mx + timedelta(days=1)
        now_utc = now_mx.astimezone(UTC)

        with Session(self.engine) as session, session.begin():
            principal_id = authorize(session, actor, scope_id)
            group = load_group(session, scope_id, group_id, lock=True)
            _purge_expired_sensitive(session, scope_id, group_id, today_mx)

            existing = session.scalar(
                select(GroupOperation).where(
                    GroupOperation.scope_id == scope_id,
                    GroupOperation.id == undo_operation_id,
                )
            )
            if existing is not None:
                if existing.group_id != group_id or existing.fingerprint != fingerprint:
                    raise MaterialError(409, "conflict")
                saved_changes = list(
                    session.scalars(
                        select(GroupChange)
                        .where(
                            GroupChange.scope_id == scope_id,
                            GroupChange.operation_id == undo_operation_id,
                        )
                        .order_by(GroupChange.seq)
                    ).all()
                )
                return operation_receipt(existing, saved_changes)

            target = session.scalar(
                select(GroupOperation).where(
                    GroupOperation.scope_id == scope_id,
                    GroupOperation.group_id == group_id,
                    GroupOperation.id == target_operation_id,
                )
            )
            if target is None:
                raise MaterialError(404, "not_found")

            year = _load_or_create_school_year(session, scope_id, group_id, lock=True)
            if year.status == "archived":
                raise MaterialError(409, "archived")

            already_undone = session.scalar(
                select(GroupOperation.id).where(
                    GroupOperation.scope_id == scope_id,
                    GroupOperation.group_id == group_id,
                    GroupOperation.undoes == target_operation_id,
                )
            )
            if already_undone is not None:
                raise MaterialError(409, "undo_conflict")

            target_changes = list(
                session.scalars(
                    select(GroupChange)
                    .where(
                        GroupChange.scope_id == scope_id,
                        GroupChange.operation_id == target_operation_id,
                    )
                    .order_by(GroupChange.seq)
                ).all()
            )
            if target_changes:
                affected_keys = {
                    (
                        c.entity,
                        json.dumps(c.key, sort_keys=True, separators=(",", ":")),
                    )
                    for c in target_changes
                }
                affected_entities = {c.entity for c in target_changes}
                later_rows = session.execute(
                    select(GroupChange.entity, GroupChange.key)
                    .join(
                        GroupOperation,
                        (GroupOperation.id == GroupChange.operation_id)
                        & (GroupOperation.scope_id == GroupChange.scope_id),
                    )
                    .where(
                        GroupChange.scope_id == scope_id,
                        GroupChange.group_id == group_id,
                        GroupChange.entity.in_(affected_entities),
                        GroupOperation.group_revision > target.group_revision,
                    )
                ).all()
                for ent, key_val in later_rows:
                    if (
                        ent,
                        json.dumps(key_val, sort_keys=True, separators=(",", ":")),
                    ) in affected_keys:
                        raise MaterialError(409, "undo_conflict")
            ctx = _OpContext(
                session=session,
                scope_id=scope_id,
                group=group,
                school_year=year,
                today_mx=today_mx,
                tomorrow_mx=tomorrow_mx,
                now_utc=now_utc,
                changes=[],
            )
            try:
                enrolled_before = _enrolled_count(ctx)
                apply_reverse_changes(ctx, target_changes)
                # Regresar a quien se dio de baja también ocupa un lugar.
                if max(enrolled_before, MAX_STUDENTS_PER_GROUP) < _enrolled_count(ctx):
                    raise MaterialError(422, "limit_reached")
                group.revision += 1
                undo_op = GroupOperation(
                    id=undo_operation_id,
                    scope_id=scope_id,
                    group_id=group_id,
                    actor_id=principal_id,
                    fingerprint=fingerprint,
                    kind="undo",
                    group_revision=group.revision,
                    undoes=target_operation_id,
                )
                session.add(undo_op)
                session.flush()
                for change in ctx.changes:
                    change.operation_id = undo_operation_id
                    session.add(change)
                session.flush()
                session.execute(text("SET CONSTRAINTS ALL IMMEDIATE"))
            except IntegrityError as exc:
                raise _translate_db_error(exc) from None
            session.refresh(undo_op)
            return operation_receipt(undo_op, ctx.changes)

    def delete_student(
        self, actor, scope_id: UUID, group_id: UUID, student_id: UUID, confirm: str
    ) -> None:
        scope_id = UUID(str(scope_id))
        group_id = UUID(str(group_id))
        student_id = UUID(str(student_id))
        with Session(self.engine) as session, session.begin():
            authorize(session, actor, scope_id)
            load_group(session, scope_id, group_id, lock=True)
            student = _load_student(session, scope_id, group_id, student_id, lock=True)
            if confirm != student.name:
                raise MaterialError(422, "confirmation_required")
            session.execute(
                text("SELECT purge_student(:scope, :student)"),
                {"scope": scope_id, "student": student_id},
            )
