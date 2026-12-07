"""Deshacer atómico, conflictos y carreras (spec 0018, issue #186).

Corre contra PostgreSQL real con el rol `aulalista_runtime`.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from uuid import uuid4

from fastapi.testclient import TestClient

from aulalista_api.app import create_app
from aulalista_api.group_operations import (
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


def _setup_group(engine, actor, scope):
    sg = SchoolGroupsService(engine)
    sc = sg.create_school(actor, scope, uuid4(), SchoolCreate(name="Primaria Undo"))
    grp = sg.create_group(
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
    s1, s2 = uuid4(), uuid4()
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
                        "name": "Mateo",
                        "joined_on": "2026-08-31",
                    },
                    {
                        "type": "student.add",
                        "id": str(s2),
                        "name": "Ximena",
                        "joined_on": "2026-08-31",
                    },
                ]
            }
        ),
    )
    return grp["id"], str(s1), str(s2)


def test_undo_reverses_batch_luna_card_and_is_idempotent(runtime_database, actors):
    (actor, scope), _ = actors
    group_id, s1, s2 = _setup_group(runtime_database, actor, scope)
    app = create_app(print_poller_seconds=0)
    app.dependency_overrides[require_actor] = lambda: actor
    app.state.group_operations._clock = lambda: datetime(
        2026, 12, 6, 12, 0, tzinfo=MEXICO_TZ
    )

    with TestClient(app) as client:
        base = f"/scopes/{scope}/groups/{group_id}"
        # Lote tipo tarjeta de Luna: 2 faltas + 1 nota de conducta + cerrar lista.
        batch_key = _key()
        res = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "attendance.set",
                        "student_id": s1,
                        "date": "2026-09-01",
                        "status": "absent",
                        "expected_revision": 0,
                    },
                    {
                        "type": "attendance.set",
                        "student_id": s2,
                        "date": "2026-09-01",
                        "status": "late",
                        "expected_revision": 0,
                    },
                    {
                        "type": "behavior.add",
                        "id": str(uuid4()),
                        "student_id": s1,
                        "date": "2026-09-01",
                        "note": "Participó al final.",
                    },
                    {"type": "attendance.close", "date": "2026-09-01"},
                ]
            },
            headers=batch_key,
        )
        assert res.status_code == 201
        op_id = batch_key["Idempotency-Key"]

        # Deshacer toda la operación atómicamente.
        undo_key = _key()
        undone = client.post(f"{base}/operations/{op_id}/undo", headers=undo_key)
        assert undone.status_code == 201
        assert undone.headers["cache-control"] == "no-store"
        receipt = undone.json()
        assert receipt["kind"] == "undo"
        assert receipt["undoes"] == op_id
        assert len(receipt["changes"]) == 4

        # Replay con la misma Idempotency-Key devuelve el mismo recibo.
        replay = client.post(f"{base}/operations/{op_id}/undo", headers=undo_key)
        assert replay.status_code == 201
        assert replay.json() == receipt

        # Deshacer una segunda vez con otra clave responde 409 undo_conflict.
        second = client.post(f"{base}/operations/{op_id}/undo", headers=_key())
        assert second.status_code == 409
        assert second.json() == {"detail": "undo_conflict"}

        doc = client.get(base).json()
        assert doc["attendance"] == []
        assert doc["attendance_taken"] == []
        assert doc["behavior_notes"] == []


def test_undo_restores_removed_instrument_content_and_cascade_deleted_grades(
    runtime_database, actors
):
    (actor, scope), _ = actors
    group_id, s1, s2 = _setup_group(runtime_database, actor, scope)
    app = create_app(print_poller_seconds=0)
    app.dependency_overrides[require_actor] = lambda: actor
    app.state.group_operations._clock = lambda: datetime(
        2026, 12, 6, 12, 0, tzinfo=MEXICO_TZ
    )

    with TestClient(app) as client:
        base = f"/scopes/{scope}/groups/{group_id}"
        rubric_id = str(uuid4())
        # Crear instrumento, agregar c-plantas y calificar a ambos alumnos.
        assert (
            client.post(
                f"{base}/operations",
                json={
                    "steps": [
                        {
                            "type": "instrument.create",
                            "id": rubric_id,
                            "kind": "rubric",
                            "title": "Rúbrica Ciencias",
                        },
                        {
                            "type": "instrument.toggle_content",
                            "instrument_id": rubric_id,
                            "content_key": "c-plantas",
                        },
                        {
                            "type": "grade.set",
                            "instrument_id": rubric_id,
                            "student_id": s1,
                            "content_key": "c-plantas",
                            "score": 4,
                            "date": "2026-10-05",
                            "expected_revision": 0,
                        },
                        {
                            "type": "grade.set",
                            "instrument_id": rubric_id,
                            "student_id": s2,
                            "content_key": "c-plantas",
                            "score": 3,
                            "date": "2026-10-05",
                            "expected_revision": 0,
                        },
                    ]
                },
                headers=_key(),
            ).status_code
            == 201
        )

        # Quitar c-plantas (borra en cascada ambas calificaciones pero las guarda en group_change).
        remove_key = _key()
        assert (
            client.post(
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
                headers=remove_key,
            ).status_code
            == 201
        )
        assert client.get(base).json()["grades"] == []

        # Deshacer restaura el contenido y las 2 calificaciones (decisión 14).
        undo_res = client.post(
            f"{base}/operations/{remove_key['Idempotency-Key']}/undo",
            headers=_key(),
        )
        assert undo_res.status_code == 201
        doc = client.get(base).json()
        assert len(doc["instruments"][0]["items"]) == 1
        assert {g["student_id"]: g["score"] for g in doc["grades"]} == {s1: 4, s2: 3}


def test_undo_conflict_after_subsequent_edit_and_unundoable_operations(
    runtime_database, actors
):
    (actor, scope), _ = actors
    group_id, s1, _ = _setup_group(runtime_database, actor, scope)
    now_box = [datetime(2026, 12, 6, 12, 0, tzinfo=MEXICO_TZ)]
    app = create_app(print_poller_seconds=0)
    app.dependency_overrides[require_actor] = lambda: actor
    app.state.group_operations._clock = lambda: now_box[0]

    with TestClient(app) as client:
        base = f"/scopes/{scope}/groups/{group_id}"
        # 1. Renombrar alumno (op1) y volver a renombrarlo (op2).
        op1 = _key()
        assert (
            client.post(
                f"{base}/operations",
                json={
                    "steps": [
                        {
                            "type": "student.rename",
                            "student_id": s1,
                            "name": "Mateo A",
                            "expected_revision": 1,
                        }
                    ]
                },
                headers=op1,
            ).status_code
            == 201
        )
        assert (
            client.post(
                f"{base}/operations",
                json={
                    "steps": [
                        {
                            "type": "student.rename",
                            "student_id": s1,
                            "name": "Mateo B",
                            "expected_revision": 2,
                        }
                    ]
                },
                headers=_key(),
            ).status_code
            == 201
        )

        # Deshacer op1 debe fallar con 409 undo_conflict porque la fila cambió después.
        conflict = client.post(
            f"{base}/operations/{op1['Idempotency-Key']}/undo", headers=_key()
        )
        assert conflict.status_code == 409
        assert conflict.json() == {"detail": "undo_conflict"}
        assert client.get(base).json()["students"][0]["name"] == "Mateo B"

        # 2. Operación que toca USAER/BAP no se puede deshacer (no hay texto en historial).
        usaer_op = _key()
        assert (
            client.post(
                f"{base}/operations",
                json={
                    "steps": [
                        {
                            "type": "student.profile",
                            "student_id": s1,
                            "expected_revision": 3,
                            "usaer_bap": "Apoyo temporal",
                        }
                    ]
                },
                headers=usaer_op,
            ).status_code
            == 201
        )
        assert (
            client.post(
                f"{base}/operations/{usaer_op['Idempotency-Key']}/undo", headers=_key()
            ).status_code
            == 409
        )

        # 3. `student.void` sí se puede deshacer (restaura voided_at=None).
        void_op = _key()
        assert (
            client.post(
                f"{base}/operations",
                json={
                    "steps": [
                        {
                            "type": "student.void",
                            "student_id": s1,
                            "expected_revision": 4,
                        }
                    ]
                },
                headers=void_op,
            ).status_code
            == 201
        )
        assert (
            client.post(
                f"{base}/operations/{void_op['Idempotency-Key']}/undo", headers=_key()
            ).status_code
            == 201
        )
        assert client.get(base).json()["students"][0]["voided_at"] is None


def test_undo_race_against_subsequent_edit(runtime_database, actors):
    (actor, scope), _ = actors
    group_id, s1, _ = _setup_group(runtime_database, actor, scope)
    svc = GroupOperationsService(
        runtime_database, clock=lambda: datetime(2026, 12, 6, 12, 0, tzinfo=MEXICO_TZ)
    )
    op_id = uuid4()
    svc.apply_operations(
        actor,
        scope,
        group_id,
        op_id,
        OperationsRequest.model_validate(
            {
                "steps": [
                    {
                        "type": "attendance.set",
                        "student_id": s1,
                        "date": "2026-09-02",
                        "status": "absent",
                        "expected_revision": 0,
                    }
                ]
            }
        ),
    )

    def do_undo():
        try:
            svc.undo_operation(actor, scope, group_id, op_id, uuid4())
            return "undo_ok"
        except MaterialError as exc:
            return f"undo_{exc.detail}"

    def do_edit():
        try:
            svc.apply_operations(
                actor,
                scope,
                group_id,
                uuid4(),
                OperationsRequest.model_validate(
                    {
                        "steps": [
                            {
                                "type": "attendance.set",
                                "student_id": s1,
                                "date": "2026-09-02",
                                "status": "late",
                                "expected_revision": 1,
                            }
                        ]
                    }
                ),
            )
            return "edit_ok"
        except SchoolGroupConflict:
            return "edit_conflict"

    with ThreadPoolExecutor(max_workers=2) as pool:
        f1 = pool.submit(do_undo)
        f2 = pool.submit(do_edit)
        outcomes = {f1.result(), f2.result()}

    # Exactamente una gana: o deshacer gana y la edición choca (409 conflict),
    # o la edición gana y deshacer choca (409 undo_conflict).
    assert outcomes in (
        {"undo_ok", "edit_conflict"},
        {"edit_ok", "undo_undo_conflict"},
    ), outcomes


def test_undo_detects_aba_conflict_after_delete_and_recreate(runtime_database, actors):
    """Una fila borrada y vuelta a crear (ABA con revision=1) debe responder 409 undo_conflict."""
    (actor, scope), _ = actors
    group_id, s1, _ = _setup_group(runtime_database, actor, scope)
    app = create_app(print_poller_seconds=0)
    app.dependency_overrides[require_actor] = lambda: actor
    app.state.group_operations._clock = lambda: datetime(
        2026, 12, 6, 12, 0, tzinfo=MEXICO_TZ
    )

    with TestClient(app) as client:
        base = f"/scopes/{scope}/groups/{group_id}"
        # op1: falta (revision=1).
        op1 = _key()
        assert (
            client.post(
                f"{base}/operations",
                json={
                    "steps": [
                        {
                            "type": "attendance.set",
                            "student_id": s1,
                            "date": "2026-09-01",
                            "status": "absent",
                            "expected_revision": 0,
                        }
                    ]
                },
                headers=op1,
            ).status_code
            == 201
        )
        # op2: cerrar lista y marcar «Asistió» (elimina la fila de excepción).
        assert (
            client.post(
                f"{base}/operations",
                json={
                    "steps": [
                        {"type": "attendance.close", "date": "2026-09-01"},
                        {
                            "type": "attendance.set",
                            "student_id": s1,
                            "date": "2026-09-01",
                            "status": "present",
                            "expected_revision": 1,
                        },
                    ]
                },
                headers=_key(),
            ).status_code
            == 201
        )
        # op3: retardo (vuelve a crear la fila con revision=1).
        assert (
            client.post(
                f"{base}/operations",
                json={
                    "steps": [
                        {
                            "type": "attendance.set",
                            "student_id": s1,
                            "date": "2026-09-01",
                            "status": "late",
                            "expected_revision": 0,
                        }
                    ]
                },
                headers=_key(),
            ).status_code
            == 201
        )
        # Deshacer op1 debe dar 409 undo_conflict y preservar el retardo de op3.
        conflict = client.post(
            f"{base}/operations/{op1['Idempotency-Key']}/undo", headers=_key()
        )
        assert conflict.status_code == 409
        assert conflict.json() == {"detail": "undo_conflict"}
        doc = client.get(base).json()
        assert doc["attendance"] == [
            {
                "student_id": s1,
                "date": "2026-09-01",
                "status": "late",
                "revision": 1,
            }
        ]


def test_undo_reverses_batch_touching_same_row_multiple_times(runtime_database, actors):
    """Un lote con múltiples pasos sobre la misma fila (ficha.set o participation.bump) se deshace."""
    (actor, scope), _ = actors
    group_id, s1, _ = _setup_group(runtime_database, actor, scope)
    app = create_app(print_poller_seconds=0)
    app.dependency_overrides[require_actor] = lambda: actor
    app.state.group_operations._clock = lambda: datetime(
        2026, 12, 6, 12, 0, tzinfo=MEXICO_TZ
    )

    with TestClient(app) as client:
        base = f"/scopes/{scope}/groups/{group_id}"
        # 1. Dos ficha.set sobre el mismo momento (alta + actualización en un mismo lote).
        ficha_op = _key()
        assert (
            client.post(
                f"{base}/operations",
                json={
                    "steps": [
                        {
                            "type": "ficha.set",
                            "moment": "m1",
                            "field": "strengths",
                            "value": "Buena participación.",
                            "expected_revision": 0,
                        },
                        {
                            "type": "ficha.set",
                            "moment": "m1",
                            "field": "opportunities",
                            "value": "Reforzar lectura.",
                            "expected_revision": 1,
                        },
                    ]
                },
                headers=ficha_op,
            ).status_code
            == 201
        )
        undo_ficha = client.post(
            f"{base}/operations/{ficha_op['Idempotency-Key']}/undo", headers=_key()
        )
        assert undo_ficha.status_code == 201
        assert client.get(base).json()["ficha_moments"] == []

        # 2. Dos participation.bump sobre el mismo alumno y fecha en un mismo lote.
        part_seed = _key()
        assert (
            client.post(
                f"{base}/operations",
                json={
                    "steps": [
                        {
                            "type": "participation.bump",
                            "student_id": s1,
                            "date": "2026-09-03",
                            "delta": 1,
                        }
                    ]
                },
                headers=part_seed,
            ).status_code
            == 201
        )
        double_bump = _key()
        assert (
            client.post(
                f"{base}/operations",
                json={
                    "steps": [
                        {
                            "type": "participation.bump",
                            "student_id": s1,
                            "date": "2026-09-03",
                            "delta": 1,
                        },
                        {
                            "type": "participation.bump",
                            "student_id": s1,
                            "date": "2026-09-03",
                            "delta": 1,
                        },
                    ]
                },
                headers=double_bump,
            ).status_code
            == 201
        )
        assert client.get(base).json()["participations"][0]["count"] == 3
        undo_part = client.post(
            f"{base}/operations/{double_bump['Idempotency-Key']}/undo", headers=_key()
        )
        assert undo_part.status_code == 201
        assert client.get(base).json()["participations"][0]["count"] == 1
