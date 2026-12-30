import uuid
from collections.abc import Iterable
from typing import Any

from sqlalchemy import Row

from app.core.config import settings
from app.core.storage import StorageClient
from app.models.user import User
from app.schemas.avatar import AVATAR_MAX_BYTES, AvatarTicket
from app.services.playback_service import PLAYBACK_TTL_SECONDS

MIME_TYPE = "image/jpeg"


class AvatarNotUploaded(Exception):
    pass


def _key(user: User, avatar_id: uuid.UUID) -> str:
    # A new key per photo, or a CDN would keep serving the old one.
    return f"avatars/{user.id}/{avatar_id}.jpg"


async def request_upload(storage: StorageClient, user: User, size_bytes: int) -> AvatarTicket:
    avatar_id = uuid.uuid4()
    return AvatarTicket(
        avatar_id=avatar_id,
        upload_url=await storage.create_presigned_put(
            _key(user, avatar_id),
            MIME_TYPE,
            settings.PRESIGNED_UPLOAD_EXPIRE_SECONDS,
            size_bytes=size_bytes,
        ),
        required_headers={"Content-Type": MIME_TYPE},
    )


async def set_avatar(storage: StorageClient, user: User, avatar_id: uuid.UUID) -> None:
    key = _key(user, avatar_id)
    meta = await storage.head_object(key)
    if meta is None or meta.size > AVATAR_MAX_BYTES:
        raise AvatarNotUploaded
    if user.avatar_key != key:
        await remove_avatar(storage, user)
        user.avatar_key = key


async def remove_avatar(storage: StorageClient, user: User) -> None:
    # Storage first: if it fails, the user sees an error and can try again.
    if user.avatar_key:
        await storage.delete_object(user.avatar_key)
        user.avatar_key = None


async def sign(
    storage: StorageClient, users: Iterable[User | Row[Any]]
) -> dict[str | None, str | None]:
    """Signed URLs by `avatar_key`, each signed once. No photo gives None."""
    urls: dict[str | None, str | None] = {None: None}
    for user in users:
        if user.avatar_key not in urls:
            urls[user.avatar_key] = await storage.create_presigned_get(
                user.avatar_key, PLAYBACK_TTL_SECONDS
            )
    return urls
