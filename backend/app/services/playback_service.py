import re
import time
import uuid

import jwt
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.media_asset import MediaAsset, MediaAssetStatus
from app.models.submission import Submission, SubmissionStatus
from app.models.user import User, UserRole

PLAYBACK_TTL_SECONDS = 300
PLAYBACK_AUDIENCE = "media-playback"
SEGMENT_NAME = re.compile(r"seg_[0-9]{3,10}\.ts", re.ASCII)


class MediaNotFound(Exception):
    pass


class MediaNotReady(Exception):
    pass


class InvalidPlaybackTicket(Exception):
    pass


def has_managed_artifacts(asset: MediaAsset) -> bool:
    """Only these paths may be signed."""
    prefix = f"derived/{asset.owner_id}/{asset.id}"
    return (
        asset.status == MediaAssetStatus.READY
        and asset.playback_key == f"{prefix}/hls/index.m3u8"
        and asset.thumbnail_key in (None, f"{prefix}/thumb.jpg")
    )


async def get_playable_asset(
    db: AsyncSession, user: User, asset_id: uuid.UUID
) -> MediaAsset:
    asset = await db.get(MediaAsset, asset_id)
    if asset is None or not user.is_active:
        raise MediaNotFound
    allowed = user.id == asset.owner_id or user.role == UserRole.ADMIN
    if not allowed and asset.submission_id:
        submission = await db.get(Submission, asset.submission_id)
        if submission is not None:
            allowed = user.role == UserRole.COACH and submission.coach_id == user.id
        if not allowed and submission is not None and submission.is_public:
            # Everyone signed in can watch the feed; same rule as `feed_service.IN_FEED`.
            owner = await db.get(User, asset.owner_id)
            allowed = (
                submission.status in (SubmissionStatus.READY, SubmissionStatus.REVIEWED)
                and owner is not None
                and owner.is_active
            )
    if not allowed:
        raise MediaNotFound
    if not has_managed_artifacts(asset):
        raise MediaNotReady
    return asset


def create_segment_ticket(user_id: uuid.UUID, asset_id: uuid.UUID) -> str:
    issued_at = int(time.time())
    return jwt.encode(
        {
            "sub": str(user_id),
            "asset_id": str(asset_id),
            "aud": PLAYBACK_AUDIENCE,
            "type": "playback",
            "iat": issued_at,
            "exp": issued_at + PLAYBACK_TTL_SECONDS,
        },
        settings.JWT_SECRET_KEY,
        algorithm=settings.JWT_ALGORITHM,
    )


async def resolve_segment(
    db: AsyncSession, asset_id: uuid.UUID, segment: str, ticket: str
) -> tuple[str, int]:
    try:
        claims = jwt.decode(
            ticket,
            settings.JWT_SECRET_KEY,
            algorithms=[settings.JWT_ALGORITHM],
            audience=PLAYBACK_AUDIENCE,
            options={"require": ["sub", "asset_id", "type", "iat", "exp", "aud"]},
        )
        if claims["type"] != "playback" or claims["asset_id"] != str(asset_id):
            raise InvalidPlaybackTicket
        user_id = uuid.UUID(claims["sub"])
        expires_at = int(claims["exp"])
    except (jwt.PyJWTError, ValueError, TypeError, AttributeError) as exc:
        raise InvalidPlaybackTicket from exc
    if SEGMENT_NAME.fullmatch(segment) is None:
        raise MediaNotFound
    user = await db.get(User, user_id)
    if user is None or not user.is_active:
        raise InvalidPlaybackTicket
    asset = await get_playable_asset(db, user, asset_id)
    remaining = min(PLAYBACK_TTL_SECONDS, int(expires_at - time.time()))
    if remaining <= 0:
        raise InvalidPlaybackTicket
    return f"derived/{asset.owner_id}/{asset.id}/hls/{segment}", remaining