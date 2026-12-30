import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field

from app.models.notification import NotificationType


class NotificationRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    type: NotificationType
    actor_id: uuid.UUID | None
    actor_name: str | None
    submission_id: uuid.UUID | None
    submission_title: str | None
    is_read: bool
    created_at: datetime


class NotificationsMarkRead(BaseModel):
    ids: list[uuid.UUID] = Field(min_length=1, max_length=100)
