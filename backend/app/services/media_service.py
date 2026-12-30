import uuid
from datetime import datetime, timedelta, timezone
from pathlib import PurePosixPath
from typing import Any

from sqlalchemy import ColumnElement, and_, func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.storage import StorageClient
from app.models.media_asset import MediaAsset, MediaAssetStatus, MediaFailureReason
from app.models.user import User
from app.schemas.media import UploadTicket
from app.services import submission_service


class QuotaExceeded(Exception):
    pass


async def _check_quota(db: AsyncSession, owner_id: uuid.UUID, size_bytes: int | None) -> None:
    # Row lock serialises concurrent requests from one user so both cannot pass the check.
    await db.execute(select(User.id).where(User.id == owner_id).with_for_update())
    # A PENDING asset whose presigned URL has expired can no longer be uploaded.
    reservation_cutoff = func.now() - timedelta(
        seconds=settings.PRESIGNED_UPLOAD_EXPIRE_SECONDS
    )
    used = await db.scalar(
        select(func.coalesce(func.sum(MediaAsset.size_bytes), 0)).where(
            MediaAsset.owner_id == owner_id,
            MediaAsset.status != MediaAssetStatus.FAILED,
            or_(
                MediaAsset.status != MediaAssetStatus.PENDING,
                MediaAsset.created_at > reservation_cutoff,
            ),
        )
    )
    if used + (size_bytes or 0) > settings.USER_STORAGE_QUOTA_BYTES:
        raise QuotaExceeded


def _build_storage_key(owner_id: uuid.UUID, asset_id: uuid.UUID, filename: str) -> str:
    """Server-owned key; the client filename never influences the path."""
    suffix = PurePosixPath(filename).suffix.lower()
    return f"media/{owner_id}/{asset_id}/source{suffix}"


async def _guarded_transition(
    db: AsyncSession,
    *,
    where: tuple[ColumnElement[bool], ...],
    values: dict[str, Any],
) -> MediaAsset | None:
    """Conditional UPDATE ... RETURNING; None means the guard rejected a replay."""
    result = await db.execute(
        update(MediaAsset)
        .where(*where)
        .values(**values)
        .returning(MediaAsset)
        .execution_options(synchronize_session=False)
    )
    asset = result.scalars().first()
    if asset is not None:
        await submission_service.sync_media_status(db, asset)
    return asset


async def request_upload(
    db: AsyncSession,
    storage: StorageClient,
    *,
    owner_id: uuid.UUID,
    filename: str,
    mime_type: str,
    size_bytes: int | None,
    submission_id: uuid.UUID | None = None,
) -> UploadTicket:
    """Create a PENDING MediaAsset and mint a presigned PUT URL for it."""
    await _check_quota(db, owner_id, size_bytes)
    if submission_id is not None:
        await submission_service.reserve_upload(db, submission_id, owner_id)
    asset_id = uuid.uuid4()
    storage_key = _build_storage_key(owner_id, asset_id, filename)

    asset = MediaAsset(
        id=asset_id,
        owner_id=owner_id,
        submission_id=submission_id,
        storage_key=storage_key,
        original_filename=filename,
        mime_type=mime_type,
        size_bytes=size_bytes,
        status=MediaAssetStatus.PENDING,
    )
    db.add(asset)
    await db.flush()

    upload_url = await storage.create_presigned_put(
        storage_key,
        mime_type,
        settings.PRESIGNED_UPLOAD_EXPIRE_SECONDS,
    )

    return UploadTicket(
        asset_id=asset_id,
        upload_url=upload_url,
        storage_key=storage_key,
        required_headers={"Content-Type": mime_type},
        expires_in=settings.PRESIGNED_UPLOAD_EXPIRE_SECONDS,
    )


async def mark_uploaded(
    db: AsyncSession,
    *,
    storage_key: str,
    size_bytes: int | None,
) -> MediaAsset | None:
    """PENDING -> UPLOADED for a confirmed object.

    An UPLOADED asset matches again so a retried webhook re-publishes
    media.uploaded when the first publish failed after commit; downstream
    guards make the duplicate harmless.
    """
    return await _guarded_transition(
        db,
        where=(
            MediaAsset.storage_key == storage_key,
            MediaAsset.status.in_(
                (MediaAssetStatus.PENDING, MediaAssetStatus.UPLOADED)
            ),
        ),
        values={"status": MediaAssetStatus.UPLOADED, "size_bytes": size_bytes},
    )


async def is_known_source(db: AsyncSession, storage_key: str) -> bool:
    return await db.scalar(
        select(MediaAsset.id).where(MediaAsset.storage_key == storage_key)
    ) is not None


async def reject_upload(
    db: AsyncSession,
    *,
    storage_key: str,
    detail: str,
) -> MediaAsset | None:
    """Fail an upload the webhook refused (e.g. over the size limit)."""
    return await _guarded_transition(
        db,
        where=(
            MediaAsset.storage_key == storage_key,
            MediaAsset.status.in_(
                (MediaAssetStatus.PENDING, MediaAssetStatus.UPLOADED)
            ),
        ),
        values={
            "status": MediaAssetStatus.FAILED,
            # Same reason the worker uses for oversized sources.
            "failure_reason": MediaFailureReason.TRANSCODE_FAILED,
            "failure_detail": detail,
            "processed_at": datetime.now(timezone.utc),
        },
    )


async def mark_transcoding(
    db: AsyncSession,
    *,
    asset_id: uuid.UUID,
) -> MediaAsset | None:
    """UPLOADED -> TRANSCODING, driven by the worker's media.processing event."""
    return await _guarded_transition(
        db,
        where=(
            MediaAsset.id == asset_id,
            MediaAsset.status == MediaAssetStatus.UPLOADED,
        ),
        values={"status": MediaAssetStatus.TRANSCODING},
    )


async def mark_ready(
    db: AsyncSession,
    *,
    asset_id: uuid.UUID,
    playback_key: str,
    thumbnail_key: str,
    duration_seconds: float,
) -> MediaAsset | None:
    """Record transcode artifacts; tolerates a missed media.processing event."""
    return await _guarded_transition(
        db,
        where=(
            MediaAsset.id == asset_id,
            MediaAsset.status.in_(
                (MediaAssetStatus.UPLOADED, MediaAssetStatus.TRANSCODING)
            ),
        ),
        values={
            "status": MediaAssetStatus.READY,
            "playback_key": playback_key,
            "thumbnail_key": thumbnail_key,
            "duration_seconds": duration_seconds,
            "failure_reason": None,
            "failure_detail": None,
            "processed_at": datetime.now(timezone.utc),
        },
    )


async def mark_failed(
    db: AsyncSession,
    *,
    asset_id: uuid.UUID,
    reason: MediaFailureReason,
    detail: str | None,
) -> MediaAsset | None:
    """Terminal failure; a late event can never clobber an already-READY asset."""
    return await _guarded_transition(
        db,
        where=(
            MediaAsset.id == asset_id,
            MediaAsset.status.not_in(
                (MediaAssetStatus.READY, MediaAssetStatus.FAILED)
            ),
        ),
        values={
            "status": MediaAssetStatus.FAILED,
            "failure_reason": reason,
            "failure_detail": detail,
            "processed_at": datetime.now(timezone.utc),
        },
    )


async def fail_stuck(db: AsyncSession) -> list[MediaAsset]:
    """Fail assets left in UPLOADED/TRANSCODING past their MEDIA_STUCK_* threshold.

    Each asset gets its own guarded UPDATE that rechecks status and age, so a
    late media.transcoded either wins first (guard skips it here) or finds the
    asset FAILED and is ignored by mark_ready's guard.
    """

    def idle(status: MediaAssetStatus, seconds: int) -> ColumnElement[bool]:
        return and_(
            MediaAsset.status == status,
            MediaAsset.updated_at < func.now() - timedelta(seconds=seconds),
        )

    stuck = (
        or_(
            idle(MediaAssetStatus.UPLOADED, settings.MEDIA_STUCK_UPLOADED_AFTER_SECONDS),
            idle(
                MediaAssetStatus.TRANSCODING,
                settings.MEDIA_STUCK_TRANSCODING_AFTER_SECONDS,
            ),
        ),
    )
    failed = []
    for asset_id in (await db.scalars(select(MediaAsset.id).where(*stuck))).all():
        asset = await _guarded_transition(
            db,
            where=(MediaAsset.id == asset_id, *stuck),
            values={
                "status": MediaAssetStatus.FAILED,
                "failure_reason": MediaFailureReason.PROCESSING_TIMEOUT,
                "failure_detail": "Processing timed out",
                "processed_at": datetime.now(timezone.utc),
            },
        )
        if asset is not None:
            failed.append(asset)
    return failed
