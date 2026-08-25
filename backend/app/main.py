from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.api.v1.api import api_router
from app.core.broker import RabbitMQBroker
from app.core.config import settings
from app.core.storage import S3StorageClient


@asynccontextmanager
async def lifespan(app: FastAPI):
    broker = RabbitMQBroker()
    await broker.connect()
    app.state.rabbitmq = broker

    storage = S3StorageClient()
    await storage.ensure_bucket()
    app.state.storage = storage

    try:
        yield
    finally:
        await broker.close()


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
