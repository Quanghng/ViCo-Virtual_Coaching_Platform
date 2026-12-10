import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_realtime
from app.core.realtime import RealtimePublisher
from app.db.session import get_db
from app.models.message import Message
from app.models.user import User
from app.schemas.message import MessageCreate, MessageRead
from app.services import message_service

router = APIRouter(prefix="/conversations", tags=["conversations"])

_NOT_FOUND = HTTPException(status_code=404, detail="Conversation not found")


@router.get("/{conversation_id}/messages", response_model=list[MessageRead])
async def list_messages(
    conversation_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
    # shortcut: oldest-first offset paging, so the UI sees only the first page
    # of a long chat; switch to a created_at cursor when threads pass the limit.
    limit: Annotated[int, Query(ge=1, le=200)] = 100,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[Message]:
    try:
        return await message_service.list_messages(
            db, current_user, conversation_id, limit=limit, offset=offset
        )
    except message_service.ConversationNotFound as exc:
        raise _NOT_FOUND from exc


@router.post(
    "/{conversation_id}/messages",
    response_model=MessageRead,
    status_code=status.HTTP_201_CREATED,
)
async def post_message(
    conversation_id: uuid.UUID,
    payload: MessageCreate,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
    realtime: Annotated[RealtimePublisher, Depends(get_realtime)],
) -> Message:
    try:
        message = await message_service.post_text(
            db, current_user, conversation_id, payload.content
        )
    except message_service.ConversationNotFound as exc:
        raise _NOT_FOUND from exc
    await db.commit()
    await message_service.notify(realtime, message)
    return message
