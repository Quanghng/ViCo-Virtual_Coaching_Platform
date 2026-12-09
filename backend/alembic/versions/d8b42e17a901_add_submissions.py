"""Add submissions and their conversation and media relationships."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "d8b42e17a901"
down_revision = "c7e91d4b02af"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "conversations",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("client_id", sa.UUID(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("trainer_id", sa.UUID(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_table(
        "submissions",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column("client_id", sa.UUID(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("trainer_id", sa.UUID(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column(
            "conversation_id",
            sa.UUID(),
            sa.ForeignKey("conversations.id"),
            nullable=False,
            unique=True,
        ),
        sa.Column("title", sa.String(200), nullable=False),
        sa.Column(
            "status",
            sa.Enum(
                "DRAFT",
                "PENDING",
                "UPLOADED",
                "TRANSCODING",
                "READY",
                "REVIEWED",
                "FAILED",
                name="submission_status",
            ),
            nullable=False,
        ),
        sa.Column(
            "created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "client_id <> trainer_id", name="ck_submission_distinct_participants"
        ),
    )
    op.create_index(
        "ix_submissions_trainer_status", "submissions", ["trainer_id", "status"]
    )
    op.create_index(
        "ix_submissions_client_created", "submissions", ["client_id", "created_at"]
    )
    op.add_column("media_assets", sa.Column("submission_id", sa.UUID(), nullable=True))
    op.create_foreign_key(
        "fk_media_assets_submission_id",
        "media_assets",
        "submissions",
        ["submission_id"],
        ["id"],
    )
    op.create_unique_constraint(
        "uq_media_assets_submission_id", "media_assets", ["submission_id"]
    )


def downgrade() -> None:
    op.drop_constraint("uq_media_assets_submission_id", "media_assets", type_="unique")
    op.drop_constraint(
        "fk_media_assets_submission_id", "media_assets", type_="foreignkey"
    )
    op.drop_column("media_assets", "submission_id")
    op.drop_table("submissions")
    op.drop_table("conversations")
    postgresql.ENUM(name="submission_status").drop(op.get_bind())
