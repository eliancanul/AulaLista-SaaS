"""Pruebas en PostgreSQL real para el cierre de cuenta sobre datos de grupos (spec 0018, #191)."""

from __future__ import annotations

import base64
import threading
from concurrent.futures import ThreadPoolExecutor
from concurrent.futures import TimeoutError as FutureTimeoutError
from uuid import UUID, uuid4

from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session

from aulalista_api.account import ACCOUNT_CLOSE_CONFIRMATION
from aulalista_api.app import create_app
from aulalista_api.database import PersonalScope, Principal
from aulalista_api.material_routes import require_actor
from aulalista_api.school_groups import _lock_scope

SCOPED_GROUP_TABLES: tuple[str, ...] = (
    "school",
    "class_group",
    "group_subject",
    "workspace_selection",
    "group_school_year",
    "group_period",
    "group_non_class_day",
    "student",
    "student_sensitive",
    "attendance_mark",
    "attendance_day_closed",
    "participation",
    "behavior_note",
    "group_annex",
    "annex_mark",
    "custom_content",
    "instrument",
    "instrument_item",
    "grade",
    "planning_attachment",
    "student_period_comment",
    "ficha_moment",
    "rezago_report",
    "group_operation",
    "group_change",
    "teacher_school_spaces",
)


def _seed_user(engine) -> tuple[UUID, UUID]:
    with Session(engine) as db:
        principal = Principal(id=uuid4())
        db.add(principal)
        db.flush()
        scope = PersonalScope(id=uuid4(), owner_principal_id=principal.id)
        db.add(scope)
        db.commit()
        return principal.id, scope.id


def _op_headers() -> dict[str, str]:
    return {"Idempotency-Key": str(uuid4())}


def _populate_full_scope(
    client: TestClient, scope_id: UUID, label: str
) -> dict[str, str]:
    """Llena todas las tablas de la spec 0018 para el ámbito mediante las rutas HTTP reales."""
    sc_res = client.post(
        f"/scopes/{scope_id}/schools",
        json={"name": f"Escuela {label}", "shift": "Matutino"},
        headers=_op_headers(),
    )
    assert sc_res.status_code == 201, sc_res.text
    school_id = sc_res.json()["id"]

    grp_res = client.post(
        f"/scopes/{scope_id}/groups",
        json={
            "school_id": school_id,
            "grade": "4.º A",
            "name": label,
            "subjects": ["Español", "Matemáticas"],
            "start_on": "2026-08-31",
            "end_on": "2027-07-16",
        },
        headers=_op_headers(),
    )
    assert grp_res.status_code == 201, grp_res.text
    group_id = grp_res.json()["id"]
    subject_id = grp_res.json()["subjects"][0]["id"]

    sel_res = client.put(
        f"/scopes/{scope_id}/workspace-selection",
        json={
            "group_id": group_id,
            "subject_id": subject_id,
            "agent_mode": "orchestrator",
        },
    )
    assert sel_res.status_code == 200, sel_res.text

    student_id = str(uuid4())
    annex_id = str(uuid4())
    note_id = str(uuid4())
    content_id = str(uuid4())
    inst_id = str(uuid4())
    attach_id = str(uuid4())

    ops_res = client.post(
        f"/scopes/{scope_id}/groups/{group_id}/operations",
        json={
            "steps": [
                {
                    "type": "period.set",
                    "n": 1,
                    "start_on": "2026-08-31",
                    "end_on": "2026-11-27",
                    "expected_revision": 0,
                },
                {
                    "type": "non_class_day.set",
                    "date": "2026-09-16",
                    "reason": "holiday",
                    "label": "Independencia",
                    "expected_revision": 0,
                },
                {
                    "type": "student.add",
                    "id": student_id,
                    "name": f"Alumna {label}",
                    "joined_on": "2026-08-31",
                    "sex": "F",
                    "usaer_bap": "Seguimiento privado de prueba",
                },
                {
                    "type": "attendance.set",
                    "student_id": student_id,
                    "date": "2026-09-01",
                    "status": "absent",
                    "expected_revision": 0,
                },
                {"type": "attendance.close", "date": "2026-09-01"},
                {
                    "type": "participation.bump",
                    "student_id": student_id,
                    "date": "2026-09-02",
                    "delta": 1,
                },
                {
                    "type": "behavior.add",
                    "id": note_id,
                    "student_id": student_id,
                    "date": "2026-09-02",
                    "note": "Nota sintética de conducta.",
                },
                {
                    "type": "annex.add",
                    "id": annex_id,
                    "date": "2026-09-02",
                    "title": "Anexo 1",
                    "subject": "Español",
                    "project": "Proyecto sintético",
                },
                {
                    "type": "annex.mark",
                    "annex_id": annex_id,
                    "student_id": student_id,
                    "done": True,
                    "note": "",
                    "expected_revision": 0,
                },
                {
                    "type": "content.add",
                    "id": content_id,
                    "field": "lenguajes",
                    "title": "Contenido propio sintético",
                },
                {
                    "type": "instrument.create",
                    "id": inst_id,
                    "kind": "rubric",
                    "title": "Rúbrica sintética",
                    "project": "Proyecto sintético",
                },
                {
                    "type": "instrument.toggle_content",
                    "instrument_id": inst_id,
                    "content_key": f"custom:{content_id}",
                },
                {
                    "type": "grade.set",
                    "instrument_id": inst_id,
                    "student_id": student_id,
                    "content_key": f"custom:{content_id}",
                    "score": 4,
                    "date": "2026-09-02",
                    "expected_revision": 0,
                },
                {
                    "type": "attachment.add",
                    "id": attach_id,
                    "month": "2026-09",
                    "title": "Planeación septiembre",
                    "url": "https://drive.google.com/file/d/ejemplo-septiembre",
                },
                {
                    "type": "comment.save",
                    "student_id": student_id,
                    "period_n": 1,
                    "body": "Comentario sintético.",
                    "expected_revision": 0,
                },
                {
                    "type": "ficha.set",
                    "moment": "m1",
                    "field": "strengths",
                    "value": "Fortaleza sintética.",
                    "expected_revision": 0,
                },
                {
                    "type": "rezago.set",
                    "period_key": "septiembre",
                    "field": "calculoMental",
                    "value": "Seguimiento sintético.",
                    "expected_revision": 0,
                },
            ]
        },
        headers=_op_headers(),
    )
    assert ops_res.status_code == 201, ops_res.text
    return {"school_id": school_id, "group_id": group_id, "student_id": student_id}


def _scope_row_counts(engine, scope_id: UUID) -> dict[str, int]:
    counts: dict[str, int] = {}
    with engine.connect() as conn:
        for table in SCOPED_GROUP_TABLES:
            counts[table] = int(
                conn.execute(
                    text(f"SELECT count(*) FROM {table} WHERE scope_id = :s"),
                    {"s": scope_id},
                ).scalar_one()
            )
    return counts


def test_close_account_purges_all_scope_group_rows_and_isolates_other_scope(
    migrated_database, runtime_database
):
    p_a, s_a = _seed_user(runtime_database)
    p_b, s_b = _seed_user(runtime_database)

    # Sembramos también una fila heredada en teacher_school_spaces para probar su purga.
    with migrated_database.begin() as conn:
        for sid in (s_a, s_b):
            conn.execute(
                text(
                    "INSERT INTO teacher_school_spaces (scope_id, payload) "
                    "VALUES (:s, '{}'::jsonb)"
                ),
                {"s": sid},
            )

    app = create_app()
    active_actor = {"id": p_a}
    app.dependency_overrides[require_actor] = lambda: active_actor["id"]

    with TestClient(app) as client:
        _populate_full_scope(client, s_a, "A")
        active_actor["id"] = p_b
        _populate_full_scope(client, s_b, "B")

        # Confirmamos que ambos ámbitos tienen filas en TODAS las 26 tablas (vivas + historial + legado)
        counts_a_before = _scope_row_counts(migrated_database, s_a)
        counts_b_before = _scope_row_counts(migrated_database, s_b)
        for table in SCOPED_GROUP_TABLES:
            assert counts_a_before[table] >= 1, f"Falta semilla en {table} (A)"
            assert counts_b_before[table] >= 1, f"Falta semilla en {table} (B)"

        # 1. Actor B no puede cerrar el ámbito A (404 igual que inexistente)
        cross = client.post(
            f"/scopes/{s_a}/account/close",
            json={"confirm": ACCOUNT_CLOSE_CONFIRMATION},
        )
        missing = client.post(
            f"/scopes/{uuid4()}/account/close",
            json={"confirm": ACCOUNT_CLOSE_CONFIRMATION},
        )
        assert cross.status_code == 404
        assert missing.status_code == 404
        assert cross.json() == missing.json()

        # 2. Confirmación vacía o incorrecta rechazada con 422 confirmation_required
        active_actor["id"] = p_a
        no_body = client.post(f"/scopes/{s_a}/account/close")
        assert no_body.status_code == 422
        assert no_body.json()["detail"] == "confirmation_required"

        bad_confirm = client.post(
            f"/scopes/{s_a}/account/close",
            json={"confirm": "cerrar cuenta"},
        )
        assert bad_confirm.status_code == 422
        assert bad_confirm.json()["detail"] == "confirmation_required"

        padded_confirm = client.post(
            f"/scopes/{s_a}/account/close",
            json={"confirm": f" {ACCOUNT_CLOSE_CONFIRMATION} "},
        )
        assert padded_confirm.status_code == 422
        assert padded_confirm.json()["detail"] == "confirmation_required"
        assert _scope_row_counts(migrated_database, s_a) == counts_a_before

        # 3. Cierre confirmado purga TODAS las tablas del ámbito A
        closed = client.post(
            f"/scopes/{s_a}/account/close",
            json={"confirm": ACCOUNT_CLOSE_CONFIRMATION},
        )
        assert closed.status_code == 200, closed.text
        assert closed.headers["cache-control"] == "no-store"
        assert closed.json() == {
            "scope_id": str(s_a),
            "deleted_groups": 1,
            "purged_group_data": True,
        }

        # Cero filas en TODAS las 26 tablas del ámbito A
        counts_a_after = _scope_row_counts(migrated_database, s_a)
        assert all(c == 0 for c in counts_a_after.values()), counts_a_after

        # El ámbito B permanece completamente intacto
        assert _scope_row_counts(migrated_database, s_b) == counts_b_before

        # 4. Repetir el cierre sobre ámbito ya vacío es idempotente (0 grupos)
        again = client.post(
            f"/scopes/{s_a}/account/close",
            json={"confirm": ACCOUNT_CLOSE_CONFIRMATION},
        )
        assert again.status_code == 200
        assert again.json()["deleted_groups"] == 0


class _CapturingSender:
    def __init__(self) -> None:
        self.messages: list[tuple[str, str]] = []
        self.lock = threading.Lock()

    def send_code(self, email: str, code: str) -> None:
        with self.lock:
            self.messages.append((email, code))


def test_close_account_fails_closed_without_session_and_enforces_csrf(
    runtime_database, monkeypatch
):
    _, s_a = _seed_user(runtime_database)

    # Sin configuración auth -> 401 cerrado
    app_no_auth = create_app()
    with TestClient(app_no_auth) as client:
        res = client.post(
            f"/scopes/{s_a}/account/close",
            json={"confirm": ACCOUNT_CLOSE_CONFIRMATION},
        )
        assert res.status_code == 401

    # Con auth configurada, sin sesión -> 401
    origin = "https://app.example.test"
    monkeypatch.setenv("AULALISTA_AUTH_ORIGIN", origin)
    monkeypatch.setenv(
        "AULALISTA_AUTH_HMAC_KEY",
        base64.urlsafe_b64encode(b"x" * 32).decode("ascii"),
    )
    sender = _CapturingSender()
    app_auth = create_app()
    app_auth.state.auth.sender = sender
    assert not app_auth.dependency_overrides

    with TestClient(app_auth, base_url=origin) as client:
        res = client.post(
            f"/scopes/{s_a}/account/close",
            json={"confirm": ACCOUNT_CLOSE_CONFIRMATION},
            headers={"Origin": origin},
        )
        assert res.status_code == 401

        # Inicio de sesión real con cookie de sesión válida y token CSRF real
        boot = client.get("/auth/bootstrap")
        assert boot.status_code == 200
        pre_headers = {"Origin": origin, "X-CSRF-Token": boot.json()["csrf_token"]}
        req = client.post(
            "/auth/email/request",
            json={"email": "docente-cierre@example.test"},
            headers=pre_headers,
        )
        assert req.status_code == 202
        verified = client.post(
            "/auth/email/verify",
            json={
                "challenge_id": req.json()["challenge_id"],
                "code": sender.messages[-1][1],
            },
            headers=pre_headers,
        )
        assert verified.status_code == 200
        session_doc = verified.json()
        real_scope = session_doc["scope_id"]
        csrf_token = session_doc["csrf_token"]

        # Sesión válida sin Origin o con Origin inválido -> 403 csrf_failed
        for bad_headers in (
            {},
            {"X-CSRF-Token": csrf_token},
            {"Origin": "https://attacker.example", "X-CSRF-Token": csrf_token},
            {"Origin": origin},
            {"Origin": origin, "X-CSRF-Token": "invalid-csrf-token"},
        ):
            denied = client.post(
                f"/scopes/{real_scope}/account/close",
                json={"confirm": ACCOUNT_CLOSE_CONFIRMATION},
                headers=bad_headers,
            )
            assert denied.status_code == 403, (bad_headers, denied.text)
            assert denied.json()["detail"] == "csrf_failed"

        # Con Origin y X-CSRF-Token válidos sí procede (200)
        allowed = client.post(
            f"/scopes/{real_scope}/account/close",
            json={"confirm": ACCOUNT_CLOSE_CONFIRMATION},
            headers={"Origin": origin, "X-CSRF-Token": csrf_token},
        )
        assert allowed.status_code == 200, allowed.text
        assert allowed.json()["purged_group_data"] is True


def test_close_account_race_with_concurrent_operation_leaves_zero_rows(
    migrated_database, runtime_database
):
    p_a, s_a = _seed_user(runtime_database)
    app = create_app()
    app.dependency_overrides[require_actor] = lambda: p_a

    with TestClient(app) as client:
        seeded = _populate_full_scope(client, s_a, "Race")
        group_id = seeded["group_id"]
        student_id = seeded["student_id"]

    def run_close() -> int:
        with TestClient(app) as c:
            r = c.post(
                f"/scopes/{s_a}/account/close",
                json={"confirm": ACCOUNT_CLOSE_CONFIRMATION},
            )
            return r.status_code

    def run_op() -> int:
        with TestClient(app) as c:
            r = c.post(
                f"/scopes/{s_a}/groups/{group_id}/operations",
                json={
                    "steps": [
                        {
                            "type": "participation.bump",
                            "student_id": student_id,
                            "date": "2026-09-02",
                            "delta": 1,
                        }
                    ]
                },
                headers=_op_headers(),
            )
            return r.status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        f_close = pool.submit(run_close)
        f_op = pool.submit(run_op)
        close_status = f_close.result()
        op_status = f_op.result()

    assert close_status == 200
    assert op_status in (201, 404)
    counts_after = _scope_row_counts(migrated_database, s_a)
    assert all(c == 0 for c in counts_after.values()), counts_after


def test_close_account_serializes_with_concurrent_create_school_and_group(
    migrated_database, runtime_database
):
    p_a, s_a = _seed_user(runtime_database)
    app = create_app()
    app.dependency_overrides[require_actor] = lambda: p_a

    with TestClient(app) as client:
        seeded = _populate_full_scope(client, s_a, "Lock")
        school_id = seeded["school_id"]

    # 1. Prueba determinista del advisory lock `_lock_scope`: mientras otra transacción
    #    retiene el candado del ámbito (como POST /schools o POST /groups),
    #    `close_account_groups` debe esperar y no purgar en paralelo.
    with Session(runtime_database) as lock_session:
        _lock_scope(lock_session, s_a)
        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(
                lambda: TestClient(app).post(
                    f"/scopes/{s_a}/account/close",
                    json={"confirm": ACCOUNT_CLOSE_CONFIRMATION},
                )
            )
            try:
                future.result(timeout=0.35)
                raise AssertionError(
                    "close_account_groups no esperó el candado _lock_scope"
                )
            except FutureTimeoutError:
                pass
            lock_session.commit()
            res = future.result(timeout=5)
            assert res.status_code == 200, res.text

    # 2. Carrera real concurrente entre `close_account_groups`, `POST /schools` y `POST /groups`
    with TestClient(app) as client:
        seeded_2 = _populate_full_scope(client, s_a, "Race2")
        school_id = seeded_2["school_id"]

    def run_close() -> int:
        with TestClient(app) as c:
            return c.post(
                f"/scopes/{s_a}/account/close",
                json={"confirm": ACCOUNT_CLOSE_CONFIRMATION},
            ).status_code

    def run_create_school() -> int:
        with TestClient(app) as c:
            return c.post(
                f"/scopes/{s_a}/schools",
                json={"name": "Escuela Concurrente", "shift": "Vespertino"},
                headers=_op_headers(),
            ).status_code

    def run_create_group() -> int:
        with TestClient(app) as c:
            return c.post(
                f"/scopes/{s_a}/groups",
                json={
                    "school_id": school_id,
                    "grade": "6.º B",
                    "name": "",
                    "subjects": ["Español"],
                },
                headers=_op_headers(),
            ).status_code

    with ThreadPoolExecutor(max_workers=3) as pool:
        f_close = pool.submit(run_close)
        f_school = pool.submit(run_create_school)
        f_group = pool.submit(run_create_group)
        close_code = f_close.result()
        school_code = f_school.result()
        group_code = f_group.result()

    assert close_code == 200
    assert school_code == 201
    assert group_code in (201, 404)
    # La escuela sembrada antes del cierre nunca queda huérfana ni parcialmente borrada.
    with migrated_database.connect() as conn:
        old_school_left = conn.execute(
            text("SELECT count(*) FROM school WHERE id = :id"),
            {"id": UUID(school_id)},
        ).scalar_one()
        assert old_school_left == 0
