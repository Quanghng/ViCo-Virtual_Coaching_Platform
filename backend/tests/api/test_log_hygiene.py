"""No log line from the upload/playback/webhook paths may carry a signed URL, token or key."""

import json
import logging

from app.core.config import settings
from app.core.logging import JsonFormatter, request_id_var
from app.core.storage import ObjectMeta
from tests.api.test_media_playback_api import authorization, playback_api  # noqa: F401
from tests.api.test_storage_webhook_api import (  # noqa: F401
    AUTH,
    KEY,
    notification,
    webhook,
)


def _all_output(caplog) -> str:
    fmt = JsonFormatter()
    return "\n".join(fmt.format(r) for r in caplog.records)


def test_playback_logs_leak_nothing(playback_api, caplog):  # noqa: F811
    client, _, _, asset, owner, *_ = playback_api
    caplog.set_level(logging.DEBUG)
    headers = authorization(owner)
    ticket = client.get(f"/api/v1/media/{asset.id}/play", headers=headers).json()
    client.get(
        ticket["segment_url_template"].replace("{segment}", "seg_000.ts"),
        follow_redirects=False,
    )
    raw = "\n".join(r.getMessage() for r in caplog.records)
    for secret in (headers["Authorization"].split()[1], asset.playback_key, "X-Amz", "expires="):
        assert secret not in raw


def test_webhook_logs_leak_no_storage_key(webhook, caplog):  # noqa: F811
    client, storage, *_ = webhook
    caplog.set_level(logging.DEBUG)
    client.post("/api/v1/webhooks/storage", json=notification("derived/x/y/z.ts"), headers=AUTH)
    storage.head_object.return_value = None
    client.post("/api/v1/webhooks/storage", json=notification(), headers=AUTH)
    storage.head_object.return_value = ObjectMeta(
        key=KEY, size=settings.MAX_UPLOAD_BYTES + 1, content_type="video/mp4"
    )
    client.post("/api/v1/webhooks/storage", json=notification(), headers=AUTH)
    assert caplog.records, "paths under test logged nothing"
    raw = _all_output(caplog)
    assert KEY not in raw and "derived/x/y" not in raw and settings.STORAGE_WEBHOOK_TOKEN not in raw


def test_formatter_emits_json_with_request_id_and_scrubs_secrets():
    request_id_var.set("req-1")
    try:
        raise RuntimeError(
            "GET https://s.example/derived/u/a/x.ts?X-Amz-Signature=abc failed, Bearer eyJa.b.c GET /stream?ticket=tickettoken123 200"
        )
    except RuntimeError:
        record = logging.LogRecord(
            "t", logging.ERROR, __file__, 1, "key media/%s/%s/source.mp4",
            ("11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"),
            __import__("sys").exc_info(),
        )
    line = json.loads(JsonFormatter().format(record))
    assert line["request_id"] == "req-1" and line["level"] == "ERROR"
    blob = json.dumps(line)
    for secret in ("X-Amz-Signature", "Bearer eyJ", "source.mp4", "abc", "tickettoken123"):
        assert secret not in blob
    request_id_var.set(None)
