"""Pasa las fichas de la antigua pantalla «Anexos» a Documentos (#267).

La pantalla se retiró; sin esto, una docente con fichas anteriores dejaría de verlas.
Corre al abrir Documentos: los identificadores se derivan de la ficha, así que repetirlo
no duplica, y una hoja que la docente eliminó no reaparece. La ficha original se conserva.
"""

from __future__ import annotations

import logging
from io import BytesIO
from uuid import UUID, uuid5

from pypdf import PdfReader, PdfWriter
from sqlalchemy import select
from sqlalchemy.engine import Engine
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from aulalista_api.annexes import Annex, annex_document
from aulalista_api.documents import (
    TeacherDocument,
    add_generated_pdf,
    archived_sheet_id,
    check_generated_pdf,
)
from aulalista_api.materials import authorize
from aulalista_api.pdf_annex import render_annex_pdf, render_answer_sheet_pdf

logger = logging.getLogger(__name__)


def _annex_text(doc: dict) -> str:
    """Lo escrito en la ficha, para copiarlo o pedirle a Luna otro material con él."""
    content = doc["content"] or {}
    lines = [f"# {doc['title']}", doc["instructions"]]
    for section in content.get("sections") or []:
        lines.append(f"## {section.get('heading', '')}")
        lines.append(section.get("prompt", ""))
        lines += [f"- {text}" for text in section.get("bullets") or []]
        table = section.get("table") or {}
        lines += [
            " | ".join(map(str, row))
            for row in [table.get("headers") or [], *(table.get("rows") or [])]
        ]
        lines += [f"- {item.get('text', '')}" for item in section.get("items") or []]
    return "\n\n".join(line for line in lines if line.strip())


def _annex_files(doc: dict) -> list[tuple[str, str, bytes]]:
    """La hoja del alumno y, aparte, las respuestas: juntas se imprimirían para todos."""
    content = doc["content"] or {}
    if content.get("worksheet") is not None:
        return [
            ("hoja", doc["title"], render_annex_pdf(doc)),
            (
                "respuestas",
                f"Respuestas - {doc['title']}",
                render_answer_sheet_pdf(doc),
            ),
        ]
    student = render_annex_pdf({**doc, "content": {**content, "teacher_key": []}})
    files = [("hoja", doc["title"], student)]
    pages = PdfReader(BytesIO(render_annex_pdf(doc))).pages
    answers = pages[len(PdfReader(BytesIO(student)).pages) :]
    if answers:
        writer, out = PdfWriter(), BytesIO()
        for page in answers:
            writer.add_page(page)
        writer.write(out)
        files.append(("respuestas", f"Respuestas - {doc['title']}", out.getvalue()))
    return files


def archive_annexes(engine: Engine, actor, scope_id: UUID) -> None:
    with Session(engine) as session:
        actor_id = authorize(session, actor, scope_id)
        ids = session.scalars(select(Annex.id).where(Annex.scope_id == scope_id)).all()
        if not ids:
            return
        saved = set(
            session.scalars(
                select(TeacherDocument.id).where(
                    TeacherDocument.scope_id == scope_id,
                    TeacherDocument.id.in_([archived_sheet_id(i) for i in ids]),
                )
            )
        )
        pending = [
            (row.updated_at, annex_document(row))
            for row in session.scalars(
                select(Annex).where(
                    Annex.scope_id == scope_id,
                    Annex.id.in_([i for i in ids if archived_sheet_id(i) not in saved]),
                )
            )
        ]
    for updated_at, doc in pending:
        annex_id = UUID(doc["id"])
        try:
            files = [
                (kind, pdf, check_generated_pdf(title, pdf))
                for kind, title, pdf in _annex_files(doc)
            ]
            with Session(engine) as session, session.begin():
                for kind, pdf, (validated, page_count) in files:
                    add_generated_pdf(
                        session,
                        document_id=(
                            archived_sheet_id(annex_id)
                            if kind == "hoja"
                            else uuid5(annex_id, kind)
                        ),
                        scope_id=scope_id,
                        actor_id=actor_id,
                        validated=validated,
                        page_count=page_count,
                        markdown=_annex_text(doc) if kind == "hoja" else None,
                        pdf=pdf,
                        now=updated_at,
                    )
        except IntegrityError:
            # Otra pestaña guardó la misma ficha a la vez.
            continue
        except Exception as error:
            # Una ficha dañada no puede dejar a la docente sin su lista de documentos.
            logger.warning(
                "annex_archive_failed annex_id=%s error=%s",
                annex_id,
                type(error).__name__,
            )
