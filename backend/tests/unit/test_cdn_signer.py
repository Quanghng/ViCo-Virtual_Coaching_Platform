import base64
import json
import time
from urllib.parse import parse_qs, urlsplit

import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from pydantic import SecretStr

from app.core import cdn
from app.core.config import settings

KEY = rsa.generate_private_key(public_exponent=65537, key_size=2048)
PEM = KEY.private_bytes(
    serialization.Encoding.PEM,
    serialization.PrivateFormat.PKCS8,
    serialization.NoEncryption(),
).decode()


def configure(monkeypatch, domain="d1.cloudfront.net", key_id="KTEST", pem=PEM):
    monkeypatch.setattr(settings, "CLOUDFRONT_DOMAIN", domain)
    monkeypatch.setattr(settings, "CLOUDFRONT_KEY_PAIR_ID", key_id)
    monkeypatch.setattr(settings, "CLOUDFRONT_PRIVATE_KEY", SecretStr(pem))


def test_signed_url_is_scoped_to_one_object_and_expires(monkeypatch):
    configure(monkeypatch)
    before = int(time.time())
    url = cdn.signer_from_settings().signed_url("derived/u/a/hls/seg_000.ts", 120)
    parts = urlsplit(url)
    query = {k: v[0] for k, v in parse_qs(parts.query).items()}
    assert (parts.scheme, parts.netloc, parts.path) == (
        "https", "d1.cloudfront.net", "/derived/u/a/hls/seg_000.ts",
    )
    assert set(query) == {"Expires", "Signature", "Key-Pair-Id"}  # canned, no wildcard policy
    assert query["Key-Pair-Id"] == "KTEST"
    assert before + 119 <= int(query["Expires"]) <= int(time.time()) + 120
    # The signature covers exactly this URL and expiry.
    policy = {"Statement": [{
        "Resource": url.split("?")[0],
        "Condition": {"DateLessThan": {"AWS:EpochTime": int(query["Expires"])}},
    }]}
    signature = base64.b64decode(query["Signature"].translate(str.maketrans("-_~", "+=/")))
    KEY.public_key().verify(
        signature,
        json.dumps(policy, separators=(",", ":")).encode(),
        padding.PKCS1v15(),
        hashes.SHA1(),
    )


def test_private_key_can_be_a_file(monkeypatch, tmp_path):
    path = tmp_path / "cf.pem"
    path.write_text(PEM)
    configure(monkeypatch, pem=str(path))
    assert cdn.signer_from_settings() is not None


def test_unset_disables_cdn(monkeypatch):
    configure(monkeypatch, "", "", "")
    assert cdn.signer_from_settings() is None


def test_partial_configuration_is_rejected(monkeypatch):
    configure(monkeypatch, pem="")
    with pytest.raises(RuntimeError, match="all of"):
        cdn.signer_from_settings()


def test_bad_key_error_does_not_echo_the_value(monkeypatch):
    configure(monkeypatch, pem="TOPSECRETbase64body")
    with pytest.raises(RuntimeError) as caught:
        cdn.signer_from_settings()
    assert "TOPSECRET" not in str(caught.value)
    assert caught.value.__cause__ is None and caught.value.__suppress_context__
