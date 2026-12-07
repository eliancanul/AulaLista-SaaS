"""Evaluar y Entrega persistentes (spec 0018, issue #183).

Contenidos propios, instrumentos, calificaciones, comentarios por trimestre y
adjuntos de planeación contra PostgreSQL real con el rol `aulalista_runtime`.
"""

from __future__ import annotations

from datetime import date, datetime
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import text

from aulalista_api.app import create_app
from aulalista_api.group_operations import (
    MEXICO_TZ,
    GroupOperationsService,
    OperationsRequest,
)
from aulalista_api.material_routes import require_actor
from aulalista_api.school_groups import GroupCreate, SchoolCreate, SchoolGroupsService


def _key():
    return {"Idempotency-Key": str(uuid4())}


def _setup_group(engine, actor, scope):
    svc = SchoolGroupsService(engine)
    sc = svc.create_school(actor, scope, uuid4(), SchoolCreate(name="Primaria Evaluar"))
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
    ops = GroupOperationsService(
        engine, clock=lambda: datetime(2026, 12, 6, 12, 0, tzinfo=MEXICO_TZ)
    )
    s1, s2, s3 = uuid4(), uuid4(), uuid4()
    ops.apply_operations(
        actor,
        scope,
        grp["id"],
        uuid4(),
        OperationsRequest.model_validate(
            {
                "steps": [
                    {
                        "type": "student.add",
                        "id": str(s1),
                        "name": "Sofía",
                        "joined_on": "2026-08-31",
                    },
                    {
                        "type": "student.add",
                        "id": str(s2),
                        "name": "Mateo",
                        "joined_on": "2026-08-31",
                    },
                    {
                        "type": "student.add",
                        "id": str(s3),
                        "name": "Baja Previa",
                        "joined_on": "2026-08-31",
                    },
                    {
                        "type": "student.withdraw",
                        "student_id": str(s3),
                        "left_on": "2026-10-01",
                        "expected_revision": 1,
                    },
                ]
            }
        ),
    )
    return grp["id"], str(s1), str(s2), str(s3)


def test_contents_instruments_grades_kind_lock_and_toggle_history(
    runtime_database, actors
):
    (actor, scope), _ = actors
    group_id, s1, s2, s3 = _setup_group(runtime_database, actor, scope)
    app = create_app(print_poller_seconds=0)
    app.dependency_overrides[require_actor] = lambda: actor
    app.state.group_operations._clock = lambda: datetime(
        2026, 12, 6, 12, 0, tzinfo=MEXICO_TZ
    )

    with TestClient(app) as client:
        base = f"/scopes/{scope}/groups/{group_id}"
        custom_id = str(uuid4())
        rubric_id = str(uuid4())
        checklist_id = str(uuid4())

        # Alta de contenido propio + dos instrumentos + agregar contenidos de catálogo y propio.
        res = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "content.add",
                        "id": custom_id,
                        "field": "saberes",
                        "title": "Huerto escolar",
                    },
                    {
                        "type": "instrument.create",
                        "id": rubric_id,
                        "kind": "rubric",
                        "title": "Rúbrica de diciembre",
                        "project": "El huerto",
                    },
                    {
                        "type": "instrument.create",
                        "id": checklist_id,
                        "kind": "checklist",
                        "title": "Lista de entrega",
                    },
                    {
                        "type": "instrument.toggle_content",
                        "instrument_id": rubric_id,
                        "content_key": "c-plantas",
                    },
                    {
                        "type": "instrument.toggle_content",
                        "instrument_id": rubric_id,
                        "content_key": f"custom:{custom_id}",
                    },
                    {
                        "type": "instrument.toggle_content",
                        "instrument_id": checklist_id,
                        "content_key": "c-lectura",
                    },
                ]
            },
            headers=_key(),
        )
        assert res.status_code == 201

        # Clave de catálogo inexistente -> 422; custom UUID inexistente -> 404.
        assert (
            client.post(
                f"{base}/operations",
                json={
                    "steps": [
                        {
                            "type": "instrument.toggle_content",
                            "instrument_id": rubric_id,
                            "content_key": "c-no-existe",
                        }
                    ]
                },
                headers=_key(),
            ).status_code
            == 422
        )
        assert (
            client.post(
                f"{base}/operations",
                json={
                    "steps": [
                        {
                            "type": "instrument.toggle_content",
                            "instrument_id": rubric_id,
                            "content_key": f"custom:{uuid4()}",
                        }
                    ]
                },
                headers=_key(),
            ).status_code
            == 404
        )

        # Lista de cotejo rechaza score > 1; acepta 0 y 1.
        bad_check = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "grade.set",
                        "instrument_id": checklist_id,
                        "student_id": s1,
                        "content_key": "c-lectura",
                        "score": 2,
                        "date": "2026-12-01",
                        "expected_revision": 0,
                    }
                ]
            },
            headers=_key(),
        )
        assert bad_check.status_code == 422

        # Antes de calificar, el tipo del instrumento sí puede cambiar (rubric -> scale -> rubric).
        assert (
            client.post(
                f"{base}/operations",
                json={
                    "steps": [
                        {
                            "type": "instrument.update",
                            "instrument_id": rubric_id,
                            "kind": "scale",
                            "expected_revision": 1,
                        },
                        {
                            "type": "instrument.update",
                            "instrument_id": rubric_id,
                            "kind": "rubric",
                            "expected_revision": 2,
                        },
                    ]
                },
                headers=_key(),
            ).status_code
            == 201
        )

        # Calificar a s1 con 4 y usar fill_ungraded(3) para el resto (omite a s1 ya calificado y a s3 dado de baja).
        g_res = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "grade.set",
                        "instrument_id": rubric_id,
                        "student_id": s1,
                        "content_key": "c-plantas",
                        "score": 4,
                        "date": "2026-12-01",
                        "expected_revision": 0,
                    },
                    {
                        "type": "grade.fill_ungraded",
                        "instrument_id": rubric_id,
                        "content_key": "c-plantas",
                        "score": 3,
                        "date": "2026-12-01",
                    },
                ]
            },
            headers=_key(),
        )
        assert g_res.status_code == 201
        assert len(g_res.json()["changes"]) == 2

        # Con calificaciones, cambiar tipo de instrumento responde 422 kind_locked.
        locked = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "instrument.update",
                        "instrument_id": rubric_id,
                        "kind": "checklist",
                        "expected_revision": 3,
                    }
                ]
            },
            headers=_key(),
        )
        assert locked.status_code == 422
        assert locked.json() == {"detail": "kind_locked"}

        # Quitar c-plantas del instrumento borra sus calificaciones y las guarda en group_change.
        toggle_op = _key()
        removed = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "instrument.toggle_content",
                        "instrument_id": rubric_id,
                        "content_key": "c-plantas",
                    }
                ]
            },
            headers=toggle_op,
        )
        assert removed.status_code == 201
        entities = [c["entity"] for c in removed.json()["changes"]]
        assert entities == ["grade", "grade", "instrument_item"]

        # Verificar en PostgreSQL que group_change conservó el estado `before` de ambas calificaciones.
        with runtime_database.connect() as db:
            saved_grades = db.execute(
                text(
                    "SELECT count(*) FROM group_change"
                    " WHERE operation_id = :op AND entity = 'grade' AND before IS NOT NULL AND after IS NULL"
                ),
                {"op": toggle_op["Idempotency-Key"]},
            ).scalar_one()
        assert saved_grades == 2

        # En GET /groups/{group}, ya no aparecen esas calificaciones y s3 nunca fue calificado.
        doc = client.get(base).json()
        assert doc["grades"] == []
        assert len(doc["custom_contents"]) == 1


def test_attachments_and_period_comments_with_cas(runtime_database, actors):
    (actor, scope), _ = actors
    group_id, s1, _, _ = _setup_group(runtime_database, actor, scope)
    app = create_app(print_poller_seconds=0)
    app.dependency_overrides[require_actor] = lambda: actor
    app.state.group_operations._clock = lambda: datetime(
        2026, 12, 6, 12, 0, tzinfo=MEXICO_TZ
    )

    with TestClient(app) as client:
        base = f"/scopes/{scope}/groups/{group_id}"
        att_id = str(uuid4())
        # Mes inválido y URL http -> 422.
        for bad in (
            {
                "type": "attachment.add",
                "id": att_id,
                "month": "2026-13",
                "title": "Plan",
                "url": "https://drive.google.com/file/d/1",
            },
            {
                "type": "attachment.add",
                "id": att_id,
                "month": "2026-11",
                "title": "Plan",
                "url": "http://drive.google.com/file/d/1",
            },
        ):
            assert (
                client.post(
                    f"{base}/operations", json={"steps": [bad]}, headers=_key()
                ).status_code
                == 422
            )

        # Alta de adjunto y comentario del trimestre 1.
        r1 = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "attachment.add",
                        "id": att_id,
                        "month": "2026-11",
                        "title": "Proyecto: El huerto",
                        "url": "https://drive.google.com/file/d/ejemplo",
                    },
                    {
                        "type": "comment.save",
                        "student_id": s1,
                        "period_n": 1,
                        "body": "Avanza con seguridad en lectura.",
                        "expected_revision": 0,
                    },
                ]
            },
            headers=_key(),
        )
        assert r1.status_code == 201

        # CAS obsoleto en comentario -> 409 conflict con valor actual.
        stale = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "comment.save",
                        "student_id": s1,
                        "period_n": 1,
                        "body": "Otro",
                        "expected_revision": 0,
                    }
                ]
            },
            headers=_key(),
        )
        assert stale.status_code == 409
        assert stale.json()["current"]["body"] == "Avanza con seguridad en lectura."

        # Actualizar comentario y quitar adjunto.
        r2 = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "comment.save",
                        "student_id": s1,
                        "period_n": 1,
                        "body": "Consolida lectura y fracciones.",
                        "expected_revision": 1,
                    },
                    {"type": "attachment.remove", "attachment_id": att_id},
                ]
            },
            headers=_key(),
        )
        assert r2.status_code == 201

        doc = client.get(base).json()
        assert doc["attachments"] == []
        assert doc["saved_comments"] == [
            {
                "student_id": s1,
                "period_n": 1,
                "body": "Consolida lectura y fracciones.",
                "revision": 2,
            }
        ]
