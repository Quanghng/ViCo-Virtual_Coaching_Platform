"""S3-compatible byte movement for the worker (data plane)."""

import logging
import mimetypes
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

import aioboto3
from botocore.client import Config
from botocore.exceptions import ClientError

from app.config import settings

logger = logging.getLogger(__name__)

_CONTENT_TYPES = {
    ".m3u8": "application/vnd.apple.mpegurl",
    ".ts": "video/mp2t",
    ".jpg": "image/jpeg",
}


@dataclass(slots=True)
class ObjectMeta:
    key: str
    size: int
    content_type: str | None


class WorkerStorage:
    """Downloads sources and uploads derived artifacts."""

    def __init__(self) -> None:
        self._session = aioboto3.Session()
        self._bucket = settings.S3_MEDIA_BUCKET
        addressing = "path" if settings.S3_USE_PATH_STYLE else "auto"
        self._config = Config(
            signature_version="s3v4",
            s3={"addressing_style": addressing},
        )

    def _client(self):
        return self._session.client(
            "s3",
            endpoint_url=settings.S3_ENDPOINT_URL,
            region_name=settings.S3_REGION,
            aws_access_key_id=settings.S3_ACCESS_KEY_ID,
            aws_secret_access_key=settings.S3_SECRET_ACCESS_KEY,
            config=self._config,
        )

    async def head_object(self, key: str) -> ObjectMeta | None:
        async with self._client() as client:
            try:
                resp = await client.head_object(Bucket=self._bucket, Key=key)
            except ClientError:
                return None
        return ObjectMeta(
            key=key,
            size=int(resp.get("ContentLength", 0)),
            content_type=resp.get("ContentType"),
        )

    async def download(self, key: str, destination: Path) -> None:
        async with self._client() as client:
            await client.download_file(self._bucket, key, str(destination))

    async def upload_file(self, source: Path, key: str) -> None:
        content_type = _CONTENT_TYPES.get(source.suffix.lower()) or (
            mimetypes.guess_type(source.name)[0] or "application/octet-stream"
        )
        async with self._client() as client:
            await client.upload_file(
                str(source),
                self._bucket,
                key,
                ExtraArgs={"ContentType": content_type},
            )

    async def upload_directory(self, directory: Path, key_prefix: str) -> None:
        """Upload segments before the playlist so it is never dangling."""
        files = sorted(
            (p for p in directory.rglob("*") if p.is_file()),
            key=lambda p: p.suffix.lower() == ".m3u8",
        )
        for path in files:
            relative = PurePosixPath(path.relative_to(directory).as_posix())
            await self.upload_file(path, f"{key_prefix}/{relative}")
