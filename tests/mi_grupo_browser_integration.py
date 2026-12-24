"""Browser → production UI bundle → real auth/HTTP → PostgreSQL 17 (`aulalista_runtime`)."""

import base64
import os
import socket
import subprocess
import threading
import time
from datetime import date
from pathlib import Path

import uvicorn
from browser_integration import run_process_group
from fastapi import HTTPException
from sqlalchemy import text
from test_auth_integration import CapturingSender

from aulalista_api.app import create_app
from aulalista_api.openai_agent_chat import FakeAgentChatProvider

WEB_DIR = Path(__file__).resolve().parents[1] / "web"
PLAYWRIGHT_COMMAND = [
    "npx",
    "--no-install",
    "playwright",
    "test",
    "--config",
    "playwright.mi-grupo.config.ts",
]


def test_mi_grupo_runner_discovers_the_connected_journey():
    result = subprocess.run(
        [*PLAYWRIGHT_COMMAND, "--list"],
        cwd=WEB_DIR,
        capture_output=True,
        text=True,
        check=True,
        timeout=20,
    )
    assert "Total: 1 test in 1 file" in result.stdout


def _pick_free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def test_mi_grupo_reload_and_offline_through_real_api(runtime_database, monkeypatch):
    assert (WEB_DIR / "dist" / "index.html").is_file(), (
        "Production bundle missing: run `npm --prefix web run build` first."
    )
    web_port = _pick_free_port()
    monkeypatch.setenv("AULALISTA_DB_TIMEOUT_SECONDS", "10")
    monkeypatch.setenv("AULALISTA_AUTH_ORIGIN", f"http://localhost:{web_port}")
    monkeypatch.setenv(
        "AULALISTA_AUTH_HMAC_KEY",
        base64.urlsafe_b64encode(b"mi-grupo-browser-key-only-32byte").decode(),
    )
    monkeypatch.delenv("AULALISTA_GOOGLE_CLIENT_ID", raising=False)
    # Sólo el modelo es de prueba; el PDF, Documentos y la descarga son los reales.
    provider = FakeAgentChatProvider()
    provider.decisions = {
        "A [A1] se le hizo tarde": (
            "asistencia",
            {
                "estado": "retardo",
                "todos": False,
                "alumnos": ["A1"],
                "no_encontrados": [],
                "fecha": date.today().isoformat(),
            },
        ),
        "Arma la ficha de grupo": ("ficha_grupo", {"momento": "m1"}),
    }
    app = create_app(agent_chat_provider=provider)
    sender = CapturingSender()
    app.state.auth.sender = sender
    assert not app.dependency_overrides

    @app.get("/__test__/mailbox")
    def test_mailbox(email: str):
        # Exists exclusively in this explicit test module, never packaged runtime.
        with sender.lock:
            for target, code in reversed(sender.messages):
                if target == email:
                    return {"code": code}
        raise HTTPException(404)

    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
        server = uvicorn.Server(
            uvicorn.Config(
                app,
                access_log=False,
                log_level="warning",
                ws="none",
                proxy_headers=False,
            )
        )
        worker = threading.Thread(
            target=server.run, kwargs={"sockets": [listener]}, daemon=True
        )
        worker.start()
        try:
            deadline = time.monotonic() + 10
            while not server.started:
                assert worker.is_alive(), "Test API exited before startup"
                assert time.monotonic() < deadline, "Test API startup timed out"
                time.sleep(0.05)
            run_process_group(
                [*PLAYWRIGHT_COMMAND, "--reporter=line"],
                cwd=WEB_DIR,
                env={
                    **os.environ,
                    "AULALISTA_AUTH_E2E_API_URL": f"http://127.0.0.1:{port}",
                    "AULALISTA_MI_GRUPO_E2E_PORT": str(web_port),
                },
                timeout=300,
            )
        finally:
            server.should_exit = True
            worker.join(timeout=10)
            assert not worker.is_alive(), "Test API did not shut down"

    # Cross-check final PostgreSQL state directly under aulalista_runtime.
    with runtime_database.connect() as conn:
        schools = conn.execute(
            text("SELECT name, shift FROM school ORDER BY created_at ASC")
        ).all()
        assert schools == [
            ("Primaria Reforma", "Matutino"),
            ("Primaria Juárez", "Vespertino"),
        ]
        groups = (
            conn.execute(text("SELECT grade FROM class_group ORDER BY created_at ASC"))
            .scalars()
            .all()
        )
        assert groups == ["4.º A", "5.º B"]
        period_count = conn.execute(
            text("SELECT count(*) FROM group_period")
        ).scalar_one()
        assert period_count == 6  # 3 trimesters per group

        student_names = (
            conn.execute(text("SELECT name FROM student ORDER BY name ASC"))
            .scalars()
            .all()
        )
        assert student_names == [
            "Alarcón Méndez, Sofía",
            "Bautista Cruz, Mateo",
            "Domínguez Ruiz, Diego",
            "Estrada Luna, Camila",
        ]
        # Deleted student (Cárdenas Soto, Valentina) and her USAER/BAP + history are gone.
        assert (
            conn.execute(text("SELECT count(*) FROM student_sensitive")).scalar_one()
            == 0
        )
        leaked_history = conn.execute(
            text(
                "SELECT count(*) FROM group_change "
                "WHERE before::text ILIKE '%Valentina%' OR after::text ILIKE '%Valentina%'"
            )
        ).scalar_one()
        assert leaked_history == 0

        # Attendance persisted from both Bitácora and Luna.
        att_statuses = sorted(
            conn.execute(text("SELECT status FROM attendance_mark")).scalars().all()
        )
        # «absent» se marcó con la sesión vencida y llegó al volver a entrar (#225).
        assert att_statuses == ["absent", "present"]

        # Ficha de grupo manual field persisted via Luna ficha.set.
        ficha_count = conn.execute(
            text("SELECT count(*) FROM ficha_moment WHERE moment = 'm1'")
        ).scalar_one()
        assert ficha_count == 1
