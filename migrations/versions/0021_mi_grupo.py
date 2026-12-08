"""Ciclo, alumnos, registros e historial de «Mi grupo» (spec 0018, decisión 18).

Crea las tablas hijas de `class_group`, sus restricciones, los triggers que
PostgreSQL hace cumplir aunque la aplicación falle y las funciones
`SECURITY DEFINER` de borrado. No migra datos. Los GRANT del rol runtime están
documentados en `docs/development.md` y en la fixture `runtime_database`.

Toda tabla repite `scope_id` y `group_id` con FK compuestas, así que una fila no
puede apuntar a otro ámbito ni a otro grupo. El historial (`group_operation` y
`group_change`) rechaza UPDATE, DELETE y TRUNCATE; sólo las funciones de borrado
lo eliminan, y sus FK sin cascada impiden borrarlo de lado al eliminar un grupo o
un alumno directamente.
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0021_mi_grupo"
down_revision = "0020_escuelas_y_grupos"
branch_labels = None
depends_on = None

STUDENT_FK = ["student.id", "student.group_id", "student.scope_id"]
GROUP_FK = ["class_group.id", "class_group.scope_id"]
YEAR_FK = ["group_school_year.group_id", "group_school_year.scope_id"]

PURGE_FUNCTIONS = (
    "purge_group(uuid, uuid)",
    "purge_student(uuid, uuid)",
    "purge_scope_groups(uuid)",
)


def _scope() -> sa.Column:
    return sa.Column(
        "scope_id", sa.Uuid(), sa.ForeignKey("personal_scope.id"), nullable=False
    )


def _uuid(name: str, *, nullable: bool = False, **kw) -> sa.Column:
    return sa.Column(name, sa.Uuid(), nullable=nullable, **kw)


def _revision(table: str) -> tuple[sa.Column, sa.CheckConstraint]:
    return (
        sa.Column("revision", sa.Integer(), nullable=False, server_default="1"),
        sa.CheckConstraint("revision > 0", name=f"ck_{table}_revision"),
    )


def _created() -> sa.Column:
    return sa.Column(
        "created_at",
        sa.DateTime(timezone=True),
        nullable=False,
        server_default=sa.func.now(),
    )


def _group_fk(table: str, target: list[str] = GROUP_FK) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        ["group_id", "scope_id"], target, name=f"fk_{table}_group", ondelete="CASCADE"
    )


def _student_fk(table: str, ondelete: str | None = "CASCADE"):
    return sa.ForeignKeyConstraint(
        ["student_id", "group_id", "scope_id"],
        STUDENT_FK,
        name=f"fk_{table}_student",
        ondelete=ondelete,
    )


def _text(column: str, low: int, high: int, table: str) -> sa.CheckConstraint:
    rule = f"char_length({column}) BETWEEN {low} AND {high}"
    if low:
        rule += f" AND btrim({column}) <> ''"
    return sa.CheckConstraint(rule, name=f"ck_{table}_{column}")


def _in(column: str, values: tuple[str, ...], table: str) -> sa.CheckConstraint:
    listed = ", ".join(f"'{v}'" for v in values)
    return sa.CheckConstraint(f"{column} IN ({listed})", name=f"ck_{table}_{column}")


def _scope_index(table: str, *extra: str) -> None:
    op.create_index(f"ix_{table}_scope_group", table, ["scope_id", "group_id", *extra])


WRITING = ("presilabico", "silabico", "silabico_alfabetico", "alfabetico")
SISAT = ("esperado", "en_desarrollo", "requiere_apoyo")
FIELDS = ("lenguajes", "saberes", "etica", "humano")
HTTPS = "^https://[^[:space:]]+$"


def _create_cycle() -> None:
    op.create_table(
        "group_school_year",
        _uuid("group_id", primary_key=True),
        _scope(),
        sa.Column("start_on", sa.Date(), nullable=True),
        sa.Column("end_on", sa.Date(), nullable=True),
        sa.Column(
            "status", sa.String(length=16), nullable=False, server_default="active"
        ),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
        *_revision("group_school_year"),
        sa.UniqueConstraint("group_id", "scope_id", name="uq_group_school_year_scope"),
        _group_fk("group_school_year"),
        sa.CheckConstraint(
            "start_on IS NULL OR end_on IS NULL OR start_on <= end_on",
            name="ck_group_school_year_bounds",
        ),
        _in("status", ("active", "archived"), "group_school_year"),
        sa.CheckConstraint(
            "(status = 'archived') = (archived_at IS NOT NULL)",
            name="ck_group_school_year_archived_at",
        ),
    )
    op.create_index(
        "ix_group_school_year_scope", "group_school_year", ["scope_id", "group_id"]
    )

    op.execute("CREATE EXTENSION IF NOT EXISTS btree_gist")
    op.create_table(
        "group_period",
        _uuid("group_id", primary_key=True),
        sa.Column("n", sa.SmallInteger(), primary_key=True),
        _scope(),
        sa.Column("start_on", sa.Date(), nullable=False),
        sa.Column("end_on", sa.Date(), nullable=False),
        *_revision("group_period"),
        _group_fk("group_period", YEAR_FK),
        sa.CheckConstraint("n BETWEEN 1 AND 3", name="ck_group_period_n"),
        sa.CheckConstraint("start_on <= end_on", name="ck_group_period_bounds"),
        postgresql.ExcludeConstraint(
            ("group_id", "="),
            (sa.text("daterange(start_on, end_on, '[]')"), "&&"),
            using="gist",
            name="ex_group_period_overlap",
        ),
    )
    _scope_index("group_period")

    op.create_table(
        "group_non_class_day",
        _uuid("group_id", primary_key=True),
        sa.Column("on_date", sa.Date(), primary_key=True),
        _scope(),
        sa.Column("reason", sa.String(length=16), nullable=False),
        sa.Column("label", sa.String(length=80), nullable=False, server_default=""),
        *_revision("group_non_class_day"),
        _group_fk("group_non_class_day", YEAR_FK),
        _in("reason", ("cte", "holiday", "vacation"), "group_non_class_day"),
        _text("label", 0, 80, "group_non_class_day"),
    )
    _scope_index("group_non_class_day", "on_date")


def _create_students() -> None:
    op.create_table(
        "student",
        _uuid("id", primary_key=True),
        _scope(),
        _uuid("group_id"),
        sa.Column("list_number", sa.SmallInteger(), nullable=False),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("joined_on", sa.Date(), nullable=False),
        sa.Column("left_on", sa.Date(), nullable=True),
        sa.Column("voided_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("sex", sa.String(length=1), nullable=True),
        sa.Column("repeater", sa.Boolean(), nullable=True),
        sa.Column("own_name", sa.String(length=16), nullable=True),
        sa.Column("writing_m1", sa.String(length=24), nullable=True),
        sa.Column("writing_m2", sa.String(length=24), nullable=True),
        sa.Column("writing_m3", sa.String(length=24), nullable=True),
        sa.Column("sisat_lectura", sa.String(length=16), nullable=True),
        sa.Column("sisat_escritura", sa.String(length=16), nullable=True),
        sa.Column("sisat_calculo", sa.String(length=16), nullable=True),
        sa.Column("notebooks", sa.String(length=16), nullable=True),
        *_revision("student"),
        _created(),
        sa.UniqueConstraint("id", "group_id", "scope_id", name="uq_student_id_group"),
        sa.UniqueConstraint("group_id", "list_number", name="uq_student_list_number"),
        _group_fk("student"),
        sa.CheckConstraint(
            "list_number BETWEEN 1 AND 999", name="ck_student_list_number"
        ),
        _text("name", 1, 120, "student"),
        sa.CheckConstraint(
            "left_on IS NULL OR left_on > joined_on", name="ck_student_left_on"
        ),
        _in("sex", ("F", "M"), "student"),
        _in("own_name", ("si", "en_proceso", "no"), "student"),
        _in("writing_m1", WRITING, "student"),
        _in("writing_m2", WRITING, "student"),
        _in("writing_m3", WRITING, "student"),
        _in("sisat_lectura", SISAT, "student"),
        _in("sisat_escritura", SISAT, "student"),
        _in("sisat_calculo", SISAT, "student"),
        _in("notebooks", ("al_dia", "incompletas", "sin_trabajo"), "student"),
    )
    _scope_index("student")

    # USAER/BAP vive aparte para que ninguna lectura del perfil la arrastre y para
    # borrarla sin tocar al alumno (0016, decisión 8).
    op.create_table(
        "student_sensitive",
        _uuid("student_id", primary_key=True),
        _scope(),
        _uuid("group_id"),
        sa.Column("usaer_bap", sa.String(length=500), nullable=False),
        sa.Column("expires_on", sa.Date(), nullable=False),
        *_revision("student_sensitive"),
        _student_fk("student_sensitive"),
        _text("usaer_bap", 1, 500, "student_sensitive"),
    )
    _scope_index("student_sensitive", "expires_on")


def _create_records() -> None:
    op.create_table(
        "attendance_mark",
        _uuid("student_id", primary_key=True),
        sa.Column("on_date", sa.Date(), primary_key=True),
        _scope(),
        _uuid("group_id"),
        sa.Column("status", sa.String(length=8), nullable=False),
        *_revision("attendance_mark"),
        _student_fk("attendance_mark"),
        _in("status", ("present", "absent", "late"), "attendance_mark"),
    )
    _scope_index("attendance_mark", "on_date")

    op.create_table(
        "attendance_day_closed",
        _uuid("group_id", primary_key=True),
        sa.Column("on_date", sa.Date(), primary_key=True),
        _scope(),
        _created(),
        _group_fk("attendance_day_closed"),
    )
    _scope_index("attendance_day_closed", "on_date")

    op.create_table(
        "participation",
        _uuid("student_id", primary_key=True),
        sa.Column("on_date", sa.Date(), primary_key=True),
        _scope(),
        _uuid("group_id"),
        sa.Column("count", sa.SmallInteger(), nullable=False),
        *_revision("participation"),
        _student_fk("participation"),
        sa.CheckConstraint("count BETWEEN 0 AND 999", name="ck_participation_count"),
    )
    _scope_index("participation", "on_date")

    op.create_table(
        "behavior_note",
        _uuid("id", primary_key=True),
        _scope(),
        _uuid("group_id"),
        _uuid("student_id"),
        sa.Column("on_date", sa.Date(), nullable=False),
        sa.Column("note", sa.String(length=1000), nullable=False),
        *_revision("behavior_note"),
        _created(),
        _student_fk("behavior_note"),
        _text("note", 1, 1000, "behavior_note"),
    )
    _scope_index("behavior_note", "on_date")
    op.create_index("ix_behavior_note_student", "behavior_note", ["student_id"])

    op.create_table(
        "group_annex",
        _uuid("id", primary_key=True),
        _scope(),
        _uuid("group_id"),
        sa.Column("on_date", sa.Date(), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("subject", sa.String(length=60), nullable=False, server_default=""),
        sa.Column("project", sa.String(length=120), nullable=False, server_default=""),
        sa.Column("drive_url", sa.String(length=2048), nullable=True),
        _uuid("printable_annex_id", nullable=True),
        *_revision("group_annex"),
        _created(),
        sa.UniqueConstraint("id", "group_id", "scope_id", name="uq_group_annex_group"),
        _group_fk("group_annex"),
        sa.ForeignKeyConstraint(
            ["printable_annex_id", "scope_id"],
            ["annex.id", "annex.scope_id"],
            name="fk_group_annex_printable",
            ondelete="SET NULL (printable_annex_id)",
        ),
        _text("title", 1, 200, "group_annex"),
        _text("subject", 0, 60, "group_annex"),
        _text("project", 0, 120, "group_annex"),
        sa.CheckConstraint(
            f"drive_url IS NULL OR drive_url ~ '{HTTPS}'", name="ck_group_annex_url"
        ),
    )
    _scope_index("group_annex", "on_date")

    op.create_table(
        "annex_mark",
        _uuid("annex_id", primary_key=True),
        _uuid("student_id", primary_key=True),
        _scope(),
        _uuid("group_id"),
        sa.Column("done", sa.Boolean(), nullable=False),
        sa.Column("note", sa.String(length=500), nullable=False, server_default=""),
        *_revision("annex_mark"),
        sa.ForeignKeyConstraint(
            ["annex_id", "group_id", "scope_id"],
            ["group_annex.id", "group_annex.group_id", "group_annex.scope_id"],
            name="fk_annex_mark_annex",
            ondelete="CASCADE",
        ),
        _student_fk("annex_mark"),
        _text("note", 0, 500, "annex_mark"),
    )
    _scope_index("annex_mark")
    op.create_index("ix_annex_mark_student", "annex_mark", ["student_id"])


def _create_evaluation() -> None:
    op.create_table(
        "custom_content",
        _uuid("id", primary_key=True),
        _scope(),
        _uuid("group_id"),
        sa.Column("field", sa.String(length=16), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        _created(),
        sa.UniqueConstraint(
            "id", "group_id", "scope_id", name="uq_custom_content_group"
        ),
        _group_fk("custom_content"),
        _in("field", FIELDS, "custom_content"),
        _text("title", 1, 200, "custom_content"),
    )
    _scope_index("custom_content")

    op.create_table(
        "instrument",
        _uuid("id", primary_key=True),
        _scope(),
        _uuid("group_id"),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("project", sa.String(length=120), nullable=False, server_default=""),
        *_revision("instrument"),
        _created(),
        sa.UniqueConstraint("id", "group_id", "scope_id", name="uq_instrument_group"),
        _group_fk("instrument"),
        _in("kind", ("rubric", "checklist", "scale"), "instrument"),
        _text("title", 1, 200, "instrument"),
        _text("project", 0, 120, "instrument"),
    )
    _scope_index("instrument")

    # `content_key` es una clave estable del catálogo versionado (`c-plantas`) o
    # `custom:<uuid>` de un contenido propio del mismo grupo; la existencia de la
    # clave del catálogo la verifica la aplicación.
    op.create_table(
        "instrument_item",
        _uuid("instrument_id", primary_key=True),
        sa.Column("content_key", sa.String(length=80), primary_key=True),
        _scope(),
        _uuid("group_id"),
        _uuid("custom_content_id", nullable=True),
        sa.Column("position", sa.SmallInteger(), nullable=False),
        sa.UniqueConstraint(
            "instrument_id", "position", name="uq_instrument_item_position"
        ),
        sa.ForeignKeyConstraint(
            ["instrument_id", "group_id", "scope_id"],
            ["instrument.id", "instrument.group_id", "instrument.scope_id"],
            name="fk_instrument_item_instrument",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["custom_content_id", "group_id", "scope_id"],
            ["custom_content.id", "custom_content.group_id", "custom_content.scope_id"],
            name="fk_instrument_item_custom_content",
            ondelete="CASCADE",
        ),
        sa.CheckConstraint(
            "(custom_content_id IS NULL AND content_key ~ '^[a-z][a-z0-9-]{0,79}$')"
            " OR (custom_content_id IS NOT NULL"
            " AND content_key = 'custom:' || custom_content_id::text)",
            name="ck_instrument_item_content_key",
        ),
        sa.CheckConstraint(
            "position BETWEEN 0 AND 999", name="ck_instrument_item_position"
        ),
    )
    _scope_index("instrument_item")

    # Quitar un contenido del instrumento borra sus calificaciones en cascada; el
    # estado anterior queda en group_change (decisión 14).
    op.create_table(
        "grade",
        _uuid("instrument_id", primary_key=True),
        _uuid("student_id", primary_key=True),
        sa.Column("content_key", sa.String(length=80), primary_key=True),
        _scope(),
        _uuid("group_id"),
        sa.Column("score", sa.SmallInteger(), nullable=False),
        sa.Column("on_date", sa.Date(), nullable=False),
        *_revision("grade"),
        sa.ForeignKeyConstraint(
            ["instrument_id", "group_id", "scope_id"],
            ["instrument.id", "instrument.group_id", "instrument.scope_id"],
            name="fk_grade_instrument",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["instrument_id", "content_key"],
            ["instrument_item.instrument_id", "instrument_item.content_key"],
            name="fk_grade_item",
            ondelete="CASCADE",
        ),
        _student_fk("grade"),
        sa.CheckConstraint("score BETWEEN 0 AND 4", name="ck_grade_score"),
    )
    _scope_index("grade")
    op.create_index("ix_grade_student", "grade", ["student_id"])

    op.create_table(
        "planning_attachment",
        _uuid("id", primary_key=True),
        _scope(),
        _uuid("group_id"),
        sa.Column("month", sa.String(length=7), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("url", sa.String(length=2048), nullable=False),
        _created(),
        _group_fk("planning_attachment"),
        sa.CheckConstraint(
            "month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'", name="ck_planning_attachment_month"
        ),
        _text("title", 1, 200, "planning_attachment"),
        sa.CheckConstraint(f"url ~ '{HTTPS}'", name="ck_planning_attachment_url"),
    )
    _scope_index("planning_attachment", "month")

    op.create_table(
        "student_period_comment",
        _uuid("student_id", primary_key=True),
        sa.Column("period_n", sa.SmallInteger(), primary_key=True),
        _scope(),
        _uuid("group_id"),
        sa.Column("body", sa.Text(), nullable=False),
        *_revision("student_period_comment"),
        _student_fk("student_period_comment"),
        sa.CheckConstraint(
            "period_n BETWEEN 1 AND 3", name="ck_student_period_comment_period"
        ),
        _text("body", 0, 4000, "student_period_comment"),
    )
    _scope_index("student_period_comment")

    for table, key, rule in (
        ("ficha_moment", "moment", "moment IN ('m1', 'm2', 'm3')"),
        ("rezago_report", "period_key", "period_key ~ '^[a-z0-9_-]{1,32}$'"),
    ):
        op.create_table(
            table,
            _uuid("group_id", primary_key=True),
            sa.Column(key, sa.String(length=32), primary_key=True),
            _scope(),
            sa.Column("payload", postgresql.JSONB(), nullable=False),
            *_revision(table),
            _group_fk(table),
            sa.CheckConstraint(rule, name=f"ck_{table}_{key}"),
            sa.CheckConstraint(
                "jsonb_typeof(payload) = 'object'"
                " AND octet_length(payload::text) <= 32768",
                name=f"ck_{table}_payload",
            ),
        )
        _scope_index(table)


def _create_history() -> None:
    # FK sin cascada: eliminar el grupo o el alumno con historial sólo es posible
    # desde las funciones de borrado, que lo vacían primero.
    op.create_table(
        "group_operation",
        _uuid("id", primary_key=True),
        _scope(),
        _uuid("group_id"),
        sa.Column("actor_id", sa.Uuid(), sa.ForeignKey("principal.id"), nullable=False),
        sa.Column("fingerprint", sa.String(length=64), nullable=False),
        sa.Column("kind", sa.String(length=40), nullable=False),
        sa.Column("group_revision", sa.Integer(), nullable=False),
        _uuid("undoes", nullable=True),
        _created(),
        sa.UniqueConstraint("scope_id", "id", name="uq_group_operation_scope"),
        sa.UniqueConstraint(
            "id", "group_id", "scope_id", name="uq_group_operation_group"
        ),
        sa.ForeignKeyConstraint(
            ["group_id", "scope_id"], GROUP_FK, name="fk_group_operation_group"
        ),
        sa.ForeignKeyConstraint(
            ["undoes", "group_id", "scope_id"],
            [
                "group_operation.id",
                "group_operation.group_id",
                "group_operation.scope_id",
            ],
            name="fk_group_operation_undoes",
        ),
        sa.CheckConstraint(
            "fingerprint ~ '^[0-9a-f]{64}$'", name="ck_group_operation_fingerprint"
        ),
        sa.CheckConstraint(
            "kind ~ '^[a-z][a-z_.]{0,39}$'", name="ck_group_operation_kind"
        ),
        sa.CheckConstraint("group_revision > 0", name="ck_group_operation_revision"),
        sa.CheckConstraint(
            "undoes IS DISTINCT FROM id", name="ck_group_operation_undo"
        ),
    )
    _scope_index("group_operation", "created_at")

    no_usaer = " AND ".join(
        f"NOT jsonb_path_exists(coalesce({col}, 'null'::jsonb), 'lax $.**.{key}')"
        for col in ("key", "before", "after")
        for key in ("usaer_bap", "usaerBap")
    )
    op.create_table(
        "group_change",
        _uuid("operation_id", primary_key=True),
        sa.Column("seq", sa.SmallInteger(), primary_key=True),
        _scope(),
        _uuid("group_id"),
        _uuid("student_id", nullable=True),
        sa.Column("entity", sa.String(length=40), nullable=False),
        sa.Column("key", postgresql.JSONB(), nullable=False),
        sa.Column("before", postgresql.JSONB(), nullable=True),
        sa.Column("after", postgresql.JSONB(), nullable=True),
        sa.ForeignKeyConstraint(
            ["operation_id", "group_id", "scope_id"],
            [
                "group_operation.id",
                "group_operation.group_id",
                "group_operation.scope_id",
            ],
            name="fk_group_change_operation",
        ),
        _student_fk("group_change", ondelete=None),
        sa.CheckConstraint("seq >= 0", name="ck_group_change_seq"),
        sa.CheckConstraint(
            "entity ~ '^[a-z][a-z_]{0,39}$'", name="ck_group_change_entity"
        ),
        # «USAER/BAP cambió» se registra sin texto: ni antes ni después.
        sa.CheckConstraint(
            "entity <> 'student_sensitive' OR (before IS NULL AND after IS NULL)",
            name="ck_group_change_sensitive_empty",
        ),
        sa.CheckConstraint(no_usaer, name="ck_group_change_no_usaer"),
    )
    _scope_index("group_change")
    op.create_index("ix_group_change_student", "group_change", ["student_id"])

    op.create_table(
        "maintenance_run",
        sa.Column("job", sa.String(length=40), primary_key=True),
        sa.Column("local_date", sa.Date(), primary_key=True),
        sa.Column(
            "started_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("result", postgresql.JSONB(), nullable=True),
        sa.CheckConstraint(
            "job ~ '^[a-z][a-z_]{0,39}$'", name="ck_maintenance_run_job"
        ),
    )


TRIGGERS = """
-- Trimestre dentro del ciclo (decisión 13). Diferido para revisar el estado final
-- de la transacción; FOR SHARE sobre el ciclo serializa contra quien mueve sus
-- fechas, así que en READ COMMITTED la segunda transacción ve el ciclo nuevo.
CREATE FUNCTION check_period_inside_year() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    y record;
BEGIN
    SELECT start_on, end_on INTO y FROM group_school_year
    WHERE group_id = NEW.group_id FOR SHARE;
    IF NOT FOUND THEN
        RETURN NULL;
    END IF;
    IF EXISTS (
        SELECT 1 FROM group_period p
        WHERE p.group_id = NEW.group_id
          AND ((y.start_on IS NOT NULL AND p.start_on < y.start_on)
            OR (y.end_on IS NOT NULL AND p.end_on > y.end_on))
    ) THEN
        RAISE EXCEPTION 'period_outside_year' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER group_period_inside_year
    AFTER INSERT OR UPDATE ON group_period
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION check_period_inside_year();
CREATE CONSTRAINT TRIGGER group_school_year_contains_periods
    AFTER UPDATE OF start_on, end_on ON group_school_year
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION check_period_inside_year();

-- Registro de un alumno inscrito y no anulado en la fecha (decisión 13). Mover la
-- baja después no borra ni invalida registros previos (decisión 14).
CREATE FUNCTION check_record_enrollment() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    d date;
    s record;
BEGIN
    IF TG_TABLE_NAME = 'annex_mark' THEN
        SELECT on_date INTO d FROM group_annex WHERE id = NEW.annex_id;
    ELSE
        d := NEW.on_date;
    END IF;
    SELECT joined_on, left_on, voided_at INTO s FROM student
    WHERE id = NEW.student_id FOR SHARE;
    IF NOT FOUND OR d IS NULL THEN
        RETURN NULL;  -- la fila ya se borró en cascada dentro de la transacción
    END IF;
    IF s.voided_at IS NOT NULL OR d < s.joined_on
       OR (s.left_on IS NOT NULL AND d >= s.left_on) THEN
        RAISE EXCEPTION 'not_enrolled' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER attendance_mark_enrolled
    AFTER INSERT OR UPDATE ON attendance_mark DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION check_record_enrollment();
CREATE CONSTRAINT TRIGGER participation_enrolled
    AFTER INSERT OR UPDATE ON participation DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION check_record_enrollment();
CREATE CONSTRAINT TRIGGER behavior_note_enrolled
    AFTER INSERT OR UPDATE ON behavior_note DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION check_record_enrollment();
CREATE CONSTRAINT TRIGGER annex_mark_enrolled
    AFTER INSERT OR UPDATE ON annex_mark DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION check_record_enrollment();
CREATE CONSTRAINT TRIGGER grade_enrolled
    AFTER INSERT OR UPDATE ON grade DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW EXECUTE FUNCTION check_record_enrollment();

-- Un ciclo archivado no vuelve a activo (decisión 24).
CREATE FUNCTION guard_school_year_archive() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.status = 'archived' AND NEW.status <> 'archived' THEN
        RAISE EXCEPTION 'archived' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER group_school_year_archive_guard
    BEFORE UPDATE ON group_school_year
    FOR EACH ROW EXECUTE FUNCTION guard_school_year_archive();

-- USAER/BAP vence el día siguiente al fin del ciclo (decisión 15).
CREATE FUNCTION set_sensitive_expiry() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    y record;
BEGIN
    SELECT end_on, status INTO y FROM group_school_year
    WHERE group_id = NEW.group_id FOR SHARE;
    IF NOT FOUND OR y.end_on IS NULL THEN
        RAISE EXCEPTION 'usaer_requires_end_date' USING ERRCODE = '23514';
    END IF;
    IF y.status = 'archived' THEN
        RAISE EXCEPTION 'archived' USING ERRCODE = '23514';
    END IF;
    NEW.expires_on := y.end_on + 1;
    RETURN NEW;
END $$;
CREATE TRIGGER student_sensitive_expiry
    BEFORE INSERT OR UPDATE ON student_sensitive
    FOR EACH ROW EXECUTE FUNCTION set_sensitive_expiry();

CREATE FUNCTION follow_school_year_end() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status = 'archived' THEN
        DELETE FROM student_sensitive WHERE group_id = NEW.group_id;
    ELSIF NEW.end_on IS DISTINCT FROM OLD.end_on THEN
        IF NEW.end_on IS NULL AND EXISTS (
            SELECT 1 FROM student_sensitive WHERE group_id = NEW.group_id
        ) THEN
            RAISE EXCEPTION 'usaer_requires_end_date' USING ERRCODE = '23514';
        END IF;
        UPDATE student_sensitive SET expires_on = NEW.end_on + 1
        WHERE group_id = NEW.group_id;
    END IF;
    RETURN NULL;
END $$;
CREATE TRIGGER group_school_year_sensitive
    AFTER UPDATE OF end_on, status ON group_school_year
    FOR EACH ROW EXECUTE FUNCTION follow_school_year_end();

-- Una lista de cotejo sólo admite 0 o 1; el tipo no cambia con calificaciones.
CREATE FUNCTION check_grade_scale() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    k text;
BEGIN
    SELECT kind INTO k FROM instrument WHERE id = NEW.instrument_id FOR SHARE;
    IF k = 'checklist' AND NEW.score > 1 THEN
        RAISE EXCEPTION 'checklist score above 1' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER grade_scale
    BEFORE INSERT OR UPDATE ON grade
    FOR EACH ROW EXECUTE FUNCTION check_grade_scale();

CREATE FUNCTION guard_instrument_kind() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.kind <> OLD.kind
       AND EXISTS (SELECT 1 FROM grade WHERE instrument_id = NEW.id) THEN
        RAISE EXCEPTION 'kind_locked' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER instrument_kind_locked
    BEFORE UPDATE OF kind ON instrument
    FOR EACH ROW EXECUTE FUNCTION guard_instrument_kind();

-- Historial inmutable (decisión 16): sólo las funciones de borrado SECURITY DEFINER
-- (ejecutando como dueñas de la tabla con aulalista.group_history_purge = 'on')
-- pueden borrar o depurar filas.
CREATE FUNCTION guard_group_history() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP IN ('DELETE', 'UPDATE')
       AND current_setting('aulalista.group_history_purge', true) = 'on'
       AND current_user = (
           SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = TG_RELID
       ) THEN
        IF TG_OP = 'DELETE' THEN
            RETURN OLD;
        END IF;
        RETURN NEW;
    END IF;
    RAISE EXCEPTION 'group history is retained' USING ERRCODE = '23514';
END $$;
CREATE TRIGGER group_operation_retained BEFORE UPDATE OR DELETE ON group_operation
    FOR EACH ROW EXECUTE FUNCTION guard_group_history();
CREATE TRIGGER group_change_retained BEFORE UPDATE OR DELETE ON group_change
    FOR EACH ROW EXECUTE FUNCTION guard_group_history();
CREATE TRIGGER group_operation_no_truncate BEFORE TRUNCATE ON group_operation
    FOR EACH STATEMENT EXECUTE FUNCTION guard_group_history();
CREATE TRIGGER group_change_no_truncate BEFORE TRUNCATE ON group_change
    FOR EACH STATEMENT EXECUTE FUNCTION guard_group_history();
"""

# Las funciones reciben ámbito e ID y sólo borran filas de ese ámbito: la
# aplicación autoriza antes de llamarlas (decisión 7). Bloquean el grupo como
# cualquier operación, así que esperan a la que esté en curso.
PURGES = """
CREATE FUNCTION purge_group(p_scope uuid, p_group uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
SET aulalista.group_history_purge = 'on'
AS $$
DECLARE
    n integer;
BEGIN
    PERFORM 1 FROM class_group WHERE id = p_group AND scope_id = p_scope FOR UPDATE;
    IF NOT FOUND THEN
        RETURN 0;
    END IF;
    DELETE FROM group_change WHERE scope_id = p_scope AND group_id = p_group;
    DELETE FROM group_operation WHERE scope_id = p_scope AND group_id = p_group;
    DELETE FROM class_group WHERE id = p_group AND scope_id = p_scope;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
END $$;

CREATE FUNCTION purge_student(p_scope uuid, p_student uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
SET aulalista.group_history_purge = 'on'
AS $$
DECLARE
    g uuid;
    n integer;
BEGIN
    SELECT group_id INTO g FROM student WHERE id = p_student AND scope_id = p_scope;
    IF NOT FOUND THEN
        RETURN 0;
    END IF;
    PERFORM 1 FROM class_group WHERE id = g AND scope_id = p_scope FOR UPDATE;
    UPDATE ficha_moment
    SET payload = jsonb_set(
            payload,
            '{riskSupportNotes}',
            (payload->'riskSupportNotes') - p_student::text,
            false
        ),
        revision = revision + 1
    WHERE scope_id = p_scope
      AND group_id = g
      AND jsonb_typeof(payload->'riskSupportNotes') = 'object'
      AND (payload->'riskSupportNotes') ? p_student::text;
    UPDATE group_change
    SET before = CASE
            WHEN before IS NOT NULL
                 AND jsonb_typeof(before->'payload'->'riskSupportNotes') = 'object'
                 AND (before->'payload'->'riskSupportNotes') ? p_student::text
            THEN jsonb_set(
                before,
                '{payload,riskSupportNotes}',
                (before->'payload'->'riskSupportNotes') - p_student::text,
                false
            )
            ELSE before
        END,
        after = CASE
            WHEN after IS NOT NULL
                 AND jsonb_typeof(after->'payload'->'riskSupportNotes') = 'object'
                 AND (after->'payload'->'riskSupportNotes') ? p_student::text
            THEN jsonb_set(
                after,
                '{payload,riskSupportNotes}',
                (after->'payload'->'riskSupportNotes') - p_student::text,
                false
            )
            ELSE after
        END
    WHERE scope_id = p_scope
      AND group_id = g
      AND entity = 'ficha_moment'
      AND (
          (
              before IS NOT NULL
              AND jsonb_typeof(before->'payload'->'riskSupportNotes') = 'object'
              AND (before->'payload'->'riskSupportNotes') ? p_student::text
          )
          OR (
              after IS NOT NULL
              AND jsonb_typeof(after->'payload'->'riskSupportNotes') = 'object'
              AND (after->'payload'->'riskSupportNotes') ? p_student::text
          )
      );
    DELETE FROM group_change WHERE scope_id = p_scope AND student_id = p_student;
    DELETE FROM student WHERE id = p_student AND scope_id = p_scope;
    GET DIAGNOSTICS n = ROW_COUNT;
    RETURN n;
END $$;

-- Cierre de cuenta (decisión 21): todo lo de la spec 0018 para el ámbito.
CREATE FUNCTION purge_scope_groups(p_scope uuid) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
SET aulalista.group_history_purge = 'on'
AS $$
DECLARE
    n integer;
BEGIN
    PERFORM 1 FROM class_group WHERE scope_id = p_scope ORDER BY id FOR UPDATE;
    DELETE FROM group_change WHERE scope_id = p_scope;
    DELETE FROM group_operation WHERE scope_id = p_scope;
    DELETE FROM workspace_selection WHERE scope_id = p_scope;
    SELECT count(*) INTO n FROM class_group WHERE scope_id = p_scope;
    DELETE FROM school WHERE scope_id = p_scope;
    DELETE FROM teacher_school_spaces WHERE scope_id = p_scope;
    RETURN n;
END $$;
"""


def upgrade() -> None:
    _create_cycle()
    _create_students()
    _create_records()
    _create_evaluation()
    _create_history()
    op.execute(TRIGGERS)
    op.execute(PURGES)
    for signature in PURGE_FUNCTIONS:
        op.execute(f"REVOKE ALL ON FUNCTION {signature} FROM PUBLIC")


def downgrade() -> None:
    for signature in PURGE_FUNCTIONS:
        op.execute(f"DROP FUNCTION {signature}")
    for table in (
        "maintenance_run",
        "group_change",
        "group_operation",
        "rezago_report",
        "ficha_moment",
        "student_period_comment",
        "planning_attachment",
        "grade",
        "instrument_item",
        "instrument",
        "custom_content",
        "annex_mark",
        "group_annex",
        "behavior_note",
        "participation",
        "attendance_day_closed",
        "attendance_mark",
        "student_sensitive",
        "student",
        "group_non_class_day",
        "group_period",
        "group_school_year",
    ):
        op.drop_table(table)
    for function in (
        "guard_group_history",
        "guard_instrument_kind",
        "check_grade_scale",
        "follow_school_year_end",
        "set_sensitive_expiry",
        "guard_school_year_archive",
        "check_record_enrollment",
        "check_period_inside_year",
    ):
        op.execute(f"DROP FUNCTION {function}()")
    # btree_gist se conserva: es una extensión confiable y otras tablas podrían usarla.
