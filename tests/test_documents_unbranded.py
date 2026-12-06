"""Verificación #162: ningún documento generado o correo a la impresora menciona Acenta ni AulaLista."""

from __future__ import annotations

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
from aulalista_api.pdf_annex import render_annex_pdf, render_test_page_pdf
from aulalista_api.print_jobs import _slugify_filename

BRAND_RE = re.compile(r"acenta|aulalista", re.IGNORECASE)


def _extract_pdf_text_and_metadata(pdf_bytes: bytes) -> str:
    """Extrae texto sin comprimir y flujos FlateDecode de un PDF para inspección de marca."""
    parts: list[str] = [pdf_bytes.decode("latin-1", errors="ignore")]
    for match in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", pdf_bytes, re.DOTALL):
        raw_stream = match.group(1)
        try:
            parts.append(zlib.decompress(raw_stream).decode("latin-1", errors="ignore"))
        except zlib.error:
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


def test_printer_test_page_and_email_contain_no_brand() -> None:
    pdf = render_test_page_pdf(
        printer_email="impresora.grupo@print.epsonconnect.com",
        default_copies=30,
        default_print_time="07:00",
    )
    inspected = _extract_pdf_text_and_metadata(pdf)
    assert not BRAND_RE.search(inspected)

    filename = _slugify_filename("Anexo 10 · Periódico mural", 30)
    assert not BRAND_RE.search(filename)

    msg_default = build_epson_pdf_message(
        from_email="envios@escuela.example",
        to_email="impresora.grupo@print.epsonconnect.com",
        filename="hoja_de_prueba.pdf",
        pdf_bytes=pdf,
        subject="",
    )
    assert not BRAND_RE.search(msg_default["Subject"])
    assert not BRAND_RE.search(msg_default.as_string())

    msg_annex = build_epson_pdf_message(
        from_email="envios@escuela.example",
        to_email="impresora.grupo@print.epsonconnect.com",
        filename=filename,
        pdf_bytes=pdf,
        subject="Anexo 10 · Periódico mural (30x)",
    )
    assert not BRAND_RE.search(msg_annex["Subject"])
    assert not BRAND_RE.search(msg_annex.as_string())
