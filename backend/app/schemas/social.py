import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints

from app.models.user import UserRole


class CommentCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)
    ]
    # The top-level comment this replies to.
    parent_id: uuid.UUID | None = None


class CommentAuthor(BaseModel):
    id: uuid.UUID
    full_name: str | None
    # None for a coach waiting for approval: no label, and no profile to link to.
    role: UserRole | None
    avatar_url: str | None


class CommentRead(BaseModel):
    id: uuid.UUID
    author: CommentAuthor
    content: str
    created_at: datetime
    helpful_count: int
    is_helpful: bool
    replies: list["CommentRead"]


class ThanksWrite(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=280)
    ]


class ThanksRead(BaseModel):
    author_id: uuid.UUID
    author_name: str | None
    author_avatar_url: str | None
    content: str
    created_at: datetime
