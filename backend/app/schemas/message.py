import uuid
from datetime import datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints

from app.models.message import MessageType


class MessageCreate(BaseModel):
    """Clients and trainers can only write TEXT; the server writes the rest."""

    content: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)
    ]


class MessageRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    conversation_id: uuid.UUID
    sender_id: uuid.UUID | None
    type: MessageType
    content: str | None
    media_asset_id: uuid.UUID | None
    review_id: uuid.UUID | None
    created_at: datetime
