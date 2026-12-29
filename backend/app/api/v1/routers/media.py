import uuid
from typing import Annotated

import redis.asyncio as redis
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import RedirectResponse
from sqlalchemy.ext.asyncio import AsyncSession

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
from app.schemas.media import PlaybackTicket, UploadRequest, UploadTicket
from app.services import media_service, playback_service, submission_service

router = APIRouter(prefix="/media", tags=["media"])

_UPLOAD_WINDOW_SECONDS = 60 * 60


@router.post(
    "/request-upload",
    response_model=UploadTicket,
    status_code=status.HTTP_201_CREATED,
)
async def request_upload(
    payload: UploadRequest,
    current_user: User = Depends(RequireRole(UserRole.MEMBER, UserRole.ADMIN)),
    db: AsyncSession = Depends(get_db, scope="function"),
    storage: StorageClient = Depends(get_storage),
    limiter: redis.Redis = Depends(get_redis),
) -> UploadTicket:
    """Create a PENDING MediaAsset and return a presigned PUT URL.

    The browser uploads bytes directly to storage; media never transits FastAPI.
    """
    await enforce_rate_limit(
        limiter,
        f"upload:{current_user.id}",
        settings.RATE_LIMIT_UPLOADS_PER_USER,
        _UPLOAD_WINDOW_SECONDS,
    )
    if not any(
        payload.mime_type.startswith(prefix)
        for prefix in settings.ALLOWED_UPLOAD_MIME_PREFIXES
    ):
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Unsupported media type",
        )

    if payload.size_bytes > settings.MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"File exceeds maximum of {settings.MAX_UPLOAD_BYTES} bytes",
        )

    try:
        return await media_service.request_upload(
            db,
            storage,
            owner_id=current_user.id,
            filename=payload.filename,
            mime_type=payload.mime_type,
            size_bytes=payload.size_bytes,
            submission_id=payload.submission_id,
        )
    except media_service.QuotaExceeded as exc:
        raise HTTPException(status_code=413, detail="Storage quota exceeded") from exc
    except submission_service.SubmissionNotFound as exc:
        raise HTTPException(status_code=404, detail="Submission not found") from exc
    except submission_service.SubmissionConflict as exc:
        raise HTTPException(status_code=409, detail="Submission already has an upload") from exc


@router.get("/{asset_id}/play", response_model=PlaybackTicket)
async def play_media(
    asset_id: uuid.UUID,
    request: Request,
    response: Response,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
    storage: Annotated[StorageClient, Depends(get_storage)],
) -> PlaybackTicket:
    """The player must replace relative segment URIs using segment_url_template."""
    response.headers["Cache-Control"] = "no-store"
    try:
        asset = await playback_service.get_playable_asset(db, current_user, asset_id)
    except playback_service.MediaNotFound as exc:
        raise HTTPException(status_code=404, detail="Media not found") from exc
    except playback_service.MediaNotReady as exc:
        raise HTTPException(status_code=409, detail="Media is not ready for playback") from exc
    expires_in = playback_service.PLAYBACK_TTL_SECONDS
    playlist_url = await storage.create_presigned_get(asset.playback_key, expires_in)
    thumbnail_url = (
        await storage.create_presigned_get(asset.thumbnail_key, expires_in)
        if asset.thumbnail_key else None
    )
    ticket = playback_service.create_segment_ticket(current_user.id, asset.id)
    segment_url = request.url_for(
        "playback_segment", asset_id=str(asset.id), segment="{segment}"
    ).include_query_params(ticket=ticket)
    return PlaybackTicket(
        asset_id=asset.id,
        playlist_url=playlist_url,
        thumbnail_url=thumbnail_url,
        segment_url_template=str(segment_url),
        expires_in=expires_in,
    )


@router.get("/{asset_id}/play/segments/{segment}", response_class=RedirectResponse)
async def playback_segment(
    asset_id: uuid.UUID,
    segment: str,
    ticket: Annotated[str, Query(min_length=1, max_length=2048)],
    db: Annotated[AsyncSession, Depends(get_db, scope="function")],
    storage: Annotated[StorageClient, Depends(get_storage)],
) -> RedirectResponse:
    headers = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}
    try:
        key, expires_in = await playback_service.resolve_segment(
            db, asset_id, segment, ticket
        )
    except playback_service.InvalidPlaybackTicket as exc:
        raise HTTPException(401, "Invalid or expired playback ticket", headers=headers) from exc
    except playback_service.MediaNotFound as exc:
        raise HTTPException(404, "Media not found", headers=headers) from exc
    except playback_service.MediaNotReady as exc:
        raise HTTPException(409, "Media is not ready for playback", headers=headers) from exc
    url = await storage.create_presigned_get(key, expires_in)
    return RedirectResponse(url, status_code=307, headers=headers)
