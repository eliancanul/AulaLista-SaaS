"""Pasos de Bitácora persistente sobre operaciones atómicas (spec 0018, #182).

Cubre asistencia (`attendance.set`, `attendance.close`), participación
(`participation.bump`), notas de conducta (`behavior.add`), anexos del
cronograma (`annex.add`) y marcas de cumplimiento (`annex.mark`,
`annex.mark_all_done`).
"""

from __future__ import annotations

import re
from datetime import date
from typing import Any, Literal
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictInt,
    field_validator,
)
from sqlalchemy import select

from aulalista_api.annexes import Annex
from aulalista_api.group_records import (
    AnnexMark,
    AttendanceDayClosed,
    AttendanceMark,
    BehaviorNote,
    GroupAnnex,
    GroupNonClassDay,
    Participation,
    Student,
)
from aulalista_api.materials import MaterialError
from aulalista_api.school_groups import SchoolGroupConflict

_HTTPS_RE = re.compile(r"^https://\S+$")
AttendanceStatus = Literal["present", "absent", "late"]


def _clean_text(value: str, *, low: int, high: int) -> str:
    cleaned = value.strip()
    if "\x00" in cleaned or not low <= len(cleaned) <= high:
        raise ValueError("invalid_text")
    return cleaned


class _StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class AttendanceSetStep(_StrictModel):
    type: Literal["attendance.set"]
    student_id: UUID
    date: date
    status: AttendanceStatus
    expected_revision: StrictInt = Field(ge=0)


class AttendanceCloseStep(_StrictModel):
    type: Literal["attendance.close"]
    date: date


class ParticipationBumpStep(_StrictModel):
    type: Literal["participation.bump"]
    student_id: UUID
    date: date
    delta: Literal[1, -1]


class BehaviorAddStep(_StrictModel):
    type: Literal["behavior.add"]
    id: UUID
    student_id: UUID
    date: date
    note: str

    @field_validator("note")
    @classmethod
    def _note(cls, v: str) -> str:
        return _clean_text(v, low=1, high=1000)


class AnnexAddStep(_StrictModel):
    type: Literal["annex.add"]
    id: UUID
    date: date
    title: str
    subject: str = ""
    project: str = ""
    drive_url: str | None = None
    printable_annex_id: UUID | None = None

    @field_validator("title")
    @classmethod
    def _title(cls, v: str) -> str:
        return _clean_text(v, low=1, high=200)

    @field_validator("subject")
    @classmethod
    def _subject(cls, v: str) -> str:
        return _clean_text(v, low=0, high=60)

    @field_validator("project")
    @classmethod
    def _project(cls, v: str) -> str:
        return _clean_text(v, low=0, high=120)

    @field_validator("drive_url")
    @classmethod
    def _url(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = v.strip()
        if not cleaned:
            return None
        if "\x00" in cleaned or len(cleaned) > 2048 or not _HTTPS_RE.fullmatch(cleaned):
            raise ValueError("invalid_url")
        return cleaned


class AnnexMarkStep(_StrictModel):
    type: Literal["annex.mark"]
    annex_id: UUID
    student_id: UUID
    done: StrictBool | None = None
    note: str = ""
    expected_revision: StrictInt = Field(ge=0)

    @field_validator("note")
    @classmethod
    def _note(cls, v: str) -> str:
        return _clean_text(v, low=0, high=500)


class AnnexMarkAllDoneStep(_StrictModel):
    type: Literal["annex.mark_all_done"]
    annex_id: UUID


BitacoraStep = (
    AttendanceSetStep
    | AttendanceCloseStep
    | ParticipationBumpStep
    | BehaviorAddStep
    | AnnexAddStep
    | AnnexMarkStep
    | AnnexMarkAllDoneStep
)


# ----------------------------------------------------------- documentos


def attendance_document(row: AttendanceMark) -> dict[str, Any]:
    return {
        "student_id": str(row.student_id),
        "date": row.on_date.isoformat(),
        "status": row.status,
        "revision": row.revision,
    }


def participation_document(row: Participation) -> dict[str, Any]:
    return {
        "student_id": str(row.student_id),
        "date": row.on_date.isoformat(),
        "count": row.count,
        "revision": row.revision,
    }


def behavior_document(row: BehaviorNote) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "student_id": str(row.student_id),
        "date": row.on_date.isoformat(),
        "note": row.note,
        "revision": row.revision,
    }


def group_annex_document(row: GroupAnnex) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "group_id": str(row.group_id),
        "date": row.on_date.isoformat(),
        "title": row.title,
        "subject": row.subject,
        "project": row.project,
        "drive_url": row.drive_url,
        "printable_annex_id": (
            str(row.printable_annex_id) if row.printable_annex_id is not None else None
        ),
        "revision": row.revision,
    }


def annex_mark_document(row: AnnexMark) -> dict[str, Any]:
    return {
        "annex_id": str(row.annex_id),
        "student_id": str(row.student_id),
        "done": row.done,
        "note": row.note,
        "revision": row.revision,
    }


# ----------------------------------------------------------- validaciones


def check_class_day(ctx, on_date: date) -> None:
    """Rechaza fechas sin ciclo, fuera del ciclo, fines de semana o días sin clase (422 not_class_day)."""
    sy = ctx.school_year
    if sy.start_on is None or sy.end_on is None:
        raise MaterialError(422, "not_class_day")
    if on_date < sy.start_on or on_date > sy.end_on:
        raise MaterialError(422, "not_class_day")
    if on_date.weekday() >= 5:
        raise MaterialError(422, "not_class_day")
    non_class = ctx.session.scalar(
        select(GroupNonClassDay.on_date).where(
            GroupNonClassDay.scope_id == ctx.scope_id,
            GroupNonClassDay.group_id == ctx.group.id,
            GroupNonClassDay.on_date == on_date,
        )
    )
    if non_class is not None:
        raise MaterialError(422, "not_class_day")


def check_not_future(ctx, on_date: date) -> None:
    if on_date > ctx.tomorrow_mx:
        raise MaterialError(422, "invalid_request")


def load_enrolled_student(ctx, student_id: UUID, on_date: date) -> Student:
    student = ctx.session.scalar(
        select(Student)
        .where(
            Student.id == student_id,
            Student.group_id == ctx.group.id,
            Student.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if student is None:
        raise MaterialError(404, "not_found")
    if (
        student.voided_at is not None
        or on_date < student.joined_on
        or (student.left_on is not None and on_date >= student.left_on)
    ):
        raise MaterialError(422, "not_enrolled")
    return student


def _load_group_annex(ctx, annex_id: UUID) -> GroupAnnex:
    annex = ctx.session.scalar(
        select(GroupAnnex)
        .where(
            GroupAnnex.id == annex_id,
            GroupAnnex.group_id == ctx.group.id,
            GroupAnnex.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if annex is None:
        raise MaterialError(404, "not_found")
    return annex


# ----------------------------------------------------------- manejadores


def _apply_attendance_set(ctx, step: AttendanceSetStep) -> None:
    check_not_future(ctx, step.date)
    check_class_day(ctx, step.date)
    student = load_enrolled_student(ctx, step.student_id, step.date)
    closed = (
        ctx.session.scalar(
            select(AttendanceDayClosed.on_date).where(
                AttendanceDayClosed.scope_id == ctx.scope_id,
                AttendanceDayClosed.group_id == ctx.group.id,
                AttendanceDayClosed.on_date == step.date,
            )
        )
        is not None
    )
    row = ctx.session.scalar(
        select(AttendanceMark)
        .where(
            AttendanceMark.student_id == student.id,
            AttendanceMark.on_date == step.date,
            AttendanceMark.group_id == ctx.group.id,
            AttendanceMark.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    key = {"student_id": str(student.id), "date": step.date.isoformat()}

    # Con la lista cerrada, marcar «Asistió» elimina la fila de excepción (decisión 16).
    if closed and step.status == "present":
        if row is None:
            if step.expected_revision != 0:
                raise SchoolGroupConflict(None)
            return
        if row.revision != step.expected_revision:
            raise SchoolGroupConflict(attendance_document(row))
        before = attendance_document(row)
        ctx.session.delete(row)
        ctx.session.flush()
        ctx.record(
            entity="attendance_mark",
            student_id=student.id,
            key=key,
            before=before,
            after=None,
        )
        return

    if step.expected_revision == 0:
        if row is not None:
            raise SchoolGroupConflict(attendance_document(row))
        row = AttendanceMark(
            student_id=student.id,
            on_date=step.date,
            scope_id=ctx.scope_id,
            group_id=ctx.group.id,
            status=step.status,
        )
        ctx.session.add(row)
        ctx.session.flush()
        ctx.session.refresh(row)
        ctx.record(
            entity="attendance_mark",
            student_id=student.id,
            key=key,
            before=None,
            after=attendance_document(row),
        )
        return

    if row is None:
        raise SchoolGroupConflict(None)
    if row.revision != step.expected_revision:
        raise SchoolGroupConflict(attendance_document(row))
    before = attendance_document(row)
    if row.status != step.status:
        row.status = step.status
        row.revision += 1
        ctx.session.flush()
    ctx.record(
        entity="attendance_mark",
        student_id=student.id,
        key=key,
        before=before,
        after=attendance_document(row),
    )


def _apply_attendance_close(ctx, step: AttendanceCloseStep) -> None:
    check_not_future(ctx, step.date)
    check_class_day(ctx, step.date)
    existing = ctx.session.scalar(
        select(AttendanceDayClosed).where(
            AttendanceDayClosed.group_id == ctx.group.id,
            AttendanceDayClosed.on_date == step.date,
            AttendanceDayClosed.scope_id == ctx.scope_id,
        )
    )
    if existing is not None:
        return
    ctx.session.add(
        AttendanceDayClosed(
            group_id=ctx.group.id,
            on_date=step.date,
            scope_id=ctx.scope_id,
        )
    )
    ctx.session.flush()
    day_iso = step.date.isoformat()
    ctx.record(
        entity="attendance_day_closed",
        key={"date": day_iso},
        before=None,
        after={"date": day_iso},
    )


def _apply_participation_bump(ctx, step: ParticipationBumpStep) -> None:
    check_not_future(ctx, step.date)
    check_class_day(ctx, step.date)
    student = load_enrolled_student(ctx, step.student_id, step.date)
    row = ctx.session.scalar(
        select(Participation)
        .where(
            Participation.student_id == student.id,
            Participation.on_date == step.date,
            Participation.group_id == ctx.group.id,
            Participation.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    key = {"student_id": str(student.id), "date": step.date.isoformat()}
    if row is None:
        if step.delta < 0:
            return
        row = Participation(
            student_id=student.id,
            on_date=step.date,
            scope_id=ctx.scope_id,
            group_id=ctx.group.id,
            count=1,
        )
        ctx.session.add(row)
        ctx.session.flush()
        ctx.session.refresh(row)
        ctx.record(
            entity="participation",
            student_id=student.id,
            key=key,
            before=None,
            after=participation_document(row),
        )
        return

    next_count = min(999, max(0, row.count + step.delta))
    if next_count == row.count:
        return
    before = participation_document(row)
    row.count = next_count
    row.revision += 1
    ctx.session.flush()
    ctx.record(
        entity="participation",
        student_id=student.id,
        key=key,
        before=before,
        after=participation_document(row),
    )


def _apply_behavior_add(ctx, step: BehaviorAddStep) -> None:
    check_not_future(ctx, step.date)
    check_class_day(ctx, step.date)
    student = load_enrolled_student(ctx, step.student_id, step.date)
    row = BehaviorNote(
        id=step.id,
        scope_id=ctx.scope_id,
        group_id=ctx.group.id,
        student_id=student.id,
        on_date=step.date,
        note=step.note,
    )
    ctx.session.add(row)
    ctx.session.flush()
    ctx.session.refresh(row)
    ctx.record(
        entity="behavior_note",
        student_id=student.id,
        key={"id": str(row.id)},
        before=None,
        after=behavior_document(row),
    )


def _apply_annex_add(ctx, step: AnnexAddStep) -> None:
    check_not_future(ctx, step.date)
    check_class_day(ctx, step.date)
    if step.printable_annex_id is not None:
        found = ctx.session.scalar(
            select(Annex.id).where(
                Annex.id == step.printable_annex_id, Annex.scope_id == ctx.scope_id
            )
        )
        if found is None:
            raise MaterialError(404, "not_found")
    row = GroupAnnex(
        id=step.id,
        scope_id=ctx.scope_id,
        group_id=ctx.group.id,
        on_date=step.date,
        title=step.title,
        subject=step.subject,
        project=step.project,
        drive_url=step.drive_url,
        printable_annex_id=step.printable_annex_id,
    )
    ctx.session.add(row)
    ctx.session.flush()
    ctx.session.refresh(row)
    ctx.record(
        entity="group_annex",
        key={"id": str(row.id)},
        before=None,
        after=group_annex_document(row),
    )


def _apply_annex_mark(ctx, step: AnnexMarkStep) -> None:
    annex = _load_group_annex(ctx, step.annex_id)
    student = load_enrolled_student(ctx, step.student_id, annex.on_date)
    row = ctx.session.scalar(
        select(AnnexMark)
        .where(
            AnnexMark.annex_id == annex.id,
            AnnexMark.student_id == student.id,
            AnnexMark.group_id == ctx.group.id,
            AnnexMark.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    key = {"annex_id": str(annex.id), "student_id": str(student.id)}

    if step.done is None:
        if row is None:
            if step.expected_revision != 0:
                raise SchoolGroupConflict(None)
            return
        if row.revision != step.expected_revision:
            raise SchoolGroupConflict(annex_mark_document(row))
        before = annex_mark_document(row)
        ctx.session.delete(row)
        ctx.session.flush()
        ctx.record(
            entity="annex_mark",
            student_id=student.id,
            key=key,
            before=before,
            after=None,
        )
        return

    note_provided = "note" in step.model_fields_set
    if step.expected_revision == 0:
        if row is not None:
            raise SchoolGroupConflict(annex_mark_document(row))
        row = AnnexMark(
            annex_id=annex.id,
            student_id=student.id,
            scope_id=ctx.scope_id,
            group_id=ctx.group.id,
            done=step.done,
            note=step.note if note_provided else "",
        )
        ctx.session.add(row)
        ctx.session.flush()
        ctx.session.refresh(row)
        ctx.record(
            entity="annex_mark",
            student_id=student.id,
            key=key,
            before=None,
            after=annex_mark_document(row),
        )
        return

    if row is None:
        raise SchoolGroupConflict(None)
    if row.revision != step.expected_revision:
        raise SchoolGroupConflict(annex_mark_document(row))
    before = annex_mark_document(row)
    next_note = step.note if note_provided else row.note
    if (row.done, row.note) != (step.done, next_note):
        row.done = step.done
        row.note = next_note
        row.revision += 1
        ctx.session.flush()
    ctx.record(
        entity="annex_mark",
        student_id=student.id,
        key=key,
        before=before,
        after=annex_mark_document(row),
    )


def _apply_annex_mark_all_done(ctx, step: AnnexMarkAllDoneStep) -> None:
    """«Todos cumplieron» llena sólo alumnos inscritos, no ausentes y sin marca previa."""
    annex = _load_group_annex(ctx, step.annex_id)
    students = ctx.session.scalars(
        select(Student)
        .where(
            Student.scope_id == ctx.scope_id,
            Student.group_id == ctx.group.id,
            Student.voided_at.is_(None),
            Student.joined_on <= annex.on_date,
        )
        .order_by(Student.list_number, Student.id)
    ).all()
    absent_ids = set(
        ctx.session.scalars(
            select(AttendanceMark.student_id).where(
                AttendanceMark.scope_id == ctx.scope_id,
                AttendanceMark.group_id == ctx.group.id,
                AttendanceMark.on_date == annex.on_date,
                AttendanceMark.status == "absent",
            )
        ).all()
    )
    marked_ids = set(
        ctx.session.scalars(
            select(AnnexMark.student_id).where(
                AnnexMark.scope_id == ctx.scope_id,
                AnnexMark.group_id == ctx.group.id,
                AnnexMark.annex_id == annex.id,
            )
        ).all()
    )
    for student in students:
        if student.left_on is not None and annex.on_date >= student.left_on:
            continue
        if student.id in absent_ids or student.id in marked_ids:
            continue
        row = AnnexMark(
            annex_id=annex.id,
            student_id=student.id,
            scope_id=ctx.scope_id,
            group_id=ctx.group.id,
            done=True,
            note="",
        )
        ctx.session.add(row)
        ctx.session.flush()
        ctx.session.refresh(row)
        ctx.record(
            entity="annex_mark",
            student_id=student.id,
            key={"annex_id": str(annex.id), "student_id": str(student.id)},
            before=None,
            after=annex_mark_document(row),
        )


BITACORA_HANDLERS = {
    "attendance.set": _apply_attendance_set,
    "attendance.close": _apply_attendance_close,
    "participation.bump": _apply_participation_bump,
    "behavior.add": _apply_behavior_add,
    "annex.add": _apply_annex_add,
    "annex.mark": _apply_annex_mark,
    "annex.mark_all_done": _apply_annex_mark_all_done,
}
