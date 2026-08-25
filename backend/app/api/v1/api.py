from fastapi import APIRouter

from app.api.v1.routers import auth, media, users, webhooks

api_router = APIRouter()
api_router.include_router(auth.router)
api_router.include_router(users.router)
api_router.include_router(media.router)
api_router.include_router(webhooks.router)
