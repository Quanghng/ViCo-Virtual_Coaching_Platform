import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints

from app.models.submission import SubmissionStatus
from app.schemas.media import MediaAssetRead


class SubmissionCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    coach_id: uuid.UUID
    title: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)
    ]


class SubmissionRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    member_id: uuid.UUID
    coach_id: uuid.UUID
    member_name: str | None
    coach_name: str | None
    coach_is_verified: bool
    conversation_id: uuid.UUID
    title: str
    status: SubmissionStatus
    created_at: datetime
    updated_at: datetime
    media_asset: MediaAssetRead | None
