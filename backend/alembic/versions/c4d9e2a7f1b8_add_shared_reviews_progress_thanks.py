"""Add shared reviews, before and after pins and thanks."""

import sqlalchemy as sa

from alembic import op

revision = "c4d9e2a7f1b8"
down_revision = "a8e3f5d1c7b2"
branch_labels = None
depends_on = None


def _key(name: str, target: str, *, primary_key: bool = False) -> sa.Column:
    return sa.Column(
        name,
        sa.UUID(),
        sa.ForeignKey(f"{target}.id", ondelete="CASCADE"),
        primary_key=primary_key,
        nullable=False,
    )


def upgrade() -> None:
    op.add_column(
        "submissions",
        sa.Column("is_review_public", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.create_check_constraint(
        "ck_submission_public_review_needs_public_clip",
        "submissions",
        "NOT is_review_public OR is_public IS TRUE",
    )
    op.create_table(
        "progress_pins",
        _key("member_id", "users", primary_key=True),
        _key("before_id", "submissions"),
        _key("after_id", "submissions"),
        sa.CheckConstraint("before_id <> after_id", name="ck_progress_pin_two_clips"),
    )
    op.create_table(
        "thanks",
        _key("coach_id", "users", primary_key=True),
        _key("author_id", "users", primary_key=True),
        sa.Column("content", sa.String(280), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("thanks")
    op.drop_table("progress_pins")
    op.drop_constraint("ck_submission_public_review_needs_public_clip", "submissions")
    op.drop_column("submissions", "is_review_public")
