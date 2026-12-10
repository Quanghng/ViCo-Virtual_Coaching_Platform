"""JSON log formatter (stdlib only) with a request ID and secret scrubbing.

Mirrored in worker/app/logging_config.py (separate image); change both together.
"""

import json
import logging
import re
import uuid
from contextvars import ContextVar

request_id_var: ContextVar[str | None] = ContextVar("request_id", default=None)

# Defence in depth: signed URLs, bearer/JWT tokens and storage keys never reach output,
# even inside exception text (botocore errors embed the request URL).
_SECRETS = re.compile(
    r"https?://\S+[?&](?:X-Amz-|Signature=|Expires=|Key-Pair-Id=)\S*"
    r"|Bearer\s+\S+"
    r"|(?<=[?&]ticket=)\S+"
    r"|eyJ[\w-]+\.[\w-]+\.[\w-]+"
    r"|\b(?:media|derived)/[0-9a-fA-F-]{36}/\S*"
)


def scrub(text: str) -> str:
    return _SECRETS.sub("[redacted]", text)


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry = {
            "ts": self.formatTime(record, "%Y-%m-%dT%H:%M:%S"),
            "level": record.levelname,
            "logger": record.name,
            "message": scrub(record.getMessage()),
        }
        if request_id := request_id_var.get():
            entry["request_id"] = request_id
        if asset_id := getattr(record, "asset_id", None):
            entry["asset_id"] = str(asset_id)
        if record.exc_info:
            entry["exc"] = scrub(self.formatException(record.exc_info))
        return json.dumps(entry)


def configure_logging(level: str) -> None:
    handler = logging.StreamHandler()
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(level)
    # uvicorn's own handlers would print plain text; let them propagate to root.
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        lg = logging.getLogger(name)
        lg.handlers.clear()
        lg.propagate = True


class RequestIdMiddleware:
    """Pure ASGI (BaseHTTPMiddleware would break contextvars and SSE streaming)."""

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        headers = dict(scope["headers"])
        rid = headers.get(b"x-request-id", b"").decode()[:64] or uuid.uuid4().hex
        token = request_id_var.set(rid)

        async def send_with_id(message):
            if message["type"] == "http.response.start":
                message["headers"] = [*message["headers"], (b"x-request-id", rid.encode())]
            await send(message)

        try:
            await self.app(scope, receive, send_with_id)
        finally:
            request_id_var.reset(token)
