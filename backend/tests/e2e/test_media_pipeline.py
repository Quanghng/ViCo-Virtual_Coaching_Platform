"""Live upload -> webhook -> broker -> worker -> playback pipeline.

Opt in with VICO_TEST_E2E=1. Needs `docker compose up -d` (incl. the worker) and the
API running (VICO_E2E_API_URL, default http://localhost:8000). Writes to the dev
database and bucket, then deletes its own users, rows and objects.
"""

import asyncio
import os
import subprocess
import time
import uuid
from pathlib import Path

import aio_pika
import httpx
import pytest
import redis.asyncio as redis
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.core.config import settings
from app.core.storage import S3StorageClient
from app.models import Conversation, MediaAsset, Submission, User
from app.schemas.events import MediaUploadedEvent, MediaUploadedPayload
from app.services import trainer_service

pytestmark = [
    pytest.mark.anyio,
    pytest.mark.skipif(
        os.environ.get("VICO_TEST_E2E") != "1",
        reason="Set VICO_TEST_E2E=1 to run against the live compose stack and API",
    ),
]

API = os.environ.get("VICO_E2E_API_URL", "http://localhost:8000").rstrip("/") + "/api/v1"
TIMEOUT_SECONDS = 60
VIDEO = Path(__file__).parent / "fixtures" / "tiny.mp4"
COMPOSE_FILE = Path(__file__).resolve().parents[3] / "docker-compose.yaml"


@pytest.fixture
def anyio_backend():
    return "asyncio"


async def _token(http: httpx.AsyncClient, email: str, password: str) -> str:
    response = await http.post(
        f"{API}/auth/login", data={"username": email, "password": password}
    )
    assert response.status_code == 200, response.text
    return response.json()["access_token"]


@pytest.fixture
async def stack():
    """A fresh client + trainer pair; removes everything they created afterwards."""
    async with httpx.AsyncClient(timeout=10) as http:
        try:
            await http.get(API.removesuffix("/api/v1") + "/health")
        except httpx.TransportError:
            pytest.fail(f"API is not reachable at {API}; start uvicorn first")
        await _reset_rate_limits()
        password = "e2e-" + uuid.uuid4().hex
        user_ids = []
        tokens = {}
        for role in ("CLIENT", "TRAINER"):
            email = f"e2e-{role.lower()}-{uuid.uuid4().hex[:12]}@example.com"
            response = await http.post(
                f"{API}/auth/register",
                json={
                    "email": email,
                    "password": password,
                    "full_name": f"E2E {role.lower()}",
                    "role": role,
                },
            )
            assert response.status_code == 201, response.text
            user_ids.append(uuid.UUID(response.json()["id"]))
            tokens[role] = await _token(http, email, password)
        try:
            await _approve_trainer(user_ids[1])
            yield http, tokens, user_ids
        finally:
            await _cleanup(user_ids)


async def _reset_rate_limits() -> None:
    """Every run signs up from one IP, so repeated runs would hit the per-IP limits."""
    async with redis.from_url(settings.REDIS_URL) as client:
        async for key in client.scan_iter("ratelimit:*"):
            await client.delete(key)


async def _approve_trainer(trainer_id: uuid.UUID) -> None:
    """Through the service: admins cannot be registered, so there is no token to use."""
    engine = create_async_engine(settings.DATABASE_URL)
    try:
        async with AsyncSession(engine) as db, db.begin():
            await trainer_service.approve(db, trainer_id)
    finally:
        await engine.dispose()


async def _cleanup(user_ids: list[uuid.UUID]) -> None:
    storage = S3StorageClient()
    async with storage._client(public=False) as s3:
        for owner in user_ids:
            for prefix in (f"media/{owner}/", f"derived/{owner}/"):
                pages = s3.get_paginator("list_objects_v2").paginate(
                    Bucket=settings.S3_MEDIA_BUCKET, Prefix=prefix
                )
                async for page in pages:
                    for item in page.get("Contents", []):
                        await s3.delete_object(
                            Bucket=settings.S3_MEDIA_BUCKET, Key=item["Key"]
                        )
    engine = create_async_engine(settings.DATABASE_URL)
    try:
        async with engine.begin() as db:
            # FK order: assets -> submissions -> conversations (messages cascade) -> users.
            await db.execute(delete(MediaAsset).where(MediaAsset.owner_id.in_(user_ids)))
            await db.execute(delete(Submission).where(Submission.client_id.in_(user_ids)))
            await db.execute(
                delete(Conversation).where(Conversation.client_id.in_(user_ids))
            )
            await db.execute(delete(User).where(User.id.in_(user_ids)))
    finally:
        await engine.dispose()


async def _upload(http, tokens, user_ids, content: bytes) -> str:
    client = {"Authorization": f"Bearer {tokens['CLIENT']}"}
    response = await http.post(
        f"{API}/submissions",
        json={"trainer_id": str(user_ids[1]), "title": "e2e pipeline"},
        headers=client,
    )
    assert response.status_code == 201, response.text
    submission_id = response.json()["id"]
    response = await http.post(
        f"{API}/media/request-upload",
        json={
            "filename": "clip.mp4",
            "mime_type": "video/mp4",
            "size_bytes": len(content),
            "submission_id": submission_id,
        },
        headers=client,
    )
    assert response.status_code == 201, response.text
    ticket = response.json()
    put = await http.put(
        ticket["upload_url"], content=content, headers=ticket["required_headers"]
    )
    assert put.status_code == 200, put.text
    return submission_id


async def _wait_for(http, token: str, submission_id: str, terminal: str) -> dict:
    deadline = time.monotonic() + TIMEOUT_SECONDS
    seen = None
    while time.monotonic() < deadline:
        response = await http.get(
            f"{API}/submissions/{submission_id}",
            headers={"Authorization": f"Bearer {token}"},
        )
        assert response.status_code == 200, response.text
        body = response.json()
        asset = body["media_asset"]
        seen = (body["status"], asset and asset["status"])
        if seen[1] in ("READY", "FAILED"):
            assert seen == (terminal, terminal), f"expected {terminal}, got {seen}"
            return body
        await asyncio.sleep(1)
    pytest.fail(
        f"Timed out after {TIMEOUT_SECONDS}s waiting for {terminal}; last "
        f"(submission, asset) status was {seen}. Is the worker running and does "
        "MinIO reach the webhook (STORAGE_WEBHOOK_ENDPOINT)?"
    )


async def test_upload_reaches_ready_and_plays(stack):
    http, tokens, user_ids = stack
    submission_id = await _upload(http, tokens, user_ids, VIDEO.read_bytes())
    body = await _wait_for(http, tokens["CLIENT"], submission_id, "READY")

    # The assigned trainer can play it too; check both sides of the contract.
    for role in ("CLIENT", "TRAINER"):
        play = await http.get(
            f"{API}/media/{body['media_asset']['id']}/play",
            headers={"Authorization": f"Bearer {tokens[role]}"},
        )
        assert play.status_code == 200, play.text
    ticket = play.json()
    playlist = await http.get(ticket["playlist_url"])
    assert playlist.status_code == 200
    assert playlist.text.startswith("#EXTM3U")
    segment = next(
        line for line in playlist.text.splitlines() if line and not line.startswith("#")
    )
    # Segment request goes through the API's 307 to a signed storage URL.
    seg = await http.get(
        ticket["segment_url_template"].replace("%7Bsegment%7D", segment).replace(
            "{segment}", segment
        ),
        follow_redirects=True,
    )
    assert seg.status_code == 200 and seg.content, seg.status_code
    thumb = await http.get(ticket["thumbnail_url"])
    assert thumb.status_code == 200 and thumb.content[:2] == b"\xff\xd8"


async def test_non_video_upload_fails(stack):
    http, tokens, user_ids = stack
    submission_id = await _upload(http, tokens, user_ids, b"this is not a video\n" * 50)
    await _wait_for(http, tokens["CLIENT"], submission_id, "FAILED")


def _worker_log_lines(needle: str) -> list[tuple[str, str]]:
    """(container, line) for every worker log line containing `needle`."""
    logs = subprocess.run(
        ["docker", "compose", "-f", str(COMPOSE_FILE), "logs", "--no-color", "worker"],
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    return [
        (prefix.strip(), line)
        for prefix, _, line in (raw.partition("|") for raw in logs.splitlines())
        if needle in line
    ]


async def _derived_etags(owner_id: uuid.UUID, asset_id: str) -> dict[str, str]:
    storage = S3StorageClient()
    etags = {}
    async with storage._client(public=False) as s3:
        pages = s3.get_paginator("list_objects_v2").paginate(
            Bucket=settings.S3_MEDIA_BUCKET, Prefix=f"derived/{owner_id}/{asset_id}/"
        )
        async for page in pages:
            for item in page.get("Contents", []):
                etags[item["Key"]] = item["ETag"]
    return etags


async def _assert_ready(http, token: str, submission_id: str, asset_id: str) -> None:
    response = await http.get(
        f"{API}/submissions/{submission_id}",
        headers={"Authorization": f"Bearer {token}"},
    )
    assert response.status_code == 200, response.text
    body = response.json()
    seen = (body["status"], body["media_asset"]["id"], body["media_asset"]["status"])
    assert seen == ("READY", asset_id, "READY"), f"status regressed: {seen}"


async def test_concurrent_uploads_spread_across_workers(stack):
    """Run with `docker compose up -d --scale worker=3`."""
    http, tokens, user_ids = stack
    clip = VIDEO.read_bytes()
    submissions = await asyncio.gather(
        *(_upload(http, tokens, user_ids, clip) for _ in range(3))
    )
    bodies = await asyncio.gather(
        *(_wait_for(http, tokens["CLIENT"], s, "READY") for s in submissions)
    )
    workers = {
        container
        for body in bodies
        for container, _ in _worker_log_lines(
            f"Processing asset {body['media_asset']['id']}"
        )
    }
    assert len(workers) > 1, (
        f"All 3 jobs ran on {workers}; start the stack with "
        "`docker compose up -d --scale worker=3`"
    )


async def test_duplicate_delivery_keeps_asset_ready(stack):
    """The same media.uploaded delivered twice must not regress status or mix output."""
    http, tokens, user_ids = stack
    submission_id = await _upload(http, tokens, user_ids, VIDEO.read_bytes())
    body = await _wait_for(http, tokens["CLIENT"], submission_id, "READY")
    asset_id = body["media_asset"]["id"]
    owner_id = user_ids[0]
    before = await _derived_etags(owner_id, asset_id)
    assert any(key.endswith("/hls/index.m3u8") for key in before), before

    event = MediaUploadedEvent(
        data=MediaUploadedPayload(
            asset_id=asset_id,
            owner_id=owner_id,
            storage_key=f"media/{owner_id}/{asset_id}/source.mp4",
            mime_type="video/mp4",
            size_bytes=VIDEO.stat().st_size,
        )
    )
    connection = await aio_pika.connect_robust(settings.RABBITMQ_URL)
    async with connection:
        channel = await connection.channel()
        exchange = await channel.get_exchange(settings.MEDIA_EVENTS_EXCHANGE)
        for _ in range(2):  # identical body and message id, as a broker redelivery would be
            await exchange.publish(
                aio_pika.Message(
                    event.model_dump_json().encode(),
                    content_type="application/json",
                    message_id=str(event.event_id),
                ),
                routing_key="media.uploaded",
            )

    # Original run + 2 duplicates; the asset must read READY the whole time.
    ready_line = f"Asset {asset_id} ready"
    deadline = time.monotonic() + TIMEOUT_SECONDS
    while len(_worker_log_lines(ready_line)) < 3:
        assert time.monotonic() < deadline, (
            f"Timed out after {TIMEOUT_SECONDS}s: duplicates of {asset_id} were not "
            f"both reprocessed ({_worker_log_lines(asset_id)})"
        )
        await _assert_ready(http, tokens["CLIENT"], submission_id, asset_id)
        await asyncio.sleep(0.5)
    await asyncio.sleep(1)  # let the API consume the duplicates' last status events
    await _assert_ready(http, tokens["CLIENT"], submission_id, asset_id)

    # Deterministic keys and byte-identical encodes: same objects, same ETags.
    assert await _derived_etags(owner_id, asset_id) == before
    play = await http.get(
        f"{API}/media/{asset_id}/play",
        headers={"Authorization": f"Bearer {tokens['CLIENT']}"},
    )
    assert play.status_code == 200, play.text
    playlist = await http.get(play.json()["playlist_url"])
    assert playlist.status_code == 200 and playlist.text.startswith("#EXTM3U")


async def test_garbage_events_land_in_dead_letter_queue():
    """Poison on each consumer's queue is rejected without requeue into dlx.media.q."""
    async with httpx.AsyncClient(timeout=5) as http:
        try:
            await http.get(API.removesuffix("/api/v1") + "/health")
        except httpx.TransportError:
            pytest.fail(f"API is not reachable at {API}; its status consumer is needed")

    # routing key -> (consumer queue that must reject it, its dead-letter routing key)
    expected = {
        # The worker's queue; the backend has no setting for it.
        "media.uploaded": ("media.transcode.q", "media.rejected"),
        "media.failed": (settings.MEDIA_STATUS_QUEUE, "media.status.dead"),
    }
    ids = {f"e2e-garbage-{uuid.uuid4().hex}": key for key in expected}
    found: dict[str, tuple[str, str]] = {}

    connection = await aio_pika.connect_robust(settings.RABBITMQ_URL)
    async with connection:
        channel = await connection.channel()
        exchange = await channel.get_exchange(settings.MEDIA_EVENTS_EXCHANGE)
        for message_id, routing_key in ids.items():
            await exchange.publish(
                aio_pika.Message(b"\x00 not an event {", message_id=message_id),
                routing_key=routing_key,
            )

        dlq = await channel.get_queue(settings.DEAD_LETTER_QUEUE)
        deadline = time.monotonic() + TIMEOUT_SECONDS
        while len(found) < len(ids) and time.monotonic() < deadline:
            others = []
            while (msg := await dlq.get(no_ack=False, fail=False)) is not None:
                if msg.message_id in ids:
                    death = msg.headers["x-death"][0]
                    found[ids[msg.message_id]] = (death["queue"], msg.routing_key)
                    await msg.ack()  # ours: remove it, leave everything else
                else:
                    others.append(msg)
            for msg in others:
                await msg.nack(requeue=True)
            await asyncio.sleep(0.5)

    missing = sorted(set(expected) - set(found))
    assert not missing, (
        f"Timed out after {TIMEOUT_SECONDS}s: garbage on {missing} never reached "
        f"{settings.DEAD_LETTER_QUEUE}. Are the worker and the API consumer running?"
    )
    assert found == expected
