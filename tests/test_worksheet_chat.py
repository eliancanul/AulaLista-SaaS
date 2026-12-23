"""Las hojas que llena Luna se guardan con su turno, en PostgreSQL (spec 0026)."""

import json
from io import BytesIO
from uuid import uuid4

from pypdf import PdfReader
from sqlalchemy import select
from sqlalchemy.orm import Session
from test_agent_chat import _teacher_chat
from test_auth_integration import auth_factory as auth_factory
from test_worksheet_rules import BAD, Model, reply, sheet

from aulalista_api.documents import TeacherDocument
from aulalista_api.openai_agent_chat import OpenAIAgentChatProvider

PLAN = "# Planeación de conteo\n\nUsa la hoja «Cuenta hasta 10»."


def _chat(client, sender, email, *replies):
    model = Model(*replies)
    provider = OpenAIAgentChatProvider(api_key="x", transport=model)
    client.app.state.agent_chat._explicit_provider = provider
    base, url, ask = _teacher_chat(client, sender, email, ["Matemáticas"])
    return model, base, url, ask


def _pages(client, base, document) -> list[str]:
    raw = client.get(f"{base}/documents/{document['id']}/file").content
    return [page.extract_text() for page in PdfReader(BytesIO(raw)).pages]


def test_material_sheets_and_answers_are_saved_with_their_turn(auth_factory):
    factory, sender = auth_factory
    with factory() as client:
        model, base, url, ask = _chat(
            client,
            sender,
            "hojas-turno@example.test",
            reply([sheet(), sheet("Más peras")], content=PLAN, title="Conteo"),
            reply([sheet("Más fácil")], title="Conteo fácil"),
        )
        operation = str(uuid4())
        sent = ask("Haz una planeación y una hoja para contar", operation)
        assert sent.status_code == 201, sent.text
        turn = sent.json()["turn"]
        names = [d["filename"] for d in turn["documents"]]
        assert names == [
            "Conteo.pdf",
            "Hojas - Conteo.pdf",
            "Respuestas - Conteo.pdf",
        ]
        assert turn["document"] == turn["documents"][0]
        _, sheets, answers = turn["documents"]
        assert (sheets["page_count"], answers["page_count"]) == (2, 2)
        assert all("Hoja de respuestas" not in p for p in _pages(client, base, sheets))
        assert all("Hoja de respuestas" in p for p in _pages(client, base, answers))

        # Repetir la operación y recargar dan los mismos tres, sin otra llamada.
        assert ask("Haz una planeación y una hoja para contar", operation).json() == (
            sent.json()
        )
        assert client.get(url).json()["turns"][0]["documents"] == turn["documents"]
        assert len(client.get(f"{base}/documents").json()["items"]) == 3
        used = client.get(f"{base}/billing/summary").json()["usage"]["documents"]
        assert used["used"] == 0

        # La docente nunca ve los datos; la IA sí, y las respuestas no van.
        read = client.get(f"{base}/documents/{sheets['id']}").json()
        assert "Cuenta hasta 10: 1 ejercicio." in read["extracted_text"]
        assert "manzana" not in json.dumps(client.get(f"{base}/documents").json())
        assert "manzana" not in read["extracted_text"]
        with Session(client.app.state.agent_chat.engine) as session:
            stored = {
                str(row.id): row.extracted_text
                for row in session.scalars(select(TeacherDocument))
            }
        assert stored[answers["id"]] is None

        easier = ask("Hazla más fácil")
        assert easier.status_code == 201, easier.text
        history = model.sent[-1]["input"]
        assert "[Hojas entregadas]" in history[1]["content"]
        assert '"dibujo":"manzana"' in history[1]["content"]
        assert "Hoja de respuestas" not in json.dumps(history)
        assert [d["filename"] for d in easier.json()["turn"]["documents"]] == [
            "Hojas - Conteo fácil.pdf",
            "Respuestas - Conteo fácil.pdf",
        ]

    with factory() as other:
        other_base, _, _ = _teacher_chat(
            other, sender, "hojas-ajena@example.test", ["Matemáticas"]
        )
        for document in turn["documents"]:
            for owner in (base, other_base):
                path = f"{owner}/documents/{document['id']}/file"
                assert other.get(path).status_code == 404


def test_a_retried_sheet_is_charged_twice_and_saved_once(auth_factory):
    factory, sender = auth_factory
    with factory() as client:
        _, base, _, ask = _chat(
            client,
            sender,
            "hojas-reintento@example.test",
            reply([BAD]),
            reply([sheet()]),
        )
        turn = ask("Hazme una hoja para contar").json()["turn"]
        assert turn["usage"] == {
            "input_tokens": 2000,
            "output_tokens": 1000,
            "estimated_cost_usd": "0.000700",
        }
        assert len(client.get(f"{base}/documents").json()["items"]) == 2


def test_a_failed_save_leaves_no_turn_answer_and_no_pdf(auth_factory, monkeypatch):
    factory, sender = auth_factory
    with factory() as client:
        _, base, url, ask = _chat(
            client,
            sender,
            "hojas-atomico@example.test",
            reply([sheet()], content=PLAN),
        )
        from aulalista_api import agent_chat

        real = agent_chat.add_generated_pdf

        def breaks_on_answers(session, **kwargs):
            if kwargs["markdown"] is None:
                raise RuntimeError("roto")
            return real(session, **kwargs)

        monkeypatch.setattr(agent_chat, "add_generated_pdf", breaks_on_answers)
        sent = ask("Hazme una hoja para contar")
        assert (sent.status_code, sent.json()["detail"]) == (502, "chat_save_error")
        failed = client.get(url).json()["turns"][-1]
        assert (failed["state"], failed["documents"]) == ("failed", [])
        assert client.get(f"{base}/documents").json()["items"] == []
