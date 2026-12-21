"""Fixed-window rate limits shared by every API instance through Redis."""

import asyncio
import ipaddress
import logging

import redis.asyncio as redis

logger = logging.getLogger(__name__)

_TIMEOUT_SECONDS = 1.0

# One script, so the counter can never exist without its expiry.
_HIT = """
local count = redis.call('INCR', KEYS[1])
if redis.call('TTL', KEYS[1]) < 0 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end
return {count, redis.call('TTL', KEYS[1])}
"""


def ip_key(host: str | None) -> str:
    """Counter identity of a client address; an IPv6 customer controls a whole /64."""
    try:
        address = ipaddress.ip_address(host or "")
    except ValueError:
        return host or "unknown"
    if address.version == 6:
        if address.ipv4_mapped:
            return str(address.ipv4_mapped)
        return str(ipaddress.ip_network((int(address) >> 64 << 64, 64)))
    return str(address)


async def hit(client: redis.Redis, key: str, limit: int, window_seconds: int) -> int | None:
    """Count one attempt. Returns the seconds to wait when over the limit, else None.

    Fails open: while Redis is down, sign-in keeps working without limits.
    """
    try:
        count, ttl = await asyncio.wait_for(
            client.eval(_HIT, 1, f"ratelimit:{key}", window_seconds), _TIMEOUT_SECONDS
        )
    except (redis.RedisError, OSError) as exc:  # OSError includes TimeoutError
        logger.warning("Rate limit not enforced, Redis failed: %s", type(exc).__name__)
        return None
    return max(ttl, 1) if count > limit else None
