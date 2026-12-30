import uuid

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.conversation import Conversation
from app.models.message import Message, MessageType
from app.models.notification import NotificationType
from app.models.review import Review, ReviewAnnotation
from app.models.submission import Submission, SubmissionStatus
from app.models.user import User, UserRole
from app.services import (
    feed_service,
    message_service,
    notification_service,
    submission_service,
)

UPDATED_MESSAGE = "The review was updated."


class ReviewNotFound(Exception):
    pass


class ReviewConflict(Exception):
    pass


class ReviewNotAllowed(Exception):
    pass


def _build_annotations(annotations: list[dict[str, object]]) -> list[ReviewAnnotation]:
    return [
        ReviewAnnotation(
            timestamp_seconds=float(annotation["timestamp_seconds"]),
            content=str(annotation["content"]),
            shapes=annotation["shapes"],
        )
        for annotation in annotations
    ]


async def create_review(
    db: AsyncSession,
    *,
    submission_id: uuid.UUID,
    coach: User,
    feedback: str,
    annotations: list[dict[str, object]],
) -> tuple[Review, Message]:
    if coach.role != UserRole.COACH:
        raise ReviewNotAllowed

    transitioned = (
        await db.execute(
            update(Submission)
            .where(
                Submission.id == submission_id,
                Submission.coach_id == coach.id,
                Submission.status == SubmissionStatus.READY,
            )
            .values(status=SubmissionStatus.REVIEWED)
            .returning(Submission.id, Submission.conversation_id)
            .execution_options(synchronize_session=False)
        )
    ).first()
    if transitioned is None:
        existing = await db.scalar(
            select(Submission.id).where(
                Submission.id == submission_id,
                Submission.coach_id == coach.id,
            )
        )
        if existing is None:
            raise ReviewNotFound
        raise ReviewConflict

    review = Review(
        submission_id=transitioned.id,
        coach_id=coach.id,
        feedback=feedback,
        annotations=_build_annotations(annotations),
    )
    db.add(review)
    await db.flush()
    persisted_review = await db.scalar(
        select(Review)
        .options(selectinload(Review.annotations))
        .where(Review.id == review.id)
    )
    assert persisted_review is not None
    conversation = await db.get(Conversation, transitioned.conversation_id)
    assert conversation is not None
    message = await message_service.add_message(
        db,
        conversation,
        MessageType.REVIEW,
        sender_id=coach.id,
        review_id=review.id,
    )
    await notification_service.add(
        db,
        conversation.member_id,
        NotificationType.REVIEW_SUBMITTED,
        actor_id=coach.id,
        submission_id=submission_id,
    )
    return persisted_review, message


async def update_review(
    db: AsyncSession,
    *,
    submission_id: uuid.UUID,
    coach: User,
    feedback: str,
    annotations: list[dict[str, object]],
) -> tuple[Review, Message]:
    """Replace the feedback and the whole annotation list."""
    if coach.role != UserRole.COACH:
        raise ReviewNotAllowed
    # The lock makes simultaneous saves replace each other instead of merging their annotations.
    review = await db.scalar(
        select(Review)
        .options(selectinload(Review.annotations))
        .where(Review.submission_id == submission_id, Review.coach_id == coach.id)
        .with_for_update()
    )
    if review is None:
        raise ReviewNotFound

    review.feedback = feedback
    review.annotations = _build_annotations(annotations)
    await db.flush()
    # Reload what the database sets: annotation order and updated_at.
    await db.refresh(review, ["feedback", "updated_at", "annotations"])
    conversation = await message_service.get_conversation_for_submission(db, submission_id)
    assert conversation is not None
    # The page saves after every note: updates in a row are one chat line, not ten.
    latest = await db.scalar(
        select(Message)
        .where(Message.conversation_id == conversation.id)
        .order_by(Message.created_at.desc(), Message.id.desc())
        .limit(1)
    )
    if (
        latest is not None
        and latest.type == MessageType.SYSTEM
        and latest.content == UPDATED_MESSAGE
    ):
        await db.delete(latest)
    message = await message_service.add_message(
        db, conversation, MessageType.SYSTEM, content=UPDATED_MESSAGE
    )
    await notification_service.add(
        db,
        conversation.member_id,
        NotificationType.REVIEW_UPDATED,
        actor_id=coach.id,
        submission_id=submission_id,
    )
    return review, message


async def get_review(
    db: AsyncSession, user: User, submission_id: uuid.UUID
) -> Review:
    """For the people on the submission, and for everyone while its member shares it."""
    shared = await db.scalar(
        select(Submission.id).where(
            Submission.id == submission_id,
            Submission.is_review_public.is_(True),
            *feed_service.IN_FEED,
        )
    )
    if shared is None:
        await submission_service.get_submission(db, user, submission_id)
    review = await db.scalar(
        select(Review)
        .options(selectinload(Review.annotations))
        .where(Review.submission_id == submission_id)
    )
    if review is None:
        raise ReviewNotFound
    return review
