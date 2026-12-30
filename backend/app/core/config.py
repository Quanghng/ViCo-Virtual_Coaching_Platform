from functools import lru_cache
from ipaddress import ip_network
from typing import Literal, Self
from urllib.parse import urlsplit

from pydantic import Field, SecretStr, computed_field, model_validator
from pydantic_core import MultiHostUrl
from pydantic_settings import BaseSettings, SettingsConfigDict

# Defaults below are public, and so is the JWT secret shown in README.md.
_SECRET_FIELDS = (
    "POSTGRES_PASSWORD",
    "RABBITMQ_DEFAULT_PASS",
    "REDIS_PASSWORD",
    "S3_SECRET_ACCESS_KEY",
    "JWT_SECRET_KEY",
    "STORAGE_WEBHOOK_TOKEN",
)


def _is_proxy_address(value: str) -> bool:
    """A specific IP or CIDR: not a hostname, a wildcard or a catch-all network."""
    try:
        return ip_network(value.strip()).prefixlen > 0
    except ValueError:
        return False


class Settings(BaseSettings):
    """Application settings loaded from environment / root .env file."""

    # "production" turns the API docs off and refuses to start with unsafe settings.
    APP_ENV: Literal["development", "production"] = "development"
    LOG_LEVEL: str = "INFO"

    model_config = SettingsConfigDict(
        env_file="../.env",
        env_file_encoding="utf-8",
        extra="ignore",
        # Startup errors are logged; they must not print the settings themselves.
        hide_input_in_errors=True,
    )

    # PostgreSQL
    POSTGRES_USER: str = "acp_user"
    POSTGRES_PASSWORD: str = "acp_password"
    POSTGRES_DB: str = "acp_db"
    POSTGRES_HOST: str = "localhost"
    POSTGRES_PORT: int = 5432

    # SQLAlchemy engine
    DB_ECHO: bool = False

    # JWT / auth
    # No default: an empty or public signing key lets anyone mint ADMIN tokens.
    JWT_SECRET_KEY: str = Field(min_length=32)
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    API_V1_PREFIX: str = "/api/v1"

    # CORS (allowed browser origins for the frontend)
    CORS_ORIGINS: list[str] = ["http://localhost:3000"]

    # Comma-separated IPs or CIDRs of our reverse proxy. X-Forwarded-For from anyone else is ignored.
    TRUSTED_PROXY_IPS: str = ""

    # Rate limits (counted in Redis; 429 with Retry-After when exceeded)
    RATE_LIMIT_LOGIN_PER_IP: int = Field(default=30, ge=1)  # per 15 minutes
    # Per 15 minutes, over all IPs. Keep it above twice the per-IP limit, or one
    # attacker's IP could lock somebody else out of their account.
    RATE_LIMIT_LOGIN_PER_EMAIL: int = Field(default=70, ge=1)
    RATE_LIMIT_REGISTER_PER_IP: int = Field(default=20, ge=1)  # per hour
    RATE_LIMIT_UPLOADS_PER_USER: int = Field(default=30, ge=1)  # per hour
    # Per hour, for comments and for follows separately.
    RATE_LIMIT_SOCIAL_PER_USER: int = Field(default=60, ge=1)

    # RabbitMQ / aio-pika
    RABBITMQ_DEFAULT_USER: str = "acp_rabbit_user"
    RABBITMQ_DEFAULT_PASS: str = "acp_rabbit_password"
    RABBITMQ_HOST: str = "localhost"
    RABBITMQ_PORT: int = 5672
    RABBITMQ_VHOST: str = "/"
    MEDIA_EVENTS_EXCHANGE: str = "media.events"
    DEAD_LETTER_EXCHANGE: str = "dlx.events"
    MEDIA_STATUS_QUEUE: str = "media.status.q"
    DEAD_LETTER_QUEUE: str = "dlx.media.q"
    MEDIA_STATUS_PREFETCH_COUNT: int = 32

    # Redis (cache + realtime pub/sub)
    REDIS_HOST: str = "localhost"
    REDIS_PORT: int = 6379
    REDIS_PASSWORD: str = "acp_redis_password"
    REDIS_DB: int = 0

    # Realtime (SSE)
    REALTIME_TICKET_TTL_SECONDS: int = 60
    REALTIME_HEARTBEAT_SECONDS: int = 25
    REALTIME_MAX_CONNECTIONS_PER_USER: int = 5

    # Object Storage (S3-compatible: MinIO local / S3 / R2 prod)
    S3_ENDPOINT_URL: str = "http://localhost:9000"
    S3_PUBLIC_ENDPOINT_URL: str = "http://localhost:9000"
    S3_REGION: str = "us-east-1"
    S3_ACCESS_KEY_ID: str = "acp_minio_admin"
    S3_SECRET_ACCESS_KEY: str = "acp_minio_password"
    S3_MEDIA_BUCKET: str = "acp-media"
    S3_USE_PATH_STYLE: bool = True

    # CloudFront playback (optional; set all three or none). Unset = presigned S3/MinIO GETs.
    CLOUDFRONT_DOMAIN: str = ""
    CLOUDFRONT_KEY_PAIR_ID: str = ""
    # PEM text, or the path of a PEM file.
    CLOUDFRONT_PRIVATE_KEY: SecretStr = SecretStr("")

    # Presigned upload constraints
    PRESIGNED_UPLOAD_EXPIRE_SECONDS: int = 900
    MAX_UPLOAD_BYTES: int = 100 * 1024 * 1024
    # Total bytes a user may hold across non-failed assets (live reservations included).
    USER_STORAGE_QUOTA_BYTES: int = 1024 * 1024 * 1024
    ALLOWED_UPLOAD_MIME_PREFIXES: list[str] = ["video/"]

    # Stuck-job recovery: assets untouched this long become FAILED (PROCESSING_TIMEOUT).
    # UPLOADED includes time queued in RabbitMQ, so it gets a long allowance for backlogs.
    MEDIA_STUCK_UPLOADED_AFTER_SECONDS: int = 6 * 3600
    # Worst-case worker run is ~3 attempts x (60s probe + 300s ffmpeg + 60s thumbnail) = ~21 min.
    MEDIA_STUCK_TRANSCODING_AFTER_SECONDS: int = 2700
    MEDIA_STUCK_SWEEP_INTERVAL_SECONDS: int = 60

    # Storage webhook shared-secret (MinIO bucket notification -> FastAPI)
    STORAGE_WEBHOOK_TOKEN: str = Field(min_length=32)
    # Production: the SNS topic S3 publishes to. Empty disables the SNS path.
    SNS_TOPIC_ARN: str = ""

    @model_validator(mode="after")
    def _refuse_unsafe_production(self) -> Self:
        if self.APP_ENV != "production":
            return self
        problems = [
            f"{name} is empty or an example value"
            for name in _SECRET_FIELDS
            if not (value := getattr(self, name))
            or value == type(self).model_fields[name].default
            or "change-me" in value
        ]
        for origin in self.CORS_ORIGINS:
            host = urlsplit(origin).hostname or ""
            if origin == "*" or host in ("localhost", "127.0.0.1", "::1", "0.0.0.0"):
                problems.append(f"CORS_ORIGINS must not allow {origin}")
        if not all(map(_is_proxy_address, self.TRUSTED_PROXY_IPS.split(","))):
            problems.append(
                "TRUSTED_PROXY_IPS must list the reverse proxy's IPs or CIDRs "
                "(without it every visitor shares one rate limit)"
            )
        if problems:
            raise ValueError("Unsafe production settings: " + "; ".join(problems))
        return self

    @computed_field  # type: ignore[prop-decorator]
    @property
    def DATABASE_URL(self) -> str:
        """Async DSN using the asyncpg driver."""
        return MultiHostUrl.build(
            scheme="postgresql+asyncpg",
            username=self.POSTGRES_USER,
            password=self.POSTGRES_PASSWORD,
            host=self.POSTGRES_HOST,
            port=self.POSTGRES_PORT,
            path=self.POSTGRES_DB,
        ).unicode_string()

    @computed_field  # type: ignore[prop-decorator]
    @property
    def RABBITMQ_URL(self) -> str:
        """AMQP connection URL for aio-pika."""
        vhost = self.RABBITMQ_VHOST.lstrip("/")
        return (
            f"amqp://{self.RABBITMQ_DEFAULT_USER}:{self.RABBITMQ_DEFAULT_PASS}"
            f"@{self.RABBITMQ_HOST}:{self.RABBITMQ_PORT}/{vhost}"
        )

    @computed_field  # type: ignore[prop-decorator]
    @property
    def REDIS_URL(self) -> str:
        """Connection URL for redis.asyncio."""
        auth = f":{self.REDIS_PASSWORD}@" if self.REDIS_PASSWORD else ""
        return f"redis://{auth}{self.REDIS_HOST}:{self.REDIS_PORT}/{self.REDIS_DB}"


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
