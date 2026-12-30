import uuid
from datetime import datetime

from pydantic import BaseModel, ConfigDict

from app.models.user import UserRole


class PersonNumbers(BaseModel):
    """`reviews` were given by a coach or received by a member."""

    reviews: int
    people_helped: int | None = None
    clips_posted: int | None = None


class PersonRead(BaseModel):
    """What every signed-in user sees on a profile. Never add contact details here."""

    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    full_name: str | None
    role: UserRole
    joined_at: datetime
    # Members only.
    level: str | None
    goals: str | None
    # Coaches only.
    specialization: str | None
    bio: str | None
    is_approved: bool
    is_verified: bool
    avatar_url: str | None = None
    is_following: bool
    # Whether this coach reviewed a clip of the viewer.
    can_thank: bool
    # Left out until the first review.
    numbers: PersonNumbers | None = None
