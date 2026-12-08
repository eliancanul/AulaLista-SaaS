"""Rutas HTTP de escuelas, grupos, materias y selección activa (spec 0018)."""

from __future__ import annotations

from uuid import UUID

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, Response
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from aulalista_api.material_routes import Actor, Operation, bounded_content
from aulalista_api.materials import MaterialError
from aulalista_api.school_groups import (
    DeleteConfirmation,
    GroupCreate,
    GroupPatch,
    SchoolCreate,
    SchoolGroupConflict,
    SchoolGroupsService,
    SchoolPatch,
    SelectionUpdate,
    SubjectCreate,
    SubjectPatch,
)

MAX_BODY_BYTES = 16_384
NO_STORE = {"Cache-Control": "no-store"}


def _json(value: dict, status: int = 200) -> JSONResponse:
    return JSONResponse(value, status_code=status, headers=NO_STORE)


async def _body(request: Request, model):
    content = await bounded_content(
        request, media_type="application/json", max_bytes=MAX_BODY_BYTES
    )
    try:
        return model.model_validate_json(content)
    except ValidationError:
        raise MaterialError(422, "invalid_request") from None


async def _confirmation(request: Request) -> str:
    """Borrar exige `{"confirm": "<nombre exacto>"}`; sin cuerpo no se borra."""
    if not request.headers.get("content-length") and not request.headers.get(
        "transfer-encoding"
    ):
        raise MaterialError(422, "confirmation_required")
    return (await _body(request, DeleteConfirmation)).confirm


def install_school_group_routes(app: FastAPI, engine) -> SchoolGroupsService:
    service = SchoolGroupsService(engine)
    app.state.school_groups = service

    @app.exception_handler(SchoolGroupConflict)
    async def school_group_conflict(request, error: SchoolGroupConflict):
        return JSONResponse(
            {"detail": error.detail, "current": error.current},
            status_code=error.status,
            headers=NO_STORE,
        )

    @app.get("/scopes/{scope_id}/schools")
    async def list_schools(scope_id: UUID, actor: Actor):
        return _json(await run_in_threadpool(service.list_schools, actor, scope_id))

    @app.post("/scopes/{scope_id}/schools", status_code=201)
    async def create_school(
        scope_id: UUID, actor: Actor, operation: Operation, request: Request
    ):
        body = await _body(request, SchoolCreate)
        doc = await run_in_threadpool(
            service.create_school, actor, scope_id, operation, body
        )
        return _json(doc, 201)

    @app.patch("/scopes/{scope_id}/schools/{school_id}")
    async def update_school(
        scope_id: UUID, school_id: UUID, actor: Actor, request: Request
    ):
        body = await _body(request, SchoolPatch)
        return _json(
            await run_in_threadpool(
                service.update_school, actor, scope_id, school_id, body
            )
        )

    @app.delete("/scopes/{scope_id}/schools/{school_id}", status_code=204)
    async def delete_school(
        scope_id: UUID, school_id: UUID, actor: Actor, request: Request
    ):
        confirm = await _confirmation(request)
        await run_in_threadpool(
            service.delete_school, actor, scope_id, school_id, confirm
        )
        return Response(status_code=204, headers=NO_STORE)

    @app.get("/scopes/{scope_id}/groups")
    async def list_groups(scope_id: UUID, actor: Actor):
        return _json(await run_in_threadpool(service.list_groups, actor, scope_id))

    @app.post("/scopes/{scope_id}/groups", status_code=201)
    async def create_group(
        scope_id: UUID, actor: Actor, operation: Operation, request: Request
    ):
        body = await _body(request, GroupCreate)
        doc = await run_in_threadpool(
            service.create_group, actor, scope_id, operation, body
        )
        return _json(doc, 201)

    @app.patch("/scopes/{scope_id}/groups/{group_id}")
    async def update_group(
        scope_id: UUID, group_id: UUID, actor: Actor, request: Request
    ):
        body = await _body(request, GroupPatch)
        return _json(
            await run_in_threadpool(
                service.update_group, actor, scope_id, group_id, body
            )
        )

    @app.delete("/scopes/{scope_id}/groups/{group_id}", status_code=204)
    async def delete_group(
        scope_id: UUID, group_id: UUID, actor: Actor, request: Request
    ):
        confirm = await _confirmation(request)
        await run_in_threadpool(
            service.delete_group, actor, scope_id, group_id, confirm
        )
        return Response(status_code=204, headers=NO_STORE)

    @app.post("/scopes/{scope_id}/groups/{group_id}/subjects", status_code=201)
    async def create_subject(
        scope_id: UUID,
        group_id: UUID,
        actor: Actor,
        operation: Operation,
        request: Request,
    ):
        body = await _body(request, SubjectCreate)
        doc = await run_in_threadpool(
            service.create_subject, actor, scope_id, group_id, operation, body
        )
        return _json(doc, 201)

    @app.patch("/scopes/{scope_id}/groups/{group_id}/subjects/{subject_id}")
    async def update_subject(
        scope_id: UUID,
        group_id: UUID,
        subject_id: UUID,
        actor: Actor,
        request: Request,
    ):
        body = await _body(request, SubjectPatch)
        return _json(
            await run_in_threadpool(
                service.update_subject, actor, scope_id, group_id, subject_id, body
            )
        )

    @app.delete(
        "/scopes/{scope_id}/groups/{group_id}/subjects/{subject_id}", status_code=204
    )
    async def delete_subject(
        scope_id: UUID,
        group_id: UUID,
        subject_id: UUID,
        actor: Actor,
        request: Request,
    ):
        confirm = await _confirmation(request)
        await run_in_threadpool(
            service.delete_subject, actor, scope_id, group_id, subject_id, confirm
        )
        return Response(status_code=204, headers=NO_STORE)

    @app.get("/scopes/{scope_id}/workspace-selection")
    async def read_selection(scope_id: UUID, actor: Actor):
        return _json(await run_in_threadpool(service.get_selection, actor, scope_id))

    @app.put("/scopes/{scope_id}/workspace-selection")
    async def update_selection(scope_id: UUID, actor: Actor, request: Request):
        body = await _body(request, SelectionUpdate)
        return _json(
            await run_in_threadpool(service.put_selection, actor, scope_id, body)
        )

    return service
