import pytest
from fastapi.testclient import TestClient

from aulalista_api.app import create_app


@pytest.fixture
def client(monkeypatch):
    monkeypatch.delenv("AULALISTA_DOCS_ENABLED", raising=False)
    with TestClient(create_app()) as client:
        yield client


def test_liveness_contract(client):
    response = client.get("/health/live")
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/json"
    assert response.json() == {"status": "ok"}


def test_liveness_does_not_accept_writes(client):
    response = client.post("/health/live", json={"status": "ready"})
    assert response.status_code == 405


@pytest.mark.parametrize("path", ["/docs", "/redoc", "/openapi.json"])
def test_unavailable_endpoints_are_not_advertised(client, path):
    assert client.get(path).status_code == 404


def test_health_and_fail_closed_material_routes_are_registered(client):
    assert [
        (route.path, route.methods)
        for route in client.app.routes
        if route.include_in_schema
    ] == [
        ("/health/live", {"GET"}),
        ("/health/ready", {"GET"}),
        ("/auth/bootstrap", {"GET"}),
        ("/auth/google", {"POST"}),
        ("/auth/email/request", {"POST"}),
        ("/auth/email/verify", {"POST"}),
        ("/auth/session", {"GET"}),
        ("/auth/logout", {"POST"}),
        ("/scopes/{scope_id}/sources", {"GET"}),
        ("/scopes/{scope_id}/sources", {"POST"}),
        ("/scopes/{scope_id}/sources/{source_id}/versions", {"POST"}),
        ("/scopes/{scope_id}/sources/{source_id}/versions/{number}", {"GET"}),
        ("/scopes/{scope_id}/operations/{operation_id}", {"GET"}),
        ("/scopes/{scope_id}/planning-generation", {"GET"}),
        ("/scopes/{scope_id}/generated-plannings", {"POST"}),
        ("/scopes/{scope_id}/plannings", {"POST"}),
        ("/scopes/{scope_id}/guided-plannings", {"POST"}),
        ("/scopes/{scope_id}/plannings/{planning_id}", {"GET"}),
        ("/scopes/{scope_id}/planning-operations/{operation_id}", {"GET"}),
        ("/scopes/{scope_id}/chat-capability", {"GET"}),
        ("/scopes/{scope_id}/active-conversation", {"GET"}),
        ("/scopes/{scope_id}/conversations", {"GET"}),
        ("/scopes/{scope_id}/conversations", {"POST"}),
        ("/scopes/{scope_id}/conversation-operations/{operation_id}", {"GET"}),
        ("/scopes/{scope_id}/conversations/{conversation_id}", {"GET"}),
        (
            "/scopes/{scope_id}/conversations/{conversation_id}/context-operations/{operation_id}",
            {"GET"},
        ),
        ("/scopes/{scope_id}/conversations/{conversation_id}/context", {"POST"}),
        (
            "/scopes/{scope_id}/conversations/{conversation_id}/operations/{operation_id}",
            {"GET"},
        ),
        ("/scopes/{scope_id}/conversations/{conversation_id}/turns", {"POST"}),
        ("/scopes/{scope_id}/plannings/{planning_id}/revisions", {"POST"}),
        ("/scopes/{scope_id}/plannings/{planning_id}/copies", {"POST"}),
        ("/scopes/{scope_id}/plannings/{planning_id}/revisions/{number}", {"GET"}),
        ("/scopes/{scope_id}/plannings/{planning_id}/drafts/{draft_id}", {"PUT"}),
        ("/scopes/{scope_id}/planning-drafts/{draft_id}", {"GET"}),
        ("/scopes/{scope_id}/planning-draft-operations/{operation_id}", {"GET"}),
        ("/scopes/{scope_id}/plannings", {"GET"}),
        ("/scopes/{scope_id}/planning-drafts", {"GET"}),
        ("/scopes/{scope_id}/analytic-sections", {"POST"}),
        ("/scopes/{scope_id}/analytic-sections", {"GET"}),
        ("/scopes/{scope_id}/analytic-sections/{section_id}", {"GET"}),
        (
            "/scopes/{scope_id}/analytic-sections/{section_id}/revisions/{number}",
            {"GET"},
        ),
        ("/scopes/{scope_id}/analytic-sections/{section_id}/revisions", {"POST"}),
        ("/scopes/{scope_id}/analytic-section-operations/{operation_id}", {"GET"}),
        (
            "/scopes/{scope_id}/analytic-sections/{section_id}/revisions/{number}/plannings",
            {"POST"},
        ),
        ("/scopes/{scope_id}/annex-capability", {"GET"}),
        ("/scopes/{scope_id}/annexes", {"GET"}),
        ("/scopes/{scope_id}/annexes/tools", {"GET"}),
        ("/scopes/{scope_id}/annexes/tools/generate", {"POST"}),
        ("/scopes/{scope_id}/annexes/generate", {"POST"}),
        ("/scopes/{scope_id}/annexes", {"POST"}),
        ("/scopes/{scope_id}/annexes/{annex_id}/adapt", {"POST"}),
        ("/scopes/{scope_id}/annexes/{annex_id}", {"GET"}),
        ("/scopes/{scope_id}/annexes/{annex_id}", {"PUT"}),
        ("/scopes/{scope_id}/annexes/{annex_id}/approve", {"POST"}),
        ("/scopes/{scope_id}/annexes/{annex_id}", {"DELETE"}),
        ("/scopes/{scope_id}/annexes/{annex_id}/revisions", {"GET"}),
        (
            "/scopes/{scope_id}/annexes/{annex_id}/revisions/{revision}/restore",
            {"POST"},
        ),
        ("/scopes/{scope_id}/annexes/{annex_id}/pdf", {"GET"}),
        ("/scopes/{scope_id}/print-settings", {"GET"}),
        ("/scopes/{scope_id}/print-settings", {"PUT"}),
        ("/scopes/{scope_id}/print-settings/test-page", {"POST"}),
        ("/scopes/{scope_id}/annexes/{annex_id}/print", {"POST"}),
        ("/scopes/{scope_id}/documents/{document_id}/print", {"POST"}),
        ("/scopes/{scope_id}/print-jobs", {"GET"}),
        ("/scopes/{scope_id}/print-jobs/{job_id}/cancel", {"POST"}),
        ("/scopes/{scope_id}/print-jobs/{job_id}/retry", {"POST"}),
        ("/scopes/{scope_id}/print-jobs", {"DELETE"}),
        ("/scopes/{scope_id}/print-jobs/{job_id}", {"DELETE"}),
        ("/scopes/{scope_id}/schools", {"GET"}),
        ("/scopes/{scope_id}/schools", {"POST"}),
        ("/scopes/{scope_id}/schools/{school_id}", {"PATCH"}),
        ("/scopes/{scope_id}/schools/{school_id}", {"DELETE"}),
        ("/scopes/{scope_id}/groups", {"GET"}),
        ("/scopes/{scope_id}/groups", {"POST"}),
        ("/scopes/{scope_id}/groups/{group_id}", {"PATCH"}),
        ("/scopes/{scope_id}/groups/{group_id}", {"DELETE"}),
        ("/scopes/{scope_id}/groups/{group_id}/subjects", {"POST"}),
        ("/scopes/{scope_id}/groups/{group_id}/subjects/{subject_id}", {"PATCH"}),
        ("/scopes/{scope_id}/groups/{group_id}/subjects/{subject_id}", {"DELETE"}),
        ("/scopes/{scope_id}/workspace-selection", {"GET"}),
        ("/scopes/{scope_id}/workspace-selection", {"PUT"}),
        ("/scopes/{scope_id}/groups/{group_id}", {"GET"}),
        ("/scopes/{scope_id}/groups/{group_id}/operations", {"POST"}),
        ("/scopes/{scope_id}/groups/{group_id}/operations/{operation_id}", {"GET"}),
        (
            "/scopes/{scope_id}/groups/{group_id}/operations/{operation_id}/undo",
            {"POST"},
        ),
        ("/scopes/{scope_id}/groups/{group_id}/students/{student_id}", {"DELETE"}),
        ("/scopes/{scope_id}/groups/{group_id}/decision", {"POST"}),
        ("/scopes/{scope_id}/agent-chat/capability", {"GET"}),
        ("/scopes/{scope_id}/agent-chat/channels", {"GET"}),
        ("/scopes/{scope_id}/agent-chat/channels/{channel_key}", {"GET"}),
        (
            "/scopes/{scope_id}/agent-chat/channels/{channel_key}/turns/{number}/pdf",
            {"GET"},
        ),
        ("/scopes/{scope_id}/agent-chat/channels/{channel_key}/turns", {"POST"}),
        ("/scopes/{scope_id}/agent-chat/channels/{channel_key}/context", {"POST"}),
        ("/scopes/{scope_id}/account", {"GET"}),
        ("/scopes/{scope_id}/account/preferences", {"PUT"}),
        ("/scopes/{scope_id}/account/link/email/request", {"POST"}),
        ("/scopes/{scope_id}/account/link/email/verify", {"POST"}),
        ("/scopes/{scope_id}/account/link/google", {"POST"}),
        ("/scopes/{scope_id}/account/close", {"POST"}),
        ("/scopes/{scope_id}/support/tickets", {"POST"}),
        ("/scopes/{scope_id}/support/tickets", {"GET"}),
        ("/scopes/{scope_id}/support/tickets/{ticket_id}", {"GET"}),
        ("/scopes/{scope_id}/support/tickets/{ticket_id}/screenshot", {"GET"}),
        ("/scopes/{scope_id}/support/tickets/{ticket_id}", {"PATCH"}),
        ("/scopes/{scope_id}/support/backlog.json", {"GET"}),
        ("/scopes/{scope_id}/curriculum/catalog", {"GET"}),
        ("/scopes/{scope_id}/curriculum/profiles", {"GET"}),
        (
            "/scopes/{scope_id}/curriculum/profiles/{group_id}/{subject_id}",
            {"PUT"},
        ),
        ("/scopes/{scope_id}/documents", {"GET"}),
        ("/scopes/{scope_id}/documents", {"POST"}),
        ("/scopes/{scope_id}/documents/{doc_id}", {"GET"}),
        ("/scopes/{scope_id}/documents/{doc_id}/file", {"GET"}),
        ("/scopes/{scope_id}/documents/{doc_id}/revoke", {"POST"}),
        ("/scopes/{scope_id}/documents/{doc_id}/generate-annex", {"POST"}),
        ("/scopes/{scope_id}/web-search", {"POST"}),
        ("/scopes/{scope_id}/billing/plans", {"GET"}),
        ("/scopes/{scope_id}/billing/summary", {"GET"}),
        ("/scopes/{scope_id}/billing/checkout", {"POST"}),
        ("/scopes/{scope_id}/billing/portal", {"POST"}),
        ("/billing/stripe/webhook", {"POST"}),
    ]


def test_docs_can_be_enabled_explicitly(monkeypatch):
    monkeypatch.setenv("AULALISTA_DOCS_ENABLED", "true")
    with TestClient(create_app()) as client:
        assert client.get("/docs").status_code == 200
        schema = client.get("/openapi.json")
        assert schema.status_code == 200
        assert set(schema.json()["paths"]) == {
            route.path
            for route in client.app.routes
            if route.path.startswith(("/health/", "/scopes/", "/auth/", "/billing/"))
        }
        assert client.get("/redoc").status_code == 404


@pytest.mark.parametrize("path", ["/principals", "/scopes", "/sources", "/login"])
def test_no_identity_or_private_api_is_exposed(client, path):
    headers = {"X-User-ID": "synthetic-principal", "X-Tenant-ID": "synthetic-scope"}
    assert client.get(path, headers=headers).status_code == 404
    assert (
        client.post(
            path, headers=headers, json={"principal_id": "synthetic-principal"}
        ).status_code
        == 404
    )
