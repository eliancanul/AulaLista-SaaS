"""Migración 0020 (spec 0018): escuelas, grupos y materias sobre PostgreSQL real."""

import json
import re
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import inspect, text
from sqlalchemy.exc import DataError, IntegrityError

BEFORE = "0019_plans_and_billing"
AFTER = "0020_escuelas_y_grupos"
NEW_TABLES = {
    "school",
    "class_group",
    "group_subject",
    "workspace_selection",
    "school_space_migration_map",
}
UUID_RE = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}"

PAYLOAD = {
    "schools": [
        {
            "id": "benito",
            "shortName": "Benito Juárez",
            "grade": "4.º A",
            "gradeLong": "4.º de primaria",
            "shift": "Matutino",
            "color": "#964E3B",
            "initials": "BJ",
            "lastSubjectId": "benito-mat",
            "subjects": [
                {
                    "id": "benito-mat",
                    "name": "Matemáticas",
                    "activeTopic": "Fracciones",
                },
                {"id": "benito-esp", "name": "Español"},
            ],
        },
        {
            "id": "school-lx1-3",
            "shortName": "Emiliano Zapata",
            "grade": "6.º C",
            "gradeLong": "6.º de primaria",
            "shift": "Vespertino",
            "color": "#3d6",
            "initials": "EZ",
            "lastSubjectId": "school-lx1-3-mat",
            "subjects": [
                {"id": "school-lx1-3-mat", "name": "Matemáticas"},
                {"id": "school-lx1-3-esp", "name": "Español"},
            ],
        },
    ],
    "activeSchoolId": "school-lx1-3",
    "activeSubjectId": "school-lx1-3-esp",
    "activeAgentMode": "orchestrator",
}


def config():
    return Config("alembic.ini")


def add_scope(db):
    actor, scope = uuid4(), uuid4()
    db.execute(text("INSERT INTO principal(id) VALUES (:a)"), {"a": actor})
    db.execute(
        text("INSERT INTO personal_scope(id, owner_principal_id) VALUES (:s, :a)"),
        {"s": scope, "a": actor},
    )
    return actor, scope


def add_channel(
    db, actor, scope, key, school, subject=None, *, turns=0, delegated=None, **names
):
    channel = uuid4()
    instant = datetime.now(UTC) - timedelta(minutes=len(key))
    db.execute(
        text("""
        INSERT INTO agent_chat_channel(id, scope_id, actor_id, channel_key, agent_kind,
            school_id, school_name, grade, shift, subject_id, subject_name,
            context_notes, version, created_at, updated_at)
        VALUES (:id, :scope, :actor, :key, :kind, :school, :school_name, :grade,
            :shift, :subject, :subject_name, 'notas', :turns, :at, :at)
    """),
        {
            "id": channel,
            "scope": scope,
            "actor": actor,
            "key": key,
            "kind": key.split(":", 1)[0],
            "school": school,
            "school_name": names.get("school_name", "Escuela"),
            "grade": names.get("grade", "4.º A"),
            "shift": names.get("shift", "Matutino"),
            "subject": subject,
            "subject_name": names.get("subject_name"),
            "turns": turns,
            "at": instant,
        },
    )
    for number in range(1, turns + 1):
        db.execute(
            text("""
            INSERT INTO agent_chat_turn(id, channel_id, scope_id, actor_id,
                operation_id, number, user_text, assistant_text, state,
                delegated_subject_id, created_at)
            VALUES (:id, :channel, :scope, :actor, :op, :n, 'pregunta', 'respuesta',
                'succeeded', :delegated, :at)
        """),
            {
                "id": uuid4(),
                "channel": channel,
                "scope": scope,
                "actor": actor,
                "op": uuid4(),
                "n": number,
                "delegated": delegated,
                "at": instant,
            },
        )
    return channel


def add_profile(db, scope, school, subject, grade=""):
    db.execute(
        text("""
        INSERT INTO curricular_profile(id, scope_id, school_id, subject_id, grade,
            pdas, notes)
        VALUES (:id, :scope, :school, :subject, :grade, '[{"id":"p1"}]', 'nota')
    """),
        {
            "id": uuid4(),
            "scope": scope,
            "school": school,
            "subject": subject,
            "grade": grade,
        },
    )


def snapshot(db):
    """Filas pre-0020 completas, sin las columnas que añade 0020."""
    added = ("group_id", "group_subject_id")
    result = {}
    for table in (
        "teacher_school_spaces",
        "agent_chat_channel",
        "agent_chat_turn",
        "curricular_profile",
    ):
        rows = db.execute(text(f"SELECT to_jsonb(t) FROM {table} t")).scalars().all()
        result[table] = sorted(
            (
                json.dumps(
                    {k: v for k, v in r.items() if k not in added}, sort_keys=True
                )
                for r in rows
            )
        )
    return result


def tables(engine):
    return set(inspect(engine).get_table_names())


def version(db):
    return db.execute(text("SELECT version_num FROM alembic_version")).scalar_one()


def seed_account(db):
    """Cuenta A con payload guardado; cuenta B sólo con escuelas por defecto."""
    actor_a, scope_a = add_scope(db)
    db.execute(
        text("INSERT INTO teacher_school_spaces(scope_id, payload) VALUES (:s, :p)"),
        {"s": scope_a, "p": json.dumps(PAYLOAD)},
    )
    add_channel(
        db,
        actor_a,
        scope_a,
        "orchestrator:benito",
        "benito",
        turns=3,
        school_name="Benito Juárez",
    )
    add_channel(
        db,
        actor_a,
        scope_a,
        "subject:benito:benito-mat",
        "benito",
        "benito-mat",
        turns=2,
        school_name="Benito Juárez",
        subject_name="Matemáticas",
    )
    # Materia retirada del payload, pero con conversación guardada.
    add_channel(
        db,
        actor_a,
        scope_a,
        "subject:benito:benito-his",
        "benito",
        "benito-his",
        turns=1,
        school_name="Benito Juárez",
        subject_name="Historia",
    )
    add_profile(db, scope_a, "benito", "__school__", "4.º A")
    add_profile(db, scope_a, "benito", "benito-mat", "4.º A")

    actor_b, scope_b = add_scope(db)
    add_channel(
        db,
        actor_b,
        scope_b,
        "orchestrator:hidalgo",
        "hidalgo",
        turns=1,
        school_name="Miguel Hidalgo",
        grade="3.º B",
        shift="Vespertino",
    )
    add_channel(
        db,
        actor_b,
        scope_b,
        "subject:hidalgo:hidalgo-esp",
        "hidalgo",
        "hidalgo-esp",
        turns=4,
        school_name="Miguel Hidalgo",
        grade="3.º B",
        shift="Vespertino",
        subject_name="Español",
    )
    # Perfil que sólo tiene IDs: el ID de texto pasa a ser el nombre.
    add_profile(db, scope_b, "ghost-school", "ghost-sub")
    return scope_a, scope_b


def school_rows(db, scope):
    return db.execute(
        text("""
        SELECT s.name, s.shift, s.color, g.grade, g.name AS group_name,
            coalesce(array_agg(gs.name || '|' || gs.active_topic ORDER BY gs.position)
                FILTER (WHERE gs.id IS NOT NULL), '{}') AS subjects
        FROM school s JOIN class_group g ON g.school_id = s.id
        LEFT JOIN group_subject gs ON gs.group_id = g.id
        WHERE s.scope_id = :scope
        GROUP BY s.id, g.id ORDER BY s.created_at, s.id
    """),
        {"scope": scope},
    ).all()


def test_upgrade_migrates_without_loss_and_downgrade_restores(empty_database):
    command.upgrade(config(), BEFORE)
    with empty_database.begin() as db:
        scope_a, scope_b = seed_account(db)
        before = snapshot(db)
    command.upgrade(config(), AFTER)

    with empty_database.connect() as db:
        assert school_rows(db, scope_a) == [
            (
                "Benito Juárez",
                "Matutino",
                "#964e3b",
                "4.º A",
                "",
                ["Matemáticas|Fracciones", "Español|", "Historia|"],
            ),
            (
                "Emiliano Zapata",
                "Vespertino",
                "#33dd66",
                "6.º C",
                "",
                ["Matemáticas|", "Español|"],
            ),
        ]
        assert school_rows(db, scope_b) == [
            ("Miguel Hidalgo", "Vespertino", "#964e3b", "3.º B", "", ["Español|"]),
            ("ghost-school", "Matutino", "#964e3b", "Sin grado", "", ["ghost-sub|"]),
        ]
        mapping = {
            (r.scope_id, r.old_school_id, r.old_subject_id): (r.group_id, r.subject_id)
            for r in db.execute(text("SELECT * FROM school_space_migration_map"))
        }
        assert len(mapping) == 3 + 4 + 2 + 2
        assert all(
            (old_sub is None) == (sub is None)
            for (_, _, old_sub), (_, sub) in mapping.items()
        )

        selection = db.execute(text("SELECT * FROM workspace_selection")).one()
        assert selection.scope_id == scope_a
        assert (selection.active_group_id, selection.active_subject_id) == mapping[
            (scope_a, "school-lx1-3", "school-lx1-3-esp")
        ]
        assert selection.agent_mode == "orchestrator"

        channels = db.execute(
            text("""SELECT scope_id, agent_kind, school_id, subject_id, channel_key,
                group_id, group_subject_id FROM agent_chat_channel""")
        ).all()
        assert len(channels) == 5
        for ch in channels:
            old_subject = ch.subject_id if ch.agent_kind == "subject" else None
            group, subject = mapping[(ch.scope_id, ch.school_id, old_subject)]
            assert (ch.group_id, ch.group_subject_id) == (group, subject)
            expected = (
                f"subject:{group}:{subject}"
                if ch.agent_kind == "subject"
                else f"orchestrator:{group}"
            )
            assert ch.channel_key == expected
            assert re.fullmatch(rf"(subject|orchestrator)(:{UUID_RE}){{1,2}}", expected)

        profiles = db.execute(
            text("""SELECT scope_id, school_id, subject_id, group_id, group_subject_id
                FROM curricular_profile""")
        ).all()
        assert len(profiles) == 3
        for pr in profiles:
            old_subject = None if pr.subject_id == "__school__" else pr.subject_id
            assert (pr.group_id, pr.group_subject_id) == mapping[
                (pr.scope_id, pr.school_id, old_subject)
            ]

        # Conversaciones, turnos, perfiles y payload: mismas filas y mismos textos.
        after = snapshot(db)
        assert after["agent_chat_turn"] == before["agent_chat_turn"]
        assert after["curricular_profile"] == before["curricular_profile"]
        assert after["teacher_school_spaces"] == before["teacher_school_spaces"]
        strip_key = [
            {k: v for k, v in json.loads(r).items() if k != "channel_key"}
            for r in after["agent_chat_channel"]
        ]
        assert sorted(strip_key, key=lambda r: r["id"]) == sorted(
            (
                {k: v for k, v in json.loads(r).items() if k != "channel_key"}
                for r in before["agent_chat_channel"]
            ),
            key=lambda r: r["id"],
        )

    command.downgrade(config(), BEFORE)
    assert not tables(empty_database) & NEW_TABLES
    with empty_database.connect() as db:
        assert snapshot(db) == before
        columns = {c["name"] for c in inspect(db).get_columns("agent_chat_channel")}
        assert not columns & {"group_id", "group_subject_id"}

    # El ciclo completo se puede repetir.
    command.upgrade(config(), AFTER)
    with empty_database.connect() as db:
        assert db.execute(text("SELECT count(*) FROM class_group")).scalar_one() == 4


def seed_clash(db):
    actor, scope = add_scope(db)
    add_channel(db, actor, scope, "orchestrator:benito", "benito")
    add_channel(db, actor, scope, "orchestrator:benito-copia", "benito")


def seed_orphan_subject_channel(db):
    actor, scope = add_scope(db)
    add_channel(db, actor, scope, "subject:benito:", "benito", None)


def seed_noncanonical_key(db):
    actor, scope = add_scope(db)
    add_channel(db, actor, scope, "orchestrator:otra", "benito")


@pytest.mark.parametrize(
    ("seed", "reason"),
    [
        (seed_clash, "chocan"),
        (seed_orphan_subject_channel, "sin grupo o materia"),
        (seed_noncanonical_key, "no corresponde"),
    ],
)
def test_abort_leaves_database_unchanged(empty_database, seed, reason):
    command.upgrade(config(), BEFORE)
    with empty_database.begin() as db:
        seed_account(db)
        seed(db)
        before = snapshot(db)
    with pytest.raises(Exception, match=reason):
        command.upgrade(config(), AFTER)
    assert not tables(empty_database) & NEW_TABLES
    with empty_database.connect() as db:
        assert version(db) == BEFORE
        assert snapshot(db) == before
        columns = {c["name"] for c in inspect(db).get_columns("curricular_profile")}
        assert "group_id" not in columns


def test_downgrade_refuses_channel_without_previous_id(empty_database):
    command.upgrade(config(), AFTER)
    with empty_database.begin() as db:
        actor, scope = add_scope(db)
        school, group = make_group(db, scope)
        channel = add_channel(db, actor, scope, "orchestrator:nuevo", "nuevo")
        db.execute(
            text("UPDATE agent_chat_channel SET group_id = :g WHERE id = :c"),
            {"g": group, "c": channel},
        )
    with pytest.raises(Exception, match="sin mapa"):
        command.downgrade(config(), BEFORE)
    with empty_database.connect() as db:
        assert version(db) == AFTER


# ------------------------------------------------------------ restricciones


def make_group(db, scope, *, subjects=1):
    school, group = uuid4(), uuid4()
    db.execute(
        text("""INSERT INTO school(id, scope_id, name, shift, color)
            VALUES (:id, :scope, 'Escuela', 'Matutino', '#112233')"""),
        {"id": school, "scope": scope},
    )
    db.execute(
        text("""INSERT INTO class_group(id, scope_id, school_id, grade)
            VALUES (:id, :scope, :school, '4.º A')"""),
        {"id": group, "scope": scope, "school": school},
    )
    for position in range(subjects):
        db.execute(
            text("""INSERT INTO group_subject(id, scope_id, group_id, name, position)
                VALUES (:id, :scope, :group, 'Materia', :position)"""),
            {"id": uuid4(), "scope": scope, "group": group, "position": position},
        )
    return school, group


def subject_of(db, group):
    return (
        db.execute(
            text("SELECT id FROM group_subject WHERE group_id = :g ORDER BY position"),
            {"g": group},
        )
        .scalars()
        .first()
    )


def rejects(engine, sql, params):
    with pytest.raises(IntegrityError), engine.begin() as db:
        db.execute(text(sql), params)


def test_constraints_reject_cross_scope_and_cross_group_references(migrated_database):
    engine = migrated_database
    with engine.begin() as db:
        actor_a, scope_a = add_scope(db)
        _, scope_b = add_scope(db)
        school_a, group_a = make_group(db, scope_a)
        _, group_a2 = make_group(db, scope_a)
        school_b, group_b = make_group(db, scope_b)
        subject_a, subject_a2 = subject_of(db, group_a), subject_of(db, group_a2)
        subject_b = subject_of(db, group_b)

    rejects(
        engine,
        """INSERT INTO class_group(id, scope_id, school_id, grade)
           VALUES (:id, :scope, :school, '1.º A')""",
        {"id": uuid4(), "scope": scope_a, "school": school_b},
    )
    rejects(
        engine,
        """INSERT INTO group_subject(id, scope_id, group_id, name, position)
           VALUES (:id, :scope, :group, 'X', 9)""",
        {"id": uuid4(), "scope": scope_a, "group": group_b},
    )
    rejects(
        engine,
        "INSERT INTO workspace_selection(scope_id, active_group_id) VALUES (:s, :g)",
        {"s": scope_a, "g": group_b},
    )
    rejects(
        engine,
        """INSERT INTO workspace_selection(scope_id, active_group_id,
               active_subject_id) VALUES (:s, :g, :sub)""",
        {"s": scope_a, "g": group_a, "sub": subject_a2},
    )
    # Sin grupo activo no hay materia activa: el trigger la anula.
    with engine.begin() as db:
        db.execute(
            text("""INSERT INTO workspace_selection(scope_id, active_subject_id)
                VALUES (:s, :sub)"""),
            {"s": scope_a, "sub": subject_b},
        )
        assert (
            db.execute(
                text("SELECT active_subject_id FROM workspace_selection")
            ).scalar_one()
            is None
        )
    with engine.begin() as db:
        channel = add_channel(db, actor_a, scope_a, "orchestrator:x", "x")
        add_profile(db, scope_a, "x", "__school__")
    rejects(
        engine,
        "UPDATE agent_chat_channel SET group_id = :g WHERE id = :c",
        {"g": group_b, "c": channel},
    )
    rejects(
        engine,
        """UPDATE agent_chat_channel SET group_id = :g, group_subject_id = :sub
           WHERE id = :c""",
        {"g": group_a, "sub": subject_a2, "c": channel},
    )
    rejects(
        engine,
        "UPDATE curricular_profile SET group_id = :g WHERE scope_id = :s",
        {"g": group_b, "s": scope_a},
    )
    rejects(
        engine,
        "UPDATE curricular_profile SET group_subject_id = :sub WHERE scope_id = :s",
        {"sub": subject_a, "s": scope_a},
    )


@pytest.mark.parametrize(
    ("sql", "value"),
    [
        ("UPDATE school SET color = :v", "#ABCDEF"),
        ("UPDATE school SET color = :v", "red"),
        ("UPDATE school SET name = :v", "   "),
        ("UPDATE school SET name = :v", "x" * 121),
        ("UPDATE class_group SET grade = :v", ""),
        ("UPDATE class_group SET grade = :v", "x" * 41),
        ("UPDATE class_group SET revision = :v", 0),
        ("UPDATE group_subject SET name = :v", ""),
        ("UPDATE group_subject SET position = :v", -1),
        ("UPDATE workspace_selection SET agent_mode = :v", "otro"),
    ],
    ids=lambda v: str(v)[:20],
)
def test_check_constraints(migrated_database, sql, value):
    with migrated_database.begin() as db:
        _, scope = add_scope(db)
        _, group = make_group(db, scope)
        db.execute(
            text(
                "INSERT INTO workspace_selection(scope_id, active_group_id) "
                "VALUES (:s, :g)"
            ),
            {"s": scope, "g": group},
        )
    with pytest.raises((IntegrityError, DataError)), migrated_database.begin() as db:
        db.execute(text(sql), {"v": value})


def test_subject_position_is_unique_per_group(migrated_database):
    with migrated_database.begin() as db:
        _, scope = add_scope(db)
        _, group = make_group(db, scope, subjects=2)
    rejects(
        migrated_database,
        "UPDATE group_subject SET position = 0 WHERE group_id = :g",
        {"g": group},
    )


def test_deletes_cascade_and_clear_selection(migrated_database):
    engine = migrated_database
    with engine.begin() as db:
        actor, scope = add_scope(db)
        school, group = make_group(db, scope, subjects=2)
        _, other_group = make_group(db, scope)
        subject = subject_of(db, group)
        db.execute(
            text("""INSERT INTO workspace_selection(scope_id, active_group_id,
                active_subject_id) VALUES (:s, :g, :sub)"""),
            {"s": scope, "g": group, "sub": subject},
        )
        channel = add_channel(db, actor, scope, "orchestrator:x", "x", turns=2)
        db.execute(
            text("""UPDATE agent_chat_channel SET group_id = :g, group_subject_id = :sub
                WHERE id = :c"""),
            {"g": group, "sub": subject, "c": channel},
        )
        add_profile(db, scope, "x", "__school__")
        db.execute(
            text("UPDATE curricular_profile SET group_id = :g WHERE scope_id = :s"),
            {"g": group, "s": scope},
        )

    with engine.begin() as db:
        db.execute(text("DELETE FROM group_subject WHERE id = :id"), {"id": subject})
        row = db.execute(text("SELECT * FROM workspace_selection")).one()
        assert (row.active_group_id, row.active_subject_id) == (group, None)
        assert db.execute(text("SELECT count(*) FROM agent_chat_channel")).scalar() == 0
        db.execute(
            text("UPDATE workspace_selection SET active_subject_id = :sub"),
            {"sub": subject_of(db, group)},
        )

    with engine.begin() as db:
        db.execute(text("DELETE FROM school WHERE id = :id"), {"id": school})
        row = db.execute(text("SELECT * FROM workspace_selection")).one()
        assert (row.active_group_id, row.active_subject_id) == (None, None)
        assert db.execute(text("SELECT count(*) FROM class_group")).scalar() == 1
        assert db.execute(text("SELECT count(*) FROM group_subject")).scalar() == 1
        assert db.execute(text("SELECT count(*) FROM agent_chat_turn")).scalar() == 0
        assert db.execute(text("SELECT count(*) FROM curricular_profile")).scalar() == 0
        assert (
            other_group
            in db.execute(text("SELECT id FROM class_group")).scalars().all()
        )


def test_selection_trigger_clears_subject_when_group_cleared(migrated_database):
    with migrated_database.begin() as db:
        _, scope = add_scope(db)
        _, group = make_group(db, scope)
        db.execute(
            text("""INSERT INTO workspace_selection(scope_id, active_group_id,
                active_subject_id) VALUES (:s, :g, :sub)"""),
            {"s": scope, "g": group, "sub": subject_of(db, group)},
        )
        db.execute(text("UPDATE workspace_selection SET active_group_id = NULL"))
        assert (
            db.execute(
                text("SELECT active_subject_id FROM workspace_selection")
            ).scalar_one()
            is None
        )


def test_map_rejects_duplicate_school_level_entry(migrated_database):
    with migrated_database.begin() as db:
        _, scope = add_scope(db)
        _, group = make_group(db, scope)
        db.execute(
            text("""INSERT INTO school_space_migration_map(scope_id, old_school_id,
                group_id) VALUES (:s, 'a', :g)"""),
            {"s": scope, "g": group},
        )
    rejects(
        migrated_database,
        """INSERT INTO school_space_migration_map(scope_id, old_school_id, group_id)
           VALUES (:s, 'a', :g)""",
        {"s": scope, "g": group},
    )


# ------------------------------------------------- continuidad con la API


def test_conversation_before_0020_is_found_through_new_api(empty_database):
    """Una conversación creada con claves de texto sigue en el mismo canal tras 0020."""
    from sqlalchemy.orm import Session

    from aulalista_api.agent_chat import AgentChatService, AgentTurnRequest
    from aulalista_api.curriculum import resolve_curricular_context_text
    from aulalista_api.openai_agent_chat import FakeAgentChatProvider
    from aulalista_api.school_groups import SchoolGroupsService

    command.upgrade(config(), BEFORE)
    with empty_database.begin() as db:
        actor, scope = add_scope(db)
        db.execute(
            text(
                "INSERT INTO teacher_school_spaces(scope_id, payload) VALUES (:s, :p)"
            ),
            {"s": scope, "p": json.dumps(PAYLOAD)},
        )
        add_channel(
            db,
            actor,
            scope,
            "orchestrator:benito",
            "benito",
            turns=2,
            delegated="benito-mat",
            school_name="Benito Juárez",
        )
        add_channel(
            db,
            actor,
            scope,
            "subject:benito:benito-mat",
            "benito",
            "benito-mat",
            turns=3,
            school_name="Benito Juárez",
            subject_name="Matemáticas",
        )
        # Un ID delegado sin correspondencia se conserva tal cual.
        add_channel(
            db,
            actor,
            scope,
            "orchestrator:school-lx1-3",
            "school-lx1-3",
            turns=1,
            delegated="desconocida",
            school_name="Emiliano Zapata",
        )
        add_profile(db, scope, "benito", "benito-mat", "4.º A")
        before = snapshot(db)
    command.upgrade(config(), AFTER)

    groups = SchoolGroupsService(empty_database).list_groups(actor, scope)["items"]
    schools = {
        s["id"]: s["name"]
        for s in SchoolGroupsService(empty_database).list_schools(actor, scope)["items"]
    }
    benito = next(g for g in groups if schools[g["school_id"]] == "Benito Juárez")
    group_id = benito["id"]
    math = next(s["id"] for s in benito["subjects"] if s["name"] == "Matemáticas")

    # El servicio actual necesita el esquema actual.
    command.upgrade(config(), "head")
    chat = AgentChatService(empty_database, provider=FakeAgentChatProvider())
    orchestrator = chat.get_channel(actor, scope, f"orchestrator:{group_id}")
    assert [t["number"] for t in orchestrator["turns"]] == [1, 2]
    # La materia delegada ya es el UUID que la interfaz reconoce.
    assert {t["delegated_subject_id"] for t in orchestrator["turns"]} == {math}
    subject = chat.get_channel(actor, scope, f"subject:{group_id}:{math}")
    assert len(subject["turns"]) == 3
    assert subject["channel"]["context_notes"] == "notas"
    listed = chat.list_channels(actor, scope, group_id=group_id)["items"]
    assert len(listed) == 2

    # La conversación continúa en el mismo canal: no se crea uno nuevo.
    reply = chat.send_turn(
        actor,
        scope,
        f"subject:{group_id}:{math}",
        uuid4(),
        AgentTurnRequest(
            text="Sigamos",
            expected_version=3,
            agent_kind="subject",
            group_id=group_id,
            subject_id=math,
        ),
    )
    assert reply["turn"]["number"] == 4
    assert reply["channel"]["id"] == subject["channel"]["id"]
    with Session(empty_database) as db:
        assert "nota" in resolve_curricular_context_text(
            db, scope, UUID(group_id), UUID(math)
        )
        assert (
            db.execute(text("SELECT count(*) FROM agent_chat_channel")).scalar_one()
            == 3
        )
        kept = db.execute(
            text("""SELECT delegated_subject_id FROM agent_chat_turn t
                JOIN agent_chat_channel c ON c.id = t.channel_id
                WHERE c.school_id = 'school-lx1-3'""")
        ).scalar_one()
        assert kept == "desconocida"
        # Sólo se comparan los turnos anteriores a 0020.
        db.execute(text("DELETE FROM agent_chat_turn WHERE user_text = 'Sigamos'"))
        db.commit()

    # El downgrade devuelve los IDs delegados de texto exactos.
    command.downgrade(config(), BEFORE)
    with empty_database.connect() as db:
        assert snapshot(db)["agent_chat_turn"] == before["agent_chat_turn"]
