import uuid
from collections.abc import Awaitable, Callable

import jwt
import redis.asyncio as redis
from fastapi import Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core import rate_limit
from app.core.broker import RabbitMQBroker
from app.core.config import settings
from app.core.realtime import RealtimePublisher
from app.core.security import decode_access_token
from app.core.storage import StorageClient
from app.db.session import get_db
from app.models.user import User, UserRole

oauth2_scheme = OAuth2PasswordBearer(tokenUrl=f"{settings.API_V1_PREFIX}/auth/login")


def get_rabbitmq(request: Request) -> RabbitMQBroker:
    """Return the RabbitMQ broker stored on app state during lifespan startup."""
    return request.app.state.rabbitmq


def get_storage(request: Request) -> StorageClient:
    """Return the storage client stored on app state during lifespan startup."""
    return request.app.state.storage


def get_realtime(request: Request) -> RealtimePublisher:
    """Return the Redis realtime publisher stored on app state during startup."""
    return request.app.state.realtime


def get_redis(realtime: RealtimePublisher = Depends(get_realtime)) -> redis.Redis:
    """Return the shared Redis client owned by the realtime publisher."""
    return realtime.client


async def enforce_rate_limit(
    client: redis.Redis, key: str, limit: int, window_seconds: int
) -> None:
    """Count one attempt and raise 429 with Retry-After once over the limit."""
    retry_after = await rate_limit.hit(client, key, limit, window_seconds)
    if retry_after is not None:
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="Too many requests",
            headers={"Retry-After": str(retry_after)},
        )


_credentials_exc = HTTPException(
    status_code=status.HTTP_401_UNAUTHORIZED,
    detail="Could not validate credentials",
    headers={"WWW-Authenticate": "Bearer"},
)


async def get_current_user(
    token: str = Depends(oauth2_scheme),
    db: AsyncSession = Depends(get_db, scope="function"),
) -> User:
    """Decode the bearer token and return the matching active user."""
    try:
        payload = decode_access_token(token)
    except jwt.ExpiredSignatureError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token has expired",
            headers={"WWW-Authenticate": "Bearer"},
        )
    except jwt.PyJWTError:
        raise _credentials_exc

    subject = payload.get("sub")
    if subject is None or payload.get("type") != "access":
        raise _credentials_exc

    try:
        user_id = uuid.UUID(subject)
    except (ValueError, TypeError):
        raise _credentials_exc

    user = await db.scalar(select(User).where(User.id == user_id))
    if user is None:
        raise _credentials_exc
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Inactive user",
        )
    return user


def RequireRole(*roles: UserRole | str) -> Callable[[User], Awaitable[User]]:
    """Dependency factory enforcing that the current user has one of the given roles."""
    allowed = {r.value if isinstance(r, UserRole) else str(r) for r in roles}

    async def _check_role(current_user: User = Depends(get_current_user)) -> User:
        if current_user.role.value not in allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Requires one of roles: {', '.join(sorted(allowed))}",
            )
        return current_user

    return _check_role
