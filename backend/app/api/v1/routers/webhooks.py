import hmac
import logging
from typing import Annotated, Any
from urllib.parse import unquote_plus

from fastapi import APIRouter, Body, Depends, Header, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_storage
from app.core.config import settings
from app.core.storage import StorageClient
from app.db.session import get_db
from app.services import media_service

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/webhooks", tags=["webhooks"])


def _verify_token(authorization: str | None, token_header: str | None) -> None:
    # MinIO sends its notification auth token as `Authorization: Bearer <token>`.
    presented = token_header
    if not presented and authorization:
        scheme, _, value = authorization.partition(" ")
        if scheme.lower() == "bearer":
            presented = value

    expected = settings.STORAGE_WEBHOOK_TOKEN
    if not presented or not hmac.compare_digest(presented, expected):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid webhook token",
        )


def _extract_keys(payload: dict[str, Any]) -> list[str]:
    """Pull URL-decoded object keys from a MinIO/S3 ObjectCreated notification."""
    keys: list[str] = []
    for record in payload.get("Records", []):
        event_name = record.get("eventName", "")
        if not event_name.startswith("s3:ObjectCreated"):
            continue
        raw_key = record.get("s3", {}).get("object", {}).get("key")
        if raw_key:
            keys.append(unquote_plus(raw_key))
    return keys


@router.post("/storage", status_code=status.HTTP_200_OK)
async def storage_webhook(
    payload: Annotated[dict[str, Any], Body()],
    authorization: Annotated[str | None, Header()] = None,
    x_storage_webhook_token: Annotated[str | None, Header()] = None,
    db: AsyncSession = Depends(get_db),
    storage: StorageClient = Depends(get_storage),
) -> dict[str, int]:
    """Receive MinIO ObjectCreated events and mark assets UPLOADED.

    Verified by shared secret; each key is confirmed via head_object before any
    state change, and the PENDING -> UPLOADED transition is idempotent.
    """
    _verify_token(authorization, x_storage_webhook_token)

    processed = 0
    for key in _extract_keys(payload):
        meta = await storage.head_object(key)
        if meta is None:
            logger.warning("Webhook key not found in storage, skipping: %s", key)
            continue
        if await media_service.mark_uploaded(db, storage_key=key, size_bytes=meta.size):
            processed += 1

    return {"processed": processed}
