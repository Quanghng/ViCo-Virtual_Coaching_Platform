import time
import uuid
from types import SimpleNamespace
from unittest.mock import AsyncMock

import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import SecretStr
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_storage
from app.api.v1.routers.media import router
from app.core.config import settings
from app.core.security import create_access_token
from app.core.storage import S3StorageClient, StorageClient
from app.db.session import get_db
from app.models.media_asset import MediaAsset, MediaAssetStatus
from app.models.submission import Submission
from app.models.user import User, UserRole
from app.services import playback_service
from app.services.playback_service import create_segment_ticket


@pytest.fixture
def playback_api():
    owner = User(id=uuid.uuid4(), role=UserRole.CLIENT, is_active=True)
    trainer = User(id=uuid.uuid4(), role=UserRole.TRAINER, is_active=True)
    submission = Submission(
        id=uuid.uuid4(), client_id=owner.id, trainer_id=trainer.id
    )
    asset_id = uuid.uuid4()
    prefix = f"derived/{owner.id}/{asset_id}"
    asset = MediaAsset(
        id=asset_id,
        owner_id=owner.id,
        submission_id=submission.id,
        status=MediaAssetStatus.READY,
        playback_key=f"{prefix}/hls/index.m3u8",
        thumbnail_key=f"{prefix}/thumb.jpg",
    )
    records = {
        (User, owner.id): owner,
        (User, trainer.id): trainer,
        (Submission, submission.id): submission,
        (MediaAsset, asset.id): asset,
    }
    db = AsyncMock(spec=AsyncSession)
    db.scalar.return_value = owner
    db.get.side_effect = lambda model, identity: records.get((model, identity))
    storage = AsyncMock(spec=StorageClient)

    async def signed_get(key, expires_in):
        return f"https://storage.example/{key}?expires={expires_in}"

    storage.create_presigned_get.side_effect = signed_get

    async def override_db():
        yield db

    app = FastAPI()
    app.include_router(router, prefix="/api/v1")
    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_storage] = lambda: storage
    with TestClient(app) as client:
        yield client, db, storage, asset, owner, trainer, records


def authorization(user):
    token = create_access_token(subject=str(user.id), role=user.role.value)
    return {"Authorization": f"Bearer {token}"}


def test_playback_requires_authentication(playback_api):
    client, _, storage, asset, *_ = playback_api
    response = client.get(f"/api/v1/media/{asset.id}/play")
    assert response.status_code == 401
    storage.create_presigned_get.assert_not_awaited()


def test_owner_receives_playlist_thumbnail_and_segment_access(playback_api):
    client, _, storage, asset, owner, *_ = playback_api
    response = client.get(
        f"/api/v1/media/{asset.id}/play", headers=authorization(owner)
    )
    assert response.status_code == 200, response.text
    ticket = response.json()
    assert ticket["asset_id"] == str(asset.id)
    assert ticket["expires_in"] == 300
    assert asset.playback_key in ticket["playlist_url"]
    assert asset.thumbnail_key in ticket["thumbnail_url"]
    assert response.headers["cache-control"] == "no-store"
    assert storage.create_presigned_get.await_count == 2
    segment_url = ticket["segment_url_template"].replace("{segment}", "seg_000.ts")
    segment = client.get(segment_url, follow_redirects=False)
    assert segment.status_code == 307, segment.text
    assert f"derived/{owner.id}/{asset.id}/hls/seg_000.ts" in segment.headers["location"]
    assert segment.headers["cache-control"] == "no-store"
    assert segment.headers["referrer-policy"] == "no-referrer"
    assert segment.content == b""
    assert 0 < storage.create_presigned_get.await_args.args[1] <= 300


@pytest.mark.parametrize("linked", [True, False])
@pytest.mark.parametrize("identity", ["owner", "trainer", "admin", "other_client", "other_trainer"])
def test_playback_access_matrix(playback_api, linked, identity):
    client, db, storage, asset, owner, trainer, records = playback_api
    if not linked:
        asset.submission_id = None
    users = {"owner": owner, "trainer": trainer}
    user = users.get(identity) or User(
        id=uuid.uuid4(),
        role={
            "admin": UserRole.ADMIN,
            "other_client": UserRole.CLIENT,
            "other_trainer": UserRole.TRAINER,
        }[identity],
        is_active=True,
    )
    records[User, user.id] = user
    db.scalar.return_value = user
    allowed = identity in ("owner", "admin") or (identity == "trainer" and linked)
    response = client.get(f"/api/v1/media/{asset.id}/play", headers=authorization(user))
    assert response.status_code == (200 if allowed else 404)
    storage.reset_mock()
    response = client.get(
        f"/api/v1/media/{asset.id}/play/segments/seg_000.ts",
        params={"ticket": create_segment_ticket(user.id, asset.id)},
        follow_redirects=False,
    )
    assert response.status_code == (307 if allowed else 404)
    if not allowed:
        storage.create_presigned_get.assert_not_awaited()


@pytest.mark.parametrize("state", ["PENDING", "UPLOADED", "TRANSCODING", "FAILED"])
def test_unready_assets_are_not_signed(playback_api, state):
    client, _, storage, asset, owner, *_ = playback_api
    asset.status = MediaAssetStatus(state)
    response = client.get(f"/api/v1/media/{asset.id}/play", headers=authorization(owner))
    assert response.status_code == 409
    response = client.get(
        f"/api/v1/media/{asset.id}/play/segments/seg_000.ts",
        params={"ticket": create_segment_ticket(owner.id, asset.id)},
    )
    assert response.status_code == 409
    storage.create_presigned_get.assert_not_awaited()


@pytest.mark.parametrize("field", ["playback_key", "thumbnail_key"])
def test_foreign_artifact_paths_are_never_signed(playback_api, field):
    client, _, storage, asset, owner, *_ = playback_api
    setattr(asset, field, "derived/someone-else/private-object")
    response = client.get(f"/api/v1/media/{asset.id}/play", headers=authorization(owner))
    assert response.status_code == 409
    storage.create_presigned_get.assert_not_awaited()


def test_missing_asset_is_indistinguishable_from_denied_asset(playback_api):
    client, _, storage, _, owner, *_ = playback_api
    response = client.get(f"/api/v1/media/{uuid.uuid4()}/play", headers=authorization(owner))
    assert response.status_code == 404
    assert response.json() == {"detail": "Media not found"}
    storage.create_presigned_get.assert_not_awaited()


@pytest.mark.parametrize("active", [False, None])
def test_segment_access_rechecks_account(playback_api, active):
    client, _, storage, asset, owner, _, records = playback_api
    ticket = create_segment_ticket(owner.id, asset.id)
    if active is None:
        del records[User, owner.id]
    else:
        owner.is_active = active
        response = client.get(f"/api/v1/media/{asset.id}/play", headers=authorization(owner))
        assert response.status_code == 403
    response = client.get(
        f"/api/v1/media/{asset.id}/play/segments/seg_000.ts", params={"ticket": ticket}
    )
    assert response.status_code == 401
    storage.create_presigned_get.assert_not_awaited()


def test_segment_access_rechecks_trainer_assignment(playback_api):
    client, _, storage, asset, _, trainer, records = playback_api
    ticket = create_segment_ticket(trainer.id, asset.id)
    records[Submission, asset.submission_id].trainer_id = uuid.uuid4()
    response = client.get(
        f"/api/v1/media/{asset.id}/play/segments/seg_000.ts", params={"ticket": ticket}
    )
    assert response.status_code == 404
    storage.create_presigned_get.assert_not_awaited()


@pytest.mark.parametrize(
    "segment",
    ["source.mp4", "index.m3u8", "thumb.jpg", "seg_000.ts.exe", "seg_000.ts%3Fother", "..%2Fseg_000.ts", "%252e%252e", "seg_00000000000.ts"],
)
def test_segment_path_allowlist(playback_api, segment):
    client, _, storage, asset, owner, *_ = playback_api
    response = client.get(
        f"/api/v1/media/{asset.id}/play/segments/{segment}",
        params={"ticket": create_segment_ticket(owner.id, asset.id)},
    )
    assert response.status_code == 404
    storage.create_presigned_get.assert_not_awaited()


@pytest.mark.parametrize("invalid", ["expired", "tampered", "other_asset", "wrong_type", "wrong_audience", "no_exp", "access_token"])
def test_segment_ticket_validation(playback_api, invalid):
    client, _, storage, asset, owner, *_ = playback_api
    ticket = create_segment_ticket(owner.id, asset.id)
    claims = jwt.decode(ticket, options={"verify_signature": False})
    if invalid == "tampered":
        header, payload, signature = ticket.split(".")
        signature = ("A" if signature[0] != "A" else "B") + signature[1:]
        ticket = f"{header}.{payload}.{signature}"
    elif invalid == "access_token":
        ticket = create_access_token(str(owner.id), owner.role.value)
    else:
        if invalid == "expired":
            claims["exp"] = int(time.time()) - 1
        elif invalid == "other_asset":
            claims["asset_id"] = str(uuid.uuid4())
        elif invalid == "wrong_type":
            claims["type"] = "access"
        elif invalid == "wrong_audience":
            claims["aud"] = "other"
        elif invalid == "no_exp":
            del claims["exp"]
        ticket = jwt.encode(claims, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)
    response = client.get(
        f"/api/v1/media/{asset.id}/play/segments/seg_000.ts", params={"ticket": ticket}
    )
    assert response.status_code == 401
    assert response.headers["cache-control"] == "no-store"
    storage.create_presigned_get.assert_not_awaited()


def test_segment_ticket_cannot_authenticate_as_login_token(playback_api):
    client, _, storage, asset, owner, *_ = playback_api
    response = client.get(
        f"/api/v1/media/{asset.id}/play",
        headers={"Authorization": f"Bearer {create_segment_ticket(owner.id, asset.id)}"},
    )
    assert response.status_code == 401
    storage.create_presigned_get.assert_not_awaited()


def test_segment_signing_does_not_extend_ticket_lifetime(playback_api):
    client, _, storage, asset, owner, *_ = playback_api
    ticket = create_segment_ticket(owner.id, asset.id)
    claims = jwt.decode(ticket, options={"verify_signature": False})
    claims["exp"] = int(time.time()) + 30
    ticket = jwt.encode(claims, settings.JWT_SECRET_KEY, algorithm=settings.JWT_ALGORITHM)
    response = client.get(
        f"/api/v1/media/{asset.id}/play/segments/seg_1000.ts",
        params={"ticket": ticket},
        follow_redirects=False,
    )
    assert response.status_code == 307
    assert 0 < storage.create_presigned_get.await_args.args[1] <= 30


def test_optional_thumbnail_and_missing_playlist(playback_api):
    client, _, storage, asset, owner, *_ = playback_api
    asset.thumbnail_key = None
    response = client.get(f"/api/v1/media/{asset.id}/play", headers=authorization(owner))
    assert response.status_code == 200
    assert response.json()["thumbnail_url"] is None
    storage.reset_mock()
    asset.playback_key = None
    response = client.get(f"/api/v1/media/{asset.id}/play", headers=authorization(owner))
    assert response.status_code == 409
    storage.create_presigned_get.assert_not_awaited()


def test_ticket_expiring_during_authorization_is_not_signed(playback_api, monkeypatch):
    client, db, storage, asset, owner, _, records = playback_api
    ticket = create_segment_ticket(owner.id, asset.id)
    started_at = int(time.time())
    clock = [started_at]
    monkeypatch.setattr(playback_service, "time", SimpleNamespace(time=lambda: clock[0]))

    def delayed_get(model, identity):
        clock[0] = started_at + 301
        return records.get((model, identity))

    db.get.side_effect = delayed_get
    response = client.get(
        f"/api/v1/media/{asset.id}/play/segments/seg_000.ts",
        params={"ticket": ticket},
        follow_redirects=False,
    )
    assert response.status_code == 401
    storage.create_presigned_get.assert_not_awaited()


@pytest.mark.parametrize("cdn", [False, True])
def test_segment_redirect_target_per_delivery_mode(playback_api, monkeypatch, cdn):
    client, _, _, asset, owner, *_ = playback_api
    pem = rsa.generate_private_key(public_exponent=65537, key_size=2048).private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    )
    monkeypatch.setattr(settings, "CLOUDFRONT_DOMAIN", "d1.cloudfront.net" if cdn else "")
    monkeypatch.setattr(settings, "CLOUDFRONT_KEY_PAIR_ID", "KTEST" if cdn else "")
    monkeypatch.setattr(
        settings, "CLOUDFRONT_PRIVATE_KEY", SecretStr(pem.decode() if cdn else "")
    )
    storage = S3StorageClient()
    client.app.dependency_overrides[get_storage] = lambda: storage
    ticket = client.get(f"/api/v1/media/{asset.id}/play", headers=authorization(owner)).json()
    segment = client.get(
        ticket["segment_url_template"].replace("%7Bsegment%7D", "seg_000.ts").replace(
            "{segment}", "seg_000.ts"
        ),
        follow_redirects=False,
    )
    assert segment.status_code == 307, segment.text
    for url in (ticket["playlist_url"], ticket["thumbnail_url"], segment.headers["location"]):
        assert url.startswith("https://d1.cloudfront.net/derived/") is cdn
        assert ("Key-Pair-Id=KTEST" in url) is cdn
        assert ("X-Amz-Signature=" in url) is not cdn
