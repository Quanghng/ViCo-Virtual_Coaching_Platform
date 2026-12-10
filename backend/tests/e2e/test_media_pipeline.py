"""Live upload -> webhook -> broker -> worker -> playback pipeline.

Opt in with VICO_TEST_E2E=1. Needs `docker compose up -d` (incl. the worker) and the
API running (VICO_E2E_API_URL, default http://localhost:8000). Writes to the dev
database and bucket, then deletes its own users, rows and objects.
"""

import asyncio
import os
import time
import uuid
from pathlib import Path

import httpx
import pytest
from sqlalchemy import delete
from sqlalchemy.ext.asyncio import create_async_engine

from app.core.config import settings
from app.core.storage import S3StorageClient
from app.models import Conversation, MediaAsset, Submission, User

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
        password = "e2e-" + uuid.uuid4().hex
        user_ids = []
        tokens = {}
        for role in ("CLIENT", "TRAINER"):
            email = f"e2e-{role.lower()}-{uuid.uuid4().hex[:12]}@example.com"
            response = await http.post(
                f"{API}/auth/register",
                json={"email": email, "password": password, "role": role},
            )
            assert response.status_code == 201, response.text
            user_ids.append(uuid.UUID(response.json()["id"]))
            tokens[role] = await _token(http, email, password)
        try:
            yield http, tokens, user_ids
        finally:
            await _cleanup(user_ids)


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
