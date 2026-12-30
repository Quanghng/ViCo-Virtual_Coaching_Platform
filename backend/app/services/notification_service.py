import uuid

from sqlalchemy import delete, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.notification import Notification, NotificationType

LIST_LIMIT = 30


async def add(
    db: AsyncSession,
    user_id: uuid.UUID,
    type: NotificationType,
    *,
    actor_id: uuid.UUID | None = None,
    submission_id: uuid.UUID | None = None,
) -> None:
    """Runs in the caller's transaction, so a notification exists only if its event does."""
    # An unread one is replaced: ten chat messages are one notification, not ten.
    # Followers are told apart, as nothing else says who they are.
    same_actor = [Notification.actor_id == actor_id] if type == NotificationType.NEW_FOLLOWER else []
    await db.execute(
        delete(Notification)
        .where(
            Notification.user_id == user_id,
            Notification.type == type,
            Notification.submission_id.is_not_distinct_from(submission_id),
            Notification.is_read.is_(False),
            *same_actor,
        )
        .execution_options(synchronize_session=False)
    )
    db.add(
        Notification(
            user_id=user_id, type=type, actor_id=actor_id, submission_id=submission_id
        )
    )
    await db.flush()


async def list_recent(db: AsyncSession, user_id: uuid.UUID) -> list[Notification]:
    result = await db.scalars(
        select(Notification)
        .where(Notification.user_id == user_id)
        .options(selectinload(Notification.actor), selectinload(Notification.submission))
        .order_by(Notification.created_at.desc(), Notification.id.desc())
        .limit(LIST_LIMIT)
    )
    return list(result)


async def mark_read(db: AsyncSession, user_id: uuid.UUID, ids: list[uuid.UUID]) -> None:
    """Ids of other people's notifications are ignored."""
    await db.execute(
        update(Notification)
        .where(Notification.user_id == user_id, Notification.id.in_(ids))
        .values(is_read=True)
        .execution_options(synchronize_session=False)
    )


async def forget_submission(
    db: AsyncSession, user_id: uuid.UUID, submission_id: uuid.UUID
) -> None:
    """For someone who just lost access to the submission."""
    await db.execute(
        delete(Notification)
        .where(Notification.user_id == user_id, Notification.submission_id == submission_id)
        .execution_options(synchronize_session=False)
    )
