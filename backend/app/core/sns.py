"""Amazon SNS message verification (SignatureVersion 2 / SHA256 only)."""

import base64
import re
from typing import Any
from urllib.parse import urlparse

import httpx
from cryptography import x509
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes
from cryptography.hazmat.primitives.asymmetric import padding

# Full match, so `sns.us-east-1.amazonaws.com.evil.com` and userinfo tricks fail.
_SNS_HOST = re.compile(r"sns\.[a-z0-9-]+\.amazonaws\.com(\.cn)?")

_NOTIFICATION_FIELDS = ("Message", "MessageId", "Subject", "Timestamp", "TopicArn", "Type")
_CONFIRM_FIELDS = ("Message", "MessageId", "SubscribeURL", "Timestamp", "Token", "TopicArn", "Type")

_cert_cache: dict[str, x509.Certificate] = {}


class SnsVerificationError(Exception):
    pass


def is_sns_url(url: str, *, suffix: str | None = None) -> bool:
    try:
        parsed = urlparse(url)
        host, port = parsed.hostname, parsed.port
    except ValueError:
        return False
    return (
        parsed.scheme == "https"
        and parsed.username is None
        and port in (None, 443)
        and host is not None
        and _SNS_HOST.fullmatch(host) is not None
        and (suffix is None or parsed.path.endswith(suffix))
    )


def string_to_sign(msg: dict[str, Any]) -> bytes:
    fields = _NOTIFICATION_FIELDS if msg.get("Type") == "Notification" else _CONFIRM_FIELDS
    # Subject is the only optional signed field.
    return "".join(f"{k}\n{msg[k]}\n" for k in fields if k in msg).encode()


async def _certificate(url: str) -> x509.Certificate:
    cert = _cert_cache.get(url)
    if cert is None:
        async with httpx.AsyncClient(timeout=5, follow_redirects=False) as client:
            response = await client.get(url)
        response.raise_for_status()
        cert = x509.load_pem_x509_certificate(response.content)
        _cert_cache[url] = cert
    return cert


async def verify_sns_message(msg: dict[str, Any]) -> None:
    """Raise SnsVerificationError unless `msg` carries a valid SNS v2 signature."""
    signature, cert_url = msg.get("Signature"), msg.get("SigningCertURL")
    if not signature or not cert_url:
        raise SnsVerificationError("missing signature")
    if msg.get("SignatureVersion") != "2":
        raise SnsVerificationError("unsupported signature version")
    if msg.get("Type") not in ("Notification", "SubscriptionConfirmation"):
        raise SnsVerificationError("unsupported message type")
    if not is_sns_url(cert_url, suffix=".pem"):
        raise SnsVerificationError("untrusted certificate host")
    try:
        cert = await _certificate(cert_url)
        cert.public_key().verify(  # type: ignore[call-arg, union-attr]
            base64.b64decode(signature),
            string_to_sign(msg),
            padding.PKCS1v15(),
            hashes.SHA256(),
        )
    except (InvalidSignature, ValueError, httpx.HTTPError) as exc:
        raise SnsVerificationError("signature check failed") from exc


async def confirm_subscription(subscribe_url: str) -> None:
    if not is_sns_url(subscribe_url):
        raise SnsVerificationError("untrusted SubscribeURL host")
    async with httpx.AsyncClient(timeout=5, follow_redirects=False) as client:
        (await client.get(subscribe_url)).raise_for_status()
