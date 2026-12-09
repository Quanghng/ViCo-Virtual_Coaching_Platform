"""Broker-internal event contracts shared with the media worker.

These payloads never reach the browser; see `app.schemas.realtime` for the
application-level client contract.
"""

import enum
import uuid
from datetime import datetime, timezone
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, TypeAdapter

from app.models.media_asset import MediaFailureReason


class MediaEventType(str, enum.Enum):
    UPLOADED = "media.uploaded"
    PROCESSING = "media.processing"
    TRANSCODED = "media.transcoded"
    FAILED = "media.failed"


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


MediaStatusEvent = Annotated[
    MediaProcessingEvent | MediaTranscodedEvent | MediaFailedEvent,
    Field(discriminator="event_type"),
]

media_status_event_adapter: TypeAdapter[MediaStatusEvent] = TypeAdapter(
    MediaStatusEvent
)
