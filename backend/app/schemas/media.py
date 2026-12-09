import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from app.models.media_asset import MediaAssetStatus


class UploadRequest(BaseModel):
    filename: str = Field(min_length=1, max_length=512)
    mime_type: str = Field(min_length=1, max_length=255)
    size_bytes: int = Field(ge=1)
    submission_id: uuid.UUID | None = None


class UploadTicket(BaseModel):
    """Returned to the client so it can PUT directly to object storage."""

    asset_id: uuid.UUID
    upload_url: str
    storage_key: str
    method: str = "PUT"
    required_headers: dict[str, str]
    expires_in: int


class MediaAssetRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    status: MediaAssetStatus
    mime_type: str
    original_filename: str | None = None
    size_bytes: int | None = None
    created_at: datetime


class PlaybackTicket(BaseModel):
    asset_id: uuid.UUID
    playlist_url: str
    thumbnail_url: str | None
    segment_url_template: str
    expires_in: int
