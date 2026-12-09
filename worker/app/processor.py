"""Per-message orchestration: download, probe, transcode, upload."""

import logging
import re
import tempfile
from pathlib import Path

from app.config import settings
from app.contracts.events import (
    MediaFailureReason,
    MediaTranscodedPayload,
    MediaUploadedPayload,
)
from app.ffmpeg import FFmpegError, extract_thumbnail, probe, transcode_hls
from app.storage import WorkerStorage

logger = logging.getLogger(__name__)

_SOURCE_KEY_RE = re.compile(
    r"^media/(?P<owner>[0-9a-fA-F-]{36})/(?P<asset>[0-9a-fA-F-]{36})"
    r"/source\.[A-Za-z0-9]{1,5}$"
)


class PermanentFailure(Exception):
    """Reprocessing cannot help; dead-letter the job."""

    def __init__(self, reason: MediaFailureReason, detail: str) -> None:
        super().__init__(detail)
        self.reason = reason
        self.detail = detail


class TransientFailure(Exception):
    """Infrastructure hiccup; the job is worth retrying."""


def _derived_prefix(payload: MediaUploadedPayload) -> str:
    # `derived/` keeps worker writes out of the storage ObjectCreated webhook.
    return f"derived/{payload.owner_id}/{payload.asset_id}"


def _validate_key(payload: MediaUploadedPayload) -> None:
    match = _SOURCE_KEY_RE.match(payload.storage_key)
    if match is None:
        raise PermanentFailure(
            MediaFailureReason.INVALID_KEY,
            "Storage key does not match the managed source layout",
        )
    if (
        match.group("owner").lower() != str(payload.owner_id).lower()
        or match.group("asset").lower() != str(payload.asset_id).lower()
    ):
        raise PermanentFailure(
            MediaFailureReason.INVALID_KEY,
            "Storage key does not belong to the event's owner/asset",
        )


class MediaProcessor:
    def __init__(self, storage: WorkerStorage) -> None:
        self._storage = storage

    async def process(self, payload: MediaUploadedPayload) -> MediaTranscodedPayload:
        _validate_key(payload)

        meta = await self._storage.head_object(payload.storage_key)
        if meta is None:
            raise PermanentFailure(
                MediaFailureReason.SOURCE_NOT_FOUND,
                "Source object is missing from storage",
            )
        if meta.size > settings.WORKER_MAX_SOURCE_BYTES:
            raise PermanentFailure(
                MediaFailureReason.TRANSCODE_FAILED,
                f"Source exceeds {settings.WORKER_MAX_SOURCE_BYTES} bytes",
            )

        with tempfile.TemporaryDirectory(prefix="vico-") as tmp:
            workdir = Path(tmp)
            source = workdir / Path(payload.storage_key).name
            hls_dir = workdir / "hls"
            hls_dir.mkdir()

            try:
                await self._storage.download(payload.storage_key, source)
            except Exception as exc:
                raise TransientFailure(f"Source download failed: {exc}") from exc

            try:
                probed = await probe(source)
            except FFmpegError as exc:
                raise PermanentFailure(
                    MediaFailureReason.PROBE_FAILED, str(exc)
                ) from exc

            if not probed.has_video:
                raise PermanentFailure(
                    MediaFailureReason.UNSUPPORTED_CODEC,
                    "Source contains no video stream",
                )

            limit = (
                settings.MAX_MEDIA_DURATION_SECONDS
                + settings.DURATION_TOLERANCE_SECONDS
            )
            if probed.duration_seconds > limit:
                raise PermanentFailure(
                    MediaFailureReason.DURATION_EXCEEDED,
                    f"Clip is {probed.duration_seconds:.1f}s; the limit is "
                    f"{settings.MAX_MEDIA_DURATION_SECONDS:.0f}s",
                )

            try:
                await transcode_hls(source, hls_dir)
                thumbnail = await extract_thumbnail(
                    source, workdir / "thumb.jpg", probed.duration_seconds
                )
            except FFmpegError as exc:
                raise PermanentFailure(
                    MediaFailureReason.TRANSCODE_FAILED, str(exc)
                ) from exc

            prefix = _derived_prefix(payload)
            try:
                await self._storage.upload_directory(hls_dir, f"{prefix}/hls")
                await self._storage.upload_file(thumbnail, f"{prefix}/thumb.jpg")
            except Exception as exc:
                raise TransientFailure(f"Artifact upload failed: {exc}") from exc

        return MediaTranscodedPayload(
            asset_id=payload.asset_id,
            owner_id=payload.owner_id,
            playback_key=f"{prefix}/hls/index.m3u8",
            thumbnail_key=f"{prefix}/thumb.jpg",
            duration_seconds=probed.duration_seconds,
            width=probed.width,
            height=probed.height,
        )
