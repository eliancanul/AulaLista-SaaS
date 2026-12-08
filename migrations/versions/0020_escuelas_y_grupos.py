"""Escuelas, grupos y materias relacionales; migra teacher_school_spaces (spec 0018).

Expande sin contraer: `teacher_school_spaces` y las columnas de texto de
`agent_chat_channel` y `curricular_profile` se conservan intactas hasta 0022.
`agent_chat_turn.delegated_subject_id` pasa al UUID de la materia y el downgrade
lo restaura desde el mapa.
Todo corre en la transacción de Alembic; cualquier verificación fallida aborta
sin dejar cambios.
"""

import re
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

import sqlalchemy as sa
from alembic import op

revision = "0020_escuelas_y_grupos"
down_revision = "0019_plans_and_billing"
branch_labels = None
depends_on = None

DEFAULT_COLOR = "#964e3b"
DEFAULT_SHIFT = "Matutino"
DEFAULT_GRADE = "Sin grado"
SCHOOL_LEVEL = "__school__"
HEX6 = re.compile(r"^#[0-9a-fA-F]{6}$")
HEX3 = re.compile(r"^#[0-9a-fA-F]{3}$")


class MigrationAborted(RuntimeError):
    """0020 no puede migrar sin pérdida; la transacción completa se revierte."""


def _uuid_col(name: str, *, nullable: bool = False, **kw) -> sa.Column:
    return sa.Column(name, sa.Uuid(), nullable=nullable, **kw)


def _scope_col() -> sa.Column:
    return sa.Column(
        "scope_id", sa.Uuid(), sa.ForeignKey("personal_scope.id"), nullable=False
    )


def _revision_col() -> sa.Column:
    return sa.Column("revision", sa.Integer(), nullable=False, server_default="1")


def _create_schema() -> None:
    op.create_table(
        "school",
        _uuid_col("id", primary_key=True),
        _scope_col(),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("shift", sa.String(length=40), nullable=False),
        sa.Column("color", sa.String(length=7), nullable=False),
        _revision_col(),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.UniqueConstraint("id", "scope_id", name="uq_school_id_scope"),
        sa.CheckConstraint(
            "char_length(name) BETWEEN 1 AND 120 AND btrim(name) <> ''",
            name="ck_school_name",
        ),
        sa.CheckConstraint(
            "char_length(shift) BETWEEN 1 AND 40 AND btrim(shift) <> ''",
            name="ck_school_shift",
        ),
        sa.CheckConstraint("color ~ '^#[0-9a-f]{6}$'", name="ck_school_color"),
        sa.CheckConstraint("revision > 0", name="ck_school_revision"),
    )
    op.create_index("ix_school_scope", "school", ["scope_id"])

    op.create_table(
        "class_group",
        _uuid_col("id", primary_key=True),
        _scope_col(),
        _uuid_col("school_id"),
        sa.Column("grade", sa.String(length=40), nullable=False),
        sa.Column("name", sa.String(length=40), nullable=False, server_default=""),
        _revision_col(),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.UniqueConstraint("id", "scope_id", name="uq_class_group_id_scope"),
        sa.ForeignKeyConstraint(
            ["school_id", "scope_id"],
            ["school.id", "school.scope_id"],
            name="fk_class_group_school",
            ondelete="CASCADE",
        ),
        sa.CheckConstraint(
            "char_length(grade) BETWEEN 1 AND 40 AND btrim(grade) <> ''",
            name="ck_class_group_grade",
        ),
        sa.CheckConstraint("char_length(name) <= 40", name="ck_class_group_name"),
        sa.CheckConstraint("revision > 0", name="ck_class_group_revision"),
    )
    op.create_index(
        "ix_class_group_scope_school", "class_group", ["scope_id", "school_id"]
    )

    op.create_table(
        "group_subject",
        _uuid_col("id", primary_key=True),
        _scope_col(),
        _uuid_col("group_id"),
        sa.Column("name", sa.String(length=60), nullable=False),
        sa.Column(
            "active_topic", sa.String(length=120), nullable=False, server_default=""
        ),
        sa.Column("position", sa.Integer(), nullable=False),
        _revision_col(),
        sa.UniqueConstraint(
            "id", "group_id", "scope_id", name="uq_group_subject_id_group_scope"
        ),
        sa.UniqueConstraint("group_id", "position", name="uq_group_subject_position"),
        sa.ForeignKeyConstraint(
            ["group_id", "scope_id"],
            ["class_group.id", "class_group.scope_id"],
            name="fk_group_subject_group",
            ondelete="CASCADE",
        ),
        sa.CheckConstraint(
            "char_length(name) BETWEEN 1 AND 60 AND btrim(name) <> ''",
            name="ck_group_subject_name",
        ),
        sa.CheckConstraint(
            "char_length(active_topic) <= 120", name="ck_group_subject_topic"
        ),
        sa.CheckConstraint("position >= 0", name="ck_group_subject_position"),
        sa.CheckConstraint("revision > 0", name="ck_group_subject_revision"),
    )
    op.create_index(
        "ix_group_subject_scope_group", "group_subject", ["scope_id", "group_id"]
    )

    op.create_table(
        "workspace_selection",
        sa.Column(
            "scope_id",
            sa.Uuid(),
            sa.ForeignKey("personal_scope.id"),
            primary_key=True,
        ),
        _uuid_col("active_group_id", nullable=True),
        _uuid_col("active_subject_id", nullable=True),
        sa.Column(
            "agent_mode", sa.String(length=16), nullable=False, server_default="subject"
        ),
        _revision_col(),
        # SET NULL con lista de columnas (PostgreSQL 15+): sólo se anula el ID
        # activo, nunca scope_id, que es la clave primaria.
        sa.ForeignKeyConstraint(
            ["active_group_id", "scope_id"],
            ["class_group.id", "class_group.scope_id"],
            name="fk_workspace_selection_group",
            ondelete="SET NULL (active_group_id)",
        ),
        sa.ForeignKeyConstraint(
            ["active_subject_id", "active_group_id", "scope_id"],
            ["group_subject.id", "group_subject.group_id", "group_subject.scope_id"],
            name="fk_workspace_selection_subject",
            ondelete="SET NULL (active_subject_id)",
        ),
        sa.CheckConstraint(
            "agent_mode IN ('orchestrator', 'subject')",
            name="ck_workspace_selection_mode",
        ),
        sa.CheckConstraint(
            "active_subject_id IS NULL OR active_group_id IS NOT NULL",
            name="ck_workspace_selection_subject_needs_group",
        ),
        sa.CheckConstraint("revision > 0", name="ck_workspace_selection_revision"),
    )
    # Con MATCH SIMPLE, anular el grupo deja de comprobar la FK de la materia; sin
    # este trigger, el orden de las acciones en cascada podría dejarla colgando.
    op.execute("""
        CREATE FUNCTION workspace_selection_clear_subject() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
            IF NEW.active_group_id IS NULL THEN
                NEW.active_subject_id := NULL;
            END IF;
            RETURN NEW;
        END $$
    """)
    op.execute("""
        CREATE TRIGGER workspace_selection_clear_subject
        BEFORE INSERT OR UPDATE ON workspace_selection
        FOR EACH ROW EXECUTE FUNCTION workspace_selection_clear_subject()
    """)

    op.create_table(
        "school_space_migration_map",
        sa.Column("id", sa.Integer(), sa.Identity(), primary_key=True),
        _scope_col(),
        sa.Column("old_school_id", sa.String(length=80), nullable=False),
        sa.Column("old_subject_id", sa.String(length=80), nullable=True),
        _uuid_col("group_id"),
        _uuid_col("subject_id", nullable=True),
        sa.UniqueConstraint(
            "scope_id",
            "old_school_id",
            "old_subject_id",
            name="uq_school_space_migration_map_old",
            postgresql_nulls_not_distinct=True,
        ),
        sa.ForeignKeyConstraint(
            ["group_id", "scope_id"],
            ["class_group.id", "class_group.scope_id"],
            name="fk_school_space_migration_map_group",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["subject_id", "group_id", "scope_id"],
            ["group_subject.id", "group_subject.group_id", "group_subject.scope_id"],
            name="fk_school_space_migration_map_subject",
            ondelete="CASCADE",
        ),
        sa.CheckConstraint(
            "(old_subject_id IS NULL) = (subject_id IS NULL)",
            name="ck_school_space_migration_map_subject",
        ),
    )

    for table in ("agent_chat_channel", "curricular_profile"):
        op.add_column(table, sa.Column("group_id", sa.Uuid(), nullable=True))
        op.add_column(table, sa.Column("group_subject_id", sa.Uuid(), nullable=True))
        op.create_foreign_key(
            f"fk_{table}_group",
            table,
            "class_group",
            ["group_id", "scope_id"],
            ["id", "scope_id"],
            ondelete="CASCADE",
        )
        op.create_foreign_key(
            f"fk_{table}_group_subject",
            table,
            "group_subject",
            ["group_subject_id", "group_id", "scope_id"],
            ["id", "group_id", "scope_id"],
            ondelete="CASCADE",
        )
        op.create_check_constraint(
            f"ck_{table}_subject_needs_group",
            table,
            "group_subject_id IS NULL OR group_id IS NOT NULL",
        )
        op.create_index(f"ix_{table}_scope_group", table, ["scope_id", "group_id"])


# --------------------------------------------------------------------- datos


def _clean(value: object, limit: int) -> str:
    return value.strip()[:limit] if isinstance(value, str) else ""


def _color(value: object) -> str:
    text = value.strip() if isinstance(value, str) else ""
    if HEX6.fullmatch(text):
        return text.lower()
    if HEX3.fullmatch(text):
        return "#" + "".join(ch * 2 for ch in text[1:]).lower()
    return DEFAULT_COLOR


@dataclass
class _Subject:
    old_id: str
    name: str
    active_topic: str = ""
    new_id: UUID = field(default_factory=uuid4)


@dataclass
class _School:
    old_id: str
    name: str
    grade: str
    shift: str
    color: str
    subjects: dict[str, _Subject] = field(default_factory=dict)
    school_id: UUID = field(default_factory=uuid4)
    group_id: UUID = field(default_factory=uuid4)


def _payload_schools(payload: object) -> dict[str, _School]:
    schools: dict[str, _School] = {}
    raw = payload.get("schools") if isinstance(payload, dict) else None
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, dict):
            continue
        old_id = _clean(item.get("id"), 80)
        if not old_id or old_id in schools:
            continue
        school = _School(
            old_id=old_id,
            name=_clean(item.get("shortName"), 120) or old_id,
            grade=_clean(item.get("grade"), 40) or DEFAULT_GRADE,
            shift=_clean(item.get("shift"), 40) or DEFAULT_SHIFT,
            color=_color(item.get("color")),
        )
        subjects = item.get("subjects")
        for sub in subjects if isinstance(subjects, list) else []:
            if not isinstance(sub, dict):
                continue
            sub_id = _clean(sub.get("id"), 80)
            if not sub_id or sub_id in school.subjects:
                continue
            school.subjects[sub_id] = _Subject(
                old_id=sub_id,
                name=_clean(sub.get("name"), 60) or sub_id[:60],
                active_topic=_clean(sub.get("activeTopic"), 120),
            )
        schools[old_id] = school
    return schools


def _migrate_data(bind: sa.Connection) -> None:
    payloads = {
        row.scope_id: row.payload
        for row in bind.execute(
            sa.text("SELECT scope_id, payload FROM teacher_school_spaces")
        )
    }
    # Más reciente primero: el nombre que se usa para materializar es el último visto.
    channels = bind.execute(
        sa.text("""
        SELECT scope_id, agent_kind, school_id, school_name, grade, shift,
            subject_id, subject_name
        FROM agent_chat_channel ORDER BY updated_at DESC, id
    """)
    ).all()
    profiles = bind.execute(
        sa.text("""
        SELECT scope_id, school_id, subject_id, grade
        FROM curricular_profile ORDER BY updated_at DESC, id
    """)
    ).all()

    by_scope: dict[UUID, dict[str, _School]] = {
        scope: _payload_schools(payload) for scope, payload in payloads.items()
    }

    def school_for(scope: UUID, old_id: str, name: str, grade: str, shift: str):
        schools = by_scope.setdefault(scope, {})
        if old_id not in schools:
            schools[old_id] = _School(
                old_id=old_id,
                name=_clean(name, 120) or old_id,
                grade=_clean(grade, 40) or DEFAULT_GRADE,
                shift=_clean(shift, 40) or DEFAULT_SHIFT,
                color=DEFAULT_COLOR,
            )
        return schools[old_id]

    def subject_for(school: _School, old_id: str | None, name: str | None) -> None:
        if old_id and old_id != SCHOOL_LEVEL and old_id not in school.subjects:
            school.subjects[old_id] = _Subject(
                old_id=old_id, name=_clean(name, 60) or old_id[:60]
            )

    for ch in channels:
        school = school_for(
            ch.scope_id, ch.school_id, ch.school_name, ch.grade, ch.shift
        )
        if ch.agent_kind == "subject":
            subject_for(school, ch.subject_id, ch.subject_name)
    for pr in profiles:
        school = school_for(pr.scope_id, pr.school_id, "", pr.grade, "")
        subject_for(school, pr.subject_id, None)

    started = datetime.now(UTC)
    ordinal = 0
    for scope, schools in by_scope.items():
        for school in schools.values():
            # Conserva el orden del payload sin añadir una columna de posición.
            ordinal += 1
            created = started + timedelta(microseconds=ordinal)
            bind.execute(
                sa.text("""
                INSERT INTO school(id, scope_id, name, shift, color, created_at)
                VALUES (:id, :scope, :name, :shift, :color, :created)
            """),
                {
                    "id": school.school_id,
                    "scope": scope,
                    "name": school.name,
                    "shift": school.shift,
                    "color": school.color,
                    "created": created,
                },
            )
            bind.execute(
                sa.text("""
                INSERT INTO class_group(id, scope_id, school_id, grade, created_at)
                VALUES (:id, :scope, :school, :grade, :created)
            """),
                {
                    "id": school.group_id,
                    "scope": scope,
                    "school": school.school_id,
                    "grade": school.grade,
                    "created": created,
                },
            )
            bind.execute(
                sa.text("""
                INSERT INTO school_space_migration_map(scope_id, old_school_id,
                    old_subject_id, group_id, subject_id)
                VALUES (:scope, :old, NULL, :group, NULL)
            """),
                {"scope": scope, "old": school.old_id, "group": school.group_id},
            )
            for position, subject in enumerate(school.subjects.values()):
                bind.execute(
                    sa.text("""
                    INSERT INTO group_subject(id, scope_id, group_id, name,
                        active_topic, position)
                    VALUES (:id, :scope, :group, :name, :topic, :position)
                """),
                    {
                        "id": subject.new_id,
                        "scope": scope,
                        "group": school.group_id,
                        "name": subject.name,
                        "topic": subject.active_topic,
                        "position": position,
                    },
                )
                bind.execute(
                    sa.text("""
                    INSERT INTO school_space_migration_map(scope_id, old_school_id,
                        old_subject_id, group_id, subject_id)
                    VALUES (:scope, :old, :old_subject, :group, :subject)
                """),
                    {
                        "scope": scope,
                        "old": school.old_id,
                        "old_subject": subject.old_id,
                        "group": school.group_id,
                        "subject": subject.new_id,
                    },
                )

    for scope, payload in payloads.items():
        if not isinstance(payload, dict):
            continue
        mode = payload.get("activeAgentMode")
        bind.execute(
            sa.text("""
            INSERT INTO workspace_selection(scope_id, active_group_id,
                active_subject_id, agent_mode)
            SELECT :scope, g.group_id, s.subject_id, :mode
            FROM (SELECT 1) one
            LEFT JOIN school_space_migration_map g
              ON g.scope_id = :scope AND g.old_school_id = :school
             AND g.old_subject_id IS NULL
            LEFT JOIN school_space_migration_map s
              ON s.scope_id = :scope AND s.old_school_id = :school
             AND s.old_subject_id = :subject
        """),
            {
                "scope": scope,
                "school": _clean(payload.get("activeSchoolId"), 80),
                "subject": _clean(payload.get("activeSubjectId"), 80),
                "mode": mode if mode in ("orchestrator", "subject") else "subject",
            },
        )

    bind.execute(
        sa.text("""
        UPDATE agent_chat_channel c
        SET group_id = m.group_id, group_subject_id = m.subject_id
        FROM school_space_migration_map m
        WHERE m.scope_id = c.scope_id AND m.old_school_id = c.school_id
          AND m.old_subject_id IS NOT DISTINCT FROM
              CASE WHEN c.agent_kind = 'subject' THEN c.subject_id END
    """)
    )
    bind.execute(
        sa.text("""
        UPDATE curricular_profile p
        SET group_id = m.group_id, group_subject_id = m.subject_id
        FROM school_space_migration_map m
        WHERE m.scope_id = p.scope_id AND m.old_school_id = p.school_id
          AND m.old_subject_id IS NOT DISTINCT FROM
              NULLIF(p.subject_id, :school_level)
    """),
        {"school_level": SCHOOL_LEVEL},
    )

    # Los turnos del orquestador guardan la materia delegada con su ID de texto;
    # pasa al UUID de la materia del mismo grupo para que la interfaz la reconozca.
    # Un ID sin correspondencia se conserva tal cual (sin pérdida).
    bind.execute(
        sa.text("""
        UPDATE agent_chat_turn t
        SET delegated_subject_id = m.subject_id::text
        FROM agent_chat_channel c, school_space_migration_map m
        WHERE t.channel_id = c.id AND m.scope_id = c.scope_id
          AND m.old_school_id = c.school_id
          AND m.old_subject_id = t.delegated_subject_id
    """)
    )

    _verify_and_rekey(bind)


def _verify_and_rekey(bind: sa.Connection) -> None:
    # Una fila sin grupo, o un canal de materia sin materia, perdería su vínculo.
    orphans = bind.execute(
        sa.text("""
        SELECT (SELECT count(*) FROM agent_chat_channel
                WHERE group_id IS NULL
                   OR (agent_kind = 'subject' AND group_subject_id IS NULL))
             + (SELECT count(*) FROM curricular_profile
                WHERE group_id IS NULL
                   OR (subject_id <> :school_level AND group_subject_id IS NULL))
    """),
        {"school_level": SCHOOL_LEVEL},
    ).scalar_one()
    if orphans:
        raise MigrationAborted(f"0020: {orphans} fila(s) sin grupo o materia")

    new_key = """CASE WHEN agent_kind = 'subject'
        THEN 'subject:' || group_id || ':' || group_subject_id
        ELSE 'orchestrator:' || group_id END"""
    clashes = bind.execute(
        sa.text(f"""
        SELECT count(*) FROM (
            SELECT scope_id, {new_key} AS key FROM agent_chat_channel
            GROUP BY 1, 2 HAVING count(*) > 1
        ) dup
    """)
    ).scalar_one()
    if clashes:
        raise MigrationAborted(f"0020: {clashes} clave(s) de canal nuevas chocan")

    # El downgrade reconstruye la clave anterior con el mapa; sólo es exacto si
    # cada clave guardada tiene la forma canónica de sus propios IDs de texto.
    noncanonical = bind.execute(
        sa.text(f"""
        SELECT count(*) FROM agent_chat_channel
        WHERE channel_key IS DISTINCT FROM {_legacy_key("school_id", "subject_id")}
    """)
    ).scalar_one()
    if noncanonical:
        raise MigrationAborted(
            f"0020: {noncanonical} canal(es) con clave que no corresponde a sus IDs"
        )

    bind.execute(sa.text(f"UPDATE agent_chat_channel SET channel_key = {new_key}"))


def _legacy_key(school: str, subject: str) -> str:
    return f"""CASE WHEN agent_kind = 'subject'
        THEN 'subject:' || {school} || ':' || {subject}
        ELSE 'orchestrator:' || {school} END"""


def upgrade() -> None:
    _create_schema()
    _migrate_data(op.get_bind())


def downgrade() -> None:
    bind = op.get_bind()
    # Un canal enlazado a un grupo que no está en el mapa (creado después de 0020)
    # no tiene ID anterior: abortar antes que dejarlo con una clave inválida.
    unmapped = bind.execute(
        sa.text("""
        SELECT count(*) FROM agent_chat_channel c
        WHERE c.group_id IS NOT NULL AND NOT EXISTS (
            SELECT 1 FROM school_space_migration_map m
            WHERE m.scope_id = c.scope_id AND m.group_id = c.group_id
              AND m.subject_id IS NOT DISTINCT FROM c.group_subject_id)
    """)
    ).scalar_one()
    if unmapped:
        raise MigrationAborted(f"0020 downgrade: {unmapped} canal(es) sin mapa")
    bind.execute(
        sa.text(f"""
        UPDATE agent_chat_channel c
        SET channel_key = {_legacy_key("m.old_school_id", "m.old_subject_id")}
        FROM school_space_migration_map m
        WHERE m.scope_id = c.scope_id AND m.group_id = c.group_id
          AND m.subject_id IS NOT DISTINCT FROM c.group_subject_id
    """)
    )
    bind.execute(
        sa.text("""
        UPDATE agent_chat_turn t
        SET delegated_subject_id = m.old_subject_id
        FROM agent_chat_channel c, school_space_migration_map m
        WHERE t.channel_id = c.id AND m.scope_id = c.scope_id
          AND m.group_id = c.group_id
          AND m.subject_id::text = t.delegated_subject_id
    """)
    )
    for table in ("curricular_profile", "agent_chat_channel"):
        op.drop_index(f"ix_{table}_scope_group", table_name=table)
        op.drop_constraint(f"ck_{table}_subject_needs_group", table, type_="check")
        op.drop_constraint(f"fk_{table}_group_subject", table, type_="foreignkey")
        op.drop_constraint(f"fk_{table}_group", table, type_="foreignkey")
        op.drop_column(table, "group_subject_id")
        op.drop_column(table, "group_id")
    op.drop_table("school_space_migration_map")
    op.execute("DROP TRIGGER workspace_selection_clear_subject ON workspace_selection")
    op.execute("DROP FUNCTION workspace_selection_clear_subject()")
    op.drop_table("workspace_selection")
    op.drop_index("ix_group_subject_scope_group", table_name="group_subject")
    op.drop_table("group_subject")
    op.drop_index("ix_class_group_scope_school", table_name="class_group")
    op.drop_table("class_group")
    op.drop_index("ix_school_scope", table_name="school")
    op.drop_table("school")
