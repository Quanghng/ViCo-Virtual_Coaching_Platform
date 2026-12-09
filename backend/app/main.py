from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.api import api_router
from app.consumers.media_status import MediaStatusConsumer
from app.core.broker import RabbitMQBroker
from app.core.config import settings
from app.core.realtime import RealtimePublisher
from app.core.storage import S3StorageClient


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

    try:
        yield
    finally:
        await consumer.stop()
        await broker.close()
        await realtime.close()


app = FastAPI(title="Async Coaching Platform API", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(api_router, prefix=settings.API_V1_PREFIX)


@app.get("/health", tags=["health"])
async def health() -> dict[str, str]:
    return {"status": "ok"}
