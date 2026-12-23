"""El instrumento se guarda con su turno y los nombres nunca salen hacia la IA (spec 0027)."""

import json
import logging
from datetime import UTC, date, datetime
from io import BytesIO
from uuid import UUID, uuid4

import pytest
from pypdf import PdfReader
from sqlalchemy import select
from sqlalchemy.orm import Session
from test_agent_chat import _group, _teacher_chat
from test_auth_integration import auth_factory as auth_factory
from test_instrument_rules import COTEJO, REPEATED, RUBRIC, reply
from test_worksheet_rules import Model, sheet

from aulalista_api import agent_chat
from aulalista_api.documents import TeacherDocument
from aulalista_api.group_records import Student
from aulalista_api.materials import MaterialError
from aulalista_api.openai_agent_chat import OpenAIAgentChatProvider

PLAN = "# Planeación de conteo\n\nEvalúa con la «Rúbrica de conteo»."
# Nombres inconfundibles: si aparecen fuera del PDF, se fugaron.
ACTIVE = [(1, "Zyanya Quetzalí Ñúñez"), (4, "Xóchitl Brígida Peñaloza")]
GONE = "Wenceslao Bajaward"
VOIDED = "Yolotzin Anuladowa"
OTHER_GROUP = "Ulrico Otrogrupez"
NAMES = [name for _, name in ACTIVE] + [GONE, VOIDED, OTHER_GROUP]


def _enroll(database, base, group, students):
    scope = UUID(base.rsplit("/", 1)[1])
    with Session(database) as session, session.begin():
        for number, name, extra in students:
            session.add(
                Student(
                    id=uuid4(),
                    scope_id=scope,
                    group_id=UUID(group),
                    list_number=number,
                    name=name,
                    joined_on=date(2026, 9, 1),
                    **extra,
                )
            )


def _roster(database, base, group):
    _enroll(
        database,
        base,
        group,
        [
            # Desordenados a propósito: manda el número de lista.
            (4, ACTIVE[1][1], {}),
            (1, ACTIVE[0][1], {}),
            (2, GONE, {"left_on": date(2026, 10, 1)}),
            (3, VOIDED, {"voided_at": datetime.now(UTC)}),
        ],
    )


def _chat(client, sender, database, email, *replies):
    model = Model(*replies)
    provider = OpenAIAgentChatProvider(api_key="x", transport=model)
    client.app.state.agent_chat._explicit_provider = provider
    base, url, ask = _teacher_chat(client, sender, email, ["Matemáticas"])
    group = url.rsplit(":", 1)[1]
    _roster(database, base, group)
    other = _group(client, base, ask.headers, ["Español"])["id"]
    _enroll(database, base, other, [(1, OTHER_GROUP, {})])
    return model, base, url, ask


def _text(client, base, document) -> str:
    raw = client.get(f"{base}/documents/{document['id']}/file").content
    return " ".join(
        " ".join(page.extract_text() for page in PdfReader(BytesIO(raw)).pages).split()
    )


def _assert_listed(text):
    assert text.index(f"1 {ACTIVE[0][1]}") < text.index(f"4 {ACTIVE[1][1]}")
    for name in (GONE, VOIDED, OTHER_GROUP):
        assert name not in text


def _assert_no_names(value):
    for name in NAMES:
        for part in name.split():
            assert part not in value


def test_names_reach_the_pdf_and_nothing_else(auth_factory, migrated_database, caplog):
    caplog.set_level(logging.DEBUG)
    factory, sender = auth_factory
    with factory() as client:
        model, base, url, ask = _chat(
            client,
            sender,
            migrated_database,
            "instrumento@example.test",
            reply(REPEATED, [sheet()], content=PLAN),
            reply(RUBRIC, [sheet()], content=PLAN),
            reply(COTEJO),
        )
        operation = str(uuid4())
        order = "Haz una planeación y ejercicios para contar"
        sent = ask(order, operation)
        assert sent.status_code == 201, sent.text
        turn = sent.json()["turn"]
        assert [d["filename"] for d in turn["documents"]] == [
            "Conteo.pdf",
            "Rúbrica - Rúbrica de conteo.pdf",
            "Hojas - Conteo.pdf",
            "Respuestas - Conteo.pdf",
        ]
        instrument = turn["documents"][1]
        _assert_listed(_text(client, base, instrument))

        # Repetir la operación no lo duplica ni llama otra vez.
        assert ask(order, operation).json() == sent.json()
        assert len(client.get(f"{base}/documents").json()["items"]) == 4
        used = client.get(f"{base}/billing/summary").json()["usage"]["documents"]
        assert used["used"] == 0

        easier = ask("Cámbiala por una lista de cotejo")
        assert easier.status_code == 201, easier.text
        assert [d["filename"] for d in easier.json()["turn"]["documents"]] == [
            "Lista de cotejo - Lista de cotejo de conteo.pdf"
        ]
        # Pedido inicial, reintento y turno siguiente: ningún nombre.
        assert len(model.sent) == 3
        for payload in model.sent:
            _assert_no_names(json.dumps(payload, ensure_ascii=False))
        assert "[Instrumento entregado]" in model.sent[2]["input"][1]["content"]
        assert '"titulo":"Rúbrica de conteo"' in model.sent[2]["input"][1]["content"]

        read = client.get(f"{base}/documents/{instrument['id']}").json()
        assert "- Criterio Cuenta" in read["extracted_text"]
        assert "{" not in read["extracted_text"]
        listed = json.dumps(client.get(f"{base}/documents").json(), ensure_ascii=False)
        assert "niveles" not in listed
        _assert_no_names(listed)
        _assert_no_names(json.dumps(client.get(url).json(), ensure_ascii=False))
        with Session(migrated_database) as session:
            stored = [
                r.extracted_text or "" for r in session.scalars(select(TeacherDocument))
            ]
        _assert_no_names(" ".join(stored))
        _assert_no_names(caplog.text)

    with factory() as other:
        other_base, _, _ = _teacher_chat(
            other, sender, "instrumento-ajeno@example.test", ["Matemáticas"]
        )
        for owner in (base, other_base):
            path = f"{owner}/documents/{instrument['id']}/file"
            assert other.get(path).status_code == 404


@pytest.mark.parametrize("routed", [False, True])
def test_a_subject_channel_and_a_routed_turn_use_the_group_list(
    auth_factory, migrated_database, routed
):
    factory, sender = auth_factory
    with factory() as client:
        model, base, url, ask = _chat(
            client,
            sender,
            migrated_database,
            f"instrumento-materia-{routed}@example.test",
            reply(COTEJO),
        )
        group = url.rsplit(":", 1)[1]
        if routed:
            sent = ask("Hazme una lista de cotejo de matemáticas")
            assert sent.json()["turn"]["delegated_subject_id"]
        else:
            groups = client.get(f"{base}/groups").json()["items"]
            subject = next(g for g in groups if g["id"] == group)["subjects"][0]["id"]
            sent = client.post(
                f"{base}/agent-chat/channels/subject:{group}:{subject}/turns",
                json={
                    "text": "Hazme una lista de cotejo",
                    "expected_version": 0,
                    "agent_kind": "subject",
                    "group_id": group,
                    "subject_id": subject,
                },
                headers={**ask.headers, "Idempotency-Key": str(uuid4())},
            )
        assert sent.status_code == 201, sent.text
        (document,) = sent.json()["turn"]["documents"]
        _assert_listed(_text(client, base, document))
        _assert_no_names(json.dumps(model.sent, ensure_ascii=False))


def test_without_students_the_sheet_has_blank_rows(auth_factory):
    factory, sender = auth_factory
    with factory() as client:
        client.app.state.agent_chat._explicit_provider = OpenAIAgentChatProvider(
            api_key="x", transport=Model(reply(RUBRIC))
        )
        base, _, ask = _teacher_chat(
            client, sender, "instrumento-vacio@example.test", ["Matemáticas"]
        )
        (document,) = ask("Hazme una rúbrica").json()["turn"]["documents"]
        assert "Anota los nombres de tu grupo" in _text(client, base, document)


@pytest.mark.parametrize("answer", [RUBRIC, None], ids=["con", "sin instrumento"])
def test_the_list_needs_the_same_authorization_as_the_turn(
    auth_factory, migrated_database, monkeypatch, answer
):
    """Sin permiso al volver la respuesta: ni lista, ni PDF, y el turno queda fallido."""
    factory, sender = auth_factory
    with factory() as client:
        model, base, url, ask = _chat(
            client,
            sender,
            migrated_database,
            "instrumento-permiso@example.test",
            reply(answer, content=PLAN),
        )
        real, drawn = agent_chat.authorize, []

        def revoked_once_the_model_answered(session, actor, scope_id):
            if model.sent:
                raise MaterialError(404, "not_found")
            return real(session, actor, scope_id)

        monkeypatch.setattr(agent_chat, "authorize", revoked_once_the_model_answered)
        monkeypatch.setattr(
            agent_chat,
            "render_instrument_pdf",
            lambda _instrument, students, **_: drawn.append(students),
        )
        channel = url
        sent = client.post(
            f"{channel}/turns",
            json={
                "text": "Hazme una rúbrica",
                "expected_version": 0,
                "agent_kind": "orchestrator",
                "group_id": channel.rsplit(":", 1)[1],
            },
            headers={**ask.headers, "Idempotency-Key": str(uuid4())},
        )
        assert sent.status_code == 404
        assert drawn == []
        monkeypatch.setattr(agent_chat, "authorize", real)
        (failed,) = client.get(url).json()["turns"]
        assert (failed["state"], failed["error_code"]) == ("failed", "not_found")
        assert client.get(f"{base}/documents").json()["items"] == []


def test_a_failed_save_leaves_no_instrument(
    auth_factory, migrated_database, monkeypatch
):
    factory, sender = auth_factory
    with factory() as client:
        _, base, url, ask = _chat(
            client,
            sender,
            migrated_database,
            "instrumento-atomico@example.test",
            reply(RUBRIC, content=PLAN),
        )
        real = agent_chat.add_generated_pdf

        def breaks_on_the_instrument(session, **kwargs):
            if kwargs["markdown"].startswith("[instrumento-v1]"):
                raise RuntimeError("roto")
            return real(session, **kwargs)

        monkeypatch.setattr(agent_chat, "add_generated_pdf", breaks_on_the_instrument)
        sent = ask("Haz una planeación para contar")
        assert (sent.status_code, sent.json()["detail"]) == (502, "chat_save_error")
        assert client.get(f"{base}/documents").json()["items"] == []
