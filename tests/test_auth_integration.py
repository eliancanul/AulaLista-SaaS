"""Independent adversarial checks: real auth and PostgreSQL, test-only transports.

PYTEST_DONT_REWRITE: never print token, cookie or OTP arguments on assertion failure.
"""

import base64
import hashlib
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import timedelta
from uuid import UUID, uuid4

import pytest
from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import inspect, text
from sqlalchemy.exc import DBAPIError

from aulalista_api.app import create_app
from aulalista_api.database import SCHEMA_REVISION, schema_is_ready
from aulalista_api.water_fixture import FIXTURE_SOURCE

ORIGIN = "https://testserver"


class CapturingSender:
    def __init__(self):
        self.messages = []
        self.lock = threading.Lock()

    def send_code(self, email, code):
        with self.lock:
            self.messages.append((email, code))


class SyntheticGoogle:
    """Only the external signature verifier is replaced, never actor/session."""

    def verify(self, credential, nonce):
        subject, email = credential.split("|", 1)
        return {
            "iss": "https://accounts.google.com",
            "sub": subject,
            "email": email,
            "email_verified": True,
            "nonce": nonce,
            "aud": "synthetic.apps.googleusercontent.com",
        }


@pytest.fixture
def auth_factory(runtime_database, monkeypatch):
    monkeypatch.setenv("AULALISTA_AUTH_ORIGIN", ORIGIN)
    monkeypatch.setenv(
        "AULALISTA_AUTH_HMAC_KEY",
        base64.urlsafe_b64encode(b"synthetic-test-key-only-32-bytes!!").decode(),
    )
    monkeypatch.setenv(
        "AULALISTA_GOOGLE_CLIENT_ID", "synthetic.apps.googleusercontent.com"
    )
    sender = CapturingSender()

    @contextmanager
    def factory():
        app = create_app()
        app.state.auth.sender = sender
        app.state.auth.google = SyntheticGoogle()
        assert not app.dependency_overrides
        with TestClient(app, base_url=ORIGIN) as client:
            yield client

    return factory, sender


def bootstrap(client):
    response = client.get("/auth/bootstrap")
    assert response.status_code == 200, f"Bootstrap HTTP status: {response.status_code}"
    assert response.headers["cache-control"] == "no-store"
    return {"Origin": ORIGIN, "X-CSRF-Token": response.json()["csrf_token"]}


def request_code(client, email="one@example.test"):
    headers = bootstrap(client)
    response = client.post(
        "/auth/email/request", json={"email": email}, headers=headers
    )
    assert response.status_code == 202
    return headers, response.json()["challenge_id"]


def verify(client, headers, challenge, code):
    return client.post(
        "/auth/email/verify",
        json={"challenge_id": challenge, "code": code},
        headers=headers,
    )


def login(client, sender, email="one@example.test"):
    headers, challenge = request_code(client, email)
    response = verify(client, headers, challenge, sender.messages[-1][1])
    assert response.status_code == 200
    return response.json()


def write(client, session, *, headers=None):
    return client.post(
        f"/scopes/{session['scope_id']}/sources",
        content=b"synthetic private source",
        headers={
            "Content-Type": "application/octet-stream",
            "Idempotency-Key": str(uuid4()),
            **(
                headers
                if headers is not None
                else {"Origin": ORIGIN, "X-CSRF-Token": session["csrf_token"]}
            ),
        },
    )


def test_otp_session_real_authority_logout_and_isolation(auth_factory):
    factory, sender = auth_factory
    with factory() as a, factory() as b:
        sa = login(a, sender)
        sb = login(b, sender, "two@example.test")
        assert sa["principal_id"] != sb["principal_id"]
        saved = write(a, sa)
        assert saved.status_code == 201
        path = (
            f"/scopes/{sa['scope_id']}/sources/{saved.json()['source_id']}/versions/1"
        )
        assert a.get(path).status_code == 200
        assert b.get(path).status_code == 404
        assert (
            write(
                b, sa, headers={"Origin": ORIGIN, "X-CSRF-Token": sb["csrf_token"]}
            ).status_code
            == 404
        )
        stolen = a.cookies.get("__Host-acenta-session")
        response = a.post(
            "/auth/logout", headers={"Origin": ORIGIN, "X-CSRF-Token": sa["csrf_token"]}
        )
        assert response.status_code == 204
        a.cookies.set("__Host-acenta-session", stolen)
        assert a.get("/auth/session").status_code == 401
        assert a.get(path).status_code == 401
        assert write(a, sa).status_code == 401
        assert b.get("/auth/session").status_code == 200


def test_source_catalog_new_session_discovers_exact_original_without_planning(
    auth_factory, runtime_database, monkeypatch
):
    import aulalista_api.auth as authentication

    factory, sender = auth_factory
    instant = authentication.now()
    monkeypatch.setattr(authentication, "now", lambda: instant)
    with factory() as first:
        original_session = login(first, sender)
        path = f"/scopes/{original_session['scope_id']}/sources"
        saved = first.post(
            path,
            content=FIXTURE_SOURCE,
            headers={
                "Content-Type": "application/octet-stream",
                "Idempotency-Key": str(uuid4()),
                "Origin": ORIGIN,
                "X-CSRF-Token": original_session["csrf_token"],
            },
        )
        assert saved.status_code == 201
        receipt = saved.json()
    # New application, cookie jar and real OTP/session; no browser-stored IDs.
    instant += timedelta(seconds=61)
    with factory() as fresh, factory() as other:
        assert fresh.get(path).status_code == 401
        session = login(fresh, sender)
        assert session["principal_id"] == original_session["principal_id"]
        assert session["scope_id"] == original_session["scope_id"]
        assert session["recovery_context_id"] != original_session["recovery_context_id"]
        listed = fresh.get(f"/scopes/{session['scope_id']}/sources")
        assert listed.status_code == 200
        assert listed.headers["cache-control"] == "no-store"
        assert listed.json() == {"items": [receipt], "next_cursor": None}
        source = listed.json()["items"][0]
        exact_path = (
            f"/scopes/{session['scope_id']}/sources/"
            f"{source['source_id']}/versions/{source['number']}"
        )
        opened = fresh.get(exact_path)
        assert opened.status_code == 200
        assert opened.content == FIXTURE_SOURCE
        assert len(opened.content) == source["size"]
        assert hashlib.sha256(opened.content).hexdigest() == source["sha256"]
        assert opened.headers["cache-control"] == "no-store"
        other_session = login(other, sender, "other@example.test")
        assert other.get(path).status_code == 404
        assert other.get(exact_path).status_code == 404
        other_path = f"/scopes/{other_session['scope_id']}/sources"
        assert other.get(other_path).json() == {"items": [], "next_cursor": None}
        forged = other.get(other_path, params={"after": source["source_id"]})
        assert forged.status_code == 422
        assert forged.json() == {"detail": "invalid_request"}
        assert forged.headers["cache-control"] == "no-store"
    with runtime_database.connect() as connection:
        assert connection.execute(text("SELECT count(*) FROM planning")).scalar() == 0
        assert (
            connection.execute(text("SELECT count(*) FROM planning_draft")).scalar()
            == 0
        )


def test_source_catalog_rechecks_session_after_dependency_resolution(
    auth_factory, monkeypatch
):
    from aulalista_api.materials import Materials

    factory, sender = auth_factory
    reached, release = threading.Event(), threading.Event()
    original = Materials.list_sources

    def delayed(self, *args, **kwargs):
        reached.set()
        assert release.wait(timeout=10)
        return original(self, *args, **kwargs)

    with factory() as client, factory() as concurrent:
        session = login(client, sender)
        assert write(client, session).status_code == 201
        concurrent.cookies.set(
            "__Host-acenta-session", client.cookies.get("__Host-acenta-session")
        )
        path = f"/scopes/{session['scope_id']}/sources"
        monkeypatch.setattr(Materials, "list_sources", delayed)
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(concurrent.get, path)
            try:
                assert reached.wait(timeout=5)
                assert (
                    client.post(
                        "/auth/logout",
                        headers={
                            "Origin": ORIGIN,
                            "X-CSRF-Token": session["csrf_token"],
                        },
                    ).status_code
                    == 204
                )
            finally:
                release.set()
            denied = pending.result(timeout=10)
            assert denied.status_code == 401
            assert denied.json() == {"detail": "unauthorized"}
            assert denied.headers["cache-control"] == "no-store"


@pytest.mark.parametrize(
    "headers",
    [
        {},
        {"Origin": "https://attacker.example"},
        {"Origin": ORIGIN, "X-CSRF-Token": "wrong"},
    ],
)
def test_csrf_denies_login_logout_and_material_write(auth_factory, headers):
    factory, sender = auth_factory
    with factory() as client:
        bootstrap(client)
        assert (
            client.post(
                "/auth/email/request",
                json={"email": "one@example.test"},
                headers=headers,
            ).status_code
            == 403
        )
        session = login(client, sender)
        assert write(client, session, headers=headers).status_code == 403
        assert client.post("/auth/logout", headers=headers).status_code == 403
        assert client.get("/auth/session").status_code == 200


def test_otp_bound_to_browser_and_single_use_concurrent(
    auth_factory, migrated_database
):
    factory, sender = auth_factory
    with factory() as issuer, factory() as stranger:
        headers, challenge = request_code(issuer)
        code = sender.messages[-1][1]
        assert verify(stranger, bootstrap(stranger), challenge, code).status_code == 400
        cookie = issuer.cookies.get("__Host-acenta-pre")
        barrier = threading.Barrier(2)

        def attempt(rival):
            barrier.wait(timeout=5)
            return verify(rival, headers, challenge, code).status_code

        with factory() as first, factory() as second:
            first.cookies.set("__Host-acenta-pre", cookie)
            second.cookies.set("__Host-acenta-pre", cookie)
            with ThreadPoolExecutor(max_workers=2) as pool:
                futures = [pool.submit(attempt, rival) for rival in (first, second)]
                statuses = [future.result(timeout=10) for future in futures]
        assert statuses.count(200) == 1
        assert all(status in {200, 400, 401} for status in statuses)
        with migrated_database.connect() as connection:
            assert (
                connection.execute(
                    text("SELECT count(*) FROM auth_identity")
                ).scalar_one()
                == 1
            )
            assert (
                connection.execute(
                    text("SELECT count(*) FROM auth_session")
                ).scalar_one()
                == 1
            )


def test_wrong_codes_exhaust_challenge_without_creating_identity(
    auth_factory, migrated_database
):
    factory, sender = auth_factory
    with factory() as client:
        headers, challenge = request_code(client)
        code = sender.messages[-1][1]
        wrong = "00000000" if code != "00000000" else "11111111"
        for _ in range(5):
            assert verify(client, headers, challenge, wrong).status_code == 400
        assert verify(client, headers, challenge, code).status_code == 400
        with migrated_database.connect() as connection:
            assert (
                connection.execute(
                    text("SELECT count(*) FROM auth_identity")
                ).scalar_one()
                == 0
            )


def test_expired_challenge_and_session_rejected(auth_factory, migrated_database):
    factory, sender = auth_factory
    with factory() as client:
        headers, challenge = request_code(client)
        with migrated_database.begin() as connection:
            connection.execute(
                text(
                    "UPDATE auth_email_challenge SET expires_at = now() - interval '1 second'"
                )
            )
        assert (
            verify(client, headers, challenge, sender.messages[-1][1]).status_code
            == 400
        )
    with factory() as client:
        session = login(client, sender, "fresh@example.test")
        with migrated_database.begin() as connection:
            connection.execute(
                text(
                    "UPDATE auth_session SET idle_expires_at = now() - interval '1 second'"
                )
            )
        assert client.get("/auth/session").status_code == 401
        assert write(client, session).status_code == 401


def test_email_limit_shared_across_app_instances_and_generic_response(auth_factory):
    factory, sender = auth_factory
    with factory() as a, factory() as b:
        ha = bootstrap(a)
        hb = bootstrap(b)
        first = a.post(
            "/auth/email/request", json={"email": "one@example.test"}, headers=ha
        )
        second = b.post(
            "/auth/email/request", json={"email": "one@example.test"}, headers=hb
        )
        assert first.status_code == second.status_code == 202
        assert set(first.json()) == set(second.json()) == {"challenge_id", "message"}
        assert first.json()["message"] == second.json()["message"]
        assert len(sender.messages) == 1
        assert (
            verify(
                b, hb, second.json()["challenge_id"], sender.messages[0][1]
            ).status_code
            == 400
        )


def test_google_subject_authority_never_autolinks_email(auth_factory):
    factory, sender = auth_factory

    def google(subject, email):
        with factory() as client:
            response = client.post(
                "/auth/google",
                json={"credential": f"{subject}|{email}"},
                headers=bootstrap(client),
            )
            assert response.status_code == 200
            return response.json()["principal_id"]

    first = google("subject-one", "shared@example.test")
    assert google("subject-one", "changed@example.test") == first
    assert google("subject-two", "shared@example.test") != first
    with factory() as client:
        assert login(client, sender, "shared@example.test")["principal_id"] != first


def test_cookies_secure_and_no_raw_credentials_persisted(
    auth_factory, migrated_database
):
    factory, sender = auth_factory
    with factory() as client:
        response = client.get("/auth/bootstrap")
        cookie = response.headers["set-cookie"].lower()
        for flag in ("secure", "httponly", "samesite=lax", "path=/"):
            assert flag in cookie
        assert "domain=" not in cookie
        login(client, sender)
        token = client.cookies.get("__Host-acenta-session")
        with migrated_database.connect() as connection:
            stored = connection.execute(
                text("SELECT token_hash FROM auth_session")
            ).scalar_one()
            mac = connection.execute(
                text("SELECT code_mac FROM auth_email_challenge")
            ).scalar_one()
        assert len(stored) == len(mac) == 64
        assert stored != token
        assert mac != sender.messages[-1][1]


def test_logout_wins_after_actor_resolution_before_write(
    auth_factory, monkeypatch, migrated_database
):
    from aulalista_api.materials import Materials

    factory, sender = auth_factory
    reached, release = threading.Event(), threading.Event()
    original = Materials.write

    def delayed(self, *args, **kwargs):
        reached.set()
        assert release.wait(timeout=10)
        return original(self, *args, **kwargs)

    with factory() as client, factory() as concurrent:
        session = login(client, sender)
        concurrent.cookies.set(
            "__Host-acenta-session", client.cookies.get("__Host-acenta-session")
        )
        monkeypatch.setattr(Materials, "write", delayed)
        with ThreadPoolExecutor(max_workers=1) as pool:
            pending = pool.submit(write, concurrent, session)
            try:
                assert reached.wait(timeout=5)
                assert (
                    client.post(
                        "/auth/logout",
                        headers={
                            "Origin": ORIGIN,
                            "X-CSRF-Token": session["csrf_token"],
                        },
                    ).status_code
                    == 204
                )
            finally:
                release.set()
            assert pending.result(timeout=10).status_code == 401
        with migrated_database.connect() as connection:
            assert (
                connection.execute(text("SELECT count(*) FROM source")).scalar_one()
                == 0
            )


def test_resend_invalidates_old_code(auth_factory, migrated_database):
    factory, sender = auth_factory
    with factory() as client:
        headers, old_challenge = request_code(client)
        old_code = sender.messages[-1][1]
        with migrated_database.begin() as connection:
            connection.execute(
                text(
                    "UPDATE auth_email_challenge SET expires_at = now() + interval '8 minutes'"
                )
            )
        response = client.post(
            "/auth/email/request", json={"email": "one@example.test"}, headers=headers
        )
        assert response.status_code == 202
        assert len(sender.messages) == 2
        assert verify(client, headers, old_challenge, old_code).status_code == 400
        new_challenge = response.json()["challenge_id"]
        assert (
            verify(client, headers, new_challenge, sender.messages[-1][1]).status_code
            == 200
        )


def test_pre_csrf_never_authorizes_authenticated_write(auth_factory):
    factory, sender = auth_factory
    with factory() as client:
        headers, challenge = request_code(client)
        response = verify(client, headers, challenge, sender.messages[-1][1])
        assert response.status_code == 200
        assert write(client, response.json(), headers=headers).status_code == 403


def test_login_rotates_and_revokes_existing_session(auth_factory):
    factory, sender = auth_factory
    with factory() as client, factory() as old_browser:
        first = login(client, sender)
        old_cookie = client.cookies.get("__Host-acenta-session")
        old_browser.cookies.set("__Host-acenta-session", old_cookie)
        second = login(client, sender, "second@example.test")
        assert first["principal_id"] != second["principal_id"]
        assert client.cookies.get("__Host-acenta-session") != old_cookie
        assert old_browser.get("/auth/session").status_code == 401
        assert write(old_browser, first).status_code == 401


def test_logout_waits_for_already_authorized_transaction(
    auth_factory, migrated_database, monkeypatch
):
    import time

    import aulalista_api.materials as materials

    factory, sender = auth_factory
    reached, release = threading.Event(), threading.Event()
    original = materials.authorize

    def hold_authorized(*args, **kwargs):
        result = original(*args, **kwargs)
        reached.set()
        assert release.wait(timeout=5)
        return result

    with factory() as writer, factory() as closer:
        session = login(writer, sender)
        closer.cookies.set(
            "__Host-acenta-session", writer.cookies.get("__Host-acenta-session")
        )
        monkeypatch.setattr(materials, "authorize", hold_authorized)
        with ThreadPoolExecutor(max_workers=2) as pool:
            saving = pool.submit(write, writer, session)
            closing = None
            try:
                assert reached.wait(timeout=2)
                closing = pool.submit(
                    closer.post,
                    "/auth/logout",
                    headers={"Origin": ORIGIN, "X-CSRF-Token": session["csrf_token"]},
                )
                deadline = time.monotonic() + 1.5
                while True:
                    with migrated_database.connect() as connection:
                        waiting = connection.execute(
                            text(
                                "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock' AND query LIKE '%auth_session%' "
                            )
                        ).scalar_one()
                    if waiting:
                        break
                    assert time.monotonic() < deadline
                    time.sleep(0.01)
                assert not closing.done()
            finally:
                release.set()
            assert saving.result(timeout=5).status_code == 201
            assert closing.result(timeout=5).status_code == 204
        assert writer.get("/auth/session").status_code == 401
        assert write(writer, session).status_code == 401


def test_verify_email_budget_is_shared_and_survives_resend(
    auth_factory, migrated_database
):
    factory, sender = auth_factory
    with factory() as first, factory() as second:
        headers, challenge = request_code(first)
        code = sender.messages[-1][1]
        wrong = "00000000" if code != "00000000" else "11111111"
        for _ in range(20):
            assert verify(first, headers, challenge, wrong).status_code == 400
        with migrated_database.begin() as connection:
            connection.execute(
                text(
                    "UPDATE auth_email_challenge SET expires_at = now() + interval '8 minutes'"
                )
            )
        new_headers, new_challenge = request_code(second)
        assert len(sender.messages) == 2
        assert (
            verify(
                second, new_headers, new_challenge, sender.messages[-1][1]
            ).status_code
            == 429
        )
        with migrated_database.connect() as connection:
            assert (
                connection.execute(
                    text("SELECT count(*) FROM auth_identity")
                ).scalar_one()
                == 0
            )


def test_request_ip_budget_cannot_be_bypassed_by_forwarded_for(auth_factory):
    factory, sender = auth_factory
    with factory() as client:
        headers = bootstrap(client)
        for index in range(21):
            response = client.post(
                "/auth/email/request",
                json={"email": f"synthetic-{index}@example.test"},
                headers={**headers, "X-Forwarded-For": f"192.0.2.{index}"},
            )
            assert response.status_code == (202 if index < 20 else 429)
        assert len(sender.messages) == 20


def test_google_pre_session_replay_denied(auth_factory):
    factory, _ = auth_factory
    with factory() as client, factory() as replay:
        headers = bootstrap(client)
        replay.cookies.set("__Host-acenta-pre", client.cookies.get("__Host-acenta-pre"))
        body = {"credential": "same-subject|one@example.test"}
        assert (
            client.post("/auth/google", json=body, headers=headers).status_code == 200
        )
        assert (
            replay.post("/auth/google", json=body, headers=headers).status_code == 401
        )


def test_google_concurrent_provisioning_creates_one_identity_and_scope(
    auth_factory, migrated_database
):
    factory, _ = auth_factory
    barrier = threading.Barrier(2)

    def login_google(client, headers):
        barrier.wait(timeout=5)
        response = client.post(
            "/auth/google",
            json={"credential": "same-subject|one@example.test"},
            headers=headers,
        )
        assert response.status_code == 200
        return response.json()

    # Only provisioning is raced. Setup failures remain direct and actionable.
    with factory() as first, factory() as second:
        first_headers, second_headers = bootstrap(first), bootstrap(second)
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [
                pool.submit(login_google, first, first_headers),
                pool.submit(login_google, second, second_headers),
            ]
            failures = [future.exception(timeout=10) for future in futures]
            failures = [error for error in failures if error is not None]
            if failures:
                raise ExceptionGroup("Concurrent Google login failed", failures)
            results = [future.result() for future in futures]
    assert results[0]["principal_id"] == results[1]["principal_id"]
    assert results[0]["scope_id"] == results[1]["scope_id"]
    with migrated_database.connect() as connection:
        assert (
            connection.execute(text("SELECT count(*) FROM auth_identity")).scalar_one()
            == 1
        )
        assert (
            connection.execute(
                text(
                    "SELECT count(*) FROM personal_scope WHERE owner_principal_id = :actor"
                ),
                {"actor": results[0]["principal_id"]},
            ).scalar_one()
            == 1
        )


def test_session_polling_does_not_extend_idle_deadline(auth_factory, migrated_database):
    factory, sender = auth_factory
    with factory() as client:
        session = login(client, sender)
        with migrated_database.begin() as connection:
            connection.execute(
                text(
                    "UPDATE auth_session SET idle_expires_at = now() + interval '1 minute'"
                )
            )
            before = connection.execute(
                text("SELECT idle_expires_at FROM auth_session")
            ).scalar_one()
        for _ in range(3):
            assert client.get("/auth/session").status_code == 200
        with migrated_database.connect() as connection:
            assert (
                connection.execute(
                    text("SELECT idle_expires_at FROM auth_session")
                ).scalar_one()
                == before
            )
        assert write(client, session).status_code == 201
        with migrated_database.connect() as connection:
            assert (
                connection.execute(
                    text("SELECT idle_expires_at FROM auth_session")
                ).scalar_one()
                > before
            )


def test_late_otp_request_keeps_full_ten_minute_window(auth_factory, monkeypatch):
    from datetime import UTC, datetime, timedelta

    import aulalista_api.auth as authentication

    factory, sender = auth_factory
    instant = datetime.now(UTC)
    monkeypatch.setattr(authentication, "now", lambda: instant)
    with factory() as client:
        headers = bootstrap(client)
        instant += timedelta(minutes=9)
        response = client.post(
            "/auth/email/request", json={"email": "late@example.test"}, headers=headers
        )
        assert response.status_code == 202
        refreshed = response.headers.get("set-cookie", "").lower()
        assert "__host-acenta-pre=" in refreshed
        assert "max-age=600" in refreshed
        instant += timedelta(minutes=2)
        assert (
            verify(
                client,
                headers,
                response.json()["challenge_id"],
                sender.messages[-1][1],
            ).status_code
            == 200
        )


def test_failed_session_commit_rolls_back_identity_and_otp_consumption(
    auth_factory, migrated_database
):
    factory, sender = auth_factory
    with factory() as client:
        headers, challenge = request_code(client)
        code = sender.messages[-1][1]
        with migrated_database.begin() as connection:
            connection.execute(
                text("""
                CREATE FUNCTION fail_synthetic_auth_commit() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN RAISE EXCEPTION 'synthetic auth commit failure'; END $$;
                CREATE CONSTRAINT TRIGGER synthetic_auth_commit_failure
                AFTER INSERT ON auth_session DEFERRABLE INITIALLY DEFERRED
                FOR EACH ROW EXECUTE FUNCTION fail_synthetic_auth_commit();
            """)
            )
        response = verify(client, headers, challenge, code)
        assert response.status_code == 503
        assert response.json() == {"detail": "unavailable"}
        with migrated_database.begin() as connection:
            assert (
                connection.execute(
                    text("SELECT count(*) FROM auth_identity")
                ).scalar_one()
                == 0
            )
            assert (
                connection.execute(
                    text("SELECT count(*) FROM auth_session")
                ).scalar_one()
                == 0
            )
            assert (
                connection.execute(
                    text("SELECT consumed FROM auth_email_challenge")
                ).scalar_one()
                is False
            )
            connection.execute(
                text("DROP TRIGGER synthetic_auth_commit_failure ON auth_session")
            )
        assert verify(client, headers, challenge, code).status_code == 200


def test_public_auth_budget_commits_rejections_and_preserves_session_routes(
    auth_factory, monkeypatch
):
    import aulalista_api.auth as auth_module

    fixed_now = auth_module.now()
    monkeypatch.setattr(auth_module, "now", lambda: fixed_now)
    monkeypatch.setattr(auth_module, "PUBLIC_AUTH_LIMIT_PER_MINUTE", 3)
    factory, _ = auth_factory
    with factory() as client:
        # Invalid CSRF still consumes the shared ceiling; no verifier is reached.
        for _ in range(3):
            assert client.post("/auth/google", json={}).status_code == 403
        assert client.get("/auth/bootstrap").status_code == 429
        assert client.get("/health/live").status_code == 200
        assert client.get("/auth/session").status_code == 401
        assert client.post("/auth/logout").status_code == 401
    with factory() as restarted:
        assert restarted.get("/auth/bootstrap").status_code == 429


def test_global_budget_atomic_across_app_instances(auth_factory, monkeypatch):
    import aulalista_api.auth as auth_module
    from aulalista_api.auth import AuthError

    fixed_now = auth_module.now()
    monkeypatch.setattr(auth_module, "now", lambda: fixed_now)
    monkeypatch.setattr(auth_module, "PUBLIC_AUTH_LIMIT_PER_MINUTE", 7)
    factory, _ = auth_factory
    with factory() as first, factory() as second:

        def reserve(index):
            app = first.app if index % 2 else second.app
            try:
                app.state.auth.reserve_public_budget()
                return 200
            except AuthError as error:
                return error.status

        with ThreadPoolExecutor(max_workers=8) as executor:
            statuses = list(executor.map(reserve, range(16)))
        assert statuses.count(200) == 7
        assert statuses.count(429) == 9


def test_recovery_context_is_stable_per_login_nullable_and_not_authority(
    auth_factory, runtime_database
):
    from uuid import UUID

    factory, sender = auth_factory
    with factory() as client:
        first = login(client, sender, "recovery-a@example.test")
        context = first["recovery_context_id"]
        assert str(UUID(context)) == context
        assert client.get("/auth/session").json()["recovery_context_id"] == context
        assert client.get("/auth/session").json()["recovery_context_id"] == context
        with factory() as anonymous:
            assert (
                anonymous.get(
                    "/auth/session", headers={"X-Recovery-Context": context}
                ).status_code
                == 401
            )
            assert (
                anonymous.get(
                    "/auth/session", params={"recovery_context_id": context}
                ).status_code
                == 401
            )
            assert (
                anonymous.get(
                    f"/scopes/{first['scope_id']}/plannings",
                    headers={"Authorization": f"Bearer {context}"},
                ).status_code
                == 401
            )
        with factory() as other:
            second = login(other, sender, "recovery-b@example.test")
            assert second["recovery_context_id"] != context
            assert (
                other.get(
                    "/auth/session", headers={"X-Recovery-Context": context}
                ).json()["principal_id"]
                == second["principal_id"]
            )
        with runtime_database.connect() as connection:
            assert (
                connection.execute(
                    text(
                        "SELECT has_column_privilege(current_user, 'auth_session', 'recovery_context_id', 'UPDATE')"
                    )
                ).scalar_one()
                is False
            )


def test_independent_recovery_migration_preserves_legacy_session(empty_database):
    """An older application can keep inserting sessions without the new field."""
    config = Config("alembic.ini")
    command.upgrade(config, "0005_auth")
    principal_id, scope_id = uuid4(), uuid4()
    with empty_database.begin() as connection:
        connection.execute(
            text("INSERT INTO principal (id) VALUES (:id)"), {"id": principal_id}
        )
        connection.execute(
            text(
                "INSERT INTO personal_scope (id, owner_principal_id) "
                "VALUES (:id, :owner)"
            ),
            {"id": scope_id, "owner": principal_id},
        )
        connection.execute(
            text(
                "INSERT INTO auth_session "
                "(token_hash, principal_id, expires_at, idle_expires_at, revoked) "
                "VALUES (:hash, :principal, now() + interval '24 hours', "
                "now() + interval '2 hours', false)"
            ),
            {"hash": "1" * 64, "principal": principal_id},
        )
    command.upgrade(config, "head")
    command.upgrade(config, "head")
    columns = {
        c["name"]: c for c in inspect(empty_database).get_columns("auth_session")
    }
    assert columns["recovery_context_id"]["nullable"]
    assert columns["recovery_context_id"]["default"] is None
    assert not any(
        "recovery_context_id" in index["column_names"]
        for index in inspect(empty_database).get_indexes("auth_session")
    )
    with empty_database.connect() as connection:
        assert (
            connection.execute(
                text("SELECT recovery_context_id FROM auth_session")
            ).scalar_one()
            is None
        )
    assert schema_is_ready(empty_database)
    command.downgrade(config, "0005_auth")
    assert not schema_is_ready(empty_database)
    with empty_database.connect() as connection:
        assert (
            connection.execute(text("SELECT count(*) FROM auth_session")).scalar_one()
            == 1
        )
        assert (
            connection.execute(text("SELECT id FROM principal")).scalar_one()
            == principal_id
        )
        assert (
            connection.execute(text("SELECT id FROM personal_scope")).scalar_one()
            == scope_id
        )
    command.upgrade(config, "head")
    with empty_database.connect() as connection:
        assert (
            connection.execute(
                text("SELECT version_num FROM alembic_version")
            ).scalar_one()
            == SCHEMA_REVISION
        )
        assert (
            connection.execute(
                text("SELECT recovery_context_id FROM auth_session")
            ).scalar_one()
            is None
        )


def test_independent_context_is_neither_cookie_nor_csrf_nor_scope_authority(
    auth_factory,
):
    factory, sender = auth_factory
    with factory() as owner, factory() as other, factory() as anonymous:
        session = login(owner, sender, "recovery-owner@example.test")
        other_session = login(other, sender, "recovery-other@example.test")
        context = session["recovery_context_id"]
        assert UUID(context).version == 4
        assert context != other_session["recovery_context_id"]
        saved = write(owner, session)
        assert saved.status_code == 201
        path = f"/scopes/{session['scope_id']}/sources/{saved.json()['source_id']}/versions/1"
        assert (
            anonymous.get(
                path,
                headers={
                    "Authorization": f"Bearer {context}",
                    "X-Recovery-Context-Id": context,
                },
            ).status_code
            == 401
        )
        anonymous.cookies.set("__Host-acenta-session", context)
        assert anonymous.get("/auth/session").status_code == 401
        assert anonymous.get(path).status_code == 401
        assert (
            other.get(
                path,
                params={"recovery_context_id": context},
                headers={"X-Recovery-Context-Id": context},
            ).status_code
            == 404
        )
        assert (
            write(
                owner, session, headers={"Origin": ORIGIN, "X-CSRF-Token": context}
            ).status_code
            == 403
        )
        assert owner.get(path).status_code == 200


def test_independent_context_stays_stable_without_idle_write_and_runtime_cannot_update(
    auth_factory, migrated_database, runtime_database, monkeypatch
):
    import aulalista_api.auth as authentication

    factory, sender = auth_factory
    instant = authentication.now()
    monkeypatch.setattr(authentication, "now", lambda: instant)
    with factory() as client:
        session = login(client, sender, "context-stability@example.test")
        with migrated_database.connect() as connection:
            before = connection.execute(
                text(
                    "SELECT recovery_context_id, expires_at, idle_expires_at FROM auth_session"
                )
            ).one()
        instant += timedelta(minutes=20)
        for _ in range(3):
            response = client.get("/auth/session")
            assert response.status_code == 200
            assert (
                response.json()["recovery_context_id"] == session["recovery_context_id"]
            )
        with migrated_database.connect() as connection:
            after = connection.execute(
                text(
                    "SELECT recovery_context_id, expires_at, idle_expires_at FROM auth_session"
                )
            ).one()
        assert before == after
        with (
            pytest.raises(DBAPIError) as failure,
            runtime_database.begin() as connection,
        ):
            connection.execute(
                text("UPDATE auth_session SET recovery_context_id = :id"),
                {"id": uuid4()},
            )
        assert failure.value.orig.sqlstate == "42501"
        with migrated_database.begin() as connection:
            connection.execute(
                text("UPDATE auth_session SET recovery_context_id = NULL")
            )
        response = client.get("/auth/session")
        assert response.status_code == 200
        assert response.json()["recovery_context_id"] is None
        assert write(client, response.json()).status_code == 201


def test_session_email_isolation_and_no_store_across_accounts(auth_factory):
    factory, sender = auth_factory
    with factory() as first, factory() as second:
        login(first, sender, "docente-a@example.test")
        login(second, sender, "docente-b@example.test")

        first_session = first.get("/auth/session")
        second_session = second.get("/auth/session")

        assert first_session.status_code == 200
        assert second_session.status_code == 200
        assert first_session.headers["cache-control"] == "no-store"
        assert second_session.headers["cache-control"] == "no-store"
        assert first_session.json()["email"] == "docente-a@example.test"
        assert second_session.json()["email"] == "docente-b@example.test"
        assert (
            first_session.json()["principal_id"]
            != second_session.json()["principal_id"]
        )


def test_session_email_deterministic_tie_breaker_for_multiple_identities(
    auth_factory, migrated_database
):
    factory, sender = auth_factory
    with factory() as client:
        session = login(client, sender, "zeta@example.test")
        principal_id = UUID(session["principal_id"])

        # 1. Verified identity beats unverified identity regardless of issuer/email order.
        with migrated_database.begin() as connection:
            connection.execute(
                text(
                    "UPDATE auth_identity SET email_verified = false "
                    "WHERE principal_id = :principal_id"
                ),
                {"principal_id": principal_id},
            )
            connection.execute(
                text(
                    "INSERT INTO auth_identity "
                    "(id, issuer, subject, principal_id, email, email_verified) "
                    "VALUES (:id, :issuer, :subject, :principal_id, :email, :verified)"
                ),
                {
                    "id": uuid4(),
                    "issuer": "z-issuer",
                    "subject": "sub-verified-z",
                    "principal_id": principal_id,
                    "email": "verified-z@example.test",
                    "verified": True,
                },
            )
        response = client.get("/auth/session")
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        assert response.json()["email"] == "verified-z@example.test"

        # 2. Among verified identities, lexicographically smaller issuer wins.
        with migrated_database.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO auth_identity "
                    "(id, issuer, subject, principal_id, email, email_verified) "
                    "VALUES (:id, :issuer, :subject, :principal_id, :email, :verified)"
                ),
                {
                    "id": uuid4(),
                    "issuer": "a-issuer",
                    "subject": "sub-verified-a-1",
                    "principal_id": principal_id,
                    "email": "zzz@example.test",
                    "verified": True,
                },
            )
        response = client.get("/auth/session")
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        assert response.json()["email"] == "zzz@example.test"

        # 3. With the same verified flag and issuer, lexicographically smaller email wins.
        with migrated_database.begin() as connection:
            connection.execute(
                text(
                    "INSERT INTO auth_identity "
                    "(id, issuer, subject, principal_id, email, email_verified) "
                    "VALUES (:id, :issuer, :subject, :principal_id, :email, :verified)"
                ),
                {
                    "id": uuid4(),
                    "issuer": "a-issuer",
                    "subject": "sub-verified-a-2",
                    "principal_id": principal_id,
                    "email": "aaa@example.test",
                    "verified": True,
                },
            )
        response = client.get("/auth/session")
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        assert response.json()["email"] == "aaa@example.test"


def test_session_email_returns_none_when_blank_or_missing_identity(
    auth_factory, migrated_database
):
    factory, sender = auth_factory
    with factory() as client:
        session = login(client, sender, "blank@example.test")
        principal_id = UUID(session["principal_id"])

        for blank_value in ("   ", ""):
            with migrated_database.begin() as connection:
                connection.execute(
                    text(
                        "UPDATE auth_identity SET email = :email "
                        "WHERE principal_id = :principal_id"
                    ),
                    {"email": blank_value, "principal_id": principal_id},
                )
            response = client.get("/auth/session")
            assert response.status_code == 200
            assert response.headers["cache-control"] == "no-store"
            assert response.json()["email"] is None

        with migrated_database.begin() as connection:
            connection.execute(
                text("DELETE FROM auth_identity WHERE principal_id = :principal_id"),
                {"principal_id": principal_id},
            )
        response = client.get("/auth/session")
        assert response.status_code == 200
        assert response.headers["cache-control"] == "no-store"
        assert response.json()["email"] is None
