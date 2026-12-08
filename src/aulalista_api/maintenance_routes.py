"""Ruta interna de mantenimiento diario (spec 0018, decisión 22, #185)."""

from __future__ import annotations

import hmac
import os

from fastapi import FastAPI, Header
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool

from aulalista_api.maintenance import DailyMaintenanceService
from aulalista_api.materials import MaterialError

NO_STORE = {"Cache-Control": "no-store"}


def install_maintenance_routes(app: FastAPI, engine) -> DailyMaintenanceService:
    service = DailyMaintenanceService(engine)
    app.state.daily_maintenance = service

    @app.post("/internal/maintenance/daily", include_in_schema=False)
    async def run_daily_maintenance(
        x_maintenance_cron_secret: str | None = Header(default=None),
    ):
        expected = os.environ.get("AULALISTA_MAINTENANCE_CRON_SECRET", "").strip()
        if not expected:
            raise MaterialError(503, "unavailable")
        if not x_maintenance_cron_secret or not hmac.compare_digest(
            x_maintenance_cron_secret, expected
        ):
            raise MaterialError(401, "unauthorized")
        summary = await run_in_threadpool(service.run_daily)
        return JSONResponse(summary, status_code=200, headers=NO_STORE)

    return service
