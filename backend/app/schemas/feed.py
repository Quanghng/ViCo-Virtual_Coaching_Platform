import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict

from app.models.submission import Sport, SubmissionStatus


class FeedItem(BaseModel):
    submission_id: uuid.UUID
    media_asset_id: uuid.UUID
    member_id: uuid.UUID
    member_name: str | None
    member_avatar_url: str | None
    # No coach: waiting to be claimed.
    coach_id: uuid.UUID | None
    coach_name: str | None
    title: str
    sport: Sport | None
    # False only for the viewer's own clips, in their own `person_id` list.
    is_public: bool
    # Whether everyone can read the review, at `GET /reviews/{submission_id}`.
    is_review_public: bool
    status: SubmissionStatus
    created_at: datetime
    duration_seconds: float | None
    thumbnail_url: str | None
    helpful_count: int
    # Whether the viewer voted.
    is_helpful: bool
    comment_count: int


class ProgressSet(BaseModel):
    model_config = ConfigDict(extra="forbid")

    before_id: uuid.UUID
    after_id: uuid.UUID
