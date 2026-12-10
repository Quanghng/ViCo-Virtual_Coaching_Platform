"""Periodically fails media stuck in UPLOADED/TRANSCODING (lost job, dead worker)."""

import asyncio
import logging

from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from app.core.config import settings
from app.core.realtime import RealtimePublisher
from app.schemas.realtime import media_updated_event
from app.services import media_service, message_service

logger = logging.getLogger(__name__)


async def sweep_once(
    sessions: async_sessionmaker[AsyncSession], realtime: RealtimePublisher
) -> int:
    """One sweep, with the same chat and SSE side effects as a worker failure."""
    async with sessions() as db:
        assets = await media_service.fail_stuck(db)
        chat = [await message_service.announce_media(db, asset) for asset in assets]
        await db.commit()
    for asset, chat_message in zip(assets, chat):
        logger.warning("Marked stuck asset %s FAILED", asset.id)
        await realtime.publish(asset.owner_id, media_updated_event(asset))
        if chat_message is not None:
            await message_service.notify(realtime, chat_message)
    return len(assets)


async def run_stuck_sweeper(
    sessions: async_sessionmaker[AsyncSession], realtime: RealtimePublisher
) -> None:
    while True:
        try:
            await sweep_once(sessions, realtime)
        except Exception:
            logger.exception("Stuck media sweep failed; retrying next interval")
        await asyncio.sleep(settings.MEDIA_STUCK_SWEEP_INTERVAL_SECONDS)
