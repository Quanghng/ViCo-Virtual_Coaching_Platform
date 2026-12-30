"""Add in-app notifications."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "e5b9c2d7f1a3"
down_revision = "d3f8b6a1c9e4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "notifications",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column(
            "user_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column(
            "actor_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True
        ),
        sa.Column(
            "submission_id",
            sa.UUID(),
            sa.ForeignKey("submissions.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column(
            "type",
            sa.Enum(
                "MESSAGE",
                "CLIP_READY",
                "CLIP_FAILED",
                "CLIP_RECEIVED",
                "CLIP_CLAIMED",
                "CLIP_RELEASED",
                "REVIEW_SUBMITTED",
                "REVIEW_UPDATED",
                "COACH_APPROVED",
                "COACH_VERIFIED",
                name="notification_type",
            ),
            nullable=False,
        ),
        sa.Column("is_read", sa.Boolean(), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_notifications_user_created", "notifications", ["user_id", "created_at"])


def downgrade() -> None:
    op.drop_table("notifications")
    postgresql.ENUM(name="notification_type").drop(op.get_bind())
