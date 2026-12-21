import uuid

from sqlalchemy import Select, false, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.conversation import Conversation
from app.models.media_asset import MediaAsset
from app.models.submission import Submission, SubmissionStatus
from app.models.user import User, UserRole
from app.services.trainer_service import SELECTABLE


class SubmissionNotFound(Exception):
    pass


class SubmissionConflict(Exception):
    pass


class InvalidTrainer(Exception):
    pass


def visible_submissions(user: User) -> Select[tuple[Submission]]:
    statement = select(Submission).options(
        selectinload(Submission.media_asset),
        selectinload(Submission.client),
        selectinload(Submission.trainer),
    )
    if user.role == UserRole.ADMIN:
        return statement
    if user.role == UserRole.CLIENT:
        return statement.where(Submission.client_id == user.id)
    if user.role == UserRole.TRAINER:
        return statement.where(Submission.trainer_id == user.id)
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
    db: AsyncSession, *, client: User, trainer_id: uuid.UUID, title: str
) -> Submission:
    trainer = await db.scalar(
        select(User)
        .join(User.trainer_profile)
        .where(User.id == trainer_id, *SELECTABLE)
    )
    if trainer is None or client.id == trainer_id:
        raise InvalidTrainer
    conversation = Conversation(client_id=client.id, trainer_id=trainer_id)
    db.add(conversation)
    await db.flush()
    submission = Submission(
        client=client,
        trainer=trainer,
        conversation_id=conversation.id,
        title=title,
        status=SubmissionStatus.DRAFT,
        media_asset=None,
    )
    db.add(submission)
    await db.flush()
    return submission


async def reserve_upload(
    db: AsyncSession, submission_id: uuid.UUID, owner_id: uuid.UUID
) -> None:
    owned = (Submission.id == submission_id, Submission.client_id == owner_id)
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
