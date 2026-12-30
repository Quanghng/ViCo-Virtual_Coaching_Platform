import uuid
from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_rabbitmq, get_realtime, get_storage
from app.api.v1.routers.webhooks import router
from app.core.config import settings
from app.core.storage import ObjectMeta, StorageClient
from app.db.session import get_db
from app.models.media_asset import MediaAsset, MediaAssetStatus
from app.services import media_service

OWNER = uuid.uuid4()
ASSET = uuid.uuid4()
KEY = f"media/{OWNER}/{ASSET}/source.mp4"
AUTH = {"Authorization": f"Bearer {settings.STORAGE_WEBHOOK_TOKEN}"}


def notification(key=KEY):
    return {"Records": [{"eventName": "s3:ObjectCreated:Put", "s3": {"object": {"key": key}}}]}


@pytest.fixture
def webhook(monkeypatch):
    asset = MediaAsset(
        id=ASSET,
        owner_id=OWNER,
        storage_key=KEY,
        mime_type="video/mp4",
        status=MediaAssetStatus.UPLOADED,
    )
    mark_uploaded = AsyncMock(return_value=asset)
    reject_upload = AsyncMock(return_value=asset)
    monkeypatch.setattr(media_service, "mark_uploaded", mark_uploaded)
    monkeypatch.setattr(media_service, "reject_upload", reject_upload)

    db = AsyncMock(spec=AsyncSession)
    storage = AsyncMock(spec=StorageClient)
    storage.head_object.return_value = ObjectMeta(key=KEY, size=1024, content_type="video/mp4")
    broker = AsyncMock()
    realtime = AsyncMock()

    async def override_db():
        yield db

    app = FastAPI()
    app.include_router(router, prefix="/api/v1")
    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_storage] = lambda: storage
    app.dependency_overrides[get_rabbitmq] = lambda: broker
    app.dependency_overrides[get_realtime] = lambda: realtime
    with TestClient(app, raise_server_exceptions=False) as client:
        yield client, storage, broker, mark_uploaded, reject_upload


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer wrong-token"}])
def test_rejects_missing_or_wrong_token(webhook, headers):
    client, storage, _, mark_uploaded, _ = webhook
    response = client.post("/api/v1/webhooks/storage", json=notification(), headers=headers)
    assert response.status_code == 401
    storage.head_object.assert_not_awaited()
    mark_uploaded.assert_not_awaited()


def test_ignores_worker_artifacts(webhook):
    client, storage, broker, _, _ = webhook
    response = client.post(
        "/api/v1/webhooks/storage",
        json=notification(f"derived/{OWNER}/{ASSET}/hls/seg_000.ts"),
        headers=AUTH,
    )
    assert response.json() == {"processed": 0}
    storage.head_object.assert_not_awaited()
    broker.publish_media_event.assert_not_awaited()


def test_retry_republishes_after_publish_failure(webhook):
    client, _, broker, _, _ = webhook
    broker.publish_media_event.side_effect = [RuntimeError("broker down"), None]

    first = client.post("/api/v1/webhooks/storage", json=notification(), headers=AUTH)
    assert first.status_code == 500

    # Storage retries; mark_uploaded matches the already-UPLOADED row again.
    second = client.post("/api/v1/webhooks/storage", json=notification(), headers=AUTH)
    assert second.status_code == 200
    assert second.json() == {"processed": 1}
    assert broker.publish_media_event.await_count == 2
    event = broker.publish_media_event.await_args.args[0]
    assert event.data.asset_id == ASSET
    assert event.data.storage_key == KEY


def test_oversized_upload_is_deleted_and_failed(webhook):
    client, storage, broker, mark_uploaded, reject_upload = webhook
    storage.head_object.return_value = ObjectMeta(
        key=KEY, size=settings.MAX_UPLOAD_BYTES + 1, content_type="video/mp4"
    )
    response = client.post("/api/v1/webhooks/storage", json=notification(), headers=AUTH)
    assert response.json() == {"processed": 0}
    storage.delete_object.assert_awaited_once_with(KEY)
    reject_upload.assert_awaited_once()
    mark_uploaded.assert_not_awaited()
    broker.publish_media_event.assert_not_awaited()


@pytest.mark.parametrize("known", [True, False])
def test_upload_of_a_deleted_submission_is_removed(webhook, monkeypatch, known):
    client, storage, broker, mark_uploaded, _ = webhook
    mark_uploaded.return_value = None
    monkeypatch.setattr(media_service, "is_known_source", AsyncMock(return_value=known))
    response = client.post("/api/v1/webhooks/storage", json=notification(), headers=AUTH)
    assert response.json() == {"processed": 0}
    assert storage.delete_object.await_count == (0 if known else 1)
    broker.publish_media_event.assert_not_awaited()
