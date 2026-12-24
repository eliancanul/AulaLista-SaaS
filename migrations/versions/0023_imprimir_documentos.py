"""Imprimir un documento guardado, no sólo una ficha de Anexos (#267).

`print_job` apunta a `teacher_document` con FK compuesta, como a `annex`: un envío
no puede referirse a un documento de otro ámbito. El número 0022 sigue reservado
para retirar `teacher_school_spaces` (#193).
"""

import sqlalchemy as sa
from alembic import op

revision = "0023_imprimir_documentos"
down_revision = "0021_mi_grupo"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_unique_constraint(
        "uq_teacher_document_id_scope", "teacher_document", ["id", "scope_id"]
    )
    op.add_column("print_job", sa.Column("document_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        "fk_print_job_document_scope",
        "print_job",
        "teacher_document",
        ["document_id", "scope_id"],
        ["id", "scope_id"],
    )
    op.drop_constraint("ck_print_job_kind", "print_job", type_="check")
    op.create_check_constraint(
        "ck_print_job_kind",
        "print_job",
        "job_kind IN ('annex', 'document', 'test_page')",
    )
    op.create_check_constraint(
        "ck_print_job_document",
        "print_job",
        "(job_kind = 'document') = (document_id IS NOT NULL)",
    )


def downgrade() -> None:
    op.execute("DELETE FROM print_job WHERE job_kind = 'document'")
    op.drop_constraint("ck_print_job_document", "print_job", type_="check")
    op.drop_constraint("ck_print_job_kind", "print_job", type_="check")
    op.create_check_constraint(
        "ck_print_job_kind", "print_job", "job_kind IN ('annex', 'test_page')"
    )
    op.drop_constraint("fk_print_job_document_scope", "print_job", type_="foreignkey")
    op.drop_column("print_job", "document_id")
    op.drop_constraint(
        "uq_teacher_document_id_scope", "teacher_document", type_="unique"
    )
