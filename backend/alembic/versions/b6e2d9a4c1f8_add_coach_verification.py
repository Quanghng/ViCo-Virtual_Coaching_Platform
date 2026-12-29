"""Add the verified coach badge; every existing coach starts unverified."""

import sqlalchemy as sa

from alembic import op

revision = "b6e2d9a4c1f8"
down_revision = "f3b8c1d5a7e2"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "coach_profiles",
        sa.Column("is_verified", sa.Boolean(), server_default=sa.false(), nullable=False),
    )


def downgrade() -> None:
    op.drop_column("coach_profiles", "is_verified")
