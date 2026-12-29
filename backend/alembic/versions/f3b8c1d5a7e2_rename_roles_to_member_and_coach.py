"""Rename the CLIENT and TRAINER roles to MEMBER and COACH, in place."""

import sqlalchemy as sa

from alembic import op

revision = "f3b8c1d5a7e2"
down_revision = "d2f6a1c9e3b7"
branch_labels = None
depends_on = None

_ROLES = (("CLIENT", "MEMBER"), ("TRAINER", "COACH"))
_TABLES = (("client_profiles", "member_profiles"), ("trainer_profiles", "coach_profiles"))
_COLUMNS = (
    ("conversations", "client_id", "member_id"),
    ("conversations", "trainer_id", "coach_id"),
    ("submissions", "client_id", "member_id"),
    ("submissions", "trainer_id", "coach_id"),
    ("reviews", "trainer_id", "coach_id"),
)
# Tables by their new name. Renaming a primary key also renames its index.
_CONSTRAINTS = (
    ("member_profiles", "client_profiles_pkey", "member_profiles_pkey"),
    ("member_profiles", "client_profiles_user_id_fkey", "member_profiles_user_id_fkey"),
    ("coach_profiles", "trainer_profiles_pkey", "coach_profiles_pkey"),
    ("coach_profiles", "trainer_profiles_user_id_fkey", "coach_profiles_user_id_fkey"),
    ("conversations", "conversations_client_id_fkey", "conversations_member_id_fkey"),
    ("conversations", "conversations_trainer_id_fkey", "conversations_coach_id_fkey"),
    ("submissions", "submissions_client_id_fkey", "submissions_member_id_fkey"),
    ("submissions", "submissions_trainer_id_fkey", "submissions_coach_id_fkey"),
    ("reviews", "reviews_trainer_id_fkey", "reviews_coach_id_fkey"),
)
_INDEXES = (
    ("ix_client_profiles_user_id", "ix_member_profiles_user_id"),
    ("ix_trainer_profiles_user_id", "ix_coach_profiles_user_id"),
    ("ix_submissions_client_created", "ix_submissions_member_created"),
    ("ix_submissions_trainer_status", "ix_submissions_coach_status"),
    ("ix_reviews_trainer_id", "ix_reviews_coach_id"),
)
_OLD_MESSAGE = "The trainer updated the review."
_NEW_MESSAGE = "The review was updated."


def _rename_message(old: str, new: str) -> None:
    # SYSTEM only: what people typed themselves is never rewritten.
    op.execute(
        sa.text(
            "UPDATE messages SET content = :new WHERE type = 'SYSTEM' AND content = :old"
        ).bindparams(old=old, new=new)
    )


def upgrade() -> None:
    for old, new in _ROLES:
        op.execute(f"ALTER TYPE user_role RENAME VALUE '{old}' TO '{new}'")
    for old, new in _TABLES:
        op.rename_table(old, new)
    for table, old, new in _COLUMNS:
        op.alter_column(table, old, new_column_name=new)
    for table, old, new in _CONSTRAINTS:
        op.execute(f"ALTER TABLE {table} RENAME CONSTRAINT {old} TO {new}")
    for old, new in _INDEXES:
        op.execute(f"ALTER INDEX {old} RENAME TO {new}")
    _rename_message(_OLD_MESSAGE, _NEW_MESSAGE)


def downgrade() -> None:
    _rename_message(_NEW_MESSAGE, _OLD_MESSAGE)
    for old, new in _INDEXES:
        op.execute(f"ALTER INDEX {new} RENAME TO {old}")
    for table, old, new in _CONSTRAINTS:
        op.execute(f"ALTER TABLE {table} RENAME CONSTRAINT {new} TO {old}")
    for table, old, new in _COLUMNS:
        op.alter_column(table, new, new_column_name=old)
    for old, new in _TABLES:
        op.rename_table(new, old)
    for old, new in _ROLES:
        op.execute(f"ALTER TYPE user_role RENAME VALUE '{new}' TO '{old}'")
