"""Respuesta de Luna en Markdown -> PDF Carta legible (sin marcas crudas)."""

from __future__ import annotations

import json
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime
from io import BytesIO
from pathlib import Path

import pytest
from pypdf import PdfReader

from aulalista_api.documents import check_generated_pdf
from aulalista_api.pdf_markdown import (
    MIN_COLUMN_WIDTH,
    Block,
    _column_widths,
    _is_session,
    _session,
    _styles,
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


# La misma tabla la recorre web/tests/luna-markdown.test.ts.
CASES = json.loads(
    (Path(__file__).parents[1] / "web/tests/luna-markdown-cases.json").read_text(
        encoding="utf-8"
    )
)


def _summary(markdown: str) -> list[str]:
    out: list[str] = []
    for block in parse_blocks(markdown):
        if block.kind == "list":
            out += [
                f"{f'{i.number}.' if i.ordered else '•'} {i.text}" for i in block.items
            ]
        else:
            out.append(block.kind)
    return out


@pytest.mark.parametrize(("source", "expected"), CASES["math"])
def test_shared_math_cases(source, expected):
    assert normalize_math(source) == expected


@pytest.mark.parametrize(("source", "expected"), CASES["blocks"])
def test_shared_block_cases(source, expected):
    assert _summary(source) == expected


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
        '" " * 50000 + "x"',
        '"<br" + " " * 50000',
        '"a<br\\n\\n|<br" + " " * 30000 + "|\\n|---|"',
        '"\\\\frac{" * 8000',
        '"\\\\frac{" + "{" * 32000',
        '"\\\\frac{" + "{}" * 16000',
        '"\\\\frac{1}{" * 3200',
        '"|a|\\n|---|\\n|" + "<br>" * 8000 + "|"',
        '"linea\\n" * 8000',
        '"- a\\n" + "  b\\n" * 10000',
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


def _lines(markdown: str) -> list[str]:
    text = _text(render_markdown_pdf(markdown))
    return [line.strip() for line in text.split("\n") if line.strip()]


def test_continuation_lines_are_separate_lines_in_the_pdf():
    lines = _lines("1. Resuelve:\n   a) 1/2 + 1/4 = ___\n   b) 3/4 - 1/2 = ___")
    assert lines[-3:] == ["1. Resuelve:", "a) 1/2 + 1/4 = ___", "b) 3/4 - 1/2 = ___"]


def test_heading_is_painted_whole_and_metadata_is_short():
    title = "Completa: 1/2 = ___ y 3 * 4 en C#"
    assert title in _lines(f"# {title}\n\ntexto")
    long = "Planeación " * 14 + "final"
    pdf = render_markdown_pdf(f"# {long}\n\ntexto")
    assert "final" in _text(pdf)
    assert len(PdfReader(BytesIO(pdf)).metadata.title) <= 120


def test_title_after_an_intro_is_not_repeated():
    text = _text(render_markdown_pdf("Aquí tienes:\n\n# Plan único\n\ncuerpo"))
    # Encabezado y pie de página; no una tercera vez en el cuerpo.
    assert text.count("Plan único") == 2
    text = _text(render_markdown_pdf("Intro\n\n## Sección\n\ncuerpo"))
    assert text.index("Intro") < text.rindex("Sección")


def test_br_in_cells_and_escaped_marks():
    text = _text(render_markdown_pdf("| A |\n|---|\n| uno<br>dos |\n\n3 \\* 4 \\* 5"))
    assert "<br>" not in text and "uno\ndos" in text
    assert "3 * 4 * 5" in text and "\\" not in text
    assert "a<br>b" in _text(render_markdown_pdf("a<br>b `c\\*`"))


def test_long_paragraphs_are_split_without_losing_lines():
    body = "\n".join(f"renglon {n}" for n in range(250))
    for markdown in (
        body,
        "> " + body.replace("\n", "\n> "),
        "- a\n  " + body.replace("\n", "\n  "),
    ):
        text = _text(render_markdown_pdf(markdown))
        assert "renglon 0\n" in text and "renglon 249" in text


def test_cap_and_paragraph_chunks():
    from aulalista_api.pdf_markdown import _paragraphs, _styles

    assert len(_paragraphs(["x"] * 250, _styles()["body"])) == 3
    text = _text(render_markdown_pdf("a " * 16384 + "\n\nFUERA"))
    assert "FUERA" not in text


def test_a_later_title_stays_in_its_place():
    text = _text(render_markdown_pdf("1. ¿2+2?\n\n# Respuestas\n\n1. 4"))
    assert "Material de Luna" in text
    assert text.index("¿2+2?") < text.rindex("Respuestas") < text.index("1. 4")
    # Una instrucción con «:» no convierte al primer apartado en título del PDF.
    text = _text(
        render_markdown_pdf("Lee y responde:\n\n## Parte A\n\nuno\n\n## Parte B\n\ndos")
    )
    assert text.index("Lee y responde") < text.rindex("Parte A") < text.index("uno")
    for intro in ("Claro.", "Aquí va:\ny más:"):
        text = _text(render_markdown_pdf(f"{intro}\n\n# Plan\n\ncuerpo"))
        assert "Material de Luna" in text


def test_line_breaks_per_cell_are_capped():
    from aulalista_api.pdf_markdown import inline

    markup = inline("a<br>" * 100, cell=True)
    assert markup.count("<br/>") == 40 and "&lt;br" not in markup


PLAN = """# El puesto de aguas

## Datos de identificación

| Dato | Información |
|---|---|
| Escuela | Juárez |
| Docente | |
| Fase | Fase 4 |
| Escenario | Escolar |

## Secuencia de actividades

### Sesión 1 · ¿Cuánto le cabe?

| 50 min · equipos | Fase: Indagación · PDA 1 |
|---|---|
| Inicio 8 min | Muestra una jarra. |
| Desarrollo 32 min | 1. Miden la jarra. 2. Anotan 1.5 litros. 3. Comparan. |
| Cierre 10 min | Explican. |
| Recursos | Jarra |
| Evidencia | Tabla |
| Observa si… | cuenta cuartos |

### Sesión 2

Texto suelto.
"""


def test_a_session_is_a_card_with_every_moment():
    lines = _text(render_markdown_pdf(PLAN)).splitlines()
    text = "\n".join(lines)
    for piece in (
        "Sesión 1 · ¿Cuánto le cabe?",
        "50 min · equipos · Fase: Indagación · PDA 1",
        "Inicio 8 min",
        "Muestra una jarra.",
        "Observa si…",
        "cuenta cuartos",
        "Sesión 2",
        "Texto suelto.",
        "Juárez",
        "Escolar",
        "____",
    ):
        assert text.count(piece) == 1, piece
    # Cada paso en su renglón; un decimal no es un paso.
    assert {"1. Miden la jarra.", "2. Anotan 1.5 litros.", "3. Comparan."} <= {
        line.strip() for line in lines
    }


def test_a_session_longer_than_a_page_loses_nothing():
    long = " ".join(f"paso{n}" for n in range(900))
    text = _text(render_markdown_pdf(PLAN.replace("Muestra una jarra.", long)))
    assert "paso0 " in text and "paso899" in text and "cuenta cuartos" in text


def test_a_heading_is_not_left_alone_at_the_bottom():
    for filler in range(20, 45):
        markdown = "# T\n\n" + "línea\n\n" * filler + "## Suelto\n\ncuerpo final"
        pages = PdfReader(BytesIO(render_markdown_pdf(markdown))).pages
        [page] = [p.extract_text() for p in pages if "Suelto" in p.extract_text()]
        assert "cuerpo final" in page


def _tables(markdown: str) -> str:
    return _text(render_markdown_pdf(markdown))


def test_identification_keeps_its_first_row_as_data():
    def facts(heading, header):
        return _tables(
            f"# T\n\n## {heading}\n\n| {header} |\n|---|---|\n| Fase | Fase 4 |"
        )

    for heading in ("Datos de identificación", "1. Identificación", "Datos generales"):
        text = facts(heading, "Escuela | Benito Juárez")
        assert "Escuela" in text and "Benito Juárez" in text and "Fase 4" in text
        assert "Información" not in facts(heading, "Dato | Información")
    # Otro tema que sólo comparte la palabra conserva su tabla con encabezado.
    assert "Descripción" in facts("Identificación de animales", "Animal | Descripción")


def test_only_a_table_with_moments_is_a_session():
    heading = Block("heading", level=2, lines=["Día 1"])
    exam = Block("table", rows=[["Pregunta", "Respuesta"], ["1", "a"], ["2", "b"]])
    moments = Block(
        "table", rows=[["50 min", "Fase"], ["**Inicio**", "a"], ["Cierre", "b"]]
    )
    assert not _is_session(heading, exam)
    assert _is_session(heading, moments)


def test_a_card_stays_whole_and_with_its_section_title():
    moved = 0
    for filler in range(8, 40):
        markdown = "# T\n\n" + "línea\n\n" * filler + PLAN[PLAN.index("## Secuencia") :]
        texts = [
            page.extract_text()
            for page in PdfReader(BytesIO(render_markdown_pdf(markdown))).pages
        ]
        [page] = [text for text in texts if "Secuencia de actividades" in text]
        assert "Inicio 8 min" in page and "cuenta cuartos" in page
        moved += page is not texts[0]
    assert moved


def test_a_card_foot_has_at_most_three_columns():
    foot = [
        [name, "x"] for name in ("Materiales", "Recursos", "Evidencia", "Observa si…")
    ]
    rows = [["50 min", ""], ["Inicio", "a"], ["Cierre", "b"], *foot]
    card = _session("Sesión 1", rows, 500, _styles())[0]._content[-1]._cellvalues
    assert len(card) == 5  # banda, tres renglones (con Materiales) y pie
    assert len(card[-1][0]._cellvalues[0]) == 3


def test_column_widths_follow_the_text_within_limits():
    widths = _column_widths([["n", "texto"], ["1", "x" * 300]], 500)
    assert sum(widths) == pytest.approx(500)
    assert widths[1] > widths[0] >= MIN_COLUMN_WIDTH


def test_date_is_the_teachers_and_not_utc():
    # 20:30 del 21 en el centro de México ya es 22 en UTC.
    pdf = render_markdown_pdf(
        SAMPLE, context_line="", created_at=datetime(2026, 12, 22, 2, 30, tzinfo=UTC)
    )
    assert "21/12/2026" in _text(pdf)


def test_the_file_keeps_the_grade_of_its_title():
    pdf = render_markdown_pdf("Hola", context_line="")
    for title, filename in (
        ("Cotejo: La tiendita de 1.º", "Cotejo La tiendita de 1.º.pdf"),
        ("Suma, resta.", "Suma, resta.pdf"),
        ("...", "Material de Luna.pdf"),
    ):
        assert check_generated_pdf(title, pdf)[0].filename == filename
