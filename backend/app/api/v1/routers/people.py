import uuid
from typing import Annotated

import redis.asyncio as redis
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import enforce_rate_limit, get_current_user, get_redis, get_storage
from app.api.v1.routers.feed import feed_items
from app.core.config import settings
from app.core.storage import StorageClient
from app.db.session import get_db
from app.models.user import User
from app.schemas.feed import FeedItem
from app.schemas.person import PersonRead
from app.schemas.social import ThanksRead, ThanksWrite
from app.services import avatar_service, person_service, social_service

router = APIRouter(prefix="/people", tags=["people"])


@router.get("/{person_id}", response_model=PersonRead)
async def read_person(
    person_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
    storage: Annotated[StorageClient, Depends(get_storage)],
) -> PersonRead:
    """A member's or coach's profile. Their clips come from the feed's `person_id` filter."""
    try:
        person = await person_service.get_person(db, current_user, person_id)
    except person_service.PersonNotFound as exc:
        raise HTTPException(status_code=404, detail="Person not found") from exc
    numbers = await person_service.get_numbers(db, person)
    avatars = await avatar_service.sign(storage, [person])
    return PersonRead.model_validate(person).model_copy(
        update={"numbers": numbers, "avatar_url": avatars[person.avatar_key]}
    )


@router.put("/{person_id}/follow", status_code=204)
@router.delete("/{person_id}/follow", status_code=204)
async def follow(
    person_id: uuid.UUID,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
    limiter: Annotated[redis.Redis, Depends(get_redis)],
) -> None:
    on = request.method == "PUT"
    if on:  # Unfollowing always works.
        await enforce_rate_limit(
            limiter, f"follow:{current_user.id}", settings.RATE_LIMIT_SOCIAL_PER_USER, 60 * 60
        )
    try:
        await social_service.follow(db, current_user, person_id, on=on)
    except person_service.PersonNotFound as exc:
        raise HTTPException(status_code=404, detail="Person not found") from exc
    except social_service.CannotFollowSelf as exc:
        raise HTTPException(status_code=422, detail="You cannot follow yourself") from exc


@router.get("/{person_id}/progress", response_model=list[FeedItem])
async def read_progress(
    person_id: uuid.UUID,
    response: Response,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
    storage: Annotated[StorageClient, Depends(get_storage)],
) -> list[FeedItem]:
    """The member's pinned clips, before and after, or an empty list."""
    response.headers["Cache-Control"] = "no-store"
    clips = await social_service.get_progress(db, current_user, person_id)
    items = await feed_items(db, storage, current_user, clips)
    return items if len(items) == 2 else []


@router.get("/{person_id}/thanks", response_model=list[ThanksRead])
async def list_thanks(
    person_id: uuid.UUID,
    response: Response,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
    storage: Annotated[StorageClient, Depends(get_storage)],
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[ThanksRead]:
    response.headers["Cache-Control"] = "no-store"
    try:
        thanks = await social_service.list_thanks(
            db, current_user, person_id, limit=limit, offset=offset
        )
    except person_service.PersonNotFound as exc:
        raise HTTPException(status_code=404, detail="Person not found") from exc
    avatars = await avatar_service.sign(storage, [item.author for item in thanks])
    return [
        ThanksRead(
            author_id=item.author_id,
            author_name=item.author.full_name,
            author_avatar_url=avatars[item.author.avatar_key],
            content=item.content,
            created_at=item.created_at,
        )
        for item in thanks
    ]


@router.put("/{person_id}/thanks", status_code=204)
async def thank(
    person_id: uuid.UUID,
    payload: ThanksWrite,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
    limiter: Annotated[redis.Redis, Depends(get_redis)],
) -> None:
    await enforce_rate_limit(
        limiter, f"thanks:{current_user.id}", settings.RATE_LIMIT_SOCIAL_PER_USER, 60 * 60
    )
    try:
        await social_service.thank(db, current_user, person_id, payload.content)
    except person_service.PersonNotFound as exc:
        raise HTTPException(status_code=404, detail="Person not found") from exc
    except social_service.CannotThank as exc:
        raise HTTPException(
            status_code=403, detail="Only members this coach gave feedback to can thank them"
        ) from exc


@router.delete("/{person_id}/thanks/{author_id}", status_code=204)
async def delete_thanks(
    person_id: uuid.UUID,
    author_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
) -> None:
    try:
        await social_service.delete_thanks(db, current_user, person_id, author_id)
    except social_service.ThanksNotFound as exc:
        raise HTTPException(status_code=404, detail="Thank-you not found") from exc
