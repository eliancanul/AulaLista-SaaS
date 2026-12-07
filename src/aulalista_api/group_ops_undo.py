"""Deshacer atómico de operaciones de «Mi grupo» (spec 0018, #186).

Invierte cada entrada de `group_change` en orden inverso de `seq` dentro de una
sola transacción con `class_group FOR UPDATE`. Si alguna fila afectada cambió
después de la operación original, si la operación ya fue deshecha o si incluye
archivado o USAER/BAP, responde `409 undo_conflict` sin efectos parciales.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import select

from aulalista_api.group_ops_bitacora import (
    annex_mark_document,
    attendance_document,
    behavior_document,
    group_annex_document,
    participation_document,
)
from aulalista_api.group_ops_documentos import ficha_document, rezago_document
from aulalista_api.group_ops_evaluar import (
    attachment_document,
    comment_document,
    custom_content_document,
    grade_document,
    instrument_document,
    instrument_item_document,
)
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
    GroupPeriod,
    Instrument,
    InstrumentItem,
    Participation,
    PlanningAttachment,
    RezagoReport,
    Student,
    StudentPeriodComment,
)
from aulalista_api.materials import MaterialError


def _parse_date(value: str | None) -> date | None:
    return date.fromisoformat(value) if value is not None else None


def _parse_dt(value: str | None) -> datetime | None:
    return datetime.fromisoformat(value) if value is not None else None


def _parse_uuid(value: str | None) -> UUID | None:
    return UUID(value) if value is not None else None


def _conflict() -> MaterialError:
    return MaterialError(409, "undo_conflict")


def _expect_rev(row, after: dict[str, Any]) -> None:
    if row is None or row.revision != after["revision"]:
        raise _conflict()


def _undo_student(ctx, change: GroupChange) -> None:
    from aulalista_api.group_operations import student_history_document

    sid = UUID(change.key["id"])
    row = ctx.session.scalar(
        select(Student)
        .where(
            Student.id == sid,
            Student.group_id == ctx.group.id,
            Student.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if change.before is None:
        # Deshacer un `student.add` marca `voided_at` para sacarlo de listas sin borrar historial.
        if change.after is None:
            raise _conflict()
        _expect_rev(row, change.after)
        if row.voided_at is not None:
            raise _conflict()
        before_now = student_history_document(row)
        row.voided_at = ctx.now_utc
        row.revision += 1
        ctx.session.flush()
        ctx.record(
            entity="student",
            student_id=row.id,
            key=change.key,
            before=before_now,
            after=student_history_document(row),
        )
        return

    if change.after is None:
        raise _conflict()
    _expect_rev(row, change.after)
    before_now = student_history_document(row)
    prev = change.before
    row.name = prev["name"]
    row.left_on = _parse_date(prev["left_on"])
    row.voided_at = _parse_dt(prev["voided_at"])
    row.sex = prev["sex"]
    row.repeater = prev["repeater"]
    row.own_name = prev["own_name"]
    wl = prev.get("writing_level") or {}
    row.writing_m1 = wl.get("m1")
    row.writing_m2 = wl.get("m2")
    row.writing_m3 = wl.get("m3")
    sisat = prev.get("sisat") or {}
    row.sisat_lectura = sisat.get("lectura")
    row.sisat_escritura = sisat.get("escritura")
    row.sisat_calculo = sisat.get("calculo")
    row.notebooks = prev["notebooks"]
    row.revision += 1
    ctx.session.flush()
    ctx.record(
        entity="student",
        student_id=row.id,
        key=change.key,
        before=before_now,
        after=student_history_document(row),
    )


def _undo_school_year(ctx, change: GroupChange) -> None:
    from aulalista_api.group_operations import school_year_history_document

    if change.before is None or change.after is None:
        raise _conflict()
    if change.after.get("status") == "archived":
        raise _conflict()
    row = ctx.school_year
    _expect_rev(row, change.after)
    before_now = school_year_history_document(row)
    row.start_on = _parse_date(change.before["start_on"])
    row.end_on = _parse_date(change.before["end_on"])
    row.revision += 1
    ctx.session.flush()
    ctx.record(
        entity="group_school_year",
        key=change.key,
        before=before_now,
        after=school_year_history_document(row),
    )


def _undo_period(ctx, change: GroupChange) -> None:
    from aulalista_api.group_operations import period_document

    n = int(change.key["n"])
    row = ctx.session.scalar(
        select(GroupPeriod)
        .where(
            GroupPeriod.group_id == ctx.group.id,
            GroupPeriod.n == n,
            GroupPeriod.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if change.before is None:
        _expect_rev(row, change.after)
        before_now = period_document(row)
        ctx.session.delete(row)
        ctx.session.flush()
        ctx.record(entity="group_period", key=change.key, before=before_now, after=None)
        return
    if change.after is None:
        if row is not None:
            raise _conflict()
        row = GroupPeriod(
            group_id=ctx.group.id,
            n=n,
            scope_id=ctx.scope_id,
            start_on=date.fromisoformat(change.before["start_on"]),
            end_on=date.fromisoformat(change.before["end_on"]),
            revision=change.before["revision"] + 1,
        )
        ctx.session.add(row)
        ctx.session.flush()
        ctx.record(
            entity="group_period",
            key=change.key,
            before=None,
            after=period_document(row),
        )
        return
    _expect_rev(row, change.after)
    before_now = period_document(row)
    row.start_on = date.fromisoformat(change.before["start_on"])
    row.end_on = date.fromisoformat(change.before["end_on"])
    row.revision += 1
    ctx.session.flush()
    ctx.record(
        entity="group_period",
        key=change.key,
        before=before_now,
        after=period_document(row),
    )


def _undo_non_class_day(ctx, change: GroupChange) -> None:
    from aulalista_api.group_operations import non_class_day_document

    on_date = date.fromisoformat(change.key["date"])
    row = ctx.session.scalar(
        select(GroupNonClassDay)
        .where(
            GroupNonClassDay.group_id == ctx.group.id,
            GroupNonClassDay.on_date == on_date,
            GroupNonClassDay.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if change.before is None:
        _expect_rev(row, change.after)
        before_now = non_class_day_document(row)
        ctx.session.delete(row)
        ctx.session.flush()
        ctx.record(
            entity="group_non_class_day", key=change.key, before=before_now, after=None
        )
        return
    if change.after is None:
        if row is not None:
            raise _conflict()
        row = GroupNonClassDay(
            group_id=ctx.group.id,
            on_date=on_date,
            scope_id=ctx.scope_id,
            reason=change.before["reason"],
            label=change.before["label"],
            revision=change.before["revision"] + 1,
        )
        ctx.session.add(row)
        ctx.session.flush()
        ctx.record(
            entity="group_non_class_day",
            key=change.key,
            before=None,
            after=non_class_day_document(row),
        )
        return
    _expect_rev(row, change.after)
    before_now = non_class_day_document(row)
    row.reason = change.before["reason"]
    row.label = change.before["label"]
    row.revision += 1
    ctx.session.flush()
    ctx.record(
        entity="group_non_class_day",
        key=change.key,
        before=before_now,
        after=non_class_day_document(row),
    )


def _undo_attendance_mark(ctx, change: GroupChange) -> None:
    sid = UUID(change.key["student_id"])
    on_date = date.fromisoformat(change.key["date"])
    row = ctx.session.scalar(
        select(AttendanceMark)
        .where(
            AttendanceMark.student_id == sid,
            AttendanceMark.on_date == on_date,
            AttendanceMark.group_id == ctx.group.id,
            AttendanceMark.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if change.before is None:
        _expect_rev(row, change.after)
        before_now = attendance_document(row)
        ctx.session.delete(row)
        ctx.session.flush()
        ctx.record(
            entity="attendance_mark",
            student_id=sid,
            key=change.key,
            before=before_now,
            after=None,
        )
        return
    if change.after is None:
        if row is not None:
            raise _conflict()
        row = AttendanceMark(
            student_id=sid,
            on_date=on_date,
            scope_id=ctx.scope_id,
            group_id=ctx.group.id,
            status=change.before["status"],
            revision=change.before["revision"] + 1,
        )
        ctx.session.add(row)
        ctx.session.flush()
        ctx.record(
            entity="attendance_mark",
            student_id=sid,
            key=change.key,
            before=None,
            after=attendance_document(row),
        )
        return
    _expect_rev(row, change.after)
    before_now = attendance_document(row)
    row.status = change.before["status"]
    row.revision += 1
    ctx.session.flush()
    ctx.record(
        entity="attendance_mark",
        student_id=sid,
        key=change.key,
        before=before_now,
        after=attendance_document(row),
    )


def _undo_attendance_day_closed(ctx, change: GroupChange) -> None:
    on_date = date.fromisoformat(change.key["date"])
    row = ctx.session.scalar(
        select(AttendanceDayClosed).where(
            AttendanceDayClosed.group_id == ctx.group.id,
            AttendanceDayClosed.on_date == on_date,
            AttendanceDayClosed.scope_id == ctx.scope_id,
        )
    )
    if change.before is None:
        if row is None:
            raise _conflict()
        ctx.session.delete(row)
        ctx.session.flush()
        ctx.record(
            entity="attendance_day_closed",
            key=change.key,
            before={"date": on_date.isoformat()},
            after=None,
        )
        return
    if row is not None:
        raise _conflict()
    ctx.session.add(
        AttendanceDayClosed(
            group_id=ctx.group.id, on_date=on_date, scope_id=ctx.scope_id
        )
    )
    ctx.session.flush()
    ctx.record(
        entity="attendance_day_closed",
        key=change.key,
        before=None,
        after={"date": on_date.isoformat()},
    )


def _undo_participation(ctx, change: GroupChange) -> None:
    sid = UUID(change.key["student_id"])
    on_date = date.fromisoformat(change.key["date"])
    row = ctx.session.scalar(
        select(Participation)
        .where(
            Participation.student_id == sid,
            Participation.on_date == on_date,
            Participation.group_id == ctx.group.id,
            Participation.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if change.before is None:
        _expect_rev(row, change.after)
        before_now = participation_document(row)
        ctx.session.delete(row)
        ctx.session.flush()
        ctx.record(
            entity="participation",
            student_id=sid,
            key=change.key,
            before=before_now,
            after=None,
        )
        return
    _expect_rev(row, change.after)
    before_now = participation_document(row)
    row.count = change.before["count"]
    row.revision += 1
    ctx.session.flush()
    ctx.record(
        entity="participation",
        student_id=sid,
        key=change.key,
        before=before_now,
        after=participation_document(row),
    )


def _undo_behavior_note(ctx, change: GroupChange) -> None:
    nid = UUID(change.key["id"])
    row = ctx.session.scalar(
        select(BehaviorNote).where(
            BehaviorNote.id == nid,
            BehaviorNote.group_id == ctx.group.id,
            BehaviorNote.scope_id == ctx.scope_id,
        )
    )
    if change.before is None:
        _expect_rev(row, change.after)
        before_now = behavior_document(row)
        ctx.session.delete(row)
        ctx.session.flush()
        ctx.record(
            entity="behavior_note",
            student_id=row.student_id,
            key=change.key,
            before=before_now,
            after=None,
        )
        return
    raise _conflict()


def _undo_group_annex(ctx, change: GroupChange) -> None:
    aid = UUID(change.key["id"])
    row = ctx.session.scalar(
        select(GroupAnnex)
        .where(
            GroupAnnex.id == aid,
            GroupAnnex.group_id == ctx.group.id,
            GroupAnnex.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if change.before is None:
        _expect_rev(row, change.after)
        # Si ya tiene marcas capturadas posteriormente, no borra silenciosamente en cascada.
        has_marks = (
            ctx.session.scalar(
                select(AnnexMark.annex_id)
                .where(
                    AnnexMark.scope_id == ctx.scope_id,
                    AnnexMark.group_id == ctx.group.id,
                    AnnexMark.annex_id == aid,
                )
                .limit(1)
            )
            is not None
        )
        if has_marks:
            raise _conflict()
        before_now = group_annex_document(row)
        ctx.session.delete(row)
        ctx.session.flush()
        ctx.record(entity="group_annex", key=change.key, before=before_now, after=None)
        return
    raise _conflict()


def _undo_annex_mark(ctx, change: GroupChange) -> None:
    aid = UUID(change.key["annex_id"])
    sid = UUID(change.key["student_id"])
    row = ctx.session.scalar(
        select(AnnexMark)
        .where(
            AnnexMark.annex_id == aid,
            AnnexMark.student_id == sid,
            AnnexMark.group_id == ctx.group.id,
            AnnexMark.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if change.before is None:
        _expect_rev(row, change.after)
        before_now = annex_mark_document(row)
        ctx.session.delete(row)
        ctx.session.flush()
        ctx.record(
            entity="annex_mark",
            student_id=sid,
            key=change.key,
            before=before_now,
            after=None,
        )
        return
    if change.after is None:
        if row is not None:
            raise _conflict()
        row = AnnexMark(
            annex_id=aid,
            student_id=sid,
            scope_id=ctx.scope_id,
            group_id=ctx.group.id,
            done=change.before["done"],
            note=change.before["note"],
            revision=change.before["revision"] + 1,
        )
        ctx.session.add(row)
        ctx.session.flush()
        ctx.record(
            entity="annex_mark",
            student_id=sid,
            key=change.key,
            before=None,
            after=annex_mark_document(row),
        )
        return
    _expect_rev(row, change.after)
    before_now = annex_mark_document(row)
    row.done = change.before["done"]
    row.note = change.before["note"]
    row.revision += 1
    ctx.session.flush()
    ctx.record(
        entity="annex_mark",
        student_id=sid,
        key=change.key,
        before=before_now,
        after=annex_mark_document(row),
    )


def _undo_custom_content(ctx, change: GroupChange) -> None:
    cid = UUID(change.key["id"])
    row = ctx.session.scalar(
        select(CustomContent).where(
            CustomContent.id == cid,
            CustomContent.group_id == ctx.group.id,
            CustomContent.scope_id == ctx.scope_id,
        )
    )
    if change.before is None:
        if row is None:
            raise _conflict()
        in_use = (
            ctx.session.scalar(
                select(InstrumentItem.instrument_id)
                .where(
                    InstrumentItem.scope_id == ctx.scope_id,
                    InstrumentItem.group_id == ctx.group.id,
                    InstrumentItem.custom_content_id == cid,
                )
                .limit(1)
            )
            is not None
        )
        if in_use:
            raise _conflict()
        before_now = custom_content_document(row)
        ctx.session.delete(row)
        ctx.session.flush()
        ctx.record(
            entity="custom_content", key=change.key, before=before_now, after=None
        )
        return
    raise _conflict()


def _undo_instrument(ctx, change: GroupChange) -> None:
    iid = UUID(change.key["id"])
    row = ctx.session.scalar(
        select(Instrument)
        .where(
            Instrument.id == iid,
            Instrument.group_id == ctx.group.id,
            Instrument.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if change.before is None:
        _expect_rev(row, change.after)
        has_items = (
            ctx.session.scalar(
                select(InstrumentItem.content_key)
                .where(
                    InstrumentItem.scope_id == ctx.scope_id,
                    InstrumentItem.group_id == ctx.group.id,
                    InstrumentItem.instrument_id == iid,
                )
                .limit(1)
            )
            is not None
        )
        if has_items:
            raise _conflict()
        before_now = instrument_document(row)
        ctx.session.delete(row)
        ctx.session.flush()
        ctx.record(entity="instrument", key=change.key, before=before_now, after=None)
        return
    _expect_rev(row, change.after)
    before_now = instrument_document(row)
    row.kind = change.before["kind"]
    row.title = change.before["title"]
    row.project = change.before["project"]
    row.revision += 1
    ctx.session.flush()
    ctx.record(
        entity="instrument",
        key=change.key,
        before=before_now,
        after=instrument_document(row),
    )


def _undo_instrument_item(ctx, change: GroupChange) -> None:
    iid = UUID(change.key["instrument_id"])
    content_key = change.key["content_key"]
    row = ctx.session.scalar(
        select(InstrumentItem)
        .where(
            InstrumentItem.instrument_id == iid,
            InstrumentItem.content_key == content_key,
            InstrumentItem.group_id == ctx.group.id,
            InstrumentItem.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if change.before is None:
        if row is None or row.position != change.after["position"]:
            raise _conflict()
        has_grades = (
            ctx.session.scalar(
                select(Grade.student_id)
                .where(
                    Grade.scope_id == ctx.scope_id,
                    Grade.group_id == ctx.group.id,
                    Grade.instrument_id == iid,
                    Grade.content_key == content_key,
                )
                .limit(1)
            )
            is not None
        )
        if has_grades:
            raise _conflict()
        before_now = instrument_item_document(row)
        ctx.session.delete(row)
        ctx.session.flush()
        ctx.record(
            entity="instrument_item", key=change.key, before=before_now, after=None
        )
        return
    if change.after is None:
        if row is not None:
            raise _conflict()
        row = InstrumentItem(
            instrument_id=iid,
            content_key=content_key,
            scope_id=ctx.scope_id,
            group_id=ctx.group.id,
            custom_content_id=_parse_uuid(change.before.get("custom_content_id")),
            position=change.before["position"],
        )
        ctx.session.add(row)
        ctx.session.flush()
        ctx.record(
            entity="instrument_item",
            key=change.key,
            before=None,
            after=instrument_item_document(row),
        )
        return
    raise _conflict()


def _undo_grade(ctx, change: GroupChange) -> None:
    iid = UUID(change.key["instrument_id"])
    sid = UUID(change.key["student_id"])
    content_key = change.key["content_key"]
    row = ctx.session.scalar(
        select(Grade)
        .where(
            Grade.instrument_id == iid,
            Grade.student_id == sid,
            Grade.content_key == content_key,
            Grade.group_id == ctx.group.id,
            Grade.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if change.before is None:
        _expect_rev(row, change.after)
        before_now = grade_document(row)
        ctx.session.delete(row)
        ctx.session.flush()
        ctx.record(
            entity="grade",
            student_id=sid,
            key=change.key,
            before=before_now,
            after=None,
        )
        return
    if change.after is None:
        if row is not None:
            raise _conflict()
        row = Grade(
            instrument_id=iid,
            student_id=sid,
            content_key=content_key,
            scope_id=ctx.scope_id,
            group_id=ctx.group.id,
            score=change.before["score"],
            on_date=date.fromisoformat(change.before["date"]),
            revision=change.before["revision"] + 1,
        )
        ctx.session.add(row)
        ctx.session.flush()
        ctx.record(
            entity="grade",
            student_id=sid,
            key=change.key,
            before=None,
            after=grade_document(row),
        )
        return
    _expect_rev(row, change.after)
    before_now = grade_document(row)
    row.score = change.before["score"]
    row.on_date = date.fromisoformat(change.before["date"])
    row.revision += 1
    ctx.session.flush()
    ctx.record(
        entity="grade",
        student_id=sid,
        key=change.key,
        before=before_now,
        after=grade_document(row),
    )


def _undo_attachment(ctx, change: GroupChange) -> None:
    att_id = UUID(change.key["id"])
    row = ctx.session.scalar(
        select(PlanningAttachment).where(
            PlanningAttachment.id == att_id,
            PlanningAttachment.group_id == ctx.group.id,
            PlanningAttachment.scope_id == ctx.scope_id,
        )
    )
    if change.before is None:
        if row is None:
            raise _conflict()
        before_now = attachment_document(row)
        ctx.session.delete(row)
        ctx.session.flush()
        ctx.record(
            entity="planning_attachment", key=change.key, before=before_now, after=None
        )
        return
    if change.after is None:
        if row is not None:
            raise _conflict()
        row = PlanningAttachment(
            id=att_id,
            scope_id=ctx.scope_id,
            group_id=ctx.group.id,
            month=change.before["month"],
            title=change.before["title"],
            url=change.before["url"],
        )
        ctx.session.add(row)
        ctx.session.flush()
        ctx.record(
            entity="planning_attachment",
            key=change.key,
            before=None,
            after=attachment_document(row),
        )
        return
    raise _conflict()


def _undo_comment(ctx, change: GroupChange) -> None:
    sid = UUID(change.key["student_id"])
    period_n = int(change.key["period_n"])
    row = ctx.session.scalar(
        select(StudentPeriodComment)
        .where(
            StudentPeriodComment.student_id == sid,
            StudentPeriodComment.period_n == period_n,
            StudentPeriodComment.group_id == ctx.group.id,
            StudentPeriodComment.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if change.before is None:
        _expect_rev(row, change.after)
        before_now = comment_document(row)
        ctx.session.delete(row)
        ctx.session.flush()
        ctx.record(
            entity="student_period_comment",
            student_id=sid,
            key=change.key,
            before=before_now,
            after=None,
        )
        return
    _expect_rev(row, change.after)
    before_now = comment_document(row)
    row.body = change.before["body"]
    row.revision += 1
    ctx.session.flush()
    ctx.record(
        entity="student_period_comment",
        student_id=sid,
        key=change.key,
        before=before_now,
        after=comment_document(row),
    )


def _undo_ficha(ctx, change: GroupChange) -> None:
    moment = change.key["moment"]
    row = ctx.session.scalar(
        select(FichaMoment)
        .where(
            FichaMoment.group_id == ctx.group.id,
            FichaMoment.moment == moment,
            FichaMoment.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if change.before is None:
        _expect_rev(row, change.after)
        before_now = ficha_document(row)
        ctx.session.delete(row)
        ctx.session.flush()
        ctx.record(entity="ficha_moment", key=change.key, before=before_now, after=None)
        return
    _expect_rev(row, change.after)
    before_now = ficha_document(row)
    row.payload = dict(change.before["payload"])
    row.revision += 1
    ctx.session.flush()
    ctx.record(
        entity="ficha_moment",
        key=change.key,
        before=before_now,
        after=ficha_document(row),
    )


def _undo_rezago(ctx, change: GroupChange) -> None:
    period_key = change.key["period_key"]
    row = ctx.session.scalar(
        select(RezagoReport)
        .where(
            RezagoReport.group_id == ctx.group.id,
            RezagoReport.period_key == period_key,
            RezagoReport.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    if change.before is None:
        _expect_rev(row, change.after)
        before_now = rezago_document(row)
        ctx.session.delete(row)
        ctx.session.flush()
        ctx.record(
            entity="rezago_report", key=change.key, before=before_now, after=None
        )
        return
    _expect_rev(row, change.after)
    before_now = rezago_document(row)
    row.payload = dict(change.before["payload"])
    row.revision += 1
    ctx.session.flush()
    ctx.record(
        entity="rezago_report",
        key=change.key,
        before=before_now,
        after=rezago_document(row),
    )


_UNDO_HANDLERS = {
    "student": _undo_student,
    "group_school_year": _undo_school_year,
    "group_period": _undo_period,
    "group_non_class_day": _undo_non_class_day,
    "attendance_mark": _undo_attendance_mark,
    "attendance_day_closed": _undo_attendance_day_closed,
    "participation": _undo_participation,
    "behavior_note": _undo_behavior_note,
    "group_annex": _undo_group_annex,
    "annex_mark": _undo_annex_mark,
    "custom_content": _undo_custom_content,
    "instrument": _undo_instrument,
    "instrument_item": _undo_instrument_item,
    "grade": _undo_grade,
    "planning_attachment": _undo_attachment,
    "student_period_comment": _undo_comment,
    "ficha_moment": _undo_ficha,
    "rezago_report": _undo_rezago,
}


@dataclass
class _CoalescedChange:
    entity: str
    student_id: UUID | None
    key: dict[str, Any]
    before: dict[str, Any] | None
    after: dict[str, Any] | None


def apply_reverse_changes(ctx, changes: list[GroupChange]) -> None:
    """Invierte los cambios del lote en orden inverso, coalesciendo múltiples pasos sobre la misma fila."""
    ordered_keys: list[tuple[str, str]] = []
    merged: dict[tuple[str, str], _CoalescedChange] = {}

    for change in changes:
        if change.entity == "student_sensitive":
            raise _conflict()
        if change.entity not in _UNDO_HANDLERS:
            raise _conflict()
        if (
            change.entity == "group_school_year"
            and change.after is not None
            and change.after.get("status") == "archived"
        ):
            raise _conflict()
        canon = (
            change.entity,
            json.dumps(change.key, sort_keys=True, separators=(",", ":")),
        )
        existing = merged.get(canon)
        if existing is None:
            ordered_keys.append(canon)
            merged[canon] = _CoalescedChange(
                entity=change.entity,
                student_id=change.student_id,
                key=change.key,
                before=change.before,
                after=change.after,
            )
        else:
            existing.after = change.after

    for canon in reversed(ordered_keys):
        item = merged[canon]
        if item.before is None and item.after is None:
            continue
        _UNDO_HANDLERS[item.entity](ctx, item)
