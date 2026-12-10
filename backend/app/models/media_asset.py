import enum
import uuid
from datetime import datetime
from typing import TYPE_CHECKING

from sqlalchemy import BigInteger, DateTime, Float, ForeignKey, String
from sqlalchemy import Enum as SAEnum
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.submission import Submission
    from app.models.user import User


class MediaAssetStatus(str, enum.Enum):
    PENDING = "PENDING"  # row created, awaiting direct-to-storage PUT
    UPLOADED = "UPLOADED"  # webhook confirmed ObjectCreated
    TRANSCODING = "TRANSCODING"
    READY = "READY"
    FAILED = "FAILED"


class MediaFailureReason(str, enum.Enum):
    DURATION_EXCEEDED = "DURATION_EXCEEDED"
    SOURCE_NOT_FOUND = "SOURCE_NOT_FOUND"
    INVALID_KEY = "INVALID_KEY"
    PROBE_FAILED = "PROBE_FAILED"
    UNSUPPORTED_CODEC = "UNSUPPORTED_CODEC"
    TRANSCODE_FAILED = "TRANSCODE_FAILED"
    ARTIFACT_UPLOAD_FAILED = "ARTIFACT_UPLOAD_FAILED"
    RETRIES_EXHAUSTED = "RETRIES_EXHAUSTED"
    PROCESSING_TIMEOUT = "PROCESSING_TIMEOUT"  # backend stuck-job sweeper only


class MediaAsset(Base, TimestampMixin):
    __tablename__ = "media_assets"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    owner_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    storage_key: Mapped[str] = mapped_column(
        String(1024),
        unique=True,
        nullable=False,
        index=True,
    )
    original_filename: Mapped[str | None] = mapped_column(String(512), nullable=True)
    submission_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("submissions.id"), nullable=True, unique=True
    )
    mime_type: Mapped[str] = mapped_column(String(255), nullable=False)
    size_bytes: Mapped[int | None] = mapped_column(BigInteger, nullable=True)
    status: Mapped[MediaAssetStatus] = mapped_column(
        SAEnum(MediaAssetStatus, name="media_asset_status", native_enum=True),
        default=MediaAssetStatus.PENDING,
        nullable=False,
        index=True,
    )
    playback_key: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    thumbnail_key: Mapped[str | None] = mapped_column(String(1024), nullable=True)
    duration_seconds: Mapped[float | None] = mapped_column(Float, nullable=True)
    failure_reason: Mapped[MediaFailureReason | None] = mapped_column(
        SAEnum(MediaFailureReason, name="media_failure_reason", native_enum=True),
        nullable=True,
    )
    failure_detail: Mapped[str | None] = mapped_column(String(512), nullable=True)
    processed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True),
        nullable=True,
    )

    owner: Mapped["User"] = relationship()
    submission: Mapped["Submission | None"] = relationship(back_populates="media_asset")
