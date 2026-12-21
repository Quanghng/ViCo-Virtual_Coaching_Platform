from fastapi import APIRouter, Depends, Query
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.deps import RequireRole, get_current_user
from app.db.session import get_db
from app.models.user import User, UserRole
from app.schemas.auth import UserAdminRead, UserRead

router = APIRouter(prefix="/users", tags=["users"])


@router.get("/me", response_model=UserRead)
async def read_current_user(
    current_user: User = Depends(get_current_user),
) -> User:
    """Return the currently authenticated user."""
    return current_user


@router.get("/trainer-area", response_model=UserRead)
async def trainer_only(
    current_user: User = Depends(RequireRole(UserRole.TRAINER, UserRole.ADMIN)),
) -> User:
    """Example endpoint restricted to TRAINER (or ADMIN) roles."""
    return current_user


@router.get("", response_model=list[UserAdminRead])
async def list_users(
    _: User = Depends(RequireRole(UserRole.ADMIN)),
    db: AsyncSession = Depends(get_db, scope="function"),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
) -> list[User]:
    """Admin board: every account, oldest first."""
    result = await db.scalars(
        select(User)
        .options(selectinload(User.trainer_profile))
        .order_by(User.created_at, User.id)
        .limit(limit)
        .offset(offset)
    )
    return list(result)
