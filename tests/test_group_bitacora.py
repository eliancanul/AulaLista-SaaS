"""Bitácora persistente (spec 0018, issue #182).

Asistencia, lista cerrada, participación, conducta, anexos y marcas contra
PostgreSQL real con el rol `aulalista_runtime`.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime
from uuid import uuid4

from fastapi.testclient import TestClient

from aulalista_api.annexes import AnnexCreateRequest, Annexes
from aulalista_api.app import create_app
from aulalista_api.group_operations import (
    MEXICO_TZ,
    GroupOperationsService,
    OperationsRequest,
)
from aulalista_api.material_routes import require_actor
from aulalista_api.openai_annex import DeterministicFakeAnnexGenerator
from aulalista_api.school_groups import GroupCreate, SchoolCreate, SchoolGroupsService


def _key():
    return {"Idempotency-Key": str(uuid4())}


def _setup_group_with_students(engine, actor, scope):
    svc = SchoolGroupsService(engine)
    sc = svc.create_school(
        actor, scope, uuid4(), SchoolCreate(name="Primaria Bitácora")
    )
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
                        "name": "Mateo",
                        "joined_on": "2026-08-31",
                    },
                    {
                        "type": "student.add",
                        "id": str(s2),
                        "name": "Ximena",
                        "joined_on": "2026-08-31",
                    },
                    {
                        "type": "student.add",
                        "id": str(s3),
                        "name": "Diego",
                        "joined_on": "2026-10-01",
                    },
                    {
                        "type": "non_class_day.set",
                        "date": "2026-09-16",
                        "reason": "holiday",
                        "label": "Independencia",
                        "expected_revision": 0,
                    },
                ]
            }
        ),
    )
    return grp["id"], str(s1), str(s2), str(s3)


def test_attendance_open_close_cas_and_class_day_rules(runtime_database, actors):
    (actor, scope), _ = actors
    group_id, s1, s2, s3 = _setup_group_with_students(runtime_database, actor, scope)
    app = create_app(print_poller_seconds=0)
    app.dependency_overrides[require_actor] = lambda: actor
    app.state.group_operations._clock = lambda: datetime(
        2026, 12, 6, 12, 0, tzinfo=MEXICO_TZ
    )

    with TestClient(app) as client:
        base = f"/scopes/{scope}/groups/{group_id}"

        # Sábado (2026-09-05) y día sin clase (2026-09-16) se rechazan con 422 not_class_day.
        for bad_date in ("2026-09-05", "2026-09-16"):
            r = client.post(
                f"{base}/operations",
                json={
                    "steps": [
                        {
                            "type": "attendance.set",
                            "student_id": s1,
                            "date": bad_date,
                            "status": "absent",
                            "expected_revision": 0,
                        }
                    ]
                },
                headers=_key(),
            )
            assert r.status_code == 422
            assert r.json() == {"detail": "not_class_day"}

        # Alumno inscrito el 2026-10-01 no puede tener asistencia el 2026-09-01.
        not_enr = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "attendance.set",
                        "student_id": s3,
                        "date": "2026-09-01",
                        "status": "absent",
                        "expected_revision": 0,
                    }
                ]
            },
            headers=_key(),
        )
        assert not_enr.status_code == 422
        assert not_enr.json() == {"detail": "not_enrolled"}

        # Con lista abierta, «present» se guarda explícitamente y «absent» también.
        r1 = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "attendance.set",
                        "student_id": s1,
                        "date": "2026-09-01",
                        "status": "present",
                        "expected_revision": 0,
                    },
                    {
                        "type": "attendance.set",
                        "student_id": s2,
                        "date": "2026-09-01",
                        "status": "absent",
                        "expected_revision": 0,
                    },
                ]
            },
            headers=_key(),
        )
        assert r1.status_code == 201
        doc = client.get(base).json()
        assert len(doc["attendance"]) == 2
        assert doc["attendance_taken"] == []

        # Cerrar lista (idempotente) y cambiar s2 de absent -> present elimina la fila.
        close_res = client.post(
            f"{base}/operations",
            json={"steps": [{"type": "attendance.close", "date": "2026-09-01"}]},
            headers=_key(),
        )
        assert close_res.status_code == 201
        # Repetir close con otra clave sigue siendo 201 sin error.
        assert (
            client.post(
                f"{base}/operations",
                json={"steps": [{"type": "attendance.close", "date": "2026-09-01"}]},
                headers=_key(),
            ).status_code
            == 201
        )

        # CAS obsoleto (expected_revision=0 cuando ya existe rev=1) -> 409 conflict.
        stale = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "attendance.set",
                        "student_id": s2,
                        "date": "2026-09-01",
                        "status": "late",
                        "expected_revision": 0,
                    }
                ]
            },
            headers=_key(),
        )
        assert stale.status_code == 409
        assert stale.json()["current"]["status"] == "absent"

        # Cambiar s2 a late (rev 1 -> 2) y luego a present en día cerrado (borra fila).
        late = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "attendance.set",
                        "student_id": s2,
                        "date": "2026-09-01",
                        "status": "late",
                        "expected_revision": 1,
                    }
                ]
            },
            headers=_key(),
        )
        assert late.status_code == 201
        back_present = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "attendance.set",
                        "student_id": s2,
                        "date": "2026-09-01",
                        "status": "present",
                        "expected_revision": 2,
                    }
                ]
            },
            headers=_key(),
        )
        assert back_present.status_code == 201
        assert back_present.json()["changes"][0]["value"] is None

        doc2 = client.get(base).json()
        assert doc2["attendance_taken"] == ["2026-09-01"]
        assert [a["student_id"] for a in doc2["attendance"]] == [s1]


def test_concurrent_participation_bumps_sum_to_two_and_behavior(
    runtime_database, actors
):
    (actor, scope), _ = actors
    group_id, s1, _, _ = _setup_group_with_students(runtime_database, actor, scope)
    svc = GroupOperationsService(
        runtime_database, clock=lambda: datetime(2026, 12, 6, 12, 0, tzinfo=MEXICO_TZ)
    )

    def bump(_):
        return svc.apply_operations(
            actor,
            scope,
            group_id,
            uuid4(),
            OperationsRequest.model_validate(
                {
                    "steps": [
                        {
                            "type": "participation.bump",
                            "student_id": s1,
                            "date": "2026-09-02",
                            "delta": 1,
                        }
                    ]
                }
            ),
        )

    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(bump, [0, 1]))

    # Bajar 1 queda en 1, y agregar nota de conducta funciona en la misma fecha.
    note_id = str(uuid4())
    svc.apply_operations(
        actor,
        scope,
        group_id,
        uuid4(),
        OperationsRequest.model_validate(
            {
                "steps": [
                    {
                        "type": "participation.bump",
                        "student_id": s1,
                        "date": "2026-09-02",
                        "delta": -1,
                    },
                    {
                        "type": "behavior.add",
                        "id": note_id,
                        "student_id": s1,
                        "date": "2026-09-02",
                        "note": "Ayudó a explicar fracciones al equipo.",
                    },
                ]
            }
        ),
    )

    app = create_app(print_poller_seconds=0)
    app.dependency_overrides[require_actor] = lambda: actor
    with TestClient(app) as client:
        doc = client.get(f"/scopes/{scope}/groups/{group_id}").json()
    assert doc["participations"] == [
        {"student_id": s1, "date": "2026-09-02", "count": 1, "revision": 3}
    ]
    assert doc["behavior_notes"] == [
        {
            "id": note_id,
            "student_id": s1,
            "date": "2026-09-02",
            "note": "Ayudó a explicar fracciones al equipo.",
            "revision": 1,
        }
    ]


def test_annexes_marks_and_mark_all_done_respects_absences_and_exceptions(
    runtime_database, actors
):
    (actor, scope), (other_actor, other_scope) = actors
    group_id, s1, s2, s3 = _setup_group_with_students(runtime_database, actor, scope)

    # Crear un anexo imprimible en el ámbito propio y otro en ámbito ajeno.
    annex_svc = Annexes(runtime_database, DeterministicFakeAnnexGenerator())
    sample_content = {
        "subtitle": "Matemáticas · 4.º A",
        "student_header_fields": ["Nombre", "Fecha"],
        "sections": [
            {
                "heading": "Actividad",
                "prompt": "Resuelve.",
                "items": [{"kind": "exercise", "text": "1/2 + 1/4", "answer_lines": 1}],
            }
        ],
    }
    own_printable = annex_svc.create_manual(
        actor,
        scope,
        AnnexCreateRequest.model_validate(
            {
                "title": "Hoja de fracciones",
                "subject": "Matemáticas",
                "grade": "4.º A",
                "topic": "Fracciones",
                "instructions": "Resuelve con lápiz.",
                "content": sample_content,
            }
        ),
    )["id"]
    foreign_printable = annex_svc.create_manual(
        other_actor,
        other_scope,
        AnnexCreateRequest.model_validate(
            {
                "title": "Ajeno",
                "subject": "Matemáticas",
                "grade": "4.º A",
                "topic": "Fracciones",
                "instructions": "Resuelve con lápiz.",
                "content": sample_content,
            }
        ),
    )["id"]

    app = create_app(print_poller_seconds=0)
    app.dependency_overrides[require_actor] = lambda: actor
    app.state.group_operations._clock = lambda: datetime(
        2026, 12, 6, 12, 0, tzinfo=MEXICO_TZ
    )

    with TestClient(app) as client:
        base = f"/scopes/{scope}/groups/{group_id}"
        # printable_annex_id de otro ámbito -> 404.
        bad_link = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "annex.add",
                        "id": str(uuid4()),
                        "date": "2026-10-05",
                        "title": "Intruso",
                        "printable_annex_id": foreign_printable,
                    }
                ]
            },
            headers=_key(),
        )
        assert bad_link.status_code == 404

        # URL no https -> 422.
        bad_url = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "annex.add",
                        "id": str(uuid4()),
                        "date": "2026-10-05",
                        "title": "Anexo",
                        "drive_url": "http://inseguro.test/doc",
                    }
                ]
            },
            headers=_key(),
        )
        assert bad_url.status_code == 422

        # El 2026-10-05 están inscritos s1, s2 y s3.
        # s1 faltó, s2 ya tiene excepción done=False con nota, s3 no tiene marca.
        annex_id = str(uuid4())
        setup = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "attendance.set",
                        "student_id": s1,
                        "date": "2026-10-05",
                        "status": "absent",
                        "expected_revision": 0,
                    },
                    {
                        "type": "annex.add",
                        "id": annex_id,
                        "date": "2026-10-05",
                        "title": "Anexo 4 · Fracciones",
                        "subject": "Matemáticas",
                        "drive_url": "https://drive.google.com/file/d/ejemplo",
                        "printable_annex_id": own_printable,
                    },
                    {
                        "type": "annex.mark",
                        "annex_id": annex_id,
                        "student_id": s2,
                        "done": False,
                        "note": "Olvidó cuaderno",
                        "expected_revision": 0,
                    },
                ]
            },
            headers=_key(),
        )
        assert setup.status_code == 201

        # «Todos cumplieron» sólo marca a s3 (omite a s1 ausente y respeta la excepción de s2).
        fill = client.post(
            f"{base}/operations",
            json={"steps": [{"type": "annex.mark_all_done", "annex_id": annex_id}]},
            headers=_key(),
        )
        assert fill.status_code == 201
        assert len(fill.json()["changes"]) == 1
        assert fill.json()["changes"][0]["key"] == {
            "annex_id": annex_id,
            "student_id": s3,
        }

        # Actualizar done de s2 sin pasar `note` conserva «Olvidó cuaderno».
        upd = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "annex.mark",
                        "annex_id": annex_id,
                        "student_id": s2,
                        "done": True,
                        "expected_revision": 1,
                    }
                ]
            },
            headers=_key(),
        )
        assert upd.status_code == 201
        assert upd.json()["changes"][0]["value"]["note"] == "Olvidó cuaderno"

        # Quitar marca de s3 con done=None.
        rm = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "annex.mark",
                        "annex_id": annex_id,
                        "student_id": s3,
                        "done": None,
                        "expected_revision": 1,
                    }
                ]
            },
            headers=_key(),
        )
        assert rm.status_code == 201
        assert rm.json()["changes"][0]["value"] is None

        doc = client.get(base).json()
        assert len(doc["annexes"]) == 1
        assert doc["annexes"][0]["printable_annex_id"] == own_printable
        assert doc["annex_marks"] == [
            {
                "annex_id": annex_id,
                "student_id": s2,
                "done": True,
                "note": "Olvidó cuaderno",
                "revision": 2,
            }
        ]


def test_bitacora_rejects_dates_outside_school_year_or_without_bounds(
    runtime_database, actors
):
    """Fechas antes del inicio, tras el fin o sin ciclo configurado -> 422 not_class_day."""
    (actor, scope), _ = actors
    svc = SchoolGroupsService(runtime_database)
    sc = svc.create_school(
        actor, scope, uuid4(), SchoolCreate(name="Primaria Limites Ciclo")
    )
    # 1. Grupo con ciclo 2026-08-31 .. 2027-07-16 y alumno inscrito desde 2026-08-01.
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
    # 2. Grupo sin fechas de ciclo configuradas.
    grp_no_year = svc.create_group(
        actor,
        scope,
        uuid4(),
        GroupCreate(school_id=sc["id"], grade="4.º B"),
    )
    ops = GroupOperationsService(
        runtime_database, clock=lambda: datetime(2027, 8, 1, 12, 0, tzinfo=MEXICO_TZ)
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
                        "joined_on": "2026-08-01",
                    }
                ]
            }
        ),
    )
    ops.apply_operations(
        actor,
        scope,
        grp_no_year["id"],
        uuid4(),
        OperationsRequest.model_validate(
            {
                "steps": [
                    {
                        "type": "student.add",
                        "id": str(s2),
                        "name": "Ximena",
                        "joined_on": "2026-08-01",
                    }
                ]
            }
        ),
    )

    app = create_app(print_poller_seconds=0)
    app.dependency_overrides[require_actor] = lambda: actor
    app.state.group_operations._clock = lambda: datetime(
        2027, 8, 1, 12, 0, tzinfo=MEXICO_TZ
    )

    with TestClient(app) as client:
        base = f"/scopes/{scope}/groups/{grp['id']}"
        # Antes del inicio del ciclo (lunes 2026-08-24) -> 422 not_class_day.
        before = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "attendance.set",
                        "student_id": str(s1),
                        "date": "2026-08-24",
                        "status": "absent",
                        "expected_revision": 0,
                    }
                ]
            },
            headers=_key(),
        )
        assert before.status_code == 422
        assert before.json() == {"detail": "not_class_day"}

        # Después del fin del ciclo (lunes 2027-07-19) -> 422 not_class_day.
        after = client.post(
            f"{base}/operations",
            json={
                "steps": [
                    {
                        "type": "participation.bump",
                        "student_id": str(s1),
                        "date": "2027-07-19",
                        "delta": 1,
                    }
                ]
            },
            headers=_key(),
        )
        assert after.status_code == 422
        assert after.json() == {"detail": "not_class_day"}

        # Sin ciclo configurado -> 422 not_class_day.
        no_year = client.post(
            f"/scopes/{scope}/groups/{grp_no_year['id']}/operations",
            json={
                "steps": [
                    {
                        "type": "attendance.set",
                        "student_id": str(s2),
                        "date": "2026-09-01",
                        "status": "absent",
                        "expected_revision": 0,
                    }
                ]
            },
            headers=_key(),
        )
        assert no_year.status_code == 422
        assert no_year.json() == {"detail": "not_class_day"}
