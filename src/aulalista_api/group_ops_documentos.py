"""Pasos de Ficha de grupo e Informe de rezago persistentes (spec 0018, #184).

`ficha.set` y `rezago.set` cambian un campo manual por paso, validan su esquema,
aplican CAS por `expected_revision` y garantizan que el payload JSONB nunca pase
de 32 KiB ni contenga claves `usaer_bap`/`usaerBap`.
"""

from __future__ import annotations

import json
import re
from typing import Any, Literal
from uuid import UUID

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictInt,
    ValidationError,
    field_validator,
    model_validator,
)
from sqlalchemy import select

from aulalista_api.group_records import FichaMoment, RezagoReport, Student
from aulalista_api.materials import MaterialError
from aulalista_api.school_groups import SchoolGroupConflict

MAX_PAYLOAD_BYTES = 32_768
_PERIOD_KEY_RE = re.compile(r"^[a-z0-9_-]{1,32}$")
_FORBIDDEN_KEYS = frozenset({"usaer_bap", "usaerBap"})
_FIELD_KEYS = frozenset({"lenguajes", "saberes", "etica", "humano"})

FichaMomentKey = Literal["m1", "m2", "m3"]
FichaFieldName = Literal[
    "includeUsaerbap",
    "sisatProduccion",
    "sisatCalculo",
    "expresionOral",
    "writingManual",
    "gradesByField",
    "strengths",
    "opportunities",
    "actions",
    "riskSupportNotes",
]
RezagoFieldName = Literal[
    "periodLabel",
    "includeUsaerbap",
    "calculoMental",
    "socioemocional",
    "factoresFamiliares",
    "intervencion",
    "manualFields",
]


def _check_text(value: Any, *, low: int, high: int) -> str:
    if not isinstance(value, str) or "\x00" in value or not low <= len(value) <= high:
        raise ValueError("invalid_text")
    return value


def _contains_forbidden_key(value: Any) -> bool:
    if isinstance(value, dict):
        for k, v in value.items():
            if k in _FORBIDDEN_KEYS or _contains_forbidden_key(v):
                return True
    elif isinstance(value, list):
        return any(_contains_forbidden_key(item) for item in value)
    return False


class _StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class FichaTripletModel(_StrictModel):
    apoyo: str = ""
    desarrollo: str = ""
    esperado: str = ""

    @field_validator("apoyo", "desarrollo", "esperado")
    @classmethod
    def _val(cls, v: str) -> str:
        return _check_text(v, low=0, high=20)


class FichaWritingManualModel(_StrictModel):
    alfabetico: str = ""
    silabicoAlfabetico: str = ""
    silabico: str = ""
    presilabico: str = ""

    @field_validator("alfabetico", "silabicoAlfabetico", "silabico", "presilabico")
    @classmethod
    def _val(cls, v: str) -> str:
        return _check_text(v, low=0, high=20)


class FichaGradeRangesModel(_StrictModel):
    r56: str = ""
    r78: str = ""
    r910: str = ""

    @field_validator("r56", "r78", "r910")
    @classmethod
    def _val(cls, v: str) -> str:
        return _check_text(v, low=0, high=20)


class FichaActionsModel(_StrictModel):
    aprendizaje: str = ""
    contexto: str = ""
    ensenanza: str = ""

    @field_validator("aprendizaje", "contexto", "ensenanza")
    @classmethod
    def _val(cls, v: str) -> str:
        return _check_text(v, low=0, high=2000)


class RezagoManualFieldsModel(_StrictModel):
    calculoMental: str = ""
    socioemocional: str = ""
    factoresFamiliares: str = ""
    intervencion: str = ""

    @field_validator(
        "calculoMental", "socioemocional", "factoresFamiliares", "intervencion"
    )
    @classmethod
    def _val(cls, v: str) -> str:
        return _check_text(v, low=0, high=4000)


def _validate_ficha_field(field: FichaFieldName, value: Any) -> Any:
    if _contains_forbidden_key(value):
        raise ValueError("forbidden_key")
    if field == "includeUsaerbap":
        if not isinstance(value, bool):
            raise ValueError("expected_bool")
        return value
    if field in ("sisatProduccion", "sisatCalculo", "expresionOral"):
        return FichaTripletModel.model_validate(value).model_dump()
    if field == "writingManual":
        return FichaWritingManualModel.model_validate(value).model_dump()
    if field == "gradesByField":
        if not isinstance(value, dict) or not value:
            raise ValueError("expected_grades_map")
        out: dict[str, dict[str, str]] = {}
        for k, v in value.items():
            if k not in _FIELD_KEYS:
                raise ValueError("invalid_field_key")
            out[k] = FichaGradeRangesModel.model_validate(v).model_dump()
        return out
    if field in ("strengths", "opportunities"):
        return _check_text(value, low=0, high=4000)
    if field == "actions":
        return FichaActionsModel.model_validate(value).model_dump()
    if field == "riskSupportNotes":
        if not isinstance(value, dict) or len(value) > 100:
            raise ValueError("invalid_risk_notes")
        out_notes: dict[str, str] = {}
        for k, v in value.items():
            raw_key = _check_text(k, low=1, high=64)
            if raw_key in _FORBIDDEN_KEYS:
                raise ValueError("forbidden_key")
            try:
                canon_key = str(UUID(raw_key))
            except ValueError as exc:
                raise ValueError("invalid_risk_notes") from exc
            if canon_key in out_notes:
                raise ValueError("duplicate_risk_note_key")
            out_notes[canon_key] = _check_text(v, low=0, high=1000)
        return out_notes
    raise ValueError("unknown_field")


def _validate_rezago_field(field: RezagoFieldName, value: Any) -> Any:
    if _contains_forbidden_key(value):
        raise ValueError("forbidden_key")
    if field == "includeUsaerbap":
        if not isinstance(value, bool):
            raise ValueError("expected_bool")
        return value
    if field == "periodLabel":
        return _check_text(value, low=1, high=80)
    if field in (
        "calculoMental",
        "socioemocional",
        "factoresFamiliares",
        "intervencion",
    ):
        return _check_text(value, low=0, high=4000)
    if field == "manualFields":
        return RezagoManualFieldsModel.model_validate(value).model_dump()
    raise ValueError("unknown_field")


class FichaSetStep(_StrictModel):
    type: Literal["ficha.set"]
    moment: FichaMomentKey
    field: FichaFieldName
    value: Any
    expected_revision: StrictInt = Field(ge=0)

    @model_validator(mode="after")
    def _validate_value(self):
        try:
            self.value = _validate_ficha_field(self.field, self.value)
        except ValidationError as exc:
            raise ValueError("invalid_ficha_value") from exc
        return self


class RezagoSetStep(_StrictModel):
    type: Literal["rezago.set"]
    period_key: str
    field: RezagoFieldName
    value: Any
    expected_revision: StrictInt = Field(ge=0)

    @field_validator("period_key")
    @classmethod
    def _period_key(cls, v: str) -> str:
        if not _PERIOD_KEY_RE.fullmatch(v):
            raise ValueError("invalid_period_key")
        return v

    @model_validator(mode="after")
    def _validate_value(self):
        try:
            self.value = _validate_rezago_field(self.field, self.value)
        except ValidationError as exc:
            raise ValueError("invalid_rezago_value") from exc
        return self


DocumentosStep = FichaSetStep | RezagoSetStep


def ficha_document(row: FichaMoment) -> dict[str, Any]:
    return {"moment": row.moment, "payload": row.payload, "revision": row.revision}


def rezago_document(row: RezagoReport) -> dict[str, Any]:
    return {
        "period_key": row.period_key,
        "payload": row.payload,
        "revision": row.revision,
    }


def _check_payload_size(payload: dict[str, Any]) -> None:
    encoded = json.dumps(payload, ensure_ascii=False, separators=(", ", ": ")).encode(
        "utf-8"
    )
    if len(encoded) > MAX_PAYLOAD_BYTES:
        raise MaterialError(413, "too_large")


def _verify_risk_note_students(ctx, notes: dict[str, str]) -> None:
    if not notes:
        return
    requested = {UUID(k) for k in notes}
    found = set(
        ctx.session.scalars(
            select(Student.id).where(
                Student.scope_id == ctx.scope_id,
                Student.group_id == ctx.group.id,
                Student.id.in_(requested),
            )
        ).all()
    )
    if found != requested:
        raise MaterialError(422, "invalid_request")


def _apply_ficha_set(ctx, step: FichaSetStep) -> None:
    if step.field == "riskSupportNotes":
        _verify_risk_note_students(ctx, step.value)
    row = ctx.session.scalar(
        select(FichaMoment)
        .where(
            FichaMoment.group_id == ctx.group.id,
            FichaMoment.moment == step.moment,
            FichaMoment.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    key = {"moment": step.moment}
    if step.expected_revision == 0:
        if row is not None:
            raise SchoolGroupConflict(ficha_document(row))
        payload = {step.field: step.value}
        _check_payload_size(payload)
        row = FichaMoment(
            group_id=ctx.group.id,
            moment=step.moment,
            scope_id=ctx.scope_id,
            payload=payload,
        )
        ctx.session.add(row)
        ctx.session.flush()
        ctx.session.refresh(row)
        ctx.record(
            entity="ficha_moment",
            key=key,
            before=None,
            after=ficha_document(row),
        )
        return

    if row is None:
        raise SchoolGroupConflict(None)
    if row.revision != step.expected_revision:
        raise SchoolGroupConflict(ficha_document(row))
    before = ficha_document(row)
    next_payload = {**row.payload, step.field: step.value}
    _check_payload_size(next_payload)
    if next_payload != row.payload:
        row.payload = next_payload
        row.revision += 1
        ctx.session.flush()
    ctx.record(
        entity="ficha_moment",
        key=key,
        before=before,
        after=ficha_document(row),
    )


def _apply_rezago_set(ctx, step: RezagoSetStep) -> None:
    row = ctx.session.scalar(
        select(RezagoReport)
        .where(
            RezagoReport.group_id == ctx.group.id,
            RezagoReport.period_key == step.period_key,
            RezagoReport.scope_id == ctx.scope_id,
        )
        .with_for_update()
    )
    key = {"period_key": step.period_key}
    if step.expected_revision == 0:
        if row is not None:
            raise SchoolGroupConflict(rezago_document(row))
        payload = {step.field: step.value}
        _check_payload_size(payload)
        row = RezagoReport(
            group_id=ctx.group.id,
            period_key=step.period_key,
            scope_id=ctx.scope_id,
            payload=payload,
        )
        ctx.session.add(row)
        ctx.session.flush()
        ctx.session.refresh(row)
        ctx.record(
            entity="rezago_report",
            key=key,
            before=None,
            after=rezago_document(row),
        )
        return

    if row is None:
        raise SchoolGroupConflict(None)
    if row.revision != step.expected_revision:
        raise SchoolGroupConflict(rezago_document(row))
    before = rezago_document(row)
    next_payload = {**row.payload, step.field: step.value}
    _check_payload_size(next_payload)
    if next_payload != row.payload:
        row.payload = next_payload
        row.revision += 1
        ctx.session.flush()
    ctx.record(
        entity="rezago_report",
        key=key,
        before=before,
        after=rezago_document(row),
    )


DOCUMENTOS_HANDLERS = {
    "ficha.set": _apply_ficha_set,
    "rezago.set": _apply_rezago_set,
}
