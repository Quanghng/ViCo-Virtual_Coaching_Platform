"""Add drawings to review annotations."""

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision = "f7d2a8c4b1e6"
down_revision = "e5b9c2d7f1a3"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "review_annotations",
        sa.Column(
            "shapes", postgresql.JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False
        ),
    )


def downgrade() -> None:
    op.drop_column("review_annotations", "shapes")
