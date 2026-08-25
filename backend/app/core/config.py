from functools import lru_cache

from pydantic import computed_field
from pydantic_core import MultiHostUrl
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment / root .env file."""

    model_config = SettingsConfigDict(
        env_file="../.env",
        env_file_encoding="utf-8",
        extra="ignore",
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
    JWT_SECRET_KEY: str = "dev-insecure-change-me-please-use-a-32byte-min-secret"
    JWT_ALGORITHM: str = "HS256"
    ACCESS_TOKEN_EXPIRE_MINUTES: int = 30
    API_V1_PREFIX: str = "/api/v1"

    # CORS (allowed browser origins for the frontend)
    CORS_ORIGINS: list[str] = ["http://localhost:3000"]

    # RabbitMQ / aio-pika
    RABBITMQ_DEFAULT_USER: str = "acp_rabbit_user"
    RABBITMQ_DEFAULT_PASS: str = "acp_rabbit_password"
    RABBITMQ_HOST: str = "localhost"
    RABBITMQ_PORT: int = 5672
    RABBITMQ_VHOST: str = "/"
    MEDIA_EVENTS_EXCHANGE: str = "media.events"
    DEAD_LETTER_EXCHANGE: str = "dlx.events"

    # Object Storage (S3-compatible: MinIO local / S3 / R2 prod)
    S3_ENDPOINT_URL: str = "http://localhost:9000"
    S3_PUBLIC_ENDPOINT_URL: str = "http://localhost:9000"
    S3_REGION: str = "us-east-1"
    S3_ACCESS_KEY_ID: str = "acp_minio_admin"
    S3_SECRET_ACCESS_KEY: str = "acp_minio_password"
    S3_MEDIA_BUCKET: str = "acp-media"
    S3_USE_PATH_STYLE: bool = True

    # Presigned upload constraints
    PRESIGNED_UPLOAD_EXPIRE_SECONDS: int = 900
    MAX_UPLOAD_BYTES: int = 100 * 1024 * 1024
    ALLOWED_UPLOAD_MIME_PREFIXES: list[str] = ["video/"]

    # Storage webhook shared-secret (MinIO bucket notification -> FastAPI)
    STORAGE_WEBHOOK_TOKEN: str = "dev-insecure-webhook-token-change-me"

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


@lru_cache
def get_settings() -> Settings:
    return Settings()


settings = get_settings()
