import uuid

from sqlalchemy import Select, false, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.conversation import Conversation
from app.models.media_asset import MediaAsset
from app.models.submission import Sport, Submission, SubmissionStatus
from app.models.user import User, UserRole
from app.services.coach_service import SELECTABLE


class SubmissionNotFound(Exception):
    pass


class SubmissionConflict(Exception):
    pass


class InvalidCoach(Exception):
    pass


def visible_submissions(user: User) -> Select[tuple[Submission]]:
    statement = select(Submission).options(
        selectinload(Submission.media_asset),
        selectinload(Submission.member),
        selectinload(Submission.coach).selectinload(User.coach_profile),
    )
    if user.role == UserRole.ADMIN:
        return statement
    if user.role == UserRole.MEMBER:
        return statement.where(Submission.member_id == user.id)
    if user.role == UserRole.COACH:
        return statement.where(Submission.coach_id == user.id)
    return statement.where(false())


async def get_submission(
    db: AsyncSession, user: User, submission_id: uuid.UUID
) -> Submission:
    submission = await db.scalar(
        visible_submissions(user).where(Submission.id == submission_id)
    )
    if submission is None:
        raise SubmissionNotFound
    return submission


async def list_submissions(
    db: AsyncSession,
    user: User,
    *,
    status: SubmissionStatus | None,
    limit: int,
    offset: int,
) -> list[Submission]:
    statement = visible_submissions(user)
    if status is not None:
        statement = statement.where(Submission.status == status)
    result = await db.scalars(
        statement.order_by(Submission.created_at.desc(), Submission.id.desc())
        .limit(limit)
        .offset(offset)
    )
    return list(result)


async def create_submission(
    db: AsyncSession,
    *,
    member: User,
    coach_id: uuid.UUID | None,
    title: str,
    sport: Sport | None = None,
) -> Submission:
    """Without a coach, the clip goes to the feed once it is ready."""
    coach = None
    if coach_id is not None:
        coach = await db.scalar(
            select(User)
            .join(User.coach_profile)
            .options(selectinload(User.coach_profile))
            .where(User.id == coach_id, *SELECTABLE)
        )
        if coach is None or member.id == coach_id:
            raise InvalidCoach
    conversation = Conversation(member_id=member.id, coach_id=coach_id)
    db.add(conversation)
    await db.flush()
    submission = Submission(
        member=member,
        coach=coach,
        conversation_id=conversation.id,
        title=title,
        sport=sport,
        is_public=True if coach_id is None else None,
        status=SubmissionStatus.DRAFT,
        media_asset=None,
    )
    db.add(submission)
    await db.flush()
    return submission


async def set_visibility(
    db: AsyncSession, member: User, submission_id: uuid.UUID, **change: bool
) -> Submission:
    """Show or hide the member's own feed clip (`is_public`) or its review (`is_review_public`).

    Clips sent to one coach stay private. Hiding a clip also stops sharing its review.
    """
    where = [Submission.is_public.is_not(None)]
    if change.get("is_public") is False:
        change["is_review_public"] = False
    elif change.get("is_review_public") and "is_public" not in change:
        where = [Submission.is_public.is_(True)]
    changed = await db.scalar(
        update(Submission)
        .where(
            Submission.id == submission_id,
            Submission.member_id == member.id,
            *where,
        )
        .values(**change)
        .returning(Submission.id)
        .execution_options(synchronize_session=False)
    )
    if changed is None:
        raise SubmissionNotFound
    return await get_submission(db, member, submission_id)


async def reserve_upload(
    db: AsyncSession, submission_id: uuid.UUID, owner_id: uuid.UUID
) -> None:
    owned = (Submission.id == submission_id, Submission.member_id == owner_id)
    if await db.scalar(select(Submission.id).where(*owned)) is None:
        raise SubmissionNotFound
    reserved = await db.scalar(
        update(Submission)
        .where(*owned, Submission.status == SubmissionStatus.DRAFT)
        .values(status=SubmissionStatus.PENDING)
        .returning(Submission.id)
        .execution_options(synchronize_session=False)
    )
    if reserved is None:
        raise SubmissionConflict


async def sync_media_status(db: AsyncSession, asset: MediaAsset) -> None:
    if asset.submission_id is None:
        return
    target = SubmissionStatus(asset.status.value)
    predecessors = {
        SubmissionStatus.UPLOADED: (SubmissionStatus.PENDING,),
        SubmissionStatus.TRANSCODING: (SubmissionStatus.UPLOADED,),
        SubmissionStatus.READY: (
            SubmissionStatus.UPLOADED,
            SubmissionStatus.TRANSCODING,
        ),
        SubmissionStatus.FAILED: (
            SubmissionStatus.PENDING,
            SubmissionStatus.UPLOADED,
            SubmissionStatus.TRANSCODING,
        ),
    }
    await db.execute(
        update(Submission)
        .where(
            Submission.id == asset.submission_id,
            Submission.status.in_(predecessors.get(target, ())),
        )
        .values(status=target)
        .execution_options(synchronize_session=False)
    )
