"""API de escuelas, grupos, materias y selección activa (spec 0018, issue #179).

Todo corre contra PostgreSQL real con el rol runtime sin privilegios de dueño.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import text
from test_auth_integration import ORIGIN, login
from test_auth_integration import auth_factory as auth_factory

from aulalista_api.agent_chat import AgentChatService, AgentTurnRequest
from aulalista_api.app import create_app
from aulalista_api.curriculum import CurricularProfileUpsertRequest, CurriculumService
from aulalista_api.material_routes import require_actor
from aulalista_api.materials import MaterialError
from aulalista_api.openai_agent_chat import FakeAgentChatProvider
from aulalista_api.school_groups import (
    MAX_GROUPS,
    MAX_SCHOOLS,
    MAX_SUBJECTS_PER_GROUP,
    GroupCreate,
    SchoolCreate,
    SchoolGroupsService,
    SubjectCreate,
)


def make_group(
    engine,
    actor,
    scope,
    *,
    school="Escuela Sintética",
    grade="4.º A",
    subjects=("Matemáticas", "Español"),
) -> dict:
    """Escuela + grupo + materias de prueba; devuelve el documento del grupo."""
    service = SchoolGroupsService(engine)
    created = service.create_school(actor, scope, uuid4(), SchoolCreate(name=school))
    return service.create_group(
        actor,
        scope,
        uuid4(),
        GroupCreate(school_id=created["id"], grade=grade, subjects=list(subjects)),
    )


def _rows(engine, table, scope):
    with engine.connect() as db:
        return db.execute(
            text(f"SELECT count(*) FROM {table} WHERE scope_id = :s"), {"s": scope}
        ).scalar_one()


def _key():
    return {"Idempotency-Key": str(uuid4())}


def test_empty_account_has_no_schools_groups_or_selection(runtime_database, actors):
    (actor, scope), _ = actors
    app = create_app(print_poller_seconds=0)
    app.dependency_overrides[require_actor] = lambda: actor
    with TestClient(app) as client:
        for path, expected in (
            ("schools", {"items": []}),
            ("groups", {"items": []}),
            (
                "workspace-selection",
                {
                    "group_id": None,
                    "subject_id": None,
                    "agent_mode": "orchestrator",
                    "revision": 0,
                },
            ),
        ):
            response = client.get(f"/scopes/{scope}/{path}")
            assert response.status_code == 200
            assert response.headers["cache-control"] == "no-store"
            assert response.json() == expected
        # La API anterior con escuelas por defecto ya no existe.
        assert client.get(f"/scopes/{scope}/school-spaces").status_code == 404


def test_crud_selection_revisions_and_idempotent_create(runtime_database, actors):
    (actor, scope), _ = actors
    app = create_app(print_poller_seconds=0)
    app.dependency_overrides[require_actor] = lambda: actor
    with TestClient(app) as client:
        base = f"/scopes/{scope}"
        key = _key()
        body = {"name": "  Primaria Sintética  ", "shift": "Vespertino"}
        created = client.post(f"{base}/schools", json=body, headers=key)
        assert created.status_code == 201
        assert created.headers["cache-control"] == "no-store"
        school = created.json()
        assert school["id"] == key["Idempotency-Key"]
        assert (school["name"], school["shift"], school["revision"]) == (
            "Primaria Sintética",
            "Vespertino",
            1,
        )
        assert school["color"] == "#964e3b"
        # Mismo Idempotency-Key y misma solicitud: misma fila, sin duplicar.
        replay = client.post(f"{base}/schools", json=body, headers=key)
        assert replay.status_code == 201 and replay.json() == school
        # Misma clave con otra solicitud: 409.
        other = client.post(f"{base}/schools", json={"name": "Otra"}, headers=key)
        assert other.status_code == 409
        assert _rows(runtime_database, "school", scope) == 1

        for bad in (
            {"name": ""},
            {"name": "x" * 121},
            {"name": "a\x00b"},
            {"name": "ok", "color": "rojo"},
            {"name": "ok", "extra": 1},
        ):
            response = client.post(f"{base}/schools", json=bad, headers=_key())
            assert response.status_code == 422, bad

        group_key = _key()
        group_body = {
            "school_id": school["id"],
            "grade": "5.º B",
            "subjects": ["Matemáticas", "Historia"],
        }
        group = client.post(
            f"{base}/groups",
            json=group_body,
            headers=group_key,
        )
        assert group.status_code == 201
        group = group.json()
        assert [s["name"] for s in group["subjects"]] == ["Matemáticas", "Historia"]
        assert [s["position"] for s in group["subjects"]] == [0, 1]
        assert (
            client.post(f"{base}/groups", json=group_body, headers=group_key).json()
            == group
        )
        assert (
            client.post(
                f"{base}/groups",
                json={**group_body, "subjects": ["Matemáticas"]},
                headers=group_key,
            ).status_code
            == 409
        )
        missing_school = client.post(
            f"{base}/groups",
            json={"school_id": str(uuid4()), "grade": "1.º A"},
            headers=_key(),
        )
        assert missing_school.status_code == 404

        subject = client.post(
            f"{base}/groups/{group['id']}/subjects",
            json={"name": "Geografía", "active_topic": "Ríos"},
            headers=_key(),
        )
        assert subject.status_code == 201
        assert subject.json()["position"] == 2

        renamed = client.patch(
            f"{base}/schools/{school['id']}",
            json={"name": "Primaria Renombrada", "expected_revision": 1},
        )
        assert renamed.status_code == 200
        assert renamed.json()["revision"] == 2
        stale = client.patch(
            f"{base}/schools/{school['id']}",
            json={"name": "Tarde", "expected_revision": 1},
        )
        assert stale.status_code == 409
        assert stale.json()["detail"] == "conflict"
        assert stale.json()["current"]["name"] == "Primaria Renombrada"

        patched = client.patch(
            f"{base}/groups/{group['id']}/subjects/{subject.json()['id']}",
            json={"active_topic": "Montañas"},
        )
        assert patched.json()["active_topic"] == "Montañas"
        assert patched.json()["revision"] == 2

        selection = client.put(
            f"{base}/workspace-selection",
            json={
                "group_id": group["id"],
                "subject_id": group["subjects"][1]["id"],
                "agent_mode": "subject",
            },
        )
        assert selection.status_code == 200
        assert selection.json()["subject_id"] == group["subjects"][1]["id"]
        assert client.get(f"{base}/workspace-selection").json() == selection.json()
        # Una materia de otro grupo o inexistente no se puede seleccionar.
        assert (
            client.put(
                f"{base}/workspace-selection",
                json={"group_id": group["id"], "subject_id": str(uuid4())},
            ).status_code
            == 404
        )
        assert (
            client.put(
                f"{base}/workspace-selection", json={"subject_id": str(uuid4())}
            ).status_code
            == 422
        )

        listed = client.get(f"{base}/groups").json()["items"]
        assert [g["id"] for g in listed] == [group["id"]]
        assert [s["name"] for s in listed[0]["subjects"]] == [
            "Matemáticas",
            "Historia",
            "Geografía",
        ]


def test_without_session_fails_closed(runtime_database, actors):
    (_, scope), _ = actors
    group = str(uuid4())
    with TestClient(create_app(print_poller_seconds=0)) as client:
        for method, path in (
            ("GET", "schools"),
            ("POST", "schools"),
            ("GET", "groups"),
            ("POST", "groups"),
            ("PATCH", f"groups/{group}"),
            ("DELETE", f"groups/{group}"),
            ("POST", f"groups/{group}/subjects"),
            ("GET", "workspace-selection"),
            ("PUT", "workspace-selection"),
        ):
            response = client.request(
                method, f"/scopes/{scope}/{path}", json={}, headers=_key()
            )
            assert response.status_code == 401, (method, path)
            assert response.headers["cache-control"] == "no-store"


def test_origin_csrf_and_cross_account_isolation(auth_factory, runtime_database):
    factory, sender = auth_factory
    with factory() as client:
        a = login(client, sender, "school-a@example.test")
        good = {"Origin": ORIGIN, "X-CSRF-Token": a["csrf_token"]}
        base_a = f"/scopes/{a['scope_id']}"

        for headers in (
            {"Origin": ORIGIN},
            {"Origin": "https://evil.example", "X-CSRF-Token": a["csrf_token"]},
            {"X-CSRF-Token": a["csrf_token"]},
            {"Origin": ORIGIN, "X-CSRF-Token": "forged"},
        ):
            denied = client.post(
                f"{base_a}/schools",
                json={"name": "Sin CSRF"},
                headers={**headers, **_key()},
            )
            assert denied.status_code == 403, headers
        assert client.get(f"{base_a}/schools").json() == {"items": []}

        school = client.post(
            f"{base_a}/schools", json={"name": "Escuela A"}, headers={**good, **_key()}
        ).json()
        group = client.post(
            f"{base_a}/groups",
            json={"school_id": school["id"], "grade": "3.º A", "subjects": ["Arte"]},
            headers={**good, **_key()},
        ).json()
        subject = group["subjects"][0]

        b = login(client, sender, "school-b@example.test")
        good_b = {"Origin": ORIGIN, "X-CSRF-Token": b["csrf_token"]}
        base_b = f"/scopes/{b['scope_id']}"
        assert client.get(f"{base_b}/schools").json() == {"items": []}
        assert client.get(f"{base_b}/groups").json() == {"items": []}

        def same_404(response):
            assert response.status_code == 404
            assert response.json() == {"detail": "not_found"}
            assert response.headers["cache-control"] == "no-store"

        # Leer el ámbito de A.
        for path in ("schools", "groups", "workspace-selection"):
            same_404(client.get(f"{base_a}/{path}"))
        # Escribir y borrar recursos de A, desde el ámbito de A y desde el propio.
        for base in (base_a, base_b):
            same_404(
                client.patch(
                    f"{base}/schools/{school['id']}",
                    json={"name": "Robada"},
                    headers=good_b,
                )
            )
            same_404(
                client.request(
                    "DELETE",
                    f"{base}/schools/{school['id']}",
                    json={"confirm": "Escuela A"},
                    headers=good_b,
                )
            )
            same_404(
                client.patch(
                    f"{base}/groups/{group['id']}", json={"grade": "X"}, headers=good_b
                )
            )
            same_404(
                client.request(
                    "DELETE",
                    f"{base}/groups/{group['id']}",
                    json={"confirm": "3.º A"},
                    headers=good_b,
                )
            )
            same_404(
                client.post(
                    f"{base}/groups/{group['id']}/subjects",
                    json={"name": "Intrusa"},
                    headers={**good_b, **_key()},
                )
            )
            same_404(
                client.patch(
                    f"{base}/groups/{group['id']}/subjects/{subject['id']}",
                    json={"name": "Intrusa"},
                    headers=good_b,
                )
            )
            same_404(
                client.request(
                    "DELETE",
                    f"{base}/groups/{group['id']}/subjects/{subject['id']}",
                    json={"confirm": "Arte"},
                    headers=good_b,
                )
            )
        same_404(
            client.put(
                f"{base_b}/workspace-selection",
                json={"group_id": group["id"]},
                headers=good_b,
            )
        )
        # Un grupo de A no sirve para crear un grupo en una escuela de B, ni al revés.
        same_404(
            client.post(
                f"{base_b}/groups",
                json={"school_id": school["id"], "grade": "1.º A"},
                headers={**good_b, **_key()},
            )
        )
    # Lo de A sigue intacto.
    with runtime_database.connect() as db:
        rows = db.execute(
            text("""SELECT s.name, g.grade, gs.name FROM school s
                JOIN class_group g ON g.school_id = s.id
                JOIN group_subject gs ON gs.group_id = g.id""")
        ).all()
    assert [tuple(r) for r in rows] == [("Escuela A", "3.º A", "Arte")]


def test_per_account_limits(runtime_database, actors):
    (actor, scope), (other_actor, other_scope) = actors
    service = SchoolGroupsService(runtime_database)
    schools = [
        service.create_school(actor, scope, uuid4(), SchoolCreate(name=f"E{i}"))
        for i in range(MAX_SCHOOLS)
    ]
    with pytest.raises(MaterialError) as error:
        service.create_school(actor, scope, uuid4(), SchoolCreate(name="Sobra"))
    assert (error.value.status, error.value.detail) == (422, "limit_reached")
    # El límite es por cuenta.
    service.create_school(other_actor, other_scope, uuid4(), SchoolCreate(name="B"))

    groups = [
        service.create_group(
            actor,
            scope,
            uuid4(),
            GroupCreate(school_id=schools[i % MAX_SCHOOLS]["id"], grade=f"{i}.º"),
        )
        for i in range(MAX_GROUPS)
    ]
    with pytest.raises(MaterialError) as error:
        service.create_group(
            actor, scope, uuid4(), GroupCreate(school_id=schools[0]["id"], grade="X")
        )
    assert error.value.detail == "limit_reached"

    group = groups[0]["id"]
    for i in range(MAX_SUBJECTS_PER_GROUP):
        service.create_subject(
            actor, scope, group, uuid4(), SubjectCreate(name=f"Materia {i}")
        )
    with pytest.raises(MaterialError) as error:
        service.create_subject(actor, scope, group, uuid4(), SubjectCreate(name="31"))
    assert error.value.detail == "limit_reached"
    with pytest.raises(ValueError):
        GroupCreate(
            school_id=schools[0]["id"],
            grade="X",
            subjects=[f"M{i}" for i in range(MAX_SUBJECTS_PER_GROUP + 1)],
        )


def test_concurrent_creates_never_exceed_the_school_limit(runtime_database, actors):
    (actor, scope), _ = actors
    service = SchoolGroupsService(runtime_database)
    for i in range(MAX_SCHOOLS - 1):
        service.create_school(actor, scope, uuid4(), SchoolCreate(name=f"E{i}"))

    def attempt(n):
        try:
            service.create_school(actor, scope, uuid4(), SchoolCreate(name=f"R{n}"))
            return "ok"
        except MaterialError as error:
            return error.detail

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = sorted(pool.map(attempt, range(2)))
    assert results == ["limit_reached", "ok"]
    assert _rows(runtime_database, "school", scope) == MAX_SCHOOLS


def test_delete_requires_exact_name_and_cascades(runtime_database, actors):
    (actor, scope), (other_actor, other_scope) = actors
    group = make_group(runtime_database, actor, scope, school="Escuela Uno")
    kept = make_group(runtime_database, actor, scope, school="Escuela Dos")
    foreign = make_group(runtime_database, other_actor, other_scope)
    math = group["subjects"][0]

    chat = AgentChatService(runtime_database, provider=FakeAgentChatProvider())
    for target in (group, kept, foreign):
        owner, owner_scope = (
            (other_actor, other_scope) if target is foreign else (actor, scope)
        )
        chat.send_turn(
            owner,
            owner_scope,
            f"subject:{target['id']}:{target['subjects'][0]['id']}",
            uuid4(),
            AgentTurnRequest(
                text="Fracciones",
                agent_kind="subject",
                group_id=target["id"],
                subject_id=target["subjects"][0]["id"],
            ),
        )
        chat.send_turn(
            owner,
            owner_scope,
            f"orchestrator:{target['id']}",
            uuid4(),
            AgentTurnRequest(
                text="Hola", agent_kind="orchestrator", group_id=target["id"]
            ),
        )
    curriculum = CurriculumService(runtime_database)
    curriculum.upsert_profile(
        actor, scope, group["id"], "__school__", CurricularProfileUpsertRequest()
    )
    curriculum.upsert_profile(
        actor, scope, group["id"], math["id"], CurricularProfileUpsertRequest()
    )

    app = create_app(print_poller_seconds=0)
    app.dependency_overrides[require_actor] = lambda: actor
    with TestClient(app) as client:
        base = f"/scopes/{scope}"
        client.put(
            f"{base}/workspace-selection",
            json={"group_id": group["id"], "subject_id": math["id"]},
        )
        school_id = group["school_id"]
        # Sin cuerpo, con otro nombre o con mayúsculas distintas: no se borra nada.
        for body in (None, {"confirm": "Escuela"}, {"confirm": "escuela uno"}):
            response = client.request(
                "DELETE", f"{base}/schools/{school_id}", json=body
            )
            assert response.status_code == 422
            assert response.json() == {"detail": "confirmation_required"}
        assert _rows(runtime_database, "class_group", scope) == 2

        # Borrar una materia borra su canal y su perfil, no los del grupo.
        assert (
            client.request(
                "DELETE",
                f"{base}/groups/{group['id']}/subjects/{math['id']}",
                json={"confirm": "Matemáticas"},
            ).status_code
            == 204
        )
        assert _rows(runtime_database, "agent_chat_channel", scope) == 3
        assert _rows(runtime_database, "curricular_profile", scope) == 1
        selection = client.get(f"{base}/workspace-selection").json()
        assert (selection["group_id"], selection["subject_id"]) == (group["id"], None)

        deleted = client.request(
            "DELETE", f"{base}/schools/{school_id}", json={"confirm": "Escuela Uno"}
        )
        assert deleted.status_code == 204
        assert deleted.headers["cache-control"] == "no-store"
        assert (
            client.request(
                "DELETE", f"{base}/schools/{school_id}", json={"confirm": "Escuela Uno"}
            ).status_code
            == 404
        )
        selection = client.get(f"{base}/workspace-selection").json()
        assert (selection["group_id"], selection["subject_id"]) == (None, None)
        assert [g["id"] for g in client.get(f"{base}/groups").json()["items"]] == [
            kept["id"]
        ]

        # Grupo: confirma con su grado (y su nombre, si lo tiene).
        assert (
            client.request(
                "DELETE", f"{base}/groups/{kept['id']}", json={"confirm": "4.º B"}
            ).status_code
            == 422
        )
        assert (
            client.request(
                "DELETE", f"{base}/groups/{kept['id']}", json={"confirm": "4.º A"}
            ).status_code
            == 204
        )

    with runtime_database.connect() as db:
        remaining = {
            table: db.execute(
                text(f"SELECT count(*) FROM {table} WHERE scope_id = :s"),
                {"s": scope},
            ).scalar_one()
            for table in (
                "class_group",
                "group_subject",
                "agent_chat_channel",
                "agent_chat_turn",
                "curricular_profile",
            )
        }
    assert remaining == {
        "class_group": 0,
        "group_subject": 0,
        "agent_chat_channel": 0,
        "agent_chat_turn": 0,
        "curricular_profile": 0,
    }
    assert _rows(runtime_database, "school", scope) == 1  # «Escuela Dos» sigue.
    # La otra cuenta no pierde nada.
    assert _rows(runtime_database, "agent_chat_turn", other_scope) == 2
    assert _rows(runtime_database, "class_group", other_scope) == 1
