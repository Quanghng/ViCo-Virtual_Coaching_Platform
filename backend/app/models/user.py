import enum
import uuid
from typing import TYPE_CHECKING

from sqlalchemy import Enum as SAEnum
from sqlalchemy import Index, String, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.coach_profile import CoachProfile
    from app.models.member_profile import MemberProfile
    from app.models.submission import Submission


class UserRole(str, enum.Enum):
    MEMBER = "MEMBER"
    COACH = "COACH"
    ADMIN = "ADMIN"


class User(Base, TimestampMixin):
    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True),
        primary_key=True,
        default=uuid.uuid4,
    )
    # Stored as typed; always compare with func.lower() on both sides.
    email: Mapped[str] = mapped_column(String(320), nullable=False)
    hashed_password: Mapped[str] = mapped_column(String(255), nullable=False)
    full_name: Mapped[str | None] = mapped_column(String(255), nullable=True)
    role: Mapped[UserRole] = mapped_column(
        SAEnum(UserRole, name="user_role", native_enum=True),
        default=UserRole.MEMBER,
        nullable=False,
    )
    avatar_key: Mapped[str | None] = mapped_column(String(1024))
    is_active: Mapped[bool] = mapped_column(default=True, nullable=False)

    __table_args__ = (Index("ix_users_email_lower", func.lower(email), unique=True),)

    member_submissions: Mapped[list["Submission"]] = relationship(
        back_populates="member", foreign_keys="Submission.member_id", passive_deletes="all"
    )
    coach_submissions: Mapped[list["Submission"]] = relationship(
        back_populates="coach", foreign_keys="Submission.coach_id", passive_deletes="all"
    )

    coach_profile: Mapped["CoachProfile | None"] = relationship(
        back_populates="user",
        uselist=False,
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    member_profile: Mapped["MemberProfile | None"] = relationship(
        back_populates="user",
        uselist=False,
        cascade="all, delete-orphan",
        passive_deletes=True,
    )

    @property
    def is_approved_coach(self) -> bool:
        """Needs `coach_profile` eagerly loaded."""
        return self.coach_profile is not None and self.coach_profile.is_approved

    @property
    def is_verified_coach(self) -> bool:
        """Needs `coach_profile` eagerly loaded."""
        return self.coach_profile is not None and self.coach_profile.is_verified
