import json
import logging

from app.logging_config import JsonFormatter, asset_id_var


def test_worker_log_is_json_with_asset_id_and_no_secrets():
    asset_id_var.set("a-1")
    record = logging.LogRecord(
        "worker", logging.WARNING, __file__, 1,
        "failed https://s.example/x?X-Amz-Signature=abc key derived/%s/%s/thumb.jpg",
        ("11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"),
        None,
    )
    line = json.loads(JsonFormatter().format(record))
    asset_id_var.set(None)
    assert line["asset_id"] == "a-1" and line["level"] == "WARNING"
    assert "X-Amz" not in line["message"] and "thumb.jpg" not in line["message"]
