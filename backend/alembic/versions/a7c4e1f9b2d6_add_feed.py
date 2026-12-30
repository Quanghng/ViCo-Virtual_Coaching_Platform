"""Allow submissions and conversations without a coach: those clips are in the feed."""

import sqlalchemy as sa

from alembic import op

revision = "a7c4e1f9b2d6"
down_revision = "b6e2d9a4c1f8"
branch_labels = None
depends_on = None


def upgrade() -> None:
    for table in ("conversations", "submissions"):
        op.alter_column(table, "coach_id", existing_type=sa.UUID(), nullable=True)


def downgrade() -> None:
    # Fails while unclaimed clips exist, rather than deleting what members posted.
    for table in ("submissions", "conversations"):
        op.alter_column(table, "coach_id", existing_type=sa.UUID(), nullable=False)
