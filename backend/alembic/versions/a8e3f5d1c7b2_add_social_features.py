"""Add comments, helpful votes, follows, sport tags and avatars."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "a8e3f5d1c7b2"
down_revision = "f7d2a8c4b1e6"
branch_labels = None
depends_on = None

_NEW_TYPES = ("CLIP_COMMENTED", "COMMENT_REPLIED", "NEW_FOLLOWER")
_OLD_TYPES = (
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
)


def _key(name: str, target: str) -> sa.Column:
    return sa.Column(
        name, sa.UUID(), sa.ForeignKey(f"{target}.id", ondelete="CASCADE"), primary_key=True
    )


def upgrade() -> None:
    op.create_table(
        "comments",
        sa.Column("id", sa.UUID(), primary_key=True),
        sa.Column(
            "submission_id",
            sa.UUID(),
            sa.ForeignKey("submissions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "author_id", sa.UUID(), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column(
            "parent_id", sa.UUID(), sa.ForeignKey("comments.id", ondelete="CASCADE"), nullable=True
        ),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_comments_submission_created", "comments", ["submission_id", "created_at"])
    op.create_index("ix_comments_parent_id", "comments", ["parent_id"])
    op.create_table("clip_votes", _key("submission_id", "submissions"), _key("user_id", "users"))
    op.create_table("comment_votes", _key("comment_id", "comments"), _key("user_id", "users"))
    op.create_table(
        "follows",
        _key("follower_id", "users"),
        _key("followed_id", "users"),
        sa.CheckConstraint("follower_id <> followed_id", name="ck_follow_not_self"),
    )
    sport = postgresql.ENUM("BADMINTON", "GYM", name="sport")
    sport.create(op.get_bind())
    # NULL on existing clips: nobody said what sport they show.
    op.add_column(
        "submissions",
        sa.Column("sport", postgresql.ENUM(name="sport", create_type=False), nullable=True),
    )
    op.add_column("users", sa.Column("avatar_key", sa.String(1024), nullable=True))
    # Allowed in a transaction on PostgreSQL 12+; the values are not used here.
    for value in _NEW_TYPES:
        op.execute(f"ALTER TYPE notification_type ADD VALUE IF NOT EXISTS '{value}'")


def downgrade() -> None:
    # PostgreSQL cannot drop an enum value: remove the rows, then rebuild the type.
    new = ", ".join(f"'{value}'" for value in _NEW_TYPES)
    op.execute(f"DELETE FROM notifications WHERE type::text IN ({new})")
    op.execute("ALTER TYPE notification_type RENAME TO notification_type_old")
    old = ", ".join(f"'{value}'" for value in _OLD_TYPES)
    op.execute(f"CREATE TYPE notification_type AS ENUM ({old})")
    op.execute(
        "ALTER TABLE notifications ALTER COLUMN type TYPE notification_type "
        "USING type::text::notification_type"
    )
    op.execute("DROP TYPE notification_type_old")
    op.drop_column("users", "avatar_key")
    op.drop_column("submissions", "sport")
    postgresql.ENUM(name="sport").drop(op.get_bind())
    for table in ("follows", "comment_votes", "clip_votes", "comments"):
        op.drop_table(table)
