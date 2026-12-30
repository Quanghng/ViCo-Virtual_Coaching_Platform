import logging
from dataclasses import dataclass
from typing import Protocol

import aioboto3
from botocore.client import Config
from botocore.exceptions import ClientError

from app.core.cdn import signer_from_settings
from app.core.config import settings

logger = logging.getLogger(__name__)


@dataclass(slots=True)
class ObjectMeta:
    key: str
    size: int
    content_type: str | None


class StorageClient(Protocol):
    async def create_presigned_put(
        self, key: str, mime_type: str, expires_in: int, *, size_bytes: int | None = None
    ) -> str: ...

    async def create_presigned_get(self, key: str, expires_in: int) -> str: ...

    async def head_object(self, key: str) -> ObjectMeta | None: ...

    async def delete_object(self, key: str) -> None: ...

    async def delete_prefix(self, prefix: str) -> None: ...


class S3StorageClient:
    """aioboto3-backed S3-compatible storage client (MinIO / S3 / R2)."""

    def __init__(self) -> None:
        self._session = aioboto3.Session()
        self._bucket = settings.S3_MEDIA_BUCKET
        self._cdn = signer_from_settings()
        addressing = "path" if settings.S3_USE_PATH_STYLE else "auto"
        self._config = Config(
            signature_version="s3v4",
            s3={"addressing_style": addressing},
        )

    def _client(self, *, public: bool):
        endpoint = settings.S3_PUBLIC_ENDPOINT_URL if public else settings.S3_ENDPOINT_URL
        return self._session.client(
            "s3",
            endpoint_url=endpoint,
            region_name=settings.S3_REGION,
            aws_access_key_id=settings.S3_ACCESS_KEY_ID,
            aws_secret_access_key=settings.S3_SECRET_ACCESS_KEY,
            config=self._config,
        )

    async def ensure_bucket(self) -> None:
        """Create the media bucket if it does not yet exist (startup only)."""
        async with self._client(public=False) as client:
            try:
                await client.head_bucket(Bucket=self._bucket)
            except ClientError:
                await client.create_bucket(Bucket=self._bucket)
                logger.info("Created media bucket '%s'", self._bucket)

    async def create_presigned_put(
        self, key: str, mime_type: str, expires_in: int, *, size_bytes: int | None = None
    ) -> str:
        """With `size_bytes`, storage refuses a body of any other length."""
        length = {} if size_bytes is None else {"ContentLength": size_bytes}
        # Signed against the public endpoint so the browser can reach it directly.
        async with self._client(public=True) as client:
            return await client.generate_presigned_url(
                "put_object",
                Params={
                    "Bucket": self._bucket,
                    "Key": key,
                    "ContentType": mime_type,
                    **length,
                },
                ExpiresIn=expires_in,
            )

    async def create_presigned_get(self, key: str, expires_in: int) -> str:
        if self._cdn:
            return self._cdn.signed_url(key, expires_in)
        async with self._client(public=True) as client:
            return await client.generate_presigned_url(
                "get_object",
                Params={"Bucket": self._bucket, "Key": key},
                ExpiresIn=expires_in,
            )

    async def head_object(self, key: str) -> ObjectMeta | None:
        async with self._client(public=False) as client:
            try:
                resp = await client.head_object(Bucket=self._bucket, Key=key)
            except ClientError:
                return None
        return ObjectMeta(
            key=key,
            size=int(resp.get("ContentLength", 0)),
            content_type=resp.get("ContentType"),
        )

    async def delete_object(self, key: str) -> None:
        async with self._client(public=False) as client:
            await client.delete_object(Bucket=self._bucket, Key=key)

    async def delete_prefix(self, prefix: str) -> None:
        async with self._client(public=False) as client:
            pages = client.get_paginator("list_objects_v2").paginate(
                Bucket=self._bucket, Prefix=prefix
            )
            async for page in pages:
                for item in page.get("Contents", []):
                    await client.delete_object(Bucket=self._bucket, Key=item["Key"])
