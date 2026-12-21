import hashlib

import redis.asyncio as redis
from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.security import OAuth2PasswordRequestForm
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import enforce_rate_limit, get_redis
from app.core.config import settings
from app.core.rate_limit import ip_key
from app.core.security import (
    create_access_token,
    hash_password,
    verify_password,
)
from app.db.session import get_db
from app.models.user import User
from app.schemas.auth import Token, UserCreate, UserRead

router = APIRouter(prefix="/auth", tags=["auth"])

_LOGIN_WINDOW_SECONDS = 15 * 60
_REGISTER_WINDOW_SECONDS = 60 * 60


def _client_ip(request: Request) -> str:
    # ProxyHeadersMiddleware already replaced this with the forwarded IP, if our proxy sent it.
    return ip_key(request.client.host if request.client else None)


@router.post(
    "/register",
    response_model=UserRead,
    status_code=status.HTTP_201_CREATED,
)
async def register(
    payload: UserCreate,
    request: Request,
    db: AsyncSession = Depends(get_db, scope="function"),
    limiter: redis.Redis = Depends(get_redis),
) -> User:
    """Register a new user account."""
    await enforce_rate_limit(
        limiter,
        f"register:{_client_ip(request)}",
        settings.RATE_LIMIT_REGISTER_PER_IP,
        _REGISTER_WINDOW_SECONDS,
    )
    email_taken = HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail="Email already registered",
    )
    existing = await db.scalar(
        select(User).where(func.lower(User.email) == func.lower(payload.email))
    )
    if existing is not None:
        raise email_taken

    user = User(
        email=payload.email,
        hashed_password=hash_password(payload.password),
        full_name=payload.full_name,
        role=payload.role,
    )
    db.add(user)
    try:
        await db.flush()
    except IntegrityError as exc:  # a concurrent sign-up won the unique index
        raise email_taken from exc
    await db.refresh(user)
    return user


@router.post("/login", response_model=Token)
async def login(
    request: Request,
    form_data: OAuth2PasswordRequestForm = Depends(),
    db: AsyncSession = Depends(get_db, scope="function"),
    limiter: redis.Redis = Depends(get_redis),
) -> Token:
    """Authenticate with email + password and return a JWT access token."""
    # IP first: attempts it refuses must not use up the account's own allowance.
    await enforce_rate_limit(
        limiter,
        f"login-ip:{_client_ip(request)}",
        settings.RATE_LIMIT_LOGIN_PER_IP,
        _LOGIN_WINDOW_SECONDS,
    )
    email_hash = hashlib.sha256(form_data.username.lower().encode()).hexdigest()
    await enforce_rate_limit(
        limiter,
        f"login-email:{email_hash}",
        settings.RATE_LIMIT_LOGIN_PER_EMAIL,
        _LOGIN_WINDOW_SECONDS,
    )
    user = await db.scalar(
        select(User).where(func.lower(User.email) == func.lower(form_data.username))
    )
    if user is None or not verify_password(form_data.password, user.hashed_password):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Incorrect email or password",
            headers={"WWW-Authenticate": "Bearer"},
        )
    if not user.is_active:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Inactive user",
        )

    token = create_access_token(subject=str(user.id), role=user.role.value)
    return Token(access_token=token)
