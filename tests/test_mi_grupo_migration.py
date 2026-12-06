"""Migración 0021 (spec 0018, #180): restricciones, triggers y borrado en PostgreSQL real."""

import threading
from datetime import date
from uuid import UUID, uuid4

import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import inspect, text
from sqlalchemy.exc import DBAPIError

NEW_TABLES = (
    "group_school_year",
    "group_period",
    "group_non_class_day",
    "student",
    "student_sensitive",
    "attendance_mark",
    "attendance_day_closed",
    "participation",
    "behavior_note",
    "group_annex",
    "annex_mark",
    "custom_content",
    "instrument",
    "instrument_item",
    "grade",
    "planning_attachment",
    "student_period_comment",
    "ficha_moment",
    "rezago_report",
    "group_operation",
    "group_change",
    "maintenance_run",
)
SCOPED_0018_TABLES = (
    *(t for t in NEW_TABLES if t != "maintenance_run"),
    "school",
    "class_group",
    "group_subject",
    "workspace_selection",
    "school_space_migration_map",
)
YEAR = (date(2026, 8, 31), date(2027, 7, 16))
FP = "a" * 64


def sqlstate(error: pytest.ExceptionInfo) -> str:
    return error.value.orig.sqlstate


def run(engine, sql: str, **params):
    with engine.begin() as connection:
        return connection.execute(text(sql), params)


def rejects(engine, sql: str, state: str, message: str | None = None, **params):
    with pytest.raises(DBAPIError) as error:
        run(engine, sql, **params)
    assert sqlstate(error) == state, error.value.orig
    if message:
        assert message in str(error.value.orig)


def make_group(engine, scope: UUID, year=YEAR) -> UUID:
    school, group = uuid4(), uuid4()
    with engine.begin() as c:
        c.execute(
            text("""INSERT INTO school (id, scope_id, name, shift, color)
                    VALUES (:s, :scope, 'Escuela sintética', 'Matutino', '#964e3b')"""),
            {"s": school, "scope": scope},
        )
        c.execute(
            text("""INSERT INTO class_group (id, scope_id, school_id, grade, name)
                    VALUES (:g, :scope, :s, '4.º', 'A')"""),
            {"g": group, "scope": scope, "s": school},
        )
        c.execute(
            text("""INSERT INTO group_school_year (group_id, scope_id, start_on, end_on)
                    VALUES (:g, :scope, :start, :end)"""),
            {"g": group, "scope": scope, "start": year[0], "end": year[1]},
        )
    return group


def add_student(engine, scope, group, n, joined=YEAR[0], left=None) -> UUID:
    student = uuid4()
    run(
        engine,
        """INSERT INTO student (id, scope_id, group_id, list_number, name, joined_on, left_on)
           VALUES (:id, :scope, :g, :n, :name, :joined, :left)""",
        id=student,
        scope=scope,
        g=group,
        n=n,
        name=f"Alumno sintético {n}",
        joined=joined,
        left=left,
    )
    return student


def fill_group(engine, scope, group, actor) -> dict:
    """Una fila en cada tabla de 0021 para el grupo, con historial por alumno."""
    student = add_student(engine, scope, group, 1)
    other = add_student(engine, scope, group, 2)
    ids = {"student": student, "other": other}
    ids.update(annex=uuid4(), content=uuid4(), instrument=uuid4(), op=uuid4())
    p = dict(scope=scope, g=group, s=student, o=other, actor=actor, **ids)
    with engine.begin() as c:
        for sql in (
            """INSERT INTO group_period (group_id, n, scope_id, start_on, end_on)
               VALUES (:g, 1, :scope, '2026-08-31', '2026-11-27')""",
            """INSERT INTO group_non_class_day (group_id, on_date, scope_id, reason)
               VALUES (:g, '2026-09-16', :scope, 'holiday')""",
            """INSERT INTO student_sensitive (student_id, scope_id, group_id, usaer_bap, expires_on)
               VALUES (:s, :scope, :g, 'Apoyo sintético', '2000-01-01')""",
            """INSERT INTO attendance_mark (student_id, on_date, scope_id, group_id, status)
               VALUES (:s, '2026-09-01', :scope, :g, 'absent'),
                      (:o, '2026-09-01', :scope, :g, 'present')""",
            """INSERT INTO attendance_day_closed (group_id, on_date, scope_id)
               VALUES (:g, '2026-09-01', :scope)""",
            """INSERT INTO participation (student_id, on_date, scope_id, group_id, count)
               VALUES (:s, '2026-09-01', :scope, :g, 2)""",
            """INSERT INTO behavior_note (id, scope_id, group_id, student_id, on_date, note)
               VALUES (gen_random_uuid(), :scope, :g, :s, '2026-09-01', 'Nota sintética')""",
            """INSERT INTO group_annex (id, scope_id, group_id, on_date, title)
               VALUES (:annex, :scope, :g, '2026-09-01', 'Anexo sintético')""",
            """INSERT INTO annex_mark (annex_id, student_id, scope_id, group_id, done)
               VALUES (:annex, :s, :scope, :g, true), (:annex, :o, :scope, :g, false)""",
            """INSERT INTO custom_content (id, scope_id, group_id, field, title)
               VALUES (:content, :scope, :g, 'saberes', 'Contenido propio')""",
            """INSERT INTO instrument (id, scope_id, group_id, kind, title)
               VALUES (:instrument, :scope, :g, 'rubric', 'Rúbrica sintética')""",
            """INSERT INTO instrument_item (instrument_id, content_key, scope_id, group_id,
                   custom_content_id, position)
               VALUES (:instrument, 'c-plantas', :scope, :g, NULL, 0),
                      (:instrument, 'custom:' || CAST(:content AS text), :scope, :g, :content, 1)""",
            """INSERT INTO grade (instrument_id, student_id, content_key, scope_id, group_id,
                   score, on_date)
               VALUES (:instrument, :s, 'c-plantas', :scope, :g, 4, '2026-09-01')""",
            """INSERT INTO planning_attachment (id, scope_id, group_id, month, title, url)
               VALUES (gen_random_uuid(), :scope, :g, '2026-09', 'Plan', 'https://example.test/p')""",
            """INSERT INTO student_period_comment (student_id, period_n, scope_id, group_id, body)
               VALUES (:s, 1, :scope, :g, 'Comentario sintético')""",
            """INSERT INTO ficha_moment (group_id, moment, scope_id, payload)
               VALUES (:g, 'm1', :scope, '{"lectura": 3}')""",
            """INSERT INTO rezago_report (group_id, period_key, scope_id, payload)
               VALUES (:g, 'p1', :scope, '{}')""",
            """INSERT INTO group_operation (id, scope_id, group_id, actor_id, fingerprint,
                   kind, group_revision)
               VALUES (:op, :scope, :g, :actor, repeat('a', 64), 'attendance.set', 2)""",
            """INSERT INTO group_change (operation_id, seq, scope_id, group_id, student_id,
                   entity, key, before, after)
               VALUES (:op, 0, :scope, :g, :s, 'attendance_mark', '{"date": "2026-09-01"}',
                       NULL, '{"status": "absent"}'),
                      (:op, 1, :scope, :g, :o, 'attendance_mark', '{"date": "2026-09-01"}',
                       NULL, '{"status": "present"}'),
                      (:op, 2, :scope, :g, NULL, 'attendance_day_closed',
                       '{"date": "2026-09-01"}', NULL, '{}')""",
        ):
            c.execute(text(sql), p)
    return ids


def scope_counts(engine, scope) -> dict[str, int]:
    with engine.connect() as c:
        return {
            t: c.execute(
                text(f"SELECT count(*) FROM {t} WHERE scope_id = :s"), {"s": scope}
            ).scalar_one()
            for t in SCOPED_0018_TABLES
        }


def group_counts(engine, group) -> dict[str, int]:
    with engine.connect() as c:
        return {
            t: c.execute(
                text(f"SELECT count(*) FROM {t} WHERE group_id = :g"), {"g": group}
            ).scalar_one()
            for t in NEW_TABLES
            if t != "maintenance_run"
        }


def in_thread(fn):
    """Ejecuta `fn` en otra conexión y devuelve un callable que espera su resultado."""
    box = {}

    def target():
        try:
            box["value"] = fn()
        except BaseException as exc:  # noqa: BLE001 -- se inspecciona en la prueba
            box["error"] = exc

    thread = threading.Thread(target=target)
    thread.start()

    def join():
        thread.join(timeout=15)
        assert not thread.is_alive(), "la otra conexión no terminó"
        return box

    return thread, join


def wait_until_blocked(engine, timeout=10.0) -> None:
    """Espera a que otra sesión quede bloqueada por un lock."""
    import time

    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        with engine.connect() as c:
            if c.execute(
                text("""SELECT count(*) FROM pg_stat_activity
                        WHERE datname = current_database() AND wait_event_type = 'Lock'""")
            ).scalar_one():
                return
        time.sleep(0.05)
    raise AssertionError("ninguna sesión quedó esperando un lock")


# --- migración ---------------------------------------------------------------


def test_upgrade_and_downgrade_round_trip(empty_database):
    config = Config("alembic.ini")
    command.upgrade(config, "0021_mi_grupo")
    tables = set(inspect(empty_database).get_table_names())
    assert set(NEW_TABLES) <= tables
    with empty_database.connect() as c:
        assert (
            c.execute(
                text("SELECT count(*) FROM pg_extension WHERE extname = 'btree_gist'")
            ).scalar_one()
            == 1
        )
        public_execute = c.execute(
            text("""SELECT count(*) FROM pg_proc
                    WHERE proname IN ('purge_group', 'purge_student', 'purge_scope_groups')
                      AND (proacl IS NULL OR EXISTS (
                          SELECT 1 FROM unnest(proacl) acl WHERE acl::text LIKE '=%'))""")
        ).scalar_one()
        assert public_execute == 0, "PUBLIC no ejecuta funciones de borrado"
        assert (
            c.execute(
                text("""SELECT count(*) FROM pg_proc WHERE prosecdef
                    AND proname IN ('purge_group', 'purge_student', 'purge_scope_groups')""")
            ).scalar_one()
            == 3
        )

    command.downgrade(config, "0020_escuelas_y_grupos")
    tables = set(inspect(empty_database).get_table_names())
    assert not set(NEW_TABLES) & tables
    assert {"school", "class_group", "group_subject"} <= tables
    with empty_database.connect() as c:
        assert (
            c.execute(
                text("""SELECT count(*) FROM pg_proc WHERE proname IN
                ('purge_group', 'purge_student', 'purge_scope_groups',
                 'check_period_inside_year', 'check_record_enrollment',
                 'guard_group_history', 'set_sensitive_expiry')""")
            ).scalar_one()
            == 0
        )
    command.upgrade(config, "head")
    assert set(NEW_TABLES) <= set(inspect(empty_database).get_table_names())


def test_downgrade_with_history_rows(migrated_database, actors):
    actor, scope = actors[0]
    group = make_group(migrated_database, scope)
    fill_group(migrated_database, scope, group, actor)
    command.downgrade(Config("alembic.ini"), "0020_escuelas_y_grupos")
    assert "group_change" not in inspect(migrated_database).get_table_names()
    command.upgrade(Config("alembic.ini"), "head")


def test_every_table_has_an_index_led_by_scope(migrated_database):
    with migrated_database.connect() as c:
        for table in NEW_TABLES:
            if table == "maintenance_run":
                continue
            led = c.execute(
                text("""SELECT count(*) FROM pg_index i
                        JOIN pg_attribute a ON a.attrelid = i.indrelid
                         AND a.attnum = i.indkey[0]
                        WHERE i.indrelid = CAST(:t AS regclass) AND a.attname = 'scope_id'"""),
                {"t": table},
            ).scalar_one()
            assert led, table


# --- unicidades ----------------------------------------------------------------


def test_uniqueness_rules(migrated_database, actors):
    engine = migrated_database
    actor, scope = actors[0]
    group = make_group(engine, scope)
    ids = fill_group(engine, scope, group, actor)
    p = dict(scope=scope, g=group, s=ids["student"], annex=ids["annex"])
    p.update(instrument=ids["instrument"], op=ids["op"], actor=actor)
    duplicates = {
        "lista": """INSERT INTO student (id, scope_id, group_id, list_number, name, joined_on)
                    VALUES (gen_random_uuid(), :scope, :g, 1, 'Otro', '2026-08-31')""",
        "asistencia": """INSERT INTO attendance_mark (student_id, on_date, scope_id, group_id, status)
                         VALUES (:s, '2026-09-01', :scope, :g, 'late')""",
        "lista cerrada": """INSERT INTO attendance_day_closed (group_id, on_date, scope_id)
                            VALUES (:g, '2026-09-01', :scope)""",
        "participación": """INSERT INTO participation (student_id, on_date, scope_id, group_id, count)
                            VALUES (:s, '2026-09-01', :scope, :g, 1)""",
        "marca de anexo": """INSERT INTO annex_mark (annex_id, student_id, scope_id, group_id, done)
                             VALUES (:annex, :s, :scope, :g, false)""",
        "trimestre": """INSERT INTO group_period (group_id, n, scope_id, start_on, end_on)
                        VALUES (:g, 1, :scope, '2027-01-04', '2027-03-26')""",
        "día sin clase": """INSERT INTO group_non_class_day (group_id, on_date, scope_id, reason)
                            VALUES (:g, '2026-09-16', :scope, 'cte')""",
        "contenido del instrumento": """INSERT INTO instrument_item (instrument_id, content_key,
                       scope_id, group_id, position)
                       VALUES (:instrument, 'c-plantas', :scope, :g, 7)""",
        "posición del instrumento": """INSERT INTO instrument_item (instrument_id, content_key,
                       scope_id, group_id, position)
                       VALUES (:instrument, 'c-agua', :scope, :g, 0)""",
        "calificación": """INSERT INTO grade (instrument_id, student_id, content_key, scope_id,
                       group_id, score, on_date)
                       VALUES (:instrument, :s, 'c-plantas', :scope, :g, 1, '2026-09-02')""",
        "comentario": """INSERT INTO student_period_comment (student_id, period_n, scope_id,
                       group_id, body) VALUES (:s, 1, :scope, :g, 'x')""",
        "ficha": """INSERT INTO ficha_moment (group_id, moment, scope_id, payload)
                    VALUES (:g, 'm1', :scope, '{}')""",
        "rezago": """INSERT INTO rezago_report (group_id, period_key, scope_id, payload)
                     VALUES (:g, 'p1', :scope, '{}')""",
        "USAER/BAP": """INSERT INTO student_sensitive (student_id, scope_id, group_id, usaer_bap,
                        expires_on) VALUES (:s, :scope, :g, 'x', '2027-07-17')""",
        "ciclo": """INSERT INTO group_school_year (group_id, scope_id) VALUES (:g, :scope)""",
        "operación": """INSERT INTO group_operation (id, scope_id, group_id, actor_id,
                        fingerprint, kind, group_revision)
                        VALUES (:op, :scope, :g, :actor, repeat('b', 64), 'student.add', 3)""",
        "cambio": """INSERT INTO group_change (operation_id, seq, scope_id, group_id, entity, key)
                     VALUES (:op, 0, :scope, :g, 'student', '{}')""",
    }
    for label, sql in duplicates.items():
        with pytest.raises(DBAPIError) as error:
            run(engine, sql, **p)
        assert sqlstate(error) == "23505", label
    run(
        engine,
        "INSERT INTO maintenance_run (job, local_date) VALUES ('daily', '2026-12-06')",
    )
    inserted = run(
        engine,
        """INSERT INTO maintenance_run (job, local_date) VALUES ('daily', '2026-12-06')
           ON CONFLICT DO NOTHING""",
    ).rowcount
    assert inserted == 0
    # Mismo número de lista en otro grupo sí se permite.
    add_student(engine, scope, make_group(engine, scope), 1)


def test_domain_checks(migrated_database, actors):
    engine = migrated_database
    actor, scope = actors[0]
    group = make_group(engine, scope)
    ids = fill_group(engine, scope, group, actor)
    p = dict(scope=scope, g=group, s=ids["student"], instrument=ids["instrument"])
    bad = (
        """INSERT INTO student (id, scope_id, group_id, list_number, name, joined_on, left_on)
           VALUES (gen_random_uuid(), :scope, :g, 9, 'X', '2026-09-01', '2026-09-01')""",
        """INSERT INTO student (id, scope_id, group_id, list_number, name, joined_on)
           VALUES (gen_random_uuid(), :scope, :g, 9, '   ', '2026-09-01')""",
        """UPDATE student SET writing_m1 = 'otro' WHERE id = :s""",
        """INSERT INTO attendance_mark (student_id, on_date, scope_id, group_id, status)
           VALUES (:s, '2026-09-02', :scope, :g, 'pending')""",
        """UPDATE participation SET count = 1000 WHERE student_id = :s""",
        """INSERT INTO group_annex (id, scope_id, group_id, on_date, title, drive_url)
           VALUES (gen_random_uuid(), :scope, :g, '2026-09-02', 'A', 'http://inseguro.test')""",
        """INSERT INTO planning_attachment (id, scope_id, group_id, month, title, url)
           VALUES (gen_random_uuid(), :scope, :g, '2026-13', 'A', 'https://x.test')""",
        """UPDATE grade SET score = 5 WHERE student_id = :s""",
        """INSERT INTO instrument_item (instrument_id, content_key, scope_id, group_id, position)
           VALUES (:instrument, 'custom:abc', :scope, :g, 5)""",
        """UPDATE ficha_moment SET payload = '[1]' WHERE group_id = :g""",
        """UPDATE ficha_moment SET payload = jsonb_build_object('t', repeat('x', 33000))
           WHERE group_id = :g""",
        """UPDATE group_school_year SET status = 'archived' WHERE group_id = :g""",
    )
    for sql in bad:
        with pytest.raises(DBAPIError) as error:
            run(engine, sql, **p)
        assert sqlstate(error) == "23514", sql


# --- trimestres -----------------------------------------------------------------


def test_trimesters_cannot_overlap(migrated_database, actors):
    engine = migrated_database
    _, scope = actors[0]
    group = make_group(engine, scope)
    run(
        engine,
        """INSERT INTO group_period (group_id, n, scope_id, start_on, end_on)
           VALUES (:g, 1, :scope, '2026-08-31', '2026-11-27')""",
        g=group,
        scope=scope,
    )
    # El rango es cerrado: compartir el último día ya es solape.
    rejects(
        engine,
        """INSERT INTO group_period (group_id, n, scope_id, start_on, end_on)
           VALUES (:g, 2, :scope, '2026-11-27', '2027-03-12')""",
        "23P01",
        g=group,
        scope=scope,
    )
    run(
        engine,
        """INSERT INTO group_period (group_id, n, scope_id, start_on, end_on)
           VALUES (:g, 2, :scope, '2026-11-30', '2027-03-12')""",
        g=group,
        scope=scope,
    )
    rejects(
        engine,
        "UPDATE group_period SET end_on = '2026-12-01' WHERE group_id = :g AND n = 1",
        "23P01",
        g=group,
    )
    other = make_group(engine, scope)
    run(
        engine,
        """INSERT INTO group_period (group_id, n, scope_id, start_on, end_on)
           VALUES (:g, 1, :scope, '2026-08-31', '2026-11-27')""",
        g=other,
        scope=scope,
    )


def test_trimester_inside_school_year_is_checked_at_commit(migrated_database, actors):
    engine = migrated_database
    _, scope = actors[0]
    group = make_group(engine, scope)
    insert = """INSERT INTO group_period (group_id, n, scope_id, start_on, end_on)
                VALUES (:g, 3, :scope, :start, :end)"""
    rejects(
        engine,
        insert,
        "23514",
        "period_outside_year",
        g=group,
        scope=scope,
        start=date(2027, 4, 5),
        end=date(2027, 7, 30),
    )
    rejects(
        engine,
        insert,
        "23514",
        "period_outside_year",
        g=group,
        scope=scope,
        start=date(2026, 8, 1),
        end=date(2026, 9, 30),
    )
    # Diferido: un estado intermedio inválido dentro de la transacción se acepta.
    with engine.begin() as c:
        c.execute(
            text(insert),
            dict(g=group, scope=scope, start=date(2027, 4, 5), end=date(2027, 7, 30)),
        )
        c.execute(
            text(
                "UPDATE group_school_year SET end_on = '2027-07-30' WHERE group_id = :g"
            ),
            {"g": group},
        )
    rejects(
        engine,
        "UPDATE group_school_year SET end_on = '2027-07-16' WHERE group_id = :g",
        "23514",
        "period_outside_year",
        g=group,
    )
    rejects(
        engine,
        "UPDATE group_school_year SET start_on = '2027-05-01' WHERE group_id = :g",
        "23514",
        "period_outside_year",
        g=group,
    )


def test_trimester_race_against_moving_school_year_end(
    migrated_database, runtime_database, actors
):
    _, scope = actors[0]
    runtime = runtime_database
    group = make_group(migrated_database, scope)
    period = dict(g=group, scope=scope)
    insert = """INSERT INTO group_period (group_id, n, scope_id, start_on, end_on)
                VALUES (:g, 3, :scope, '2027-04-05', '2027-07-16')"""
    shrink = "UPDATE group_school_year SET end_on = '2027-07-09' WHERE group_id = :g"

    # A mueve el fin y no confirma; B inserta un trimestre válido para el ciclo
    # anterior e intenta confirmar: espera a A y luego ve el fin nuevo.
    with runtime.connect() as a:
        a.begin()
        a.execute(text(shrink), period)

        def b():
            with runtime.begin() as c:
                c.execute(text(insert), period)

        thread, join = in_thread(b)
        wait_until_blocked(runtime)
        a.commit()
        box = join()
    assert "period_outside_year" in str(box.get("error")), box

    # B inserta primero sin confirmar; A acorta y confirma (no ve a B); B falla.
    run(
        runtime,
        "UPDATE group_school_year SET end_on = '2027-07-16' WHERE group_id = :g",
        g=group,
    )
    with runtime.connect() as b_conn:
        b_conn.begin()
        b_conn.execute(text(insert), period)
        run(runtime, shrink, g=group)
        with pytest.raises(DBAPIError) as error:
            b_conn.commit()
    assert "period_outside_year" in str(error.value.orig)
    with runtime.connect() as c:
        assert (
            c.execute(
                text("SELECT count(*) FROM group_period WHERE group_id = :g"),
                {"g": group},
            ).scalar_one()
            == 0
        )


# --- inscripción ----------------------------------------------------------------


def test_records_require_enrollment_at_commit(migrated_database, actors):
    engine = migrated_database
    _, scope = actors[0]
    group = make_group(engine, scope)
    late = add_student(engine, scope, group, 1, joined=date(2026, 10, 1))
    gone = add_student(engine, scope, group, 2, left=date(2026, 10, 1))
    voided = add_student(engine, scope, group, 3)
    run(engine, "UPDATE student SET voided_at = now() WHERE id = :s", s=voided)
    attendance = """INSERT INTO attendance_mark (student_id, on_date, scope_id, group_id, status)
                    VALUES (:s, :d, :scope, :g, 'absent')"""
    for student, day in (
        (late, date(2026, 9, 30)),
        (gone, date(2026, 10, 1)),
        (voided, date(2026, 9, 1)),
    ):
        rejects(
            engine,
            attendance,
            "23514",
            "not_enrolled",
            s=student,
            d=day,
            scope=scope,
            g=group,
        )
    run(engine, attendance, s=late, d=date(2026, 10, 1), scope=scope, g=group)
    run(engine, attendance, s=gone, d=date(2026, 9, 30), scope=scope, g=group)
    annex = uuid4()
    run(
        engine,
        """INSERT INTO group_annex (id, scope_id, group_id, on_date, title)
           VALUES (:a, :scope, :g, '2026-09-15', 'Anexo')""",
        a=annex,
        scope=scope,
        g=group,
    )
    rejects(
        engine,
        """INSERT INTO annex_mark (annex_id, student_id, scope_id, group_id, done)
           VALUES (:a, :s, :scope, :g, true)""",
        "23514",
        "not_enrolled",
        a=annex,
        s=late,
        scope=scope,
        g=group,
    )
    for sql in (
        """INSERT INTO participation (student_id, on_date, scope_id, group_id, count)
           VALUES (:s, '2026-09-01', :scope, :g, 1)""",
        """INSERT INTO behavior_note (id, scope_id, group_id, student_id, on_date, note)
           VALUES (gen_random_uuid(), :scope, :g, :s, '2026-09-01', 'n')""",
    ):
        rejects(engine, sql, "23514", "not_enrolled", s=late, scope=scope, g=group)
    # Mover la baja antes de un registro existente no lo borra ni falla (decisión 14).
    run(engine, "UPDATE student SET left_on = '2026-09-15' WHERE id = :s", s=gone)
    with engine.connect() as c:
        assert (
            c.execute(
                text("SELECT count(*) FROM attendance_mark WHERE student_id = :s"),
                {"s": gone},
            ).scalar_one()
            == 1
        )


def test_enrollment_race_against_withdrawal(
    migrated_database, runtime_database, actors
):
    runtime = runtime_database
    _, scope = actors[0]
    group = make_group(migrated_database, scope)
    student = add_student(runtime, scope, group, 1)
    p = dict(s=student, scope=scope, g=group)
    with runtime.connect() as a:
        a.begin()
        a.execute(text("UPDATE student SET left_on = '2026-10-01' WHERE id = :s"), p)

        def b():
            with runtime.begin() as c:
                c.execute(
                    text("""INSERT INTO attendance_mark
                            (student_id, on_date, scope_id, group_id, status)
                            VALUES (:s, '2026-10-02', :scope, :g, 'late')"""),
                    p,
                )

        thread, join = in_thread(b)
        wait_until_blocked(runtime)
        a.commit()
        box = join()
    assert "not_enrolled" in str(box.get("error")), box
    with runtime.connect() as c:
        assert (
            c.execute(
                text("SELECT count(*) FROM attendance_mark WHERE student_id = :s"), p
            ).scalar_one()
            == 0
        )


# --- ámbito y grupo ---------------------------------------------------------------


def test_cross_scope_and_cross_group_references_are_rejected(migrated_database, actors):
    engine = migrated_database
    actor_a, scope_a = actors[0]
    _, scope_b = actors[1]
    group_a = make_group(engine, scope_a)
    group_a2 = make_group(engine, scope_a)
    group_b = make_group(engine, scope_b)
    a = fill_group(engine, scope_a, group_a, actor_a)
    a2 = fill_group(engine, scope_a, group_a2, actor_a)
    cases = {
        "alumno de otro grupo": (
            """INSERT INTO attendance_mark (student_id, on_date, scope_id, group_id, status)
               VALUES (:s, '2026-09-02', :scope, :g2, 'absent')""",
            dict(s=a["student"], scope=scope_a, g2=group_a2),
        ),
        "alumno con otro ámbito": (
            """INSERT INTO participation (student_id, on_date, scope_id, group_id, count)
               VALUES (:s, '2026-09-02', :scope, :g, 1)""",
            dict(s=a["student"], scope=scope_b, g=group_a),
        ),
        "alumno en grupo de otro ámbito": (
            """INSERT INTO student (id, scope_id, group_id, list_number, name, joined_on)
               VALUES (gen_random_uuid(), :scope, :g, 5, 'X', '2026-09-01')""",
            dict(scope=scope_a, g=group_b),
        ),
        "marca de anexo de otro grupo": (
            """INSERT INTO annex_mark (annex_id, student_id, scope_id, group_id, done)
               VALUES (:annex, :s, :scope, :g, true)""",
            dict(annex=a2["annex"], s=a["student"], scope=scope_a, g=group_a),
        ),
        "calificación de instrumento de otro grupo": (
            """INSERT INTO grade (instrument_id, student_id, content_key, scope_id, group_id,
                   score, on_date)
               VALUES (:i, :s, 'c-plantas', :scope, :g, 1, '2026-09-02')""",
            dict(i=a2["instrument"], s=a["student"], scope=scope_a, g=group_a),
        ),
        "calificación de contenido fuera del instrumento": (
            """INSERT INTO grade (instrument_id, student_id, content_key, scope_id, group_id,
                   score, on_date)
               VALUES (:i, :s, 'c-agua', :scope, :g, 1, '2026-09-02')""",
            dict(i=a["instrument"], s=a["other"], scope=scope_a, g=group_a),
        ),
        "contenido propio de otro grupo": (
            """INSERT INTO instrument_item (instrument_id, content_key, scope_id, group_id,
                   custom_content_id, position)
               VALUES (:i, 'custom:' || CAST(:c AS text), :scope, :g, :c, 9)""",
            dict(i=a["instrument"], c=a2["content"], scope=scope_a, g=group_a),
        ),
        "trimestre de grupo de otro ámbito": (
            """INSERT INTO group_period (group_id, n, scope_id, start_on, end_on)
               VALUES (:g, 2, :scope, '2026-12-01', '2027-03-01')""",
            dict(g=group_b, scope=scope_a),
        ),
        "anexo imprimible de otro ámbito": (
            """INSERT INTO group_annex (id, scope_id, group_id, on_date, title,
                   printable_annex_id)
               VALUES (gen_random_uuid(), :scope, :g, '2026-09-02', 'A', :p)""",
            dict(scope=scope_a, g=group_a, p=uuid4()),
        ),
        "cambio de operación de otro grupo": (
            """INSERT INTO group_change (operation_id, seq, scope_id, group_id, entity, key)
               VALUES (:op, 7, :scope, :g, 'student', '{}')""",
            dict(op=a2["op"], scope=scope_a, g=group_a),
        ),
        "deshacer operación de otro grupo": (
            """INSERT INTO group_operation (id, scope_id, group_id, actor_id, fingerprint,
                   kind, group_revision, undoes)
               VALUES (gen_random_uuid(), :scope, :g, :actor, repeat('c', 64), 'undo', 3, :op)""",
            dict(scope=scope_a, g=group_a, actor=actor_a, op=a2["op"]),
        ),
        "operación de grupo de otro ámbito": (
            """INSERT INTO group_operation (id, scope_id, group_id, actor_id, fingerprint,
                   kind, group_revision)
               VALUES (gen_random_uuid(), :scope, :g, :actor, repeat('c', 64), 'x', 1)""",
            dict(scope=scope_a, g=group_b, actor=actor_a),
        ),
    }
    for label, (sql, params) in cases.items():
        with pytest.raises(DBAPIError) as error:
            run(engine, sql, **params)
        assert sqlstate(error) == "23503", label


# --- borrado ----------------------------------------------------------------------


def test_purge_functions_leave_zero_rows(migrated_database, runtime_database, actors):
    runtime = runtime_database
    owner = migrated_database
    actor_a, scope_a = actors[0]
    actor_b, scope_b = actors[1]
    group_a, group_a2 = make_group(owner, scope_a), make_group(owner, scope_a)
    group_b = make_group(owner, scope_b)
    a = fill_group(owner, scope_a, group_a, actor_a)
    fill_group(owner, scope_a, group_a2, actor_a)
    fill_group(owner, scope_b, group_b, actor_b)
    run(
        owner,
        """INSERT INTO workspace_selection (scope_id, active_group_id) VALUES (:s, :g)""",
        s=scope_a,
        g=group_a,
    )
    before_b = scope_counts(owner, scope_b)

    # Sin las funciones no hay forma de borrar historial ni alumnos con historial.
    rejects(runtime, "DELETE FROM group_change WHERE scope_id = :s", "42501", s=scope_a)
    rejects(runtime, "DELETE FROM student WHERE id = :s", "42501", s=a["student"])
    rejects(owner, "DELETE FROM student WHERE id = :s", "23503", s=a["student"])
    rejects(owner, "DELETE FROM class_group WHERE id = :g", "23503", g=group_a)

    # Ámbito ajeno: no borra nada.
    assert (
        run(runtime, "SELECT purge_group(:s, :g)", s=scope_b, g=group_a).scalar_one()
        == 0
    )
    assert (
        run(
            runtime, "SELECT purge_student(:s, :x)", s=scope_b, x=a["student"]
        ).scalar_one()
        == 0
    )

    assert (
        run(
            runtime, "SELECT purge_student(:s, :x)", s=scope_a, x=a["student"]
        ).scalar_one()
        == 1
    )
    with owner.connect() as c:
        for table in (
            "student",
            "student_sensitive",
            "attendance_mark",
            "participation",
            "behavior_note",
            "annex_mark",
            "grade",
            "student_period_comment",
            "group_change",
        ):
            column = "id" if table == "student" else "student_id"
            assert (
                c.execute(
                    text(f"SELECT count(*) FROM {table} WHERE {column} = :s"),
                    {"s": a["student"]},
                ).scalar_one()
                == 0
            ), table
        assert (
            c.execute(
                text("SELECT count(*) FROM attendance_mark WHERE student_id = :s"),
                {"s": a["other"]},
            ).scalar_one()
            == 1
        )
        # El cambio que no era del alumno se conserva.
        assert (
            c.execute(
                text("SELECT count(*) FROM group_change WHERE group_id = :g"),
                {"g": group_a},
            ).scalar_one()
            == 2
        )

    assert (
        run(runtime, "SELECT purge_group(:s, :g)", s=scope_a, g=group_a).scalar_one()
        == 1
    )
    assert not any(group_counts(owner, group_a).values())
    assert any(group_counts(owner, group_a2).values())

    assert run(runtime, "SELECT purge_scope_groups(:s)", s=scope_a).scalar_one() == 1
    assert not any(scope_counts(owner, scope_a).values()), scope_counts(owner, scope_a)
    assert scope_counts(owner, scope_b) == before_b


def test_purge_waits_for_operation_in_progress(
    migrated_database, runtime_database, actors
):
    runtime = runtime_database
    owner = migrated_database
    _, scope = actors[0]
    group = make_group(owner, scope)
    student = add_student(owner, scope, group, 1)
    # La operación en curso bloquea el grupo como lo hará la API (los GRANT de
    # class_group llegan con 0020/#179; aquí la simula el dueño).
    with owner.connect() as op_conn:
        op_conn.begin()
        op_conn.execute(
            text("SELECT 1 FROM class_group WHERE id = :g FOR UPDATE"), {"g": group}
        )
        op_conn.execute(
            text("""INSERT INTO participation (student_id, on_date, scope_id, group_id, count)
                    VALUES (:s, '2026-09-01', :scope, :g, 1)"""),
            dict(s=student, scope=scope, g=group),
        )
        thread, join = in_thread(
            lambda: run(
                runtime, "SELECT purge_group(:s, :g)", s=scope, g=group
            ).scalar_one()
        )
        wait_until_blocked(runtime)
        op_conn.commit()
        box = join()
    assert box.get("value") == 1, box
    assert not any(group_counts(owner, group).values())


# --- historial -------------------------------------------------------------------


def test_operation_log_is_insert_only(migrated_database, runtime_database, actors):
    runtime = runtime_database
    owner = migrated_database
    actor, scope = actors[0]
    group = make_group(owner, scope)
    ids = fill_group(owner, scope, group, actor)
    op = uuid4()
    run(
        runtime,
        """INSERT INTO group_operation (id, scope_id, group_id, actor_id, fingerprint, kind,
               group_revision, undoes)
           VALUES (:id, :scope, :g, :actor, repeat('d', 64), 'undo', 3, :undoes)""",
        id=op,
        scope=scope,
        g=group,
        actor=actor,
        undoes=ids["op"],
    )
    for table in ("group_operation", "group_change"):
        column = "id" if table == "group_operation" else "operation_id"
        rejects(
            runtime,
            f"UPDATE {table} SET scope_id = scope_id WHERE {column} = :o",
            "42501",
            o=ids["op"],
        )
        rejects(
            runtime, f"DELETE FROM {table} WHERE {column} = :o", "42501", o=ids["op"]
        )
        rejects(
            owner,
            f"UPDATE {table} SET group_id = group_id WHERE {column} = :o",
            "23514",
            o=ids["op"],
        )
        rejects(owner, f"DELETE FROM {table} WHERE {column} = :o", "23514", o=ids["op"])
        rejects(owner, f"TRUNCATE {table} CASCADE", "23514")
    # El parámetro de purga sólo se honra para el dueño; el runtime sigue sin permiso.
    with pytest.raises(DBAPIError) as error, runtime.begin() as c:
        c.execute(text("SET LOCAL aulalista.group_history_purge = 'on'"))
        c.execute(
            text("DELETE FROM group_change WHERE operation_id = :o"), {"o": ids["op"]}
        )
    assert sqlstate(error) == "42501"
    with owner.connect() as c:
        assert (
            c.execute(
                text("SELECT count(*) FROM group_change WHERE operation_id = :o"),
                {"o": ids["op"]},
            ).scalar_one()
            == 3
        )


# --- USAER/BAP -------------------------------------------------------------------


def test_usaer_bap_lives_apart_and_follows_school_year(
    migrated_database, runtime_database, actors
):
    runtime = runtime_database
    owner = migrated_database
    actor, scope = actors[0]
    group = make_group(owner, scope)
    ids = fill_group(owner, scope, group, actor)
    columns = {c["name"] for c in inspect(owner).get_columns("student")}
    assert not {c for c in columns if "usaer" in c or "bap" in c}
    p = dict(g=group, s=ids["student"], o=ids["other"], scope=scope)

    with owner.connect() as c:
        assert c.execute(
            text("SELECT expires_on FROM student_sensitive WHERE student_id = :s"), p
        ).scalar_one() == date(2027, 7, 17)
    run(
        runtime,
        "UPDATE group_school_year SET end_on = '2027-07-09' WHERE group_id = :g",
        **p,
    )
    with owner.connect() as c:
        assert c.execute(
            text("SELECT expires_on FROM student_sensitive WHERE student_id = :s"), p
        ).scalar_one() == date(2027, 7, 10)
    run(
        runtime,
        "UPDATE student_sensitive SET expires_on = '2099-01-01', revision = 2 WHERE student_id = :s",
        **p,
    )
    with owner.connect() as c:
        assert c.execute(
            text("SELECT expires_on FROM student_sensitive WHERE student_id = :s"), p
        ).scalar_one() == date(2027, 7, 10)
    rejects(
        runtime,
        "UPDATE group_school_year SET end_on = NULL WHERE group_id = :g",
        "23514",
        "usaer_requires_end_date",
        **p,
    )

    no_end = make_group(owner, scope, year=(YEAR[0], None))
    student = add_student(owner, scope, no_end, 1)
    rejects(
        runtime,
        """INSERT INTO student_sensitive (student_id, scope_id, group_id, usaer_bap, expires_on)
           VALUES (:s, :scope, :g, 'x', '2099-01-01')""",
        "23514",
        "usaer_requires_end_date",
        s=student,
        scope=scope,
        g=no_end,
    )

    # El historial sólo registra que cambió, nunca el texto.
    change = """INSERT INTO group_change (operation_id, seq, scope_id, group_id, student_id,
                    entity, key, before, after)
                VALUES (:op, :seq, :scope, :g, :s, :entity, '{}', CAST(:before AS jsonb),
                        CAST(:after AS jsonb))"""
    base = dict(op=ids["op"], scope=scope, g=group, s=ids["student"])
    for seq, entity, before, after in (
        (10, "student", None, '{"profile": {"usaer_bap": "texto"}}'),
        (11, "student", '{"usaerBap": "texto"}', None),
        (12, "student_sensitive", None, '{"changed": true}'),
    ):
        rejects(
            runtime,
            change,
            "23514",
            seq=seq,
            entity=entity,
            before=before,
            after=after,
            **base,
        )
    run(
        runtime,
        change,
        seq=13,
        entity="student_sensitive",
        before=None,
        after=None,
        **base,
    )

    rejects(
        runtime,
        "UPDATE group_school_year SET status = 'archived' WHERE group_id = :g",
        "23514",
        **p,
    )
    run(
        runtime,
        """UPDATE group_school_year SET status = 'archived', archived_at = now()
           WHERE group_id = :g""",
        **p,
    )
    with owner.connect() as c:
        assert (
            c.execute(
                text("SELECT count(*) FROM student_sensitive WHERE group_id = :g"), p
            ).scalar_one()
            == 0
        )
    rejects(
        runtime,
        """INSERT INTO student_sensitive (student_id, scope_id, group_id, usaer_bap, expires_on)
           VALUES (:o, :scope, :g, 'x', '2099-01-01')""",
        "23514",
        "archived",
        **p,
    )
    rejects(
        runtime,
        """UPDATE group_school_year SET status = 'active', archived_at = NULL
           WHERE group_id = :g""",
        "23514",
        "archived",
        **p,
    )
    # Los registros previos no se tocan al archivar.
    with owner.connect() as c:
        assert (
            c.execute(
                text("SELECT count(*) FROM attendance_mark WHERE group_id = :g"), p
            ).scalar_one()
            == 2
        )


# --- instrumentos ----------------------------------------------------------------


def test_checklist_scale_and_kind_lock(migrated_database, runtime_database, actors):
    runtime = runtime_database
    owner = migrated_database
    actor, scope = actors[0]
    group = make_group(owner, scope)
    ids = fill_group(owner, scope, group, actor)
    p = dict(i=ids["instrument"], s=ids["other"], scope=scope, g=group)
    rejects(
        runtime,
        "UPDATE instrument SET kind = 'checklist' WHERE id = :i",
        "23514",
        "kind_locked",
        **p,
    )
    run(runtime, "DELETE FROM grade WHERE instrument_id = :i", **p)
    run(
        runtime,
        "UPDATE instrument SET kind = 'checklist', revision = 2 WHERE id = :i",
        **p,
    )
    grade = """INSERT INTO grade (instrument_id, student_id, content_key, scope_id, group_id,
                   score, on_date)
               VALUES (:i, :s, 'c-plantas', :scope, :g, :score, '2026-09-02')"""
    rejects(runtime, grade, "23514", score=2, **p)
    run(runtime, grade, score=1, **p)
    # Quitar el contenido del instrumento borra sus calificaciones en cascada.
    run(
        runtime,
        "DELETE FROM instrument_item WHERE instrument_id = :i AND content_key = 'c-plantas'",
        **p,
    )
    with owner.connect() as c:
        assert (
            c.execute(
                text("SELECT count(*) FROM grade WHERE instrument_id = :i"), p
            ).scalar_one()
            == 0
        )


# --- GRANT -----------------------------------------------------------------------


def test_runtime_grants_are_column_scoped(migrated_database, runtime_database, actors):
    runtime = runtime_database
    owner = migrated_database
    actor, scope = actors[0]
    group = make_group(owner, scope)
    ids = fill_group(owner, scope, group, actor)
    p = dict(s=ids["student"], g=group, scope=scope)
    for sql in (
        "UPDATE student SET group_id = group_id WHERE id = :s",
        "UPDATE student SET list_number = 99 WHERE id = :s",
        "UPDATE student SET scope_id = scope_id WHERE id = :s",
        "UPDATE attendance_mark SET on_date = on_date WHERE student_id = :s",
        "DELETE FROM behavior_note WHERE student_id = :s",
        "DELETE FROM group_school_year WHERE group_id = :g",
        "TRUNCATE attendance_mark",
    ):
        rejects(runtime, sql, "42501", **p)
    run(
        runtime,
        "UPDATE student SET name = 'Renombrado', revision = revision + 1 WHERE id = :s",
        **p,
    )
    run(runtime, "DELETE FROM attendance_mark WHERE student_id = :s", **p)
