"""Add trainer approval; trainers who already exist are approved."""

import sqlalchemy as sa

from alembic import op

revision = "c5a8d2f4b6e1"
down_revision = "b3d7e9f1a2c4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "trainer_profiles",
        sa.Column("is_approved", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.execute("UPDATE trainer_profiles SET is_approved = true")
    # Registration never created profile rows, so most existing trainers have none.
    op.execute(
        "INSERT INTO trainer_profiles (id, user_id, is_approved) "
        "SELECT gen_random_uuid(), id, true FROM users WHERE role = 'TRAINER' "
        "ON CONFLICT (user_id) DO NOTHING"
    )


def downgrade() -> None:
    op.drop_column("trainer_profiles", "is_approved")
