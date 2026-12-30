import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints

from app.models.submission import SubmissionStatus
from app.schemas.media import MediaAssetRead


class SubmissionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Required, so forgetting it can never post a private clip. null posts to the feed.
    coach_id: uuid.UUID | None
    title: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
    ]


class SubmissionVisibility(BaseModel):
    model_config = ConfigDict(extra="forbid")

    is_public: bool


class SubmissionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    member_id: uuid.UUID
    coach_id: uuid.UUID | None
    member_name: str | None
    coach_name: str | None
    coach_is_verified: bool
    conversation_id: uuid.UUID
    title: str
    is_public: bool | None
    status: SubmissionStatus
    created_at: datetime
    updated_at: datetime
    media_asset: MediaAssetRead | None
