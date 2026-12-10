"""Add PROCESSING_TIMEOUT to media_failure_reason (stuck-job sweeper)."""

from alembic import op

revision = "b3d7e9f1a2c4"
down_revision = "a9f3c2d1e7b4"
branch_labels = None
depends_on = None

_OLD_REASONS = (
    "DURATION_EXCEEDED",
    "SOURCE_NOT_FOUND",
    "INVALID_KEY",
    "PROBE_FAILED",
    "UNSUPPORTED_CODEC",
    "TRANSCODE_FAILED",
    "ARTIFACT_UPLOAD_FAILED",
    "RETRIES_EXHAUSTED",
)


def upgrade() -> None:
    # Allowed in a transaction on PostgreSQL 12+; the value is not used here.
    op.execute("ALTER TYPE media_failure_reason ADD VALUE IF NOT EXISTS 'PROCESSING_TIMEOUT'")


def downgrade() -> None:
    # PostgreSQL cannot drop an enum value: map the rows, then rebuild the type.
    op.execute(
        "UPDATE media_assets SET failure_reason = 'TRANSCODE_FAILED' "
        "WHERE failure_reason::text = 'PROCESSING_TIMEOUT'"
    )
    op.execute("ALTER TYPE media_failure_reason RENAME TO media_failure_reason_old")
    values = ", ".join(f"'{value}'" for value in _OLD_REASONS)
    op.execute(f"CREATE TYPE media_failure_reason AS ENUM ({values})")
    op.execute(
        "ALTER TABLE media_assets ALTER COLUMN failure_reason TYPE media_failure_reason "
        "USING failure_reason::text::media_failure_reason"
    )
    op.execute("DROP TYPE media_failure_reason_old")
