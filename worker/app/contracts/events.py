"""Event contracts mirroring `backend/app/schemas/events.py`.

Duplicated on purpose: the worker must deploy independently of the API.
Any change here is a breaking broker contract change and must be mirrored.
"""

import enum
import uuid
from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class MediaEventType(str, enum.Enum):
    UPLOADED = "media.uploaded"
    PROCESSING = "media.processing"
    TRANSCODED = "media.transcoded"
    FAILED = "media.failed"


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


def _utcnow() -> datetime:
    return datetime.now(timezone.utc)


class MediaUploadedPayload(BaseModel):
    asset_id: uuid.UUID
    owner_id: uuid.UUID
    storage_key: str = Field(max_length=1024)
    mime_type: str = Field(max_length=255)
    size_bytes: int | None = Field(default=None, ge=0)


class MediaProcessingPayload(BaseModel):
    asset_id: uuid.UUID
    owner_id: uuid.UUID
    attempt: int = Field(default=1, ge=1)


class MediaTranscodedPayload(BaseModel):
    asset_id: uuid.UUID
    owner_id: uuid.UUID
    playback_key: str = Field(max_length=1024)
    thumbnail_key: str = Field(max_length=1024)
    duration_seconds: float = Field(ge=0)
    width: int | None = Field(default=None, ge=0)
    height: int | None = Field(default=None, ge=0)


class MediaFailedPayload(BaseModel):
    asset_id: uuid.UUID
    owner_id: uuid.UUID
    reason: MediaFailureReason
    detail: str | None = Field(default=None, max_length=512)


class EventEnvelope(BaseModel):
    model_config = ConfigDict(frozen=True)

    event_id: uuid.UUID = Field(default_factory=uuid.uuid4)
    version: int = 1
    occurred_at: datetime = Field(default_factory=_utcnow)


class MediaUploadedEvent(EventEnvelope):
    event_type: Literal[MediaEventType.UPLOADED] = MediaEventType.UPLOADED
    data: MediaUploadedPayload


class MediaProcessingEvent(EventEnvelope):
    event_type: Literal[MediaEventType.PROCESSING] = MediaEventType.PROCESSING
    data: MediaProcessingPayload


class MediaTranscodedEvent(EventEnvelope):
    event_type: Literal[MediaEventType.TRANSCODED] = MediaEventType.TRANSCODED
    data: MediaTranscodedPayload


class MediaFailedEvent(EventEnvelope):
    event_type: Literal[MediaEventType.FAILED] = MediaEventType.FAILED
    data: MediaFailedPayload


MediaEvent = (
    MediaUploadedEvent | MediaProcessingEvent | MediaTranscodedEvent | MediaFailedEvent
)
