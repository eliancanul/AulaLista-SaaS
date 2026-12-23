"""Decidir la acción del grupo con IA (spec 0023), siempre con un modelo de prueba."""

from __future__ import annotations

import json
from datetime import date
from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy import func, select
from sqlalchemy.orm import Session
from test_auth_integration import ORIGIN, login
from test_auth_integration import auth_factory as auth_factory
from test_school_spaces import make_group

from aulalista_api.agent_chat import AgentChatService, AgentTurnRequest
from aulalista_api.billing import BillingService, UsageLedgerEvent, scope_ai_spend
from aulalista_api.group_decision import (
    DECISION_TOOLS,
    DecisionRequest,
    GroupDecisionService,
    parse_decision,
)
from aulalista_api.materials import MaterialError
from aulalista_api.openai_agent_chat import (
    DECISION_TIMEOUT,
    AgentChatProviderError,
    AgentChatReply,
    FakeAgentChatProvider,
    OpenAIAgentChatProvider,
)

TODAY = date(2026, 12, 16)
ABSENCE = {
    "estado": "falta",
    "todos": False,
    "alumnos": ["A1", "#5"],
    "no_encontrados": [],
    "fecha": "2026-12-16",
}


def ask(text="Hoy no llegó [A1] ni el 5"):
    return DecisionRequest(text=text, today=TODAY)


def ledger_count(engine, scope):
    with Session(engine) as session:
        return session.scalar(
            select(func.count())
            .select_from(UsageLedgerEvent)
            .where(
                UsageLedgerEvent.scope_id == scope,
                UsageLedgerEvent.event_type == "ai_decision",
            )
        )


@pytest.mark.parametrize(
    ("name", "arguments"),
    [
        ("asistencia", {**ABSENCE, "alumnos": ["Regina"]}),
        ("asistencia", {**ABSENCE, "estado": "enfermo"}),
        ("asistencia", {**ABSENCE, "fecha": "ayer"}),
        ("asistencia", {**ABSENCE, "fecha": 0}),
        ("asistencia", {**ABSENCE, "borrar": True}),
        ("asistencia", {"estado": "falta"}),
        ("asistencia", ["A1"]),
        ("impresora", {"copias": 400, "hora": None}),
        ("impresora", {"copias": None, "hora": "25:00"}),
        (
            "anexo",
            {
                "numero": 0,
                "alumnos_son": "entregaron",
                "alumnos": [],
                "no_encontrados": [],
            },
        ),
        ("borrar_grupo", {}),
        ("otra_cosa", {}),
    ],
)
def test_anything_outside_the_contract_is_no_action(name, arguments):
    assert parse_decision(name, arguments) is None


def test_a_valid_action_keeps_only_marks_and_list_numbers():
    assert parse_decision("asistencia", ABSENCE) == {"kind": "asistencia", **ABSENCE}


def test_tools_use_the_strict_schema_the_model_enforces():
    names = [tool["name"] for tool in DECISION_TOOLS]
    assert len(names) == len(set(names)) == 9
    for tool in DECISION_TOOLS:
        parameters = tool["parameters"]
        assert tool["strict"] is True
        assert parameters["additionalProperties"] is False
        assert parameters["required"] == list(parameters["properties"])
        assert "kind" not in parameters["properties"]
        assert tool["description"]


def openai_body(arguments, *, status="completed"):
    return {
        "status": status,
        "usage": {"input_tokens": 700, "output_tokens": 40, "total_tokens": 740},
        "output": [
            {"type": "reasoning"},
            {
                "type": "function_call",
                "name": "asistencia",
                "arguments": arguments,
            },
        ],
    }


def test_openai_payload_forces_one_function_and_stores_nothing():
    sent = []

    def transport(url, payload):
        sent.append(payload)
        return 200, json.dumps(openai_body(json.dumps(ABSENCE))).encode()

    provider = OpenAIAgentChatProvider(api_key="test-only", transport=transport)
    name, arguments, reply = provider.decide(
        text="Faltó [A1]", instructions="reglas", tools=DECISION_TOOLS
    )
    assert (name, arguments) == ("asistencia", ABSENCE)
    assert reply.estimated_cost_usd > 0
    assert sent[0]["tool_choice"] == "required"
    assert sent[0]["parallel_tool_calls"] is False
    assert sent[0]["store"] is False
    assert sent[0]["input"] == [{"role": "user", "content": "Faltó [A1]"}]
    assert sum(DECISION_TIMEOUT) < 12


@pytest.mark.parametrize(
    "body", [openai_body("{no es json"), openai_body("{}", status="incomplete")]
)
def test_an_unusable_reply_still_reports_what_it_cost(body):
    provider = OpenAIAgentChatProvider(
        api_key="test-only",
        transport=lambda url, payload: (200, json.dumps(body).encode()),
    )
    with pytest.raises(AgentChatProviderError) as failure:
        provider.decide(text="Faltó [A1]", instructions="", tools=DECISION_TOOLS)
    assert failure.value.reply.estimated_cost_usd > 0


def test_repeating_the_same_send_charges_and_asks_once(runtime_database, actors):
    actor, scope = actors[0]
    fake = FakeAgentChatProvider()
    fake.decisions[ask().text] = ("asistencia", ABSENCE)
    service = GroupDecisionService(runtime_database, provider=fake)
    group = make_group(runtime_database, actor, scope)["id"]
    operation = uuid4()

    first = service.decide(actor, scope, group, operation, ask())
    with pytest.raises(MaterialError) as repeated:
        service.decide(actor, scope, group, operation, ask())

    assert first == {"decision": {"kind": "asistencia", **ABSENCE}}
    assert repeated.value.status == 409
    assert fake.decision_calls == [ask().text]
    assert ledger_count(runtime_database, scope) == 1


def test_the_ledger_never_keeps_names_the_teacher_typed(runtime_database, actors):
    actor, scope = actors[0]
    fake = FakeAgentChatProvider()
    fake.decisions[ask().text] = (
        "asistencia",
        {**ABSENCE, "no_encontrados": ["Kevin Nuevo"]},
    )
    service = GroupDecisionService(runtime_database, provider=fake)
    group = make_group(runtime_database, actor, scope)["id"]
    answer = service.decide(actor, scope, group, uuid4(), ask())
    assert answer["decision"]["no_encontrados"] == ["Kevin Nuevo"]
    with Session(runtime_database) as session:
        kept = session.scalars(
            select(UsageLedgerEvent.metadata_json).where(
                UsageLedgerEvent.scope_id == scope
            )
        ).all()
    assert kept == [{"kind": "asistencia"}]


def test_an_invalid_action_is_answered_as_conversation(runtime_database, actors):
    actor, scope = actors[0]
    fake = FakeAgentChatProvider()
    fake.decisions[ask().text] = ("asistencia", {**ABSENCE, "alumnos": ["Regina"]})
    group = make_group(runtime_database, actor, scope)["id"]
    service = GroupDecisionService(runtime_database, provider=fake)
    assert service.decide(actor, scope, group, uuid4(), ask()) == {"decision": None}


def test_someone_elses_group_is_never_asked_about(runtime_database, actors):
    actor_a, scope_a = actors[0]
    actor_b, scope_b = actors[1]
    fake = FakeAgentChatProvider()
    fake.decisions[ask().text] = ("asistencia", ABSENCE)
    service = GroupDecisionService(runtime_database, provider=fake)
    foreign = make_group(runtime_database, actor_a, scope_a)["id"]
    for scope, group in ((scope_b, foreign), (scope_a, foreign), (scope_b, uuid4())):
        with pytest.raises(MaterialError) as denied:
            service.decide(actor_b, scope, group, uuid4(), ask())
        assert denied.value.status == 404
    assert fake.decision_calls == []


def test_decisions_share_the_scope_budget_with_the_chat(runtime_database, actors):
    actor, scope = actors[0]
    fake = FakeAgentChatProvider(scope_budget_usd=Decimal("0.000080"))
    fake.decisions[ask().text] = ("asistencia", ABSENCE)
    decisions = GroupDecisionService(runtime_database, provider=fake)
    group = make_group(runtime_database, actor, scope)["id"]
    decisions.decide(actor, scope, group, uuid4(), ask())

    with pytest.raises(MaterialError) as refused:
        decisions.decide(actor, scope, group, uuid4(), ask())
    assert (refused.value.status, refused.value.detail) == (
        429,
        "chat_budget_exhausted",
    )
    with pytest.raises(MaterialError) as refused:
        AgentChatService(runtime_database, provider=fake).send_turn(
            actor,
            scope,
            f"orchestrator:{group}",
            uuid4(),
            AgentTurnRequest(
                text="Hola",
                expected_version=0,
                agent_kind="orchestrator",
                group_id=group,
            ),
        )
    assert refused.value.detail == "chat_budget_exhausted"


def test_a_charged_failure_counts_and_can_be_retried(runtime_database, actors):
    actor, scope = actors[0]
    fake = FakeAgentChatProvider()
    answer = fake.decide

    def charged(**_kwargs):
        error = AgentChatProviderError("chat_invalid_response", status=502)
        error.reply = AgentChatReply(
            text="",
            model="fake",
            input_tokens=1,
            output_tokens=1,
            estimated_cost_usd=Decimal("0.0002"),
        )
        raise error

    fake.decide = charged
    service = GroupDecisionService(runtime_database, provider=fake)
    group = make_group(runtime_database, actor, scope)["id"]
    operation = uuid4()
    with pytest.raises(MaterialError) as failure:
        service.decide(actor, scope, group, operation, ask())
    assert failure.value.status == 502
    with Session(runtime_database) as session:
        assert scope_ai_spend(session, scope) == Decimal("0.0002")

    fake.decide = answer
    fake.decisions[ask().text] = ("asistencia", ABSENCE)
    assert service.decide(actor, scope, group, operation, ask())["decision"]


def test_decisions_count_as_ai_spend_without_flooding_the_ledger(
    runtime_database, actors
):
    actor, scope = actors[0]
    fake = FakeAgentChatProvider()
    fake.decisions[ask().text] = ("asistencia", ABSENCE)
    service = GroupDecisionService(runtime_database, provider=fake)
    group = make_group(runtime_database, actor, scope)["id"]
    for _ in range(2):
        service.decide(actor, scope, group, uuid4(), ask())
    summary = BillingService(runtime_database).get_summary(actor, scope)
    assert '"ai_decision"' not in json.dumps(summary, default=str)
    with Session(runtime_database) as session:
        assert scope_ai_spend(session, scope) == Decimal("0.00016")


def test_route_needs_session_csrf_key_and_a_closed_body(auth_factory):
    factory, sender = auth_factory
    with factory() as client:
        fake = FakeAgentChatProvider()
        fake.decisions["Faltó [A1]"] = ("asistencia", ABSENCE)
        client.app.state.group_decision._explicit_provider = fake
        signed = login(client, sender, "teacher-decision@example.test")
        headers = {"X-CSRF-Token": signed["csrf_token"], "Origin": ORIGIN}

        def key():
            return {**headers, "Idempotency-Key": str(uuid4())}

        base = f"/scopes/{signed['scope_id']}"
        school = client.post(
            f"{base}/schools", json={"name": "Escuela Sintética"}, headers=key()
        ).json()
        group = client.post(
            f"{base}/groups",
            json={"school_id": school["id"], "grade": "4.º A", "subjects": ["Mate"]},
            headers=key(),
        ).json()
        url = f"{base}/groups/{group['id']}/decision"
        body = {"text": "Faltó [A1]", "today": "2026-12-16"}

        done = client.post(url, json=body, headers=key())
        assert done.status_code == 200
        assert done.json()["decision"]["kind"] == "asistencia"
        assert client.post(url, json=body, headers=headers).status_code == 422
        no_csrf = {"Origin": ORIGIN, "Idempotency-Key": str(uuid4())}
        assert client.post(url, json=body, headers=no_csrf).status_code == 403
        for wrong in ({**body, "roster": ["Ana"]}, {**body, "text": " "}, {}):
            assert client.post(url, json=wrong, headers=key()).status_code == 422
        # Texto que el modelo de prueba no conoce: la web usa sus reglas de respaldo.
        unknown = client.post(url, json={**body, "text": "Hola"}, headers=key())
        assert unknown.status_code == 503
        client.cookies.clear()
        assert client.post(url, json=body, headers=key()).status_code == 401
