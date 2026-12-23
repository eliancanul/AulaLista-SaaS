"""The annex schema sent to OpenAI must satisfy strict structured-output rules.

A free-form dict (``dict[str, Any]``) in the model-facing schema makes OpenAI
reject every request with 400 ``invalid_json_schema``; the fake transport used
elsewhere never sees that, so this checks the schema itself.
"""

from __future__ import annotations

from typing import Any

from aulalista_api.openai_annex import (
    ANNEX_OUTPUT_SCHEMA,
    AnnexContentData,
    GeneratedAnnexPayload,
)


def _object_nodes(node: Any):
    if isinstance(node, dict):
        if node.get("type") == "object":
            yield node
        for value in node.values():
            yield from _object_nodes(value)
    elif isinstance(node, list):
        for item in node:
            yield from _object_nodes(item)


def test_every_object_is_closed_and_fully_required():
    nodes = list(_object_nodes(ANNEX_OUTPUT_SCHEMA))
    assert nodes
    for node in nodes:
        assert node.get("additionalProperties") is False, node
        assert "properties" in node, node
        assert sorted(node["required"]) == sorted(node["properties"]), node


def test_server_owned_fields_are_not_asked_from_the_model():
    content = ANNEX_OUTPUT_SCHEMA["$defs"]["AnnexContentData"]["properties"]
    assert "curricular_trace" not in content
    assert "metadata" not in content
    assert "sections" in content


def test_model_output_without_server_fields_still_parses():
    payload = GeneratedAnnexPayload.model_validate(
        {
            "title": "Memorama",
            "instructions": "Recorta y juega.",
            "content": {
                "subtitle": "",
                "student_header_fields": ["Nombre"],
                "sections": [
                    {"heading": "Tarjetas", "prompt": "1/2 = 2/4", "bullets": []}
                ],
                "footer_note": "",
                "tool_kind": "memorama-recortable",
                "teacher_key": [],
            },
        }
    )
    assert isinstance(payload.content, AnnexContentData)
    assert payload.content.curricular_trace is None
    assert payload.content.metadata == {}
