"""HTTP routes for multi-agent teacher chat (Orchestrator -> Subject Agents)."""

from __future__ import annotations

import re
import unicodedata
from uuid import UUID

from fastapi import FastAPI, Path, Query, Request
from fastapi.responses import JSONResponse, Response
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from aulalista_api.agent_chat import (
    AgentChatService,
    AgentContextRequest,
    AgentTurnRequest,
)
from aulalista_api.group_decision import DecisionRequest, GroupDecisionService
from aulalista_api.material_routes import Actor, Operation, bounded_content
from aulalista_api.materials import MaterialError
from aulalista_api.pdf_markdown import document_title, render_markdown_pdf


def _json_response(value: dict, status: int = 200) -> JSONResponse:
    return JSONResponse(
        value, status_code=status, headers={"Cache-Control": "no-store"}
    )


async def _parse_json(request: Request, model):
    content = await bounded_content(
        request, media_type="application/json", max_bytes=32768
    )
    try:
        return model.model_validate_json(content)
    except ValidationError:
        raise MaterialError(422, "invalid_request") from None


def _pdf_filename(title: str) -> str:
    ascii_title = (
        unicodedata.normalize("NFKD", title).encode("ascii", "ignore").decode()
    )
    slug = re.sub(r"[^A-Za-z0-9]+", "_", ascii_title).strip("_")[:60]
    return f"{slug or 'material_luna'}.pdf"


def install_agent_chat_routes(app: FastAPI, engine, *, provider=None) -> None:
    service = AgentChatService(engine, provider=provider)
    app.state.agent_chat = service
    decisions = GroupDecisionService(engine, provider=provider)
    app.state.group_decision = decisions

    @app.post("/scopes/{scope_id}/groups/{group_id}/decision")
    async def decide_group_action(
        scope_id: UUID,
        group_id: UUID,
        actor: Actor,
        operation: Operation,
        request: Request,
    ):
        body = await _parse_json(request, DecisionRequest)
        return _json_response(
            await run_in_threadpool(
                decisions.decide, actor, scope_id, group_id, operation, body
            )
        )

    @app.get("/scopes/{scope_id}/agent-chat/capability")
    def agent_chat_capability(scope_id: UUID, actor: Actor):
        return _json_response(service.capability(actor, scope_id))

    @app.get("/scopes/{scope_id}/agent-chat/channels")
    def list_agent_channels(
        scope_id: UUID,
        actor: Actor,
        group_id: UUID | None = Query(default=None),
    ):
        return _json_response(service.list_channels(actor, scope_id, group_id=group_id))

    @app.get("/scopes/{scope_id}/agent-chat/channels/{channel_key}")
    def read_agent_channel(scope_id: UUID, channel_key: str, actor: Actor):
        return _json_response(service.get_channel(actor, scope_id, channel_key))

    @app.get("/scopes/{scope_id}/agent-chat/channels/{channel_key}/turns/{number}/pdf")
    async def download_agent_turn_pdf(
        scope_id: UUID,
        channel_key: str,
        actor: Actor,
        number: int = Path(ge=1, le=2_147_483_647),
    ):
        turn = await run_in_threadpool(
            service.read_turn_for_export, actor, scope_id, channel_key, number
        )
        context_line = " · ".join(
            part
            for part in (
                turn["school_name"],
                turn["group_label"],
                turn["subject_name"],
            )
            if part
        )

        def export() -> tuple[bytes, str]:
            markdown = turn["assistant_text"]
            pdf = render_markdown_pdf(
                markdown, context_line=context_line, created_at=turn["created_at"]
            )
            return pdf, _pdf_filename(document_title(markdown))

        # Todo el análisis del texto va fuera del bucle de eventos.
        pdf_bytes, filename = await run_in_threadpool(export)
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={
                "Content-Disposition": f'inline; filename="{filename}"',
                "Cache-Control": "no-store",
                "X-Content-Type-Options": "nosniff",
            },
        )

    @app.post(
        "/scopes/{scope_id}/agent-chat/channels/{channel_key}/turns",
        status_code=201,
    )
    async def send_agent_turn(
        scope_id: UUID,
        channel_key: str,
        actor: Actor,
        operation: Operation,
        request: Request,
    ):
        body = await _parse_json(request, AgentTurnRequest)
        result = await run_in_threadpool(
            service.send_turn, actor, scope_id, channel_key, operation, body
        )
        return _json_response(result, status=201)

    @app.post(
        "/scopes/{scope_id}/agent-chat/channels/{channel_key}/context",
        status_code=200,
    )
    async def update_agent_context(
        scope_id: UUID,
        channel_key: str,
        actor: Actor,
        operation: Operation,
        request: Request,
    ):
        body = await _parse_json(request, AgentContextRequest)
        result = await run_in_threadpool(
            service.update_context, actor, scope_id, channel_key, operation, body
        )
        return _json_response(result, status=200)
