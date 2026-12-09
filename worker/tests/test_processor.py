import asyncio
import uuid
from unittest.mock import AsyncMock

import pytest
from app.contracts.events import MediaFailureReason, MediaUploadedPayload
from app.ffmpeg import MediaProbe
from app.processor import MediaProcessor, PermanentFailure, TransientFailure
from app.storage import ObjectMeta

from app import processor as processor_module

OWNER = uuid.uuid4()
ASSET = uuid.uuid4()


def payload(key=None):
    return MediaUploadedPayload(
        asset_id=ASSET,
        owner_id=OWNER,
        storage_key=key or f"media/{OWNER}/{ASSET}/source.mp4",
        mime_type="video/mp4",
    )


@pytest.fixture
def storage():
    fake = AsyncMock()
    fake.head_object.return_value = ObjectMeta(key="k", size=1024, content_type="video/mp4")
    return fake


@pytest.fixture
def media_tools(monkeypatch):
    probe = AsyncMock(return_value=MediaProbe(10.0, 1280, 720, True))
    transcode = AsyncMock()
    thumbnail = AsyncMock(side_effect=lambda source, dest, duration: dest)
    monkeypatch.setattr(processor_module, "probe", probe)
    monkeypatch.setattr(processor_module, "transcode_hls", transcode)
    monkeypatch.setattr(processor_module, "extract_thumbnail", thumbnail)
    return probe


def run(storage, item):
    return asyncio.run(MediaProcessor(storage).process(item))


@pytest.mark.parametrize(
    "key",
    [
        f"media/{uuid.uuid4()}/{ASSET}/source.mp4",  # another owner's folder
        f"derived/{OWNER}/{ASSET}/source.mp4",
        f"media/{OWNER}/{ASSET}/../source.mp4",
    ],
)
def test_foreign_or_malformed_keys_fail_permanently(storage, key):
    with pytest.raises(PermanentFailure) as exc:
        run(storage, payload(key))
    assert exc.value.reason == MediaFailureReason.INVALID_KEY
    storage.download.assert_not_awaited()


def test_clip_over_duration_limit_fails_permanently(storage, media_tools):
    media_tools.return_value = MediaProbe(61.0, 1280, 720, True)
    with pytest.raises(PermanentFailure) as exc:
        run(storage, payload())
    assert exc.value.reason == MediaFailureReason.DURATION_EXCEEDED


def test_download_error_is_retried(storage, media_tools):
    storage.download.side_effect = ConnectionError("storage unreachable")
    with pytest.raises(TransientFailure):
        run(storage, payload())


def test_success_returns_derived_keys(storage, media_tools):
    result = run(storage, payload())
    prefix = f"derived/{OWNER}/{ASSET}"
    assert result.playback_key == f"{prefix}/hls/index.m3u8"
    assert result.thumbnail_key == f"{prefix}/thumb.jpg"
    assert result.duration_seconds == 10.0
