import uuid
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, StringConstraints

from app.models.user import UserRole

FullName = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)
]


class Token(BaseModel):
    access_token: str
    token_type: str = "bearer"


class TokenPayload(BaseModel):
    sub: str | None = None
    role: str | None = None
    type: str | None = None


class UserCreate(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=72)
    full_name: FullName
    role: Literal[UserRole.MEMBER, UserRole.COACH] = UserRole.MEMBER


class UserRead(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    email: EmailStr
    full_name: str | None = None
    role: UserRole
    is_active: bool


class CurrentUserRead(UserRead):
    avatar_url: str | None = None


class UserAdminRead(UserRead):
    is_approved_coach: bool
    is_verified_coach: bool
