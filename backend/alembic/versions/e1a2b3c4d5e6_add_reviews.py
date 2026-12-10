"""add reviews and timestamped annotations

Revision ID: e1a2b3c4d5e6
Revises: d8b42e17a901
Create Date: 2026-09-21 00:00:00.000000

"""

import sqlalchemy as sa

from alembic import op

revision = "e1a2b3c4d5e6"
down_revision = "d8b42e17a901"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "reviews",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column(
            "submission_id",
            sa.UUID(),
            sa.ForeignKey("submissions.id", ondelete="CASCADE"),
            nullable=False,
            unique=True,
        ),
        sa.Column("trainer_id", sa.UUID(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("feedback", sa.Text(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_index("ix_reviews_trainer_id", "reviews", ["trainer_id"])
    op.create_table(
        "review_annotations",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column(
            "review_id",
            sa.UUID(),
            sa.ForeignKey("reviews.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("timestamp_seconds", sa.Float(), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "timestamp_seconds >= 0",
            name="ck_review_annotation_timestamp_nonnegative",
        ),
    )
    op.create_index(
        "ix_review_annotations_review_timestamp",
        "review_annotations",
        ["review_id", "timestamp_seconds"],
    )


def downgrade() -> None:
    op.drop_index("ix_review_annotations_review_timestamp", table_name="review_annotations")
    op.drop_table("review_annotations")
    op.drop_index("ix_reviews_trainer_id", table_name="reviews")
    op.drop_table("reviews")
