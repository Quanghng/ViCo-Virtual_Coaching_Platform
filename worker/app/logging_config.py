"""JSON log formatter (stdlib only) with the asset ID and secret scrubbing.

Mirrored in backend/app/core/logging.py (separate image); change both together.
"""

import json
import logging
import re
from contextvars import ContextVar

asset_id_var: ContextVar[str | None] = ContextVar("asset_id", default=None)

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
        if asset_id := asset_id_var.get():
            entry["asset_id"] = asset_id
        if record.exc_info:
            entry["exc"] = scrub(self.formatException(record.exc_info))
        return json.dumps(entry)


def configure_logging(level: str) -> None:
    handler = logging.StreamHandler()
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(level)
