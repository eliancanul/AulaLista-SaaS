"""Respuesta de Luna en Markdown -> PDF Carta legible (sin marcas crudas)."""

from __future__ import annotations

import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from io import BytesIO
from pathlib import Path

import pytest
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


@pytest.mark.parametrize(
    "markdown",
    [
        '"# a" + " " * 50000 + "x"',
        '"a|b\\n" + " " * 60000 + "x"',
        '"__a " * 15000',
        '"a *b " * 12000',
        '"[" * 60000',
        '"\\\\(" * 30000',
    ],
)
def test_adversarial_text_renders_in_bounded_time(markdown):
    # En otro proceso: un retroceso catastrófico no suelta el GIL.
    code = (
        "from aulalista_api.pdf_markdown import document_title, render_markdown_pdf\n"
        f"text = {markdown}\n"
        "render_markdown_pdf(text); document_title(text)"
    )
    subprocess.run([sys.executable, "-c", code], check=True, timeout=20)


def test_concurrent_renders_do_not_share_font_state():
    def render(i: int) -> str:
        letters = "".join(chr(0xC0 + (i * 7 + k) % 180) for k in range(120))
        return _text(render_markdown_pdf(f"# T{i}\n\n**{letters}** texto {i}\n"))

    previous = sys.getswitchinterval()
    sys.setswitchinterval(1e-6)
    try:
        with ThreadPoolExecutor(12) as pool:
            texts = list(pool.map(render, range(96)))
    finally:
        sys.setswitchinterval(previous)
    assert all(f"texto {i}" in text for i, text in enumerate(texts))


@pytest.mark.parametrize(
    ("markdown", "expected"),
    [
        ("1. a\n\n2. b\n\n3. c", ["1. a", "2. b", "3. c"]),
        ("5. cinco\n6. seis", ["5. cinco", "6. seis"]),
        (
            "1. Lee\n   - sub1\n   - sub2\n2. Resuelve\n3. Fin",
            ["1. Lee", "• sub1", "• sub2", "2. Resuelve", "3. Fin"],
        ),
    ],
)
def test_list_numbers_are_the_ones_written(markdown, expected):
    text = _text(render_markdown_pdf(markdown))
    lines = [line.strip() for line in text.split("\n") if line.strip()]
    assert lines[-len(expected) :] == expected


@pytest.mark.parametrize(
    "markdown",
    [
        "|" + " c |" * 44 + "\n|" + "---|" * 44 + "\n|" + " v |" * 44,
        "\n".join(" " * (2 * n) + f"- nivel {n}" for n in range(60)),
    ],
)
def test_wide_tables_and_deep_lists_still_render(markdown):
    assert _text(render_markdown_pdf(markdown))


def test_any_layout_failure_falls_back_to_plain_text(monkeypatch):
    def broken(*args, **kwargs):
        raise ValueError("boom")

    monkeypatch.setattr("aulalista_api.pdf_markdown._flowables", broken)
    assert "contenido" in _text(render_markdown_pdf("# T\n\ncontenido"))


def _link_targets(pdf: bytes) -> list[str]:
    return [
        note.get_object()["/A"]["/URI"]
        for page in PdfReader(BytesIO(pdf)).pages
        for note in page.get("/Annots", [])
    ]


def test_link_cannot_escape_its_attribute():
    pdf = render_markdown_pdf('[x](https://a"href="file:///etc/passwd)')
    assert not [u for u in _link_targets(pdf) if u.startswith("file:")]


def test_markup_characters_in_urls_are_not_emphasis():
    pdf = render_markdown_pdf("[x](https://e.com/*a*/`b`)")
    assert _link_targets(pdf) == ["https://e.com/*a*/`b`"]
    assert "color=" not in _text(pdf)


def test_title_and_code_keep_their_characters():
    text = _text(render_markdown_pdf("# 1/3 = □ → ≥ × ÷ ½\n\n`□`\n\n```\n□ →\n```"))
    assert "1/3 = □ → ≥ × ÷ ½" in text
    assert "■" not in text and "□ →" in text


def test_multiline_formulas_are_readable_but_code_is_untouched():
    text = _text(render_markdown_pdf("\\[\n\\frac{1}{2}\n\\]\n\n```\n\\times\n```"))
    assert "1/2" in text and "\\[" not in text
    assert "\\times" in text


def test_table_cards_keep_extra_cells_and_header_only_tables():
    huge = "palabra " * 4000
    text = _text(render_markdown_pdf(f"| A |\n|---|\n| {huge} | sobrante |"))
    assert "sobrante" in text
    header_only = "|" + " col |" * 44 + "\n|" + "---|" * 44
    assert "col" in _text(render_markdown_pdf(header_only))


def test_long_code_lines_wrap_inside_the_page():
    pdf = render_markdown_pdf("```\n" + "x" * 200 + "\n```")
    lines = [line for line in _text(pdf).split("\n") if line.startswith("x")]
    assert sum(map(len, lines)) == 200
    assert max(map(len, lines)) <= 93


def test_escaped_pipes_and_double_dollar_money():
    text = _text(render_markdown_pdf("Usa $$50 y $$60\n\n| a\\|b |\n|---|"))
    assert "$$50 y $$60" in text
    assert "a|b" in text


def test_font_licenses_ship_with_the_fonts():
    import aulalista_api.pdf_markdown as module

    names = {p.name for p in Path(module.FONT_DIR).iterdir()}
    assert {"SourceSans-LICENSE.md", "Instrument-OFL.txt"} <= names
