import uuid
from typing import TYPE_CHECKING

from sqlalchemy import CheckConstraint, ForeignKey, Index, Text, text
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db.base import Base, TimestampMixin

if TYPE_CHECKING:
    from app.models.submission import Submission


class Review(Base, TimestampMixin):
    __tablename__ = "reviews"

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    submission_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("submissions.id", ondelete="CASCADE"),
        nullable=False,
        unique=True,
    )
    coach_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("users.id"), nullable=False, index=True
    )
    feedback: Mapped[str] = mapped_column(Text, nullable=False)

    submission: Mapped["Submission"] = relationship(back_populates="review")
    annotations: Mapped[list["ReviewAnnotation"]] = relationship(
        back_populates="review",
        cascade="all, delete-orphan",
        order_by="ReviewAnnotation.timestamp_seconds",
    )


class ReviewAnnotation(Base, TimestampMixin):
    __tablename__ = "review_annotations"
    __table_args__ = (
        CheckConstraint(
            "timestamp_seconds >= 0", name="ck_review_annotation_timestamp_nonnegative"
        ),
        Index("ix_review_annotations_review_timestamp", "review_id", "timestamp_seconds"),
    )

    id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), primary_key=True, default=uuid.uuid4
    )
    review_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("reviews.id", ondelete="CASCADE"), nullable=False
    )
    timestamp_seconds: Mapped[float] = mapped_column(nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    # Drawn over the frame at timestamp_seconds; the format is AnnotationShape in schemas/review.py.
    shapes: Mapped[list[dict[str, object]]] = mapped_column(
        JSONB, nullable=False, server_default=text("'[]'::jsonb")
    )

    review: Mapped[Review] = relationship(back_populates="annotations")
