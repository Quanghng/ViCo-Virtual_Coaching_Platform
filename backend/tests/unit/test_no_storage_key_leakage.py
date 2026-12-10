"""Browser-facing contracts must not carry storage keys (only signed URLs or ids)."""

import uuid

from app.main import app
from app.models.media_asset import MediaAsset, MediaAssetStatus
from app.schemas.realtime import ClientEvent, media_updated_event

# The uploader needs its own source key to complete the direct PUT.
ALLOWED = {("UploadTicket", "storage_key")}


def _key_fields(schemas):
    return {
        (name, field)
        for name, schema in schemas.items()
        for field in schema.get("properties", {})
        if field.endswith("_key")
    }


def test_api_responses_expose_no_storage_keys():
    schemas = app.openapi()["components"]["schemas"]
    assert "SubmissionRead" in schemas and "MediaAssetRead" in schemas
    assert _key_fields(schemas) - ALLOWED == set()


def test_realtime_events_expose_no_storage_keys():
    schema = ClientEvent.model_json_schema()
    assert _key_fields({"ClientEvent": schema, **schema.get("$defs", {})}) == set()


def test_media_updated_event_carries_no_keys():
    asset = MediaAsset(
        id=uuid.uuid4(),
        status=MediaAssetStatus.READY,
        storage_key="media/o/a/source.mp4",
        playback_key="derived/o/a/hls/index.m3u8",
        thumbnail_key="derived/o/a/thumb.jpg",
        duration_seconds=3.0,
    )
    payload = media_updated_event(asset).model_dump_json()
    assert "media/" not in payload and "derived/" not in payload
