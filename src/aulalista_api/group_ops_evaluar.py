"""Pasos de Evaluar y Entrega persistentes sobre operaciones atómicas (spec 0018, #183).

Cubre contenidos propios (`content.add`), instrumentos (`instrument.create`,
`instrument.update`, `instrument.toggle_content`), calificaciones (`grade.set`,
`grade.fill_ungraded`), adjuntos de planeación (`attachment.add`,
`attachment.remove`) y comentarios por alumno y trimestre (`comment.save`).
"""

from __future__ import annotations

import datetime as dt
import re
from typing import Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, StrictInt, field_validator
from sqlalchemy import func, select

from aulalista_api.group_ops_bitacora import check_not_future, load_enrolled_student
from aulalista_api.group_records import (
    CustomContent,
    Grade,
    Instrument,
    InstrumentItem,
    PlanningAttachment,
    Student,
    StudentPeriodComment,
)
from aulalista_api.materials import MaterialError
from aulalista_api.school_groups import SchoolGroupConflict

_HTTPS_RE = re.compile(r"^https://\S+$")
_MONTH_RE = re.compile(r"^[0-9]{4}-(0[1-9]|1[0-2])$")
_CUSTOM_KEY_PREFIX = "custom:"

FieldKey = Literal["lenguajes", "saberes", "etica", "humano"]
InstrumentKind = Literal["rubric", "checklist", "scale"]
ScoreValue = Literal[0, 1, 2, 3, 4]

# Catálogo base versionado (spec 0018, decisión 3; coincide con defaultContents).
BASE_CONTENT_KEYS: frozenset[str] = frozenset(
    {
        "c-narracion",
        "c-exposicion",
        "c-lectura",
        "c-escritura",
        "c-plantas",
        "c-suma",
        "c-multiplicacion",
        "c-medicion",
        "c-agua",
        "c-mapas",
        "c-diversidad",
        "c-convivencia",
        "c-salud",
        "c-arte",
    }
)


def _clean_text(value: str, *, low: int, high: int) -> str:
    cleaned = value.strip()
    if "\x00" in cleaned or not low <= len(cleaned) <= high:
        raise ValueError("invalid_text")
    return cleaned


class _StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ContentAddStep(_StrictModel):
    type: Literal["content.add"]
    id: UUID
    field: FieldKey
    title: str

    @field_validator("title")
    @classmethod
    def _title(cls, v: str) -> str:
        return _clean_text(v, low=1, high=200)


class InstrumentCreateStep(_StrictModel):
    type: Literal["instrument.create"]
    id: UUID
    kind: InstrumentKind
    title: str
    project: str = ""

    @field_validator("title")
    @classmethod
    def _title(cls, v: str) -> str:
        return _clean_text(v, low=1, high=200)

    @field_validator("project")
    @classmethod
    def _project(cls, v: str) -> str:
        return _clean_text(v, low=0, high=120)


class InstrumentUpdateStep(_StrictModel):
    type: Literal["instrument.update"]
    instrument_id: UUID
    expected_revision: StrictInt = Field(ge=1)
    title: str | None = None
    kind: InstrumentKind | None = None
    project: str | None = None

    @field_validator("title")
    @classmethod
    def _title(cls, v: str | None) -> str | None:
        return None if v is None else _clean_text(v, low=1, high=200)

    @field_validator("project")
    @classmethod
    def _project(cls, v: str | None) -> str | None:
        return None if v is None else _clean_text(v, low=0, high=120)


class InstrumentToggleContentStep(_StrictModel):
    type: Literal["instrument.toggle_content"]
    instrument_id: UUID
    content_key: str

    @field_validator("content_key")
    @classmethod
    def _key(cls, v: str) -> str:
        cleaned = v.strip()
        if "\x00" in cleaned or not 1 <= len(cleaned) <= 80:
            raise ValueError("invalid_content_key")
        return cleaned


class GradeSetStep(_StrictModel):
    type: Literal["grade.set"]
    instrument_id: UUID
    student_id: UUID
    content_key: str
    score: ScoreValue | None = None
    date: dt.date | None = None
    expected_revision: StrictInt = Field(ge=0)

    @field_validator("content_key")
    @classmethod
    def _key(cls, v: str) -> str:
        cleaned = v.strip()
        if "\x00" in cleaned or not 1 <= len(cleaned) <= 80:
            raise ValueError("invalid_content_key")
        return cleaned


class GradeFillUngradedStep(_StrictModel):
    type: Literal["grade.fill_ungraded"]
    instrument_id: UUID
    content_key: str
    score: ScoreValue
    date: dt.date | None = None

    @field_validator("content_key")
    @classmethod
    def _key(cls, v: str) -> str:
        cleaned = v.strip()
        if "\x00" in cleaned or not 1 <= len(cleaned) <= 80:
            raise ValueError("invalid_content_key")
        return cleaned


class AttachmentAddStep(_StrictModel):
    type: Literal["attachment.add"]
    id: UUID
    month: str
    title: str
    url: str

    @field_validator("month")
    @classmethod
    def _month(cls, v: str) -> str:
        if not _MONTH_RE.fullmatch(v):
            raise ValueError("invalid_month")
        return v

    @field_validator("title")
    @classmethod
    def _title(cls, v: str) -> str:
        return _clean_text(v, low=1, high=200)

    @field_validator("url")
    @classmethod
    def _url(cls, v: str) -> str:
        cleaned = v.strip()
        if "\x00" in cleaned or len(cleaned) > 2048 or not _HTTPS_RE.fullmatch(cleaned):
            raise ValueError("invalid_url")
        return cleaned


class AttachmentRemoveStep(_StrictModel):
    type: Literal["attachment.remove"]
    attachment_id: UUID


class CommentSaveStep(_StrictModel):
    type: Literal["comment.save"]
    student_id: UUID
    period_n: Literal[1, 2, 3]
    body: str
    expected_revision: StrictInt = Field(ge=0)

    @field_validator("body")
    @classmethod
    def _body(cls, v: str) -> str:
        if "\x00" in v or len(v) > 4000:
            raise ValueError("invalid_body")
        return v


EvaluarEntregaStep = (
    ContentAddStep
    | InstrumentCreateStep
    | InstrumentUpdateStep
    | InstrumentToggleContentStep
    | GradeSetStep
    | GradeFillUngradedStep
    | AttachmentAddStep
    | AttachmentRemoveStep
    | CommentSaveStep
)


# ----------------------------------------------------------- documentos


def custom_content_document(row: CustomContent) -> dict[str, Any]:
    return {"id": str(row.id), "field": row.field, "title": row.title}


def instrument_document(row: Instrument) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "group_id": str(row.group_id),
        "kind": row.kind,
        "title": row.title,
        "project": row.project,
        "revision": row.revision,
    }


def instrument_item_document(row: InstrumentItem) -> dict[str, Any]:
    return {
        "instrument_id": str(row.instrument_id),
        "content_key": row.content_key,
        "custom_content_id": (
            str(row.custom_content_id) if row.custom_content_id is not None else None
        ),
        "position": row.position,
    }


def grade_document(row: Grade) -> dict[str, Any]:
    return {
        "instrument_id": str(row.instrument_id),
        "student_id": str(row.student_id),
        "content_key": row.content_key,
        "score": row.score,
        "date": row.on_date.isoformat(),
        "revision": row.revision,
    }


def attachment_document(row: PlanningAttachment) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "group_id": str(row.group_id),
        "month": row.month,
        "title": row.title,
        "url": row.url,
    }


def comment_document(row: StudentPeriodComment) -> dict[str, Any]:
    return {
        "student_id": str(row.student_id),
        "period_n": row.period_n,
        "body": row.body,
        "revision": row.revision,
    }


# ----------------------------------------------------------- ayudantes


def _load_instrument(ctx, instrument_id: UUID) -> Instrument:
    row = ctx.session.scalar(
        select(Instrument)
        .where(
            Instrument.id == instrument_id,
            Instrument.group_id == ctx.group.id,
            Instrument.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if row is None:
        raise MaterialError(404, "not_found")
    return row


def _load_instrument_item(ctx, instrument_id: UUID, content_key: str) -> InstrumentItem:
    row = ctx.session.scalar(
        select(InstrumentItem)
        .where(
            InstrumentItem.instrument_id == instrument_id,
            InstrumentItem.content_key == content_key,
            InstrumentItem.group_id == ctx.group.id,
            InstrumentItem.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if row is None:
        raise MaterialError(404, "not_found")
    return row


def _resolve_content_key(ctx, content_key: str) -> UUID | None:
    """Valida que `content_key` pertenezca al catálogo o a un contenido propio del grupo."""
    if content_key in BASE_CONTENT_KEYS:
        return None
    if content_key.startswith(_CUSTOM_KEY_PREFIX):
        raw_id = content_key[len(_CUSTOM_KEY_PREFIX) :]
        try:
            custom_id = UUID(raw_id)
        except ValueError:
            raise MaterialError(422, "invalid_request") from None
        if str(custom_id) != raw_id:
            raise MaterialError(422, "invalid_request")
        found = ctx.session.scalar(
            select(CustomContent.id).where(
                CustomContent.id == custom_id,
                CustomContent.group_id == ctx.group.id,
                CustomContent.scope_id == ctx.scope_id,
            )
        )
        if found is None:
            raise MaterialError(404, "not_found")
        return custom_id
    raise MaterialError(422, "invalid_request")


# ----------------------------------------------------------- manejadores


def _apply_content_add(ctx, step: ContentAddStep) -> None:
    row = CustomContent(
        id=step.id,
        scope_id=ctx.scope_id,
        group_id=ctx.group.id,
        field=step.field,
        title=step.title,
    )
    ctx.session.add(row)
    ctx.session.flush()
    ctx.session.refresh(row)
    ctx.record(
        entity="custom_content",
        key={"id": str(row.id)},
        before=None,
        after=custom_content_document(row),
    )


def _apply_instrument_create(ctx, step: InstrumentCreateStep) -> None:
    row = Instrument(
        id=step.id,
        scope_id=ctx.scope_id,
        group_id=ctx.group.id,
        kind=step.kind,
        title=step.title,
        project=step.project,
    )
    ctx.session.add(row)
    ctx.session.flush()
    ctx.session.refresh(row)
    ctx.record(
        entity="instrument",
        key={"id": str(row.id)},
        before=None,
        after=instrument_document(row),
    )


def _apply_instrument_update(ctx, step: InstrumentUpdateStep) -> None:
    row = _load_instrument(ctx, step.instrument_id)
    if row.revision != step.expected_revision:
        raise SchoolGroupConflict(instrument_document(row))
    before = instrument_document(row)
    fields_set = step.model_fields_set
    changed = False
    if "kind" in fields_set and step.kind is not None and step.kind != row.kind:
        has_grades = (
            ctx.session.scalar(
                select(Grade.instrument_id)
                .where(
                    Grade.scope_id == ctx.scope_id,
                    Grade.group_id == ctx.group.id,
                    Grade.instrument_id == row.id,
                )
                .limit(1)
            )
            is not None
        )
        if has_grades:
            raise MaterialError(422, "kind_locked")
        row.kind = step.kind
        changed = True
    if "title" in fields_set and step.title is not None and step.title != row.title:
        row.title = step.title
        changed = True
    if "project" in fields_set:
        next_project = step.project or ""
        if next_project != row.project:
            row.project = next_project
            changed = True
    if changed:
        row.revision += 1
        ctx.session.flush()
    ctx.record(
        entity="instrument",
        key={"id": str(row.id)},
        before=before,
        after=instrument_document(row),
    )


def _apply_instrument_toggle_content(ctx, step: InstrumentToggleContentStep) -> None:
    instrument = _load_instrument(ctx, step.instrument_id)
    existing = ctx.session.scalar(
        select(InstrumentItem)
        .where(
            InstrumentItem.instrument_id == instrument.id,
            InstrumentItem.content_key == step.content_key,
            InstrumentItem.group_id == ctx.group.id,
            InstrumentItem.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if existing is not None:
        # Registra cada calificación antes del borrado en cascada para permitir Deshacer (decisión 14).
        grades = ctx.session.scalars(
            select(Grade)
            .where(
                Grade.scope_id == ctx.scope_id,
                Grade.group_id == ctx.group.id,
                Grade.instrument_id == instrument.id,
                Grade.content_key == step.content_key,
            )
            .order_by(Grade.student_id)
        ).all()
        for g in grades:
            ctx.record(
                entity="grade",
                student_id=g.student_id,
                key={
                    "instrument_id": str(g.instrument_id),
                    "student_id": str(g.student_id),
                    "content_key": g.content_key,
                },
                before=grade_document(g),
                after=None,
            )
        before_item = instrument_item_document(existing)
        ctx.session.delete(existing)
        ctx.session.flush()
        ctx.record(
            entity="instrument_item",
            key={
                "instrument_id": str(instrument.id),
                "content_key": step.content_key,
            },
            before=before_item,
            after=None,
        )
        return

    custom_id = _resolve_content_key(ctx, step.content_key)
    max_pos = ctx.session.scalar(
        select(func.coalesce(func.max(InstrumentItem.position), -1)).where(
            InstrumentItem.scope_id == ctx.scope_id,
            InstrumentItem.group_id == ctx.group.id,
            InstrumentItem.instrument_id == instrument.id,
        )
    )
    row = InstrumentItem(
        instrument_id=instrument.id,
        content_key=step.content_key,
        scope_id=ctx.scope_id,
        group_id=ctx.group.id,
        custom_content_id=custom_id,
        position=int(max_pos) + 1,
    )
    ctx.session.add(row)
    ctx.session.flush()
    ctx.record(
        entity="instrument_item",
        key={"instrument_id": str(instrument.id), "content_key": step.content_key},
        before=None,
        after=instrument_item_document(row),
    )


def _apply_grade_set(ctx, step: GradeSetStep) -> None:
    instrument = _load_instrument(ctx, step.instrument_id)
    _load_instrument_item(ctx, instrument.id, step.content_key)
    key = {
        "instrument_id": str(instrument.id),
        "student_id": str(step.student_id),
        "content_key": step.content_key,
    }
    row = ctx.session.scalar(
        select(Grade)
        .where(
            Grade.instrument_id == instrument.id,
            Grade.student_id == step.student_id,
            Grade.content_key == step.content_key,
            Grade.group_id == ctx.group.id,
            Grade.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )

    if step.score is None:
        student = ctx.session.scalar(
            select(Student).where(
                Student.id == step.student_id,
                Student.group_id == ctx.group.id,
                Student.scope_id == ctx.scope_id,
            )
        )
        if student is None:
            raise MaterialError(404, "not_found")
        if row is None:
            if step.expected_revision != 0:
                raise SchoolGroupConflict(None)
            return
        if row.revision != step.expected_revision:
            raise SchoolGroupConflict(grade_document(row))
        before = grade_document(row)
        ctx.session.delete(row)
        ctx.session.flush()
        ctx.record(
            entity="grade",
            student_id=student.id,
            key=key,
            before=before,
            after=None,
        )
        return

    on_date = step.date or ctx.today_mx
    check_not_future(ctx, on_date)
    student = load_enrolled_student(ctx, step.student_id, on_date)
    if instrument.kind == "checklist" and step.score > 1:
        raise MaterialError(422, "invalid_request")

    if step.expected_revision == 0:
        if row is not None:
            raise SchoolGroupConflict(grade_document(row))
        row = Grade(
            instrument_id=instrument.id,
            student_id=student.id,
            content_key=step.content_key,
            scope_id=ctx.scope_id,
            group_id=ctx.group.id,
            score=step.score,
            on_date=on_date,
        )
        ctx.session.add(row)
        ctx.session.flush()
        ctx.session.refresh(row)
        ctx.record(
            entity="grade",
            student_id=student.id,
            key=key,
            before=None,
            after=grade_document(row),
        )
        return

    if row is None:
        raise SchoolGroupConflict(None)
    if row.revision != step.expected_revision:
        raise SchoolGroupConflict(grade_document(row))
    before = grade_document(row)
    next_date = step.date if step.date is not None else row.on_date
    if (row.score, row.on_date) != (step.score, next_date):
        row.score = step.score
        row.on_date = next_date
        row.revision += 1
        ctx.session.flush()
    ctx.record(
        entity="grade",
        student_id=student.id,
        key=key,
        before=before,
        after=grade_document(row),
    )


def _apply_grade_fill_ungraded(ctx, step: GradeFillUngradedStep) -> None:
    """«Pintar a todos» llena sólo alumnos inscritos sin calificación en ese contenido."""
    instrument = _load_instrument(ctx, step.instrument_id)
    _load_instrument_item(ctx, instrument.id, step.content_key)
    on_date = step.date or ctx.today_mx
    check_not_future(ctx, on_date)
    if instrument.kind == "checklist" and step.score > 1:
        raise MaterialError(422, "invalid_request")

    students = ctx.session.scalars(
        select(Student)
        .where(
            Student.scope_id == ctx.scope_id,
            Student.group_id == ctx.group.id,
            Student.voided_at.is_(None),
            Student.joined_on <= on_date,
        )
        .order_by(Student.list_number, Student.id)
    ).all()
    graded_ids = set(
        ctx.session.scalars(
            select(Grade.student_id).where(
                Grade.scope_id == ctx.scope_id,
                Grade.group_id == ctx.group.id,
                Grade.instrument_id == instrument.id,
                Grade.content_key == step.content_key,
            )
        ).all()
    )
    for student in students:
        if student.left_on is not None and on_date >= student.left_on:
            continue
        if student.id in graded_ids:
            continue
        row = Grade(
            instrument_id=instrument.id,
            student_id=student.id,
            content_key=step.content_key,
            scope_id=ctx.scope_id,
            group_id=ctx.group.id,
            score=step.score,
            on_date=on_date,
        )
        ctx.session.add(row)
        ctx.session.flush()
        ctx.session.refresh(row)
        ctx.record(
            entity="grade",
            student_id=student.id,
            key={
                "instrument_id": str(instrument.id),
                "student_id": str(student.id),
                "content_key": step.content_key,
            },
            before=None,
            after=grade_document(row),
        )


def _apply_attachment_add(ctx, step: AttachmentAddStep) -> None:
    row = PlanningAttachment(
        id=step.id,
        scope_id=ctx.scope_id,
        group_id=ctx.group.id,
        month=step.month,
        title=step.title,
        url=step.url,
    )
    ctx.session.add(row)
    ctx.session.flush()
    ctx.session.refresh(row)
    ctx.record(
        entity="planning_attachment",
        key={"id": str(row.id)},
        before=None,
        after=attachment_document(row),
    )


def _apply_attachment_remove(ctx, step: AttachmentRemoveStep) -> None:
    row = ctx.session.scalar(
        select(PlanningAttachment).where(
            PlanningAttachment.id == step.attachment_id,
            PlanningAttachment.group_id == ctx.group.id,
            PlanningAttachment.scope_id == ctx.scope_id,
        )
    )
    if row is None:
        raise MaterialError(404, "not_found")
    before = attachment_document(row)
    ctx.session.delete(row)
    ctx.session.flush()
    ctx.record(
        entity="planning_attachment",
        key={"id": str(step.attachment_id)},
        before=before,
        after=None,
    )


def _apply_comment_save(ctx, step: CommentSaveStep) -> None:
    student = ctx.session.scalar(
        select(Student)
        .where(
            Student.id == step.student_id,
            Student.group_id == ctx.group.id,
            Student.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if student is None:
        raise MaterialError(404, "not_found")
    if student.voided_at is not None:
        raise MaterialError(422, "not_enrolled")

    row = ctx.session.scalar(
        select(StudentPeriodComment)
        .where(
            StudentPeriodComment.student_id == student.id,
            StudentPeriodComment.period_n == step.period_n,
            StudentPeriodComment.group_id == ctx.group.id,
            StudentPeriodComment.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    key = {"student_id": str(student.id), "period_n": step.period_n}
    if step.expected_revision == 0:
        if row is not None:
            raise SchoolGroupConflict(comment_document(row))
        row = StudentPeriodComment(
            student_id=student.id,
            period_n=step.period_n,
            scope_id=ctx.scope_id,
            group_id=ctx.group.id,
            body=step.body,
        )
        ctx.session.add(row)
        ctx.session.flush()
        ctx.session.refresh(row)
        ctx.record(
            entity="student_period_comment",
            student_id=student.id,
            key=key,
            before=None,
            after=comment_document(row),
        )
        return

    if row is None:
        raise SchoolGroupConflict(None)
    if row.revision != step.expected_revision:
        raise SchoolGroupConflict(comment_document(row))
    before = comment_document(row)
    if row.body != step.body:
        row.body = step.body
        row.revision += 1
        ctx.session.flush()
    ctx.record(
        entity="student_period_comment",
        student_id=student.id,
        key=key,
        before=before,
        after=comment_document(row),
    )


EVALUAR_ENTREGA_HANDLERS = {
    "content.add": _apply_content_add,
    "instrument.create": _apply_instrument_create,
    "instrument.update": _apply_instrument_update,
    "instrument.toggle_content": _apply_instrument_toggle_content,
    "grade.set": _apply_grade_set,
    "grade.fill_ungraded": _apply_grade_fill_ungraded,
    "attachment.add": _apply_attachment_add,
    "attachment.remove": _apply_attachment_remove,
    "comment.save": _apply_comment_save,
}
