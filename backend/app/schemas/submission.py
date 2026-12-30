import uuid
from datetime import datetime
from typing import Annotated, Self

from pydantic import BaseModel, ConfigDict, StringConstraints, model_validator

from app.models.submission import Sport, SubmissionStatus
from app.schemas.media import MediaAssetRead

Title = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
]


class SubmissionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # Required, so forgetting it can never post a private clip. null posts to the feed.
    coach_id: uuid.UUID | None
    title: Title
    sport: Sport | None = None


class SubmissionUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    # None leaves it as it is.
    title: Title | None = None
    sport: Sport | None = None
    is_public: bool | None = None
    is_review_public: bool | None = None

    @model_validator(mode="after")
    def check_change(self) -> Self:
        if not self.model_dump(exclude_none=True):
            raise ValueError("Nothing to change")
        if self.is_public is False and self.is_review_public:
            raise ValueError("The review of a private clip cannot be public")
        return self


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
    sport: Sport | None
    is_public: bool | None
    is_review_public: bool
    status: SubmissionStatus
    created_at: datetime
    updated_at: datetime
    media_asset: MediaAssetRead | None
