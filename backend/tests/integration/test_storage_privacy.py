"""Live object-storage privacy checks. Opt in with VICO_TEST_STORAGE=1 (needs MinIO up)."""

import asyncio
import os
import uuid

import httpx
import pytest

from app.core.config import settings
from app.core.storage import S3StorageClient

pytestmark = [
    pytest.mark.anyio,
    pytest.mark.skipif(
        os.environ.get("VICO_TEST_STORAGE") != "1",
        reason="Set VICO_TEST_STORAGE=1 to run against the configured object storage",
    ),
]


@pytest.fixture
def anyio_backend():
    return "asyncio"


async def test_bucket_is_private_and_signed_urls_expire():
    storage = S3StorageClient()
    # derived/ so the upload does not trigger the storage webhook.
    key = f"derived/privacy-test/{uuid.uuid4()}/probe.txt"
    base = f"{settings.S3_PUBLIC_ENDPOINT_URL.rstrip('/')}/{settings.S3_MEDIA_BUCKET}"
    async with httpx.AsyncClient() as http:
        put_url = await storage.create_presigned_put(key, "text/plain", 60)
        put = await http.put(put_url, content=b"probe", headers={"Content-Type": "text/plain"})
        assert put.status_code == 200, put.text
        try:
            assert (await http.get(f"{base}/{key}")).status_code == 403
            assert (await http.get(f"{base}/?list-type=2")).status_code == 403
            assert (await http.put(f"{base}/{key}x", content=b"x")).status_code == 403
            sized = await storage.create_presigned_put(key, "text/plain", 60, size_bytes=5)
            for body, status in ((b"probe", 200), (b"longer than signed", 403)):
                put = await http.put(sized, content=body, headers={"Content-Type": "text/plain"})
                assert put.status_code == status

            signed = await storage.create_presigned_get(key, 60)
            response = await http.get(signed)
            assert response.status_code == 200 and response.content == b"probe"

            short = await storage.create_presigned_get(key, 1)
            await asyncio.sleep(2)
            assert (await http.get(short)).status_code == 403
        finally:
            await storage.delete_prefix(key.removesuffix("probe.txt"))
        assert await storage.head_object(key) is None
