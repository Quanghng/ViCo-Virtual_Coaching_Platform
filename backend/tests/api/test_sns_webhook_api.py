import base64
import datetime
import json
import uuid
from unittest.mock import AsyncMock

import pytest
from cryptography import x509
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.x509.oid import NameOID
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_rabbitmq, get_realtime, get_storage
from app.api.v1.routers import webhooks
from app.core import sns
from app.core.config import settings
from app.core.storage import ObjectMeta, StorageClient
from app.db.session import get_db
from app.models.media_asset import MediaAsset, MediaAssetStatus
from app.services import media_service

OWNER, ASSET = uuid.uuid4(), uuid.uuid4()
KEY = f"media/{OWNER}/{ASSET}/source.mp4"
TOPIC = "arn:aws:sns:eu-west-1:123456789012:vico-uploads"
CERT_URL = "https://sns.eu-west-1.amazonaws.com/SimpleNotificationService-test.pem"
HEADERS = {"x-amz-sns-message-type": "Notification"}

_key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
_name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "sns.amazonaws.com")])
_now = datetime.datetime.now(datetime.UTC)
_cert = (
    x509.CertificateBuilder()
    .subject_name(_name)
    .issuer_name(_name)
    .public_key(_key.public_key())
    .serial_number(1)
    .not_valid_before(_now)
    .not_valid_after(_now + datetime.timedelta(days=1))
    .sign(_key, hashes.SHA256())
)


def signed(msg_type="Notification", topic=TOPIC, key=KEY, **overrides):
    msg = {
        "Type": msg_type,
        "MessageId": "m-1",
        "TopicArn": topic,
        "Timestamp": "2026-12-10T10:00:00.000Z",
        "SignatureVersion": "2",
        "SigningCertURL": CERT_URL,
    }
    if msg_type == "Notification":
        # AWS omits the "s3:" prefix that MinIO adds.
        record = {"eventName": "ObjectCreated:Put", "s3": {"object": {"key": key}}}
        msg["Message"] = json.dumps({"Records": [record]})
    else:
        msg.update(Message="confirm", Token="t", SubscribeURL="https://sns.eu-west-1.amazonaws.com/?x=1")
    msg.update(overrides)
    sig = _key.sign(sns.string_to_sign(msg), padding.PKCS1v15(), hashes.SHA256())
    msg["Signature"] = base64.b64encode(sig).decode()
    return msg


@pytest.fixture
def hook(monkeypatch):
    monkeypatch.setattr(settings, "SNS_TOPIC_ARN", TOPIC)
    monkeypatch.setitem(sns._cert_cache, CERT_URL, _cert)
    confirm = AsyncMock()
    monkeypatch.setattr(webhooks, "confirm_subscription", confirm)
    asset = MediaAsset(
        id=ASSET, owner_id=OWNER, storage_key=KEY, mime_type="video/mp4",
        status=MediaAssetStatus.UPLOADED,
    )
    mark_uploaded = AsyncMock(return_value=asset)
    monkeypatch.setattr(media_service, "mark_uploaded", mark_uploaded)
    storage = AsyncMock(spec=StorageClient)
    storage.head_object.return_value = ObjectMeta(key=KEY, size=1024, content_type="video/mp4")
    app = FastAPI()
    app.include_router(webhooks.router, prefix="/api/v1")

    async def override_db():
        yield AsyncMock(spec=AsyncSession)

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_storage] = lambda: storage
    app.dependency_overrides[get_rabbitmq] = lambda: AsyncMock()
    app.dependency_overrides[get_realtime] = lambda: AsyncMock()
    with TestClient(app, raise_server_exceptions=False) as client:
        yield client, mark_uploaded, confirm


def post(client, msg, headers=HEADERS):
    # SNS sends JSON with a text/plain content type.
    return client.post(
        "/api/v1/webhooks/storage", content=json.dumps(msg),
        headers={**headers, "content-type": "text/plain; charset=UTF-8"},
    )


def test_valid_notification_unwraps_into_mark_uploaded(hook):
    client, mark_uploaded, _ = hook
    response = post(client, signed())
    assert response.status_code == 200 and response.json() == {"processed": 1}
    mark_uploaded.assert_awaited_once()
    assert mark_uploaded.await_args.kwargs["storage_key"] == KEY


def test_tampered_message_rejected(hook):
    client, mark_uploaded, _ = hook
    msg = signed()
    msg["Message"] = msg["Message"].replace(KEY, f"media/{OWNER}/{uuid.uuid4()}/source.mp4")
    assert post(client, msg).status_code == 403
    mark_uploaded.assert_not_awaited()


def test_wrong_topic_rejected_even_when_signed(hook):
    client, mark_uploaded, _ = hook
    assert post(client, signed(topic="arn:aws:sns:eu-west-1:999999999999:other")).status_code == 403
    mark_uploaded.assert_not_awaited()


@pytest.mark.parametrize(
    "url",
    [
        "https://sns.eu-west-1.amazonaws.com.evil.com/x.pem",
        "https://evil.com/sns.eu-west-1.amazonaws.com/x.pem",
        "https://sns.eu-west-1.amazonaws.com@evil.com/x.pem",
        "http://sns.eu-west-1.amazonaws.com/x.pem",
        "https://sns.eu-west-1.amazonaws.com:8443/x.pem",
    ],
)
def test_foreign_cert_host_rejected(hook, url):
    client, mark_uploaded, _ = hook
    assert post(client, signed(SigningCertURL=url)).status_code == 403
    mark_uploaded.assert_not_awaited()


def test_missing_signature_rejected(hook):
    client, mark_uploaded, _ = hook
    msg = signed()
    del msg["Signature"]
    assert post(client, msg).status_code == 403
    mark_uploaded.assert_not_awaited()


def test_sha1_signature_version_rejected(hook):
    client, _, _ = hook
    assert post(client, signed(SignatureVersion="1")).status_code == 403


def test_subscription_confirmed_only_for_configured_topic(hook):
    client, _, confirm = hook
    msg_type = {"x-amz-sns-message-type": "SubscriptionConfirmation"}
    assert post(client, signed("SubscriptionConfirmation"), msg_type).status_code == 200
    confirm.assert_awaited_once()
    confirm.reset_mock()
    other = signed("SubscriptionConfirmation", topic="arn:aws:sns:eu-west-1:1:other")
    assert post(client, other, msg_type).status_code == 403
    confirm.assert_not_awaited()


def test_empty_configured_topic_rejects_everything(hook, monkeypatch):
    client, _, _ = hook
    monkeypatch.setattr(settings, "SNS_TOPIC_ARN", "")
    assert post(client, signed(topic="")).status_code == 403


def test_minio_token_not_accepted_in_sns_mode(hook):
    client, mark_uploaded, _ = hook
    auth = {**HEADERS, "Authorization": f"Bearer {settings.STORAGE_WEBHOOK_TOKEN}"}
    assert post(client, {"Records": []}, auth).status_code == 403
    mark_uploaded.assert_not_awaited()
