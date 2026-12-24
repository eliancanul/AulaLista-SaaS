"""Documento del grupo y operaciones base (spec 0018, issue #181).

Todo corre contra PostgreSQL real con el rol runtime sin privilegios de dueño.
"""

from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from test_auth_integration import ORIGIN, login
from test_auth_integration import auth_factory as auth_factory

from aulalista_api import group_operations as go_mod
from aulalista_api.app import create_app
from aulalista_api.group_operations import (
    MAX_STUDENTS_PER_GROUP,
    MEXICO_TZ,
    GroupOperationsService,
    OperationsRequest,
)
from aulalista_api.material_routes import require_actor
from aulalista_api.materials import MaterialError
from aulalista_api.school_groups import (
    GroupCreate,
    SchoolCreate,
    SchoolGroupConflict,
    SchoolGroupsService,
)


def _key():
    return {"Idempotency-Key": str(uuid4())}


def _count(engine, table: str, scope) -> int:
    with engine.connect() as db:
        return db.execute(
            text(f"SELECT count(*) FROM {table} WHERE scope_id = :s"), {"s": scope}
        ).scalar_one()


def _make_group_with_year(
    engine,
    actor,
    scope,
    *,
    start_on: date | None = date(2026, 8, 31),
    end_on: date | None = date(2027, 7, 16),
    school: str = "Escuela Sintética",
    grade: str = "4.º A",
) -> dict:
    svc = SchoolGroupsService(engine)
    sc = svc.create_school(actor, scope, uuid4(), SchoolCreate(name=school))
    return svc.create_group(
        actor,
        scope,
        uuid4(),
        GroupCreate(
            school_id=sc["id"],
            grade=grade,
            subjects=["Matemáticas", "Español"],
            start_on=start_on,
            end_on=end_on,
        ),
    )


def test_group_document_and_student_lifecycle_with_history(runtime_database, actors):
    (actor, scope), _ = actors
    group = _make_group_with_year(runtime_database, actor, scope)
    app = create_app(print_poller_seconds=0)
    app.dependency_overrides[require_actor] = lambda: actor
    app.state.group_operations._clock = lambda: datetime(
        2026, 12, 6, 12, 0, tzinfo=MEXICO_TZ
    )

    with TestClient(app) as client:
        base = f"/scopes/{scope}/groups/{group['id']}"
        initial = client.get(base)
        assert initial.status_code == 200
        assert initial.headers["cache-control"] == "no-store"
        doc = initial.json()
        assert doc["group"]["id"] == group["id"]
        assert doc["group"]["school"] == "Escuela Sintética"
        assert doc["school_year"]["start_on"] == "2026-08-31"
        assert doc["school_year"]["end_on"] == "2027-07-16"
        assert doc["school_year"]["status"] == "active"
        assert doc["students"] == []
        assert "today" not in doc and "drafts" not in doc

        # Alta con perfil y USAER/BAP (vive aparte y nunca entra a group_change).
        s1_id = str(uuid4())
        op_key = _key()
        add_body = {
            "steps": [
                {
                    "type": "student.add",
                    "id": s1_id,
                    "name": "  Sofía López  ",
                    "joined_on": "2026-08-31",
                    "sex": "F",
                    "repeater": False,
                    "writing_level": {"m1": "alfabetico"},
                    "sisat": {"lectura": "esperado"},
                    "usaer_bap": "Apoyo visual sintético",
                }
            ]
        }
        res = client.post(f"{base}/operations", json=add_body, headers=op_key)
        assert res.status_code == 201
        assert res.headers["cache-control"] == "no-store"
        receipt = res.json()
        assert receipt["operation_id"] == op_key["Idempotency-Key"]
        assert receipt["group_revision"] == 2
        assert receipt["kind"] == "student.add"
        assert len(receipt["changes"]) == 2
        assert receipt["changes"][0]["entity"] == "student"
        assert receipt["changes"][0]["value"]["list_number"] == 1
        assert receipt["changes"][0]["value"]["name"] == "Sofía López"
        assert "usaer_bap" not in receipt["changes"][0]["value"]
        assert receipt["changes"][1] == {
            "entity": "student_sensitive",
            "key": {"student_id": s1_id},
            "revision": None,
            "value": None,
        }

        # GET /operations/{op} devuelve el mismo recibo.
        fetched = client.get(f"{base}/operations/{op_key['Idempotency-Key']}")
        assert fetched.status_code == 200
        assert fetched.headers["cache-control"] == "no-store"
        assert fetched.json() == receipt

        # Replay con la misma clave y cuerpo: mismo recibo, sin duplicar alumno.
        replay = client.post(f"{base}/operations", json=add_body, headers=op_key)
        assert replay.status_code == 201
        assert replay.json() == receipt
        assert _count(runtime_database, "student", scope) == 1

        # Misma clave con otra solicitud: 409 conflict.
        reuse = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "student.add",
                        "id": str(uuid4()),
                        "name": "Otro",
                        "joined_on": "2026-08-31",
                    }
                ]
            },
            headers=op_key,
        )
        assert reuse.status_code == 409
        assert reuse.json() == {"detail": "conflict"}

        # Perfil parcial: actualiza escritura m2 y borra USAER/BAP sin perder m1 ni sex.
        prof = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "student.profile",
                        "student_id": s1_id,
                        "expected_revision": 1,
                        "writing_level": {"m2": "alfabetico"},
                        "usaer_bap": None,
                    }
                ]
            },
            headers=_key(),
        )
        assert prof.status_code == 201

        # Renombrar con revisión obsoleta -> 409 conflict con valor actual.
        stale = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "student.rename",
                        "student_id": s1_id,
                        "name": "Sofía Renombrada",
                        "expected_revision": 1,
                    }
                ]
            },
            headers=_key(),
        )
        assert stale.status_code == 409
        assert stale.json()["detail"] == "conflict"
        assert stale.json()["current"]["revision"] == 2

        renamed = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "student.rename",
                        "student_id": s1_id,
                        "name": "Sofía Renombrada",
                        "expected_revision": 2,
                    }
                ]
            },
            headers=_key(),
        )
        assert renamed.status_code == 201

        # Baja en fecha <= joined_on o > mañana se rechaza con 422.
        for bad_left in ("2026-08-31", "2026-12-08"):
            bad = client.post(
                f"{base}/operations",
                json={
                    "steps": [
                        {
                            "type": "student.withdraw",
                            "student_id": s1_id,
                            "left_on": bad_left,
                            "expected_revision": 3,
                        }
                    ]
                },
                headers=_key(),
            )
            assert bad.status_code == 422

        withdrawn = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "student.withdraw",
                        "student_id": s1_id,
                        "left_on": "2026-11-15",
                        "expected_revision": 3,
                    }
                ]
            },
            headers=_key(),
        )
        assert withdrawn.status_code == 201

        # Anular alta equivocada (student.void) conserva historial y marca voided_at.
        s2_id = str(uuid4())
        client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "student.add",
                        "id": s2_id,
                        "name": "Alta Equivocada",
                        "joined_on": "2026-09-01",
                    }
                ]
            },
            headers=_key(),
        )
        voided = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "student.void",
                        "student_id": s2_id,
                        "expected_revision": 1,
                    }
                ]
            },
            headers=_key(),
        )
        assert voided.status_code == 201

        # No se puede editar perfil de un alumno anulado.
        edit_voided = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "student.profile",
                        "student_id": s2_id,
                        "expected_revision": 2,
                        "sex": "M",
                    }
                ]
            },
            headers=_key(),
        )
        assert edit_voided.status_code == 422
        assert edit_voided.json() == {"detail": "not_enrolled"}

        final = client.get(base).json()
        assert len(final["students"]) == 2
        st1, st2 = final["students"]
        assert st1["name"] == "Sofía Renombrada"
        assert st1["sex"] == "F"
        assert st1["writing_level"] == {
            "m1": "alfabetico",
            "m2": "alfabetico",
            "m3": None,
        }
        assert st1["usaer_bap"] is None
        assert st1["left_on"] == "2026-11-15"
        assert st1["revision"] == 4
        assert st2["voided_at"] is not None

    # Nunca se guardó texto de USAER/BAP en group_change.
    with runtime_database.connect() as db:
        leaked = db.execute(
            text(
                "SELECT count(*) FROM group_change WHERE scope_id = :s"
                " AND (before::text ILIKE '%visual%' OR after::text ILIKE '%visual%')"
            ),
            {"s": scope},
        ).scalar_one()
    assert leaked == 0


def test_school_year_periods_non_class_days_archive_and_usaer_expiry(
    runtime_database, actors
):
    (actor, scope), _ = actors
    group = _make_group_with_year(
        runtime_database, actor, scope, start_on=date(2026, 8, 31), end_on=None
    )
    now_box = [datetime(2026, 12, 6, 12, 0, tzinfo=MEXICO_TZ)]
    app = create_app(print_poller_seconds=0)
    app.dependency_overrides[require_actor] = lambda: actor
    app.state.group_operations._clock = lambda: now_box[0]

    with TestClient(app) as client:
        base = f"/scopes/{scope}/groups/{group['id']}"
        s_id = str(uuid4())
        # Sin fecha de fin del ciclo, USAER/BAP falla 422 y revierte todo el lote.
        denied = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "student.add",
                        "id": s_id,
                        "name": "Alumno Sin Fin",
                        "joined_on": "2026-09-01",
                        "usaer_bap": "Apoyo",
                    }
                ]
            },
            headers=_key(),
        )
        assert denied.status_code == 422
        assert denied.json() == {"detail": "usaer_requires_end_date"}
        assert _count(runtime_database, "student", scope) == 0

        # Configurar fin del ciclo + 2 trimestres + día sin clase + alta con USAER/BAP en lote atómico.
        batch = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "school_year.bounds",
                        "start_on": "2026-08-31",
                        "end_on": "2027-07-16",
                        "expected_revision": 1,
                    },
                    {
                        "type": "period.set",
                        "n": 1,
                        "start_on": "2026-08-31",
                        "end_on": "2026-11-27",
                        "expected_revision": 0,
                    },
                    {
                        "type": "period.set",
                        "n": 2,
                        "start_on": "2026-11-30",
                        "end_on": "2027-03-19",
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
                        "id": s_id,
                        "name": "Alumno Con Fin",
                        "joined_on": "2026-09-01",
                        "usaer_bap": "Lectura guiada",
                    },
                ]
            },
            headers=_key(),
        )
        assert batch.status_code == 201
        assert batch.json()["kind"] == "batch"

        # Trimestre fuera del ciclo -> 422 period_outside_year.
        out = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "period.set",
                        "n": 3,
                        "start_on": "2027-03-22",
                        "end_on": "2027-07-30",
                        "expected_revision": 0,
                    }
                ]
            },
            headers=_key(),
        )
        assert out.status_code == 422
        assert out.json() == {"detail": "period_outside_year"}

        # Trimestre solapado -> 422 invalid_request.
        overlap = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "period.set",
                        "n": 3,
                        "start_on": "2027-03-19",
                        "end_on": "2027-07-16",
                        "expected_revision": 0,
                    }
                ]
            },
            headers=_key(),
        )
        assert overlap.status_code == 422
        assert overlap.json() == {"detail": "invalid_request"}

        # Encoger el ciclo dejando un trimestre fuera -> 422 period_outside_year.
        shrink = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "school_year.bounds",
                        "start_on": "2026-08-31",
                        "end_on": "2027-02-01",
                        "expected_revision": 2,
                    }
                ]
            },
            headers=_key(),
        )
        assert shrink.status_code == 422
        assert shrink.json() == {"detail": "period_outside_year"}

        # Quitar día sin clase con reason=None.
        rm_day = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "non_class_day.set",
                        "date": "2026-09-16",
                        "reason": None,
                        "expected_revision": 1,
                    }
                ]
            },
            headers=_key(),
        )
        assert rm_day.status_code == 201
        assert client.get(base).json()["school_year"]["non_class_days"] == []

        # Archivar antes de la fecha de fin -> 422 year_not_ended.
        early = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "school_year.archive",
                        "confirm": True,
                        "expected_revision": 2,
                    }
                ]
            },
            headers=_key(),
        )
        assert early.status_code == 422
        assert early.json() == {"detail": "year_not_ended"}

        # Cerca de medianoche UTC: 2027-07-17 03:00 UTC son las 21:00 del 16 de julio en CDMX.
        # USAER/BAP todavía es visible el último día del ciclo en CDMX.
        now_box[0] = datetime(2027, 7, 17, 3, 0, tzinfo=UTC)
        still_visible = client.get(base).json()
        assert still_visible["students"][0]["usaer_bap"] == "Lectura guiada"

        # 2027-07-17 06:00 UTC = 00:00 del 17 de julio en CDMX: USAER/BAP ya venció y se purga.
        now_box[0] = datetime(2027, 7, 17, 6, 0, tzinfo=UTC)
        expired_doc = client.get(base).json()
        assert expired_doc["students"][0]["usaer_bap"] is None
        assert _count(runtime_database, "student_sensitive", scope) == 0

        # Sin confirm=True -> 422 confirmation_required.
        no_confirm = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "school_year.archive",
                        "confirm": False,
                        "expected_revision": 2,
                    }
                ]
            },
            headers=_key(),
        )
        assert no_confirm.status_code == 422
        assert no_confirm.json() == {"detail": "confirmation_required"}

        # Después de la fecha de fin: archiva y bloquea nuevas operaciones con 409 archived.
        archived = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "school_year.archive",
                        "confirm": True,
                        "expected_revision": 2,
                    }
                ]
            },
            headers=_key(),
        )
        assert archived.status_code == 201
        assert client.get(base).json()["school_year"]["status"] == "archived"

        after_archive = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "student.add",
                        "id": str(uuid4()),
                        "name": "Tarde",
                        "joined_on": "2027-07-17",
                    }
                ]
            },
            headers=_key(),
        )
        assert after_archive.status_code == 409
        assert after_archive.json() == {"detail": "archived"}


def test_delete_student_group_and_school_with_operation_history(
    runtime_database, actors
):
    (actor, scope), (other_actor, other_scope) = actors
    g1 = _make_group_with_year(runtime_database, actor, scope, school="Escuela Uno")
    g2 = _make_group_with_year(runtime_database, actor, scope, school="Escuela Dos")
    foreign = _make_group_with_year(runtime_database, other_actor, other_scope)

    svc = GroupOperationsService(
        runtime_database, clock=lambda: datetime(2026, 12, 6, 12, 0, tzinfo=MEXICO_TZ)
    )
    s1_id, s2_id, s3_id = uuid4(), uuid4(), uuid4()
    for target_actor, target_scope, gid, sid, name in (
        (actor, scope, g1["id"], s1_id, "Mateo Pérez"),
        (actor, scope, g1["id"], s2_id, "Valentina Cruz"),
        (actor, scope, g2["id"], s3_id, "Diego Mora"),
        (other_actor, other_scope, foreign["id"], uuid4(), "Ajeno"),
    ):
        svc.apply_operations(
            target_actor,
            target_scope,
            gid,
            uuid4(),
            OperationsRequest.model_validate(
                {
                    "steps": [
                        {
                            "type": "student.add",
                            "id": str(sid),
                            "name": name,
                            "joined_on": "2026-09-01",
                            "usaer_bap": "Apoyo",
                        }
                    ]
                }
            ),
        )

    app = create_app(print_poller_seconds=0)
    app.dependency_overrides[require_actor] = lambda: actor
    with TestClient(app) as client:
        base = f"/scopes/{scope}"
        # Eliminar alumno exige nombre exacto.
        for bad_body in (None, {"confirm": "Mateo"}, {"confirm": "mateo pérez"}):
            res = client.request(
                "DELETE",
                f"{base}/groups/{g1['id']}/students/{s1_id}",
                json=bad_body,
            )
            assert res.status_code == 422
            assert res.json() == {"detail": "confirmation_required"}

        ok = client.request(
            "DELETE",
            f"{base}/groups/{g1['id']}/students/{s1_id}",
            json={"confirm": "Mateo Pérez"},
        )
        assert ok.status_code == 204
        assert ok.headers["cache-control"] == "no-store"
        # Ya no existe el alumno, ni su USAER/BAP, ni sus filas en group_change.
        with runtime_database.connect() as db:
            assert (
                db.execute(
                    text("SELECT count(*) FROM student WHERE id = :id"), {"id": s1_id}
                ).scalar_one()
                == 0
            )
            assert (
                db.execute(
                    text("SELECT count(*) FROM group_change WHERE student_id = :id"),
                    {"id": s1_id},
                ).scalar_one()
                == 0
            )
        # Valentina sigue intacta.
        assert _count(runtime_database, "student", scope) == 2

        # Eliminar grupo con historial usa purge_group y no deja residuos.
        del_g1 = client.request(
            "DELETE", f"{base}/groups/{g1['id']}", json={"confirm": "4.º A"}
        )
        assert del_g1.status_code == 204
        # Eliminar escuela con grupo que tiene historial purga todo en cascada.
        del_s2 = client.request(
            "DELETE",
            f"{base}/schools/{g2['school_id']}",
            json={"confirm": "Escuela Dos"},
        )
        assert del_s2.status_code == 204

    for table in (
        "class_group",
        "student",
        "student_sensitive",
        "group_operation",
        "group_change",
    ):
        assert _count(runtime_database, table, scope) == 0, table
    # La cuenta ajena sigue intacta.
    assert _count(runtime_database, "student", other_scope) == 1
    assert _count(runtime_database, "group_operation", other_scope) == 1


def test_security_auth_csrf_and_cross_account_isolation(auth_factory, runtime_database):
    factory, sender = auth_factory
    with factory() as client:
        # Sin sesión: 401 fail-closed.
        fake_scope, fake_group, fake_op, fake_student = (
            uuid4(),
            uuid4(),
            uuid4(),
            uuid4(),
        )
        for method, path in (
            ("GET", f"/scopes/{fake_scope}/groups/{fake_group}"),
            ("POST", f"/scopes/{fake_scope}/groups/{fake_group}/operations"),
            ("GET", f"/scopes/{fake_scope}/groups/{fake_group}/operations/{fake_op}"),
            (
                "DELETE",
                f"/scopes/{fake_scope}/groups/{fake_group}/students/{fake_student}",
            ),
        ):
            r = client.request(method, path, json={}, headers=_key())
            assert r.status_code == 401, (method, path)
            assert r.headers["cache-control"] == "no-store"

        a = login(client, sender, "ops-a@example.test")
        good_a = {"Origin": ORIGIN, "X-CSRF-Token": a["csrf_token"]}
        sc = client.post(
            f"/scopes/{a['scope_id']}/schools",
            json={"name": "Escuela A"},
            headers={**good_a, **_key()},
        ).json()
        grp = client.post(
            f"/scopes/{a['scope_id']}/groups",
            json={
                "school_id": sc["id"],
                "grade": "4.º A",
                "start_on": "2026-08-31",
                "end_on": "2027-07-16",
            },
            headers={**good_a, **_key()},
        ).json()
        st_id = str(uuid4())
        op_id = str(uuid4())
        # Sin CSRF -> 403.
        assert (
            client.post(
                f"/scopes/{a['scope_id']}/groups/{grp['id']}/operations",
                json={
                    "steps": [
                        {
                            "type": "student.add",
                            "id": st_id,
                            "name": "Ana",
                            "joined_on": "2026-09-01",
                        }
                    ]
                },
                headers={"Origin": ORIGIN, "Idempotency-Key": op_id},
            ).status_code
            == 403
        )
        assert (
            client.post(
                f"/scopes/{a['scope_id']}/groups/{grp['id']}/operations",
                json={
                    "steps": [
                        {
                            "type": "student.add",
                            "id": st_id,
                            "name": "Ana",
                            "joined_on": "2026-09-01",
                        }
                    ]
                },
                headers={**good_a, "Idempotency-Key": op_id},
            ).status_code
            == 201
        )

        # Cuenta B recibe el mismo 404 en todas las rutas, con ámbito de A o propio.
        b = login(client, sender, "ops-b@example.test")
        good_b = {"Origin": ORIGIN, "X-CSRF-Token": b["csrf_token"]}
        for scope_path in (a["scope_id"], b["scope_id"]):
            for method, path, body in (
                ("GET", f"/scopes/{scope_path}/groups/{grp['id']}", None),
                (
                    "GET",
                    f"/scopes/{scope_path}/groups/{grp['id']}/operations/{op_id}",
                    None,
                ),
                (
                    "POST",
                    f"/scopes/{scope_path}/groups/{grp['id']}/operations",
                    {
                        "steps": [
                            {
                                "type": "student.rename",
                                "student_id": st_id,
                                "name": "Intruso",
                                "expected_revision": 1,
                            }
                        ]
                    },
                ),
                (
                    "DELETE",
                    f"/scopes/{scope_path}/groups/{grp['id']}/students/{st_id}",
                    {"confirm": "Ana"},
                ),
            ):
                r = client.request(
                    method, path, json=body, headers={**good_b, **_key()}
                )
                assert r.status_code == 404, (method, path)
                assert r.json() == {"detail": "not_found"}
                assert r.headers["cache-control"] == "no-store"


def test_concurrency_races_and_limits(runtime_database, actors, monkeypatch):
    (actor, scope), _ = actors
    group = _make_group_with_year(runtime_database, actor, scope)
    svc = GroupOperationsService(
        runtime_database, clock=lambda: datetime(2026, 12, 6, 12, 0, tzinfo=MEXICO_TZ)
    )

    # 1. Dos student.add concurrentes asignan list_number distintos (1 y 2).
    def add_one(idx: int):
        sid = uuid4()
        return svc.apply_operations(
            actor,
            scope,
            group["id"],
            uuid4(),
            OperationsRequest.model_validate(
                {
                    "steps": [
                        {
                            "type": "student.add",
                            "id": str(sid),
                            "name": f"Alumno {idx}",
                            "joined_on": "2026-09-01",
                        }
                    ]
                }
            ),
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        r1, r2 = list(pool.map(add_one, [1, 2]))
    nums = sorted(
        [
            r1["changes"][0]["value"]["list_number"],
            r2["changes"][0]["value"]["list_number"],
        ]
    )
    assert nums == [1, 2]
    target_id = r1["changes"][0]["value"]["id"]

    # 2. Misma revisión en paralelo: una gana y la otra recibe 409 conflict.
    def rename_one(idx: int):
        try:
            svc.apply_operations(
                actor,
                scope,
                group["id"],
                uuid4(),
                OperationsRequest.model_validate(
                    {
                        "steps": [
                            {
                                "type": "student.rename",
                                "student_id": target_id,
                                "name": f"Ganador {idx}",
                                "expected_revision": 1,
                            }
                        ]
                    }
                ),
            )
            return "ok"
        except SchoolGroupConflict:
            return "conflict"

    with ThreadPoolExecutor(max_workers=2) as pool:
        outcomes = sorted(pool.map(rename_one, [1, 2]))
    assert outcomes == ["conflict", "ok"]

    # 3. Misma Idempotency-Key en paralelo: un solo efecto y mismo recibo.
    shared_op = uuid4()
    shared_student = uuid4()
    req = OperationsRequest.model_validate(
        {
            "steps": [
                {
                    "type": "student.add",
                    "id": str(shared_student),
                    "name": "Paralelo Idempotente",
                    "joined_on": "2026-09-01",
                }
            ]
        }
    )

    def send_same(_):
        return svc.apply_operations(actor, scope, group["id"], shared_op, req)

    with ThreadPoolExecutor(max_workers=2) as pool:
        p1, p2 = list(pool.map(send_same, [0, 1]))
    assert p1 == p2
    assert _count(runtime_database, "student", scope) == 3

    # 4. Límite de 60 alumnos por grupo.
    for i in range(3, MAX_STUDENTS_PER_GROUP):
        svc.apply_operations(
            actor,
            scope,
            group["id"],
            uuid4(),
            OperationsRequest.model_validate(
                {
                    "steps": [
                        {
                            "type": "student.add",
                            "id": str(uuid4()),
                            "name": f"Alumno {i}",
                            "joined_on": "2026-09-01",
                        }
                    ]
                }
            ),
        )
    with pytest.raises(MaterialError) as err:
        svc.apply_operations(
            actor,
            scope,
            group["id"],
            uuid4(),
            OperationsRequest.model_validate(
                {
                    "steps": [
                        {
                            "type": "student.add",
                            "id": str(uuid4()),
                            "name": "Alumno 61",
                            "joined_on": "2026-09-01",
                        }
                    ]
                }
            ),
        )
    assert (err.value.status, err.value.detail) == (422, "limit_reached")

    # Una baja y un registro anulado dejan su lugar; el grupo vuelve a llenarse ahí.
    enrolled = json.loads(svc.get_group_document_bytes(actor, scope, group["id"]))[
        "students"
    ]

    def apply(*steps):
        operation = uuid4()
        svc.apply_operations(
            actor,
            scope,
            group["id"],
            operation,
            OperationsRequest.model_validate({"steps": list(steps)}),
        )
        return operation

    def newcomer(name):
        return {
            "type": "student.add",
            "id": str(uuid4()),
            "name": name,
            "joined_on": "2026-09-01",
        }

    first, second = enrolled[0], enrolled[1]
    withdrawal = apply(
        {
            "type": "student.withdraw",
            "student_id": first["id"],
            "left_on": "2026-09-02",
            "expected_revision": first["revision"],
        }
    )
    with pytest.raises(MaterialError) as over:
        apply(newcomer("Llega 1"), newcomer("Llega 2"))
    assert over.value.detail == "limit_reached"
    arrival = apply(newcomer("Llega 1"))
    # Con el grupo lleno, deshacer la baja lo dejaría en 61.
    with pytest.raises(MaterialError) as undone:
        svc.undo_operation(actor, scope, group["id"], withdrawal, uuid4())
    assert (undone.value.status, undone.value.detail) == (422, "limit_reached")
    # Con un lugar libre sí regresa.
    svc.undo_operation(actor, scope, group["id"], arrival, uuid4())
    svc.undo_operation(actor, scope, group["id"], withdrawal, uuid4())
    with pytest.raises(MaterialError):
        apply(newcomer("Llega 1"))
    apply(
        {
            "type": "student.void",
            "student_id": second["id"],
            "expected_revision": second["revision"],
        }
    )
    apply(newcomer("Llega 2"))
    with pytest.raises(MaterialError):
        apply(newcomer("Llega 3"))

    # 5. Tope de 2 MiB en GET /groups/{group} -> 413 group_too_large.
    monkeypatch.setattr(go_mod, "MAX_GROUP_DOCUMENT_BYTES", 512)
    with pytest.raises(MaterialError) as too_big:
        svc.get_group_document_bytes(actor, scope, group["id"])
    assert (too_big.value.status, too_big.value.detail) == (413, "group_too_large")


def test_batch_rejects_steps_after_school_year_archive(runtime_database, actors):
    """Un lote no puede escribir después de `school_year.archive` (spec 0018)."""
    (actor, scope), _ = actors
    group = _make_group_with_year(
        runtime_database,
        actor,
        scope,
        start_on=date(2026, 8, 31),
        end_on=date(2027, 7, 16),
    )
    app = create_app(print_poller_seconds=0)
    app.dependency_overrides[require_actor] = lambda: actor
    app.state.group_operations._clock = lambda: datetime(
        2027, 7, 20, 12, 0, tzinfo=MEXICO_TZ
    )

    with TestClient(app) as client:
        base = f"/scopes/{scope}/groups/{group['id']}"
        res = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "school_year.archive",
                        "confirm": True,
                        "expected_revision": 1,
                    },
                    {
                        "type": "student.add",
                        "id": str(uuid4()),
                        "name": "Alumno Post Archivo",
                        "joined_on": "2027-07-19",
                    },
                ]
            },
            headers=_key(),
        )
        assert res.status_code == 409
        assert res.json() == {"detail": "archived"}

        doc = client.get(base).json()
        assert doc["school_year"]["status"] == "active"
        assert doc["students"] == []
