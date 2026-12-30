import uuid

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.realtime import RealtimePublisher
from app.models.conversation import Conversation
from app.models.media_asset import MediaAsset, MediaAssetStatus
from app.models.message import Message, MessageType
from app.models.notification import NotificationType
from app.models.submission import Submission
from app.models.user import User, UserRole
from app.schemas.realtime import message_created_event
from app.services import notification_service


class ConversationNotFound(Exception):
    pass


async def _get_conversation(
    db: AsyncSession, user: User, conversation_id: uuid.UUID
) -> Conversation:
    statement = select(Conversation).where(Conversation.id == conversation_id)
    if user.role != UserRole.ADMIN:
        statement = statement.where(
            (Conversation.member_id == user.id) | (Conversation.coach_id == user.id)
        )
    conversation = await db.scalar(statement)
    if conversation is None:
        raise ConversationNotFound
    return conversation


async def list_messages(
    db: AsyncSession,
    user: User,
    conversation_id: uuid.UUID,
    *,
    limit: int,
    offset: int,
) -> list[Message]:
    await _get_conversation(db, user, conversation_id)
    result = await db.scalars(
        select(Message)
        .where(Message.conversation_id == conversation_id)
        .order_by(Message.created_at, Message.id)
        .limit(limit)
        .offset(offset)
    )
    return list(result)


async def add_message(
    db: AsyncSession,
    conversation: Conversation,
    type: MessageType,
    *,
    sender_id: uuid.UUID | None = None,
    content: str | None = None,
    media_asset_id: uuid.UUID | None = None,
    review_id: uuid.UUID | None = None,
) -> Message:
    message = Message(
        conversation=conversation,
        sender_id=sender_id,
        type=type,
        content=content,
        media_asset_id=media_asset_id,
        review_id=review_id,
    )
    db.add(message)
    await db.flush()
    return message


async def post_text(
    db: AsyncSession, user: User, conversation_id: uuid.UUID, content: str
) -> Message:
    conversation = await _get_conversation(db, user, conversation_id)
    message = await add_message(
        db, conversation, MessageType.TEXT, sender_id=user.id, content=content
    )
    submission_id = await db.scalar(
        select(Submission.id).where(Submission.conversation_id == conversation_id)
    )
    if submission_id is not None:  # None: the chat of a claim that was given back.
        for user_id in {conversation.member_id, conversation.coach_id} - {user.id, None}:
            await notification_service.add(
                db,
                user_id,
                NotificationType.MESSAGE,
                actor_id=user.id,
                submission_id=submission_id,
            )
    return message


async def notify(realtime: RealtimePublisher, message: Message) -> None:
    """Call after commit, or a client may refetch before the row is visible."""
    event = message_created_event(message)
    for user_id in {message.conversation.member_id, message.conversation.coach_id}:
        if user_id is not None:  # No coach yet: the clip is in the feed.
            await realtime.publish(user_id, event)


async def get_conversation_for_submission(
    db: AsyncSession, submission_id: uuid.UUID
) -> Conversation | None:
    return await db.scalar(
        select(Conversation)
        .join(Submission, Submission.conversation_id == Conversation.id)
        .where(Submission.id == submission_id)
    )


async def announce_media(db: AsyncSession, asset: MediaAsset) -> Message | None:
    """Write the chat entry and notifications for a terminal media state, in the caller's transaction."""
    if asset.submission_id is None or asset.status not in (
        MediaAssetStatus.READY,
        MediaAssetStatus.FAILED,
    ):
        return None
    conversation = await get_conversation_for_submission(db, asset.submission_id)
    if conversation is None:
        return None
    ready = asset.status == MediaAssetStatus.READY
    await notification_service.add(
        db,
        conversation.member_id,
        NotificationType.CLIP_READY if ready else NotificationType.CLIP_FAILED,
        submission_id=asset.submission_id,
    )
    if ready:
        if conversation.coach_id is not None:
            await notification_service.add(
                db,
                conversation.coach_id,
                NotificationType.CLIP_RECEIVED,
                actor_id=conversation.member_id,
                submission_id=asset.submission_id,
            )
        return await add_message(
            db,
            conversation,
            MessageType.MEDIA_SUBMISSION,
            sender_id=conversation.member_id,
            media_asset_id=asset.id,
        )
    return await add_message(
        db, conversation, MessageType.SYSTEM, content="Video processing failed."
    )
