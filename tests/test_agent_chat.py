"""Tests for multi-teacher Orchestrator -> Subject Agent chat architecture."""

from __future__ import annotations

import base64
import json
import os
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from io import BytesIO
from uuid import uuid4

import pytest
from pypdf import PdfReader
from sqlalchemy.orm import Session
from test_auth_integration import ORIGIN, login
from test_auth_integration import auth_factory as auth_factory
from test_school_spaces import make_group

from aulalista_api.agent_chat import (
    AgentChatService,
    AgentContextRequest,
    AgentTurnRequest,
    _with_title,
)
from aulalista_api.group_records import Student
from aulalista_api.materials import MaterialError
from aulalista_api.openai_agent_chat import (
    NO_SIMULATED_ACTIONS_RULE,
    AgentChatProviderError,
    AgentPromptContext,
    FakeAgentChatProvider,
    OpenAIAgentChatProvider,
    ProductDocument,
    _parse_reply,
    build_agent_instructions,
    load_agent_chat_provider_from_env,
)


def test_agent_chat_is_fail_closed_and_never_reads_api_key_when_disabled(monkeypatch):
    monkeypatch.delenv("AULALISTA_OPENAI_CHAT_ENABLED", raising=False)
    getitem = type(os.environ).__getitem__

    def guarded(env, key):
        if key == "OPENAI_API_KEY":
            pytest.fail("disabled agent chat must never read OPENAI_API_KEY")
        return getitem(env, key)

    monkeypatch.setattr(type(os.environ), "__getitem__", guarded)
    provider = load_agent_chat_provider_from_env()
    assert provider.is_configured is False


def test_luna_knows_how_many_students_the_group_has_now(runtime_database, actors):
    actor, scope = actors[0]
    fake = FakeAgentChatProvider()
    service = AgentChatService(runtime_database, provider=fake)
    group = make_group(runtime_database, actor, scope)["id"]
    now = datetime.now(UTC)
    with Session(runtime_database) as session, session.begin():
        for number, gone in enumerate(({}, {}, {"left_on": now.date()}), start=1):
            session.add(
                Student(
                    id=uuid4(),
                    scope_id=scope,
                    group_id=group,
                    list_number=number,
                    name=f"Estudiante {number}",
                    joined_on=now.date() - timedelta(days=1),
                    **gone,
                )
            )
    service.send_turn(
        actor,
        scope,
        f"orchestrator:{group}",
        uuid4(),
        AgentTurnRequest(
            text="Hazme un proyecto de plantas",
            expected_version=0,
            agent_kind="orchestrator",
            group_id=group,
        ),
    )
    context, messages = fake.calls[-1]
    assert context.student_count == 2
    assert "Estudiante" not in json.dumps(messages)


def test_long_channel_returns_the_latest_turns_in_order(
    runtime_database, actors, monkeypatch
):
    monkeypatch.setattr("aulalista_api.agent_chat.MAX_TURNS_RETURNED", 2)
    actor, scope = actors[0]
    service = AgentChatService(runtime_database, provider=FakeAgentChatProvider())
    group = make_group(runtime_database, actor, scope)["id"]
    key = f"orchestrator:{group}"
    for number in range(3):
        service.send_turn(
            actor,
            scope,
            key,
            uuid4(),
            AgentTurnRequest(
                text=f"Mensaje {number + 1}",
                expected_version=number,
                agent_kind="orchestrator",
                group_id=group,
            ),
        )
    turns = service.get_channel(actor, scope, key)["turns"]
    assert [t["user_text"] for t in turns] == ["Mensaje 2", "Mensaje 3"]


def test_orchestrator_and_subject_agents_stay_isolated_with_compact_digests(
    runtime_database, actors
):
    actor_a, scope_a = actors[0]
    actor_b, scope_b = actors[1]
    fake = FakeAgentChatProvider()
    service = AgentChatService(runtime_database, provider=fake)
    group = make_group(runtime_database, actor_a, scope_a)
    G = group["id"]
    MAT, ESP = (s["id"] for s in group["subjects"])

    assert service.capability(actor_a, scope_a) == {
        "available": True,
        "model": "fake-luna-agent",
    }
    assert service.capability(actor_b, scope_b)["available"] is True

    # 1. Teacher A chats in Matemáticas agent
    mat_reply = service.send_turn(
        actor_a,
        scope_a,
        f"subject:{G}:{MAT}",
        uuid4(),
        AgentTurnRequest(
            text="Necesito ejercicios de fracciones equivalentes con regletas Cuisenaire",
            expected_version=0,
            agent_kind="subject",
            group_id=G,
            subject_id=MAT,
        ),
    )
    assert mat_reply["turn"]["state"] == "succeeded"
    assert mat_reply["turn"]["number"] == 1
    assert mat_reply["channel"]["version"] == 1
    assert "fracciones" in mat_reply["channel"]["summary_topic"].lower()

    # 2. Teacher A chats in Español agent — must NOT see Matemáticas turns
    esp_reply = service.send_turn(
        actor_a,
        scope_a,
        f"subject:{G}:{ESP}",
        uuid4(),
        AgentTurnRequest(
            text="Prepara una lectura de fábula de Esopo con moraleja",
            expected_version=0,
            agent_kind="subject",
            group_id=G,
            subject_id=ESP,
        ),
    )
    assert esp_reply["turn"]["number"] == 1
    esp_ctx, esp_messages = fake.calls[-1]
    assert esp_ctx.agent_kind == "subject"
    assert esp_ctx.subject_name == "Español"
    assert len(esp_messages) == 1
    assert "Cuisenaire" not in json.dumps(esp_messages)

    # 3. Teacher A chats in Orquestador — receives compact digests of BOTH subjects,
    #    never raw subject messages, and detects delegation when asking about 1 subject.
    orch_reply = service.send_turn(
        actor_a,
        scope_a,
        f"orchestrator:{G}",
        uuid4(),
        AgentTurnRequest(
            text="¿Cómo vamos en Matemáticas esta semana?",
            expected_version=0,
            agent_kind="orchestrator",
            group_id=G,
        ),
    )
    assert orch_reply["turn"]["state"] == "succeeded"
    assert orch_reply["turn"]["delegated_subject_id"] == MAT
    orch_ctx, orch_messages = fake.calls[-1]
    assert orch_ctx.agent_kind == "orchestrator"
    assert len(orch_messages) == 1
    by_name = {d.subject_name: d for d in orch_ctx.subject_digests}
    assert by_name["Matemáticas"].turn_count == 1
    assert "fracciones" in by_name["Matemáticas"].digest.lower()
    assert by_name["Español"].turn_count == 1
    assert "fábula" in by_name["Español"].digest.lower()

    # 4. Orchestrator manual notes flow as a short brief to Subject agents
    service.update_context(
        actor_a,
        scope_a,
        f"orchestrator:{G}",
        uuid4(),
        AgentContextRequest(
            notes="Esta semana tenemos consejo técnico el viernes.",
            reset=False,
            agent_kind="orchestrator",
            group_id=G,
        ),
    )
    mat_doc = service.get_channel(actor_a, scope_a, f"subject:{G}:{MAT}")
    assert "consejo técnico" in mat_doc["orchestrator_brief"]
    assert len(mat_doc["turns"]) == 1

    # 5. Resetting Matemáticas clears ONLY Matemáticas context/digest, not Español
    reset_res = service.update_context(
        actor_a,
        scope_a,
        f"subject:{G}:{MAT}",
        uuid4(),
        AgentContextRequest(
            notes="",
            reset=True,
            agent_kind="subject",
            group_id=G,
            subject_id=MAT,
        ),
    )
    assert reset_res["channel"]["through_turn"] == 1
    assert reset_res["channel"]["digest"] == ""
    esp_doc = service.get_channel(actor_a, scope_a, f"subject:{G}:{ESP}")
    assert esp_doc["channel"]["through_turn"] == 0
    assert esp_doc["channel"]["digest"] != ""

    # 6. Teacher B is completely isolated from Teacher A
    b_channels = service.list_channels(actor_b, scope_b)
    assert b_channels["items"] == []
    with pytest.raises(MaterialError) as err:
        service.get_channel(actor_b, scope_a, f"subject:{G}:{MAT}")
    assert err.value.status == 404


def test_idempotency_conflict_and_per_scope_budget(runtime_database, actors):
    actor_a, scope_a = actors[0]
    actor_b, scope_b = actors[1]
    fake = FakeAgentChatProvider(scope_budget_usd=Decimal("0.000044"))
    service = AgentChatService(runtime_database, provider=fake)
    group = make_group(runtime_database, actor_a, scope_a)
    G = group["id"]
    MAT, ESP = (s["id"] for s in group["subjects"])

    op = uuid4()
    req = AgentTurnRequest(
        text="Hola Luna",
        expected_version=0,
        agent_kind="orchestrator",
        group_id=G,
    )
    first = service.send_turn(actor_a, scope_a, f"orchestrator:{G}", op, req)
    replay = service.send_turn(actor_a, scope_a, f"orchestrator:{G}", op, req)
    assert replay == first
    assert len(fake.calls) == 1

    # Budget is now exhausted for teacher A...
    with pytest.raises(MaterialError) as exhausted:
        service.send_turn(
            actor_a,
            scope_a,
            f"orchestrator:{G}",
            uuid4(),
            AgentTurnRequest(
                text="Segundo mensaje",
                expected_version=1,
                agent_kind="orchestrator",
                group_id=G,
            ),
        )
    assert exhausted.value.status == 429
    assert exhausted.value.detail == "chat_budget_exhausted"

    # ...while teacher B still has full budget, and never reaches A's group.
    b_group = make_group(runtime_database, actor_b, scope_b)["id"]
    with pytest.raises(MaterialError) as foreign:
        service.send_turn(actor_b, scope_b, f"orchestrator:{G}", uuid4(), req)
    assert foreign.value.status == 404
    b_first = service.send_turn(
        actor_b,
        scope_b,
        f"orchestrator:{b_group}",
        uuid4(),
        AgentTurnRequest(text="Hola Luna", agent_kind="orchestrator", group_id=b_group),
    )
    assert b_first["turn"]["state"] == "succeeded"


def test_agent_chat_http_routes_with_auth_and_csrf(auth_factory, runtime_database):
    factory, sender = auth_factory
    with factory() as client:
        client.app.state.agent_chat._explicit_provider = FakeAgentChatProvider()
        signed = login(client, sender, "teacher-agent@example.test")
        scope = signed["scope_id"]
        headers = {"X-CSRF-Token": signed["csrf_token"], "Origin": ORIGIN}
        cap = client.get(f"/scopes/{scope}/agent-chat/capability")
        assert cap.status_code == 200
        assert cap.json() == {"available": True, "model": "fake-luna-agent"}

        base = f"/scopes/{scope}"
        school = client.post(
            f"{base}/schools",
            json={"name": "Escuela Sintética"},
            headers={**headers, "Idempotency-Key": str(uuid4())},
        ).json()
        group = client.post(
            f"{base}/groups",
            json={"school_id": school["id"], "grade": "4.º A", "subjects": ["Mate"]},
            headers={**headers, "Idempotency-Key": str(uuid4())},
        ).json()
        G, MAT = group["id"], group["subjects"][0]["id"]

        empty = client.get(f"{base}/agent-chat/channels/orchestrator:{G}")
        assert empty.status_code == 200
        assert empty.json()["turns"] == []
        assert empty.json()["channel"]["agent_kind"] == "orchestrator"
        assert empty.json()["channel"]["school_name"] == "Escuela Sintética"

        # Claves de texto anteriores, o UUID ajenos o inventados: nunca hay canal.
        old_key = client.get(f"{base}/agent-chat/channels/orchestrator:benito")
        assert old_key.status_code == 422
        unknown = client.get(f"{base}/agent-chat/channels/orchestrator:{uuid4()}")
        assert unknown.status_code == 404

        turn_body = {
            "text": "Plan rápido de multiplicaciones",
            "expected_version": 0,
            "agent_kind": "subject",
            "group_id": G,
            "subject_id": MAT,
        }
        no_csrf = client.post(
            f"{base}/agent-chat/channels/subject:{G}:{MAT}/turns",
            json=turn_body,
            headers={"Origin": ORIGIN, "Idempotency-Key": str(uuid4())},
        )
        assert no_csrf.status_code == 403
        sent = client.post(
            f"{base}/agent-chat/channels/subject:{G}:{MAT}/turns",
            json=turn_body,
            headers={**headers, "Idempotency-Key": str(uuid4())},
        )
        assert sent.status_code == 201
        assert sent.json()["turn"]["state"] == "succeeded"
        assert sent.json()["channel"]["subject_name"] == "Mate"

        listed = client.get(f"{base}/agent-chat/channels?group_id={G}")
        assert listed.status_code == 200
        assert len(listed.json()["items"]) == 1
        assert listed.json()["items"][0]["subject_id"] == MAT
        assert listed.json()["items"][0]["group_id"] == G


def test_openai_agent_chat_provider_payload_and_response_parsing():
    captured = []

    def fake_transport(url, payload):
        captured.append((url, payload))
        return (
            200,
            json.dumps(
                {
                    "status": "completed",
                    "model": "gpt-6-luna-2026-10-01",
                    "output": [
                        {
                            "type": "message",
                            "role": "assistant",
                            "status": "completed",
                            "content": [
                                {
                                    "type": "output_text",
                                    "text": json.dumps(
                                        {
                                            "mensaje": "Aquí tienes 3 ejercicios de fracciones.",
                                            "documento": None,
                                        }
                                    ),
                                }
                            ],
                        }
                    ],
                    "usage": {
                        "input_tokens": 150,
                        "output_tokens": 40,
                        "input_tokens_details": {"cached_tokens": 32},
                    },
                }
            ).encode("utf-8"),
        )

    provider = OpenAIAgentChatProvider(
        api_key="sk-test-synthetic",
        model="gpt-6-luna",
        transport=fake_transport,
    )
    ctx = AgentPromptContext(
        agent_kind="subject",
        school_name="Escuela Sintética",
        grade="4.º A",
        shift="Matutino",
        subject_name="Matemáticas",
        context_notes="Grupo visual, le gustan retos cortos.",
    )
    reply = provider.generate(
        context=ctx,
        messages=[{"role": "user", "content": "Dame ejercicios de fracciones"}],
    )
    assert reply.text == "Aquí tienes 3 ejercicios de fracciones."
    assert reply.model == "gpt-6-luna-2026-10-01"
    assert reply.input_tokens == 150
    assert reply.output_tokens == 40
    assert captured[0][0] == "https://api.openai.com/v1/responses"
    assert captured[0][1]["reasoning"] == {"effort": "none"}
    assert "Grupo visual" in captured[0][1]["input"][0]["content"]
    assert "Matemáticas" in build_agent_instructions(ctx)

    # Refusal maps cleanly to 422
    refusal_provider = OpenAIAgentChatProvider(
        api_key="sk-test-synthetic",
        transport=lambda _u, _p: (
            200,
            json.dumps(
                {
                    "status": "completed",
                    "output": [
                        {
                            "type": "message",
                            "content": [{"type": "refusal", "refusal": "no"}],
                        }
                    ],
                }
            ).encode("utf-8"),
        ),
    )
    with pytest.raises(AgentChatProviderError) as err:
        refusal_provider.generate(
            context=ctx, messages=[{"role": "user", "content": "x"}]
        )
    assert err.value.code == "chat_refusal"
    assert err.value.status == 422


def test_unified_chat_auto_routes_subjects_and_keeps_contexts_isolated(
    runtime_database, actors
):
    actor_a, scope_a = actors[0]
    # Budget allows exactly 3 calls (0.000044 * 3 = 0.000132) — mirroring must NOT double-count!
    fake = FakeAgentChatProvider(scope_budget_usd=Decimal("0.000132"))
    service = AgentChatService(runtime_database, provider=fake)
    group = make_group(runtime_database, actor_a, scope_a)
    G = group["id"]
    MAT, ESP = (s["id"] for s in group["subjects"])

    # 1. Message about fractions on unified school chat auto-routes to Matemáticas
    t1 = service.send_turn(
        actor_a,
        scope_a,
        f"orchestrator:{G}",
        uuid4(),
        AgentTurnRequest(
            text="Dame ejercicios de fracciones equivalentes con regletas Cuisenaire",
            expected_version=0,
            agent_kind="orchestrator",
            group_id=G,
        ),
    )
    assert t1["turn"]["state"] == "succeeded"
    assert t1["turn"]["delegated_subject_id"] == MAT
    ctx1, msgs1 = fake.calls[-1]
    assert ctx1.agent_kind == "subject"
    assert ctx1.subject_name == "Matemáticas"
    assert len(msgs1) == 1

    # 2. Message about cuento/ortografía auto-routes to Español with ZERO Matemáticas clutter
    t2 = service.send_turn(
        actor_a,
        scope_a,
        f"orchestrator:{G}",
        uuid4(),
        AgentTurnRequest(
            text="Prepara una actividad de ortografía con un cuento breve",
            expected_version=1,
            agent_kind="orchestrator",
            group_id=G,
        ),
    )
    assert t2["turn"]["delegated_subject_id"] == ESP
    ctx2, msgs2 = fake.calls[-1]
    assert ctx2.agent_kind == "subject"
    assert ctx2.subject_name == "Español"
    assert len(msgs2) == 1
    assert "Cuisenaire" not in json.dumps(msgs2)

    # 3. Weekly coordination message stays general and gets compact digests of both subjects
    t3 = service.send_turn(
        actor_a,
        scope_a,
        f"orchestrator:{G}",
        uuid4(),
        AgentTurnRequest(
            text="Organiza la semana del grupo considerando lo que ya trabajamos",
            expected_version=2,
            agent_kind="orchestrator",
            group_id=G,
        ),
    )
    assert t3["turn"]["delegated_subject_id"] is None
    ctx3, msgs3 = fake.calls[-1]
    assert ctx3.agent_kind == "orchestrator"
    assert "Cuisenaire" not in json.dumps(msgs3)
    by_name = {d.subject_name: d for d in ctx3.subject_digests}
    assert by_name["Matemáticas"].turn_count == 1
    assert "fracciones" in by_name["Matemáticas"].digest.lower()
    assert by_name["Español"].turn_count == 1
    assert "ortografía" in by_name["Español"].digest.lower()

    # Instructions must never tell Luna to talk about "orquestador" as a role
    general_instructions = build_agent_instructions(ctx3).lower()
    assert "la coordinadora general (orquestadora)" not in general_instructions
    assert "nunca menciones 'orquestador'" in general_instructions


def test_luna_prompts_forbid_claiming_actions_it_did_not_perform():
    """Spec 0016: Luna nunca simula una acción que no hizo; el modelo no registra nada."""
    for kind, subject in (("orchestrator", None), ("subject", "Matemáticas")):
        instructions = build_agent_instructions(
            AgentPromptContext(
                agent_kind=kind,
                school_name="Escuela Sintética",
                grade="4.º A",
                shift="matutino",
                subject_name=subject,
            )
        )
        assert NO_SIMULATED_ACTIONS_RULE in instructions
        assert "Nunca digas que ya lo hiciste" in instructions
        assert "registrar asistencia" in instructions


def test_agent_turn_pdf_export_is_scoped_and_formatted(auth_factory, runtime_database):
    from io import BytesIO

    from pypdf import PdfReader

    factory, sender = auth_factory
    with factory() as client:
        client.app.state.agent_chat._explicit_provider = FakeAgentChatProvider()
        signed = login(client, sender, "teacher-pdf@example.test")
        scope = signed["scope_id"]
        headers = {"X-CSRF-Token": signed["csrf_token"], "Origin": ORIGIN}
        base = f"/scopes/{scope}"
        school = client.post(
            f"{base}/schools",
            json={"name": "Escuela PDF"},
            headers={**headers, "Idempotency-Key": str(uuid4())},
        ).json()
        group = client.post(
            f"{base}/groups",
            json={"school_id": school["id"], "grade": "4.º A", "subjects": ["Mate"]},
            headers={**headers, "Idempotency-Key": str(uuid4())},
        ).json()
        G, MAT = group["id"], group["subjects"][0]["id"]
        channel = f"subject:{G}:{MAT}"
        sent = client.post(
            f"{base}/agent-chat/channels/{channel}/turns",
            json={
                "text": "Planeación de fracciones",
                "expected_version": 0,
                "agent_kind": "subject",
                "group_id": G,
                "subject_id": MAT,
            },
            headers={**headers, "Idempotency-Key": str(uuid4())},
        )
        assert sent.status_code == 201
        number = sent.json()["turn"]["number"]

        pdf = client.get(f"{base}/agent-chat/channels/{channel}/turns/{number}/pdf")
        assert pdf.status_code == 200
        assert pdf.headers["content-type"] == "application/pdf"
        assert pdf.headers["cache-control"] == "no-store"
        assert pdf.content.startswith(b"%PDF")
        text = PdfReader(BytesIO(pdf.content)).pages[0].extract_text()
        assert "Escuela PDF" in text

        missing = client.get(f"{base}/agent-chat/channels/{channel}/turns/99/pdf")
        assert missing.status_code == 404
        for out_of_range in (0, 2_147_483_648):
            bad = client.get(
                f"{base}/agent-chat/channels/{channel}/turns/{out_of_range}/pdf"
            )
            assert bad.status_code == 422
        unknown = client.get(
            f"{base}/agent-chat/channels/subject:{uuid4()}:{MAT}/turns/{number}/pdf"
        )
        assert unknown.status_code == 404

        # Otra docente no puede leer el turno, ni siquiera con la ruta exacta.
        login(client, sender, "intruder-pdf@example.test")
        foreign = client.get(f"{base}/agent-chat/channels/{channel}/turns/{number}/pdf")
        assert foreign.status_code in (403, 404)
        assert not foreign.content.startswith(b"%PDF")


def _teacher(client, sender, email):
    signed = login(client, sender, email)
    headers = {"X-CSRF-Token": signed["csrf_token"], "Origin": ORIGIN}
    return f"/scopes/{signed['scope_id']}", headers


def _group(client, base, headers, subjects):
    def post(path, body):
        return client.post(
            f"{base}/{path}",
            json=body,
            headers={**headers, "Idempotency-Key": str(uuid4())},
        ).json()

    school = post("schools", {"name": "Escuela Sintética"})
    return post(
        "groups", {"school_id": school["id"], "grade": "4.º A", "subjects": subjects}
    )


def test_finished_material_is_saved_as_pdf_with_its_turn(auth_factory):
    """Un material nunca queda sólo como texto: PDF en Documentos, una vez por turno."""
    factory, sender = auth_factory
    fake = FakeAgentChatProvider()
    with factory() as client:
        client.app.state.agent_chat._explicit_provider = fake
        base, headers = _teacher(client, sender, "teacher-pdf-auto@example.test")
        group = _group(client, base, headers, ["Matemáticas"])["id"]
        url = f"{base}/agent-chat/channels/orchestrator:{group}"

        def ask(text, version, operation):
            return client.post(
                f"{url}/turns",
                json={
                    "text": text,
                    "expected_version": version,
                    "agent_kind": "orchestrator",
                    "group_id": group,
                },
                headers={**headers, "Idempotency-Key": operation},
            )

        operation = str(uuid4())
        sent = ask("Haz una planeación de fracciones", 0, operation)
        assert sent.status_code == 201, sent.text
        turn = sent.json()["turn"]
        # Enrutado a Matemáticas: el turno visible y su copia comparten documento.
        assert turn["delegated_subject_id"]
        document = turn["document"]
        assert document["filename"] == "Planeación de prueba.pdf"
        assert document["page_count"] == 1
        assert document["revoked"] is False
        assert "saberes previos" not in turn["assistant_text"]

        # Repetir la operación no crea otro documento ni vuelve a llamar al modelo.
        assert (
            ask("Haz una planeación de fracciones", 0, operation).json() == sent.json()
        )
        assert len(client.get(f"{base}/documents").json()["items"]) == 1
        assert client.get(url).json()["turns"][0]["document"] == document

        # El límite de documentos del plan cuenta lo que sube la docente, no lo que hace Luna.
        def documents_used():
            return client.get(f"{base}/billing/summary").json()["usage"]["documents"][
                "used"
            ]

        assert documents_used() == 0
        uploaded = client.post(
            f"{base}/documents",
            json={
                "filename": "subido.pdf",
                "content_base64": base64.b64encode(
                    client.get(f"{base}/documents/{document['id']}/file").content
                ).decode("ascii"),
            },
            headers=headers,
        )
        assert uploaded.status_code == 201, uploaded.text
        assert documents_used() == 1

        file_url = f"{base}/documents/{document['id']}/file"
        opened = client.get(file_url)
        assert opened.headers["content-type"] == "application/pdf"
        assert opened.headers["content-disposition"].startswith("inline")
        assert opened.headers["x-content-type-options"] == "nosniff"
        text = "".join(
            page.extract_text() for page in PdfReader(BytesIO(opened.content)).pages
        )
        assert "saberes previos" in text
        saved = client.get(file_url, params={"download": "true"})
        assert saved.headers["content-disposition"] == (
            "attachment; filename*=UTF-8''Planeaci%C3%B3n%20de%20prueba.pdf"
        )

        # Para corregirlo, el modelo recibe el contenido aunque no se nombre la materia.
        assert ask("Agrégale una rúbrica", 1, str(uuid4())).status_code == 201
        assert "saberes previos" in json.dumps(fake.calls[-1][1], ensure_ascii=False)

        # Eliminarlo borra también el contenido que vería el modelo.
        client.post(f"{base}/documents/{document['id']}/revoke", headers=headers)
        assert client.get(file_url).status_code == 410
        assert client.get(url).json()["turns"][0]["document"]["revoked"] is True
        assert ask("Más ejercicios de fracciones", 2, str(uuid4())).status_code == 201
        assert "saberes previos" not in json.dumps(
            fake.calls[-1][1], ensure_ascii=False
        )

    with factory() as other:
        other_base, _ = _teacher(other, sender, "teacher-pdf-otro@example.test")
        assert other.get(file_url).status_code == 404
        foreign = f"{other_base}/documents/{document['id']}/file"
        assert other.get(foreign).status_code == 404


def test_failed_pdf_leaves_no_answer_and_no_document(auth_factory, monkeypatch):
    factory, sender = auth_factory
    with factory() as client:
        client.app.state.agent_chat._explicit_provider = FakeAgentChatProvider()
        base, headers = _teacher(client, sender, "teacher-pdf-falla@example.test")
        group = _group(client, base, headers, ["Matemáticas"])["id"]
        monkeypatch.setattr(
            "aulalista_api.agent_chat.render_markdown_pdf",
            lambda *_a, **_k: (_ for _ in ()).throw(RuntimeError("roto")),
        )
        sent = client.post(
            f"{base}/agent-chat/channels/orchestrator:{group}/turns",
            json={
                "text": "Haz una planeación",
                "expected_version": 0,
                "agent_kind": "orchestrator",
                "group_id": group,
            },
            headers={**headers, "Idempotency-Key": str(uuid4())},
        )
        assert (sent.status_code, sent.json()["detail"]) == (
            502,
            "document_render_error",
        )
        assert client.get(f"{base}/documents").json()["items"] == []


def test_writes_that_record_the_actor_work_with_a_real_session(
    auth_factory, monkeypatch
):
    """Con sesión real el actor no es un UUID: guardarlo tal cual contestaba 503."""
    factory, sender = auth_factory
    with factory() as client:
        base, headers = _teacher(client, sender, "teacher-actor@example.test")

        def post(path, body):
            return client.post(f"{base}/{path}", json=body, headers=headers)

        text = base64.b64encode(b"%PDF-1.4 sintetico").decode("ascii")
        uploaded = post("documents", {"filename": "a.pdf", "content_base64": text})
        assert uploaded.status_code == 201, uploaded.text
        made = post(
            "annexes/tools/generate",
            {
                "tool_id": "sopa-de-letras",
                "subject": "Español",
                "grade": "3.º de primaria",
                "topic": "Verbos",
            },
        )
        assert made.status_code == 201, made.text
        adapted = post(
            f"annexes/{made.json()['id']}/adapt", {"adaptation_mode": "lectura_facil"}
        )
        assert adapted.status_code == 201, adapted.text
        switched = post(
            "billing/checkout", {"plan_id": "docente", "preview_switch": True}
        )
        assert switched.status_code == 200, switched.text

        monkeypatch.setenv("AULALISTA_STRIPE_ENABLED", "true")
        monkeypatch.setenv("STRIPE_SECRET_KEY", "sk_test_synthetic")
        monkeypatch.setenv("STRIPE_PRICE_DOCENTE", "price_synthetic")
        monkeypatch.setattr(
            "aulalista_api.billing.urlopen",
            lambda *_args, **_kwargs: BytesIO(
                b'{"id": "cs_test", "url": "https://stripe.example.test/c"}'
            ),
        )
        paid = post("billing/checkout", {"plan_id": "docente", "preview_switch": False})
        assert paid.json().get("mode") == "stripe_checkout", paid.text


def _teacher_chat(client, sender, email, subjects):
    """Canal del grupo listo para conversar; `ask` lleva la versión por su cuenta."""
    base, headers = _teacher(client, sender, email)
    group = _group(client, base, headers, subjects)["id"]
    url = f"{base}/agent-chat/channels/orchestrator:{group}"

    def ask(text, operation=None):
        channel = client.get(url).json()["channel"]
        return client.post(
            f"{url}/turns",
            json={
                "text": text,
                "expected_version": channel["version"],
                "agent_kind": "orchestrator",
                "group_id": group,
            },
            headers={**headers, "Idempotency-Key": operation or str(uuid4())},
        )

    ask.headers = headers
    return base, url, ask


def test_material_survives_failed_and_small_talk_turns(auth_factory, monkeypatch):
    factory, sender = auth_factory
    fake = FakeAgentChatProvider()
    with factory() as client:
        client.app.state.agent_chat._explicit_provider = fake
        _, _, ask = _teacher_chat(
            client, sender, "teacher-pdf-memoria@example.test", ["Matemáticas"]
        )

        def sent():
            return json.dumps(fake.calls[-1][1], ensure_ascii=False)

        made = ask("Haz una planeación de fracciones").json()["turn"]
        assert made["delegated_subject_id"]

        # Un intento fallido en medio no hace olvidar el material.
        with monkeypatch.context() as patch:
            patch.setattr(
                fake,
                "generate",
                lambda **_k: (_ for _ in ()).throw(
                    AgentChatProviderError("chat_timeout", status=504)
                ),
            )
            assert ask("Agrégale una rúbrica").status_code == 504
        assert ask("Agrégale una rúbrica").status_code == 201
        assert sent().count("[Documento entregado]") == 1

        # Tampoco una charla breve.
        assert ask("Gracias").status_code == 201
        assert ask("Agrégale una tarea").status_code == 201
        assert sent().count("[Documento entregado]") == 1

        # La versión corregida se guardó en el canal general; al volver a nombrar el
        # tema llega ella, después de la original y sin repetir ésta.
        fixed = ask("Corrige esa planeación: versión dos").json()["turn"]
        assert fixed["document"]
        assert fake.calls[-1][0].agent_kind == "orchestrator"
        assert ask("Haz más fácil la de fracciones").status_code == 201
        assert fake.calls[-1][0].agent_kind == "subject"
        assert sent().count("[Documento entregado]") == 2
        last = [m for m in fake.calls[-1][1] if "[Documento entregado]" in m["content"]]
        assert "versión dos" in last[-1]["content"]
        # El turno del grupo y su copia en la materia no se repiten.
        asked = [m["content"] for m in fake.calls[-1][1]]
        assert asked.count("Haz una planeación de fracciones") == 1


def test_corrections_without_subject_never_displace_the_requested_one(
    auth_factory, monkeypatch
):
    """Con respuestas neutras la corrección queda sin materia: no hay de quién heredarla."""
    factory, sender = auth_factory
    fake = FakeAgentChatProvider()
    generate = fake.generate
    monkeypatch.setattr(
        fake, "generate", lambda **kw: replace(generate(**kw), text="Listo.")
    )
    with factory() as client:
        client.app.state.agent_chat._explicit_provider = fake
        base, url, ask = _teacher_chat(
            client,
            sender,
            "teacher-pdf-neutras@example.test",
            ["Matemáticas", "Español"],
        )

        def delivered():
            return [
                m["content"]
                for m in fake.calls[-1][1]
                if "[Documento entregado]" in m["content"]
            ]

        for text in (
            "Haz una planeación de Matemáticas: original",
            "Haz una planeación de Español: cuento",
            "Corrige esa planeación: rúbrica",
            "Corrige esa planeación: tarea",
        ):
            turn = ask(text).json()["turn"]
            assert turn["document"], text
        assert turn["delegated_subject_id"] is None

        assert ask("Haz más fácil la de Matemáticas").status_code == 201
        first, second = delivered()
        assert "original" in first and "tarea" in second

        # Reiniciar el contexto del grupo también deja atrás sus materiales.
        channel = client.get(url).json()["channel"]
        reset = client.post(
            f"{url}/context",
            json={
                "notes": "",
                "reset": True,
                "agent_kind": "orchestrator",
                "group_id": channel["group_id"],
            },
            headers={**ask.headers, "Idempotency-Key": str(uuid4())},
        )
        assert reset.status_code in (200, 201), reset.text
        assert ask("Agrégale una rúbrica").status_code == 201
        assert delivered() == []


def test_routed_turn_skips_materials_of_other_subjects(auth_factory):
    factory, sender = auth_factory
    fake = FakeAgentChatProvider()
    with factory() as client:
        client.app.state.agent_chat._explicit_provider = fake
        _, _, ask = _teacher_chat(
            client,
            sender,
            "teacher-pdf-materias@example.test",
            ["Matemáticas", "Español"],
        )
        assert ask("Haz una planeación de Español").status_code == 201
        assert ask("Haz una actividad de Matemáticas").status_code == 201
        assert fake.calls[-1][0].subject_name == "Matemáticas"
        assert "[Documento entregado]" not in json.dumps(fake.calls[-1][1])


@pytest.mark.parametrize(
    ("target", "code"),
    [
        ("aulalista_api.documents.PdfReader", "document_render_error"),
        ("aulalista_api.agent_chat.add_generated_pdf", "chat_save_error"),
    ],
)
def test_no_failure_leaves_the_turn_generating(auth_factory, monkeypatch, target, code):
    factory, sender = auth_factory
    with factory() as client:
        client.app.state.agent_chat._explicit_provider = FakeAgentChatProvider()
        base, url, ask = _teacher_chat(
            client, sender, "teacher-pdf-guardar@example.test", ["Matemáticas"]
        )
        with monkeypatch.context() as patch:
            patch.setattr(
                target, lambda *_a, **_k: (_ for _ in ()).throw(RuntimeError("roto"))
            )
            sent = ask("Haz una planeación")
        assert (sent.status_code, sent.json()["detail"]) == (502, code)
        failed = client.get(url).json()["turns"][-1]
        assert (failed["state"], failed["error_code"]) == ("failed", code)
        assert failed["assistant_text"] is None and failed["document"] is None
        # El modelo ya cobró: el consumo cuenta para el tope.
        assert failed["usage"]["estimated_cost_usd"] == "0.000044"
        assert client.get(f"{base}/documents").json()["items"] == []
        assert ask("Haz una planeación").status_code == 201


def test_same_operation_key_in_two_accounts_makes_two_documents(auth_factory):
    factory, sender = auth_factory
    operation = str(uuid4())
    ids = set()
    for email in ("teacher-pdf-uno@example.test", "teacher-pdf-dos@example.test"):
        with factory() as client:
            client.app.state.agent_chat._explicit_provider = FakeAgentChatProvider()
            base, headers = _teacher(client, sender, email)
            group = _group(client, base, headers, ["Matemáticas"])["id"]
            sent = client.post(
                f"{base}/agent-chat/channels/orchestrator:{group}/turns",
                json={
                    "text": "Haz una planeación",
                    "expected_version": 0,
                    "agent_kind": "orchestrator",
                    "group_id": group,
                },
                headers={**headers, "Idempotency-Key": operation},
            )
            assert sent.status_code == 201, sent.text
            ids.add(sent.json()["turn"]["document"]["id"])
    assert len(ids) == 2


def test_reply_drops_characters_postgres_cannot_store():
    # Tal como llega en JSON: NUL, un sustituto suelto y un emoji completo.
    text, document = _parse_reply(
        r'{"mensaje": "Lista\u0000 \ud83d.", "documento": '
        r'{"titulo": "R\ud83dúbrica", "contenido": "# A \ud83d\ude00\u0000 \udc00b"}}'
    )
    assert text == "Lista ."
    assert document.title == "Rúbrica"
    assert document.markdown == "# A 😀 b"


@pytest.mark.parametrize(
    ("status", "output"),
    [
        ("incomplete", "{}"),
        (
            "completed",
            '{"mensaje": "Lista.", "documento": {"titulo": "A", "contenido": " "}}',
        ),
    ],
)
def test_rejected_reply_still_reports_what_it_cost(status, output):
    body = {
        "status": status,
        "output_text": output,
        "usage": {"input_tokens": 1000, "output_tokens": 8192},
    }
    provider = OpenAIAgentChatProvider(
        api_key="synthetic", transport=lambda *_a: (200, json.dumps(body).encode())
    )
    context = AgentPromptContext(
        agent_kind="orchestrator", school_name="E", grade="4", shift="M"
    )
    with pytest.raises(AgentChatProviderError) as error:
        provider.generate(
            context=context, messages=[{"role": "user", "content": "Hola"}]
        )
    assert error.value.reply.estimated_cost_usd == Decimal("0.004196")


def test_material_over_the_pdf_limit_is_an_error_not_a_cut():
    for reply in (
        {"mensaje": "Lista.", "documento": {"titulo": "A", "contenido": "a" * 33_000}},
        {"mensaje": "# A\n\n" + "a" * 33_000, "documento": None},
    ):
        with pytest.raises(AgentChatProviderError) as error:
            _parse_reply(json.dumps(reply))
        assert error.value.code == "chat_incomplete"


@pytest.mark.parametrize(
    ("markdown", "starts"),
    [
        ("# Mi título\n\ntexto", "# Mi título"),
        ("Aquí tienes:\n\n# Mi título", "Aquí tienes:"),
        ("## Inicio\n\ntexto", "# Rúbrica\n\n## Inicio"),
        ("texto", "# Rúbrica\n\ntexto"),
    ],
)
def test_pdf_always_has_its_title(markdown, starts):
    assert _with_title(ProductDocument("Rúbrica", markdown)).startswith(starts)


@pytest.mark.parametrize(
    ("reply", "title", "message"),
    [
        (
            {
                "mensaje": "Lista.",
                "documento": {"titulo": "Rúbrica", "contenido": "| a |"},
            },
            "Rúbrica",
            "Lista.",
        ),
        # El modelo escribió el material en el mensaje: igual sale como documento.
        (
            {"mensaje": "# Lotería\n\n" + "carta " * 150, "documento": None},
            "Lotería",
            "Preparé «Lotería». Revísalo antes de usarlo con tu grupo.",
        ),
        (
            {
                "mensaje": "Claro, aquí tienes:\n\n# Lotería\n\n" + "carta " * 150,
                "documento": None,
            },
            "Lotería",
            "Preparé «Lotería». Revísalo antes de usarlo con tu grupo.",
        ),
        # Una explicación larga con subtítulos sigue siendo conversación.
        (
            {"mensaje": "Te explico.\n\n## Por qué\n\n" + "a" * 800, "documento": None},
            None,
            "Te explico.\n\n## Por qué\n\n" + "a" * 800,
        ),
        (
            {"mensaje": "Claro, ¿de qué tema?", "documento": None},
            None,
            "Claro, ¿de qué tema?",
        ),
    ],
)
def test_reply_separates_message_from_material(reply, title, message):
    text, document = _parse_reply(json.dumps(reply))
    assert text == message
    assert (document.title if document else None) == title


@pytest.mark.parametrize(
    "raw",
    [
        "no es JSON",
        "[]",
        '{"mensaje": "", "documento": null}',
        '{"mensaje": "Lista.", "documento": {"titulo": "A", "contenido": " "}}',
    ],
)
def test_reply_without_valid_structure_is_an_error(raw):
    with pytest.raises(AgentChatProviderError):
        _parse_reply(raw)
