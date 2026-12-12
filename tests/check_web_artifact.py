"""Run with the installed wheel; require production UI, no harnesses, and no demo fixtures."""

import json
import re
from pathlib import Path

from fastapi.testclient import TestClient

from aulalista_api import web
from aulalista_api.app import create_app

# Marcadores exclusivos de demostración y fixtures (spec 0018, decisión 26, issue #188).
# El bundle de producción en la wheel nunca debe contener ninguno de ellos.
FORBIDDEN_DEMO_MARKERS: tuple[str, ...] = (
    "Datos de ejemplo · no se guardan",
    "Datos de ejemplo",
    "Docente Ejemplo",
    "MemoryGroupRepository",
    "Acosta Ruiz, Mateo",
    "Beltrán Soto, Valeria",
    "Cano Díaz, Ana Sofía",
    "Benito Juárez",
    "Miguel Hidalgo",
    "ejemplo-proyecto-huerto",
    "Planeación de diciembre.pdf",
    "Cronograma escaneado.jpg",
    "ciclo-2026-2027",
    "Periódico mural de mi comunidad",
)

TEXT_SUFFIXES = {".html", ".js", ".css"}


def assert_no_demo_markers(content: str, asset_path: str) -> None:
    leaked = [marker for marker in FORBIDDEN_DEMO_MARKERS if marker in content]
    assert not leaked, (
        f"Production asset {asset_path} contains forbidden demo/fixture markers: {leaked}"
    )


def main():
    assert "site-packages" in str(Path(web.__file__).resolve()), (
        "Not an installed wheel"
    )
    manifest = json.loads((web.WEB_ROOT / "manifest.json").read_text())
    assert "index.html" in manifest
    assert all(
        not any(word in p for word in ("tests/", ".map", ".env", "src/"))
        for p in manifest
    )
    checked_text_assets = 0
    for path in manifest:
        if Path(path).suffix in TEXT_SUFFIXES:
            text = (web.WEB_ROOT / path).read_text(encoding="utf-8")
            assert_no_demo_markers(text, path)
            checked_text_assets += 1
    assert checked_text_assets >= 2, (
        "Expected HTML + hashed JS bundle in production wheel"
    )

    with TestClient(create_app(), base_url="https://testserver") as client:
        response = client.get("/")
        assert response.status_code == 200
        html = response.text
        assert "ws://127.0.0.1" not in html
        assert "https://accounts.google.com/gsi/client" in html
        assert "frame-src https://accounts.google.com/gsi/" in html
        links = re.findall(r'(?:src|href)="(/[^\"]+)"', html)
        assert links
        for link in links:
            assert client.get(link).status_code == 200, "Missing production asset"
        for path, entry in manifest.items():
            result = client.get("/" + path)
            assert result.status_code == 200
            assert result.headers["x-content-type-options"] == "nosniff"
            assert result.headers["content-type"].startswith(entry["mime"])
        assert client.get("/tests/acenta.html").status_code == 404
        assert client.get("/auth/session").status_code == 401
        assert client.get("/health/live").status_code == 200
    print(
        f"Installed production wheel: {len(manifest)} frontend files verified "
        f"({checked_text_assets} text assets clean of demo fixtures)"
    )


if __name__ == "__main__":
    main()
