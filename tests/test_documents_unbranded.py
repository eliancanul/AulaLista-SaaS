"""Verificación #162: ningún documento generado o correo a la impresora menciona Acenta ni AulaLista."""

from __future__ import annotations

import base64
import re
import zlib

import pytest

from aulalista_api.didactic_generators import (
    DIDACTIC_TOOLS_CATALOG,
    AdaptAnnexRequest,
    DidacticToolGenerateRequest,
    adapt_existing_annex,
    adapt_text_resource,
    generate_didactic_tool,
)
from aulalista_api.mail_sender import build_epson_pdf_message
from aulalista_api.openai_annex import (
    AnnexGenerationSpec,
    DeterministicFakeAnnexGenerator,
)
from aulalista_api.pdf_annex import render_annex_pdf
from aulalista_api.print_jobs import _slugify_filename

BRAND_RE = re.compile(r"acenta|aulalista", re.IGNORECASE)


def _extract_pdf_text_and_metadata(pdf_bytes: bytes) -> str:
    """Extrae texto sin comprimir y flujos FlateDecode / ASCII85+FlateDecode de un PDF."""
    parts: list[str] = [pdf_bytes.decode("latin-1", errors="ignore")]
    for match in re.finditer(rb"stream\r?\n(.*?)endstream", pdf_bytes, re.DOTALL):
        raw_stream = match.group(1).strip()
        decoded: bytes | None = None
        for candidate in (raw_stream,):
            try:
                decoded = zlib.decompress(base64.a85decode(candidate, adobe=True))
                break
            except Exception:
                pass
            try:
                decoded = zlib.decompress(candidate)
                break
            except zlib.error:
                pass
        if decoded is not None:
            parts.append(decoded.decode("latin-1", errors="ignore"))
        else:
            parts.append(raw_stream.decode("latin-1", errors="ignore"))
    return "\n".join(parts)


def _dump_resource(resource) -> str:
    return "\n".join(
        [
            str(resource.title),
            str(resource.instructions),
            resource.content.model_dump_json(),
        ]
    )


@pytest.mark.parametrize("tool", DIDACTIC_TOOLS_CATALOG, ids=lambda t: t["id"])
def test_didactic_tool_outputs_contain_no_brand(tool: dict) -> None:
    tool_id = tool["id"]
    req = DidacticToolGenerateRequest(
        tool_id=tool_id,
        topic="Fracciones equivalentes",
        subject="Matemáticas",
        grade="4° Primaria",
        seed=7,
    )
    resource = generate_didactic_tool(req)
    assert not BRAND_RE.search(_dump_resource(resource)), (
        f"Marca encontrada en herramienta {tool_id}"
    )

    annex_doc = {
        "title": resource.title,
        "subject": req.subject,
        "grade": req.grade,
        "instructions": resource.instructions,
        "content": resource.content.model_dump(),
    }
    pdf = render_annex_pdf(annex_doc, copies=1)
    assert not BRAND_RE.search(_extract_pdf_text_and_metadata(pdf)), (
        f"Marca encontrada en PDF de {tool_id}"
    )


def test_adapted_resources_contain_no_brand() -> None:
    adapted_text = adapt_text_resource(
        title="Lectura comunitaria",
        subject="Lenguajes",
        grade="4° Primaria",
        topic="Tradiciones locales",
        source_text="Las familias comparten recetas y relatos en las fiestas del barrio.",
        adaptation_mode="lectura_facil",
    )
    assert not BRAND_RE.search(_dump_resource(adapted_text))

    original = {
        "id": "anx-1",
        "title": "Guía de experimentos",
        "subject": "Saberes y pensamiento científico",
        "grade": "4° Primaria",
        "topic": "Fuerzas y rampas",
        "instructions": "Observa el desplazamiento y registra tus resultados.",
        "content": {
            "subtitle": "Práctica semanal",
            "sections": [
                {
                    "heading": "Registro",
                    "prompt": "Responde con tus observaciones.",
                    "items": [
                        {"kind": "question", "text": "¿Qué rampa dio mayor velocidad?"}
                    ],
                }
            ],
        },
    }
    adapted = adapt_existing_annex(
        original,
        AdaptAnnexRequest(adaptation_mode="apoyo_visual"),
    )
    assert not BRAND_RE.search(_dump_resource(adapted))


def test_fake_annex_generator_and_pdf_metadata_contain_no_brand() -> None:
    gen = DeterministicFakeAnnexGenerator()
    result = gen.generate(
        AnnexGenerationSpec(
            topic="Ecosistemas de México",
            subject="Saberes y pensamiento científico",
            grade="4° Primaria",
            extra_instructions="Responde con ejemplos locales.",
        )
    )
    assert not BRAND_RE.search(result.payload.model_dump_json())

    pdf = render_annex_pdf(
        {
            "title": result.payload.title,
            "subject": "Saberes y pensamiento científico",
            "grade": "4° Primaria",
            "instructions": result.payload.instructions,
            "content": result.payload.content.model_dump(),
        },
        copies=2,
    )
    inspected = _extract_pdf_text_and_metadata(pdf)
    assert not BRAND_RE.search(inspected)


def test_print_jobs_service_epson_emails_contain_no_brand() -> None:
    """Ejecuta PrintJobsService real para test_page y annex y verifica asunto, archivo y PDF."""
    from datetime import UTC, datetime
    from uuid import uuid4

    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session

    from aulalista_api.print_jobs import PrintJob, PrintJobsService

    class RecordingMailSender:
        def __init__(self) -> None:
            self.sent: list[dict] = []

        def send_pdf(
            self,
            *,
            to_email: str,
            filename: str,
            pdf_bytes: bytes,
            subject: str = "",
        ) -> None:
            mime = build_epson_pdf_message(
                from_email="envios@escuela.example",
                to_email=to_email,
                filename=filename,
                pdf_bytes=pdf_bytes,
                subject=subject,
            )
            self.sent.append(
                {
                    "to_email": to_email,
                    "filename": filename,
                    "pdf_bytes": pdf_bytes,
                    "subject": subject,
                    "mime_subject": mime["Subject"],
                    "mime_raw": mime.as_string(),
                }
            )

    engine = create_engine("sqlite:///:memory:")
    PrintJob.__table__.create(engine)

    scope_id = uuid4()
    actor_id = uuid4()
    test_job_id = uuid4()
    annex_job_id = uuid4()
    now = datetime.now(UTC)

    with Session(engine) as session:
        session.add_all(
            [
                PrintJob(
                    id=test_job_id,
                    scope_id=scope_id,
                    actor_id=actor_id,
                    annex_id=None,
                    job_kind="test_page",
                    annex_revision=None,
                    annex_title="Hoja de prueba",
                    printer_email="impresora.grupo@print.epsonconnect.com",
                    copies=1,
                    scheduled_for=now,
                    status="sending",
                    attempts=1,
                    idempotency_key="unbranded-test-page",
                ),
                PrintJob(
                    id=annex_job_id,
                    scope_id=scope_id,
                    actor_id=actor_id,
                    annex_id=uuid4(),
                    job_kind="annex",
                    annex_revision=1,
                    annex_title="Anexo 10 · Periódico mural",
                    printer_email="impresora.grupo@print.epsonconnect.com",
                    copies=30,
                    scheduled_for=now,
                    status="sending",
                    attempts=1,
                    idempotency_key="unbranded-annex",
                ),
            ]
        )
        session.commit()

    sender = RecordingMailSender()
    service = PrintJobsService(engine=engine, mail_sender=sender)  # type: ignore[arg-type]

    test_result = service._execute_claimed_job(
        {
            "job_id": test_job_id,
            "job_kind": "test_page",
            "annex_title": "Hoja de prueba",
            "printer_email": "impresora.grupo@print.epsonconnect.com",
            "copies": 1,
            "annex": None,
            "settings_snapshot": (30, "07:00"),
        }
    )
    assert test_result["status"] == "sent"

    annex_result = service._execute_claimed_job(
        {
            "job_id": annex_job_id,
            "job_kind": "annex",
            "annex_title": "Anexo 10 · Periódico mural",
            "printer_email": "impresora.grupo@print.epsonconnect.com",
            "copies": 30,
            "annex": {
                "title": "Anexo 10 · Periódico mural",
                "subject": "Español",
                "grade": "4° Primaria",
                "instructions": "Lee el texto y responde las preguntas.",
                "content": {
                    "subtitle": "Actividad del salón",
                    "sections": [
                        {
                            "heading": "Preguntas",
                            "prompt": "Contesta con claridad.",
                            "items": [
                                {
                                    "kind": "question",
                                    "text": "¿Cuál es la idea principal?",
                                }
                            ],
                        }
                    ],
                },
            },
            "settings_snapshot": (30, "07:00"),
        }
    )
    assert annex_result["status"] == "sent"
    assert len(sender.sent) == 2

    test_mail, annex_mail = sender.sent
    assert test_mail["filename"] == "hoja_de_prueba.pdf"
    assert test_mail["subject"] == "Hoja de prueba"
    assert annex_mail["filename"] == _slugify_filename("Anexo 10 · Periódico mural", 30)
    assert annex_mail["subject"] == "Anexo 10 · Periódico mural (30x)"

    for mail in sender.sent:
        assert not BRAND_RE.search(mail["filename"]), (
            f"Marca en filename: {mail['filename']}"
        )
        assert not BRAND_RE.search(mail["subject"]), (
            f"Marca en subject: {mail['subject']}"
        )
        assert not BRAND_RE.search(mail["mime_subject"]), (
            f"Marca en MIME Subject: {mail['mime_subject']}"
        )
        assert not BRAND_RE.search(mail["mime_raw"]), "Marca en MIME crudo"
        assert not BRAND_RE.search(_extract_pdf_text_and_metadata(mail["pdf_bytes"])), (
            "Marca en PDF enviado por PrintJobsService"
        )

    # También cubre el fallback cuando build_epson_pdf_message recibe subject vacío.
    msg_fallback = build_epson_pdf_message(
        from_email="envios@escuela.example",
        to_email="impresora.grupo@print.epsonconnect.com",
        filename=test_mail["filename"],
        pdf_bytes=test_mail["pdf_bytes"],
        subject="",
    )
    assert not BRAND_RE.search(msg_fallback["Subject"])
    assert not BRAND_RE.search(msg_fallback.as_string())


def test_legacy_saved_annex_footer_strips_brand() -> None:
    """Anexos guardados previamente con «AulaLista · Acenta» en footer_note se imprimen sin marca."""
    pdf = render_annex_pdf(
        {
            "title": "Anexo guardado previamente",
            "subject": "Español",
            "grade": "4° Primaria",
            "instructions": "Responde las preguntas.",
            "content": {
                "subtitle": "Lectura breve",
                "footer_note": "AulaLista · Acenta",
                "sections": [
                    {
                        "heading": "Actividad",
                        "prompt": "Lee y responde.",
                        "items": [{"kind": "question", "text": "¿Qué entendiste?"}],
                    }
                ],
            },
        },
        copies=1,
    )
    inspected = _extract_pdf_text_and_metadata(pdf)
    assert not BRAND_RE.search(inspected), (
        f"Marca residual en PDF de anexo guardado: {inspected}"
    )
    assert "Español" in inspected or "Espa" in inspected
