from typing import Annotated

import redis.asyncio as redis
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import (
    RequireRole,
    enforce_rate_limit,
    get_current_user,
    get_redis,
    get_storage,
)
from app.core.config import settings
from app.core.storage import StorageClient
from app.db.session import get_db
from app.models.user import User, UserRole
from app.schemas.auth import CurrentUserRead, UserAdminRead, UserRead
from app.schemas.avatar import AvatarSet, AvatarTicket, AvatarUploadRequest
from app.schemas.feed import ProgressSet
from app.services import avatar_service, social_service
from app.services.submission_service import SubmissionNotFound

router = APIRouter(prefix="/users", tags=["users"])


@router.get("/me", response_model=CurrentUserRead)
async def read_current_user(
    current_user: User = Depends(get_current_user),
    storage: StorageClient = Depends(get_storage),
) -> CurrentUserRead:
    """Return the currently authenticated user."""
    avatars = await avatar_service.sign(storage, [current_user])
    return CurrentUserRead.model_validate(current_user).model_copy(
        update={"avatar_url": avatars[current_user.avatar_key]}
    )


@router.post("/me/avatar", response_model=AvatarTicket, status_code=201)
async def request_avatar_upload(
    payload: AvatarUploadRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    storage: Annotated[StorageClient, Depends(get_storage)],
    limiter: Annotated[redis.Redis, Depends(get_redis)],
) -> AvatarTicket:
    """A presigned PUT for a JPEG of exactly `size_bytes`; `PUT /me/avatar` then puts it to use."""
    await enforce_rate_limit(
        limiter, f"avatar:{current_user.id}", settings.RATE_LIMIT_UPLOADS_PER_USER, 60 * 60
    )
    return await avatar_service.request_upload(storage, current_user, payload.size_bytes)


@router.put("/me/avatar", status_code=204)
async def set_avatar(
    payload: AvatarSet,
    current_user: Annotated[User, Depends(get_current_user)],
    # The same session that loaded `current_user`; it commits the change.
    _: Annotated[AsyncSession, Depends(get_db, scope="function")],
    storage: Annotated[StorageClient, Depends(get_storage)],
) -> None:
    try:
        await avatar_service.set_avatar(storage, current_user, payload.avatar_id)
    except avatar_service.AvatarNotUploaded as exc:
        raise HTTPException(status_code=409, detail="The photo has not been uploaded") from exc


@router.delete("/me/avatar", status_code=204)
async def remove_avatar(
    current_user: Annotated[User, Depends(get_current_user)],
    _: Annotated[AsyncSession, Depends(get_db, scope="function")],
    storage: Annotated[StorageClient, Depends(get_storage)],
) -> None:
    await avatar_service.remove_avatar(storage, current_user)


@router.put("/me/progress", status_code=204)
async def pin_progress(
    payload: ProgressSet,
    current_user: Annotated[User, Depends(RequireRole(UserRole.MEMBER))],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
) -> None:
    """Pin two of the member's public clips, before and after, to their profile."""
    if payload.before_id == payload.after_id:
        raise HTTPException(status_code=422, detail="Choose two different clips")
    try:
        await social_service.pin_progress(db, current_user, payload.before_id, payload.after_id)
    except SubmissionNotFound as exc:
        raise HTTPException(status_code=404, detail="Submission not found") from exc


@router.delete("/me/progress", status_code=204)
async def unpin_progress(
    current_user: Annotated[User, Depends(RequireRole(UserRole.MEMBER))],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
) -> None:
    await social_service.unpin_progress(db, current_user)


@router.get("/coach-area", response_model=UserRead)
async def coach_only(
    current_user: User = Depends(RequireRole(UserRole.COACH, UserRole.ADMIN)),
) -> User:
    """Example endpoint restricted to COACH (or ADMIN) roles."""
    return current_user


@router.get("", response_model=list[UserAdminRead])
async def list_users(
    _: User = Depends(RequireRole(UserRole.ADMIN)),
    db: AsyncSession = Depends(get_db, scope="function"),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
) -> list[User]:
    """Admin board: every account, oldest first."""
    result = await db.scalars(
        select(User)
        .options(selectinload(User.coach_profile))
        .order_by(User.created_at, User.id)
        .limit(limit)
        .offset(offset)
    )
    return list(result)
