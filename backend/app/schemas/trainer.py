import uuid
from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints

from app.schemas.auth import FullName


class TrainerRead(BaseModel):
    """What clients see when picking a trainer. Never add contact details here."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    full_name: str | None
    specialization: str | None
    bio: str | None


class TrainerProfileRead(TrainerRead):
    is_approved: bool


class TrainerProfileUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    full_name: FullName
    specialization: (
        Annotated[str, StringConstraints(strip_whitespace=True, max_length=255)] | None
    )
    bio: Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)] | None
