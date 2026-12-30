import uuid
from datetime import datetime

from pydantic import BaseModel

from app.models.submission import SubmissionStatus


class FeedItem(BaseModel):
    submission_id: uuid.UUID
    media_asset_id: uuid.UUID
    member_id: uuid.UUID
    member_name: str | None
    # No coach: waiting to be claimed.
    coach_id: uuid.UUID | None
    coach_name: str | None
    title: str
    status: SubmissionStatus
    created_at: datetime
    duration_seconds: float | None
    thumbnail_url: str | None
