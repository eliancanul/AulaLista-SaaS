"""Imprimir documentos guardados y pasar las fichas de Anexos a Documentos (#267)."""

from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from io import BytesIO
from uuid import UUID

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfReader, PdfWriter
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from aulalista_api.annexes import Annex
from aulalista_api.app import create_app
from aulalista_api.documents import TeacherDocument
from aulalista_api.mail_sender import FakeMailSender
from aulalista_api.material_routes import require_actor
from aulalista_api.pdf_annex import render_test_page_pdf
from aulalista_api.print_jobs import PrintJob

PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06"
    b"\x00\x00\x00\x1f\x15\xc4\x89\x00\x00\x00\rIDATx\x9cc\xf8\xff\xff?\x00\x05\xfe"
    b"\x02\xfe\xa7\x9a\xa0\xa0\x00\x00\x00\x00IEND\xaeB`\x82"
)
PRINTER = "maestra@print.epsonconnect.com"


@pytest.fixture
def setup(runtime_database, actors):
    mail = FakeMailSender()
    app = create_app(mail_sender=mail, print_poller_seconds=0)
    current = {"id": actors[0][0]}
    app.dependency_overrides[require_actor] = lambda: current["id"]
    with TestClient(app) as client:
        yield client, mail, app, current, actors, runtime_database


def _pdf() -> bytes:
    return render_test_page_pdf(
        printer_email=PRINTER, default_copies=1, default_print_time="06:30"
    )


def _upload(client, scope, name="Lectura.pdf", raw=None) -> str:
    response = client.post(
        f"/scopes/{scope}/documents",
        json={
            "filename": name,
            "content_base64": base64.b64encode(raw or _pdf()).decode(),
        },
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def _print(client, scope, doc_id, **body):
    return client.post(
        f"/scopes/{scope}/documents/{doc_id}/print",
        json={"mode": "now", "copies": 3, "printer_email": PRINTER, **body},
    )


def _count(client, scope) -> list[str]:
    items = client.get(f"/scopes/{scope}/documents").json()["items"]
    return sorted(d["filename"] for d in items if d["status"] == "ready")


def test_prints_every_copy_once(setup):
    client, mail, _app, _current, ((_, scope), _), _engine = setup
    doc_id = _upload(client, scope)
    first = _print(client, scope, doc_id, idempotency_key="una-vez")
    assert first.status_code == 201, first.text
    job = first.json()
    assert (job["status"], job["job_kind"]) == ("sent", "document")
    assert (job["document_id"], job["annex_title"]) == (doc_id, "Lectura")
    assert _print(client, scope, doc_id, idempotency_key="una-vez").json() == job
    assert len(mail.sent) == 1
    assert mail.sent[0].to_email == PRINTER
    single = len(PdfReader(BytesIO(_pdf())).pages)
    assert len(PdfReader(BytesIO(mail.sent[0].pdf_bytes)).pages) == 3 * single


def test_scheduled_print_waits_and_deleting_the_document_cancels_it(setup):
    client, mail, app, _current, ((_, scope), _), _engine = setup
    later = datetime.now(UTC) + timedelta(hours=2)
    kept, deleted = _upload(client, scope, "a.pdf"), _upload(client, scope, "b.pdf")
    for doc_id in (kept, deleted):
        job = _print(
            client, scope, doc_id, mode="scheduled", scheduled_for=later.isoformat()
        )
        assert job.json()["status"] == "pending"
    assert client.post(f"/scopes/{scope}/documents/{deleted}/revoke").status_code == 200
    app.state.print_jobs.dispatch_due_jobs()
    assert mail.sent == []
    app.state.print_jobs.dispatch_due_jobs(as_of=later + timedelta(minutes=1))
    assert [m.subject for m in mail.sent] == ["a (3x)"]
    jobs = client.get(f"/scopes/{scope}/print-jobs").json()["items"]
    assert {j["annex_title"]: j["status"] for j in jobs} == {
        "a": "sent",
        "b": "cancelled",
    }


def test_rejects_other_owner_deleted_and_non_pdf(setup):
    client, mail, _app, current, ((_, scope), (other, other_scope)), engine = setup
    doc_id = _upload(client, scope)
    image = _upload(client, scope, "foto.png", PNG)
    response = _print(client, scope, image)
    assert (response.status_code, response.json()["detail"]) == (
        422,
        "document_not_printable",
    )
    current["id"] = other
    assert _print(client, scope, doc_id).status_code == 404
    assert _print(client, other_scope, doc_id).status_code == 404
    # La base tampoco acepta un envío que cruce ámbitos.
    with Session(engine) as session, pytest.raises(IntegrityError):
        session.execute(
            text(
                "INSERT INTO print_job (id, scope_id, actor_id, document_id, job_kind,"
                " annex_title, printer_email, copies, scheduled_for, status, attempts,"
                " idempotency_key) VALUES (gen_random_uuid(), :scope, :actor, :doc,"
                " 'document', 'x', 'x@y.mx', 1, now(), 'pending', 0, 'cruce')"
            ),
            {"scope": other_scope, "actor": other, "doc": doc_id},
        )
    current["id"] = setup[4][0][0]
    client.post(f"/scopes/{scope}/documents/{doc_id}/revoke")
    assert _print(client, scope, doc_id).status_code == 410
    assert mail.sent == []


def _locked_pdf() -> bytes:
    writer, out = PdfWriter(clone_from=BytesIO(_pdf())), BytesIO()
    writer.encrypt("clave", algorithm="RC4-128")
    writer.write(out)
    return out.getvalue()


@pytest.mark.parametrize("copies", [1, 3])
def test_unreadable_pdf_is_never_reported_as_sent(setup, copies):
    client, mail, _app, _current, ((_, scope), _), _engine = setup
    for raw in (b"%PDF-1.4 esto no es un PDF", _locked_pdf()):
        doc_id = _upload(client, scope, "roto.pdf", raw)
        job = _print(client, scope, doc_id, copies=copies).json()
        assert (job["status"], job["last_error"]) == ("failed", "document_unreadable")
    assert mail.sent == []


def test_too_many_pages_are_refused_before_scheduling_or_copying(setup, monkeypatch):
    client, mail, _app, _current, ((_, scope), _), engine = setup
    doc_id = _upload(client, scope)
    monkeypatch.setattr("aulalista_api.print_jobs.MAX_PRINT_PAGES", 2)
    refused = _print(client, scope, doc_id, copies=3)
    assert (refused.status_code, refused.json()["detail"]) == (422, "too_many_pages")
    assert client.get(f"/scopes/{scope}/print-jobs").json()["items"] == []
    # Si no se supo cuántas páginas tiene, se cuentan al enviar.
    with Session(engine) as session, session.begin():
        session.get(TeacherDocument, UUID(doc_id)).page_count = 0
    job = _print(client, scope, doc_id, copies=3).json()
    assert (job["status"], job["last_error"]) == ("failed", "too_many_pages")
    assert mail.sent == []


def test_printing_waits_for_a_deletion_in_progress(setup):
    client, _mail, _app, _current, ((_, scope), _), engine = setup
    doc_id = _upload(client, scope)
    with ThreadPoolExecutor(1) as pool, Session(engine) as deleting:
        row = deleting.get(TeacherDocument, UUID(doc_id), with_for_update=True)
        row.status = "revoked"
        deleting.flush()
        printing = pool.submit(
            _print,
            client,
            scope,
            doc_id,
            mode="scheduled",
            scheduled_for=(datetime.now(UTC) + timedelta(hours=1)).isoformat(),
        )
        with pytest.raises(TimeoutError):
            printing.result(timeout=0.8)
        deleting.commit()
        assert printing.result(timeout=5).status_code == 410


def test_deleting_a_moved_sheet_cancels_the_print_scheduled_from_annexes(setup):
    client, mail, app, _current, ((_, scope), _), engine = setup
    later = datetime.now(UTC) + timedelta(hours=2)
    kept, deleted = _annex(client, scope, "Una"), _annex(client, scope, "Dos")
    for annex_id in (kept, deleted):
        client.post(f"/scopes/{scope}/annexes/{annex_id}/approve")
        job = client.post(
            f"/scopes/{scope}/annexes/{annex_id}/print",
            json={
                "mode": "scheduled",
                "copies": 2,
                "scheduled_for": later.isoformat(),
                "printer_email": PRINTER,
            },
        )
        assert job.json()["status"] == "pending"
    items = client.get(f"/scopes/{scope}/documents").json()["items"]
    [doc_id] = [d["id"] for d in items if d["filename"] == "Dos.pdf"]
    client.post(f"/scopes/{scope}/documents/{doc_id}/revoke")
    app.state.print_jobs.dispatch_due_jobs(as_of=later + timedelta(minutes=1))
    assert [m.subject for m in mail.sent] == ["Una (2x)"]
    # La ficha sigue en la base: reintentar un envío fallido tampoco debe imprimirla.
    jobs = client.get(f"/scopes/{scope}/print-jobs").json()["items"]
    una = next(j for j in jobs if j["annex_title"] == "Una")
    with Session(engine) as session, session.begin():
        row = session.get(PrintJob, UUID(una["id"]))
        row.status, row.sent_at = "failed", None
    [doc_id] = [d["id"] for d in items if d["filename"] == "Una.pdf"]
    client.post(f"/scopes/{scope}/documents/{doc_id}/revoke")
    retry = client.post(f"/scopes/{scope}/print-jobs/{una['id']}/retry")
    assert retry.status_code == 409
    assert len(mail.sent) == 1


def _annex(client, scope, title="Fracciones", **content) -> str:
    response = client.post(
        f"/scopes/{scope}/annexes",
        json={
            "title": title,
            "subject": "Matemáticas",
            "grade": "3.º",
            "topic": "Medios",
            "instructions": "Resuelve.",
            "content": {
                "subtitle": "Matemáticas",
                "student_header_fields": ["Nombre"],
                "sections": [
                    {
                        "heading": "Ejercicios",
                        "prompt": "Contesta.",
                        "items": [
                            {
                                "kind": "question",
                                "text": "¿Cuánto es un medio más un medio?",
                                "answer_lines": 2,
                            }
                        ],
                    }
                ],
                "footer_note": "",
                **content,
            },
        },
    )
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_old_annexes_become_documents_once_with_answers_apart(setup):
    client, _mail, _app, current, ((owner, scope), (other, other_scope)), _e = setup
    _annex(client, scope, teacher_key=["Es un entero"])
    assert _count(client, scope) == ["Fracciones.pdf", "Respuestas - Fracciones.pdf"]
    items = client.get(f"/scopes/{scope}/documents").json()["items"]
    assert len(items) == 2
    by_name = {d["filename"]: d["id"] for d in items}

    def pdf_text(name):
        raw = client.get(f"/scopes/{scope}/documents/{by_name[name]}/file").content
        return "\n".join(p.extract_text() for p in PdfReader(BytesIO(raw)).pages)

    assert "Es un entero" not in pdf_text("Fracciones.pdf")
    assert "Es un entero" in pdf_text("Respuestas - Fracciones.pdf")
    sheet = client.get(f"/scopes/{scope}/documents/{by_name['Fracciones.pdf']}")
    assert "un medio más un medio" in sheet.json()["extracted_text"]

    # Eliminada por la docente, no reaparece.
    client.post(f"/scopes/{scope}/documents/{by_name['Fracciones.pdf']}/revoke")
    assert _count(client, scope) == ["Respuestas - Fracciones.pdf"]
    current["id"] = other
    assert _count(client, other_scope) == []
    assert client.get(f"/scopes/{scope}/documents").status_code == 404


def test_a_damaged_annex_does_not_hide_the_documents(setup):
    client, _mail, _app, _current, ((_, scope), _), engine = setup
    broken = _annex(client, scope)
    with Session(engine) as session, session.begin():
        session.get(Annex, UUID(broken)).content = {"worksheet": {"roto": True}}
    _annex(client, scope)
    _upload(client, scope, "propio.pdf")
    assert _count(client, scope) == ["Fracciones.pdf", "propio.pdf"]
