from fastapi import APIRouter

from app.api.v1.routers import (
	auth,
	coaches,
	comments,
	feed,
	media,
	messages,
	notifications,
	people,
	realtime,
	reviews,
	submissions,
	users,
	webhooks,
)

api_router = APIRouter()
api_router.include_router(auth.router)
api_router.include_router(users.router)
api_router.include_router(coaches.router)
api_router.include_router(media.router)
api_router.include_router(realtime.router)
api_router.include_router(webhooks.router)
api_router.include_router(submissions.router)
api_router.include_router(reviews.router)
api_router.include_router(messages.router)
api_router.include_router(feed.router)
api_router.include_router(notifications.router)
api_router.include_router(people.router)
api_router.include_router(comments.router)
