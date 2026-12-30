import uuid

from pydantic import BaseModel, Field

AVATAR_MAX_BYTES = 512 * 1024


class AvatarUploadRequest(BaseModel):
    size_bytes: int = Field(ge=1, le=AVATAR_MAX_BYTES)


class AvatarTicket(BaseModel):
    """The browser PUTs the JPEG straight to storage, then sends `avatar_id` back."""

    avatar_id: uuid.UUID
    upload_url: str
    required_headers: dict[str, str]


class AvatarSet(BaseModel):
    avatar_id: uuid.UUID
