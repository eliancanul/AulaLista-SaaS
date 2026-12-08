"""Tarea diaria de retención y purga de USAER/BAP y ciclos archivados (spec 0018, #185).

Corre como máximo una vez por fecha local en `America/Mexico_City` gracias a
`INSERT INTO maintenance_run ... ON CONFLICT DO NOTHING`. Devuelve únicamente
conteos sin identificadores ni datos privados.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import delete, select, text
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session

from aulalista_api.group_operations import MEXICO_TZ, default_now_mx
from aulalista_api.group_records import (
    GroupSchoolYear,
    MaintenanceRun,
    StudentSensitive,
)

DAILY_JOB_NAME = "daily"
ARCHIVED_RETENTION_DAYS = 365


class DailyMaintenanceService:
    """Purga USAER/BAP vencido y grupos archivados hace más de un año."""

    def __init__(
        self, engine: Engine, *, clock: Callable[[], datetime] = default_now_mx
    ) -> None:
        self.engine = engine
        self._clock = clock

    def run_daily(self) -> dict[str, Any]:
        now_mx = self._clock().astimezone(MEXICO_TZ)
        local_date = now_mx.date()
        now_utc = now_mx.astimezone(UTC)
        archive_cutoff = now_utc - timedelta(days=ARCHIVED_RETENTION_DAYS)

        with Session(self.engine) as session, session.begin():
            claimed = session.execute(
                pg_insert(MaintenanceRun)
                .values(job=DAILY_JOB_NAME, local_date=local_date)
                .on_conflict_do_nothing(index_elements=["job", "local_date"])
                .returning(MaintenanceRun.job)
            ).scalar_one_or_none()

            if claimed is None:
                return {
                    "ran": False,
                    "local_date": local_date.isoformat(),
                    "purged_sensitive": 0,
                    "purged_archived_groups": 0,
                }

            deleted_sensitive = session.execute(
                delete(StudentSensitive).where(
                    StudentSensitive.expires_on <= local_date
                )
            ).rowcount

            expired_groups = session.execute(
                select(GroupSchoolYear.scope_id, GroupSchoolYear.group_id)
                .where(
                    GroupSchoolYear.status == "archived",
                    GroupSchoolYear.archived_at <= archive_cutoff,
                )
                .order_by(GroupSchoolYear.scope_id, GroupSchoolYear.group_id)
            ).all()

            purged_groups = 0
            for scope_id, group_id in expired_groups:
                purged_groups += int(
                    session.execute(
                        text("SELECT purge_group(:scope, :group)"),
                        {"scope": scope_id, "group": group_id},
                    ).scalar_one()
                )

            counts = {
                "purged_sensitive": int(deleted_sensitive or 0),
                "purged_archived_groups": purged_groups,
            }
            run_row = session.get(MaintenanceRun, (DAILY_JOB_NAME, local_date))
            if run_row is not None:
                run_row.finished_at = now_utc
                run_row.result = counts
            session.flush()

        return {
            "ran": True,
            "local_date": local_date.isoformat(),
            **counts,
        }
