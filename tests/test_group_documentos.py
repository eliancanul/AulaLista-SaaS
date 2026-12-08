"""Ficha de grupo e Informe de rezago persistentes (spec 0018, issue #184)."""

from __future__ import annotations

from datetime import date, datetime
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import text

from aulalista_api.app import create_app
from aulalista_api.group_operations import MEXICO_TZ
from aulalista_api.material_routes import require_actor
from aulalista_api.school_groups import GroupCreate, SchoolCreate, SchoolGroupsService


def _key():
    return {"Idempotency-Key": str(uuid4())}


def _make_group(engine, actor, scope) -> str:
    svc = SchoolGroupsService(engine)
    sc = svc.create_school(actor, scope, uuid4(), SchoolCreate(name="Primaria Ficha"))
    grp = svc.create_group(
        actor,
        scope,
        uuid4(),
        GroupCreate(
            school_id=sc["id"],
            grade="4.º A",
            start_on=date(2026, 8, 31),
            end_on=date(2027, 7, 16),
        ),
    )
    return grp["id"]


def test_ficha_and_rezago_schema_validation_cas_and_size_cap(runtime_database, actors):
    (actor, scope), _ = actors
    group_id = _make_group(runtime_database, actor, scope)
    app = create_app(print_poller_seconds=0)
    app.dependency_overrides[require_actor] = lambda: actor
    app.state.group_operations._clock = lambda: datetime(
        2026, 12, 6, 12, 0, tzinfo=MEXICO_TZ
    )

    with TestClient(app) as client:
        base = f"/scopes/{scope}/groups/{group_id}"

        # Rechaza momentos/campos inválidos, claves extra y claves usaer_bap/usaerBap.
        for bad_step in (
            {
                "type": "ficha.set",
                "moment": "m4",
                "field": "strengths",
                "value": "ok",
                "expected_revision": 0,
            },
            {
                "type": "ficha.set",
                "moment": "m1",
                "field": "desconocido",
                "value": "x",
                "expected_revision": 0,
            },
            {
                "type": "ficha.set",
                "moment": "m1",
                "field": "includeUsaerbap",
                "value": "si",
                "expected_revision": 0,
            },
            {
                "type": "ficha.set",
                "moment": "m1",
                "field": "riskSupportNotes",
                "value": {"usaer_bap": "no permitido"},
                "expected_revision": 0,
            },
            {
                "type": "ficha.set",
                "moment": "m1",
                "field": "riskSupportNotes",
                "value": {"usaerBap": "no permitido"},
                "expected_revision": 0,
            },
            {
                "type": "ficha.set",
                "moment": "m1",
                "field": "gradesByField",
                "value": {"inventado": {"r56": "1", "r78": "2", "r910": "3"}},
                "expected_revision": 0,
            },
            {
                "type": "rezago.set",
                "period_key": "CON MAYUSCULAS",
                "field": "calculoMental",
                "value": "ok",
                "expected_revision": 0,
            },
            {
                "type": "rezago.set",
                "period_key": "noviembre",
                "field": "manualFields",
                "value": {"calculoMental": "ok", "extra": "malo"},
                "expected_revision": 0,
            },
        ):
            r = client.post(
                f"{base}/operations", json={"steps": [bad_step]}, headers=_key()
            )
            assert r.status_code == 422, bad_step

        # Crear un alumno del grupo para probar `riskSupportNotes` con clave UUID válida.
        s01_id = str(uuid4())
        assert (
            client.post(
                f"{base}/operations",
                json={
                    "steps": [
                        {
                            "type": "student.add",
                            "id": s01_id,
                            "name": "Alumno Ficha",
                            "joined_on": "2026-08-31",
                        }
                    ]
                },
                headers=_key(),
            ).status_code
            == 201
        )

        # Guardar campos de Ficha m1 paso a paso y conservar notas vacías "" (#168).
        r1 = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "ficha.set",
                        "moment": "m1",
                        "field": "strengths",
                        "value": "Participación constante en lectura.",
                        "expected_revision": 0,
                    },
                    {
                        "type": "ficha.set",
                        "moment": "m1",
                        "field": "gradesByField",
                        "value": {"lenguajes": {"r56": "2", "r78": "10", "r910": "16"}},
                        "expected_revision": 1,
                    },
                    {
                        "type": "ficha.set",
                        "moment": "m1",
                        "field": "riskSupportNotes",
                        "value": {s01_id: ""},
                        "expected_revision": 2,
                    },
                ]
            },
            headers=_key(),
        )
        assert r1.status_code == 201

        # CAS obsoleto en Ficha -> 409 conflict con valor actual.
        stale = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "ficha.set",
                        "moment": "m1",
                        "field": "opportunities",
                        "value": "Reforzar cálculo mental.",
                        "expected_revision": 1,
                    }
                ]
            },
            headers=_key(),
        )
        assert stale.status_code == 409
        assert stale.json()["current"]["revision"] == 3

        # Guardar campos de Rezago por periodo y verificar CAS.
        rz = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "rezago.set",
                        "period_key": "noviembre",
                        "field": "periodLabel",
                        "value": "Noviembre 2026",
                        "expected_revision": 0,
                    },
                    {
                        "type": "rezago.set",
                        "period_key": "noviembre",
                        "field": "calculoMental",
                        "value": "Práctica diaria de sumas mentales.",
                        "expected_revision": 1,
                    },
                ]
            },
            headers=_key(),
        )
        assert rz.status_code == 201

        # Exceder 32 KiB en el JSONB de ficha -> 413 too_large.
        extra_ids = [str(uuid4()) for _ in range(40)]
        assert (
            client.post(
                f"{base}/operations",
                json={
                    "steps": [
                        {
                            "type": "student.add",
                            "id": sid,
                            "name": f"Alumno {i}",
                            "joined_on": "2026-08-31",
                        }
                        for i, sid in enumerate(extra_ids)
                    ]
                },
                headers=_key(),
            ).status_code
            == 201
        )
        big_notes = {sid: "x" * 900 for sid in extra_ids}
        too_big = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "ficha.set",
                        "moment": "m2",
                        "field": "riskSupportNotes",
                        "value": big_notes,
                        "expected_revision": 0,
                    }
                ]
            },
            headers=_key(),
        )
        assert too_big.status_code == 413
        assert too_big.json() == {"detail": "too_large"}

        doc = client.get(base).json()
        assert doc["ficha_moments"] == [
            {
                "moment": "m1",
                "payload": {
                    "strengths": "Participación constante en lectura.",
                    "gradesByField": {
                        "lenguajes": {"r56": "2", "r78": "10", "r910": "16"}
                    },
                    "riskSupportNotes": {s01_id: ""},
                },
                "revision": 3,
            }
        ]
        assert doc["rezago_reports"] == [
            {
                "period_key": "noviembre",
                "payload": {
                    "periodLabel": "Noviembre 2026",
                    "calculoMental": "Práctica diaria de sumas mentales.",
                },
                "revision": 2,
            }
        ]


def test_delete_student_purges_risk_support_notes_from_ficha_and_history(
    runtime_database, actors
):
    """Eliminar un alumno purga su nota en riskSupportNotes de ficha e historial (decisión 21)."""
    (actor, scope), _ = actors
    group_id = _make_group(runtime_database, actor, scope)
    app = create_app(print_poller_seconds=0)
    app.dependency_overrides[require_actor] = lambda: actor
    app.state.group_operations._clock = lambda: datetime(
        2026, 12, 6, 12, 0, tzinfo=MEXICO_TZ
    )

    s1, s2 = str(uuid4()), str(uuid4())
    with TestClient(app) as client:
        base = f"/scopes/{scope}/groups/{group_id}"
        assert (
            client.post(
                f"{base}/operations",
                json={
                    "steps": [
                        {
                            "type": "student.add",
                            "id": s1,
                            "name": "Mateo Pérez",
                            "joined_on": "2026-08-31",
                        },
                        {
                            "type": "student.add",
                            "id": s2,
                            "name": "Ximena López",
                            "joined_on": "2026-08-31",
                        },
                        {
                            "type": "ficha.set",
                            "moment": "m1",
                            "field": "strengths",
                            "value": "Buen trabajo colaborativo.",
                            "expected_revision": 0,
                        },
                        {
                            "type": "ficha.set",
                            "moment": "m1",
                            "field": "riskSupportNotes",
                            "value": {
                                s1: "Nota privada de apoyo XYZ",
                                s2: "Reforzar lectura compartida",
                            },
                            "expected_revision": 1,
                        },
                    ]
                },
                headers=_key(),
            ).status_code
            == 201
        )

        # Editar otra vez para dejar la nota de s1 tanto en `before` como en `after`.
        assert (
            client.post(
                f"{base}/operations",
                json={
                    "steps": [
                        {
                            "type": "ficha.set",
                            "moment": "m1",
                            "field": "opportunities",
                            "value": "Practicar cálculo mental.",
                            "expected_revision": 2,
                        }
                    ]
                },
                headers=_key(),
            ).status_code
            == 201
        )

        # Borrar al alumno s1 con confirmación exacta.
        deleted = client.request(
            "DELETE",
            f"{base}/students/{s1}",
            json={"confirm": "Mateo Pérez"},
        )
        assert deleted.status_code == 204

        # La ficha viva ya no contiene la nota de s1, pero conserva la de s2 y los campos del grupo.
        doc = client.get(base).json()
        assert len(doc["ficha_moments"]) == 1
        ficha = doc["ficha_moments"][0]
        assert ficha["revision"] == 4
        assert ficha["payload"]["strengths"] == "Buen trabajo colaborativo."
        assert ficha["payload"]["riskSupportNotes"] == {
            s2: "Reforzar lectura compartida"
        }

    # El historial `group_change` no conserva la nota ni en `before` ni en `after`.
    with runtime_database.connect() as conn:
        leaked = conn.execute(
            text(
                "SELECT count(*) FROM group_change "
                "WHERE scope_id = :s "
                "  AND (before::text LIKE '%Nota privada de apoyo XYZ%' "
                "       OR after::text LIKE '%Nota privada de apoyo XYZ%')"
            ),
            {"s": scope},
        ).scalar_one()
        kept_s2 = conn.execute(
            text(
                "SELECT count(*) FROM group_change "
                "WHERE scope_id = :s "
                "  AND after::text LIKE '%Reforzar lectura compartida%'"
            ),
            {"s": scope},
        ).scalar_one()
    assert leaked == 0
    assert kept_s2 >= 1


def test_risk_support_notes_normalizes_uppercase_uuid_and_rejects_foreign_group_student(
    runtime_database, actors
):
    """riskSupportNotes normaliza UUID en mayúsculas y rechaza claves no-UUID o de otro grupo."""
    (actor, scope), _ = actors
    group_a = _make_group(runtime_database, actor, scope)
    group_b = _make_group(runtime_database, actor, scope)
    app = create_app(print_poller_seconds=0)
    app.dependency_overrides[require_actor] = lambda: actor
    app.state.group_operations._clock = lambda: datetime(
        2026, 12, 6, 12, 0, tzinfo=MEXICO_TZ
    )

    s_a, s_b = str(uuid4()), str(uuid4())
    with TestClient(app) as client:
        base_a = f"/scopes/{scope}/groups/{group_a}"
        base_b = f"/scopes/{scope}/groups/{group_b}"
        for base, sid, name in ((base_a, s_a, "Sofía A"), (base_b, s_b, "Diego B")):
            assert (
                client.post(
                    f"{base}/operations",
                    json={
                        "steps": [
                            {
                                "type": "student.add",
                                "id": sid,
                                "name": name,
                                "joined_on": "2026-08-31",
                            }
                        ]
                    },
                    headers=_key(),
                ).status_code
                == 201
            )

        # 1. Clave no-UUID -> 422.
        non_uuid = client.post(
            f"{base_a}/operations",
            json={
                "steps": [
                    {
                        "type": "ficha.set",
                        "moment": "m1",
                        "field": "riskSupportNotes",
                        "value": {"s01": "texto"},
                        "expected_revision": 0,
                    }
                ]
            },
            headers=_key(),
        )
        assert non_uuid.status_code == 422

        # 2. Alumno de OTRO grupo de la misma cuenta -> 422.
        other_group = client.post(
            f"{base_a}/operations",
            json={
                "steps": [
                    {
                        "type": "ficha.set",
                        "moment": "m1",
                        "field": "riskSupportNotes",
                        "value": {s_b: "Nota cruzada de otro grupo"},
                        "expected_revision": 0,
                    }
                ]
            },
            headers=_key(),
        )
        assert other_group.status_code == 422

        # 3. UUID del grupo en mayúsculas -> se normaliza a minúsculas y se purga al borrar alumno.
        upper_ok = client.post(
            f"{base_a}/operations",
            json={
                "steps": [
                    {
                        "type": "ficha.set",
                        "moment": "m1",
                        "field": "riskSupportNotes",
                        "value": {s_a.upper(): "Nota mayuscula secreta"},
                        "expected_revision": 0,
                    }
                ]
            },
            headers=_key(),
        )
        assert upper_ok.status_code == 201
        doc_before = client.get(base_a).json()
        assert doc_before["ficha_moments"][0]["payload"]["riskSupportNotes"] == {
            s_a: "Nota mayuscula secreta"
        }

        assert (
            client.request(
                "DELETE", f"{base_a}/students/{s_a}", json={"confirm": "Sofía A"}
            ).status_code
            == 204
        )
        doc_after = client.get(base_a).json()
        assert doc_after["ficha_moments"][0]["payload"]["riskSupportNotes"] == {}

    with runtime_database.connect() as conn:
        leaked = conn.execute(
            text(
                "SELECT count(*) FROM group_change "
                "WHERE scope_id = :s "
                "  AND (before::text LIKE '%Nota mayuscula secreta%' "
                "       OR after::text LIKE '%Nota mayuscula secreta%')"
            ),
            {"s": scope},
        ).scalar_one()
    assert leaked == 0
