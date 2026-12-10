"""Server-Sent Events endpoint backed by Redis Pub/Sub."""

import json
import logging
import uuid
from collections import Counter
from collections.abc import AsyncIterator

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse

from app.api.deps import get_current_user, get_realtime
from app.core.config import settings
from app.core.realtime import RealtimePublisher
from app.models.user import User
from app.schemas.realtime import RealtimeTicket

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/realtime", tags=["realtime"])

# Per-process cap; a Redis counter would be needed for a global limit.
_connections: Counter[uuid.UUID] = Counter()


@router.post("/ticket", response_model=RealtimeTicket)
async def create_ticket(
    current_user: User = Depends(get_current_user),
    realtime: RealtimePublisher = Depends(get_realtime),
) -> RealtimeTicket:
    """Mint a short-lived stream credential so the JWT stays out of the URL."""
    ticket = await realtime.issue_ticket(current_user.id)
    return RealtimeTicket(
        ticket=ticket,
        expires_in=settings.REALTIME_TICKET_TTL_SECONDS,
    )


async def _event_stream(
    request: Request,
    realtime: RealtimePublisher,
    user_id: uuid.UUID,
) -> AsyncIterator[str]:
    _connections[user_id] += 1
    try:
        async with realtime.subscribe(user_id) as pubsub:
            yield ": connected\n\n"
            while True:
                if await request.is_disconnected():
                    break
                message = await pubsub.get_message(
                    ignore_subscribe_messages=True,
                    timeout=settings.REALTIME_HEARTBEAT_SECONDS,
                )
                if message is None:
                    yield ": heartbeat\n\n"
                    continue
                payload = message["data"]
                event_type = json.loads(payload)["type"]
                yield f"event: {event_type}\ndata: {payload}\n\n"
    finally:
        _connections[user_id] -= 1
        if _connections[user_id] <= 0:
            del _connections[user_id]


@router.get("/stream")
async def stream(
    request: Request,
    ticket: str = Query(min_length=16, max_length=128),
    realtime: RealtimePublisher = Depends(get_realtime),
) -> StreamingResponse:
    """Stream application-level events for the ticket's owner."""
    user_id = await realtime.redeem_ticket(ticket)
    if user_id is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or expired realtime ticket",
        )

    if _connections[user_id] >= settings.REALTIME_MAX_CONNECTIONS_PER_USER:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many realtime connections",
        )

    return StreamingResponse(
        _event_stream(request, realtime, user_id),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-store",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )
