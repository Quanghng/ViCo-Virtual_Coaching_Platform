import uuid
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import RequireRole, get_current_user, get_realtime, get_storage
from app.core.realtime import RealtimePublisher
from app.core.storage import StorageClient
from app.db.session import get_db
from app.models.submission import Submission
from app.models.user import User, UserRole
from app.schemas.feed import FeedItem
from app.schemas.submission import SubmissionRead
from app.services import feed_service, message_service, playback_service
from app.services.coach_service import CoachNotApproved
from app.services.submission_service import SubmissionNotFound

router = APIRouter(prefix="/feed", tags=["feed"])


@router.get("", response_model=list[FeedItem], dependencies=[Depends(get_current_user)])
async def list_feed(
    response: Response,
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
    storage: Annotated[StorageClient, Depends(get_storage)],
    waiting: bool = False,
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[FeedItem]:
    response.headers["Cache-Control"] = "no-store"
    items = []
    for submission in await feed_service.list_feed(
        db, waiting=waiting, limit=limit, offset=offset
    ):
        asset = submission.media_asset
        if asset is None or not playback_service.has_managed_artifacts(asset):
            continue
        items.append(
            FeedItem(
                submission_id=submission.id,
                media_asset_id=asset.id,
                member_id=submission.member_id,
                member_name=submission.member_name,
                coach_id=submission.coach_id,
                coach_name=submission.coach_name,
                title=submission.title,
                status=submission.status,
                created_at=submission.created_at,
                duration_seconds=asset.duration_seconds,
                thumbnail_url=await storage.create_presigned_get(
                    asset.thumbnail_key, playback_service.PLAYBACK_TTL_SECONDS
                )
                if asset.thumbnail_key
                else None,
            )
        )
    return items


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
