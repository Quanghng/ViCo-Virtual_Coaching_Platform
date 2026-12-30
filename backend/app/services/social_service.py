import uuid
from typing import Any

from sqlalchemy import Row, delete, exists, func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import aliased, selectinload

from app.models.notification import Notification, NotificationType
from app.models.social import (
    ClipVote,
    Comment,
    CommentVote,
    Follow,
    ProgressPin,
    Thanks,
)
from app.models.submission import Submission
from app.models.user import User, UserRole
from app.services import notification_service, person_service
from app.services.feed_service import FOR_FEED_ITEM, IN_FEED, watchable
from app.services.submission_service import SubmissionNotFound


class CommentNotFound(Exception):
    pass


class CannotFollowSelf(Exception):
    pass


class CannotThank(Exception):
    pass


class ThanksNotFound(Exception):
    pass


async def _switch(db: AsyncSession, model: type, on: bool, **key: Any) -> bool:
    """Add or remove a vote or a follow. Repeating it does nothing. True if it changed."""
    statement = (
        insert(model).values(**key).on_conflict_do_nothing()
        if on
        else delete(model).filter_by(**key)
    )
    return (await db.execute(statement)).rowcount > 0


async def _clip_member(db: AsyncSession, viewer: User, submission_id: uuid.UUID) -> uuid.UUID:
    member_id = await db.scalar(
        select(Submission.member_id).where(Submission.id == submission_id, watchable(viewer))
    )
    if member_id is None:
        raise SubmissionNotFound
    return member_id


async def vote_clip(
    db: AsyncSession, viewer: User, submission_id: uuid.UUID, *, helpful: bool
) -> None:
    await _clip_member(db, viewer, submission_id)
    await _switch(db, ClipVote, helpful, submission_id=submission_id, user_id=viewer.id)


async def clip_counts(
    db: AsyncSession, viewer: User, submission_ids: list[uuid.UUID]
) -> dict[uuid.UUID, Row]:
    """`helpful`, `is_helpful` and `comments` per clip."""
    parent = aliased(Comment)
    shown_parents = select(parent.id).join(parent.author).where(User.is_active.is_(True))
    votes = select(func.count()).where(ClipVote.submission_id == Submission.id)
    comments = (
        select(func.count())
        .select_from(Comment)
        .join(Comment.author)
        .where(
            Comment.submission_id == Submission.id,
            User.is_active.is_(True),
            or_(Comment.parent_id.is_(None), Comment.parent_id.in_(shown_parents)),
        )
    )
    rows = await db.execute(
        select(
            Submission.id,
            votes.correlate(Submission).scalar_subquery().label("helpful"),
            exists()
            .where(ClipVote.submission_id == Submission.id, ClipVote.user_id == viewer.id)
            .label("is_helpful"),
            comments.correlate(Submission).scalar_subquery().label("comments"),
        ).where(Submission.id.in_(submission_ids))
    )
    return {row.id: row for row in rows}


async def list_comments(
    db: AsyncSession, viewer: User, submission_id: uuid.UUID, *, limit: int, offset: int
) -> list[Comment]:
    """Top-level comments, newest first, each with its replies, oldest first."""
    await _clip_member(db, viewer, submission_id)
    author = selectinload(Comment.author).selectinload(User.coach_profile)
    result = await db.scalars(
        select(Comment)
        .where(
            Comment.submission_id == submission_id,
            Comment.parent_id.is_(None),
            Comment.author.has(User.is_active.is_(True)),
        )
        # shortcut: every reply of a comment is loaded; page them when threads pass a hundred.
        .options(author, selectinload(Comment.replies).options(author))
        .order_by(Comment.created_at.desc(), Comment.id.desc())
        .limit(limit)
        .offset(offset)
    )
    return list(result)


async def comment_votes(
    db: AsyncSession, viewer: User, comment_ids: list[uuid.UUID]
) -> dict[uuid.UUID, tuple[int, bool]]:
    """Number of votes and whether the viewer voted. Comments without votes are left out."""
    rows = await db.execute(
        select(
            CommentVote.comment_id, func.count(), func.bool_or(CommentVote.user_id == viewer.id)
        )
        .where(CommentVote.comment_id.in_(comment_ids))
        .group_by(CommentVote.comment_id)
    )
    return {comment_id: (count, voted) for comment_id, count, voted in rows}


async def add_comment(
    db: AsyncSession,
    author: User,
    submission_id: uuid.UUID,
    content: str,
    parent_id: uuid.UUID | None,
) -> None:
    member_id = await _clip_member(db, author, submission_id)
    told = {member_id: NotificationType.CLIP_COMMENTED}
    if parent_id is not None:
        parent_author_id = await db.scalar(
            select(Comment.author_id)
            .where(
                Comment.id == parent_id,
                Comment.submission_id == submission_id,
                Comment.parent_id.is_(None),
            )
            .with_for_update(read=True)  # It cannot be deleted before the reply is saved.
        )
        if parent_author_id is None:
            raise CommentNotFound
        told[parent_author_id] = NotificationType.COMMENT_REPLIED
    db.add(
        Comment(
            submission_id=submission_id, author_id=author.id, parent_id=parent_id, content=content
        )
    )
    await db.flush()
    told.pop(author.id, None)
    for user_id, type in told.items():
        await notification_service.add(
            db, user_id, type, actor_id=author.id, submission_id=submission_id
        )


async def delete_comment(db: AsyncSession, user: User, comment_id: uuid.UUID) -> None:
    """For its author, the clip's member and administrators. Its replies go with it."""
    statement = delete(Comment).where(Comment.id == comment_id)
    if user.role != UserRole.ADMIN:
        own_clips = select(Submission.id).where(Submission.member_id == user.id)
        statement = statement.where(
            or_(Comment.author_id == user.id, Comment.submission_id.in_(own_clips))
        )
    result = await db.execute(statement.execution_options(synchronize_session=False))
    if result.rowcount == 0:
        raise CommentNotFound


async def vote_comment(
    db: AsyncSession, viewer: User, comment_id: uuid.UUID, *, helpful: bool
) -> None:
    found = await db.scalar(
        select(Comment.id)
        .join(Submission, Submission.id == Comment.submission_id)
        .where(Comment.id == comment_id, watchable(viewer))
    )
    if found is None:
        raise CommentNotFound
    await _switch(db, CommentVote, helpful, comment_id=comment_id, user_id=viewer.id)


async def follow(db: AsyncSession, viewer: User, person_id: uuid.UUID, *, on: bool) -> None:
    if person_id == viewer.id:
        raise CannotFollowSelf
    person = await person_service.get_person(db, viewer, person_id)
    if not await _switch(db, Follow, on, follower_id=viewer.id, followed_id=person.id):
        return
    if not on:
        await db.execute(
            delete(Notification)
            .where(
                Notification.user_id == person.id,
                Notification.actor_id == viewer.id,
                Notification.type == NotificationType.NEW_FOLLOWER,
            )
            .execution_options(synchronize_session=False)
        )
    # The notification leads to the follower's profile, which administrators don't have.
    elif await person_service.has_public_profile(db, viewer.id):
        await notification_service.add(
            db, person.id, NotificationType.NEW_FOLLOWER, actor_id=viewer.id
        )


async def pin_progress(
    db: AsyncSession, member: User, before_id: uuid.UUID, after_id: uuid.UUID
) -> None:
    """Show two of the member's own public clips on their profile, instead of any earlier pair."""
    clips = select(func.count()).select_from(Submission).where(
        Submission.id.in_((before_id, after_id)), Submission.member_id == member.id, *IN_FEED
    )
    if await db.scalar(clips) != 2:
        raise SubmissionNotFound
    pair = {"before_id": before_id, "after_id": after_id}
    await db.execute(
        insert(ProgressPin)
        .values(member_id=member.id, **pair)
        .on_conflict_do_update(index_elements=[ProgressPin.member_id], set_=pair)
    )


async def unpin_progress(db: AsyncSession, member: User) -> None:
    await db.execute(delete(ProgressPin).where(ProgressPin.member_id == member.id))


async def get_progress(db: AsyncSession, viewer: User, member_id: uuid.UUID) -> list[Submission]:
    """The clip before, then the one after. Fewer than two when the viewer may not watch both."""
    result = await db.scalars(
        select(Submission)
        .join(ProgressPin, Submission.id.in_((ProgressPin.before_id, ProgressPin.after_id)))
        .where(ProgressPin.member_id == member_id, watchable(viewer))
        .options(*FOR_FEED_ITEM)
        .order_by(Submission.id == ProgressPin.after_id)
    )
    return list(result)


async def list_thanks(
    db: AsyncSession, viewer: User, coach_id: uuid.UUID, *, limit: int, offset: int
) -> list[Thanks]:
    """The viewer's own first, then the newest."""
    await person_service.get_person(db, viewer, coach_id)
    result = await db.scalars(
        select(Thanks)
        .where(Thanks.coach_id == coach_id, Thanks.author.has(User.is_active.is_(True)))
        .options(selectinload(Thanks.author))
        .order_by(
            (Thanks.author_id == viewer.id).desc(), Thanks.created_at.desc(), Thanks.author_id
        )
        .limit(limit)
        .offset(offset)
    )
    return list(result)


async def thank(db: AsyncSession, author: User, coach_id: uuid.UUID, content: str) -> None:
    """Only for members whose clip the coach reviewed. Writing again replaces the earlier one."""
    coach = await person_service.get_person(db, author, coach_id)
    if not coach.can_thank:
        raise CannotThank
    await db.execute(
        insert(Thanks)
        .values(coach_id=coach_id, author_id=author.id, content=content)
        .on_conflict_do_update(
            index_elements=[Thanks.coach_id, Thanks.author_id],
            set_={"content": content, "created_at": func.now()},
        )
    )


async def delete_thanks(
    db: AsyncSession, user: User, coach_id: uuid.UUID, author_id: uuid.UUID
) -> None:
    """For its author, the coach and administrators."""
    if user.id not in (coach_id, author_id) and user.role != UserRole.ADMIN:
        raise ThanksNotFound
    result = await db.execute(
        delete(Thanks).where(Thanks.coach_id == coach_id, Thanks.author_id == author_id)
    )
    if result.rowcount == 0:
        raise ThanksNotFound
