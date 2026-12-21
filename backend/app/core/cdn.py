"""CloudFront signed URLs (canned policy: one URL grants one object until it expires)."""

from datetime import UTC, datetime, timedelta
from pathlib import Path
from urllib.parse import quote

from botocore.signers import CloudFrontSigner
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

from app.core.config import settings


def _load_key(value: str) -> rsa.RSAPrivateKey:
    try:
        pem = value.encode() if "-----BEGIN" in value else Path(value).read_bytes()
        key = serialization.load_pem_private_key(pem, password=None)
        if not isinstance(key, rsa.RSAPrivateKey):
            raise TypeError
    except (OSError, ValueError, TypeError):
        # `from None`: a mistyped PEM read as a path would otherwise be echoed by OSError.
        raise RuntimeError(
            "CLOUDFRONT_PRIVATE_KEY is not a readable unencrypted RSA PEM or PEM file path"
        ) from None
    return key


class CloudFrontUrlSigner:
    def __init__(self, domain: str, key_pair_id: str, private_key: str) -> None:
        key = _load_key(private_key)
        self._domain = domain
        # CloudFront canned policies are signed with RSA-SHA1.
        self._signer = CloudFrontSigner(
            key_pair_id,
            lambda message: key.sign(message, padding.PKCS1v15(), hashes.SHA1()),
        )

    def signed_url(self, key: str, expires_in: int) -> str:
        return self._signer.generate_presigned_url(
            f"https://{self._domain}/{quote(key)}",
            date_less_than=datetime.now(UTC) + timedelta(seconds=expires_in),
        )


def signer_from_settings() -> CloudFrontUrlSigner | None:
    values = (
        settings.CLOUDFRONT_DOMAIN,
        settings.CLOUDFRONT_KEY_PAIR_ID,
        settings.CLOUDFRONT_PRIVATE_KEY.get_secret_value(),
    )
    if not any(values):
        return None
    if not all(values):
        raise RuntimeError(
            "Set all of CLOUDFRONT_DOMAIN, CLOUDFRONT_KEY_PAIR_ID and CLOUDFRONT_PRIVATE_KEY, or none"
        )
    return CloudFrontUrlSigner(*values)
