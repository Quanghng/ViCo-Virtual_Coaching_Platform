"""Let members keep claimed feed clips public, or make a feed clip private."""

import sqlalchemy as sa

from alembic import op

revision = "d3f8b6a1c9e4"
down_revision = "a7c4e1f9b2d6"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("submissions", sa.Column("is_public", sa.Boolean(), nullable=True))
    # Clips claimed before this were posted on the promise that a claim makes them private.
    op.execute("UPDATE submissions SET is_public = TRUE WHERE coach_id IS NULL")


def downgrade() -> None:
    # The previous version shows every clip without a coach to everyone.
    if op.get_bind().scalar(
        sa.text("SELECT EXISTS (SELECT FROM submissions WHERE coach_id IS NULL AND NOT is_public)")
    ):
        raise RuntimeError("Downgrading would publish clips that members made private")
    op.drop_column("submissions", "is_public")
