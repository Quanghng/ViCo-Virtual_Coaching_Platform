import uuid

from sqlalchemy import ColumnElement, Select, and_, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.coach_profile import CoachProfile
from app.models.conversation import Conversation
from app.models.message import Message, MessageType
from app.models.notification import NotificationType
from app.models.social import Follow
from app.models.submission import Sport, Submission, SubmissionStatus
from app.models.user import User
from app.services import message_service, notification_service, submission_service
from app.services.coach_service import SELECTABLE, CoachNotApproved
from app.services.submission_service import SubmissionNotFound

# Who may watch a clip here must match `playback_service.get_playable_asset`.
PLAYABLE = Submission.status.in_((SubmissionStatus.READY, SubmissionStatus.REVIEWED))
IN_FEED = (
    Submission.is_public.is_(True),
    PLAYABLE,
    Submission.member.has(User.is_active.is_(True)),
)
WAITING = Submission.coach_id.is_(None)
FOR_FEED_ITEM = (
    selectinload(Submission.media_asset),
    selectinload(Submission.member),
    selectinload(Submission.coach),
)


def watchable(viewer: User) -> ColumnElement[bool]:
    """Feed clips, and those the viewer posted and then made private."""
    own = and_(Submission.member_id == viewer.id, Submission.is_public.is_not(None), PLAYABLE)
    return or_(own, and_(*IN_FEED))


def _by(people: list[uuid.UUID] | Select[tuple[uuid.UUID]]) -> ColumnElement[bool]:
    """Posted by a member or reviewed by a coach."""
    return or_(
        Submission.member_id.in_(people),
        and_(Submission.coach_id.in_(people), Submission.status == SubmissionStatus.REVIEWED),
    )


async def get_clip(db: AsyncSession, viewer: User, submission_id: uuid.UUID) -> Submission:
    clip = await db.scalar(
        select(Submission)
        .where(Submission.id == submission_id, watchable(viewer))
        .options(*FOR_FEED_ITEM)
    )
    if clip is None:
        raise SubmissionNotFound
    return clip


async def list_feed(
    db: AsyncSession,
    viewer: User,
    *,
    waiting: bool,
    person_id: uuid.UUID | None,
    following: bool = False,
    sport: Sport | None = None,
    limit: int,
    offset: int,
) -> list[Submission]:
    """`waiting` leaves out the clips that already have a coach.

    `person_id` keeps the clips a member posted or a coach reviewed. On their own list, members
    also get the clips they posted and then made private. `following` keeps the clips of
    everyone the viewer follows. A coach's list starts with the reviews everyone can read.
    """
    where = [*IN_FEED]
    order = [Submission.created_at.desc(), Submission.id.desc()]
    if person_id is not None:
        if person_id == viewer.id:
            where = [watchable(viewer)]
        where.append(_by([person_id]))
        shared = and_(Submission.coach_id == person_id, Submission.is_review_public)
        order.insert(0, func.coalesce(shared, False).desc())
    if following:
        where.append(_by(select(Follow.followed_id).where(Follow.follower_id == viewer.id)))
    if sport is not None:
        where.append(Submission.sport == sport)
    if waiting:
        where.append(WAITING)
    result = await db.scalars(
        select(Submission)
        .where(*where)
        .options(*FOR_FEED_ITEM)
        .order_by(*order)
        .limit(limit)
        .offset(offset)
    )
    return list(result)


async def claim(
    db: AsyncSession, coach: User, submission_id: uuid.UUID
) -> tuple[Submission, Message]:
    """Make the coach the clip's coach. The guard lets only one of several coaches win."""
    approved = await db.scalar(
        select(User.id).join(CoachProfile).where(User.id == coach.id, *SELECTABLE)
    )
    if approved is None:
        raise CoachNotApproved
    conversation_id = await db.scalar(
        update(Submission)
        .where(
            Submission.id == submission_id,
            Submission.member_id != coach.id,
            WAITING,
            *IN_FEED,
        )
        .values(coach_id=coach.id)
        .returning(Submission.conversation_id)
        .execution_options(synchronize_session=False)
    )
    if conversation_id is None:
        raise SubmissionNotFound
    conversation = await db.get(Conversation, conversation_id)
    assert conversation is not None
    conversation.coach_id = coach.id
    message = await message_service.add_message(
        db,
        conversation,
        MessageType.SYSTEM,
        content=f"{coach.full_name or 'A coach'} picked this clip from the feed.",
    )
    await notification_service.add(
        db,
        conversation.member_id,
        NotificationType.CLIP_CLAIMED,
        actor_id=coach.id,
        submission_id=submission_id,
    )
    return await submission_service.get_submission(db, coach, submission_id), message


async def release(db: AsyncSession, coach: User, submission_id: uuid.UUID) -> Message:
    """Give a claimed clip back before reviewing it, so another coach can pick it."""
    released = (
        await db.execute(
            update(Submission)
            .where(
                Submission.id == submission_id,
                Submission.coach_id == coach.id,
                Submission.is_public.is_not(None),  # Not a clip the member sent to this coach.
                Submission.status == SubmissionStatus.READY,
            )
            .values(coach_id=None)
            .returning(Submission.member_id, Submission.conversation_id, Submission.is_public)
            .execution_options(synchronize_session=False)
        )
    ).first()
    if released is None:
        raise SubmissionNotFound
    old = await db.get(Conversation, released.conversation_id)
    assert old is not None
    old.coach_id = None
    # A new chat, so the next coach can't read what was said to this one.
    conversation = Conversation(member_id=released.member_id, coach_id=None)
    db.add(conversation)
    await db.flush()
    await db.execute(
        update(Submission)
        .where(Submission.id == submission_id)
        .values(conversation_id=conversation.id)
        .execution_options(synchronize_session=False)
    )
    await notification_service.forget_submission(db, coach.id, submission_id)
    await notification_service.add(
        db,
        released.member_id,
        NotificationType.CLIP_RELEASED,
        actor_id=coach.id,
        submission_id=submission_id,
    )
    content = f"{coach.full_name or 'The coach'} gave this clip back."
    if released.is_public:
        content += " Another coach can pick it from the feed."
    return await message_service.add_message(
        db, conversation, MessageType.SYSTEM, content=content
    )
