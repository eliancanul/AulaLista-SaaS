"""Respuesta de Luna en Markdown -> PDF Carta legible (sin marcas crudas)."""

from __future__ import annotations

from datetime import UTC, datetime
from io import BytesIO

from pypdf import PdfReader

from aulalista_api.pdf_markdown import (
    document_title,
    normalize_math,
    parse_blocks,
    render_markdown_pdf,
)

SAMPLE = r"""# Planeación semanal: Fracciones equivalentes

**Grado:** 4.º de primaria
**Duración:** 5 sesiones 🍕

## Ejercicios

| Sesión | Inicio | Cierre |
|---|---|---|
| **1. ¿Qué significa?** | Mostrar \(1/2\) y \(2/4\). | **Evaluar:** igualdad. |

1. \(\frac{1}{3} = \frac{\square}{6}\)
2. Escribe dos fracciones equivalentes a \(\frac{3}{4}\).

<b>no es marcado</b> & 3 < 4
"""


def _text(pdf: bytes) -> str:
    reader = PdfReader(BytesIO(pdf))
    return "\n".join(page.extract_text() for page in reader.pages)


def test_math_is_readable():
    assert normalize_math(r"\(\frac{1}{3} = \frac{\square}{6}\)") == "1/3 = □/6"
    assert normalize_math(r"\(3 \times 4\)") == "3 × 4"
    assert normalize_math("Cuesta $50") == "Cuesta $50"


def test_blocks_and_title():
    kinds = [b.kind for b in parse_blocks(SAMPLE)]
    assert kinds[:4] == ["heading", "paragraph", "heading", "table"]
    assert "list" in kinds
    assert document_title(SAMPLE) == "Planeación semanal: Fracciones equivalentes"
    assert document_title("Sin título") == "Material de Luna"


def test_pdf_is_letter_and_has_no_raw_markdown():
    pdf = render_markdown_pdf(
        SAMPLE,
        context_line="Primaria Benito Juárez · 4.º A · Matemáticas",
        created_at=datetime(2026, 12, 21, tzinfo=UTC),
    )
    assert pdf.startswith(b"%PDF")
    reader = PdfReader(BytesIO(pdf))
    box = reader.pages[0].mediabox
    assert (round(float(box.width)), round(float(box.height))) == (612, 792)
    text = _text(pdf)
    assert "Planeación semanal" in text
    assert "Primaria Benito Juárez" in text
    assert "1/3 = □/6" in text
    assert "**" not in text
    assert "|---|" not in text
    assert "\\frac" not in text
    # El texto del modelo se escapa: no se interpreta como marcado.
    assert "<b>no es marcado</b> & 3 < 4" in text


def test_oversized_table_row_falls_back_instead_of_failing():
    huge = "palabra " * 4000
    pdf = render_markdown_pdf(f"# T\n\n| A | B |\n|---|---|\n| {huge} | x |\n")
    assert pdf.startswith(b"%PDF")
    assert "palabra" in _text(pdf)


def test_fill_in_blanks_are_not_emphasis():
    from aulalista_api.pdf_markdown import inline

    assert inline("a _/4 y a _/8") == "a _/4 y a _/8"
    assert "<b>" not in inline("___ y ___")
    assert "clave" in inline("_clave_") and "_" not in inline("_clave_")


def test_badly_nested_emphasis_never_breaks_the_pdf():
    pdf = render_markdown_pdf(
        "# T\n\n| A | B |\n|---|---|\n| **a *b** c* | x |\n\n**uno *dos** tres*\n"
    )
    assert pdf.startswith(b"%PDF")
    assert "uno" in _text(pdf)
