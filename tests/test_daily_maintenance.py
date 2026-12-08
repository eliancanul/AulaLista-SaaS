"""Tarea diaria, purga de USAER/BAP y retención de ciclos archivados (spec 0018, #185).

Corre contra PostgreSQL real con el rol `aulalista_runtime`.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import text

from aulalista_api.app import create_app
from aulalista_api.group_operations import (
    MEXICO_TZ,
    GroupOperationsService,
    OperationsRequest,
)
from aulalista_api.maintenance import DailyMaintenanceService
from aulalista_api.school_groups import GroupCreate, SchoolCreate, SchoolGroupsService


def _count(engine, table: str, scope) -> int:
    with engine.connect() as db:
        return db.execute(
            text(f"SELECT count(*) FROM {table} WHERE scope_id = :s"), {"s": scope}
        ).scalar_one()


def _seed_group(engine, actor, scope, *, end_on: date, with_usaer: bool) -> str:
    sg = SchoolGroupsService(engine)
    sc = sg.create_school(actor, scope, uuid4(), SchoolCreate(name="Primaria Cron"))
    grp = sg.create_group(
        actor,
        scope,
        uuid4(),
        GroupCreate(
            school_id=sc["id"],
            grade="4.º A",
            start_on=date(2026, 8, 31),
            end_on=end_on,
        ),
    )
    ops = GroupOperationsService(
        engine, clock=lambda: datetime(2026, 12, 6, 12, 0, tzinfo=MEXICO_TZ)
    )
    step = {
        "type": "student.add",
        "id": str(uuid4()),
        "name": "Alumno Sintético",
        "joined_on": "2026-09-01",
    }
    if with_usaer:
        step["usaer_bap"] = "Apoyo temporal"
    ops.apply_operations(
        actor,
        scope,
        grp["id"],
        uuid4(),
        OperationsRequest.model_validate({"steps": [step]}),
    )
    return grp["id"]


def test_maintenance_endpoint_secret_guards(runtime_database, monkeypatch):
    monkeypatch.delenv("AULALISTA_MAINTENANCE_CRON_SECRET", raising=False)
    with TestClient(create_app(print_poller_seconds=0)) as client:
        # Sin secreto configurado -> 503 unavailable.
        unconfigured = client.post("/internal/maintenance/daily")
        assert unconfigured.status_code == 503
        assert unconfigured.json() == {"detail": "unavailable"}
        assert unconfigured.headers["cache-control"] == "no-store"

    monkeypatch.setenv("AULALISTA_MAINTENANCE_CRON_SECRET", "secreto-diario-sintetico")
    with TestClient(create_app(print_poller_seconds=0)) as client:
        # Sin cabecera o con secreto incorrecto -> 401 unauthorized.
        assert client.post("/internal/maintenance/daily").status_code == 401
        wrong = client.post(
            "/internal/maintenance/daily",
            headers={"X-Maintenance-Cron-Secret": "equivocado"},
        )
        assert wrong.status_code == 401
        assert wrong.json() == {"detail": "unauthorized"}

        ok = client.post(
            "/internal/maintenance/daily",
            headers={"X-Maintenance-Cron-Secret": "secreto-diario-sintetico"},
        )
        assert ok.status_code == 200
        assert ok.headers["cache-control"] == "no-store"
        body = ok.json()
        assert set(body) == {
            "ran",
            "local_date",
            "purged_sensitive",
            "purged_archived_groups",
        }
        assert body["ran"] is True

        # Segunda llamada el mismo día en CDMX no vuelve a correr.
        again = client.post(
            "/internal/maintenance/daily",
            headers={"X-Maintenance-Cron-Secret": "secreto-diario-sintetico"},
        )
        assert again.status_code == 200
        assert again.json()["ran"] is False


def test_daily_purges_expired_usaer_in_mexico_city_and_365_day_archived_groups(
    runtime_database, actors
):
    (actor_a, scope_a), (actor_b, scope_b) = actors
    # Grupo A: activo, fin 2027-07-16 -> USAER/BAP vence el 2027-07-17 en CDMX.
    _seed_group(
        runtime_database, actor_a, scope_a, end_on=date(2027, 7, 16), with_usaer=True
    )
    # Grupo B: se archiva el 2027-07-17 12:00 CDMX (18:00 UTC).
    group_b = _seed_group(
        runtime_database, actor_b, scope_b, end_on=date(2027, 7, 16), with_usaer=True
    )
    ops_b = GroupOperationsService(
        runtime_database, clock=lambda: datetime(2027, 7, 17, 12, 0, tzinfo=MEXICO_TZ)
    )
    ops_b.apply_operations(
        actor_b,
        scope_b,
        group_b,
        uuid4(),
        OperationsRequest.model_validate(
            {
                "steps": [
                    {
                        "type": "school_year.archive",
                        "confirm": True,
                        "expected_revision": 1,
                    }
                ]
            }
        ),
    )
    # Archivar ya borró USAER/BAP de B; A todavía lo conserva.
    assert _count(runtime_database, "student_sensitive", scope_b) == 0
    assert _count(runtime_database, "student_sensitive", scope_a) == 1

    # 2027-07-17 03:00 UTC = 2027-07-16 21:00 CDMX: aún no vence USAER/BAP de A.
    m1 = DailyMaintenanceService(
        runtime_database, clock=lambda: datetime(2027, 7, 17, 3, 0, tzinfo=UTC)
    )
    res1 = m1.run_daily()
    assert res1 == {
        "ran": True,
        "local_date": "2027-07-16",
        "purged_sensitive": 0,
        "purged_archived_groups": 0,
    }
    assert _count(runtime_database, "student_sensitive", scope_a) == 1

    # 2027-07-17 06:00 UTC = 2027-07-17 00:00 CDMX: purga USAER/BAP de A sin abrir el grupo.
    m2 = DailyMaintenanceService(
        runtime_database, clock=lambda: datetime(2027, 7, 17, 6, 0, tzinfo=UTC)
    )
    res2 = m2.run_daily()
    assert res2 == {
        "ran": True,
        "local_date": "2027-07-17",
        "purged_sensitive": 1,
        "purged_archived_groups": 0,
    }
    assert _count(runtime_database, "student_sensitive", scope_a) == 0

    # A los 364 días del archivado (2028-07-15, año bisiesto 2028 tiene 366 días): B NO se borra.
    m_364 = DailyMaintenanceService(
        runtime_database, clock=lambda: datetime(2028, 7, 15, 12, 0, tzinfo=MEXICO_TZ)
    )
    res_364 = m_364.run_daily()
    assert res_364["purged_archived_groups"] == 0
    assert _count(runtime_database, "class_group", scope_b) == 1

    # A los 366 días del archivado (2028-07-17): B se borra completo (incluyendo historial); A sigue intacto.
    m_366 = DailyMaintenanceService(
        runtime_database, clock=lambda: datetime(2028, 7, 17, 12, 0, tzinfo=MEXICO_TZ)
    )
    res_366 = m_366.run_daily()
    assert res_366["ran"] is True
    assert res_366["purged_archived_groups"] == 1
    for table in ("class_group", "student", "group_operation", "group_change"):
        assert _count(runtime_database, table, scope_b) == 0, table
    assert _count(runtime_database, "class_group", scope_a) == 1
    assert _count(runtime_database, "student", scope_a) == 1


def test_concurrent_daily_runs_execute_exactly_once(runtime_database):
    svc = DailyMaintenanceService(
        runtime_database, clock=lambda: datetime(2026, 12, 6, 12, 0, tzinfo=MEXICO_TZ)
    )
    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(lambda _: svc.run_daily(), [0, 1]))
    assert sorted(r["ran"] for r in results) == [False, True]
