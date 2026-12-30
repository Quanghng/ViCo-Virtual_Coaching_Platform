import enum
import uuid
from datetime import datetime

from sqlalchemy import Enum as SAEnum
from sqlalchemy import ForeignKey, Index, func
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base
from app.models.submission import Submission
from app.models.user import User


class NotificationType(str, enum.Enum):
    MESSAGE = "MESSAGE"
    CLIP_READY = "CLIP_READY"
    CLIP_FAILED = "CLIP_FAILED"
    CLIP_RECEIVED = "CLIP_RECEIVED"
    CLIP_CLAIMED = "CLIP_CLAIMED"
    CLIP_RELEASED = "CLIP_RELEASED"
    REVIEW_SUBMITTED = "REVIEW_SUBMITTED"
    REVIEW_UPDATED = "REVIEW_UPDATED"
    COACH_APPROVED = "COACH_APPROVED"
    COACH_VERIFIED = "COACH_VERIFIED"
    CLIP_COMMENTED = "CLIP_COMMENTED"
    COMMENT_REPLIED = "COMMENT_REPLIED"
    NEW_FOLLOWER = "NEW_FOLLOWER"


class Notification(Base):
    __tablename__ = "notifications"
    __table_args__ = (Index("ix_notifications_user_created", "user_id", "created_at"),)

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    # Who is told.
    user_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False
    )
    # Who did it. NULL when it was the system or an administrator.
    actor_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL")
    )
    # NULL for the COACH_* types and NEW_FOLLOWER.
    submission_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("submissions.id", ondelete="CASCADE")
    )
    type: Mapped[NotificationType] = mapped_column(
        SAEnum(NotificationType, name="notification_type"), nullable=False
    )
    is_read: Mapped[bool] = mapped_column(default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        server_default=func.now(), nullable=False
    )

    actor: Mapped[User | None] = relationship(foreign_keys=[actor_id])
    submission: Mapped[Submission | None] = relationship()

    @property
    def actor_name(self) -> str | None:
        return self.actor.full_name if self.actor else None

    @property
    def submission_title(self) -> str | None:
        return self.submission.title if self.submission else None
