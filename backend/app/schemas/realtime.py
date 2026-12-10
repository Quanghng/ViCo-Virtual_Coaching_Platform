"""Application-level realtime contract delivered to browsers over SSE."""

import enum
import uuid
from datetime import datetime, timezone

from pydantic import BaseModel, Field

from app.models.media_asset import MediaAsset, MediaAssetStatus, MediaFailureReason
from app.models.message import Message


class ClientEventType(str, enum.Enum):
    MEDIA_UPDATED = "media_updated"
    MESSAGE_CREATED = "message_created"


class RealtimeTicket(BaseModel):
    ticket: str
    expires_in: int


class MediaUpdatedData(BaseModel):
    asset_id: uuid.UUID
    status: MediaAssetStatus
    playback_key: str | None = None
    thumbnail_key: str | None = None
    duration_seconds: float | None = None
    failure_reason: MediaFailureReason | None = None


class MessageCreatedData(BaseModel):
    """Ids only: the client refetches, so message content never rides the stream."""

    conversation_id: uuid.UUID
    message_id: uuid.UUID


class ClientEvent(BaseModel):
    type: ClientEventType
    version: int = 1
    occurred_at: datetime = Field(
        default_factory=lambda: datetime.now(timezone.utc)
    )
    data: MediaUpdatedData | MessageCreatedData


def media_updated_event(asset: MediaAsset) -> ClientEvent:
    """Project a MediaAsset onto the client contract; storage internals stay out."""
    return ClientEvent(
        type=ClientEventType.MEDIA_UPDATED,
        data=MediaUpdatedData(
            asset_id=asset.id,
            status=asset.status,
            playback_key=asset.playback_key,
            thumbnail_key=asset.thumbnail_key,
            duration_seconds=asset.duration_seconds,
            failure_reason=asset.failure_reason,
        ),
    )


def message_created_event(message: Message) -> ClientEvent:
    return ClientEvent(
        type=ClientEventType.MESSAGE_CREATED,
        data=MessageCreatedData(
            conversation_id=message.conversation_id, message_id=message.id
        ),
    )
