"""Make emails unique regardless of case."""

import sqlalchemy as sa

from alembic import op

revision = "d2f6a1c9e3b7"
down_revision = "c5a8d2f4b6e1"
branch_labels = None
depends_on = None

_DUPLICATES = "SELECT lower(email) FROM users GROUP BY lower(email) HAVING count(*) > 1"


def upgrade() -> None:
    duplicates = op.get_bind().scalar(sa.text(f"SELECT count(*) FROM ({_DUPLICATES}) AS d"))
    if duplicates:
        # The addresses themselves stay out of the deploy log.
        raise RuntimeError(
            f"{duplicates} email(s) belong to several accounts that differ only by case. "
            "Nothing was changed. Rename or delete the extra accounts, then run the "
            f"migration again. List them with: SELECT id, email, created_at FROM users "
            f"WHERE lower(email) IN ({_DUPLICATES}) ORDER BY lower(email), created_at;"
        )
    op.create_index("ix_users_email_lower", "users", [sa.text("lower(email)")], unique=True)
    op.drop_index("ix_users_email", table_name="users")


def downgrade() -> None:
    op.create_index("ix_users_email", "users", ["email"], unique=True)
    op.drop_index("ix_users_email_lower", table_name="users")
