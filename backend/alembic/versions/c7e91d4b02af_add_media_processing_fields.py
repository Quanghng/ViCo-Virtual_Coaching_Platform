"""add media processing fields

Revision ID: c7e91d4b02af
Revises: f4c3aa16b3d5
Create Date: 2026-08-25 10:12:04.118273

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql


# revision identifiers, used by Alembic.
revision: str = 'c7e91d4b02af'
down_revision: Union[str, Sequence[str], None] = 'f4c3aa16b3d5'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

FAILURE_REASONS = (
    'DURATION_EXCEEDED',
    'SOURCE_NOT_FOUND',
    'INVALID_KEY',
    'PROBE_FAILED',
    'UNSUPPORTED_CODEC',
    'TRANSCODE_FAILED',
    'ARTIFACT_UPLOAD_FAILED',
    'RETRIES_EXHAUSTED',
)


def upgrade() -> None:
    """Upgrade schema."""
    # Created explicitly so add_column does not emit a second CREATE TYPE.
    sa.Enum(*FAILURE_REASONS, name='media_failure_reason').create(
        op.get_bind(), checkfirst=True
    )
    op.add_column(
        'media_assets',
        sa.Column('duration_seconds', sa.Float(), nullable=True),
    )
    op.add_column(
        'media_assets',
        sa.Column(
            'failure_reason',
            postgresql.ENUM(
                *FAILURE_REASONS,
                name='media_failure_reason',
                create_type=False,
            ),
            nullable=True,
        ),
    )
    op.add_column(
        'media_assets',
        sa.Column('failure_detail', sa.String(length=512), nullable=True),
    )
    op.add_column(
        'media_assets',
        sa.Column('processed_at', sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_column('media_assets', 'processed_at')
    op.drop_column('media_assets', 'failure_detail')
    op.drop_column('media_assets', 'failure_reason')
    op.drop_column('media_assets', 'duration_seconds')
    sa.Enum(name='media_failure_reason').drop(op.get_bind(), checkfirst=True)
