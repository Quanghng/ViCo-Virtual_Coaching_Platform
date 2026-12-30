import uuid
from typing import Annotated

import redis.asyncio as redis
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import (
    RequireRole,
    enforce_rate_limit,
    get_current_user,
    get_realtime,
    get_redis,
    get_storage,
)
from app.core.config import settings
from app.core.realtime import RealtimePublisher
from app.core.storage import StorageClient
from app.db.session import get_db
from app.models.social import Comment
from app.models.submission import Sport, Submission, SubmissionStatus
from app.models.user import User, UserRole
from app.schemas.feed import FeedItem
from app.schemas.social import CommentAuthor, CommentCreate, CommentRead
from app.schemas.submission import SubmissionRead
from app.services import (
    avatar_service,
    feed_service,
    message_service,
    playback_service,
    social_service,
)
from app.services.coach_service import CoachNotApproved
from app.services.submission_service import SubmissionNotFound

router = APIRouter(prefix="/feed", tags=["feed"])


_NOT_FOUND = HTTPException(status_code=404, detail="Submission not found")


async def feed_items(
    db: AsyncSession, storage: StorageClient, viewer: User, submissions: list[Submission]
) -> list[FeedItem]:
    playable = [
        (submission, submission.media_asset)
        for submission in submissions
        if submission.media_asset
        and playback_service.has_managed_artifacts(submission.media_asset)
    ]
    if not playable:
        return []
    counts = await social_service.clip_counts(db, viewer, [clip.id for clip, _ in playable])
    avatars = await avatar_service.sign(storage, [clip.member for clip, _ in playable])
    return [
        FeedItem(
            submission_id=clip.id,
            media_asset_id=asset.id,
            member_id=clip.member_id,
            member_name=clip.member_name,
            member_avatar_url=avatars[clip.member.avatar_key],
            coach_id=clip.coach_id,
            coach_name=clip.coach_name,
            title=clip.title,
            sport=clip.sport,
            is_public=clip.is_public,
            is_review_public=clip.is_review_public and clip.status == SubmissionStatus.REVIEWED,
            status=clip.status,
            created_at=clip.created_at,
            duration_seconds=asset.duration_seconds,
            thumbnail_url=await storage.create_presigned_get(
                asset.thumbnail_key, playback_service.PLAYBACK_TTL_SECONDS
            )
            if asset.thumbnail_key
            else None,
            helpful_count=counts[clip.id].helpful,
            is_helpful=counts[clip.id].is_helpful,
            comment_count=counts[clip.id].comments,
        )
        for clip, asset in playable
    ]


@router.get("", response_model=list[FeedItem])
async def list_feed(
    response: Response,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
    storage: Annotated[StorageClient, Depends(get_storage)],
    waiting: bool = False,
    person_id: uuid.UUID | None = None,
    following: bool = False,
    sport: Sport | None = None,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[FeedItem]:
    response.headers["Cache-Control"] = "no-store"
    submissions = await feed_service.list_feed(
        db,
        current_user,
        waiting=waiting,
        person_id=person_id,
        following=following,
        sport=sport,
        limit=limit,
        offset=offset,
    )
    return await feed_items(db, storage, current_user, submissions)


@router.get("/{submission_id}", response_model=FeedItem)
async def read_clip(
    submission_id: uuid.UUID,
    response: Response,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
    storage: Annotated[StorageClient, Depends(get_storage)],
) -> FeedItem:
    response.headers["Cache-Control"] = "no-store"
    try:
        clip = await feed_service.get_clip(db, current_user, submission_id)
    except SubmissionNotFound as exc:
        raise _NOT_FOUND from exc
    items = await feed_items(db, storage, current_user, [clip])
    if not items:
        raise _NOT_FOUND
    return items[0]


@router.put("/{submission_id}/helpful", status_code=204)
@router.delete("/{submission_id}/helpful", status_code=204)
async def vote_clip(
    submission_id: uuid.UUID,
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
) -> None:
    try:
        await social_service.vote_clip(
            db, current_user, submission_id, helpful=request.method == "PUT"
        )
    except SubmissionNotFound as exc:
        raise _NOT_FOUND from exc


@router.get("/{submission_id}/comments", response_model=list[CommentRead])
async def list_comments(
    submission_id: uuid.UUID,
    response: Response,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
    storage: Annotated[StorageClient, Depends(get_storage)],
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[CommentRead]:
    """`limit` and `offset` count top-level comments; replies come with theirs."""
    response.headers["Cache-Control"] = "no-store"
    try:
        comments = await social_service.list_comments(
            db, current_user, submission_id, limit=limit, offset=offset
        )
    except SubmissionNotFound as exc:
        raise _NOT_FOUND from exc
    replies = {
        comment.id: [reply for reply in comment.replies if reply.author.is_active]
        for comment in comments
    }
    shown = [*comments, *(reply for group in replies.values() for reply in group)]
    votes = await social_service.comment_votes(db, current_user, [item.id for item in shown])
    avatars = await avatar_service.sign(storage, [item.author for item in shown])

    def read(comment: Comment) -> CommentRead:
        author = comment.author
        count, voted = votes.get(comment.id, (0, False))
        hidden = author.role == UserRole.COACH and not author.is_approved_coach
        return CommentRead(
            id=comment.id,
            author=CommentAuthor(
                id=author.id,
                full_name=author.full_name,
                role=None if hidden else author.role,
                avatar_url=avatars[author.avatar_key],
            ),
            content=comment.content,
            created_at=comment.created_at,
            helpful_count=count,
            is_helpful=voted,
            replies=[read(reply) for reply in replies.get(comment.id, [])],
        )

    return [read(comment) for comment in comments]


@router.post("/{submission_id}/comments", status_code=204)
async def add_comment(
    submission_id: uuid.UUID,
    payload: CommentCreate,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
    limiter: Annotated[redis.Redis, Depends(get_redis)],
) -> None:
    await enforce_rate_limit(
        limiter, f"comment:{current_user.id}", settings.RATE_LIMIT_SOCIAL_PER_USER, 60 * 60
    )
    try:
        await social_service.add_comment(
            db, current_user, submission_id, payload.content, payload.parent_id
        )
    except SubmissionNotFound as exc:
        raise _NOT_FOUND from exc
    except social_service.CommentNotFound as exc:
        raise HTTPException(status_code=404, detail="Comment not found") from exc


@router.post("/{submission_id}/claim", response_model=SubmissionRead)
async def claim(
    submission_id: uuid.UUID,
    current_user: Annotated[User, Depends(RequireRole(UserRole.COACH))],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
    realtime: Annotated[RealtimePublisher, Depends(get_realtime)],
) -> Submission:
    try:
        submission, message = await feed_service.claim(db, current_user, submission_id)
    except CoachNotApproved as exc:
        raise HTTPException(status_code=403, detail="An approved coach is required") from exc
    except SubmissionNotFound as exc:
        raise HTTPException(status_code=404, detail="Submission not found") from exc
    await db.commit()
    await message_service.notify(realtime, message)
    return submission


@router.delete("/{submission_id}/claim", status_code=204)
async def release(
    submission_id: uuid.UUID,
    current_user: Annotated[User, Depends(RequireRole(UserRole.COACH))],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
    realtime: Annotated[RealtimePublisher, Depends(get_realtime)],
) -> None:
    try:
        message = await feed_service.release(db, current_user, submission_id)
    except SubmissionNotFound as exc:
        raise HTTPException(status_code=404, detail="Submission not found") from exc
    await db.commit()
    await message_service.notify(realtime, message)
