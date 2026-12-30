import enum
import uuid
from typing import TYPE_CHECKING

from sqlalchemy import CheckConstraint, ForeignKey, Index, String
from sqlalchemy import Enum as SAEnum
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.conversation import Conversation
    from app.models.media_asset import MediaAsset
    from app.models.review import Review
    from app.models.user import User


class SubmissionStatus(str, enum.Enum):
    DRAFT = "DRAFT"
    PENDING = "PENDING"
    UPLOADED = "UPLOADED"
    TRANSCODING = "TRANSCODING"
    READY = "READY"
    REVIEWED = "REVIEWED"
    FAILED = "FAILED"


class Submission(Base, TimestampMixin):
    __tablename__ = "submissions"
    __table_args__ = (
        CheckConstraint(
            "member_id <> coach_id", name="ck_submission_distinct_participants"
        ),
        Index("ix_submissions_coach_status", "coach_id", "status"),
        Index("ix_submissions_member_created", "member_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    member_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), nullable=False)
    # NULL until a coach claims the clip from the feed.
    coach_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("users.id"))
    conversation_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("conversations.id"), nullable=False, unique=True
    )
    # Whether a clip posted to the feed is shown there. NULL: sent to one coach, so never public.
    is_public: Mapped[bool | None]
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    status: Mapped[SubmissionStatus] = mapped_column(
        SAEnum(SubmissionStatus, name="submission_status"),
        default=SubmissionStatus.DRAFT,
        nullable=False,
    )

    member: Mapped["User"] = relationship(
        foreign_keys=[member_id], back_populates="member_submissions"
    )
    coach: Mapped["User | None"] = relationship(
        foreign_keys=[coach_id], back_populates="coach_submissions"
    )
    conversation: Mapped["Conversation"] = relationship()
    media_asset: Mapped["MediaAsset | None"] = relationship(
        back_populates="submission", uselist=False
    )
    review: Mapped["Review | None"] = relationship(
        back_populates="submission", uselist=False
    )

    @property
    def member_name(self) -> str | None:
        return self.member.full_name

    @property
    def coach_name(self) -> str | None:
        return self.coach.full_name if self.coach else None

    @property
    def coach_is_verified(self) -> bool:
        """Needs the coach's `coach_profile` eagerly loaded."""
        return self.coach is not None and self.coach.is_verified_coach
