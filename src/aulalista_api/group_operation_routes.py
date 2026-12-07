"""Rutas HTTP del documento del grupo, operaciones atómicas y borrado de alumnos (#181)."""

from __future__ import annotations

from uuid import UUID

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from aulalista_api.group_operations import GroupOperationsService, OperationsRequest
from aulalista_api.material_routes import Actor, Operation, bounded_content
from aulalista_api.materials import MaterialError
from aulalista_api.school_groups import DeleteConfirmation

MAX_OPERATIONS_BODY_BYTES = 65_536
NO_STORE = {"Cache-Control": "no-store"}


def _json(value: dict, status: int = 200) -> JSONResponse:
    return JSONResponse(value, status_code=status, headers=NO_STORE)


async def _parse_operations(request: Request) -> OperationsRequest:
    content = await bounded_content(
        request, media_type="application/json", max_bytes=MAX_OPERATIONS_BODY_BYTES
    )
    try:
        return OperationsRequest.model_validate_json(content)
    except ValidationError:
        raise MaterialError(422, "invalid_request") from None


async def _parse_confirmation(request: Request) -> str:
    if not request.headers.get("content-length") and not request.headers.get(
        "transfer-encoding"
    ):
        raise MaterialError(422, "confirmation_required")
    content = await bounded_content(
        request, media_type="application/json", max_bytes=16_384
    )
    try:
        return DeleteConfirmation.model_validate_json(content).confirm
    except ValidationError:
        raise MaterialError(422, "invalid_request") from None


def install_group_operation_routes(
    app: FastAPI, engine, *, clock=None
) -> GroupOperationsService:
    service = (
        GroupOperationsService(engine, clock=clock)
        if clock is not None
        else GroupOperationsService(engine)
    )
    app.state.group_operations = service

    @app.get("/scopes/{scope_id}/groups/{group_id}")
    async def read_group_document(scope_id: UUID, group_id: UUID, actor: Actor):
        raw = await run_in_threadpool(
            service.get_group_document_bytes, actor, scope_id, group_id
        )
        return Response(
            content=raw,
            status_code=200,
            media_type="application/json",
            headers=NO_STORE,
        )

    @app.post("/scopes/{scope_id}/groups/{group_id}/operations", status_code=201)
    async def post_group_operations(
        scope_id: UUID,
        group_id: UUID,
        actor: Actor,
        operation: Operation,
        request: Request,
    ):
        body = await _parse_operations(request)
        receipt = await run_in_threadpool(
            service.apply_operations, actor, scope_id, group_id, operation, body
        )
        return _json(receipt, 201)

    @app.get("/scopes/{scope_id}/groups/{group_id}/operations/{operation_id}")
    async def read_group_operation(
        scope_id: UUID, group_id: UUID, operation_id: UUID, actor: Actor
    ):
        receipt = await run_in_threadpool(
            service.get_operation, actor, scope_id, group_id, operation_id
        )
        return _json(receipt, 200)

    @app.post(
        "/scopes/{scope_id}/groups/{group_id}/operations/{operation_id}/undo",
        status_code=201,
    )
    async def undo_group_operation(
        scope_id: UUID,
        group_id: UUID,
        operation_id: UUID,
        actor: Actor,
        operation: Operation,
    ):
        receipt = await run_in_threadpool(
            service.undo_operation,
            actor,
            scope_id,
            group_id,
            operation_id,
            operation,
        )
        return _json(receipt, 201)

    @app.delete(
        "/scopes/{scope_id}/groups/{group_id}/students/{student_id}", status_code=204
    )
    async def delete_student(
        scope_id: UUID, group_id: UUID, student_id: UUID, actor: Actor, request: Request
    ):
        confirm = await _parse_confirmation(request)
        await run_in_threadpool(
            service.delete_student, actor, scope_id, group_id, student_id, confirm
        )
        return Response(status_code=204, headers=NO_STORE)

    return service
