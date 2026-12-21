import asyncio
import contextlib
import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text
from uvicorn.middleware.proxy_headers import ProxyHeadersMiddleware

from app.api.deps import get_rabbitmq, get_realtime
from app.api.v1.api import api_router
from app.consumers.media_status import MediaStatusConsumer
from app.consumers.stuck_sweeper import run_stuck_sweeper
from app.core.broker import RabbitMQBroker
from app.core.config import settings
from app.core.logging import RequestIdMiddleware, configure_logging
from app.core.realtime import RealtimePublisher
from app.core.storage import S3StorageClient
from app.db.session import AsyncSessionLocal, engine

configure_logging(settings.LOG_LEVEL)
logger = logging.getLogger(__name__)

_READY_TIMEOUT_SECONDS = 2.0


async def _ping_postgres() -> None:
    # Own connection, not get_db: a failed probe must not leave a broken session to commit.
    async with engine.connect() as conn:
        await conn.execute(text("SELECT 1"))


@asynccontextmanager
async def lifespan(app: FastAPI):
    storage = S3StorageClient()
    await storage.ensure_bucket()
    app.state.storage = storage

    realtime = RealtimePublisher()
    await realtime.connect()
    app.state.realtime = realtime

    broker = RabbitMQBroker()
    await broker.connect()
    app.state.rabbitmq = broker

    consumer = MediaStatusConsumer(broker, realtime)
    await consumer.start()
    sweeper = asyncio.create_task(run_stuck_sweeper(AsyncSessionLocal, realtime))

    try:
        yield
    finally:
        sweeper.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await sweeper
        await consumer.stop()
        await broker.close()
        await realtime.close()


app = FastAPI(
    title="Async Coaching Platform API",
    lifespan=lifespan,
    # Without the schema FastAPI serves no /docs or /redoc either.
    openapi_url=None if settings.APP_ENV == "production" else "/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Retry-After"],
)

app.add_middleware(RequestIdMiddleware)
app.add_middleware(ProxyHeadersMiddleware, trusted_hosts=settings.TRUSTED_PROXY_IPS)
app.include_router(api_router, prefix=settings.API_V1_PREFIX)


@app.get("/health", tags=["health"])
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/health/ready", tags=["health"])
async def ready(
    realtime: RealtimePublisher = Depends(get_realtime),
    broker: RabbitMQBroker = Depends(get_rabbitmq),
) -> JSONResponse:
    """Readiness: Postgres, Redis and RabbitMQ answer within a short timeout."""

    async def check(name: str, probe) -> bool:
        try:
            await asyncio.wait_for(probe(), _READY_TIMEOUT_SECONDS)
            return True
        except Exception:
            # Details stay in the log; the response says only up or down.
            logger.warning("Readiness check %s failed", name, exc_info=True)
            return False

    results = await asyncio.gather(
        check("postgres", _ping_postgres),
        check("redis", lambda: realtime.client.ping()),
        # The robust connection clears this event while it is reconnecting.
        check("rabbitmq", lambda: broker.connection.connected.wait()),
    )
    if all(results):
        return JSONResponse({"status": "ok"})
    return JSONResponse({"status": "unavailable"}, status_code=503)
