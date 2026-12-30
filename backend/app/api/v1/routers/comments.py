import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.db.session import get_db
from app.models.user import User
from app.services import social_service

router = APIRouter(prefix="/comments", tags=["comments"])

_NOT_FOUND = HTTPException(status_code=404, detail="Comment not found")


@router.delete("/{comment_id}", status_code=204)
async def delete_comment(
    comment_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
) -> None:
    try:
        await social_service.delete_comment(db, current_user, comment_id)
    except social_service.CommentNotFound as exc:
        raise _NOT_FOUND from exc


@router.put("/{comment_id}/helpful", status_code=204)
@router.delete("/{comment_id}/helpful", status_code=204)
async def vote_comment(
    comment_id: uuid.UUID,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
) -> None:
    try:
        await social_service.vote_comment(
            db, current_user, comment_id, helpful=request.method == "PUT"
        )
    except social_service.CommentNotFound as exc:
        raise _NOT_FOUND from exc
