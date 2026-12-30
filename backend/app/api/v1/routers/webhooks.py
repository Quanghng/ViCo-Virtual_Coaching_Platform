import hmac
import json
import logging
from typing import Annotated, Any
from urllib.parse import unquote_plus

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_rabbitmq, get_realtime, get_storage
from app.core.broker import RabbitMQBroker
from app.core.config import settings
from app.core.realtime import RealtimePublisher
from app.core.sns import SnsVerificationError, confirm_subscription, verify_sns_message
from app.core.storage import StorageClient
from app.db.session import get_db
from app.models.media_asset import MediaAsset
from app.models.message import Message
from app.schemas.events import MediaUploadedEvent, MediaUploadedPayload
from app.schemas.realtime import media_updated_event
from app.services import media_service, message_service

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/webhooks", tags=["webhooks"])

# Worker artifacts live under `derived/`; only source objects start a pipeline.
SOURCE_KEY_PREFIX = "media/"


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
        if not event_name.removeprefix("s3:").startswith("ObjectCreated"):
            continue
        raw_key = record.get("s3", {}).get("object", {}).get("key")
        if raw_key:
            keys.append(unquote_plus(raw_key))
    return keys


async def _unwrap_sns(body: dict[str, Any]) -> dict[str, Any] | None:
    """Verify an SNS envelope; return the inner S3 event, or None if fully handled."""
    try:
        await verify_sns_message(body)
        expected = settings.SNS_TOPIC_ARN
        if not expected or not hmac.compare_digest(str(body.get("TopicArn", "")), expected):
            raise SnsVerificationError("unexpected topic")
        if body["Type"] == "SubscriptionConfirmation":
            await confirm_subscription(str(body.get("SubscribeURL", "")))
            return None
        inner = json.loads(body["Message"])
    except SnsVerificationError:
        logger.warning("Rejected SNS message")
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Invalid SNS message") from None
    except (KeyError, ValueError):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Malformed SNS message") from None
    return inner if isinstance(inner, dict) else {}


@router.post("/storage", status_code=status.HTTP_200_OK)
async def storage_webhook(
    request: Request,
    x_amz_sns_message_type: Annotated[str | None, Header()] = None,
    authorization: Annotated[str | None, Header()] = None,
    x_storage_webhook_token: Annotated[str | None, Header()] = None,
    db: AsyncSession = Depends(get_db, scope="function"),
    storage: StorageClient = Depends(get_storage),
    broker: RabbitMQBroker = Depends(get_rabbitmq),
    realtime: RealtimePublisher = Depends(get_realtime),
) -> dict[str, int]:
    """Receive ObjectCreated events (MinIO or S3 via SNS) and mark assets UPLOADED.

    Verified by shared secret (MinIO) or SNS signature (S3); each key is confirmed via head_object before any
    state change, and the PENDING -> UPLOADED transition is idempotent.
    """
    # SNS posts JSON as text/plain, so parse the body ourselves.
    try:
        body = await request.json()
    except ValueError:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid JSON") from None
    if not isinstance(body, dict):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Invalid payload")

    if x_amz_sns_message_type:
        payload = await _unwrap_sns(body)
        if payload is None:  # subscription confirmed
            return {"processed": 0}
    else:
        _verify_token(authorization, x_storage_webhook_token)
        payload = body

    uploaded: list[MediaAsset] = []
    rejected: list[tuple[MediaAsset, Message | None]] = []
    for key in _extract_keys(payload):
        if not key.startswith(SOURCE_KEY_PREFIX):
            logger.debug("Ignoring non-source object notification")
            continue
        meta = await storage.head_object(key)
        if meta is None:
            logger.warning("Webhook object not found in storage, skipping")
            continue
        # A presigned PUT cannot cap size, so the limit is enforced here.
        if meta.size > settings.MAX_UPLOAD_BYTES:
            logger.warning("Deleting oversized upload (%s bytes)", meta.size)
            await storage.delete_object(key)
            asset = await media_service.reject_upload(
                db,
                storage_key=key,
                detail=f"Upload exceeds {settings.MAX_UPLOAD_BYTES} bytes",
            )
            if asset is not None:
                rejected.append((asset, await message_service.announce_media(db, asset)))
            continue
        asset = await media_service.mark_uploaded(
            db, storage_key=key, size_bytes=meta.size
        )
        if asset is not None:
            uploaded.append(asset)
        elif not await media_service.is_known_source(db, key):
            # The submission was deleted while its upload URL still worked.
            logger.info("Deleting an upload without a media asset")
            await storage.delete_object(key)

    # Commit before publishing so a consumer can never outrun the committed row.
    # If a publish below fails, the 500 makes storage retry, and mark_uploaded
    # matches the UPLOADED row again so the event is re-sent.
    await db.commit()

    for asset, chat_message in rejected:
        await realtime.publish(asset.owner_id, media_updated_event(asset))
        if chat_message is not None:
            await message_service.notify(realtime, chat_message)

    for asset in uploaded:
        # Notify before queueing, or a fast worker's TRANSCODING can overtake this.
        await realtime.publish(asset.owner_id, media_updated_event(asset))
        await broker.publish_media_event(
            MediaUploadedEvent(
                data=MediaUploadedPayload(
                    asset_id=asset.id,
                    owner_id=asset.owner_id,
                    storage_key=asset.storage_key,
                    mime_type=asset.mime_type,
                    size_bytes=asset.size_bytes,
                )
            )
        )

    return {"processed": len(uploaded)}
