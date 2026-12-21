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
            "client_id <> trainer_id", name="ck_submission_distinct_participants"
        ),
        Index("ix_submissions_trainer_status", "trainer_id", "status"),
        Index("ix_submissions_client_created", "client_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    client_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id"), nullable=False)
    trainer_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id"), nullable=False
    )
    conversation_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("conversations.id"), nullable=False, unique=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    status: Mapped[SubmissionStatus] = mapped_column(
        SAEnum(SubmissionStatus, name="submission_status"),
        default=SubmissionStatus.DRAFT,
        nullable=False,
    )

    client: Mapped["User"] = relationship(
        foreign_keys=[client_id], back_populates="client_submissions"
    )
    trainer: Mapped["User"] = relationship(
        foreign_keys=[trainer_id], back_populates="trainer_submissions"
    )
    conversation: Mapped["Conversation"] = relationship()
    media_asset: Mapped["MediaAsset | None"] = relationship(
        back_populates="submission", uselist=False
    )
    review: Mapped["Review | None"] = relationship(
        back_populates="submission", uselist=False
    )

    @property
    def client_name(self) -> str | None:
        return self.client.full_name

    @property
    def trainer_name(self) -> str | None:
        return self.trainer.full_name
