from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import RequireRole, get_storage
from app.core.config import settings
from app.core.storage import StorageClient
from app.db.session import get_db
from app.models.user import User, UserRole
from app.schemas.media import UploadRequest, UploadTicket
from app.services import media_service

router = APIRouter(prefix="/media", tags=["media"])


@router.post(
    "/request-upload",
    response_model=UploadTicket,
    status_code=status.HTTP_201_CREATED,
)
async def request_upload(
    payload: UploadRequest,
    current_user: User = Depends(RequireRole(UserRole.CLIENT, UserRole.ADMIN)),
    db: AsyncSession = Depends(get_db),
    storage: StorageClient = Depends(get_storage),
) -> UploadTicket:
    """Create a PENDING MediaAsset and return a presigned PUT URL.

    The browser uploads bytes directly to storage; media never transits FastAPI.
    """
    if not any(
        payload.mime_type.startswith(prefix)
        for prefix in settings.ALLOWED_UPLOAD_MIME_PREFIXES
    ):
        raise HTTPException(
            status_code=status.HTTP_415_UNSUPPORTED_MEDIA_TYPE,
            detail="Unsupported media type",
        )

    if payload.size_bytes is not None and payload.size_bytes > settings.MAX_UPLOAD_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"File exceeds maximum of {settings.MAX_UPLOAD_BYTES} bytes",
        )

    return await media_service.request_upload(
        db,
        storage,
        owner_id=current_user.id,
        filename=payload.filename,
        mime_type=payload.mime_type,
        size_bytes=payload.size_bytes,
    )
