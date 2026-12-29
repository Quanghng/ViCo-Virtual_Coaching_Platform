import asyncio
import os
import subprocess
import sys
import uuid
from datetime import timedelta
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import delete, func, select, update
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

from app.api.deps import get_realtime, get_redis, get_storage
from app.api.v1.api import api_router
from app.consumers.stuck_sweeper import sweep_once
from app.core.config import settings
from app.core.security import create_access_token
from app.db.session import get_db
from app.models import (
    Base,
    Conversation,
    MediaAsset,
    Message,
    MessageType,
    Review,
    ReviewAnnotation,
    Submission,
    SubmissionStatus,
    TrainerProfile,
    User,
    UserRole,
)
from app.models.media_asset import MediaAssetStatus, MediaFailureReason
from app.services import media_service, message_service, submission_service

pytestmark = pytest.mark.anyio


@pytest.fixture
def anyio_backend():
    return "asyncio"


def run_alembic(database, direction, revision):
    subprocess.run(
        [sys.executable, "-m", "alembic", direction, revision],
        cwd=Path(__file__).resolve().parents[2],
        env={**os.environ, "POSTGRES_DB": database},
        check=True,
        text=True,
    )


@pytest.fixture(scope="module")
def database_url():
    database = os.environ.get("VICO_TEST_DATABASE")
    if not database:
        pytest.skip(
            "Set VICO_TEST_DATABASE to a disposable acp_test_* PostgreSQL database"
        )
    if not database.startswith("acp_test_") or database == settings.POSTGRES_DB:
        pytest.fail("Submission tests require a separate acp_test_* database")
    for direction, revision in (
        ("upgrade", "head"),
        ("downgrade", "c7e91d4b02af"),
        ("upgrade", "head"),
    ):
        run_alembic(database, direction, revision)
    return make_url(settings.DATABASE_URL).set(database=database)


@pytest.fixture
async def submission_api(database_url, fake_redis):
    engine = create_async_engine(database_url)
    sessions = async_sessionmaker(engine, expire_on_commit=False, autoflush=False)
    try:
        async with sessions.begin() as db:
            for table in reversed(Base.metadata.sorted_tables):
                await db.execute(delete(table))
            users = {
                name: User(
                    id=uuid.uuid4(),
                    email=f"{name}@example.com",
                    hashed_password="unused",
                    full_name=f"Name of {name}",
                    role=role,
                    is_active=name != "inactive",
                )
                for name, role in (
                    ("client", UserRole.CLIENT),
                    ("other_client", UserRole.CLIENT),
                    ("trainer", UserRole.TRAINER),
                    ("other_trainer", UserRole.TRAINER),
                    ("inactive", UserRole.TRAINER),
                    ("unapproved", UserRole.TRAINER),
                    ("admin", UserRole.ADMIN),
                )
            }
            db.add_all(users.values())
            for name in ("trainer", "other_trainer", "inactive"):
                users[name].trainer_profile = TrainerProfile(is_approved=True)

        async def override_db():
            async with sessions() as db:
                try:
                    yield db
                    await db.commit()
                except Exception:
                    await db.rollback()
                    raise

        storage = AsyncMock()
        storage.create_presigned_put.return_value = "https://storage.example/upload"
        app = FastAPI()
        app.include_router(api_router, prefix="/api/v1")
        app.dependency_overrides[get_db] = override_db
        app.dependency_overrides[get_storage] = lambda: storage
        app.dependency_overrides[get_realtime] = lambda: AsyncMock()
        app.dependency_overrides[get_redis] = lambda: fake_redis
        async with AsyncClient(
            transport=ASGITransport(app=app, raise_app_exceptions=False),
            base_url="http://test",
        ) as client:
            yield client, sessions, users, storage
    finally:
        await engine.dispose()


def authorization(user):
    token = create_access_token(subject=str(user.id), role=user.role.value)
    return {"Authorization": f"Bearer {token}"}


async def create_draft(client, users):
    response = await client.post(
        "/api/v1/submissions",
        headers=authorization(users["client"]),
        json={"trainer_id": str(users["trainer"].id), "title": "  Technique review  "},
    )
    assert response.status_code == 201, response.text
    return response.json()


def upload_payload(submission_id=None):
    payload = {"filename": "clip.mp4", "mime_type": "video/mp4", "size_bytes": 1024}
    if submission_id is not None:
        payload["submission_id"] = submission_id
    return payload


async def test_create_and_read_authorization(submission_api):
    client, sessions, users, _ = submission_api
    draft = await create_draft(client, users)
    assert draft["status"] == "DRAFT"
    assert draft["title"] == "Technique review"
    assert draft["client_id"] == str(users["client"].id)
    assert draft["media_asset"] is None
    assert draft["client_name"] == "Name of client"
    assert draft["trainer_name"] == "Name of trainer"
    async with sessions() as db:
        conversation = await db.get(Conversation, uuid.UUID(draft["conversation_id"]))
        assert conversation.client_id == users["client"].id
        assert conversation.trainer_id == users["trainer"].id
    for name in ("client", "trainer", "admin", "other_client", "other_trainer"):
        allowed = name in ("client", "trainer", "admin")
        response = await client.get(
            f"/api/v1/submissions/{draft['id']}", headers=authorization(users[name])
        )
        assert response.status_code == (200 if allowed else 404)
        if allowed:
            assert response.json()["client_name"] == "Name of client"
            assert response.json()["trainer_name"] == "Name of trainer"
        response = await client.get(
            "/api/v1/submissions", headers=authorization(users[name])
        )
        assert response.status_code == 200
        assert len(response.json()) == (1 if allowed else 0)
    assert (await client.get("/api/v1/submissions")).status_code == 401
    for name in ("trainer", "admin", "inactive"):
        response = await client.post(
            "/api/v1/submissions",
            headers=authorization(users[name]),
            json={"trainer_id": str(users["trainer"].id), "title": "Review"},
        )
        assert response.status_code == 403


@pytest.mark.parametrize("trainer", ["inactive", "unapproved", "client", "admin", "missing"])
async def test_invalid_trainer_does_not_create_submission(submission_api, trainer):
    client, sessions, users, _ = submission_api
    trainer_id = uuid.uuid4() if trainer == "missing" else users[trainer].id
    response = await client.post(
        "/api/v1/submissions",
        headers=authorization(users["client"]),
        json={"trainer_id": str(trainer_id), "title": "Review"},
    )
    assert response.status_code == 422
    async with sessions() as db:
        assert await db.scalar(select(func.count()).select_from(Submission)) == 0


@pytest.mark.parametrize(
    "fields", [{"title": " "}, {"status": "READY"}, {"client_id": str(uuid.uuid4())}]
)
async def test_clients_cannot_inject_submission_state(submission_api, fields):
    client, _, users, _ = submission_api
    response = await client.post(
        "/api/v1/submissions",
        headers=authorization(users["client"]),
        json={"trainer_id": str(users["trainer"].id), "title": "Review", **fields},
    )
    assert response.status_code == 422


async def test_upload_authorization_and_concurrent_reservation(submission_api):
    client, sessions, users, storage = submission_api
    draft = await create_draft(client, users)
    for name, status_code in (("other_client", 404), ("admin", 404), ("trainer", 403)):
        response = await client.post(
            "/api/v1/media/request-upload",
            headers=authorization(users[name]),
            json=upload_payload(draft["id"]),
        )
        assert response.status_code == status_code
    storage.create_presigned_put.assert_not_awaited()
    responses = await asyncio.gather(
        *(
            client.post(
                "/api/v1/media/request-upload",
                headers=authorization(users["client"]),
                json=upload_payload(draft["id"]),
            )
            for _ in range(2)
        )
    )
    assert sorted(response.status_code for response in responses) == [201, 409]
    async with sessions() as db:
        assert await db.scalar(select(func.count()).select_from(MediaAsset)) == 1
        submission = await db.get(Submission, uuid.UUID(draft["id"]))
        assert submission.status == SubmissionStatus.PENDING


async def test_storage_quota(submission_api, monkeypatch):
    client, sessions, users, _ = submission_api
    monkeypatch.setattr(settings, "USER_STORAGE_QUOTA_BYTES", 2048)

    async def upload():
        return await client.post(
            "/api/v1/media/request-upload",
            headers=authorization(users["client"]),
            json=upload_payload(),
        )

    # Concurrent requests serialise on the user row: only two 1024-byte uploads fit.
    responses = await asyncio.gather(*(upload() for _ in range(3)))
    assert sorted(r.status_code for r in responses) == [201, 201, 413]
    async with sessions.begin() as db:
        assets = (await db.scalars(select(MediaAsset))).all()
        assets[0].status = MediaAssetStatus.FAILED
        assets[1].created_at = func.now() - timedelta(
            seconds=settings.PRESIGNED_UPLOAD_EXPIRE_SECONDS + 1
        )
    # Failed assets and expired reservations no longer count.
    assert (await upload()).status_code == 201
    assert (await upload()).status_code == 201
    assert (await upload()).status_code == 413
    other = await client.post(
        "/api/v1/media/request-upload",
        headers=authorization(users["other_client"]),
        json=upload_payload(),
    )
    assert other.status_code == 201


async def test_signing_failure_rolls_back_reservation(submission_api):
    client, sessions, users, storage = submission_api
    draft = await create_draft(client, users)
    storage.create_presigned_put.side_effect = RuntimeError("Signing unavailable")
    response = await client.post(
        "/api/v1/media/request-upload",
        headers=authorization(users["client"]),
        json=upload_payload(draft["id"]),
    )
    assert response.status_code == 500
    async with sessions() as db:
        assert (
            await db.get(Submission, uuid.UUID(draft["id"]))
        ).status == SubmissionStatus.DRAFT
        assert await db.scalar(select(func.count()).select_from(MediaAsset)) == 0


@pytest.mark.parametrize(
    "outcome", ["ready", "ready_without_processing", "failed", "reviewed"]
)
async def test_media_lifecycle_and_replays(submission_api, outcome):
    client, sessions, users, _ = submission_api
    draft = await create_draft(client, users)
    response = await client.post(
        "/api/v1/media/request-upload",
        headers=authorization(users["client"]),
        json=upload_payload(draft["id"]),
    )
    assert response.status_code == 201
    ticket = response.json()
    asset_id = uuid.UUID(ticket["asset_id"])
    async with sessions.begin() as db:
        asset = await media_service.mark_uploaded(
            db, storage_key=ticket["storage_key"], size_bytes=1024
        )
        assert asset is not None
        assert (
            await db.get(Submission, uuid.UUID(draft["id"]))
        ).status == SubmissionStatus.UPLOADED
        # A retried webhook matches UPLOADED again so it can re-publish.
        assert (
            await media_service.mark_uploaded(
                db, storage_key=ticket["storage_key"], size_bytes=1024
            )
            is not None
        )
    if outcome != "ready_without_processing":
        async with sessions.begin() as db:
            assert (
                await media_service.mark_transcoding(db, asset_id=asset_id) is not None
            )
            assert (
                await db.get(Submission, uuid.UUID(draft["id"]))
            ).status == SubmissionStatus.TRANSCODING
    async with sessions.begin() as db:
        if outcome == "failed":
            await media_service.mark_failed(
                db,
                asset_id=asset_id,
                reason=MediaFailureReason.DURATION_EXCEEDED,
                detail="Too long",
            )
        else:
            await media_service.mark_ready(
                db,
                asset_id=asset_id,
                playback_key="derived/index.m3u8",
                thumbnail_key="derived/thumb.jpg",
                duration_seconds=20,
            )
    if outcome == "reviewed":
        async with sessions.begin() as db:
            submission = await db.get(Submission, uuid.UUID(draft["id"]))
            submission.status = SubmissionStatus.REVIEWED
        async with sessions.begin() as db:
            asset = await db.get(MediaAsset, asset_id)
            await submission_service.sync_media_status(db, asset)
    async with sessions.begin() as db:
        assert (
            await media_service.mark_uploaded(
                db, storage_key=ticket["storage_key"], size_bytes=1024
            )
            is None
        )
        assert await media_service.mark_transcoding(db, asset_id=asset_id) is None
        assert (
            await media_service.mark_failed(
                db,
                asset_id=asset_id,
                reason=MediaFailureReason.RETRIES_EXHAUSTED,
                detail=None,
            )
            is None
        )
        assert (
            await media_service.mark_ready(
                db,
                asset_id=asset_id,
                playback_key="late",
                thumbnail_key="late",
                duration_seconds=1,
            )
            is None
        )
    response = await client.get(
        f"/api/v1/submissions/{draft['id']}", headers=authorization(users["trainer"])
    )
    expected = (
        "FAILED"
        if outcome == "failed"
        else "REVIEWED"
        if outcome == "reviewed"
        else "READY"
    )
    assert response.json()["status"] == expected
    assert response.json()["media_asset"]["id"] == str(asset_id)
    response = await client.get(
        "/api/v1/submissions",
        params={"status": expected, "limit": 1},
        headers=authorization(users["trainer"]),
    )
    assert len(response.json()) == 1
    response = await client.get(
        "/api/v1/submissions",
        params={"offset": 1},
        headers=authorization(users["trainer"]),
    )
    assert response.json() == []


async def test_standalone_upload_remains_supported(submission_api):
    client, sessions, users, _ = submission_api
    response = await client.post(
        "/api/v1/media/request-upload",
        headers=authorization(users["client"]),
        json=upload_payload(),
    )
    assert response.status_code == 201
    async with sessions.begin() as db:
        asset = await media_service.mark_uploaded(
            db, storage_key=response.json()["storage_key"], size_bytes=1024
        )
        assert asset.submission_id is None


async def test_media_and_submission_roll_back_together(submission_api):
    client, sessions, users, _ = submission_api
    draft = await create_draft(client, users)
    response = await client.post(
        "/api/v1/media/request-upload",
        headers=authorization(users["client"]),
        json=upload_payload(draft["id"]),
    )
    assert response.status_code == 201
    ticket = response.json()
    with pytest.raises(RuntimeError, match="Rollback both states"):
        async with sessions.begin() as db:
            await media_service.mark_uploaded(
                db, storage_key=ticket["storage_key"], size_bytes=1024
            )
            raise RuntimeError("Rollback both states")
    async with sessions() as db:
        assert (
            await db.get(Submission, uuid.UUID(draft["id"]))
        ).status == SubmissionStatus.PENDING
        asset = await db.get(MediaAsset, uuid.UUID(ticket["asset_id"]))
        assert asset.status.value == "PENDING"


async def test_failure_before_uploaded_event_updates_submission(submission_api):
    client, sessions, users, _ = submission_api
    draft = await create_draft(client, users)
    response = await client.post(
        "/api/v1/media/request-upload",
        headers=authorization(users["client"]),
        json=upload_payload(draft["id"]),
    )
    assert response.status_code == 201
    async with sessions.begin() as db:
        await media_service.mark_failed(
            db,
            asset_id=uuid.UUID(response.json()["asset_id"]),
            reason=MediaFailureReason.SOURCE_NOT_FOUND,
            detail=None,
        )
    async with sessions() as db:
        assert (
            await db.get(Submission, uuid.UUID(draft["id"]))
        ).status == SubmissionStatus.FAILED


async def test_trainer_creates_review_and_participants_can_read_it(submission_api):
    client, sessions, users, _ = submission_api
    draft = await create_draft(client, users)
    response = await client.post(
        "/api/v1/media/request-upload",
        headers=authorization(users["client"]),
        json=upload_payload(draft["id"]),
    )
    assert response.status_code == 201
    async with sessions.begin() as db:
        await media_service.mark_uploaded(
            db, storage_key=response.json()["storage_key"], size_bytes=1024
        )
        await media_service.mark_ready(
            db,
            asset_id=uuid.UUID(response.json()["asset_id"]),
            playback_key="derived/ready/index.m3u8",
            thumbnail_key="derived/ready/thumb.jpg",
            duration_seconds=12,
        )

    payload = {
        "submission_id": draft["id"],
        "feedback": "Keep your hips level through the movement.",
        "annotations": [
            {"timestamp_seconds": 2.5, "content": "Drive through the lead foot."},
            {"timestamp_seconds": 8, "content": "Finish with a stable landing."},
        ],
    }
    response = await client.post(
        "/api/v1/reviews", headers=authorization(users["trainer"]), json=payload
    )
    assert response.status_code == 201, response.text
    review = response.json()
    assert review["submission_id"] == draft["id"]
    assert review["trainer_id"] == str(users["trainer"].id)
    assert [item["timestamp_seconds"] for item in review["annotations"]] == [2.5, 8]

    async with sessions() as db:
        assert (await db.get(Submission, uuid.UUID(draft["id"]))).status == SubmissionStatus.REVIEWED
        stored_review = await db.scalar(
            select(Review).where(Review.submission_id == uuid.UUID(draft["id"]))
        )
        assert stored_review is not None
        assert await db.scalar(
            select(func.count()).select_from(ReviewAnnotation)
        ) == 2

    for name in ("client", "trainer", "admin"):
        response = await client.get(
            f"/api/v1/reviews/{draft['id']}", headers=authorization(users[name])
        )
        assert response.status_code == 200
        assert response.json()["feedback"] == payload["feedback"]

    for name in ("other_client", "other_trainer"):
        response = await client.get(
            f"/api/v1/reviews/{draft['id']}", headers=authorization(users[name])
        )
        assert response.status_code == 404

    response = await client.post(
        "/api/v1/reviews", headers=authorization(users["trainer"]), json=payload
    )
    assert response.status_code == 409


async def test_only_assigned_trainer_can_create_review(submission_api):
    client, sessions, users, _ = submission_api
    draft = await create_draft(client, users)
    async with sessions.begin() as db:
        submission = await db.get(Submission, uuid.UUID(draft["id"]))
        submission.status = SubmissionStatus.READY

    payload = {
        "submission_id": draft["id"],
        "feedback": "Feedback",
        "annotations": [],
    }
    response = await client.post(
        "/api/v1/reviews", headers=authorization(users["other_trainer"]), json=payload
    )
    assert response.status_code == 404
    response = await client.post(
        "/api/v1/reviews", headers=authorization(users["client"]), json=payload
    )
    assert response.status_code == 403


async def test_assigned_trainer_edits_review(submission_api):
    client, sessions, users, _ = submission_api
    draft = await create_draft(client, users)
    path = f"/api/v1/reviews/{draft['id']}"
    trainer = authorization(users["trainer"])
    edit = {
        "feedback": "Edited",
        "annotations": [
            {"timestamp_seconds": 9, "content": "New"},
            {"timestamp_seconds": 3, "content": "Moved"},
        ],
    }
    async with sessions.begin() as db:
        submission = await db.get(Submission, uuid.UUID(draft["id"]))
        submission.status = SubmissionStatus.READY
    # Nothing to edit before the review exists.
    assert (await client.put(path, headers=trainer, json=edit)).status_code == 404

    response = await client.post(
        "/api/v1/reviews",
        headers=trainer,
        json={
            "submission_id": draft["id"],
            "feedback": "Original",
            "annotations": [{"timestamp_seconds": 2.5, "content": "Old"}],
        },
    )
    assert response.status_code == 201

    for name, status_code in (
        ("other_trainer", 404), ("client", 403), ("admin", 403), ("inactive", 403)
    ):
        response = await client.put(path, headers=authorization(users[name]), json=edit)
        assert response.status_code == status_code, name
    # A forgotten list must not wipe the annotations.
    response = await client.put(path, headers=trainer, json={"feedback": "Edited"})
    assert response.status_code == 422
    review = (await client.get(path, headers=trainer)).json()
    assert (review["feedback"], len(review["annotations"])) == ("Original", 1)

    response = await client.put(path, headers=trainer, json=edit)
    assert response.status_code == 200, response.text
    assert response.json()["id"] == review["id"]
    seen = (await client.get(path, headers=authorization(users["client"]))).json()
    assert seen == response.json()
    assert seen["feedback"] == "Edited"
    assert [(a["timestamp_seconds"], a["content"]) for a in seen["annotations"]] == [
        (3, "Moved"), (9, "New")
    ]
    messages = (
        await client.get(
            f"/api/v1/conversations/{draft['conversation_id']}/messages", headers=trainer
        )
    ).json()
    assert messages[-1]["type"] == "SYSTEM"
    assert messages[-1]["content"] == "The trainer updated the review."

    # Simultaneous saves: one wins whole, their annotations never merge.
    responses = await asyncio.gather(
        *(client.put(path, headers=trainer, json=edit) for _ in range(5))
    )
    assert [r.status_code for r in responses] == [200] * 5
    async with sessions() as db:
        assert await db.scalar(select(func.count()).select_from(ReviewAnnotation)) == 2
        submission = await db.get(Submission, uuid.UUID(draft["id"]))
        assert submission.status == SubmissionStatus.REVIEWED


@pytest.mark.parametrize("linked", [True, False])
async def test_private_playback_authorization(submission_api, linked):
    client, sessions, users, storage = submission_api
    draft = await create_draft(client, users) if linked else None
    response = await client.post(
        "/api/v1/media/request-upload",
        headers=authorization(users["client"]),
        json=upload_payload(draft["id"] if draft else None),
    )
    assert response.status_code == 201
    asset_id = uuid.UUID(response.json()["asset_id"])
    prefix = f"derived/{users['client'].id}/{asset_id}"
    async with sessions.begin() as db:
        await media_service.mark_uploaded(
            db, storage_key=response.json()["storage_key"], size_bytes=1024
        )
        await media_service.mark_ready(
            db,
            asset_id=asset_id,
            playback_key=f"{prefix}/hls/index.m3u8",
            thumbnail_key=f"{prefix}/thumb.jpg",
            duration_seconds=20,
        )
    storage.create_presigned_get.return_value = "https://storage.example/signed"
    for name in ("client", "trainer", "admin", "other_client", "other_trainer", "inactive"):
        storage.reset_mock()
        allowed = name in ("client", "admin") or (name == "trainer" and linked)
        response = await client.get(
            f"/api/v1/media/{asset_id}/play", headers=authorization(users[name])
        )
        expected = 403 if name == "inactive" else 200 if allowed else 404
        assert response.status_code == expected, response.text
        if not allowed:
            storage.create_presigned_get.assert_not_awaited()
            continue
        ticket = response.json()
        storage.create_presigned_get.assert_any_await(f"{prefix}/hls/index.m3u8", 300)
        storage.create_presigned_get.assert_any_await(f"{prefix}/thumb.jpg", 300)
        segment_url = ticket["segment_url_template"].replace("{segment}", "seg_000.ts")
        response = await client.get(segment_url, follow_redirects=False)
        assert response.status_code == 307
        assert response.headers["location"] == "https://storage.example/signed"
        assert response.content == b""
        if name == "trainer":
            async with sessions.begin() as db:
                submission = await db.get(Submission, uuid.UUID(draft["id"]))
                submission.trainer_id = users["other_trainer"].id
            response = await client.get(segment_url, follow_redirects=False)
            assert response.status_code == 404
            async with sessions.begin() as db:
                submission = await db.get(Submission, uuid.UUID(draft["id"]))
                submission.trainer_id = users["trainer"].id


async def test_conversation_messages_authorization_and_system_entries(submission_api):
    client, sessions, users, _ = submission_api
    draft = await create_draft(client, users)
    path = f"/api/v1/conversations/{draft['conversation_id']}/messages"

    for name in ("client", "trainer"):
        response = await client.post(
            path, headers=authorization(users[name]), json={"content": f" hi {name} "}
        )
        assert response.status_code == 201, response.text
        assert response.json()["type"] == "TEXT"
        assert response.json()["content"] == f"hi {name}"
        assert response.json()["sender_id"] == str(users[name].id)

    for name in ("other_client", "other_trainer"):
        headers = authorization(users[name])
        assert (await client.get(path, headers=headers)).status_code == 404
        assert (
            await client.post(path, headers=headers, json={"content": "x"})
        ).status_code == 404

    assert (
        await client.post(path, headers=authorization(users["client"]), json={"content": " "})
    ).status_code == 422

    # READY media and the review each leave a server-written entry.
    response = await client.post(
        "/api/v1/media/request-upload",
        headers=authorization(users["client"]),
        json=upload_payload(draft["id"]),
    )
    asset_id = uuid.UUID(response.json()["asset_id"])
    async with sessions.begin() as db:
        await media_service.mark_uploaded(
            db, storage_key=response.json()["storage_key"], size_bytes=1024
        )
        asset = await media_service.mark_ready(
            db,
            asset_id=asset_id,
            playback_key="derived/ready/index.m3u8",
            thumbnail_key="derived/ready/thumb.jpg",
            duration_seconds=12,
        )
        assert await message_service.announce_media(db, asset) is not None
    response = await client.post(
        "/api/v1/reviews",
        headers=authorization(users["trainer"]),
        json={"submission_id": draft["id"], "feedback": "Good", "annotations": []},
    )
    assert response.status_code == 201

    response = await client.get(path, headers=authorization(users["admin"]))
    assert response.status_code == 200
    messages = response.json()
    assert [m["type"] for m in messages] == ["TEXT", "TEXT", "MEDIA_SUBMISSION", "REVIEW"]
    assert messages[2]["media_asset_id"] == str(asset_id)
    assert messages[3]["review_id"] is not None
    assert messages[3]["sender_id"] == str(users["trainer"].id)


async def test_sweeper_fails_stuck_media_and_loses_to_late_events(submission_api):
    client, sessions, users, _ = submission_api

    async def upload(state):
        draft = await create_draft(client, users)
        ticket = (
            await client.post(
                "/api/v1/media/request-upload",
                headers=authorization(users["client"]),
                json=upload_payload(draft["id"]),
            )
        ).json()
        asset_id = uuid.UUID(ticket["asset_id"])
        async with sessions.begin() as db:
            await media_service.mark_uploaded(
                db, storage_key=ticket["storage_key"], size_bytes=1024
            )
            if state == MediaAssetStatus.TRANSCODING:
                await media_service.mark_transcoding(db, asset_id=asset_id)
        return asset_id, uuid.UUID(draft["id"])

    def backdate(asset_id, seconds):
        # SQL-side clock, like the sweeper: no tz-aware Python datetimes.
        return (
            update(MediaAsset)
            .where(MediaAsset.id == asset_id)
            .values(updated_at=func.now() - timedelta(seconds=seconds))
        )

    uploaded_after = settings.MEDIA_STUCK_UPLOADED_AFTER_SECONDS
    transcoding_after = settings.MEDIA_STUCK_TRANSCODING_AFTER_SECONDS
    assert uploaded_after > transcoding_after + 60
    transcoding, transcoding_sub = await upload(MediaAssetStatus.TRANSCODING)
    uploaded, uploaded_sub = await upload(MediaAssetStatus.UPLOADED)
    fresh, _ = await upload(MediaAssetStatus.TRANSCODING)
    queued, _ = await upload(MediaAssetStatus.UPLOADED)
    late_ready, _ = await upload(MediaAssetStatus.TRANSCODING)
    async with sessions.begin() as db:
        for asset_id in (transcoding, late_ready):
            await db.execute(backdate(asset_id, transcoding_after + 60))
        await db.execute(backdate(uploaded, uploaded_after + 60))
        await db.execute(backdate(fresh, transcoding_after - 60))
        # Waiting in a queue backlog: past the TRANSCODING limit, not the UPLOADED one.
        await db.execute(backdate(queued, transcoding_after + 60))
        # The late media.transcoded lands before the sweep: the sweep must skip it.
        assert await media_service.mark_ready(
            db,
            asset_id=late_ready,
            playback_key="derived/late/index.m3u8",
            thumbnail_key="derived/late/thumb.jpg",
            duration_seconds=5,
        )

    realtime = AsyncMock()
    assert await sweep_once(sessions, realtime) == 2
    assert await sweep_once(sessions, realtime) == 0  # replayed sweep is a no-op

    async with sessions() as db:
        for asset_id, submission_id in (
            (transcoding, transcoding_sub),
            (uploaded, uploaded_sub),
        ):
            asset = await db.get(MediaAsset, asset_id)
            assert asset.status == MediaAssetStatus.FAILED
            assert asset.failure_reason == MediaFailureReason.PROCESSING_TIMEOUT
            assert asset.failure_detail == "Processing timed out"
            assert (await db.get(Submission, submission_id)).status == (
                SubmissionStatus.FAILED
            )
        assert (await db.get(MediaAsset, fresh)).status == MediaAssetStatus.TRANSCODING
        assert (await db.get(MediaAsset, queued)).status == MediaAssetStatus.UPLOADED
        assert (await db.get(MediaAsset, late_ready)).status == MediaAssetStatus.READY
        assert (
            await db.scalar(
                select(func.count())
                .select_from(Message)
                .where(Message.type == MessageType.SYSTEM)
            )
        ) == 2

    # Same fan-out as a worker failure: media_updated to the owner, chat to both sides.
    events = [call.args[1].type for call in realtime.publish.await_args_list]
    assert events.count("media_updated") == 2
    assert events.count("message_created") == 4

    # A media.transcoded that arrives after the sweep loses cleanly.
    async with sessions.begin() as db:
        assert (
            await media_service.mark_ready(
                db,
                asset_id=transcoding,
                playback_key="derived/x/index.m3u8",
                thumbnail_key="derived/x/thumb.jpg",
                duration_seconds=5,
            )
            is None
        )
        assert await media_service.mark_transcoding(db, asset_id=uploaded) is None


async def test_trainer_list_shows_only_active_approved_trainers(submission_api):
    client, _, users, _ = submission_api
    response = await client.get(
        "/api/v1/trainers", headers=authorization(users["client"])
    )
    assert response.status_code == 200
    assert response.json() == [
        {
            "id": str(users[name].id),
            "full_name": f"Name of {name}",
            "specialization": None,
            "bio": None,
        }
        for name in ("other_trainer", "trainer")
    ]
    assert "@example.com" not in response.text


async def test_only_admin_approval_makes_a_trainer_selectable(submission_api):
    client, _, users, _ = submission_api
    trainer_id = str(users["unapproved"].id)
    url = f"/api/v1/trainers/{trainer_id}/approve"

    async def listed():
        response = await client.get(
            "/api/v1/trainers", headers=authorization(users["client"])
        )
        return trainer_id in [t["id"] for t in response.json()]

    for name in ("client", "trainer", "unapproved"):
        response = await client.post(url, headers=authorization(users[name]))
        assert response.status_code == 403
    assert not await listed()

    admin = authorization(users["admin"])
    for _ in range(2):  # approving twice is a no-op
        assert (await client.post(url, headers=admin)).status_code == 204
    assert await listed()
    response = await client.post(
        "/api/v1/submissions",
        headers=authorization(users["client"]),
        json={"trainer_id": trainer_id, "title": "Review"},
    )
    assert response.status_code == 201

    board = (await client.get("/api/v1/users", headers=admin)).json()
    approved = {u["email"] for u in board if u["is_approved_trainer"]}
    assert approved == {
        f"{name}@example.com"
        for name in ("trainer", "other_trainer", "inactive", "unapproved")
    }
    for target in (users["client"].id, uuid.uuid4()):
        response = await client.post(f"/api/v1/trainers/{target}/approve", headers=admin)
        assert response.status_code == 404


async def test_trainer_edits_own_profile_without_changing_approval(submission_api):
    client, _, users, _ = submission_api
    profile = {"full_name": " Ana Ruiz ", "specialization": "Squats", "bio": "Hi"}
    for name, approved in (("trainer", True), ("unapproved", False)):
        headers = authorization(users[name])
        before = await client.get("/api/v1/trainers/me", headers=headers)
        assert before.json()["is_approved"] is approved
        response = await client.put("/api/v1/trainers/me", headers=headers, json=profile)
        assert response.status_code == 200, response.text
        saved = {
            "id": str(users[name].id),
            "full_name": "Ana Ruiz",
            "specialization": "Squats",
            "bio": "Hi",
            "is_approved": approved,
        }
        assert response.json() == saved
        after = await client.get("/api/v1/trainers/me", headers=headers)
        assert after.json() == saved

    headers = authorization(users["unapproved"])
    for bad in ({"full_name": "  "}, {"is_approved": True}, {"bio": "x" * 2001}):
        response = await client.put(
            "/api/v1/trainers/me", headers=headers, json={**profile, **bad}
        )
        assert response.status_code == 422
    for name in ("client", "admin"):
        response = await client.put(
            "/api/v1/trainers/me", headers=authorization(users[name]), json=profile
        )
        assert response.status_code == 403


async def test_migration_approves_trainers_who_already_exist(
    submission_api, database_url
):
    _, sessions, users, _ = submission_api
    # "unapproved" has no profile row, like every trainer registered before this migration.
    run_alembic(database_url.database, "downgrade", "b3d7e9f1a2c4")
    run_alembic(database_url.database, "upgrade", "head")
    async with sessions() as db:
        rows = await db.execute(select(TrainerProfile.user_id, TrainerProfile.is_approved))
        assert {tuple(row) for row in rows} == {
            (user.id, True) for user in users.values() if user.role == UserRole.TRAINER
        }
