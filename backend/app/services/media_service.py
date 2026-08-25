import uuid
from pathlib import PurePosixPath

from sqlalchemy import update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.storage import StorageClient
from app.models.media_asset import MediaAsset, MediaAssetStatus
from app.schemas.media import UploadTicket


def _build_storage_key(owner_id: uuid.UUID, asset_id: uuid.UUID, filename: str) -> str:
    """Server-owned key; the client filename never influences the path."""
    suffix = PurePosixPath(filename).suffix.lower()
    return f"media/{owner_id}/{asset_id}/source{suffix}"


async def request_upload(
    db: AsyncSession,
    storage: StorageClient,
    *,
    owner_id: uuid.UUID,
    filename: str,
    mime_type: str,
    size_bytes: int | None,
) -> UploadTicket:
    """Create a PENDING MediaAsset and mint a presigned PUT URL for it."""
    asset_id = uuid.uuid4()
    storage_key = _build_storage_key(owner_id, asset_id, filename)

    asset = MediaAsset(
        id=asset_id,
        owner_id=owner_id,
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
) -> bool:
    """Idempotently transition PENDING -> UPLOADED for a confirmed object."""
    result = await db.execute(
        update(MediaAsset)
        .where(
            MediaAsset.storage_key == storage_key,
            MediaAsset.status == MediaAssetStatus.PENDING,
        )
        .values(status=MediaAssetStatus.UPLOADED, size_bytes=size_bytes)
    )
    return result.rowcount > 0
