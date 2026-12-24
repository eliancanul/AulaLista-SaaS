"""El juego se guarda con su turno; los estudiantes sólo cuentan para los tableros (spec 0029)."""

import json
from io import BytesIO
from uuid import uuid4

import pytest
from pypdf import PdfReader
from sqlalchemy import select
from sqlalchemy.orm import Session
from test_agent_chat import _teacher_chat
from test_auth_integration import auth_factory as auth_factory
from test_game_rules import LOTERIA, MEMORAMA, SOPA, reply
from test_instrument_chat import _assert_no_names, _chat, _enroll
from test_worksheet_rules import Model, sheet

from aulalista_api import agent_chat
from aulalista_api.documents import TeacherDocument
from aulalista_api.materials import MaterialError
from aulalista_api.openai_agent_chat import OpenAIAgentChatProvider

PLAN = "# Planeación del agua\n\nJuega la «Lotería de multiplicar»."


def _text(client, base, document) -> str:
    raw = client.get(f"{base}/documents/{document['id']}/file").content
    return " ".join(
        " ".join(page.extract_text() for page in PdfReader(BytesIO(raw)).pages).split()
    )


def test_the_boards_follow_the_count_and_no_name_leaves(
    auth_factory, migrated_database
):
    factory, sender = auth_factory
    with factory() as client:
        model, base, url, ask = _chat(
            client,
            sender,
            migrated_database,
            "juego@example.test",
            reply(LOTERIA, [sheet()], content=PLAN),
            reply(MEMORAMA),
        )
        # Con las dos vigentes de `_chat` son 28: 14 tableros, redondeados a 16.
        _enroll(
            migrated_database,
            base,
            url.rsplit(":", 1)[1],
            [(n, f"Alumno{n}", {}) for n in range(10, 36)],
        )
        operation = str(uuid4())
        order = "Haz una planeación, ejercicios y una lotería"
        sent = ask(order, operation)
        assert sent.status_code == 201, sent.text
        turn = sent.json()["turn"]
        assert [d["filename"] for d in turn["documents"]] == [
            "Juego.pdf",
            "Lotería - Lotería de multiplicar.pdf",
            "Hojas - Juego.pdf",
            "Respuestas - Juego.pdf",
        ]
        game = turn["documents"][1]
        printed = _text(client, base, game)
        assert "Tablero 16" in printed and "Tablero 17" not in printed
        _assert_no_names(printed)

        assert ask(order, operation).json() == sent.json()
        assert len(client.get(f"{base}/documents").json()["items"]) == 4
        used = client.get(f"{base}/billing/summary").json()["usage"]["documents"]
        assert used["used"] == 0

        again = ask("Ahora mejor un memorama")
        assert again.status_code == 201, again.text
        assert [d["filename"] for d in again.json()["turn"]["documents"]] == [
            "Memorama - Memorama qué dice.pdf"
        ]
        for payload in model.sent:
            sent_text = json.dumps(payload, ensure_ascii=False)
            _assert_no_names(sent_text)
        history = model.sent[1]["input"][1]["content"]
        assert "[Juego entregado]" in history and '"tipo":"loteria"' in history

        read = client.get(f"{base}/documents/{game['id']}").json()
        assert "- 6 × 4 · 24" in read["extracted_text"]
        assert "{" not in read["extracted_text"]
        with Session(migrated_database) as session:
            stored = [
                r.extracted_text or "" for r in session.scalars(select(TeacherDocument))
            ]
        _assert_no_names(" ".join(stored))


@pytest.mark.parametrize("routed", [False, True])
def test_a_subject_channel_and_a_routed_turn_deliver_the_game(
    auth_factory, migrated_database, routed
):
    factory, sender = auth_factory
    with factory() as client:
        _, base, url, ask = _chat(
            client,
            sender,
            migrated_database,
            f"juego-materia-{routed}@example.test",
            reply(SOPA),
        )
        group = url.rsplit(":", 1)[1]
        if routed:
            sent = ask("Hazme una sopa de letras de matemáticas")
            assert sent.json()["turn"]["delegated_subject_id"]
        else:
            groups = client.get(f"{base}/groups").json()["items"]
            subject = next(g for g in groups if g["id"] == group)["subjects"][0]["id"]
            sent = client.post(
                f"{base}/agent-chat/channels/subject:{group}:{subject}/turns",
                json={
                    "text": "Hazme una sopa de letras",
                    "expected_version": 0,
                    "agent_kind": "subject",
                    "group_id": group,
                    "subject_id": subject,
                },
                headers={**ask.headers, "Idempotency-Key": str(uuid4())},
            )
        assert sent.status_code == 201, sent.text
        (document,) = sent.json()["turn"]["documents"]
        assert document["filename"].startswith("Sopa de letras - ")
        assert "Respuestas · para la docente" in _text(client, base, document)


def test_without_a_list_there_are_twelve_boards(auth_factory):
    factory, sender = auth_factory
    with factory() as client:
        client.app.state.agent_chat._explicit_provider = OpenAIAgentChatProvider(
            api_key="x", transport=Model(reply(LOTERIA))
        )
        base, _, ask = _teacher_chat(
            client, sender, "juego-vacio@example.test", ["Matemáticas"]
        )
        (document,) = ask("Hazme una lotería").json()["turn"]["documents"]
        printed = _text(client, base, document)
        assert "Tablero 12" in printed and "Tablero 13" not in printed


def test_the_saved_soup_is_the_one_of_its_grade(auth_factory, monkeypatch):
    factory, sender = auth_factory
    with factory() as client:
        client.app.state.agent_chat._explicit_provider = OpenAIAgentChatProvider(
            api_key="x", transport=Model(reply(SOPA), reply(SOPA))
        )
        base, _, ask = _teacher_chat(
            client, sender, "juego-grado@example.test", ["Matemáticas"]
        )
        (late,) = ask("Hazme una sopa de letras").json()["turn"]["documents"]
        monkeypatch.setattr(agent_chat, "early_grade", lambda grade, school: True)
        (early,) = ask("Hazme otra sopa de letras").json()["turn"]["documents"]
        assert "diagonal" in _text(client, base, late)
        assert "diagonal" not in _text(client, base, early)


def test_counting_the_list_needs_the_same_authorization(
    auth_factory, migrated_database, monkeypatch
):
    factory, sender = auth_factory
    with factory() as client:
        model, base, url, ask = _chat(
            client,
            sender,
            migrated_database,
            "juego-permiso@example.test",
            reply(LOTERIA),
        )
        real = agent_chat.authorize

        def revoked_once_the_model_answered(session, actor, scope_id):
            if model.sent:
                raise MaterialError(404, "not_found")
            return real(session, actor, scope_id)

        monkeypatch.setattr(agent_chat, "authorize", revoked_once_the_model_answered)
        sent = ask("Hazme una lotería")
        assert sent.status_code == 404
        monkeypatch.setattr(agent_chat, "authorize", real)
        (failed,) = client.get(url).json()["turns"]
        assert (failed["state"], failed["error_code"]) == ("failed", "not_found")
        assert client.get(f"{base}/documents").json()["items"] == []


def test_a_failed_save_leaves_no_game(auth_factory, migrated_database, monkeypatch):
    factory, sender = auth_factory
    with factory() as client:
        _, base, _, ask = _chat(
            client,
            sender,
            migrated_database,
            "juego-atomico@example.test",
            reply(MEMORAMA, content=PLAN),
        )
        real = agent_chat.add_generated_pdf

        def breaks_on_the_game(session, **kwargs):
            if kwargs["markdown"].startswith("[juego-v1]"):
                raise RuntimeError("roto")
            return real(session, **kwargs)

        monkeypatch.setattr(agent_chat, "add_generated_pdf", breaks_on_the_game)
        sent = ask("Haz una planeación y un memorama")
        assert (sent.status_code, sent.json()["detail"]) == (502, "chat_save_error")
        assert client.get(f"{base}/documents").json()["items"] == []
