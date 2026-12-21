import enum
import uuid
from typing import TYPE_CHECKING

from sqlalchemy import Enum as SAEnum
from sqlalchemy import Index, String, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.client_profile import ClientProfile
    from app.models.submission import Submission
    from app.models.trainer_profile import TrainerProfile


class UserRole(str, enum.Enum):
    CLIENT = "CLIENT"
    TRAINER = "TRAINER"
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
        default=UserRole.CLIENT,
        nullable=False,
    )
    is_active: Mapped[bool] = mapped_column(default=True, nullable=False)

    __table_args__ = (Index("ix_users_email_lower", func.lower(email), unique=True),)

    client_submissions: Mapped[list["Submission"]] = relationship(
        back_populates="client", foreign_keys="Submission.client_id", passive_deletes="all"
    )
    trainer_submissions: Mapped[list["Submission"]] = relationship(
        back_populates="trainer", foreign_keys="Submission.trainer_id", passive_deletes="all"
    )

    trainer_profile: Mapped["TrainerProfile | None"] = relationship(
        back_populates="user",
        uselist=False,
        cascade="all, delete-orphan",
        passive_deletes=True,
    )
    client_profile: Mapped["ClientProfile | None"] = relationship(
        back_populates="user",
        uselist=False,
        cascade="all, delete-orphan",
        passive_deletes=True,
    )

    @property
    def is_approved_trainer(self) -> bool:
        """Needs `trainer_profile` eagerly loaded."""
        return self.trainer_profile is not None and self.trainer_profile.is_approved
