"""Worker-scoped settings; deliberately no database or JWT configuration."""

from functools import lru_cache

from pydantic import computed_field
from pydantic_settings import BaseSettings, SettingsConfigDict


class WorkerSettings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file="../.env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    LOG_LEVEL: str = "INFO"

    # RabbitMQ / aio-pika
    RABBITMQ_DEFAULT_USER: str = "acp_rabbit_user"
    RABBITMQ_DEFAULT_PASS: str = "acp_rabbit_password"
    RABBITMQ_HOST: str = "localhost"
    RABBITMQ_PORT: int = 5672
    RABBITMQ_VHOST: str = "/"
    MEDIA_EVENTS_EXCHANGE: str = "media.events"
    DEAD_LETTER_EXCHANGE: str = "dlx.events"
    MEDIA_TRANSCODE_QUEUE: str = "media.transcode.q"
    DEAD_LETTER_QUEUE: str = "dlx.media.q"

    # Object storage (in-network endpoint; the worker never signs browser URLs)
    S3_ENDPOINT_URL: str = "http://localhost:9000"
    S3_REGION: str = "us-east-1"
    S3_ACCESS_KEY_ID: str = "acp_minio_admin"
    S3_SECRET_ACCESS_KEY: str = "acp_minio_password"
    S3_MEDIA_BUCKET: str = "acp-media"
    S3_USE_PATH_STYLE: bool = True

    # Processing limits
    WORKER_PREFETCH_COUNT: int = 1
    WORKER_MAX_ATTEMPTS: int = 3
    WORKER_MAX_SOURCE_BYTES: int = 100 * 1024 * 1024
    WORKER_FFMPEG_TIMEOUT_SECONDS: int = 300
    MAX_MEDIA_DURATION_SECONDS: float = 60.0
    DURATION_TOLERANCE_SECONDS: float = 0.5

    # Output profile
    FFMPEG_BIN: str = "ffmpeg"
    FFPROBE_BIN: str = "ffprobe"
    HLS_SEGMENT_SECONDS: int = 4
    HLS_TARGET_HEIGHT: int = 720
    THUMBNAIL_HEIGHT: int = 360

    @computed_field  # type: ignore[prop-decorator]
    @property
    def RABBITMQ_URL(self) -> str:
        vhost = self.RABBITMQ_VHOST.lstrip("/")
        return (
            f"amqp://{self.RABBITMQ_DEFAULT_USER}:{self.RABBITMQ_DEFAULT_PASS}"
            f"@{self.RABBITMQ_HOST}:{self.RABBITMQ_PORT}/{vhost}"
        )


@lru_cache
def get_settings() -> WorkerSettings:
    return WorkerSettings()


settings = get_settings()
